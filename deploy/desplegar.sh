#!/usr/bin/env bash
# Despliegue por versiones: compila en una carpeta aparte, prueba la versión nueva en otros puertos y solo entonces la activa.
# Si algo falla antes del cambio, producción no se entera; si falla después, regresa solo a la versión anterior.
#   bash deploy/desplegar.sh <commit>                     despliega (el commit debe estar en origin/main)
#   bash deploy/desplegar.sh <commit> --solo-revisar      solo revisa si a la base le falta esquema; no compila ni arranca nada
#   bash deploy/desplegar.sh <commit> --solo-candidata    compila y prueba en los puertos aparte; no cambia producción
# Como usuario `deploy`, nunca root, y fuera de horas de trabajo: los análisis y transcripciones en curso se cortan.
# Para regresar a mano: deploy/volver.sh. Diseño: docs/diseno-respaldos-y-despliegue.md §3.
#
# NO aplica SQL. El freno compara tablas, columnas y enumeraciones; un SQL que solo cambia datos, índices o permisos no lo detecta (se avisa).
set -euo pipefail
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=deploy/versiones.sh
source "$AQUI/versiones.sh"

RESPALDOS="${BACKUP_DIR:-/home/deploy/backups}"
GB_LIBRES=15
VERSIONES_A_CONSERVAR=3

MODO=completo
VERSION=""
NUEVA=""
ORIGEN=""
ANTERIOR_PREVIA=""
CARPETA_CREADA=0
CAMBIO_A_MEDIAS=0
CONSERVAR=0

# ── Salida: pase lo que pase, sin candidata y con producción en una versión que responde ─────────────────────────────────────

al_salir() {
  local codigo=$?
  trap '' HUP INT TERM
  trap - EXIT
  set +e
  if [ "$CAMBIO_A_MEDIAS" = 1 ]; then regresar_solo; fi
  borrar_candidata || aviso "no se pudo borrar la candidata; hágalo a mano: pm2 delete auditmind-cand-web auditmind-cand-api auditmind-cand-ai"
  if [ "$CARPETA_CREADA" = 1 ] && [ "$CONSERVAR" = 0 ]; then rm -rf "$NUEVA"; fi
  if [ "$codigo" != 0 ]; then echo; echo "El despliegue NO se completó (código $codigo)."; fi
  cerrar_registro
  exit "$codigo"
}

regresar_solo() {
  titulo "La versión nueva falló: se regresa a «$ORIGEN»"
  if activar "$ORIGEN" seguir; then
    if [ -n "$ANTERIOR_PREVIA" ]; then echo "$ANTERIOR_PREVIA" >"$ARCHIVO_ANTERIOR"; else rm -f "$ARCHIVO_ANTERIOR"; fi
    echo "Producción volvió a «$ORIGEN» y responde bien."
    return 0
  fi
  CONSERVAR=1 # algún proceso puede seguir usando la carpeta nueva
  echo
  echo "ATENCIÓN: EL REGRESO TAMBIÉN FALLÓ. EL SERVICIO PUEDE ESTAR CAÍDO." >&2
  ordenes_a_mano "$ORIGEN"
}

# ── Pasos ────────────────────────────────────────────────────────────────────

revisar_requisitos() {
  local libres faltan f
  libres="$(df -Pk "$RAIZ" | awk 'NR == 2 { print int($4 / 1048576) }')"
  [ "$libres" -ge "$GB_LIBRES" ] || fallar "hay $libres GB libres y se necesitan $GB_LIBRES."
  # Solo se nombran: el valor no se muestra. Sin ellas la web compila, pero sin dirección de la API.
  # shellcheck disable=SC2016
  faltan="$(cargar_env; for v in DIRECT_URL NEXT_PUBLIC_API_URL NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY; do [ -n "${!v:-}" ] || echo -n " $v"; done)"
  [ -z "$faltan" ] || fallar "al .env le falta:$faltan"
  while read -r f; do
    aviso "existe $f y la versión nueva NO lo lleva: si tiene algo que haga falta, páselo a $REPO/.env."
  done < <(find "$REPO/apps" -maxdepth 2 -name '.env*' ! -name '*.example')
  [ "$MODO" = revisar ] || revisar_puertos
  if [ "$MODO" = completo ] && ! esta_compilada "$(ruta_de "$ORIGEN")"; then
    aviso "a la versión en uso le faltan archivos compilados: si la nueva falla, el regreso automático también fallará."
  fi
}

