-- ════════════════════════════════════════════════════════════════════════════
-- Requerimientos de información, fase F2: paquetes e ítems (docs/requerimientos-f2-diseno.md, §4.1)
-- La solicitud PBC actual (pbc_requests) pasa a ser el PAQUETE; se agregan los ÍTEMS (pbc_items), plantillas por organización
-- (pbc_templates, pbc_template_items), bitácora del paquete sin cadena (pbc_package_events) y las columnas itemId/round en archivos y
-- mensajes.
-- SOLO "EXPANDIR": tablas y columnas nuevas con valor por defecto. El código desplegado hoy no las conoce y sigue funcionando.
-- IDEMPOTENTE: se corre ANTES del despliegue y OTRA VEZ justo DESPUÉS (crea el ítem de lo que el código viejo haya creado en la ventana
-- y sincroniza el estado de los paquetes de formato 0 que el código viejo haya cambiado). Volver a correrlo no duplica ni cambia nada
-- que ya esté al día.
-- NO usar `prisma db push` (intentaría «arreglar» las claves foráneas compuestas, que Prisma no conoce).
-- Reversa: 2026-12-pbc-paquetes.REVERSA.sql. Verificación: 2026-12-pbc-paquetes-verificar.js antes|despues.
-- Prueba en transacción deshecha: 2026-12-pbc-paquetes-probar.js.
-- La base es la MISMA que usa producción (lección #39): aplicarlo requiere la aprobación del usuario.
-- ════════════════════════════════════════════════════════════════════════════

BEGIN;

-- Los ALTER TABLE toman un candado exclusivo de pbc_requests, pbc_files y pbc_messages hasta el COMMIT (eso serializa el relleno del
-- paso 9 contra el código vivo). Si hay una transacción larga encima de esas tablas, mejor fallar a los 5 s y reintentar que dejar
-- en fila todas las peticiones del portal detrás de este script.
SET LOCAL lock_timeout = '5s';

-- ── 1. Tipos ────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
                 WHERE n.nspname = 'public' AND t.typname = 'PbcItemStatus') THEN
    CREATE TYPE "PbcItemStatus" AS ENUM ('PENDING', 'SUBMITTED', 'ACCEPTED', 'REJECTED', 'OVERDUE', 'NOT_APPLICABLE');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
                 WHERE n.nspname = 'public' AND t.typname = 'PbcItemPriority') THEN
    CREATE TYPE "PbcItemPriority" AS ENUM ('HIGH', 'MEDIUM', 'LOW');
  END IF;
END $$;

-- ── 2. Columnas nuevas del paquete ──────────────────────────────────────────
ALTER TABLE "pbc_requests"
  ADD COLUMN IF NOT EXISTS "formatVersion"      INTEGER      NOT NULL DEFAULT 0,  -- 0 = anterior a F2 (relleno); el código F2 crea con 1
  ADD COLUMN IF NOT EXISTS "clientDoneAt"       TIMESTAMP(3),                     -- el auditado pulsó «Terminé este paquete» (se borra al rechazar/reabrir/agregar)
  ADD COLUMN IF NOT EXISTS "reminderAnchor"     TIMESTAMP(3),                     -- fecha a la que se refiere reminderStage (la más próxima de lo que falta)
  ADD COLUMN IF NOT EXISTS "lastRejectNoticeAt" TIMESTAMP(3),                     -- último correo «necesita ajustes»: máximo uno cada 10 min por paquete
  ADD COLUMN IF NOT EXISTS "eventSeq"           INTEGER      NOT NULL DEFAULT 0;  -- último seq de pbc_package_events (se incrementa bajo el candado)

