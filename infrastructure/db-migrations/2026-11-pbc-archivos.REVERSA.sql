-- Reversa de 2026-11-pbc-archivos.sql. Aplicar DESPUÉS de volver al código anterior (el código nuevo necesita la tabla).
-- Se pierde el registro de los archivos recibidos (nombre, huellas, quién y cuándo). Los archivos en el bucket `audit-files`
-- (carpeta pbc-requests/) NO se borran: quedan sin dueño en la base.
BEGIN;
DROP TABLE IF EXISTS "pbc_files";
COMMIT;
