-- ════════════════════════════════════════════════════════════════════════════
-- Estado del armado del expediente (papeles + carpetas) de una auditoría.
-- Antes, al aprobar un encargo (y al crear una auditoría con plantilla) el armado corría en segundo plano y, si fallaba, solo quedaba un error en el log:
-- el encargo quedaba APROBADO con una auditoría sin papeles y nadie se enteraba. Ahora la auditoría guarda cómo terminó el armado.
-- Cambio ADITIVO: 1 tipo nuevo y 3 columnas en audits. Todas las auditorías existentes quedan en 'OK' (no se inventa un fallo que nadie observó); el verificador
-- (2026-12-expediente-armado-estado-verificar.js) lista, SOLO LEE, las auditorías con plantilla y sin ningún papel para que las revise una persona
-- (pueden ser fallos pasados o auditorías creadas a propósito sin papeles, «solo estructura»).
-- Requiere: tabla audits (ya existe).
-- ORDEN DE DESPLIEGUE: este SQL ANTES que el código nuevo (el cliente de Prisma pide TODAS las columnas del modelo: sin ellas, P2022 en cada consulta de audits).
-- NO usar `prisma db push` (intenta borrar rag_chunks/rag_documents): aplicar este SQL.
-- Idempotente (IF NOT EXISTS). Reversa: 2026-12-expediente-armado-estado.REVERSA.sql
-- ════════════════════════════════════════════════════════════════════════════

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
                 WHERE n.nspname = 'public' AND t.typname = 'ScaffoldStatus') THEN
    CREATE TYPE "ScaffoldStatus" AS ENUM ('PENDING', 'OK', 'FAILED');
  END IF;
END $$;

ALTER TABLE "audits" ADD COLUMN IF NOT EXISTS "scaffoldStatus" "ScaffoldStatus" NOT NULL DEFAULT 'OK';
ALTER TABLE "audits" ADD COLUMN IF NOT EXISTS "scaffoldError"  TEXT;
ALTER TABLE "audits" ADD COLUMN IF NOT EXISTS "scaffoldAt"     TIMESTAMP(3);

COMMIT;
