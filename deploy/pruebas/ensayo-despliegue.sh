#!/usr/bin/env bash
# Ensayo de deploy/desplegar.sh, volver.sh, recargar.sh, deploy.sh y rotar-clave-interna.sh en una carpeta temporal (Linux; lo corre el CI). No toca ningún servidor:
#   bash deploy/pruebas/ensayo-despliegue.sh [texto del caso]
# pm2, npm, curl, git, docker, python3.12, ss, df, id y sleep son falsos. Lo demás es real: los guiones, ecosystem.config.cjs, comprobar.sh,
# respaldo-bd.sh y los procesos (un «sleep» por servicio), así que los enlaces y las carpetas de ejecución se revisan de verdad.
set -uo pipefail
GUIONES="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
FILTRO="${1:-}"
BASE="$(mktemp -d)" && [ -d "$BASE" ] || { echo "No se pudo crear la carpeta temporal." >&2; exit 1; }
RUTA_REAL="$PATH"
errores=0
casos=0

# ── Comandos falsos. FALLA trae, entre comas, lo que debe fallar; MALA dice en qué versión (v1, v2 o todas) ──────────────────

crear_falsos() {
  mkdir -p "$BASE/bin"
  cd "$BASE/bin" || exit 1
  cat >./comun <<'F'
falla() { [[ ",${FALLA:-}," == *",$1,"* ]]; }
mala() { [ "${MALA:-v2}" = todas ] || [ "${MALA:-v2}" = "$1" ]; }
echo "$(basename "$0") $*" >>"$T/llamadas"
F
  cat >./id <<'F'
#!/usr/bin/env bash
. "$(dirname "$0")/comun"
case "$*" in -u) if falla root; then echo 0; else echo 1000; fi ;; *) echo deploy ;; esac
F
  cat >./df <<'F'
#!/usr/bin/env bash
. "$(dirname "$0")/comun"
echo "Filesystem 1024-blocks Used Available Capacity Mounted"
if falla disco; then echo "/dev/x 100 1 5242880 1% /"; else echo "/dev/x 100 1 104857600 1% /"; fi
F
  cat >./ss <<'F'
#!/usr/bin/env bash
. "$(dirname "$0")/comun"
if falla puertos; then echo "LISTEN 0 511 127.0.0.1:4013 0.0.0.0:*"; fi
F
  cat >./sleep <<'F'
#!/usr/bin/env bash
exec /bin/sleep 0.02
F
  cat >./git <<'F'
