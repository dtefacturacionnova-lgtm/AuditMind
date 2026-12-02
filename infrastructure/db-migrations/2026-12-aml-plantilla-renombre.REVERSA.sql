-- Reversa de 2026-12-aml-plantilla-renombre.sql. Aplicar DESPUÉS de volver al código anterior (el código anterior empareja por nombre exacto).
-- Devuelve el nombre viejo y quita el code de las filas de sistema que tienen el code de AML. El contenido que haya actualizado el reseed NO se revierte.
BEGIN;
SET LOCAL lock_timeout = '5s';
UPDATE "audit_templates"
SET "name" = 'Auditoría AML/Prevención LD (LCDA/NRP-36)', "code" = NULL, "updatedAt" = now()
WHERE "isSystem" = true AND "code" = 'AUDIT_AML_PLD_V1';
COMMIT;