revisar_puertos() {
  local ocupados
  ocupados="$(ss -ltnH '( sport = :3018 or sport = :4013 or sport = :8013 )')" || fallar "no se pudo revisar qué puertos están libres."
  [ -z "$ocupados" ] || fallar "otro programa usa alguno de los puertos de prueba (3018, 4013 u 8013)."
}

resolver_commit() { # deja el commit completo en COMMIT
  git -C "$REPO" fetch --quiet origin main || fallar "no se pudo consultar origin/main."
  COMMIT="$(git -C "$REPO" rev-parse --verify --quiet "$1^{commit}")" || fallar "no existe el commit «$1»."
  git -C "$REPO" merge-base --is-ancestor "$COMMIT" origin/main || fallar "el commit «$1» no está en origin/main."
}

crear_carpeta() {
  VERSION="$(date +%Y%m%d-%H%M%S)-${COMMIT:0:7}"
  NUEVA="$VERSIONES/$VERSION"
  mkdir "$NUEVA" || fallar "no se pudo crear $NUEVA"
  CARPETA_CREADA=1
  git -C "$REPO" archive --format=tar "$COMMIT" | tar -x -C "$NUEVA" || fallar "no se pudo extraer el código."
  [ -f "$NUEVA/apps/api/scripts/comparar-esquema.js" ] || fallar "ese commit es anterior al despliegue por versiones: no trae la revisión del esquema."
}

# Sin cargar el .env: los guiones de instalación de terceros no tienen por qué ver las claves.
instalar_node() {
  local b
  # --include=dev: nest y typescript son de desarrollo y npm los omite si la sesión trae NODE_ENV=production.
  (cd "$NUEVA" && nice -n 10 npm ci --include=dev --no-audit --no-fund) || fallar "npm ci falló."
  for b in next nest prisma; do [ -x "$NUEVA/node_modules/.bin/$b" ] || fallar "npm ci terminó sin instalar «$b»."; done
  # generate no se conecta; solo exige que las variables existan.
  (cd "$NUEVA/apps/api" && DATABASE_URL=postgresql://x:x@localhost/x DIRECT_URL=postgresql://x:x@localhost/x ../../node_modules/.bin/prisma generate) || fallar "prisma generate falló."
}

# Un ecosystem.config.cjs de un commit viejo ignoraría el modo candidata y «pm2 start» tocaría producción antes de tiempo.
revisar_ecosystem() {
  local esperado real
  listar_apps() {
    # shellcheck disable=SC2016
    (cargar_env; node -e '
      for (const a of require(process.argv[1]).apps) console.log("APP", a.name, a.cwd, a.env.PORT || (/--port (\d+)/.exec(a.args) || [])[1]);
    ' "$NUEVA/ecosystem.config.cjs") | grep '^APP ' | sort
  }
  real="$(AUDITMIND_CANDIDATA=1 listar_apps)" || fallar "no se pudo leer ecosystem.config.cjs."
  esperado="$(printf 'APP auditmind-cand-%s\n' "ai $NUEVA/apps/ai-service 8013" "api $NUEVA/apps/api 4013" "web $NUEVA/apps/web 3018")"
  [ "$real" = "$esperado" ] || fallar "ecosystem.config.cjs no define la candidata como se espera: no se arranca nada."
  real="$(listar_apps)" || fallar "no se pudo leer ecosystem.config.cjs."
  esperado="$(printf 'APP auditmind-%s\n' "ai $ENLACE/apps/ai-service 8003" "api $ENLACE/apps/api 4003" "web $ENLACE/apps/web 3008")"
  [ "$real" = "$esperado" ] || fallar "ecosystem.config.cjs no apunta producción a $ENLACE: no se arranca nada."
}

instalar_python() {
  local huella venv
  huella="$({ cat "$NUEVA/apps/ai-service/requirements.txt" "$NUEVA/apps/ai-service/constraints.txt" &&
    python3.12 -c 'import platform, sys; print(sys.version, platform.machine())'; } | sha256sum | cut -c1-16)" || fallar "no se pudo calcular la huella del entorno de Python."
  venv="$COMPARTIDO/venvs/$huella"
  if [ -f "$venv/.completo" ] && [ -x "$venv/bin/uvicorn" ]; then
    echo "Entorno de Python reutilizado: $huella"
  else
    # Se crea en su ruta definitiva: un venv no se puede mover. La marca distingue uno que quedó a medias.
    echo "Entorno de Python nuevo: $huella"
    rm -rf "$venv"
    python3.12 -m venv "$venv" || fallar "no se pudo crear el entorno de Python."
    nice -n 10 "$venv/bin/pip" install --quiet --no-cache-dir -r "$NUEVA/apps/ai-service/requirements.txt" -c "$NUEVA/apps/ai-service/constraints.txt" ||
      fallar "pip install falló."
    [ -x "$venv/bin/uvicorn" ] || fallar "pip terminó sin instalar uvicorn."
    touch "$venv/.completo"
  fi
  ln -s "$venv" "$NUEVA/apps/ai-service/venv" || fallar "no se pudo enlazar el entorno de Python."
}

