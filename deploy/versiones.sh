# shellcheck shell=bash
# Funciones comunes de deploy/desplegar.sh y deploy/volver.sh (se carga con `source`; no hace nada por sí solo).
# Diseño: docs/diseno-respaldos-y-despliegue.md §3.
#
# El VPS es compartido: aquí solo se tocan los procesos auditmind-*. Nunca se usa pm2 kill, update, resurrect ni «all».
# `pm2 jlist` trae las claves de todos los proyectos: se lee por tubería, no se guarda ni se imprime.

RAIZ="${AUDITMIND_RAIZ:-/home/deploy}" # solo el ensayo la cambia
REPO="$RAIZ/auditmind"                 # carpeta de siempre: .env, .git y el método anterior
VERSIONES="$RAIZ/auditmind-releases"
ENLACE="$RAIZ/auditmind-current"
COMPARTIDO="$RAIZ/auditmind-shared"
REGISTROS="$COMPARTIDO/registros"
# shellcheck disable=SC2034  # la usan los guiones que cargan este archivo
ARCHIVO_ANTERIOR="$COMPARTIDO/anterior" # a dónde regresa volver.sh si no se le indica versión
METODO_ANTERIOR="metodo-anterior"       # nombre con que se anota /home/deploy/auditmind
FORMA_VERSION='^[0-9]{8}-[0-9]{6}-[0-9a-f]{7,40}$'
AJENOS_AL_INICIO=""
PID_TEE=""

# Una variable heredada de la sesión cambiaría desde dónde arranca producción.
unset AUDITMIND_BASE AUDITMIND_CANDIDATA

titulo() { echo; echo "==> $*"; }
aviso() { echo "AVISO: $*" >&2; }
fallar() { echo "ERROR: $*" >&2; exit 1; }

# ── Requisitos ───────────────────────────────────────────────────────────────

requisitos_comunes() { # comandos que hacen falta
  [ "$(id -u)" != 0 ] || fallar "no corra este script como root: use el usuario deploy."
  local c
  for c in "$@" node pm2 curl flock readlink; do command -v "$c" >/dev/null || fallar "falta el comando «$c»."; done
  [ -r "$REPO/.env" ] || fallar "no se puede leer $REPO/.env"
  [ ! -e "$ENLACE" ] || [ -L "$ENLACE" ] || fallar "$ENLACE existe y no es un enlace: revíselo a mano."
  # Si el demonio no corre, cualquier orden de pm2 levantaría uno vacío y «pm2 save» borraría de la lista a los demás proyectos.
  local pid
  pid="$(cat "${PM2_HOME:-$HOME/.pm2}/pm2.pid" 2>/dev/null || true)"
  { [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; } || fallar "PM2 no está corriendo para el usuario $(id -un) (se buscó en ${PM2_HOME:-$HOME/.pm2})."
}

# Un solo despliegue o regreso a la vez.
tomar_turno() {
  mkdir -p "$VERSIONES" "$COMPARTIDO/venvs" "$REGISTROS"
  exec 9>>"$COMPARTIDO/despliegue.lock"
  flock -n 9 || fallar "hay otro despliegue, regreso o respaldo en curso."
}

# Copia la salida a un registro. tee no atiende señales ni se cae si se corta la conexión SSH: el cambio debe poder terminar.
abrir_registro() {
  local archivo
  archivo="$REGISTROS/$(date +%Y%m%d-%H%M%S)-$1.log"
  (umask 077 && : >>"$archivo")
  exec > >(trap '' HUP INT TERM PIPE; exec tee -p -a "$archivo" 9>&-) 2>&1
  PID_TEE=$!
  echo "Registro: $archivo"
}

cerrar_registro() {
  [ -n "$PID_TEE" ] || return 0
  exec >&- 2>&-
  local _
  for _ in $(seq 50); do kill -0 "$PID_TEE" 2>/dev/null || break; sleep 0.1; done
}

# Siempre dentro de un subshell. Se cargan igual que en deploy.sh: lo que ya está en el entorno gana sobre lo que lee dotenv,
# así que una clave vieja de la sesión se quedaría si no se pisa aquí.
cargar_env() {
  unset AI_SERVICE_INTERNAL_KEY AI_SERVICE_INTERNAL_KEY_PREVIOUS INTERNAL_API_KEY INTERNAL_API_KEY_PREVIOUS
  set -a
  # shellcheck disable=SC1091
  . "$REPO/.env"
  set +a
}

# ── PM2 ──────────────────────────────────────────────────────────────────────

pm2_() { pm2 "$@" 9>&-; } # sin heredar el turno: un proceso que lo conservara bloquearía el próximo despliegue

# Una línea por proceso: nombre, número, estado, pid y carpeta configurada (separados por tabulador). Nada más sale de jlist.
estado_pm2() {
  pm2_ jlist 2>/dev/null | node -e '
    let s = "";
    process.stdin.on("data", (d) => (s += d)).on("end", () => {
      try {
        const lista = JSON.parse(s.slice(s.search(/\[\s*[{\]]/), s.lastIndexOf("]") + 1));
        for (const p of lista) console.log([p.name, p.pm_id, p.pm2_env.status, p.pid || 0, p.pm2_env.pm_cwd].join("\t"));
      } catch { console.error("No se pudo leer la lista de PM2."); process.exit(1); }
    });'
}

ajenos() { estado_pm2 | awk -F'\t' '$1 !~ /^auditmind-(cand-)?(web|api|ai)$/ { print $1, $2, $3 }' | sort; }

borrar_proceso() { # nombre; no es error que no exista
  local lista
  lista="$(estado_pm2)" || return 1
  grep -q "^$1"$'\t' <<<"$lista" || return 0
  pm2_ delete "$1" >/dev/null
}

borrar_candidata() {
  local s mal=0
  for s in web api ai; do borrar_proceso "auditmind-cand-$s" || mal=1; done
  return $mal
}

carpeta_de() { case "$1" in ai) echo apps/ai-service ;; *) echo "apps/$1" ;; esac; }

