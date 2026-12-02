-- ════════════════════════════════════════════════════════════════════════════
-- Renombre de la plantilla de sistema de AML: «Auditoría AML/Prevención LD (LCDA/NRP-36)» → «Auditoría AML/Prevención de LD/FT/FP»
-- La LCDA (1998) fue derogada por la Ley Especial PLD/FT/FP (Decreto Legislativo 426/2025); el nombre visible no puede citarla.
--
-- Qué hace: SOLO cambia `name` y pone el `code` estable `AUDIT_AML_PLD_V1` en las filas de sistema que todavía tienen el nombre viejo. NO cambia
-- el id (las auditorías creadas desde la plantilla siguen enlazadas), ni el contenido (papeles, secciones, descripción): eso lo actualiza, si se
-- quiere, el botón «Restaurar / actualizar plantillas de sistema» (reseed), que con el código nuevo reconoce la fila por el `code` o por el nombre viejo.
-- Es DATOS, no esquema: no hay columnas nuevas ni hace falta `prisma generate`. Solo UPDATE; idempotente (una segunda corrida no encuentra nada que cambiar).
-- Se salta una organización que ya tenga el `code` en otra fila (el único es por organización). NO usar `prisma db push`.
-- Orden de despliegue: indiferente. Con el código nuevo desplegado, el reseed reconoce AMBOS nombres; con el código viejo, ninguna de las dos órdenes crea duplicados
-- salvo que un CAE pulse el reseed en esa ventana (con el SQL aplicado y el código viejo, el reseed no encontraría el nombre viejo y crearía una fila nueva con él).
-- Por eso conviene desplegar el código y aplicar este SQL en la misma sesión.
-- Reversa: 2026-12-aml-plantilla-renombre.REVERSA.sql
-- ════════════════════════════════════════════════════════════════════════════

BEGIN;

SET LOCAL lock_timeout = '5s';

UPDATE "audit_templates" AS t
SET "name"      = 'Auditoría AML/Prevención de LD/FT/FP',
    "code"      = 'AUDIT_AML_PLD_V1',
    "updatedAt" = now()
WHERE t."isSystem" = true
  AND t."name" = 'Auditoría AML/Prevención LD (LCDA/NRP-36)'
  AND t."code" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "audit_templates" x
    WHERE x."organizationId" = t."organizationId" AND x."code" = 'AUDIT_AML_PLD_V1'
  );

COMMIT;
