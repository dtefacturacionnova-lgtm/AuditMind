-- Reversa de 2026-12-informe-disparador-copias.sql. Solo toca plantillas propias (isSystem = false) y sus encargos.
-- Cuidado: no distingue la marca que puso el archivo de la que una copia hecha después ya traía. Las plantillas del sistema renombradas
-- las revierte 2026-12-informe-disparador-resto.REVERSA.sql solo si conservan el nombre original.
BEGIN;
SET LOCAL lock_timeout = '5s';

WITH informe(code, title) AS (VALUES
  ('E-02', 'Informe Final con Firma Digital%'),
  ('INF-02', 'Informe Final — Papel Membretado%'),
  ('E-02', 'Informe Forense Final%'),
  ('D-04', 'Informe de Auditoría de Seguridad de la Información%'),
  ('D-04', 'Informe ALD%'),
  ('D-07', 'Dictamen Fiscal%'))
UPDATE "working_papers" AS w
SET "isCompletionTrigger" = false
FROM "audits" a, "audit_templates" t, informe i
WHERE w."auditId" = a."id" AND t."id" = a."templateId" AND t."isSystem" = false
  AND w."code" = i.code AND w."title" LIKE i.title
  AND w."isCompletionTrigger" = true;

WITH informe(code, title) AS (VALUES
  ('E-02', 'Informe Final con Firma Digital%'),
  ('INF-02', 'Informe Final — Papel Membretado%'),
  ('E-02', 'Informe Forense Final%'),
  ('D-04', 'Informe de Auditoría de Seguridad de la Información%'),
  ('D-04', 'Informe ALD%'),
  ('D-07', 'Dictamen Fiscal%')),
sin_marca AS (
  SELECT t."id", jsonb_agg(
           CASE WHEN EXISTS (SELECT 1 FROM informe i WHERE e.p->>'code' = i.code AND e.p->>'title' LIKE i.title)
                THEN e.p - 'isCompletionTrigger' ELSE e.p END ORDER BY e.ord) AS papers
  FROM "audit_templates" t
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(t."papers") = 'array' THEN t."papers" ELSE '[]'::jsonb END)
    WITH ORDINALITY AS e(p, ord)
  WHERE t."isSystem" = false
  GROUP BY t."id"
  HAVING bool_or(EXISTS (SELECT 1 FROM informe i WHERE e.p->>'code' = i.code AND e.p->>'title' LIKE i.title) AND e.p ? 'isCompletionTrigger')
)
UPDATE "audit_templates" AS t SET "papers" = s.papers, "updatedAt" = now()
FROM sin_marca s WHERE t."id" = s."id";

COMMIT;
