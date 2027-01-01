#!/usr/bin/env bash
# Volcado de la base de datos antes de desplegar. Se corre en el VPS como usuario `deploy`:
#   cd /home/deploy/auditmind && bash deploy/respaldo-bd.sh
# Solo LEE la base. Deja el archivo en /home/deploy/backups (permiso 600: contiene datos de clientes; borrar los que ya no hagan falta).
# Incluye los esquemas `public` (datos de la aplicación) y `auth` (usuarios). NO incluye los archivos de Storage.
# Usa pg_dump 17 en Docker: el del sistema es 16 y no puede leer un servidor 17.
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/home/deploy/backups}"
source "$(dirname "${BASH_SOURCE[0]}")/conexion-bd.sh"

mkdir -p "$BACKUP_DIR"
umask 077
ARCHIVO="$BACKUP_DIR/auditmind-$(date +%Y%m%d-%H%M%S).dump"

docker run --rm --network host "${PG_ENV[@]}" \
  "$IMAGE" pg_dump --format=custom --schema=public --schema=auth > "$ARCHIVO" || { rm -f "$ARCHIVO"; echo "ERROR: el volcado falló" >&2; exit 1; }

# Comprobación: el archivo se puede leer y trae datos de tablas.
TABLAS="$(docker run --rm -i "$IMAGE" pg_restore --list < "$ARCHIVO" | grep -c 'TABLE DATA public' || true)"
[ "$TABLAS" -gt 0 ] || { echo "ERROR: el volcado no trae tablas: $ARCHIVO" >&2; exit 1; }

echo "Respaldo listo: $ARCHIVO ($(du -h "$ARCHIVO" | cut -f1), $TABLAS tablas de la aplicación)"
