-- Papel de informe final como DISPARADOR del cierre (isCompletionTrigger) en las plantillas que no lo tenían: Externa NIA/ISA, Gubernamental,
-- Forense, Seguridad de la Información, PLD y Fiscal, y en los encargos sin plantilla de los tipos con papel de informe. Completa
-- 2026-12-externa-informe-disparador.sql. Sin la marca, un encargo terminado aparece «vencido sin informe firmado» en Comité y Calidad y el devengo no llega a 100 %.
--
-- SOLO datos (sin columnas nuevas, sin `prisma generate`; NO usar `prisma db push`). Idempotente. No toca `updatedAt` ni el estado de los papeles.
-- Efectos a tener en cuenta:
--   - Los encargos cuyo informe YA está firmado pasan a contarse como completados desde la fecha de esa firma, y su devengo por informe llega a 100 %.
--   - Si el encargo exige revisión de calidad (EQR), desde ahora se pedirá antes de firmar ese papel.
-- Para saber cuántos encargos cambian, antes de aplicar se puede ejecutar cada UPDATE dentro de una transacción y terminarla con ROLLBACK.
-- Orden de despliegue: indiferente. Reversa: 2026-12-informe-disparador-resto.REVERSA.sql
BEGIN;
SET LOCAL lock_timeout = '5s';

UPDATE "audit_templates" AS t
SET "papers" = (
      SELECT jsonb_agg(CASE WHEN e.p->>'code' = 'E-02' AND e.p->>'title' LIKE 'Informe Final con Firma Digital%' THEN e.p || '{"isCompletionTrigger": true}'::jsonb ELSE e.p END ORDER BY e.ord)
      FROM jsonb_array_elements(t."papers") WITH ORDINALITY AS e(p, ord)
    ),
    "updatedAt" = now()
WHERE t."isSystem" = true
  AND t."name" = 'Auditoría Externa (NIA/ISA)'
  AND jsonb_typeof(t."papers") = 'array'
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(t."papers") AS x(p)
              WHERE x.p->>'code' = 'E-02' AND x.p->>'title' LIKE 'Informe Final con Firma Digital%' AND COALESCE(x.p->>'isCompletionTrigger', 'false') <> 'true');

UPDATE "working_papers" AS w
SET "isCompletionTrigger" = true
FROM "audits" a
JOIN "audit_templates" t ON t."id" = a."templateId"
WHERE w."auditId" = a."id"
  AND t."isSystem" = true AND t."name" = 'Auditoría Externa (NIA/ISA)'
  AND w."code" = 'E-02' AND w."title" LIKE 'Informe Final con Firma Digital%'
  AND w."isCompletionTrigger" = false
  AND NOT EXISTS (SELECT 1 FROM "working_papers" o WHERE o."auditId" = a."id" AND o."isCompletionTrigger" = true);

UPDATE "audit_templates" AS t
SET "papers" = (
      SELECT jsonb_agg(CASE WHEN e.p->>'code' = 'INF-02' AND e.p->>'title' LIKE 'Informe Final — Papel Membretado%' THEN e.p || '{"isCompletionTrigger": true}'::jsonb ELSE e.p END ORDER BY e.ord)
      FROM jsonb_array_elements(t."papers") WITH ORDINALITY AS e(p, ord)
    ),
    "updatedAt" = now()
WHERE t."isSystem" = true
  AND t."name" = 'Auditoría Interna Gubernamental (NAIG)'
  AND jsonb_typeof(t."papers") = 'array'
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(t."papers") AS x(p)
              WHERE x.p->>'code' = 'INF-02' AND x.p->>'title' LIKE 'Informe Final — Papel Membretado%' AND COALESCE(x.p->>'isCompletionTrigger', 'false') <> 'true');

UPDATE "working_papers" AS w
SET "isCompletionTrigger" = true
FROM "audits" a
JOIN "audit_templates" t ON t."id" = a."templateId"
WHERE w."auditId" = a."id"
  AND t."isSystem" = true AND t."name" = 'Auditoría Interna Gubernamental (NAIG)'
  AND w."code" = 'INF-02' AND w."title" LIKE 'Informe Final — Papel Membretado%'
  AND w."isCompletionTrigger" = false
  AND NOT EXISTS (SELECT 1 FROM "working_papers" o WHERE o."auditId" = a."id" AND o."isCompletionTrigger" = true);

