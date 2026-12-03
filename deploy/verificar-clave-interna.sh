#!/usr/bin/env bash
# SOLO LECTURA. Comprueba, SIN mostrar ninguna clave, que la clave interna API ↔ servicio de IA está bien puesta (docs/rotacion-clave-interna.md).
# Úsalo ANTES de desplegar (el servicio de IA no arranca sin la clave) y DESPUÉS (que todo exige clave y la API sigue hablando con la IA).
#
#   cd /home/deploy/auditmind && bash deploy/verificar-clave-interna.sh
# (o desde otra máquina:  ssh vps-muestreo 'sudo -u deploy bash -s' < deploy/verificar-clave-interna.sh )
set -uo pipefail
ENVF="${VERIFICAR_ENV:-/home/deploy/auditmind/.env}"
IA="${VERIFICAR_IA:-http://127.0.0.1:8003}"
API="${VERIFICAR_API:-http://127.0.0.1:4003/api/v1/audits}"
fallos=0
ok()  { echo "  ok    · $1"; }
mal() { echo "  FALLA · $1"; fallos=$((fallos + 1)); }
huella() { printf '%s' "$1" | sha256sum | cut -d' ' -f1; }
env_de() { tr '\0' '\n' < "/proc/$1/environ" 2>/dev/null | grep "^$2=" | head -1 | cut -d= -f2-; }
tiene_valor() { # un valor real: no vacío ni el TEXTO undefined/null/none
  local l; l="$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')"; [ -n "$l" ] && [ "$l" != "undefined" ] && [ "$l" != "null" ] && [ "$l" != "none" ]
}
codigo() { # método, ruta, clave opcional
  if [ -n "${3:-}" ]; then curl -s -m 10 -o /dev/null -w '%{http_code}' -X "$1" -H 'Content-Type: application/json' -H "x-internal-key: $3" -d '{"audits":[]}' "$IA$2" || true
  else curl -s -m 10 -o /dev/null -w '%{http_code}' -X "$1" -H 'Content-Type: application/json' -d '{"audits":[]}' "$IA$2" || true; fi
}

echo "== 1) Variables (nombres exactos que lee el código; sin mostrar valores)"
K="$(grep -E '^AI_SERVICE_INTERNAL_KEY=' "$ENVF" 2>/dev/null | head -1 | cut -d= -f2-)"
if tiene_valor "$K"; then ok ".env define AI_SERVICE_INTERNAL_KEY con un valor"; else mal ".env NO define AI_SERVICE_INTERNAL_KEY (el servicio de IA no arrancará)"; fi
P="$(grep -E '^AI_SERVICE_INTERNAL_KEY_PREVIOUS=' "$ENVF" 2>/dev/null | head -1 | cut -d= -f2-)"
if [ -n "$P" ]; then echo "  AVISO · hay una clave ANTERIOR en el .env: solo debe existir durante una rotación (se quita al terminar)"; else ok "no hay clave anterior en el .env"; fi
APID="$(sudo -n -u deploy pm2 pid auditmind-api 2>/dev/null | head -1 || true)"; [ -n "$APID" ] || APID="$(pm2 pid auditmind-api 2>/dev/null | head -1 || true)"
IPID="$(sudo -n -u deploy pm2 pid auditmind-ai 2>/dev/null | head -1 || true)";  [ -n "$IPID" ] || IPID="$(pm2 pid auditmind-ai 2>/dev/null | head -1 || true)"
if [ -n "$APID" ] && [ "$APID" != "0" ] && [ -r "/proc/$APID/environ" ]; then
  A="$(env_de "$APID" AI_SERVICE_INTERNAL_KEY)"; tiene_valor "$A" && ok "proceso de la API: AI_SERVICE_INTERNAL_KEY con valor" || mal "proceso de la API: AI_SERVICE_INTERNAL_KEY vacía o ausente"
else A=""; echo "  (no se pudo leer el entorno del proceso de la API: corre el script como deploy)"; fi
if [ -n "$IPID" ] && [ "$IPID" != "0" ] && [ -r "/proc/$IPID/environ" ]; then
  I="$(env_de "$IPID" INTERNAL_API_KEY)"; tiene_valor "$I" && ok "proceso de la IA: INTERNAL_API_KEY con valor" || mal "proceso de la IA: INTERNAL_API_KEY vacía o ausente"
  if [ -n "$A" ] && [ -n "$I" ]; then [ "$(huella "$A")" = "$(huella "$I")" ] && ok "la API y la IA tienen la MISMA clave" || mal "la API y la IA tienen claves DISTINTAS"; fi
  V="$(env_de "$IPID" AI_SERVICE_INTERNAL_KEY)"; [ -z "$V" ] && ok "la IA no arrastra una AI_SERVICE_INTERNAL_KEY heredada" || mal "la IA tiene una AI_SERVICE_INTERNAL_KEY heredada del demonio de PM2 (se limpia con la siguiente recarga)"
else echo "  (no se pudo leer el entorno del proceso de la IA: corre el script como deploy)"; fi

echo "== 2) El servicio de IA exige la clave (solo se muestran códigos de estado)"
c="$(codigo GET /health)";                     [ "$c" = "200" ] && ok "GET /health → 200 (abierto a propósito)" || mal "GET /health → $c (se esperaba 200)"
c="$(codigo POST /agents/multi-year-analysis)"; [ "$c" = "401" ] && ok "sin clave → 401" || mal "sin clave → $c (se esperaba 401)"
c="$(codigo POST /agents/multi-year-analysis 'clave-falsa-0000')"; [ "$c" = "401" ] && ok "clave falsa → 401" || mal "clave falsa → $c (se esperaba 401)"
for ruta in /rag/bases /connectors/test /rag/search /agents/list /sampling/select; do
  m=GET; case "$ruta" in /connectors/test|/rag/search|/sampling/select) m=POST;; esac
  c="$(codigo "$m" "$ruta")"; [ "$c" = "401" ] && ok "$m $ruta sin clave → 401" || mal "$m $ruta sin clave → $c (se esperaba 401)"
done
for ruta in /docs /redoc /openapi.json; do c="$(codigo GET "$ruta")"; [ "$c" = "404" ] && ok "GET $ruta → 404 (no se publica)" || mal "GET $ruta → $c (se esperaba 404)"; done
if tiene_valor "$K"; then c="$(codigo POST /agents/multi-year-analysis "$K")"; [ "$c" = "422" ] && ok "con la clave del .env → 422 (pasó la autenticación)" || mal "con la clave del .env → $c (se esperaba 422)"; fi

echo "== 3) La API está viva y exige sesión"
c="$(curl -s -m 10 -o /dev/null -w '%{http_code}' "$API" || true)"; [ "$c" = "401" ] && ok "API sin sesión → 401" || mal "API sin sesión → $c (se esperaba 401)"

echo
if [ "$fallos" -eq 0 ]; then echo "TODO EN ORDEN"; else echo "HAY $fallos PROBLEMA(S)"; exit 1; fi
