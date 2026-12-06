-- Reversa de 2026-12-externa-informe-disparador.sql. Quita el indicador isCompletionTrigger de E-02 (plantilla v1.0 y sus auditorías) y de D-03 (auditorías
-- EXTERNAL_FINANCIAL sin plantilla). Aplicar DESPUÉS de volver al código anterior (el código nuevo lo volvería a escribir al armar un encargo nuevo).
-- Cuidado: también quita el indicador que el CÓDIGO nuevo haya escrito en auditorías creadas después del despliegue (no se distingue el origen).
BEGIN;
SET LOCAL lock_timeout = '5s';
UPDATE "audit_templates" AS t
SET "papers" = (
      SELECT jsonb_agg(
               CASE WHEN e.p->>'code' = 'E-02' AND e.p->>'title' LIKE 'Informe Final con Firma Digital%' THEN e.p - 'isCompletionTrigger' ELSE e.p END
               ORDER BY e.ord)
      FROM jsonb_array_elements(t."papers") WITH ORDINALITY AS e(p, ord)
    ),
    "updatedAt" = now()
WHERE t."isSystem" = true
  AND (t."code" = 'AUDIT_EXTERNAL_FINANCIAL_V1' OR t."name" = 'Auditoría Financiera Externa v1.0')
  AND jsonb_typeof(t."papers") = 'array'
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(t."papers") AS x(p) WHERE x.p->>'code' = 'E-02' AND x.p ? 'isCompletionTrigger');

UPDATE "working_papers" AS w
SET "isCompletionTrigger" = false
FROM "audits" a
LEFT JOIN "audit_templates" t ON t."id" = a."templateId"
WHERE w."auditId" = a."id" AND w."isCompletionTrigger" = true
  AND (
    (t."isSystem" = true AND (t."code" = 'AUDIT_EXTERNAL_FINANCIAL_V1' OR t."name" = 'Auditoría Financiera Externa v1.0')
      AND w."code" = 'E-02' AND w."title" LIKE 'Informe Final con Firma Digital%')
    OR
    (a."templateId" IS NULL AND a."type" = 'EXTERNAL_FINANCIAL'
      AND w."code" = 'D-03' AND w."title" LIKE 'Informe del Auditor Independiente — Formato CVPCPA%')
  );
COMMIT;