UPDATE "audit_templates" AS t
SET "papers" = (
      SELECT jsonb_agg(CASE WHEN e.p->>'code' = 'E-02' AND e.p->>'title' LIKE 'Informe Forense Final%' THEN e.p || '{"isCompletionTrigger": true}'::jsonb ELSE e.p END ORDER BY e.ord)
      FROM jsonb_array_elements(t."papers") WITH ORDINALITY AS e(p, ord)
    ),
    "updatedAt" = now()
WHERE t."isSystem" = true
  AND t."name" = 'Auditoría Forense (ACFE + NIA 240)'
  AND jsonb_typeof(t."papers") = 'array'
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(t."papers") AS x(p)
              WHERE x.p->>'code' = 'E-02' AND x.p->>'title' LIKE 'Informe Forense Final%' AND COALESCE(x.p->>'isCompletionTrigger', 'false') <> 'true');

UPDATE "working_papers" AS w
SET "isCompletionTrigger" = true
FROM "audits" a
JOIN "audit_templates" t ON t."id" = a."templateId"
WHERE w."auditId" = a."id"
  AND t."isSystem" = true AND t."name" = 'Auditoría Forense (ACFE + NIA 240)'
  AND w."code" = 'E-02' AND w."title" LIKE 'Informe Forense Final%'
  AND w."isCompletionTrigger" = false
  AND NOT EXISTS (SELECT 1 FROM "working_papers" o WHERE o."auditId" = a."id" AND o."isCompletionTrigger" = true);

UPDATE "audit_templates" AS t
SET "papers" = (
      SELECT jsonb_agg(CASE WHEN e.p->>'code' = 'D-04' AND e.p->>'title' LIKE 'Informe de Auditoría de Seguridad de la Información%' THEN e.p || '{"isCompletionTrigger": true}'::jsonb ELSE e.p END ORDER BY e.ord)
      FROM jsonb_array_elements(t."papers") WITH ORDINALITY AS e(p, ord)
    ),
    "updatedAt" = now()
WHERE t."isSystem" = true
  AND t."name" = 'Auditoría IT Security (ISO 27001)'
  AND jsonb_typeof(t."papers") = 'array'
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(t."papers") AS x(p)
              WHERE x.p->>'code' = 'D-04' AND x.p->>'title' LIKE 'Informe de Auditoría de Seguridad de la Información%' AND COALESCE(x.p->>'isCompletionTrigger', 'false') <> 'true');

UPDATE "working_papers" AS w
SET "isCompletionTrigger" = true
FROM "audits" a
JOIN "audit_templates" t ON t."id" = a."templateId"
WHERE w."auditId" = a."id"
  AND t."isSystem" = true AND t."name" = 'Auditoría IT Security (ISO 27001)'
  AND w."code" = 'D-04' AND w."title" LIKE 'Informe de Auditoría de Seguridad de la Información%'
  AND w."isCompletionTrigger" = false
  AND NOT EXISTS (SELECT 1 FROM "working_papers" o WHERE o."auditId" = a."id" AND o."isCompletionTrigger" = true);

UPDATE "audit_templates" AS t
SET "papers" = (
      SELECT jsonb_agg(CASE WHEN e.p->>'code' = 'D-04' AND e.p->>'title' LIKE 'Informe ALD%' THEN e.p || '{"isCompletionTrigger": true}'::jsonb ELSE e.p END ORDER BY e.ord)
      FROM jsonb_array_elements(t."papers") WITH ORDINALITY AS e(p, ord)
    ),
    "updatedAt" = now()
WHERE t."isSystem" = true
  AND (t."code" = 'AUDIT_AML_PLD_V1' OR t."name" IN ('Auditoría AML/Prevención de LD/FT/FP', 'Auditoría AML/Prevención LD (LCDA/NRP-36)'))
  AND jsonb_typeof(t."papers") = 'array'
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(t."papers") AS x(p)
              WHERE x.p->>'code' = 'D-04' AND x.p->>'title' LIKE 'Informe ALD%' AND COALESCE(x.p->>'isCompletionTrigger', 'false') <> 'true');

UPDATE "working_papers" AS w
SET "isCompletionTrigger" = true
FROM "audits" a
JOIN "audit_templates" t ON t."id" = a."templateId"
WHERE w."auditId" = a."id"
  AND t."isSystem" = true AND (t."code" = 'AUDIT_AML_PLD_V1' OR t."name" IN ('Auditoría AML/Prevención de LD/FT/FP', 'Auditoría AML/Prevención LD (LCDA/NRP-36)'))
  AND w."code" = 'D-04' AND w."title" LIKE 'Informe ALD%'
  AND w."isCompletionTrigger" = false
  AND NOT EXISTS (SELECT 1 FROM "working_papers" o WHERE o."auditId" = a."id" AND o."isCompletionTrigger" = true);

