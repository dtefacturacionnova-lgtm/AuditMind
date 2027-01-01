#!/usr/bin/env bash
# Aplica un cambio del .env sin recompilar: recarga la versión QUE ESTÁ EN PRODUCCIÓN, sea cual sea el método con que se desplegó.
#   bash deploy/recargar.sh <api|ai|web|todo>
# Como usuario `deploy`, nunca root. No usar «pm2 reload ecosystem.config.cjs» a mano: desde la carpeta vieja mezclaría versiones.
set -euo pipefail
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=deploy/versiones.sh
source "$AQUI/versiones.sh"

main() {
  local que="${1:-}" actual eco s url
  case "$que" in api | ai | web | todo) ;; *) fallar "uso: recargar.sh <api|ai|web|todo>" ;; esac
  requisitos_comunes
  if [ -d "$COMPARTIDO" ]; then tomar_turno; fi # que no coincida con un despliegue
  actual="$(version_en_uso)" || fallar "no se sabe qué versión está en producción. Revise «pm2 list»."
  eco="$(ruta_de "$actual")/ecosystem.config.cjs"
  [ -f "$eco" ] || fallar "no existe $eco"
  AJENOS_AL_INICIO="$(ajenos)" || fallar "no se pudo leer la lista de PM2."

  titulo "Recargando «$que» de «$actual»"
  for s in ai api web; do
    [ "$que" = todo ] || [ "$que" = "$s" ] || continue
    (cargar_env; pm2_ reload "$eco" --only "auditmind-$s" --update-env >/dev/null) || fallar "PM2 no pudo recargar auditmind-$s."
    case $s in
      ai) url=http://127.0.0.1:8003/health ;;
      api) url=http://127.0.0.1:4003/api/v1/auth/health ;;
      web) url=http://127.0.0.1:3008/login ;;
    esac
    esperar_http "auditmind-$s" "$url" 60 || fallar "auditmind-$s no respondió. Revise: pm2 logs auditmind-$s"
  done
  guardar_pm2 || true
}

{ main "$@"; exit; }
