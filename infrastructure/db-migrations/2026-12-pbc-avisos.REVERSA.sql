-- Reversa de 2026-12-pbc-avisos.sql. Aplicar DESPUÉS de volver al código anterior (el código nuevo necesita las columnas).
-- Se pierde qué solicitudes tenían los avisos apagados, en qué etapa de recordatorio iban y cuándo salieron las invitaciones.
-- OJO: lo que el código nuevo ya hizo NO se deshace con esto: las solicitudes pendientes que pasaron solas a «Vencida» siguen vencidas.
BEGIN;
ALTER TABLE "pbc_requests"
  DROP COLUMN IF EXISTS "inviteSentAt", DROP COLUMN IF EXISTS "lastClientNoticeAt", DROP COLUMN IF EXISTS "reminderFailures",
  DROP COLUMN IF EXISTS "lastReminderAt", DROP COLUMN IF EXISTS "reminderStage", DROP COLUMN IF EXISTS "clientNoticesEnabled";
COMMIT;
