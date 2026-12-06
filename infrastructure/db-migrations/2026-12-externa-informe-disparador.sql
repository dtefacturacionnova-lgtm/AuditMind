-- ════════════════════════════════════════════════════════════════════════════
-- Auditoría Externa: papel DISPARADOR del cierre del encargo (isCompletionTrigger)
-- La plantilla «Auditoría Financiera Externa v1.0» no tenía ningún papel con isCompletionTrigger (solo Interna lo tenía, en E-03). Sin él, en
-- Externa: el devengo por informe nunca llega a 100 %, la compuerta de Revisión de Calidad del Encargo (EQR) nunca se activa al firmar el informe, y el
-- Comité de Auditoría y QAIP no detectan que el informe se emitió. El código nuevo marca E-02 «Informe Final con Firma Digital del Socio» (plantilla
-- v1.0) y D-03 «Informe del Auditor Independiente — Formato CVPCPA» (índice por tipo, sin plantilla); este SQL lleva el MISMO cambio a lo ya creado.
--
-- Qué hace (SOLO datos, sin columnas nuevas, sin `prisma generate`; NO usar `prisma db push`):
--   1) audit_templates.papers (JSON): marca E-02 en las plantillas de sistema «v1.0» de TODAS las organizaciones (por `code` o, si es una organización sembrada
--      antes de que existiera el code, por nombre). Sin esto, los encargos nuevos de esas organizaciones seguirían armándose sin disparador (el
--      armado lee la plantilla guardada en la base, no la del código). El botón «Restaurar / actualizar plantillas de sistema» hace lo mismo, pero por organización.
--   2) working_papers.isCompletionTrigger: marca E-02 en las auditorías YA creadas con esa plantilla, y D-03 en las auditorías EXTERNAL_FINANCIAL creadas sin plantilla.
--      No toca `updatedAt` (el devengo usa signedOffAt ?? updatedAt como fecha del informe) ni el estado: solo el indicador. No marca un papel si la auditoría
--      ya tiene OTRO papel disparador.
-- Idempotente: una segunda corrida no encuentra nada que cambiar (cada UPDATE solo toca filas que todavía no están marcadas).
-- Efecto a tener en cuenta: si en una auditoría ya cerrada el papel E-02/D-03 ya estaba firmado, el devengo por informe de su encargo pasará a 100 % desde la
-- fecha de esa firma (es lo correcto; antes quedaba subvaluado). Para ver cuántos casos son, correr antes: node infrastructure/db-migrations/2026-12-externa-informe-disparador-verificar.js antes
-- Orden de despliegue: indiferente (con el SQL aplicado y el código viejo, el campo extra del JSON se ignora; el código nuevo lo escribe igual).
-- Reversa: 2026-12-externa-informe-disparador.REVERSA.sql
-- ════════════════════════════════════════════════════════════════════════════

BEGIN;

SET LOCAL lock_timeout = '5s';

-- 1) Plantillas de sistema «v1.0»: E-02 marcado en el JSON de papeles
UPDATE "audit_templates" AS t
SET "papers" = (
      SELECT jsonb_agg(
               CASE WHEN e.p->>'code' = 'E-02' AND e.p->>'title' LIKE 'Informe Final con Firma Digital%'
                    THEN e.p || '{"isCompletionTrigger": true}'::jsonb
                    ELSE e.p END
               ORDER BY e.ord)
      FROM jsonb_array_elements(t."papers") WITH ORDINALITY AS e(p, ord)
    ),
    "updatedAt" = now()
WHERE t."isSystem" = true
  AND (t."code" = 'AUDIT_EXTERNAL_FINANCIAL_V1' OR t."name" = 'Auditoría Financiera Externa v1.0')
  AND jsonb_typeof(t."papers") = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(t."papers") AS x(p)
    WHERE x.p->>'code' = 'E-02' AND x.p->>'title' LIKE 'Informe Final con Firma Digital%'
      AND COALESCE(x.p->>'isCompletionTrigger', 'false') <> 'true'
  );

-- 2a) Auditorías ya creadas con esa plantilla: E-02
UPDATE "working_papers" AS w
SET "isCompletionTrigger" = true
FROM "audits" a
JOIN "audit_templates" t ON t."id" = a."templateId"
WHERE w."auditId" = a."id"
  AND t."isSystem" = true
  AND (t."code" = 'AUDIT_EXTERNAL_FINANCIAL_V1' OR t."name" = 'Auditoría Financiera Externa v1.0')
  AND w."code" = 'E-02'
  AND w."title" LIKE 'Informe Final con Firma Digital%'
  AND w."isCompletionTrigger" = false
  AND NOT EXISTS (SELECT 1 FROM "working_papers" o WHERE o."auditId" = a."id" AND o."isCompletionTrigger" = true);

-- 2b) Auditorías EXTERNAL_FINANCIAL creadas sin plantilla (índice por tipo): D-03
UPDATE "working_papers" AS w
SET "isCompletionTrigger" = true
FROM "audits" a
WHERE w."auditId" = a."id"
  AND a."templateId" IS NULL
  AND a."type" = 'EXTERNAL_FINANCIAL'
  AND w."code" = 'D-03'
  AND w."title" LIKE 'Informe del Auditor Independiente — Formato CVPCPA%'
  AND w."isCompletionTrigger" = false
  AND NOT EXISTS (SELECT 1 FROM "working_papers" o WHERE o."auditId" = a."id" AND o."isCompletionTrigger" = true);

COMMIT;
