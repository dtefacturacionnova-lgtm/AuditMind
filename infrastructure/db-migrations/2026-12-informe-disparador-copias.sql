-- OPCIONAL, decisión del dueño: marca el informe final también en las plantillas PROPIAS (copias) y en las del sistema renombradas, que
-- 2026-12-informe-disparador-resto.sql no toca. Se reconoce por el código y el título del papel. Aplicar DESPUÉS de ese archivo.
-- Antes, mirar cuántas son con 2026-12-informe-disparador-copias.CONTEO.sql.
-- SOLO datos. Idempotente. Mismos efectos sobre devengo y EQR que el archivo principal.
-- Anota en "_respaldo_informe_copias" lo que marca, para poder revertir exactamente eso.
-- Reversa: 2026-12-informe-disparador-copias.REVERSA.sql
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS "_respaldo_informe_copias" ("tabla" text NOT NULL, "id" text NOT NULL, "fecha" timestamptz NOT NULL DEFAULT now());
ALTER TABLE "_respaldo_informe_copias" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "_respaldo_informe_copias" FROM anon, authenticated;

WITH informe(code, title) AS (VALUES
  ('E-02', 'Informe Final con Firma Digital%'),
  ('INF-02', 'Informe Final — Papel Membretado%'),
  ('E-02', 'Informe Forense Final%'),
  ('D-04', 'Informe de Auditoría de Seguridad de la Información%'),
  ('D-04', 'Informe ALD%'),
  ('D-07', 'Dictamen Fiscal%')),
marcadas AS (
  SELECT t."id", jsonb_agg(
           CASE WHEN EXISTS (SELECT 1 FROM informe i WHERE e.p->>'code' = i.code AND e.p->>'title' LIKE i.title)
                THEN e.p || '{"isCompletionTrigger": true}'::jsonb ELSE e.p END ORDER BY e.ord) AS papers
  FROM "audit_templates" t
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(t."papers") = 'array' THEN t."papers" ELSE '[]'::jsonb END)
    WITH ORDINALITY AS e(p, ord)
  GROUP BY t."id"
  HAVING bool_or(COALESCE(e.p->>'isCompletionTrigger', 'false') <> 'true'
                 AND EXISTS (SELECT 1 FROM informe i WHERE e.p->>'code' = i.code AND e.p->>'title' LIKE i.title))
     AND NOT bool_or(COALESCE(e.p->>'isCompletionTrigger', 'false') = 'true')
),
actualizadas AS (
  UPDATE "audit_templates" AS t SET "papers" = m.papers, "updatedAt" = now()
  FROM marcadas m WHERE t."id" = m."id"
  RETURNING t."id")
INSERT INTO "_respaldo_informe_copias" ("tabla", "id") SELECT 'audit_templates', "id"::text FROM actualizadas;

WITH informe(code, title) AS (VALUES
  ('E-02', 'Informe Final con Firma Digital%'),
  ('INF-02', 'Informe Final — Papel Membretado%'),
  ('E-02', 'Informe Forense Final%'),
  ('D-04', 'Informe de Auditoría de Seguridad de la Información%'),
  ('D-04', 'Informe ALD%'),
  ('D-07', 'Dictamen Fiscal%')),
marcados AS (
  UPDATE "working_papers" AS w
  SET "isCompletionTrigger" = true
  FROM "audits" a, informe i
  WHERE w."auditId" = a."id" AND a."templateId" IS NOT NULL
    AND w."code" = i.code AND w."title" LIKE i.title
    AND w."isCompletionTrigger" = false
    AND NOT EXISTS (SELECT 1 FROM "working_papers" o WHERE o."auditId" = a."id" AND o."isCompletionTrigger" = true)
  RETURNING w."id")
INSERT INTO "_respaldo_informe_copias" ("tabla", "id") SELECT 'working_papers', "id"::text FROM marcados;

COMMIT;
