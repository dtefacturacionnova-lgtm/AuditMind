-- ════════════════════════════════════════════════════════════════════════════
-- REVERSA de 2026-12-cargos-centros-costo.sql. PIERDE los cargos, los centros de costo y su asignación a personas y perfiles de costeo (no toca costos ni horas).
-- Aplicar DESPUÉS de volver al código anterior (el código nuevo pide estas columnas).
-- ════════════════════════════════════════════════════════════════════════════

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "user_cost_profiles" DROP COLUMN IF EXISTS "jobPositionId";
ALTER TABLE "user_cost_profiles" DROP COLUMN IF EXISTS "costCenterId";
ALTER TABLE "users"              DROP COLUMN IF EXISTS "jobPositionId";
ALTER TABLE "users"              DROP COLUMN IF EXISTS "costCenterId";

DROP TABLE IF EXISTS "job_positions";
DROP TABLE IF EXISTS "cost_centers";

COMMIT;
