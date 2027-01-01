-- Reversa de 2026-12-informe-disparador-copias.sql: quita la marca solo a lo que ese archivo anotó en "_respaldo_informe_copias".
BEGIN;
SET LOCAL lock_timeout = '5s';

UPDATE "working_papers" AS w
SET "isCompletionTrigger" = false
FROM "_respaldo_informe_copias" r
WHERE r."tabla" = 'working_papers' AND w."id"::text = r."id";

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
  WHERE t."id"::text IN (SELECT "id" FROM "_respaldo_informe_copias" WHERE "tabla" = 'audit_templates')
  GROUP BY t."id"
)
UPDATE "audit_templates" AS t SET "papers" = s.papers, "updatedAt" = now()
FROM sin_marca s WHERE t."id" = s."id";

DROP TABLE "_respaldo_informe_copias";

COMMIT;
