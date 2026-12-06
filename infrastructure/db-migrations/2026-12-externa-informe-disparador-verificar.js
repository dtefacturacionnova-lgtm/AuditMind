#!/usr/bin/env node
/* eslint-disable */
'use strict';

/**
 * Verificación del backfill del papel disparador de Auditoría Externa (2026-12-externa-informe-disparador.sql). SOLO LEE: no escribe nada.
 *
 *   node infrastructure/db-migrations/2026-12-externa-informe-disparador-verificar.js antes
 *   node infrastructure/db-migrations/2026-12-externa-informe-disparador-verificar.js despues
 *
 * «antes»:   cuántas plantillas v1.0 y papeles hay por marcar, y CUÁNTOS de esos papeles ya están firmados (su devengo por informe pasará a 100 %).
 * «despues»: 0 plantillas y 0 papeles por marcar; ninguna auditoría con más de un papel disparador; cuántos papeles quedaron marcados.
 *
 * Usa DATABASE_URL del entorno o, si no existe, de apps/api/.env. Imprime a qué base se conectó (servidor y nombre, nunca la contraseña).
 * Código de salida: 0 todo en orden (en «antes» siempre 0), 1 hay un problema, 2 no pudo verificar.
 */

const path = require('path');

const TPL = `(t."code" = 'AUDIT_EXTERNAL_FINANCIAL_V1' OR t."name" = 'Auditoría Financiera Externa v1.0')`;
const SIGNED = `('SIGNED_OFF','CLOSED','APPROVED','ARCHIVED')`;

function loadDatabaseUrl() {
  if (!process.env.DATABASE_URL) {
    try { require('dotenv').config({ path: path.join(__dirname, '..', '..', 'apps', 'api', '.env') }); } catch (e) { /* sin dotenv */ }
  }
  return process.env.DATABASE_URL || null;
}

const MODE = (process.argv[2] || '').toLowerCase();
if (MODE !== 'antes' && MODE !== 'despues') {
  console.error('Uso: node 2026-12-externa-informe-disparador-verificar.js antes | despues');
  process.exit(2);
}
const url = loadDatabaseUrl();
if (!url) { console.error('No hay DATABASE_URL (ni en el entorno ni en apps/api/.env).'); process.exit(2); }

const { PrismaClient } = require('@prisma/client');
(async () => {
  const sep = url.includes('?') ? '&' : '?';
  const prisma = new PrismaClient({ datasourceUrl: `${url}${sep}connection_limit=1` });
  const q = async (sql) => Number((await prisma.$queryRawUnsafe(sql))[0].n);
  try {
    const u = new URL(url);
    console.log(`Base: ${u.hostname}:${u.port || '5432'}${u.pathname}`);
    const sinMarcarPlantillas = await q(`
      SELECT count(*)::int AS n FROM "audit_templates" t
      WHERE t."isSystem" = true AND ${TPL} AND jsonb_typeof(t."papers") = 'array'
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(t."papers") AS x(p) WHERE x.p->>'code' = 'E-02' AND x.p->>'title' LIKE 'Informe Final con Firma Digital%'
                    AND COALESCE(x.p->>'isCompletionTrigger', 'false') <> 'true')`);
    const porMarcarE02 = `
      FROM "working_papers" w JOIN "audits" a ON a."id" = w."auditId" JOIN "audit_templates" t ON t."id" = a."templateId"
      WHERE t."isSystem" = true AND ${TPL} AND w."code" = 'E-02' AND w."title" LIKE 'Informe Final con Firma Digital%' AND w."isCompletionTrigger" = false
        AND NOT EXISTS (SELECT 1 FROM "working_papers" o WHERE o."auditId" = a."id" AND o."isCompletionTrigger" = true)`;
    const porMarcarD03 = `
      FROM "working_papers" w JOIN "audits" a ON a."id" = w."auditId"
      WHERE a."templateId" IS NULL AND a."type" = 'EXTERNAL_FINANCIAL' AND w."code" = 'D-03'
        AND w."title" LIKE 'Informe del Auditor Independiente — Formato CVPCPA%' AND w."isCompletionTrigger" = false
        AND NOT EXISTS (SELECT 1 FROM "working_papers" o WHERE o."auditId" = a."id" AND o."isCompletionTrigger" = true)`;
    const e02 = await q(`SELECT count(*)::int AS n ${porMarcarE02}`);
    const d03 = await q(`SELECT count(*)::int AS n ${porMarcarD03}`);
    const firmados = (await q(`SELECT count(*)::int AS n ${porMarcarE02} AND w."status"::text IN ${SIGNED}`))
                   + (await q(`SELECT count(*)::int AS n ${porMarcarD03} AND w."status"::text IN ${SIGNED}`));
    const marcados = await q(`SELECT count(*)::int AS n FROM "working_papers" w JOIN "audits" a ON a."id" = w."auditId"
      WHERE w."isCompletionTrigger" = true AND a."type" = 'EXTERNAL_FINANCIAL'`);
    const duplicados = await q(`SELECT count(*)::int AS n FROM (SELECT "auditId" FROM "working_papers" WHERE "isCompletionTrigger" = true GROUP BY "auditId" HAVING count(*) > 1) d`);

    console.log(`Plantillas v1.0 con E-02 sin marcar: ${sinMarcarPlantillas}`);
    console.log(`Papeles E-02 por marcar (auditorías con la plantilla): ${e02}`);
    console.log(`Papeles D-03 por marcar (EXTERNAL_FINANCIAL sin plantilla): ${d03}`);
    console.log(`  de ellos YA firmados (su devengo por informe pasará a 100 %): ${firmados}`);
    console.log(`Papeles disparadores en auditorías EXTERNAL_FINANCIAL: ${marcados}`);
    console.log(`Auditorías con más de un papel disparador: ${duplicados}`);

    if (MODE === 'despues') {
      const problemas = [];
      if (sinMarcarPlantillas) problemas.push(`${sinMarcarPlantillas} plantilla(s) sin marcar`);
      if (e02 || d03) problemas.push(`${e02 + d03} papel(es) sin marcar`);
      if (duplicados) problemas.push(`${duplicados} auditoría(s) con más de un disparador`);
      if (problemas.length) { console.error(`PROBLEMA: ${problemas.join('; ')}`); process.exitCode = 1; }
      else console.log('OK: todo en orden.');
    }
  } catch (e) {
    console.error('No se pudo verificar:', e.message);
    process.exitCode = 2;
  } finally {
    await prisma.$disconnect();
  }
})();
