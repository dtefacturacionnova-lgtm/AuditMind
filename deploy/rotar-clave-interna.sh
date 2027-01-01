#!/usr/bin/env bash
# Rotación SIN CORTE de la clave interna entre la API y el servicio de IA (docs/rotacion-clave-interna.md).
#
# Ejecutar en el VPS COMO el usuario `deploy` (nunca como root):
#     cd /home/deploy/auditmind && bash deploy/rotar-clave-interna.sh
# Sirve con los dos métodos de despliegue: pregunta a PM2 qué versión está en producción y recarga esa.
#
# Qué hace (cada paso se verifica; si algo falla, restaura el .env anterior y recarga):
#   1. Genera una clave nueva y deja la vigente como «anterior» (AI_SERVICE_INTERNAL_KEY_PREVIOUS). Recarga SOLO el servicio de IA: acepta las dos.
#      La API sigue mandando la vieja y sigue funcionando.
#   2. Recarga SOLO la API con la clave nueva.
#   3. Quita la «anterior» (variable vacía) y recarga el servicio de IA: la vieja deja de valer.
#
# NUNCA imprime una clave: solo códigos de estado y «sí / no». Requisito: el código con la clave anterior opcional ya está desplegado.
set -euo pipefail

if [ "$(id -u)" = "0" ]; then echo "ERROR: no corras este script como root (usa el usuario deploy)." >&2; exit 1; fi
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=deploy/versiones.sh
source "$AQUI/versiones.sh" # define REPO
ENVF="$REPO/.env"
IA="http://127.0.0.1:8003/agents/multi-year-analysis"   # ruta protegida y sin efectos: 422 si la clave vale, 401 si no
API="http://127.0.0.1:4003/api/v1/audits"                # 401 = la API está viva y exige sesión

requisitos_comunes openssl sha256sum
if [ -d "$COMPARTIDO" ]; then tomar_turno; fi # que no coincida con un despliegue
cd "$REPO"
ACTUAL="$(version_en_uso)" || fallar "no se sabe qué versión está en producción. Revise «pm2 list»."
ECO="$(ruta_de "$ACTUAL")/ecosystem.config.cjs"
[ -f "$ECO" ] || fallar "no existe $ECO"
AJENOS_AL_INICIO="$(ajenos)" || fallar "no se pudo leer la lista de PM2."
echo "En producción: $ACTUAL"

# PM2 y dotenv deben ver EXACTAMENTE lo que dice el .env: dotenv no pisa variables que ya existan en el entorno, y una clave vieja heredada
# del demonio de PM2 se quedaría. Por eso se carga el .env en el entorno antes de cada recarga.
# shellcheck disable=SC1090
cargar() { unset AI_SERVICE_INTERNAL_KEY AI_SERVICE_INTERNAL_KEY_PREVIOUS INTERNAL_API_KEY INTERNAL_API_KEY_PREVIOUS; set -a; . "$ENVF"; set +a; }
leer()   { grep -E "^$1=" "$ENVF" | head -1 | cut -d= -f2- || true; }
poner()  { if grep -qE "^$1=" "$ENVF"; then sed -i "s|^$1=.*|$1=$2|" "$ENVF"; else printf '%s=%s\n' "$1" "$2" >> "$ENVF"; fi; }
huella() { printf '%s' "$1" | sha256sum | cut -d' ' -f1; }
codigo() { curl -s -m 10 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -H "x-internal-key: $1" -d '{"audits":[]}' "$IA" || true; }

espera_ia() { # $1 = clave con la que debe responder 422; el servicio tarda en volver (uvicorn con 2 trabajadores): hasta 90 s
  for _ in $(seq 1 45); do [ "$(codigo "$1")" = "422" ] && return 0; sleep 2; done
  echo "ERROR: el servicio de IA no respondió 422 con la clave esperada en 90 s" >&2; return 1
}
exige() { # $1 = etiqueta, $2 = clave, $3 = código esperado
  local got; got="$(codigo "$2")"
  if [ "$got" != "$3" ]; then echo "ERROR: $1 → esperaba HTTP $3 y respondió $got" >&2; return 1; fi
  echo "  ok · $1 → HTTP $got"
}

OLD="$(leer AI_SERVICE_INTERNAL_KEY)"
[ -n "$OLD" ] || { echo "ERROR: el .env no define AI_SERVICE_INTERNAL_KEY" >&2; exit 1; }
NEW="$(openssl rand -hex 24)"
BK="$ENVF.bak-rotacion-$(date +%Y%m%d-%H%M%S)"
cp -p "$ENVF" "$BK"; chmod 600 "$BK"
echo "Copia del .env anterior: $BK (contiene la clave vieja: bórrala cuando termines)"

restaurar() {
  echo "FALLÓ un paso: se restaura el .env anterior y se recargan la IA y la API…" >&2
  cp -p "$BK" "$ENVF"; cargar
  pm2_ reload "$ECO" --only auditmind-ai  --update-env >/dev/null 2>&1 || true
  pm2_ reload "$ECO" --only auditmind-api --update-env >/dev/null 2>&1 || true
  echo "Restaurado. La clave vigente sigue siendo la anterior; revisa los registros (pm2 logs) antes de reintentar." >&2
}
trap restaurar ERR

echo "== Paso 1/3: la IA acepta la clave nueva y la anterior (la API sigue con la anterior)"
poner AI_SERVICE_INTERNAL_KEY_PREVIOUS "$OLD"
poner AI_SERVICE_INTERNAL_KEY "$NEW"
cargar
pm2_ reload "$ECO" --only auditmind-ai --update-env >/dev/null
espera_ia "$NEW"
exige "IA con la clave NUEVA"    "$NEW"              422
exige "IA con la clave ANTERIOR" "$OLD"              422
exige "IA con una clave falsa"   "clave-falsa-0000"  401

echo "== Paso 2/3: la API pasa a la clave nueva"
pm2_ reload "$ECO" --only auditmind-api --update-env >/dev/null
for _ in $(seq 1 30); do [ "$(curl -s -m 5 -o /dev/null -w '%{http_code}' "$API" || true)" = "401" ] && break; sleep 2; done
APID="$(pm2_ pid auditmind-api | head -1)"
ENV_API="$(tr '\0' '\n' < "/proc/$APID/environ" | grep '^AI_SERVICE_INTERNAL_KEY=' | head -1 | cut -d= -f2-)"
[ "$(huella "$ENV_API")" = "$(huella "$NEW")" ] || { echo "ERROR: la API no cargó la clave nueva" >&2; false; }
echo "  ok · la API tiene la clave nueva cargada (comparada por huella, sin mostrarla)"
[ "$(curl -s -m 5 -o /dev/null -w '%{http_code}' "$API" || true)" = "401" ] || { echo "ERROR: la API no responde (se esperaba 401 sin sesión)" >&2; false; }
echo "  ok · la API responde"

echo "== Paso 3/3: se quita la clave anterior (la vieja deja de valer)"
poner AI_SERVICE_INTERNAL_KEY_PREVIOUS ""
cargar
pm2_ reload "$ECO" --only auditmind-ai --update-env >/dev/null
espera_ia "$NEW"
exige "IA con la clave NUEVA"    "$NEW" 422
exige "IA con la clave ANTERIOR" "$OLD" 401

trap - ERR
guardar_pm2 || true
echo
echo "LISTO: clave rotada sin corte. Falta, a mano:"
echo "  1) Comprobar en la aplicación una función de IA (chat de un agente o búsqueda RAG)."
echo "  2) Borrar la copia del .env anterior:  shred -u $BK   (y las .env.bak-* viejas si ya no las necesitas: tienen la clave vieja)."