UPDATE "audit_templates" AS t
SET "papers" = (
      SELECT jsonb_agg(CASE WHEN e.p->>'code' = 'D-07' AND e.p->>'title' LIKE 'Dictamen Fiscal%' THEN e.p || '{"isCompletionTrigger": true}'::jsonb ELSE e.p END ORDER BY e.ord)
      FROM jsonb_array_elements(t."papers") WITH ORDINALITY AS e(p, ord)
    ),
    "updatedAt" = now()
WHERE t."isSystem" = true
  AND t."name" = 'Auditoría Fiscal El Salvador (CT/DGII)'
  AND jsonb_typeof(t."papers") = 'array'
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(t."papers") AS x(p)
              WHERE x.p->>'code' = 'D-07' AND x.p->>'title' LIKE 'Dictamen Fiscal%' AND COALESCE(x.p->>'isCompletionTrigger', 'false') <> 'true');

UPDATE "working_papers" AS w
SET "isCompletionTrigger" = true
FROM "audits" a
JOIN "audit_templates" t ON t."id" = a."templateId"
WHERE w."auditId" = a."id"
  AND t."isSystem" = true AND t."name" = 'Auditoría Fiscal El Salvador (CT/DGII)'
  AND w."code" = 'D-07' AND w."title" LIKE 'Dictamen Fiscal%'
  AND w."isCompletionTrigger" = false
  AND NOT EXISTS (SELECT 1 FROM "working_papers" o WHERE o."auditId" = a."id" AND o."isCompletionTrigger" = true);

UPDATE "working_papers" AS w
SET "isCompletionTrigger" = true
FROM "audits" a
WHERE w."auditId" = a."id"
  AND a."templateId" IS NULL AND a."type" = 'INTERNAL_GOVERNMENTAL'
  AND w."code" = 'INF-01' AND w."title" LIKE 'Informe de Auditoría Gubernamental%'
  AND w."isCompletionTrigger" = false
  AND NOT EXISTS (SELECT 1 FROM "working_papers" o WHERE o."auditId" = a."id" AND o."isCompletionTrigger" = true);

UPDATE "working_papers" AS w
SET "isCompletionTrigger" = true
FROM "audits" a
WHERE w."auditId" = a."id"
  AND a."templateId" IS NULL AND a."type" = 'IT_SECURITY'
  AND w."code" = 'D-01' AND w."title" LIKE 'Informe de Auditoría de Seguridad de la Información%'
  AND w."isCompletionTrigger" = false
  AND NOT EXISTS (SELECT 1 FROM "working_papers" o WHERE o."auditId" = a."id" AND o."isCompletionTrigger" = true);

UPDATE "working_papers" AS w
SET "isCompletionTrigger" = true
FROM "audits" a
WHERE w."auditId" = a."id"
  AND a."templateId" IS NULL AND a."type" = 'BCP_CONTINUITY'
  AND w."code" = 'D-01' AND w."title" LIKE 'Informe de Auditoría BCP%'
  AND w."isCompletionTrigger" = false
  AND NOT EXISTS (SELECT 1 FROM "working_papers" o WHERE o."auditId" = a."id" AND o."isCompletionTrigger" = true);

UPDATE "working_papers" AS w
SET "isCompletionTrigger" = true
FROM "audits" a
WHERE w."auditId" = a."id"
  AND a."templateId" IS NULL AND a."type" = 'IT_SYSTEMS'
  AND w."code" = 'C-01' AND w."title" LIKE 'Informe de Auditoría de Sistemas de Información%'
  AND w."isCompletionTrigger" = false
  AND NOT EXISTS (SELECT 1 FROM "working_papers" o WHERE o."auditId" = a."id" AND o."isCompletionTrigger" = true);

UPDATE "working_papers" AS w
SET "isCompletionTrigger" = true
FROM "audits" a
WHERE w."auditId" = a."id"
  AND a."templateId" IS NULL AND a."type" = 'AML'
  AND w."code" = 'D-01' AND w."title" LIKE 'Informe ALD%'
  AND w."isCompletionTrigger" = false
  AND NOT EXISTS (SELECT 1 FROM "working_papers" o WHERE o."auditId" = a."id" AND o."isCompletionTrigger" = true);

COMMIT;
