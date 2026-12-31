-- Reaperturas de auditorías cerradas (quién, cuándo y por qué). Solo crea una tabla nueva: el código desplegado hoy no la usa,
-- así que este SQL se aplica ANTES del código nuevo. Sin él, únicamente falla la acción «reabrir». NO usar `prisma db push`.
-- Reversa: 2026-12-reapertura-auditorias.REVERSA.sql
BEGIN;

CREATE TABLE IF NOT EXISTS "audit_reopenings" (
  "id"             TEXT         NOT NULL,
  "organizationId" TEXT         NOT NULL,
  "auditId"        TEXT         NOT NULL,
  "reason"         TEXT         NOT NULL,
  "reopenedById"   TEXT         NOT NULL,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "audit_reopenings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "audit_reopenings_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "audits"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "audit_reopenings_auditId_idx" ON "audit_reopenings" ("auditId");

ALTER TABLE "audit_reopenings" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "audit_reopenings" FROM anon, authenticated;

COMMIT;
