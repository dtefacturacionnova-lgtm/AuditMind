-- ════════════════════════════════════════════════════════════════════════════
-- Reversa de 2026-12-pbc-paquetes.sql (fase F2: paquetes e ítems). Aplicar DESPUÉS de volver al código anterior: el código de F2
-- necesita las tablas y columnas que esto borra.
--
-- QUÉ SE PIERDE (no se puede recuperar después):
--   · Todos los ÍTEMS (pbc_items). En los paquetes creados por F2 (formatVersion = 1) el código viejo verá cada paquete como UNA
--     solicitud con el título del paquete y su último estado derivado: la lista de requerimientos, sus fechas, prioridades, motivos de
--     rechazo y «no aplica» por ítem desaparecen.
--   · La bitácora del paquete (pbc_package_events) completa.
--   · Las plantillas de requerimientos de todas las organizaciones (pbc_templates, pbc_template_items).
--   · A qué ítem y a qué ronda pertenecía cada archivo (pbc_files.itemId/round) y cada mensaje (pbc_messages.itemId). Los ARCHIVOS y
--     MENSAJES en sí NO se borran: quedan en su solicitud como hoy, y los archivos siguen en el bucket.
--   · «Terminé este paquete» (clientDoneAt), el ancla de los recordatorios (reminderAnchor), el turno de avisos de rechazo
--     (lastRejectNoticeAt) y el contador de la bitácora (eventSeq).
-- QUÉ NO SE DESHACE: lo que el código de F2 ya hizo con el estado de las solicitudes (p. ej. ítems que el cron pasó a «Vencida» y que
-- derivaron el paquete a OVERDUE) se queda como está.
--
-- Solo es inocua si todavía NO existe ningún paquete de formato 1, ningún ítem que no sea LEGACY, ninguna plantilla y ningún evento.
-- Por eso, si hay algo de eso, se NIEGA a correr salvo que en la MISMA sesión, antes, se ejecute:
--     SET auditmind.reversa_pbc_paquetes = 'perder-datos';
-- (con `prisma db execute`, agregar esa línea justo después del BEGIN, como SET LOCAL).
-- ════════════════════════════════════════════════════════════════════════════

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  hay_f1      boolean := false;
  hay_items   boolean := false;
  hay_plant   boolean := false;
  hay_eventos boolean := false;
BEGIN
  IF to_regclass('public.pbc_items') IS NULL THEN
    RETURN; -- la migración no está aplicada: no hay nada que perder
  END IF;
  SELECT EXISTS (SELECT 1 FROM "pbc_requests" WHERE "formatVersion" <> 0) INTO hay_f1;
  SELECT EXISTS (SELECT 1 FROM "pbc_items" WHERE "origin" <> 'LEGACY') INTO hay_items;
  SELECT EXISTS (SELECT 1 FROM "pbc_templates") INTO hay_plant;
  SELECT EXISTS (SELECT 1 FROM "pbc_package_events") INTO hay_eventos;
  IF (hay_f1 OR hay_items OR hay_plant OR hay_eventos)
     AND COALESCE(current_setting('auditmind.reversa_pbc_paquetes', true), '') <> 'perder-datos' THEN
    RAISE EXCEPTION 'Reversa de F2 detenida: hay datos que se perderían (paquetes F2: %, ítems no LEGACY: %, plantillas: %, eventos: %). Si de verdad quieres perderlos, ejecuta antes SET auditmind.reversa_pbc_paquetes = ''perder-datos''.',
      hay_f1, hay_items, hay_plant, hay_eventos;
  END IF;
END $$;

-- Primero las claves compuestas que apuntan a pbc_items desde tablas que se quedan.
ALTER TABLE "pbc_files"    DROP CONSTRAINT IF EXISTS "pbc_files_itemId_package_fkey";
ALTER TABLE "pbc_messages" DROP CONSTRAINT IF EXISTS "pbc_messages_itemId_package_fkey";

DROP TABLE IF EXISTS "pbc_package_events", "pbc_items", "pbc_template_items", "pbc_templates";

-- Soltar la columna suelta también su índice (pbc_files_itemId_idx, pbc_messages_itemId_idx).
ALTER TABLE "pbc_files"    DROP COLUMN IF EXISTS "round", DROP COLUMN IF EXISTS "itemId";
ALTER TABLE "pbc_messages" DROP COLUMN IF EXISTS "itemId";
ALTER TABLE "pbc_requests"
  DROP COLUMN IF EXISTS "eventSeq", DROP COLUMN IF EXISTS "lastRejectNoticeAt", DROP COLUMN IF EXISTS "reminderAnchor",
  DROP COLUMN IF EXISTS "clientDoneAt", DROP COLUMN IF EXISTS "formatVersion";

DROP TYPE IF EXISTS "PbcItemStatus";
DROP TYPE IF EXISTS "PbcItemPriority";

COMMIT;