#!/usr/bin/env bash
. "$(dirname "$0")/comun"
if [ "$1" = -C ]; then shift 2; fi
V="$T/deploy/auditmind"
case "$1" in
  checkout)
    [ "$*" = "checkout --quiet abcdef1234567890abcdef1234567890abcdef12 -- deploy" ] || { echo "PROHIBIDO git $*" >>"$T/llamadas"; exit 1; }
    if falla checkout; then exit 1; fi
    cp "$T"/fuente/deploy/*.sh "$V/deploy/" ;;
  reset) # solo deploy.sh, forzado: la carpeta de siempre pasa a tener el código nuevo
    falla deploy-viejo && [ "$*" = "reset --hard origin/main" ] || { echo "PROHIBIDO git $*" >>"$T/llamadas"; exit 1; }
    cp -r "$T/fuente/." "$V/" ;;
  fetch) ! falla fetch ;;
  rev-parse) if falla commit; then exit 1; else echo abcdef1234567890abcdef1234567890abcdef12; fi ;;
  merge-base) ! falla rama ;;
  archive) tar -C "$T/fuente" -cf - . ; ! falla archive ;;
  *) echo "PROHIBIDO git $*" >>"$T/llamadas"; exit 1 ;;
esac
F
  cat >./npm <<'F'
#!/usr/bin/env bash
. "$(dirname "$0")/comun"
[ -z "${JWT_SECRET:-}" ] || falla deploy-viejo || echo "PROHIBIDO npm recibió claves" >>"$T/llamadas"
if falla npm-lento; then touch "$T/npm-en-curso"; /bin/sleep 20; fi
if falla npm; then exit 1; fi
mkdir -p node_modules/.bin node_modules/dotenv
echo 'module.exports = { config: () => ({ parsed: {} }) };' >node_modules/dotenv/index.js
cp "$(dirname "$0")"/plantilla-* node_modules/.bin/
for b in next nest prisma; do mv "node_modules/.bin/plantilla-$b" "node_modules/.bin/$b"; done
if falla npm-incompleto; then rm node_modules/.bin/nest; fi
F
  cat >./plantilla-prisma <<'F'
#!/usr/bin/env bash
. "$BIN/comun"
! falla prisma
F
  cat >./plantilla-nest <<'F'
#!/usr/bin/env bash
. "$BIN/comun"
if falla nest; then exit 1; fi
mkdir -p dist && echo api >dist/main.js
F
  cat >./plantilla-next <<'F'
#!/usr/bin/env bash
. "$BIN/comun"
[ -n "${NEXT_PUBLIC_API_URL:-}" ] || exit 1
if falla next; then echo "no compila"; exit 1; fi
if falla webpack && [ ! -f "$T/webpack-ya" ]; then touch "$T/webpack-ya"; echo "TypeError: WebpackError is not a constructor"; exit 1; fi
v="$(cat ../../VERSION.txt)"
mkdir -p .next/static/chunks && echo "$v" >.next/BUILD_ID && echo "$v" >".next/static/chunks/$v.js" && echo "$v" >.next/static/comun.js
F
  cat >./python3.12 <<'F'
#!/usr/bin/env bash
. "$(dirname "$0")/comun"
if [ "$1" = -c ]; then echo "3.12.3 x86_64"; exit; fi
if falla venv; then exit 1; fi
mkdir -p "$3/bin"
cat >"$3/bin/pip" <<'P'
#!/usr/bin/env bash
. "$BIN/comun"
if falla pip; then exit 1; fi
printf '#!/bin/sh\n' >"$(dirname "$0")/uvicorn"; chmod +x "$(dirname "$0")/uvicorn"
P
chmod +x "$3/bin/pip"
F
  cat >./docker <<'F'
#!/usr/bin/env bash
. "$(dirname "$0")/comun"
case "$*" in
  *pg_dump*) if falla volcado; then exit 1; fi; echo "VOLCADO BUENO" ;;
  *"pg_restore --list"*) cat >/dev/null; echo "1; TABLE DATA public audits x" ;;
  *"pg_restore --file=-"*) grep -q BUENO || { echo "unexpected end of file" >&2; exit 1; }; echo "COPY public.audits (id) FROM stdin;" ;;
  *) echo "PROHIBIDO docker $*" >>"$T/llamadas"; exit 1 ;;
esac
F
  # Responde según el proceso que de verdad esté vivo detrás de cada puerto.
  cat >./curl <<'F'
#!/usr/bin/env bash
. "$(dirname "$0")/comun"
url="${!#}"; con_codigo=0
for a in "$@"; do if [ "$a" = -w ]; then con_codigo=1; fi; done
puerto="${url#http://127.0.0.1:}"; ruta="/${puerto#*/}"; puerto="${puerto%%/*}"
case $puerto in
  3008) n=web ;; 4003) n=api ;; 8003) n=ai ;; 3018) n=cand-web ;; 4013) n=cand-api ;; 8013) n=cand-ai ;;
esac
responder() { if [ $con_codigo = 1 ]; then echo -n "$1"; else echo "$2"; fi; exit 0; }
pid="$(cut -f3 "$T/pm2/auditmind-$n" 2>/dev/null)"
[ -n "$pid" ] && [ "$pid" != 0 ] && kill -0 "$pid" 2>/dev/null || { [ $con_codigo = 1 ] && echo -n 000; exit 7; }
v="$(cat "$(readlink "/proc/$pid/cwd")/../../VERSION.txt")"
if falla "responde-$n" && mala "$v"; then responder 500 error; fi
case $ruta in
  /login | /portal | /health) responder 200 ok ;;
  /verificar) if [ $n = web ] && falla final && mala "$v"; then responder 500 error; else responder 200 ok; fi ;;
  /dashboard) responder 307 x ;;
  # v0 es la versión que está hoy en producción: su salud no informa de la base ni de la IA.
  /api/v1/auth/health) if [ "$v" = v0 ]; then responder 200 '{"status":"ok","version":"1.0.0"}'; else responder 200 '{"db":true,"ai":true}'; fi ;;
  /api/v1/auth/me | /api/v1/audits) responder 401 x ;;
  /agents/multi-year-analysis) # el servicio de IA acepta la clave vigente y, si la hay, la anterior
    clave=""; for a in "$@"; do case "$a" in "x-internal-key: "*) clave="${a#x-internal-key: }" ;; esac; done
    for k in INTERNAL_API_KEY INTERNAL_API_KEY_PREVIOUS; do
      valor="$(tr '\0' '\n' <"/proc/$pid/environ" | sed -n "s/^$k=//p")"
      if [ -n "$valor" ] && [ "$valor" = "$clave" ]; then responder 422 x; fi
    done
    responder 401 x ;;
esac
responder 404 x
F
  # Estado: un archivo por proceso con número, estado, pid y carpeta. Solo acepta las órdenes permitidas.
  cat >./pm2 <<'F'
#!/usr/bin/env bash
. "$(dirname "$0")/comun"
mkdir -p "$T/pm2"
apps() { # nombre|carpeta|clave de la API|clave de la IA|clave anterior
  node -e 'for (const a of require(process.argv[1]).apps) { const e = a.env || {};
    console.log([a.name, a.cwd, e.AI_SERVICE_INTERNAL_KEY || "", e.INTERNAL_API_KEY || "", e.INTERNAL_API_KEY_PREVIOUS || ""].join("|")); }' "$1"
}
lanzar() { # carpeta, claves: deja PID
  (cd "$1" && AI_SERVICE_INTERNAL_KEY="$2" INTERNAL_API_KEY="$3" INTERNAL_API_KEY_PREVIOUS="$4" exec /bin/sleep 600) </dev/null >/dev/null 2>&1 &
  PID=$!
}
case "$1" in
  jlist)
    if falla jlist; then echo "esto no es una lista SECRETO-PM2"; exit 0; fi
    echo "[PM2] aviso de la herramienta"
    sep="["
    for f in "$T"/pm2/*; do
      IFS=$'\t' read -r id estado pid cwd <"$f"
      printf '%s{"name":"%s","pm_id":%s,"pid":%s,"pm2_env":{"status":"%s","pm_cwd":"%s","env":{"CLAVE":"SECRETO-PM2"}}}' "$sep" "$(basename "$f")" "$id" "$pid" "$estado" "$cwd"
      sep=","
    done
    echo "]" ;;
  start)
    [ "${AUDITMIND_CANDIDATA:-}" = 1 ] || [ "${3:-}" = --only ] || falla deploy-viejo || { echo "PROHIBIDO pm2 start sin --only" >>"$T/llamadas"; exit 1; }
    if falla senal && [ "${4:-}" = auditmind-api ]; then kill -TERM "$(cat "$T/pid")"; kill -HUP "$(cat "$T/pid")"; fi
    apps "$2" | while IFS='|' read -r nombre cwd k1 k2 k3; do
      [ -z "${4:-}" ] || [ "$nombre" = "$4" ] || continue
      [ ! -e "$T/pm2/$nombre" ] || echo "PROHIBIDO arrancar $nombre dos veces" >>"$T/llamadas"
      if falla ajeno && [ "$nombre" = auditmind-web ]; then printf '7\tstopped\t0\t/srv/otro\n' >"$T/pm2/otro-proyecto"; fi
      real="$cwd"
      if falla carpeta && [ "$nombre" = auditmind-api ] && [[ $2 == *releases* ]]; then real="$T/deploy/auditmind/apps/api"; fi
      if falla "arranque-$nombre" && mala "$(cat "$(dirname "$2")/VERSION.txt")"; then printf '9\terrored\t0\t%s\n' "$cwd" >"$T/pm2/$nombre"; continue; fi
      lanzar "$real" "$k1" "$k2" "$k3"
      printf '9\tonline\t%s\t%s\n' "$PID" "$cwd" >"$T/pm2/$nombre"
    done ;;
  reload) # reload <ecosystem> --only <nombre> --update-env: solo vale si es el ecosystem de la versión que ya corre
    nombre="${4:-}"
    [ "${3:-}" = --only ] && [ -f "$T/pm2/$nombre" ] || { echo "PROHIBIDO pm2 $*" >>"$T/llamadas"; exit 1; }
    IFS='|' read -r _ cwd k1 k2 k3 < <(apps "$2" | grep "^$nombre|")
    IFS=$'\t' read -r _ _ pid actual <"$T/pm2/$nombre"
    [ "$cwd" = "$actual" ] || { echo "PROHIBIDO recargar $nombre mezclando versiones: $actual con $cwd" >>"$T/llamadas"; exit 1; }
    echo "recargado $nombre $2" >>"$T/llamadas"
    [ "$pid" = 0 ] || kill "$pid" 2>/dev/null
    lanzar "$cwd" "$k1" "$k2" "$k3"
    printf '9\tonline\t%s\t%s\n' "$PID" "$cwd" >"$T/pm2/$nombre" ;;
  pid) cut -f3 "$T/pm2/$2" ;;
  list) for f in "$T"/pm2/*; do basename "$f"; done ;;
  delete)
    [ $# = 2 ] && [[ $2 =~ ^auditmind-(cand-)?(web|api|ai)$ ]] && [ -f "$T/pm2/$2" ] || { echo "PROHIBIDO pm2 $*" >>"$T/llamadas"; exit 1; }
    pid="$(cut -f3 "$T/pm2/$2")"; [ "$pid" = 0 ] || kill "$pid" 2>/dev/null
    rm "$T/pm2/$2" ;;
  save) ls "$T/pm2" >"$T/guardado" ;;
  logs) echo "fallo al conectar postgresql://u:SECRETO-REGISTRO@bd/x" ;;
  *) echo "PROHIBIDO pm2 $*" >>"$T/llamadas"; exit 1 ;;
esac
F
  chmod +x ./*
  cd "$BASE" || exit 1
}

# ── Un servidor nuevo para cada caso: los tres procesos corren desde la carpeta de siempre (v0) y hay un proyecto ajeno ───────

poner_version() { # v1|v2…: el código que entregará git archive
  echo "$1" >"$T/fuente/VERSION.txt"
}

montar() {
  T="$BASE/caso-$casos"
  D="$T/deploy"
  mkdir -p "$T/fuente/apps/web" "$T/fuente/apps/api/scripts" "$T/fuente/apps/ai-service" "$T/fuente/apps/api/src/auth" "$T/fuente/infrastructure/db-migrations" "$T/fuente/deploy" "$T/pm2" "$T/respaldos" "$T/pm2home"
  cp "$GUIONES/../ecosystem.config.cjs" "$T/fuente/"
  cp "$GUIONES"/*.sh "$T/fuente/deploy/"
  echo "x==1" >"$T/fuente/apps/ai-service/requirements.txt"
  echo "x==1" >"$T/fuente/apps/ai-service/constraints.txt"
  echo "process.exit(process.env.DIRECT_URL ? Number(process.env.ESQUEMA || 0) : 2)" >"$T/fuente/apps/api/scripts/comparar-esquema.js"
  echo "select 1" >"$T/fuente/infrastructure/db-migrations/2027-01-viejo.sql"
  : >"$T/fuente/apps/api/src/auth/health.util.ts"

  mkdir "$D"
  cp -r "$T/fuente" "$D/auditmind"
  R="$D/auditmind"
  echo v0 >"$R/VERSION.txt"
  rm "$R/deploy/comprobar.sh" "$R/apps/api/src/auth/health.util.ts" # la versión de hoy no los tiene
  cat >"$R/.env" <<'F'
DIRECT_URL=postgresql://u:SECRETO-ENV@bd.invalid:5432/x
DATABASE_URL=postgresql://u:SECRETO-ENV@bd.invalid:5432/x
JWT_SECRET=SECRETO-ENV
NEXT_PUBLIC_API_URL=https://ejemplo.invalid/api/v1
NEXT_PUBLIC_SUPABASE_URL=https://ejemplo.invalid
NEXT_PUBLIC_SUPABASE_ANON_KEY=publica
AI_SERVICE_INTERNAL_KEY=SECRETO-CLAVE-VIEJA
F
  mkdir -p "$R/apps/api/dist" "$R/apps/web/.next/static/chunks" "$R/apps/ai-service/venv/bin" "$R/node_modules/dotenv"
  echo 'module.exports = { config: () => ({ parsed: {} }) };' >"$R/node_modules/dotenv/index.js"
  touch "$R/apps/api/dist/main.js" "$R/apps/web/.next/static/chunks/v0.js"
  echo v0 >"$R/apps/web/.next/BUILD_ID"
  for b in uvicorn pip; do printf '#!/bin/sh\n' >"$R/apps/ai-service/venv/bin/$b"; chmod +x "$R/apps/ai-service/venv/bin/$b"; done

  echo $$ >"$T/pm2home/pm2.pid"
  export T BIN="$BASE/bin" PM2_HOME="$T/pm2home" AUDITMIND_RAIZ="$D" BACKUP_DIR="$T/respaldos" PATH="$BASE/bin:$RUTA_REAL"
  export FALLA="" MALA=v2 ESQUEMA=0
  VIEJA=v0 # versión que debe tener la carpeta de siempre al terminar
  (cd "$R" && for s in web api ai; do pm2 start "$R/ecosystem.config.cjs" --only "auditmind-$s"; done)
  printf '7\tonline\t%s\t/srv/otro\n' $$ >"$T/pm2/otro-proyecto"
  echo "VOLCADO BUENO" >"$T/respaldos/auditmind-20270101-000000.dump"
  : >"$T/llamadas"
  poner_version v1
}

desmontar() {
  local f pid
  for f in "$T"/pm2/auditmind-*; do pid="$(cut -f3 "$f" 2>/dev/null)"; [ -z "$pid" ] || [ "$pid" = 0 ] || kill "$pid" 2>/dev/null; done
  rm -rf "$T"
}
trap 'desmontar 2>/dev/null; rm -rf "$BASE"' EXIT

# ── Acciones y comprobaciones ────────────────────────────────────────────────

correr() { # guion y argumentos: deja CODIGO y $T/salida
  bash "$T/fuente/deploy/$1" "${@:2}" >"$T/salida" 2>&1 &
  echo $! >"$T/pid"
  wait $!
  CODIGO=$?
  cat "$T/salida" >>"$T/salidas"
}
desplegar() { correr desplegar.sh abcdef1 "$@"; }
volver() { correr volver.sh "$@"; }

mal() { echo "    MAL: $*"; errores=$((errores + 1)); malo=1; }
termina() { [ "$CODIGO" = "$1" ] || mal "terminó con $CODIGO y se esperaba $1"; }
dice() { grep -qF -- "$1" "$T/salida" || mal "no dijo «$1»"; }
llamo() { grep -q -- "$1" "$T/llamadas" || mal "no llamó «$1»"; }
no_llamo() { ! grep -q -- "$1" "$T/llamadas" || mal "llamó «$1»"; }
produccion_en() { # v0, v1…: los tres procesos vivos, desde esa versión, y el enlace donde debe
  local s pid real
  for s in web api ai; do
    pid="$(cut -f3 "$T/pm2/auditmind-$s" 2>/dev/null)"
    real="$(readlink "/proc/${pid:-x}/cwd")"
    [ "$(cat "$real/../../VERSION.txt" 2>/dev/null)" = "$1" ] || mal "auditmind-$s corre desde «$real» y se esperaba $1"
  done
  if [ "$1" = v0 ]; then
    [ ! -L "$D/auditmind-current" ] || mal "quedó el enlace auditmind-current"
  else
    [ "$(cat "$D/auditmind-current/VERSION.txt" 2>/dev/null)" = "$1" ] || mal "el enlace no apunta a $1"
  fi
}
versiones() { # cuántas carpetas de versión deben quedar
  local n
  n="$(find "$D/auditmind-releases" -mindepth 1 -maxdepth 1 2>/dev/null | wc -l)"
  [ "$n" = "$1" ] || mal "quedaron $n versiones y se esperaban $1"
}
guardo() { [ -f "$T/guardado" ] || mal "no guardó la lista de PM2"; ! grep -q cand "$T/guardado" || mal "guardó la candidata en la lista"; }
no_guardo() { [ ! -f "$T/guardado" ] || mal "guardó la lista de PM2"; }
produccion_intacta() { # v; ningún proceso de producción se tocó
  produccion_en "$1"
  ! grep -qE '^pm2 (delete|start .*--only) auditmind-(web|api|ai)$' "$T/llamadas" || mal "tocó procesos de producción"
  no_guardo
}
siempre() { # lo que vale para todos los casos
  ! grep PROHIBIDO "$T/llamadas" || mal "usó una orden prohibida"
  ! compgen -G "$T/pm2/auditmind-cand-*" >/dev/null || mal "quedó viva la candidata"
  ! grep -rq SECRETO "$T/salidas" "$D/auditmind-shared/registros" 2>/dev/null || mal "mostró una clave"
  [ -z "$(find "$D/auditmind-shared/registros" -type f ! -perm 600 2>/dev/null)" ] || mal "un registro no tiene permiso 600"
  [ -f "$T/pm2/otro-proyecto" ] || mal "desapareció el proyecto ajeno"
  [ "$(cat "$R/VERSION.txt")" = "$VIEJA" ] || mal "cambió la carpeta de siempre"
  if [ -d "$D/auditmind-shared" ]; then flock -n "$D/auditmind-shared/despliegue.lock" true || mal "quedó tomado el turno"; fi
}

caso() { # nombre, función
  [[ $1 == *"$FILTRO"* ]] || return 0
  casos=$((casos + 1))
  malo=0
  montar
  "$2"
  siempre
  if [ $malo = 0 ]; then echo "ok    $1"; else echo "FALLA $1"; sed 's/^/        | /' "$T/salida"; fi
  desmontar
}

# ── Casos ────────────────────────────────────────────────────────────────────

falla_antes() { # lo que falla y lo que debe decir; producción no se entera y no quedan restos
  FALLA="$1" desplegar
  [ "$CODIGO" != 0 ] || mal "terminó bien"
  dice "$2"
  produccion_intacta v0
  versiones 0
}

primera_vez() {
  desplegar; termina 0; produccion_en v1; versiones 1; guardo
  [ "$(cat "$D/auditmind-shared/anterior")" = metodo-anterior ] || mal "no anotó el método anterior"
  [ -L "$D/auditmind-current/apps/ai-service/venv" ] || mal "el entorno de Python no es un enlace"
  [ -f "$D/auditmind-current/apps/web/.next/static/chunks/v0.js" ] || mal "no conservó los archivos estáticos de la versión anterior"
  no_llamo "pg_dump" # había un respaldo reciente
  # La IA, la API y la web, en ese orden.
  [ "$(grep -oE -- '--only auditmind-[a-z]+' "$T/llamadas" | tr '\n' ' ')" = "--only auditmind-ai --only auditmind-api --only auditmind-web " ] || mal "orden de reinicio"
}
ida_y_vuelta() {
  desplegar; poner_version v2; desplegar; termina 0; produccion_en v2; versiones 2; guardo
  dice "Entorno de Python reutilizado"
  [ -f "$D/auditmind-current/apps/web/.next/static/chunks/v1.js" ] || mal "no conservó los estáticos de v1"
  [ ! -f "$D/auditmind-current/apps/web/.next/static/chunks/v0.js" ] || mal "arrastró los estáticos de v0"
  volver; termina 0; produccion_en v1; versiones 2
  volver; termina 1; dice "indique a cuál"; produccion_en v1
  volver "$(basename "$(find "$D/auditmind-releases" -mindepth 1 -maxdepth 1 | sort | tail -1)")"; termina 0; produccion_en v2
}
volver_metodo_anterior() {
  desplegar; rm -f "$T/guardado"; volver; termina 0; produccion_en v0; guardo
  poner_version v2; desplegar; termina 0; produccion_en v2
  volver --metodo-anterior; termina 0; produccion_en v0
}
volver_invalido() {
  desplegar; : >"$T/llamadas"; rm -f "$T/guardado"
  volver ../../etc; termina 1; volver 20200101-000000-abcdef1; termina 1; dice "Versiones disponibles"
  rm "$R/apps/api/dist/main.js"; volver; termina 1; dice "faltan archivos"
  produccion_intacta v1
}
volver_que_falla() {
  desplegar; rm -f "$T/guardado"; export FALLA=responde-api MALA=v0
  volver; termina 1; no_guardo; dice "A MANO"; produccion_en v0
}
conserva_tres() {
  local i
  for i in 1 2 3 4 5; do
    poner_version "v$i"; if [ "$i" = 5 ]; then echo "x==2" >"$T/fuente/apps/ai-service/requirements.txt"; fi
    desplegar; termina 0
  done
  produccion_en v5; versiones 3
  [ "$(find "$D/auditmind-shared/venvs" -mindepth 1 -maxdepth 1 | wc -l)" = 2 ] || mal "los entornos de Python no son 2"
  volver; produccion_en v4
}
solo_revisar() {
  desplegar --solo-revisar; termina 0; produccion_intacta v0; versiones 0; no_llamo "^next"; no_llamo "^docker"; no_llamo "^pm2 start"
  ESQUEMA=1 desplegar --solo-revisar; termina 1; dice "falta aplicar SQL"; produccion_intacta v0; versiones 0
}
solo_candidata() { desplegar --solo-candidata; termina 0; llamo "^pm2 start"; produccion_intacta v0; versiones 0; }
esquema_incompleto() { ESQUEMA=1 falla_antes "" "falta aplicar SQL"; ESQUEMA=2 falla_antes "" "no se pudo revisar el esquema"; no_llamo "^pm2 start"; }
sql_nuevo() {
  echo x >"$T/fuente/infrastructure/db-migrations/2027-01-nuevo.sql"; echo x >"$T/fuente/infrastructure/db-migrations/2027-01-nuevo.REVERSA.sql"
  desplegar; termina 0; dice "2027-01-nuevo.sql"; ! grep -q "2027-01-viejo\|REVERSA" "$T/salida" || mal "avisó de SQL que no era nuevo"
}
ecosystem_viejo() { # un archivo que ignora el modo candidata tocaría producción
  echo 'module.exports = { apps: [{ name: "auditmind-web", cwd: "/x", env: { PORT: 3008 } }] };' >"$T/fuente/ecosystem.config.cjs"
  falla_antes "" "no define la candidata"; no_llamo "^pm2 start"
}
respaldo_viejo() { touch -d '30 hours ago' "$T"/respaldos/*; desplegar; termina 0; llamo "pg_dump"; [ "$(find "$T/respaldos" -type f | wc -l)" = 2 ] || mal "no sacó otro respaldo"; }
respaldo_cortado() { echo "a medias" >"$(echo "$T"/respaldos/*)"; touch -d '1 hour ago' "$T"/respaldos/*; desplegar; termina 0; dice "no se puede leer completo"; llamo "pg_dump"; }
respaldo_falla() { rm "$T"/respaldos/*; falla_antes volcado "no se pudo sacar el respaldo"; no_llamo "^pm2 start"; }
webpack_reintento() { FALLA=webpack desplegar; termina 0; produccion_en v1; [ "$(grep -c '^npm ci' "$T/llamadas")" = 2 ] || mal "no reinstaló"; }
regreso() { # lo que falla en v2 después del cambio, desde v1
  desplegar; rm -f "$T/guardado"; poner_version v2
  FALLA="$1" desplegar; termina 1; produccion_en v1; versiones 1; no_guardo; dice "Producción volvió a"
  [ "$(cat "$D/auditmind-shared/anterior")" = metodo-anterior ] || mal "no restauró la versión anterior anotada"
}
regreso_ia() { regreso responde-ai; no_llamo_web_v2; }
no_llamo_web_v2() { [ "$(grep -c 'only auditmind-web' "$T/llamadas")" = 2 ] || mal "siguió con la web aunque la IA falló"; }
regreso_api() { regreso arranque-auditmind-api; }
regreso_web() { regreso responde-web; }
regreso_final() { regreso final; }
regreso_carpeta() { # PM2 arranca desde otra carpeta: responde, pero es la versión vieja
  FALLA=carpeta desplegar; termina 1; dice "debía correr desde"; produccion_en v0; versiones 0
}
regreso_primera_vez() { MALA=v1 FALLA=responde-api desplegar; termina 1; produccion_en v0; versiones 0; no_guardo; [ ! -f "$D/auditmind-shared/anterior" ] || mal "quedó anotada una anterior"; }
regreso_falla() {
  MALA=todas FALLA=responde-api desplegar; termina 1; dice "EL REGRESO TAMBIÉN FALLÓ"; dice "pm2 start $R/ecosystem.config.cjs"; versiones 1; no_guardo
}
candidata_falla() { MALA=v1 falla_antes responde-cand-web "no pasó la prueba"; MALA=v1 falla_antes arranque-auditmind-cand-ai "no pasó la prueba"; }
proyecto_ajeno() { FALLA=ajeno desplegar; termina 0; produccion_en v1; no_guardo; dice "NO se guardó la lista"; }
sin_demonio() { echo 999999 >"$T/pm2home/pm2.pid"; desplegar; termina 1; dice "PM2 no está corriendo"; no_llamo "^pm2"; }
mezcla() { printf '9\tonline\t%s\t/otra/apps/api\n' "$(cut -f3 "$T/pm2/auditmind-api")" >"$T/pm2/auditmind-api"; desplegar; termina 1; dice "carpetas distintas"; }
deploy_viejo_despues() { # alguien usó deploy.sh después del método nuevo: el enlace existe, pero producción corre desde la carpeta de siempre
  desplegar
  (cd "$R" && for s in web api ai; do pm2 delete "auditmind-$s"; pm2 start "$R/ecosystem.config.cjs" --only "auditmind-$s"; done)
  poner_version v2; FALLA=responde-web desplegar; termina 1; produccion_en v0
}
turno_ocupado() {
  mkdir -p "$D/auditmind-shared"; printf '9\tonline\t0\t/x\n' >"$T/pm2/auditmind-cand-api"
  (flock -n 9; exec /bin/sleep 600) 9>>"$D/auditmind-shared/despliegue.lock" & local p=$!
  /bin/sleep 0.3
  desplegar; termina 1; dice "hay otro despliegue"
  [ -f "$T/pm2/auditmind-cand-api" ] || mal "borró la candidata de otro despliegue"
  rm -f "$T/pm2/auditmind-cand-api"; kill $p; wait $p 2>/dev/null
}
resto_de_otro() { # un despliegue cortado de golpe dejó la candidata, una carpeta y un entorno de Python a medias
  printf '9\tonline\t0\t/x\n' >"$T/pm2/auditmind-cand-api"
  mkdir -p "$D/auditmind-releases/20200101-000000-abcdef1" "$D/auditmind-shared/venvs/abc"
  desplegar; termina 0; produccion_en v1; versiones 1
  [ ! -d "$D/auditmind-shared/venvs/abc" ] || mal "no borró el entorno sin uso"
}
interrumpido() {
  FALLA=npm-lento setsid bash "$T/fuente/deploy/desplegar.sh" abcdef1 >"$T/salida" 2>&1 & local p=$!
  for _ in $(seq 100); do [ -f "$T/npm-en-curso" ] && break; /bin/sleep 0.1; done
  kill -TERM -- "-$p"; wait $p; CODIGO=$?
  termina 143; produccion_intacta v0; versiones 0
}
senal_en_el_cambio() { FALLA=senal desplegar; termina 0; produccion_en v1; guardo; }
terminal_cerrada() { # se corta la conexión: quien leía la salida desaparece, y el cambio debe terminar
  bash "$T/fuente/deploy/desplegar.sh" abcdef1 2>&1 | head -n 1 >"$T/salida"
  CODIGO=${PIPESTATUS[0]}; termina 0; produccion_en v1; guardo
  grep -q "Listo: producción corre" "$D"/auditmind-shared/registros/* || mal "el registro quedó incompleto"
}
env_incompleto() { sed -i '/NEXT_PUBLIC_API_URL/d' "$R/.env"; falla_antes "" "NEXT_PUBLIC_API_URL"; no_llamo "^npm"; }
env_suelto() { echo X=SECRETO >"$R/apps/api/.env"; desplegar; termina 0; dice "la versión nueva NO lo lleva"; }
argumentos() { correr desplegar.sh; termina 1; dice "Uso:"; correr desplegar.sh main; termina 1; correr desplegar.sh abcdef1 --otra; termina 1; correr desplegar.sh -- --x; termina 1; produccion_intacta v0; }

guiones_al_dia() {
  desplegar; termina 0; llamo "^git .* checkout"
  [ -f "$R/deploy/comprobar.sh" ] || mal "no actualizó los guiones de la carpeta de siempre"
  [ ! -e "$R/apps/api/src/auth/health.util.ts" ] || mal "cambió el código de la carpeta de siempre"
  poner_version v2; FALLA=checkout desplegar; termina 0; produccion_en v2; dice "NO use los guiones"
}
guiones_sin_cambio() { MALA=v1 FALLA=responde-api desplegar; termina 1; no_llamo "^git .* checkout"; }
deploy_viejo_bloqueado() {
  desplegar; : >"$T/llamadas"; rm -f "$T/guardado"
  correr deploy.sh; termina 1; dice "se despliega por versiones"; produccion_intacta v1; no_llamo "^git"; no_llamo "^npm"
  correr deploy.sh --otra; termina 1; dice "Uso:"; produccion_intacta v1
}
deploy_viejo_forzado() {
  local s pid
  desplegar; poner_version v3; VIEJA=v3
  FALLA=deploy-viejo correr deploy.sh --forzar-metodo-anterior; termina 0; dice "Deploy completado"; guardo
  [ ! -L "$D/auditmind-current" ] || mal "quedó el enlace auditmind-current"
  for s in web api ai; do
    pid="$(cut -f3 "$T/pm2/auditmind-$s" 2>/dev/null)"
    [[ $(readlink "/proc/${pid:-x}/cwd") == "$R"/apps/* ]] || mal "auditmind-$s no corre desde la carpeta de siempre"
  done
}
recargar_metodo_anterior() {
  correr recargar.sh api; termina 0; llamo "^recargado auditmind-api $R/ecosystem.config.cjs"
  no_llamo "^recargado auditmind-web"; no_llamo "^recargado auditmind-ai"; produccion_en v0; guardo
  correr recargar.sh; termina 1; dice "uso:"; correr recargar.sh otro; termina 1
}
recargar_version() {
  desplegar; : >"$T/llamadas"
  correr recargar.sh todo; termina 0; produccion_en v1; llamo "^recargado auditmind-web $D/auditmind-releases/"
  [ "$(grep -c '^recargado' "$T/llamadas")" = 3 ] || mal "no recargó los tres servicios"
  no_llamo "^recargado .* $R/ecosystem"
  FALLA=responde-api MALA=v1 correr recargar.sh api; termina 1; dice "no respondió"
}
clave() { sed -n "s/^$1=//p" "$R/.env"; }
rotada() { # la clave cambió, la anterior ya no vale y ninguna se mostró
  local nueva
  nueva="$(clave AI_SERVICE_INTERNAL_KEY)"
  termina 0; dice "LISTO: clave rotada"; guardo
  [[ $nueva =~ ^[0-9a-f]{48}$ ]] || mal "la clave del .env no cambió"
  [ -z "$(clave AI_SERVICE_INTERNAL_KEY_PREVIOUS)" ] || mal "quedó la clave anterior en el .env"
  ! grep -rqF "${nueva:-sin-clave}" "$T/salida" "$D/auditmind-shared" 2>/dev/null || mal "mostró la clave nueva"
}
rotar_metodo_anterior() { correr rotar-clave-interna.sh; rotada; llamo "^recargado auditmind-ai $R/ecosystem.config.cjs"; produccion_en v0; }
rotar_version() {
  desplegar; : >"$T/llamadas"; rm -f "$T/guardado"
  correr rotar-clave-interna.sh; rotada; produccion_en v1; llamo "^recargado auditmind-api $D/auditmind-releases/"; no_llamo "^recargado .* $R/ecosystem"
}
rotar_que_falla() {
  desplegar; : >"$T/llamadas"; rm -f "$T/guardado"
  FALLA=responde-ai MALA=v1 correr rotar-clave-interna.sh
  [ "$CODIGO" != 0 ] || mal "terminó bien"
  dice "se restaura el .env"; produccion_en v1; no_guardo
  [ "$(clave AI_SERVICE_INTERNAL_KEY)" = SECRETO-CLAVE-VIEJA ] || mal "no restauró el .env"
}

crear_falsos
caso "primera vez, desde el método anterior" primera_vez
caso "segundo despliegue, volver y avanzar de nuevo" ida_y_vuelta
caso "volver al método anterior y desplegar otra vez" volver_metodo_anterior
caso "volver rechaza destinos que no existen o están incompletos" volver_invalido
caso "volver a una versión que no responde" volver_que_falla
caso "conserva tres versiones y borra entornos sin uso" conserva_tres
caso "--solo-revisar" solo_revisar
caso "--solo-candidata" solo_candidata
caso "argumentos inválidos" argumentos
for par in "root|como root" "disco|GB libres" "puertos|puertos de prueba" "fetch|origin/main" "commit|no existe el commit" "rama|no está en origin/main" \
  "archive|extraer el código" "npm|npm ci falló" "npm-incompleto|sin instalar «nest»" "prisma|prisma generate falló" "venv|entorno de Python" \
  "pip|pip install falló" "nest|la API no compiló" "next|la web no compiló" "jlist|lista de PM2"; do
  paso() { falla_antes "${par%%|*}" "${par#*|}"; }
  if [ "${par%%|*}" = jlist ]; then paso() { FALLA=jlist desplegar; termina 1; dice "lista de PM2"; produccion_intacta v0; versiones 0; }; fi
  caso "falla antes del cambio: ${par%%|*}" paso
done
caso "falla antes del cambio: esquema incompleto o sin revisar" esquema_incompleto
caso "falla antes del cambio: ecosystem sin modo candidata" ecosystem_viejo
caso "falla antes del cambio: el respaldo" respaldo_falla
caso "falla antes del cambio: la candidata" candidata_falla
caso "falla antes del cambio: .env incompleto" env_incompleto
caso "avisa de un .env suelto" env_suelto
caso "avisa del SQL nuevo" sql_nuevo
caso "respaldo viejo: saca otro" respaldo_viejo
caso "respaldo cortado: saca otro" respaldo_cortado
caso "error conocido de webpack: reintenta" webpack_reintento
caso "falla después del cambio: la IA" regreso_ia
caso "falla después del cambio: la API no arranca" regreso_api
caso "falla después del cambio: la web" regreso_web
caso "falla después del cambio: la comprobación final" regreso_final
caso "falla después del cambio: corre desde otra carpeta" regreso_carpeta
caso "falla después del cambio: la primera vez" regreso_primera_vez
caso "falla después del cambio: y el regreso también" regreso_falla
caso "un proyecto ajeno cambió: no guarda la lista" proyecto_ajeno
caso "PM2 no está corriendo" sin_demonio
caso "procesos desde carpetas distintas" mezcla
caso "deploy.sh usado después del método nuevo" deploy_viejo_despues
caso "otro despliegue en curso" turno_ocupado
caso "restos de un despliegue cortado de golpe" resto_de_otro
caso "interrumpido mientras compila" interrumpido
caso "interrumpido durante el cambio" senal_en_el_cambio
caso "se corta la conexión" terminal_cerrada
caso "al terminar pone al día los guiones de la carpeta de siempre" guiones_al_dia
caso "si el despliegue falla no toca los guiones" guiones_sin_cambio
caso "deploy.sh se niega mientras se despliega por versiones" deploy_viejo_bloqueado
caso "deploy.sh forzado vuelve al método anterior" deploy_viejo_forzado
caso "recargar con el método anterior" recargar_metodo_anterior
caso "recargar una versión" recargar_version
caso "rotar la clave con el método anterior" rotar_metodo_anterior
caso "rotar la clave en una versión" rotar_version
caso "rotar la clave: si falla, restaura" rotar_que_falla

echo
echo "$casos casos, $errores errores."
[ $errores = 0 ] && [ $casos -gt 0 ]
