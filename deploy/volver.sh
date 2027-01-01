#!/usr/bin/env bash
# Regresa producción a una versión que ya está compilada en el servidor. Tarda cerca de un minuto: no recompila.
#   bash /home/deploy/auditmind-current/deploy/volver.sh                       a la que estaba antes del último despliegue
#   bash /home/deploy/auditmind-current/deploy/volver.sh <versión>             a una versión concreta
#   bash /home/deploy/auditmind-current/deploy/volver.sh --metodo-anterior     a /home/deploy/auditmind (antes de las versiones)
# Como usuario `deploy`, nunca root. NO revierte SQL ni datos: solo cambia el código que corre.
set -euo pipefail
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=deploy/versiones.sh
source "$AQUI/versiones.sh"

disponibles() {
  echo "Versiones disponibles (la más nueva primero):" >&2
  listar_versiones | sed 's/^/  /' >&2
  if esta_compilada "$REPO"; then echo "  --metodo-anterior" >&2; fi
}

main() {
  local destino="${1:-}" actual
  [ $# -le 1 ] || fallar "uso: volver.sh [<versión> | --metodo-anterior]"
  requisitos_comunes tee
  tomar_turno

  if [ -z "$destino" ]; then
    destino="$(cat "$ARCHIVO_ANTERIOR" 2>/dev/null || true)"
    [ -n "$destino" ] || { disponibles; fallar "no hay una versión anterior anotada: indique a cuál quiere regresar."; }
  fi
  [ "$destino" != "--$METODO_ANTERIOR" ] || destino="$METODO_ANTERIOR"
  if [ "$destino" != "$METODO_ANTERIOR" ]; then
    { [[ $destino =~ $FORMA_VERSION ]] && [ -f "$VERSIONES/$destino/.version-lista" ]; } || { disponibles; fallar "«$destino» no es una versión disponible."; }
  fi
  esta_compilada "$(ruta_de "$destino")" || fallar "a $(ruta_de "$destino") le faltan archivos compilados: no se puede arrancar desde ahí."

  actual="$(version_en_uso)" || { aviso "no se pudo saber qué versión está en uso; se sigue con el regreso."; actual=""; }
  AJENOS_AL_INICIO="$(ajenos)" || fallar "no se pudo leer la lista de PM2."
  abrir_registro volver

  # Cortarlo a la mitad dejaría servicios detenidos.
  trap '' HUP INT TERM
  titulo "Regresando de «${actual:-desconocida}» a «$destino»"
  if ! activar "$destino" seguir; then
    echo "ERROR: «$destino» quedó puesta pero no todo responde. No se guardó la lista de PM2." >&2
    if [ -n "$actual" ] && [ "$actual" != "$destino" ]; then ordenes_a_mano "$actual"; fi
    cerrar_registro
    exit 1
  fi
  # Sin anotar otra «anterior»: repetir volver.sh por error regresaría justo a la versión de la que se huyó.
  rm -f "$ARCHIVO_ANTERIOR"
  borrar_candidata || aviso "no se pudieron borrar los procesos auditmind-cand-*."
  guardar_pm2 || true
  echo
  echo "Listo: producción corre «$destino»."
  if [ -n "$actual" ] && [ "$actual" != "$destino" ]; then echo "Para poner de nuevo la que estaba: bash $AQUI/volver.sh ${actual/#$METODO_ANTERIOR/--$METODO_ANTERIOR}"; fi
  cerrar_registro
}

{ main "$@"; exit; }