corre_desde() { # nombre, carpeta real esperada
  local lista estado pid real
  lista="$(estado_pm2)" || return 1
  IFS=$'\t' read -r _ _ estado pid _ < <(grep "^$1"$'\t' <<<"$lista") || { echo "FALLO $1: no está en PM2" >&2; return 1; }
  real="$(readlink "/proc/$pid/cwd" 2>/dev/null || true)"
  [ "$estado" = online ] && [ "$real" = "$(readlink -f "$2")" ] && return 0
  echo "FALLO $1: estado «$estado», corre desde «${real:-?}» y debía correr desde «$2»" >&2
  return 1
}

esperar_http() { # descripción, URL, intentos (uno cada 2 s)
  local _ codigo=""
  for _ in $(seq "$3"); do
    codigo="$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$2" || true)"
    [ "$codigo" = 200 ] && { echo "ok    $1 responde"; return 0; }
    sleep 2
  done
  echo "FALLO $1: no respondió 200 (última respuesta: ${codigo:-ninguna})" >&2
  return 1
}

mostrar_registro() { # nombre del proceso
  echo "--- Últimas líneas de $1"
  pm2_ logs "$1" --nostream --lines 40 2>&1 | sed -E 's#(postgres(ql)?|redis)://[^[:space:]]+#\1://…#g' || true
}

# Guarda la lista de PM2 (la que se levanta si el servidor se reinicia) solo si ningún proyecto ajeno cambió: la lista es de todos.
guardar_pm2() {
  local _ ahora
  for _ in 1 2 3; do
    ahora="$(ajenos)" && [ "$ahora" = "$AJENOS_AL_INICIO" ] && { pm2_ save >/dev/null && echo "Lista de PM2 guardada." && return 0; }
    sleep 5
  done
  aviso "NO se guardó la lista de PM2: otro proyecto cambió de estado durante el proceso, o PM2 no respondió."
  aviso "Revise «pm2 list» y, cuando los demás proyectos estén como deben, ejecute: pm2 save"
  aviso "Mientras tanto, si el servidor se reinicia, PM2 levantará la lista anterior."
  return 1
}

# ── Versiones ────────────────────────────────────────────────────────────────

ruta_de() { if [ "$1" = "$METODO_ANTERIOR" ]; then echo "$REPO"; else echo "$VERSIONES/$1"; fi; }

esta_compilada() { # carpeta
  [ -f "$1/ecosystem.config.cjs" ] && [ -f "$1/apps/api/dist/main.js" ] && [ -f "$1/apps/web/.next/BUILD_ID" ] && [ -x "$1/apps/ai-service/venv/bin/uvicorn" ]
}

# Qué está en producción según PM2, no según el enlace: si alguien usó deploy.sh después, el enlace miente.
version_en_uso() {
  local lista s base primera=""
  lista="$(estado_pm2)" || return 1
  for s in ai api web; do
    base="$(awk -F'\t' -v n="auditmind-$s" '$1 == n { print $5; exit }' <<<"$lista")"
    [ -n "$base" ] || { echo "PM2 no tiene el proceso auditmind-$s." >&2; return 1; }
    base="${base%/"$(carpeta_de "$s")"}"
    [ -z "$primera" ] || [ "$base" = "$primera" ] || { echo "Los procesos auditmind-* corren desde carpetas distintas ($primera y $base)." >&2; return 1; }
    primera="$base"
  done
  if [ "$primera" = "$REPO" ]; then echo "$METODO_ANTERIOR"; return 0; fi
  base="$(readlink -f "$primera" || true)"
  [ "$primera" = "$ENLACE" ] && [ "$(dirname "$base")" = "$(readlink -f "$VERSIONES")" ] && { basename "$base"; return 0; }
  echo "Los procesos auditmind-* corren desde una carpeta desconocida: $primera" >&2
  return 1
}

