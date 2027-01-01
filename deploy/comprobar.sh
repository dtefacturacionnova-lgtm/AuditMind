#!/usr/bin/env bash
# Comprobación de humo después de un despliegue. Solo lee: no crea ni cambia datos.
#   bash deploy/comprobar.sh
# Termina con error si algo no responde como debe.
set -uo pipefail

WEB="${WEB_LOCAL_URL:-http://127.0.0.1:3008}"
API="${API_LOCAL_URL:-http://127.0.0.1:4003/api/v1}"
IA="${IA_LOCAL_URL:-http://127.0.0.1:8003}" # solo con SALUD_SIN_IA=1
INTENTOS="${INTENTOS:-10}"
fallos=0

codigo() { curl -s -o /dev/null -m 10 -w '%{http_code}' "$1"; }

comprobar() { # descripción, URL, código esperado
  local real=""
  for _ in $(seq "$INTENTOS"); do
    real=$(codigo "$2")
    [ "$real" = "$3" ] && { echo "ok    $1"; return; }
    sleep 3
  done
  echo "FALLO $1: se esperaba $3 y respondió $real"
  fallos=$((fallos + 1))
}

comprobar "pantalla de entrada"             "$WEB/login"          200
comprobar "portal del cliente"              "$WEB/portal"         200
comprobar "verificación de firmas"          "$WEB/verificar"      200
comprobar "el panel pide iniciar sesión"    "$WEB/dashboard"      307
comprobar "API y base de datos"             "$API/auth/health"    200
comprobar "el API rechaza sin sesión"       "$API/auth/me"        401

# SALUD_SIN_IA=1: se comprueba una versión anterior a la tanda 2, cuyo /auth/health no informa de la IA. Se le pregunta a ella directamente.
if [ "${SALUD_SIN_IA:-}" = 1 ]; then
  comprobar "servicio de IA"                "$IA/health"          200
elif curl -s -m 10 "$API/auth/health" | grep -q '"ai":true'; then
  echo "ok    servicio de IA"
else
  echo "FALLO servicio de IA: el API no logra hablar con él"
  fallos=$((fallos + 1))
fi

[ "$fallos" -eq 0 ] && echo "Todo respondió bien." || { echo "$fallos comprobaciones fallaron."; exit 1; }
