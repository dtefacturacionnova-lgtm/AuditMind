-- SOLO LECTURA. Cuántas plantillas propias (copias) o del sistema renombradas, y cuántos encargos, quedaron sin la marca de informe final
-- después de aplicar 2026-12-informe-disparador-resto.sql. Con ceros, no hace falta 2026-12-informe-disparador-copias.sql.
WITH informe(code, title) AS (VALUES
  ('E-02', 'Informe Final con Firma Digital%'),
  ('INF-02', 'Informe Final — Papel Membretado%'),
  ('E-02', 'Informe Forense Final%'),
  ('D-04', 'Informe de Auditoría de Seguridad de la Información%'),
  ('D-04', 'Informe ALD%'),
  ('D-07', 'Dictamen Fiscal%'))
SELECT 'plantillas' AS que, t."name" AS plantilla, t."isSystem" AS del_sistema, count(*) AS cuantos
FROM "audit_templates" t
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(t."papers") = 'array' THEN t."papers" ELSE '[]'::jsonb END) AS x(p)
JOIN informe i ON x.p->>'code' = i.code AND x.p->>'title' LIKE i.title
WHERE COALESCE(x.p->>'isCompletionTrigger', 'false') <> 'true'
  -- Igual que el archivo principal: si la plantilla ya tiene otro papel marcado, no se toca.
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(t."papers") = 'array' THEN t."papers" ELSE '[]'::jsonb END) AS y(q)
                  WHERE y.q->>'isCompletionTrigger' = 'true')
GROUP BY 2, 3
UNION ALL
SELECT 'encargos', t."name", t."isSystem", count(DISTINCT w."auditId")
FROM "working_papers" w
JOIN "audits" a ON a."id" = w."auditId"
JOIN "audit_templates" t ON t."id" = a."templateId"
JOIN informe i ON w."code" = i.code AND w."title" LIKE i.title
WHERE w."isCompletionTrigger" = false
  AND NOT EXISTS (SELECT 1 FROM "working_papers" o WHERE o."auditId" = a."id" AND o."isCompletionTrigger" = true)
GROUP BY 2, 3
ORDER BY 1, 2;