compilar_web() {
  (
    cd "$NUEVA/apps/web" || exit 1
    rm -rf .next ../../node_modules/.cache
    cargar_env # las NEXT_PUBLIC_* quedan dentro de lo compilado
    NODE_OPTIONS="--max-old-space-size=2048" nice -n 10 ../../node_modules/.bin/next build
  ) 2>&1 | tee "$NUEVA/.compilacion-web.log"
}

compilar() {
  (cd "$NUEVA/apps/api" && nice -n 10 ../../node_modules/.bin/nest build) || fallar "la API no compiló."
  if ! compilar_web; then
    grep -q "WebpackError is not a constructor" "$NUEVA/.compilacion-web.log" || fallar "la web no compiló."
    echo "Error conocido de la caché de webpack: se reinstala y se intenta una vez más."
    rm -rf "$NUEVA/node_modules"
    instalar_node
    compilar_web || fallar "la web no compiló en el segundo intento."
  fi
  esta_compilada "$NUEVA" || fallar "la compilación terminó sin errores, pero faltan archivos."
}

# Quien tenía la pantalla abierta pide archivos de la versión anterior: se copian los suyos, no los que ella heredó (crecería sin fin).
conservar_estaticos() {
  local viejos f
  viejos="$(ruta_de "$ORIGEN")/apps/web/.next"
  (cd "$NUEVA/apps/web/.next/static" && find . -type f) >"$NUEVA/apps/web/.next/estaticos-propios.txt" || fallar "la web compilada no trae archivos estáticos."
  [ -d "$viejos/static" ] || { aviso "la versión en uso no tiene archivos estáticos que conservar."; return 0; }
  while read -r f; do
    if [ -e "$NUEVA/apps/web/.next/static/$f" ] || [ ! -f "$viejos/static/$f" ]; then continue; fi
    mkdir -p "$(dirname "$NUEVA/apps/web/.next/static/$f")"
    cp -p "$viejos/static/$f" "$NUEVA/apps/web/.next/static/$f"
  done < <(cat "$viejos/estaticos-propios.txt" 2>/dev/null || (cd "$viejos/static" && find . -type f))
}

