-- ════════════════════════════════════════════════════════════════════════════
-- Catálogos de cargos y centros de costo, ligados a las personas y a su perfil de costeo anual.
-- Sin centro de costo los reportes de horas y costos no se pueden clasificar, y el perfil de costeo no decía de qué cargo es la persona.
-- Cambio ADITIVO: 2 tablas nuevas (job_positions, cost_centers) y 2 columnas NULL en users y en user_cost_profiles (cargo y centro de costo VIGENTES de la persona y los
-- de cada año). Nada se reescribe ni se inventa: las personas y perfiles existentes quedan «sin cargo» / «sin centro de costo» hasta que alguien los asigne. Los catálogos se
-- siembran con una lista editable la primera vez que cada organización los consulta (igual que los tipos de entidad); no hay datos que migrar.
-- Requiere: tablas organizations, users y user_cost_profiles (ya existen).
-- ORDEN DE DESPLIEGUE: este SQL ANTES que el código nuevo (el cliente de Prisma pide TODAS las columnas del modelo: sin ellas, P2022 en cada consulta de users).
-- NO usar `prisma db push` (intenta borrar rag_chunks/rag_documents): aplicar este SQL.
-- Idempotente (IF NOT EXISTS / bloques DO). Reversa: 2026-12-cargos-centros-costo.REVERSA.sql
-- ════════════════════════════════════════════════════════════════════════════

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS "job_positions" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "job_positions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "cost_centers" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "cost_centers_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "users"              ADD COLUMN IF NOT EXISTS "jobPositionId" TEXT;
ALTER TABLE "users"              ADD COLUMN IF NOT EXISTS "costCenterId"  TEXT;
ALTER TABLE "user_cost_profiles" ADD COLUMN IF NOT EXISTS "jobPositionId" TEXT;
ALTER TABLE "user_cost_profiles" ADD COLUMN IF NOT EXISTS "costCenterId"  TEXT;

CREATE INDEX IF NOT EXISTS "job_positions_organizationId_idx" ON "job_positions"("organizationId");
CREATE UNIQUE INDEX IF NOT EXISTS "job_positions_organizationId_name_key" ON "job_positions"("organizationId", "name");
CREATE INDEX IF NOT EXISTS "cost_centers_organizationId_idx" ON "cost_centers"("organizationId");
CREATE UNIQUE INDEX IF NOT EXISTS "cost_centers_organizationId_code_key" ON "cost_centers"("organizationId", "code");
CREATE INDEX IF NOT EXISTS "users_jobPositionId_idx" ON "users"("jobPositionId");
CREATE INDEX IF NOT EXISTS "users_costCenterId_idx" ON "users"("costCenterId");
CREATE INDEX IF NOT EXISTS "user_cost_profiles_jobPositionId_idx" ON "user_cost_profiles"("jobPositionId");
CREATE INDEX IF NOT EXISTS "user_cost_profiles_costCenterId_idx" ON "user_cost_profiles"("costCenterId");

DO $$
DECLARE
  fk RECORD;
BEGIN
  FOR fk IN SELECT * FROM (VALUES
    ('job_positions',      'job_positions_organizationId_fkey',      'organizationId', 'organizations',  'CASCADE'),
    ('cost_centers',       'cost_centers_organizationId_fkey',       'organizationId', 'organizations',  'CASCADE'),
    ('users',              'users_jobPositionId_fkey',               'jobPositionId',  'job_positions',  'SET NULL'),
    ('users',              'users_costCenterId_fkey',                'costCenterId',   'cost_centers',   'SET NULL'),
    ('user_cost_profiles', 'user_cost_profiles_jobPositionId_fkey',  'jobPositionId',  'job_positions',  'SET NULL'),
    ('user_cost_profiles', 'user_cost_profiles_costCenterId_fkey',   'costCenterId',   'cost_centers',   'SET NULL')
  ) AS t(tbl, name, col, ref, act)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = fk.name) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I("id") ON DELETE %s ON UPDATE CASCADE', fk.tbl, fk.name, fk.col, fk.ref, fk.act);
    END IF;
  END LOOP;
END $$;

COMMIT;
