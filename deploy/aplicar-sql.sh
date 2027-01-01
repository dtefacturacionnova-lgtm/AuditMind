#!/usr/bin/env bash
# Aplica un archivo .sql a la base de datos. ESCRIBE en la base: sacar antes el respaldo (deploy/respaldo-bd.sh).
#   bash deploy/aplicar-sql.sh infrastructure/db-migrations/<archivo>.sql
set -euo pipefail
[ $# -eq 1 ] && [ -f "$1" ] || { echo "Uso: bash deploy/aplicar-sql.sh <archivo.sql>" >&2; exit 1; }
source "$(dirname "${BASH_SOURCE[0]}")/conexion-bd.sh"
docker run --rm -i --network host "${PG_ENV[@]}" "$IMAGE" psql -v ON_ERROR_STOP=1 < "$1"
echo "Aplicado: $1"
