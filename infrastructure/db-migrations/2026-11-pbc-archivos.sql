-- ════════════════════════════════════════════════════════════════════════════
-- Portal PBC: archivos reales (docs/requerimientos-informacion-cliente-propuesta.md, fase 0)
-- Hasta hoy el portal solo guardaba el NOMBRE de lo que el auditado "adjuntaba"; el archivo nunca llegaba al sistema.
-- Esta tabla guarda cada archivo recibido: tipo real, huella SHA-256 del original y de la copia limpia, rutas en el bucket privado
-- `audit-files`, quién y desde dónde lo subió.
-- SOLO "EXPANDIR": una tabla nueva, no se toca ninguna existente. El código desplegado hoy no la conoce y sigue funcionando,
-- así que este SQL se aplica ANTES del código nuevo. No hay paso de "contraer".
-- NO usar `prisma db push`.
-- Reversa: 2026-11-pbc-archivos.REVERSA.sql (después de volver al código anterior).
-- ════════════════════════════════════════════════════════════════════════════

BEGIN;

CREATE TABLE IF NOT EXISTS "pbc_files" (
  "id"             TEXT                      NOT NULL,
  "requestId"      TEXT                      NOT NULL,
  "messageId"      TEXT,
  "originalName"   TEXT                      NOT NULL,
  "detectedType"   TEXT                      NOT NULL,
  "sizeBytes"      INTEGER                   NOT NULL,
  "originalSha256" TEXT                      NOT NULL,
  "quarantinePath" TEXT                      NOT NULL,
  "safePath"       TEXT                      NOT NULL,
  "safeSha256"     TEXT                      NOT NULL,
  "scanStatus"     "SignatureAttachmentScan" NOT NULL DEFAULT 'CLEAN',
  "submitted"      BOOLEAN                   NOT NULL DEFAULT false,
  "uploadedByEmail" TEXT,
  "ip"             TEXT,
  "userAgent"      TEXT,
  "createdAt"      TIMESTAMP(3)              NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pbc_files_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "pbc_files_requestId_idx"           ON "pbc_files"("requestId");
CREATE INDEX IF NOT EXISTS "pbc_files_messageId_idx"           ON "pbc_files"("messageId");
-- La limpieza horaria busca los archivos sin enviar por antigüedad.
CREATE INDEX IF NOT EXISTS "pbc_files_pending_createdAt_idx"   ON "pbc_files"("createdAt") WHERE "messageId" IS NULL AND "submitted" = false;

ALTER TABLE "pbc_files" DROP CONSTRAINT IF EXISTS "pbc_files_requestId_fkey";
ALTER TABLE "pbc_files" ADD CONSTRAINT "pbc_files_requestId_fkey"
  FOREIGN KEY ("requestId") REFERENCES "pbc_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Si se borra el mensaje, el archivo queda como pendiente de la solicitud (la limpieza lo recoge); no se pierde en silencio.
ALTER TABLE "pbc_files" DROP CONSTRAINT IF EXISTS "pbc_files_messageId_fkey";
ALTER TABLE "pbc_files" ADD CONSTRAINT "pbc_files_messageId_fkey"
  FOREIGN KEY ("messageId") REFERENCES "pbc_messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── Seguridad: RLS activo y nada para anon/authenticated (regla de project_security_audit, 2026-10-18) ──
ALTER TABLE "pbc_files" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "pbc_files" FROM anon, authenticated;

COMMIT;