-- ── 3. Plantillas (de la organización) ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS "pbc_templates" (
  "id"             TEXT          NOT NULL,
  "organizationId" TEXT          NOT NULL,
  "name"           VARCHAR(150)  NOT NULL,
  "description"    TEXT,
  "auditTypes"     "AuditType"[] NOT NULL DEFAULT ARRAY[]::"AuditType"[],  -- vacío = sirve para cualquier tipo
  "subtypes"       TEXT[]        NOT NULL DEFAULT ARRAY[]::TEXT[],         -- vacío = cualquier subtipo
  "active"         BOOLEAN       NOT NULL DEFAULT true,
  "createdById"    TEXT          NOT NULL,
  "createdAt"      TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pbc_templates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pbc_templates_name_nonblank" CHECK (char_length(btrim("name")) > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "pbc_templates_organizationId_name_key" ON "pbc_templates"("organizationId", "name");
CREATE INDEX        IF NOT EXISTS "pbc_templates_organizationId_idx"      ON "pbc_templates"("organizationId");

CREATE TABLE IF NOT EXISTS "pbc_template_items" (
  "id"            TEXT              NOT NULL,
  "templateId"    TEXT              NOT NULL,
  "position"      INTEGER           NOT NULL DEFAULT 0,
  "code"          VARCHAR(20),
  "section"       VARCHAR(120),
  "title"         VARCHAR(300)      NOT NULL,
  "description"   TEXT              NOT NULL DEFAULT '',
  "priority"      "PbcItemPriority" NOT NULL DEFAULT 'MEDIUM',
  "dueOffsetDays" INTEGER,                                        -- días respecto de la fecha del paquete (negativo = antes); null = la del paquete
  "createdAt"     TIMESTAMP(3)      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     TIMESTAMP(3)      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pbc_template_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pbc_template_items_title_nonblank" CHECK (char_length(btrim("title")) > 0),
  CONSTRAINT "pbc_template_items_offset_range"   CHECK ("dueOffsetDays" IS NULL OR "dueOffsetDays" BETWEEN -365 AND 365)
);
CREATE INDEX IF NOT EXISTS "pbc_template_items_templateId_position_idx" ON "pbc_template_items"("templateId", "position");

-- ── 4. Ítems ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "pbc_items" (
  "id"                  TEXT              NOT NULL,
  "packageId"           TEXT              NOT NULL,
  "position"            INTEGER           NOT NULL DEFAULT 0,
  "code"                VARCHAR(20),
  "section"             VARCHAR(120),
  "title"               VARCHAR(300)      NOT NULL,
  "description"         TEXT              NOT NULL DEFAULT '',
  "priority"            "PbcItemPriority" NOT NULL DEFAULT 'MEDIUM',
  "dueDate"             TIMESTAMP(3)      NOT NULL,              -- día límite a las 00:00 UTC, igual que pbc_requests.dueDate
  "status"              "PbcItemStatus"   NOT NULL DEFAULT 'PENDING',
  "origin"              VARCHAR(10)       NOT NULL DEFAULT 'MANUAL',
  "templateItemId"      TEXT,
  "submittedAt"         TIMESTAMP(3),
  "submittedByEmail"    TEXT,
  "acceptedAt"          TIMESTAMP(3),
  "reviewedAt"          TIMESTAMP(3),
  "reviewedById"        TEXT,
  "rejectionReason"     TEXT,
  "rejectionCount"      INTEGER           NOT NULL DEFAULT 0,    -- = ronda de entrega vigente (0 = primera)
  "notApplicableReason" TEXT,
  "createdById"         TEXT              NOT NULL,
  "createdAt"           TIMESTAMP(3)      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"           TIMESTAMP(3)      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pbc_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pbc_items_title_nonblank"   CHECK (char_length(btrim("title")) > 0),
  CONSTRAINT "pbc_items_origin_valid"     CHECK ("origin" IN ('MANUAL', 'TEMPLATE', 'IMPORT', 'LEGACY')),
  CONSTRAINT "pbc_items_rejection_count"  CHECK ("rejectionCount" >= 0)
);
-- Único (id, packageId): destino de las FK compuestas de archivos y mensajes (la base garantiza que un archivo nunca cuelga de un ítem de OTRO paquete).
CREATE UNIQUE INDEX IF NOT EXISTS "pbc_items_id_packageId_key"        ON "pbc_items"("id", "packageId");
CREATE INDEX        IF NOT EXISTS "pbc_items_packageId_position_idx"  ON "pbc_items"("packageId", "position");
CREATE INDEX        IF NOT EXISTS "pbc_items_status_dueDate_idx"      ON "pbc_items"("status", "dueDate");
CREATE INDEX        IF NOT EXISTS "pbc_items_templateItemId_idx"      ON "pbc_items"("templateItemId");

-- ── 5. Bitácora del paquete (sin cadena; F3 le agrega prevHash/hash) ────────
CREATE TABLE IF NOT EXISTS "pbc_package_events" (
  "id"          TEXT         NOT NULL,
  "packageId"   TEXT         NOT NULL,
  "seq"         INTEGER      NOT NULL,
  "itemId"      TEXT,
  "type"        VARCHAR(40)  NOT NULL,
  "actorKind"   VARCHAR(10)  NOT NULL,
  "actorUserId" TEXT,
  "actorEmail"  TEXT,
  "ip"          TEXT,
  "userAgent"   TEXT,
  "detail"      JSONB,
  "at"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pbc_package_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pbc_package_events_actor_valid" CHECK ("actorKind" IN ('TEAM', 'CLIENT', 'SYSTEM')),
  CONSTRAINT "pbc_package_events_seq_positive" CHECK ("seq" > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "pbc_package_events_packageId_seq_key" ON "pbc_package_events"("packageId", "seq");
CREATE INDEX        IF NOT EXISTS "pbc_package_events_itemId_idx"        ON "pbc_package_events"("itemId");

-- ── 6. Archivos y mensajes por ítem ─────────────────────────────────────────
ALTER TABLE "pbc_files"
  ADD COLUMN IF NOT EXISTS "itemId" TEXT,                       -- null = adjunto de la conversación general
  ADD COLUMN IF NOT EXISTS "round"  INTEGER NOT NULL DEFAULT 0; -- ronda de entrega del ítem (= rejectionCount al subirlo)
CREATE INDEX IF NOT EXISTS "pbc_files_itemId_idx" ON "pbc_files"("itemId");

ALTER TABLE "pbc_messages" ADD COLUMN IF NOT EXISTS "itemId" TEXT; -- null = conversación general del paquete
CREATE INDEX IF NOT EXISTS "pbc_messages_itemId_idx" ON "pbc_messages"("itemId");

-- ── 7. Claves foráneas (solo si no existen en ESA tabla: volver a correr no las suelta ni las duplica) ──
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pbc_templates_organizationId_fkey' AND conrelid = '"pbc_templates"'::regclass) THEN
    ALTER TABLE "pbc_templates" ADD CONSTRAINT "pbc_templates_organizationId_fkey"
      FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pbc_template_items_templateId_fkey' AND conrelid = '"pbc_template_items"'::regclass) THEN
    ALTER TABLE "pbc_template_items" ADD CONSTRAINT "pbc_template_items_templateId_fkey"
      FOREIGN KEY ("templateId") REFERENCES "pbc_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pbc_items_packageId_fkey' AND conrelid = '"pbc_items"'::regclass) THEN
    ALTER TABLE "pbc_items" ADD CONSTRAINT "pbc_items_packageId_fkey"
      FOREIGN KEY ("packageId") REFERENCES "pbc_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pbc_items_templateItemId_fkey' AND conrelid = '"pbc_items"'::regclass) THEN
    ALTER TABLE "pbc_items" ADD CONSTRAINT "pbc_items_templateItemId_fkey"
      FOREIGN KEY ("templateItemId") REFERENCES "pbc_template_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pbc_package_events_packageId_fkey' AND conrelid = '"pbc_package_events"'::regclass) THEN
    ALTER TABLE "pbc_package_events" ADD CONSTRAINT "pbc_package_events_packageId_fkey"
      FOREIGN KEY ("packageId") REFERENCES "pbc_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pbc_package_events_itemId_fkey' AND conrelid = '"pbc_package_events"'::regclass) THEN
    ALTER TABLE "pbc_package_events" ADD CONSTRAINT "pbc_package_events_itemId_fkey"
      FOREIGN KEY ("itemId") REFERENCES "pbc_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  -- Compuestas: (itemId, requestId) → (id, packageId). Con itemId null no se comprueba (MATCH SIMPLE). NO ACTION (no RESTRICT): al borrar
  -- el paquete, la cascada borra ítems y archivos en la misma sentencia y la comprobación se hace al final de la sentencia.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pbc_files_itemId_package_fkey' AND conrelid = '"pbc_files"'::regclass) THEN
    ALTER TABLE "pbc_files" ADD CONSTRAINT "pbc_files_itemId_package_fkey"
      FOREIGN KEY ("itemId", "requestId") REFERENCES "pbc_items"("id", "packageId") ON DELETE NO ACTION ON UPDATE NO ACTION;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pbc_messages_itemId_package_fkey' AND conrelid = '"pbc_messages"'::regclass) THEN
    ALTER TABLE "pbc_messages" ADD CONSTRAINT "pbc_messages_itemId_package_fkey"
      FOREIGN KEY ("itemId", "requestId") REFERENCES "pbc_items"("id", "packageId") ON DELETE NO ACTION ON UPDATE NO ACTION;
  END IF;
END $$;

-- ── 8. Seguridad: RLS activo y nada para anon/authenticated (project_security_audit, 2026-10-18) ──
ALTER TABLE "pbc_templates"      ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pbc_template_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pbc_items"          ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pbc_package_events" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "pbc_templates", "pbc_template_items", "pbc_items", "pbc_package_events" FROM anon, authenticated;

-- ── 9. Relleno de los paquetes de formato 0 (idempotente) ───────────────────
-- 9a. Un ítem por paquete de formato 0 que aún no tenga ítems. Id determinista: volver a correr no duplica.
--     acceptedAt solo si el paquete está ACCEPTED (el código viejo no lo borra al rechazar algo aceptado).
INSERT INTO "pbc_items" ("id", "packageId", "position", "title", "description", "priority", "dueDate", "status", "origin",
                         "submittedAt", "submittedByEmail", "acceptedAt", "rejectionReason", "rejectionCount",
                         "createdById", "createdAt", "updatedAt")
SELECT 'pbci_' || r."id", r."id", 0,
       left(COALESCE(NULLIF(btrim(r."title"), ''), '(sin título)'), 300),  -- el paquete conserva el título completo
       COALESCE(r."description", ''), 'MEDIUM', r."dueDate",
       (r."status"::text)::"PbcItemStatus", 'LEGACY',
       r."submittedAt", CASE WHEN r."submittedAt" IS NOT NULL THEN r."requestedToEmail" END,
       CASE WHEN r."status" = 'ACCEPTED' THEN r."acceptedAt" END, r."rejectionReason",
       CASE WHEN r."status" = 'REJECTED' THEN 1 ELSE 0 END,
       r."createdById", r."createdAt", CURRENT_TIMESTAMP
FROM "pbc_requests" r
WHERE r."formatVersion" = 0
  AND NOT EXISTS (SELECT 1 FROM "pbc_items" i WHERE i."packageId" = r."id")
ON CONFLICT ("id") DO NOTHING;

-- 9b. Sincronizar el estado del ítem de un paquete de formato 0 cuando el CÓDIGO VIEJO cambió el paquete (ventana SQL→despliegue).
--     Solo si el paquete tiene exactamente ese ítem LEGACY y el auditado no pulsó «Terminé» (eso solo lo hace el código nuevo).
--     Correspondencia ítem→paquete: NOT_APPLICABLE se ve como ACCEPTED; los demás estados son iguales. Con un solo ítem y sin «Terminé»,
--     el estado derivado del código nuevo coincide siempre con esa correspondencia: este UPDATE solo encuentra diferencias que dejó el
--     código viejo. (Las expresiones del SET leen el valor ANTERIOR de la fila: i."status" es el de antes del cambio.)
UPDATE "pbc_items" i
SET "status"           = (r."status"::text)::"PbcItemStatus",
    "submittedAt"      = r."submittedAt",
    "submittedByEmail" = CASE WHEN r."submittedAt" IS NOT NULL THEN COALESCE(i."submittedByEmail", r."requestedToEmail") END,
    "acceptedAt"       = CASE WHEN r."status" = 'ACCEPTED' THEN r."acceptedAt" END,
    "rejectionReason"  = r."rejectionReason",
    "rejectionCount"   = CASE WHEN r."status" = 'REJECTED' AND i."status" <> 'REJECTED' THEN i."rejectionCount" + 1 ELSE i."rejectionCount" END,
    "updatedAt"        = CURRENT_TIMESTAMP
FROM "pbc_requests" r
WHERE i."id" = 'pbci_' || r."id"
  AND i."packageId" = r."id"
  AND i."origin" = 'LEGACY'
  AND r."formatVersion" = 0
  AND r."clientDoneAt" IS NULL
  AND (SELECT count(*) FROM "pbc_items" x WHERE x."packageId" = r."id") = 1
  AND r."status"::text <> (CASE WHEN i."status" = 'NOT_APPLICABLE' THEN 'ACCEPTED' ELSE i."status"::text END);

-- 9c. Archivos de paquetes de formato 0 sin ítem → su ítem LEGACY.
--     Ronda: los ya ENTREGADOS son de la ronda 0 (no hay fecha de rechazo para separarlos). Los PENDIENTES de entregar se entregarán en la
--     ronda vigente del ítem (= rejectionCount): si el paquete está rechazado, lo que el auditado subió para corregir es de la ronda 1.
UPDATE "pbc_files" f
SET "itemId" = i."id",
    "round"  = CASE WHEN f."submitted" THEN 0 ELSE i."rejectionCount" END
FROM "pbc_requests" r, "pbc_items" i
WHERE r."id" = f."requestId" AND r."formatVersion" = 0 AND f."itemId" IS NULL
  AND i."id" = 'pbci_' || f."requestId" AND i."packageId" = f."requestId";
-- Los MENSAJES de formato 0 se quedan en la conversación general (itemId null): no se reparten.

-- 9d. Ancla de recordatorios de los paquetes de formato 0 que esperan al auditado y aún no la tienen (reminderStage ya lo fijó el SQL de F1).
--     Ancla = la fecha más próxima de lo que espera al auditado (misma regla que nextClientDue del código nuevo).
UPDATE "pbc_requests" r
SET "reminderAnchor" = a."nextDue"
FROM (SELECT "packageId", min("dueDate") AS "nextDue"
      FROM "pbc_items"
      WHERE "status" IN ('PENDING', 'OVERDUE', 'REJECTED')
      GROUP BY "packageId") a
WHERE a."packageId" = r."id" AND r."formatVersion" = 0 AND r."reminderAnchor" IS NULL;

COMMIT;
