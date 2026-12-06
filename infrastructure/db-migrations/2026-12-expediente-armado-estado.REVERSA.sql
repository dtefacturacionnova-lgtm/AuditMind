-- Reversa de 2026-12-expediente-armado-estado.sql. Aplicar DESPUÉS de volver al código anterior (el código nuevo pide estas columnas).
-- Pierde el estado del armado y el mensaje de error de cada auditoría; los papeles y carpetas no se tocan.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "audits" DROP COLUMN IF EXISTS "scaffoldAt";
ALTER TABLE "audits" DROP COLUMN IF EXISTS "scaffoldError";
ALTER TABLE "audits" DROP COLUMN IF EXISTS "scaffoldStatus";
DROP TYPE IF EXISTS "ScaffoldStatus";
COMMIT;
