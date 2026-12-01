-- Reversa de 2026-12-pbc-avisos.sql. Aplicar DESPUÉS de volver al código anterior (el código nuevo necesita las columnas).
-- Se pierde qué solicitudes tenían los avisos apagados y en qué etapa de recordatorio iban.
BEGIN;
DROP INDEX IF EXISTS "pbc_requests_reminders_idx";
ALTER TABLE "pbc_requests" DROP COLUMN IF EXISTS "lastReminderAt", DROP COLUMN IF EXISTS "reminderStage", DROP COLUMN IF EXISTS "clientNoticesEnabled";
COMMIT;
