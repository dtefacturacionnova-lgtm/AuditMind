-- ════════════════════════════════════════════════════════════════════════════
-- Portal PBC: avisos y recordatorios (docs/requerimientos-informacion-cliente-propuesta.md, fase F1)
-- Seis columnas nuevas en pbc_requests:
--   clientNoticesEnabled  si el auditado recibe por correo las respuestas del equipo y los recordatorios de vencimiento
--   reminderStage         última etapa de recordatorio enviada (0 = ninguna, 1 = 7 días antes, 2 = 3 días antes, 3 = el día, 4 = 3 días después)
--   lastReminderAt        cuándo salió el último
--   reminderFailures      intentos fallidos de enviar la etapa en curso (el scheduler se rinde tras 3)
--   lastClientNoticeAt    último aviso «respuesta/rechazo» al auditado (máximo uno cada 10 minutos por solicitud)
--   inviteSentAt          cuándo salió la invitación con el enlace (tope diario por organización)
-- SOLO "EXPANDIR": columnas con valor por defecto; el código desplegado hoy no las conoce y sigue funcionando, así que este SQL se aplica
-- ANTES del código nuevo. No hay paso de "contraer". NO usar `prisma db push`.
-- Reversa: 2026-12-pbc-avisos.REVERSA.sql (después de volver al código anterior).
--
-- DECISIÓN IMPORTANTE: las solicitudes que YA existen quedan con clientNoticesEnabled = false. Aunque el interruptor general
-- (PBC_CLIENT_NOTICES_ENABLED) esté apagado de fábrica, así nadie recibe de golpe recordatorios de solicitudes que creó antes de que
-- existieran. Las solicitudes nuevas nacen con true (el formulario permite desmarcarlo). Y se marca la etapa en la que ya van, para que
-- al encender el interruptor no salga un recordatorio atrasado.
-- ════════════════════════════════════════════════════════════════════════════

BEGIN;

-- Todo en un bloque que solo corre la PRIMERA vez (si la columna ya existe, no toca nada): así volver a ejecutar el archivo nunca apaga
-- los avisos de solicitudes nuevas.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'pbc_requests' AND column_name = 'clientNoticesEnabled') THEN
    ALTER TABLE "pbc_requests"
      ADD COLUMN "clientNoticesEnabled" BOOLEAN      NOT NULL DEFAULT true,
      ADD COLUMN "reminderStage"        INTEGER      NOT NULL DEFAULT 0,
      ADD COLUMN "lastReminderAt"       TIMESTAMP(3),
      ADD COLUMN "reminderFailures"     INTEGER      NOT NULL DEFAULT 0,
      ADD COLUMN "lastClientNoticeAt"   TIMESTAMP(3),
      ADD COLUMN "inviteSentAt"         TIMESTAMP(3);

    -- Las filas que ya existían: se apagan y se adelanta la etapa. El día de hoy se mide en El Salvador, igual que la aplicación.
    UPDATE "pbc_requests"
    SET "clientNoticesEnabled" = false,
        "reminderStage" = CASE
          WHEN ("dueDate"::date - (now() AT TIME ZONE 'America/El_Salvador')::date) <= -3 THEN 4
          WHEN ("dueDate"::date - (now() AT TIME ZONE 'America/El_Salvador')::date) <= 0  THEN 3
          WHEN ("dueDate"::date - (now() AT TIME ZONE 'America/El_Salvador')::date) <= 3  THEN 2
          WHEN ("dueDate"::date - (now() AT TIME ZONE 'America/El_Salvador')::date) <= 7  THEN 1
          ELSE 0 END;
  END IF;
END $$;

COMMIT;