poner_enlace() { # versión; el cambio es atómico
  rm -f "$ENLACE.tmp" && ln -s "$VERSIONES/$1" "$ENLACE.tmp" && mv -T "$ENLACE.tmp" "$ENLACE"
}

# Borrar y crear, en lugar de recargar: así PM2 toma siempre la carpeta, los argumentos y el entorno de ESA versión.
# En modo fork la recarga también detiene y arranca, así que el corte es el mismo.
iniciar_servicio() { # ai|api|web, carpeta real de la versión
  local nombre="auditmind-$1" url
  case "$1" in
    ai) url=http://127.0.0.1:8003/health ;;
    api) url=http://127.0.0.1:4003/api/v1/auth/health ;;
    web) url=http://127.0.0.1:3008/login ;;
  esac
  borrar_proceso "$nombre" || { echo "FALLO $nombre: PM2 no lo pudo detener" >&2; return 1; }
  (cargar_env; pm2_ start "$2/ecosystem.config.cjs" --only "$nombre" >/dev/null) || { echo "FALLO $nombre: PM2 no lo pudo arrancar" >&2; return 1; }
  esperar_http "$nombre" "$url" 60 && corre_desde "$nombre" "$2/$(carpeta_de "$1")"
}

# Pone en producción una versión ya compilada (o el método anterior). Con «seguir» intenta los tres servicios aunque uno falle.
activar() { # versión, parar|seguir
  local carpeta s mal=0
  carpeta="$(ruta_de "$1")"
  if [ "$1" != "$METODO_ANTERIOR" ]; then poner_enlace "$1" || { echo "FALLO: no se pudo cambiar $ENLACE" >&2; return 1; }; fi
  for s in ai api web; do
    iniciar_servicio "$s" "$carpeta" && continue
    mal=1
    mostrar_registro "auditmind-$s"
    [ "$2" = seguir ] || return 1
  done
  # Al final: hasta aquí algún proceso podía depender del enlace.
  if [ "$1" = "$METODO_ANTERIOR" ]; then rm -f "$ENLACE"; fi
  [ "$mal" = 0 ] || return 1
  comprobar_en "$carpeta"
}

# La salud de la API informa de la IA desde la tanda 2 (auth/health.util.ts). Se mira el CÓDIGO y no si hay comprobar.sh:
# los guiones de la carpeta de siempre se actualizan en cada despliegue, pero lo compilado allí sigue siendo lo anterior.
salud_informa_ia() { [ -f "$1/apps/api/src/auth/health.util.ts" ] && [ -f "$1/deploy/comprobar.sh" ]; } # carpeta

comprobar_en() { # carpeta cuya comprobación se usa (cada versión sabe qué debe responder)
  # Sin «return» suelto: dentro de un trap devolvería el código anterior al trap, no el de la comprobación.
  if salud_informa_ia "$1"; then
    bash "$1/deploy/comprobar.sh"
  else
    SALUD_SIN_IA=1 bash "$AQUI/comprobar.sh"
  fi
}

ordenes_a_mano() { # versión a la que hay que regresar
  echo "Para regresar A MANO a «$1», como el usuario $(id -un):"
  echo "    set -a; . $REPO/.env; set +a; unset AUDITMIND_BASE AUDITMIND_CANDIDATA"
  echo "    for p in web api ai; do pm2 delete auditmind-\$p; done"
  if [ "$1" = "$METODO_ANTERIOR" ]; then echo "    rm -f $ENLACE"; else echo "    ln -sfn $VERSIONES/$1 $ENLACE"; fi
  echo "    pm2 start $(ruta_de "$1")/ecosystem.config.cjs"
  if salud_informa_ia "$(ruta_de "$1")"; then echo "    bash $(ruta_de "$1")/deploy/comprobar.sh"; else echo "    SALUD_SIN_IA=1 bash $AQUI/comprobar.sh"; fi
}

listar_versiones() { # las que pasaron la prueba, de la más nueva a la más vieja
  local d v
  for d in "$VERSIONES"/*/; do
    v="$(basename "$d")"
    if [[ $v =~ $FORMA_VERSION ]] && [ -f "$d.version-lista" ]; then echo "$v"; fi
  done | sort -r
}