revisar_esquema() {
  local nuevos codigo=0
  nuevos="$(comm -13 <(listar_sql "$(ruta_de "$ORIGEN")") <(listar_sql "$NUEVA"))"
  if [ -n "$nuevos" ]; then
    aviso "esta versión trae SQL que la actual no tenía. Confirme que ya se aplicaron; la revisión siguiente no ve los que solo cambian datos, índices o permisos:"
    echo "$nuevos"
  fi
  (cargar_env; cd "$NUEVA/apps/api" && node scripts/comparar-esquema.js) || codigo=$?
  case $codigo in
    0) ;;
    1) fallar "falta aplicar SQL en la base. Producción no cambió." ;;
    *) fallar "no se pudo revisar el esquema de la base; sin esa revisión no se despliega. Producción no cambió." ;;
  esac
}

listar_sql() {
  (cd "$1/infrastructure/db-migrations" 2>/dev/null && find . -name '*.sql' ! -name '*.REVERSA.sql' ! -name '*.CONTEO.sql' ! -name '*PASO2*' | sed 's#^\./##' | sort) || true
}

# Lee el volcado completo (uno cortado a la mitad se detecta al final) y exige datos de la aplicación. No escribe nada.
respaldo_sirve() {
  docker run --rm -i --network none postgres:17 pg_restore --file=- <"$1" | grep -c '^COPY public\.' >/dev/null
}

ultimo_respaldo() { find "$RESPALDOS" -maxdepth 1 -name 'auditmind-*.dump' -mmin -1560 -printf '%T@ %p\n' 2>/dev/null | sort -n | tail -1 | cut -d' ' -f2-; }

asegurar_respaldo() {
  local archivo
  archivo="$(ultimo_respaldo)"
  if [ -n "$archivo" ]; then
    if respaldo_sirve "$archivo"; then echo "Hay un respaldo de menos de 26 horas: $archivo"; return 0; fi
    aviso "el respaldo $archivo no se puede leer completo; se saca otro."
  fi
  REPO_DIR="$REPO" BACKUP_DIR="$RESPALDOS" bash "$NUEVA/deploy/respaldo-bd.sh" || fallar "no se pudo sacar el respaldo de la base."
  archivo="$(ultimo_respaldo)"
  { [ -n "$archivo" ] && respaldo_sirve "$archivo"; } || fallar "el respaldo recién sacado no se puede leer completo."
}

probar_candidata() {
  local s
  revisar_puertos
  (cargar_env; AUDITMIND_CANDIDATA=1 pm2_ start "$NUEVA/ecosystem.config.cjs" >/dev/null) || fallar "PM2 no pudo arrancar la candidata."
  # La IA primero: es la más lenta y comprobar.sh pregunta por ella una sola vez.
  if esperar_http "auditmind-cand-ai" http://127.0.0.1:8013/health 90 &&
    WEB_LOCAL_URL=http://127.0.0.1:3018 API_LOCAL_URL=http://127.0.0.1:4013/api/v1 comprobar_en "$NUEVA" &&
    corre_desde auditmind-cand-ai "$NUEVA/apps/ai-service" && corre_desde auditmind-cand-api "$NUEVA/apps/api" && corre_desde auditmind-cand-web "$NUEVA/apps/web"; then
    return 0
  fi
  for s in ai api web; do mostrar_registro "auditmind-cand-$s"; done
  fallar "la versión nueva no pasó la prueba. Producción no cambió."
}

cambiar() {
  ANTERIOR_PREVIA="$(cat "$ARCHIVO_ANTERIOR" 2>/dev/null || true)"
  # Desde aquí no se atienden interrupciones: o queda la nueva o se regresa a la anterior.
  trap '' HUP INT TERM
  touch "$NUEVA/.version-lista"
  CAMBIO_A_MEDIAS=1
  echo "$ORIGEN" >"$ARCHIVO_ANTERIOR"
  activar "$VERSION" parar || fallar "la versión nueva no respondió bien en producción."
  CAMBIO_A_MEDIAS=0
  CONSERVAR=1
}

