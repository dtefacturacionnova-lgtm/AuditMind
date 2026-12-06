#!/usr/bin/env node
/* eslint-disable */
'use strict';

/**
 * Verificación del SQL del estado del armado del expediente (2026-12-expediente-armado-estado.sql). SOLO LEE: no escribe nada.
 *
 *   node infrastructure/db-migrations/2026-12-expediente-armado-estado-verificar.js antes
 *   node infrastructure/db-migrations/2026-12-expediente-armado-estado-verificar.js despues
 *
 * «antes»:   confirma que la tabla audits existe y que la migración NO está aplicada (ni a medias), y LISTA (ids y títulos, ningún otro dato) las auditorías con
 *            plantilla y SIN ningún papel: pueden ser armados que fallaron en silencio antes de este arreglo o auditorías creadas «solo estructura».
 * «despues»: tipo ScaffoldStatus (PENDING, OK, FAILED), las 3 columnas con su tipo y valor por defecto, y que NINGUNA auditoría quedó en FAILED/PENDING por la migración.
 *
 * Usa DATABASE_URL del entorno o, si no existe, de apps/api/.env. Imprime a qué base se conectó (servidor y nombre, nunca la contraseña).
 * Código de salida: 0 todo en orden, 1 hay un problema, 2 no pudo verificar.
 */

const path = require('path');
const MODE = (process.argv[2] || '').toLowerCase();
if (MODE !== 'antes' && MODE !== 'despues') { console.error('Uso: node 2026-12-expediente-armado-estado-verificar.js antes | despues'); process.exit(2); }
if (!process.env.DATABASE_URL) { try { require('dotenv').config({ path: path.join(__dirname, '..', '..', 'apps', 'api', '.env') }); } catch (e) { /* sin dotenv */ } }
const url = process.env.DATABASE_URL;
if (!url) { console.error('No hay DATABASE_URL (ni en el entorno ni en apps/api/.env).'); process.exit(2); }

const { PrismaClient } = require('@prisma/client');
(async () => {
  const sep = url.includes('?') ? '&' : '?';
  const prisma = new PrismaClient({ datasourceUrl: `${url}${sep}connection_limit=1` });
  const q = (sql) => prisma.$queryRawUnsafe(sql);
  const problemas = [];
  try {
    const u = new URL(url);
    console.log(`Base: ${u.hostname}:${u.port || '5432'}${u.pathname}`);
    const cols = await q(`SELECT column_name, udt_name, column_default, is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='audits' AND column_name IN ('scaffoldStatus','scaffoldError','scaffoldAt')`);
    const tipo = await q(`SELECT e.enumlabel FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname='public' AND t.typname='ScaffoldStatus' ORDER BY e.enumsortorder`);
    if (!(await q(`SELECT 1 AS x FROM information_schema.tables WHERE table_schema='public' AND table_name='audits'`)).length) problemas.push('no existe la tabla audits');

    if (MODE === 'antes') {
      console.log(`Columnas ya presentes: ${cols.length}/3 · tipo ScaffoldStatus: ${tipo.length ? 'existe' : 'no existe'}`);
      if (cols.length === 3 && tipo.length) console.log('AVISO: la migración parece ya aplicada (es idempotente, se puede volver a correr).');
      else if (cols.length || tipo.length) problemas.push('migración aplicada a medias');
      const sinPapeles = await q(`SELECT a."id", a."title", a."status"::text AS status FROM "audits" a WHERE a."templateId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "working_papers" w WHERE w."auditId" = a."id") ORDER BY a."createdAt" DESC LIMIT 50`);
      console.log(`Auditorías con plantilla y SIN papeles (revisar a mano; pueden ser «solo estructura»): ${sinPapeles.length}`);
      for (const r of sinPapeles) console.log(`  ${r.id}  [${r.status}]  ${r.title}`);
    } else {
      const labels = tipo.map((r) => r.enumlabel).join(',');
      if (labels !== 'PENDING,OK,FAILED') problemas.push(`tipo ScaffoldStatus inesperado: ${labels || '(no existe)'}`);
      const by = Object.fromEntries(cols.map((c) => [c.column_name, c]));
      const ex = (n, udt, nullable, defRe) => {
        const c = by[n];
        if (!c) return problemas.push(`falta la columna audits.${n}`);
        if (c.udt_name !== udt) problemas.push(`audits.${n}: tipo ${c.udt_name}, se esperaba ${udt}`);
        if ((c.is_nullable === 'YES') !== nullable) problemas.push(`audits.${n}: nulabilidad inesperada`);
        if (defRe && !defRe.test(String(c.column_default))) problemas.push(`audits.${n}: valor por defecto inesperado (${c.column_default})`);
      };
      ex('scaffoldStatus', 'ScaffoldStatus', false, /'OK'/); ex('scaffoldError', 'text', true); ex('scaffoldAt', 'timestamp', true);
      if (!problemas.length) {
        const dist = await q(`SELECT "scaffoldStatus"::text AS s, count(*)::int AS n FROM "audits" GROUP BY 1 ORDER BY 1`);
        console.log('Auditorías por estado de armado: ' + dist.map((r) => `${r.s}=${r.n}`).join(' · '));
        const raros = dist.filter((r) => r.s !== 'OK').reduce((s, r) => s + r.n, 0);
        if (raros) console.log(`AVISO: ${raros} auditoría(s) en PENDING/FAILED (si la migración es recién aplicada no debería haber ninguna: son armados posteriores).`);
      }
    }
    if (problemas.length) { console.error('PROBLEMAS:\n - ' + problemas.join('\n - ')); process.exitCode = 1; } else console.log('OK: todo en orden.');
  } catch (e) { console.error('No se pudo verificar:', e.message); process.exitCode = 2; }
  finally { await prisma.$disconnect(); }
})();