# Conserva las últimas versiones, la activa y la anterior. También borra lo que dejó un despliegue cortado de golpe.
limpiar_viejas() {
  local d v conservar enlace usados
  conservar="$(listar_versiones | head -n "$VERSIONES_A_CONSERVAR"; echo "$VERSION"; echo "$ORIGEN")"
  for d in "$VERSIONES"/*/; do
    v="$(basename "$d")"
    [[ $v =~ $FORMA_VERSION ]] || continue
    if grep -qxF "$v" <<<"$conservar"; then continue; fi
    echo "Se borra la versión $v"
    rm -rf "${VERSIONES:?}/$v"
  done
  usados="$(for enlace in "$VERSIONES"/*/apps/ai-service/venv; do readlink "$enlace" || true; done)"
  for d in "$COMPARTIDO"/venvs/*/; do
    [ -d "$d" ] || continue
    if grep -qxF "${d%/}" <<<"$usados"; then continue; fi
    echo "Se borra el entorno de Python $(basename "$d")"
    rm -rf "$d"
  done
}

# La carpeta de siempre conserva los guiones de cuando dejó de usarse: un deploy.sh o una rotación de clave lanzados desde allí
# no sabrían de las versiones. Se le pone solo deploy/ al día; el código y lo compilado allí no cambian (volver.sh los necesita).
actualizar_guiones() {
  git -C "$REPO" checkout --quiet "$COMMIT" -- deploy ||
    aviso "no se actualizó $REPO/deploy: NO use los guiones de esa carpeta; use los de $ENLACE/deploy."
}

uso() { echo "Uso: desplegar.sh <commit> [--solo-revisar | --solo-candidata]" >&2; exit 1; }

main() {
  local pedido="${1:-}"
  { [ $# -ge 1 ] && [ $# -le 2 ] && [[ $pedido =~ ^[0-9a-f]{7,40}$ ]]; } || uso
  case "${2:-}" in
    "") ;;
    --solo-revisar) MODO=revisar ;;
    --solo-candidata) MODO=candidata ;;
    *) uso ;;
  esac
  requisitos_comunes git npm python3.12 docker ss tar nice tee sha256sum
  tomar_turno
  # A partir de aquí el turno es nuestro: una candidata que exista es resto de un despliegue cortado.
  trap al_salir EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
  abrir_registro desplegar

  titulo "Requisitos"
  borrar_candidata || fallar "no se pudo borrar una candidata anterior."
  AJENOS_AL_INICIO="$(ajenos)" || fallar "no se pudo leer la lista de PM2."
  ORIGEN="$(version_en_uso)" || fallar "no se sabe qué versión está en producción, así que no habría a dónde regresar. Revise «pm2 list» o use volver.sh."
  echo "En producción: $ORIGEN"
  revisar_requisitos
  resolver_commit "$pedido"

  titulo "Código"
  crear_carpeta
  echo "Versión nueva: $VERSION"
  titulo "Dependencias de Node"
  instalar_node
  if [ "$MODO" = revisar ]; then
    titulo "Esquema de la base"
    revisar_esquema
    echo; echo "Revisión terminada: la base tiene lo que este código usa. No se cambió nada."
    return
  fi
  revisar_ecosystem
  titulo "Entorno de Python"
  instalar_python
  titulo "Compilación"
  compilar
  conservar_estaticos
  titulo "Esquema de la base"
  revisar_esquema
  titulo "Respaldo de la base"
  asegurar_respaldo
  titulo "Prueba de la versión nueva en puertos aparte"
  probar_candidata
  if [ "$MODO" = candidata ]; then
    echo; echo "La versión nueva pasó la prueba. Producción no cambió (sigue en «$ORIGEN»)."
    return
  fi

  titulo "Cambio a la versión nueva"
  cambiar
  borrar_candidata || aviso "no se pudo borrar la candidata; se intentará de nuevo al salir."
  guardar_pm2 || true
  actualizar_guiones
  limpiar_viejas || aviso "no se pudieron borrar todas las versiones viejas."
  echo
  echo "Listo: producción corre $VERSION."
  echo "Para regresar a «$ORIGEN»: bash $ENLACE/deploy/volver.sh"
}

{ main "$@"; exit; }
