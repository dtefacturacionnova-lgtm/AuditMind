#!/usr/bin/env node
/* eslint-disable */
'use strict';

/**
 * Verificación del SQL de archivos del portal PBC (2026-11-pbc-archivos.sql). SOLO LEE: no escribe nada en la base.
 *
 *   node infrastructure/db-migrations/2026-11-pbc-archivos-verificar.js antes     (antes de aplicar: la tabla no debe existir; cuenta lo que hay hoy)
 *   node infrastructure/db-migrations/2026-11-pbc-archivos-verificar.js despues   (después de aplicar: estructura, claves, índices y seguridad en orden, y lo de hoy intacto)
 *
 * Usa DATABASE_URL de la variable de entorno o, si no existe, de apps/api/.env. Imprime a qué base se conectó (servidor y nombre, nunca la
 * contraseña). Termina con código 0 si todo está en orden y 1 si hay algún problema.
 */

const path = require('path');

const MODE = (process.argv[2] || 'despues').toLowerCase();
if (MODE !== 'antes' && MODE !== 'despues') {
  console.error('Uso: node 2026-11-pbc-archivos-verificar.js antes|despues');
  process.exit(2);
}
if (!process.env.DATABASE_URL) {
  try { require('dotenv').config({ path: path.join(__dirname, '..', '..', 'apps', 'api', '.env') }); } catch (e) { /* sin dotenv */ }
}
if (!process.env.DATABASE_URL) {
  console.error('No hay DATABASE_URL (ni en el entorno ni en apps/api/.env).');
  process.exit(2);
}

const { PrismaClient } = require('@prisma/client');

let problems = 0;
const ok = (msg) => console.log(`  [OK]     ${msg}`);
const fail = (msg) => { problems++; console.log(`  [FALLA]  ${msg}`); };
const info = (msg) => console.log(`           ${msg}`);
const check = (cond, good, bad) => (cond ? ok(good) : fail(bad));
const n = (v) => Number(v);

/** El pooler de Supabase tiene pocas conexiones compartidas con la API: esta verificación solo necesita UNA. */
function withOneConnection(url) {
  if (/[?&]connection_limit=/.test(url)) return url;
  return url + (url.includes('?') ? '&' : '?') + 'connection_limit=1';
}
function target(url) {
  try { const u = new URL(url); return `${u.hostname}:${u.port || '5432'}${u.pathname}`; } catch (e) { return '(dirección ilegible)'; }
}

(async () => {
  const prisma = new PrismaClient({ datasourceUrl: withOneConnection(process.env.DATABASE_URL) });
  const q = (sql, ...params) => prisma.$queryRawUnsafe(sql, ...params);
  try {
    console.log(`\nVerificación «${MODE}» de archivos del portal PBC`);
    console.log(`Base: ${target(process.env.DATABASE_URL)}`);

    const hasTable = n((await q(`select count(*)::int c from information_schema.tables where table_schema='public' and table_name='pbc_files'`))[0].c) === 1;
    const reqs = n((await q(`select count(*)::int c from pbc_requests`))[0].c);
    const msgs = n((await q(`select count(*)::int c from pbc_messages`))[0].c);
    const withNames = n((await q(`select count(*)::int c from pbc_requests where jsonb_array_length("fileUrls"::jsonb) > 0`))[0].c);

    if (MODE === 'antes') {
      console.log('\n1) Estado actual (no debe existir la tabla todavía)');
      check(!hasTable, 'No existe la tabla pbc_files.', 'La tabla pbc_files YA existe. NO apliques el SQL: se aplicó antes (o a medias).');
      const scan = (await q(`select typname from pg_type t join pg_namespace s on s.oid=t.typnamespace where s.nspname='public' and typname='SignatureAttachmentScan'`)).length;
      check(scan === 1, 'Existe el tipo SignatureAttachmentScan que la tabla nueva reutiliza.', 'Falta el tipo SignatureAttachmentScan (la firma no está instalada): el SQL fallaría.');
      console.log('\n2) Lo que hay hoy y que NO debe cambiar');
      info(`Solicitudes PBC: ${reqs}`);
      info(`Mensajes PBC: ${msgs}`);
      info(`Solicitudes con «archivos» que en realidad son solo nombres: ${withNames}`);
    } else {
      console.log('\n1) Estructura');
      check(hasTable, 'Existe la tabla pbc_files.', 'Falta la tabla pbc_files: el SQL no se aplicó.');
      if (hasTable) {
        const cols = (await q(`select column_name, is_nullable from information_schema.columns where table_schema='public' and table_name='pbc_files'`));
        const names = cols.map((c) => c.column_name);
        const need = ['id', 'requestId', 'messageId', 'originalName', 'detectedType', 'sizeBytes', 'originalSha256', 'quarantinePath', 'safePath', 'safeSha256', 'scanStatus', 'submitted', 'uploadedByEmail', 'ip', 'userAgent', 'createdAt'];
        const missing = need.filter((c) => !names.includes(c));
        check(missing.length === 0, `Tiene las ${need.length} columnas esperadas.`, `Faltan columnas: ${missing.join(', ')}.`);
        const nullable = Object.fromEntries(cols.map((c) => [c.column_name, c.is_nullable]));
        check(nullable.messageId === 'YES' && nullable.requestId === 'NO' && nullable.safePath === 'NO' && nullable.safeSha256 === 'NO', 'messageId admite nulo (pendiente de enviar); solicitud, ruta limpia y huella no.', 'Los nulos de messageId/requestId/safePath/safeSha256 no son los esperados.');
        const idx = (await q(`select indexname, indexdef from pg_indexes where schemaname='public' and tablename='pbc_files'`));
        const byName = Object.fromEntries(idx.map((r) => [r.indexname, r.indexdef]));
        check(!!byName['pbc_files_requestId_idx'] && !!byName['pbc_files_messageId_idx'], 'Índices por solicitud y por mensaje.', 'Faltan los índices por solicitud o por mensaje.');
        check(/WHERE/i.test(byName['pbc_files_pending_createdAt_idx'] || ''), 'Índice parcial de pendientes para la limpieza horaria.', 'Falta el índice parcial de pendientes.');
        const fks = (await q(`select conname, confdeltype from pg_constraint where contype='f' and conname in ('pbc_files_requestId_fkey','pbc_files_messageId_fkey')`));
        const fk = Object.fromEntries(fks.map((r) => [r.conname, r.confdeltype]));
        check(fk['pbc_files_requestId_fkey'] === 'c', 'El archivo cae con su solicitud (CASCADE).', 'Falta o no es CASCADE la clave a pbc_requests.');
        check(fk['pbc_files_messageId_fkey'] === 'n', 'Al borrar un mensaje el archivo queda pendiente, no se pierde en silencio (SET NULL).', 'Falta o no es SET NULL la clave a pbc_messages.');
      }
      console.log('\n2) Seguridad');
      if (hasTable) {
        const rls = (await q(`select relrowsecurity r from pg_class where oid='pbc_files'::regclass`))[0].r;
        check(rls === true, 'RLS activo en pbc_files.', 'RLS NO está activo en pbc_files.');
        const grants = n((await q(`select count(*)::int c from information_schema.role_table_grants where table_schema='public' and table_name='pbc_files' and grantee in ('anon','authenticated')`))[0].c);
        check(grants === 0, 'anon y authenticated no tienen ningún permiso sobre pbc_files.', `anon/authenticated tienen ${grants} permiso(s) sobre pbc_files.`);
      }
      console.log('\n3) Datos existentes intactos');
      info(`Solicitudes PBC: ${reqs} (compara con «antes»)`);
      info(`Mensajes PBC: ${msgs} (compara con «antes»)`);
      if (hasTable) info(`Archivos registrados hasta ahora: ${n((await q(`select count(*)::int c from pbc_files`))[0].c)}`);
    }
    console.log(problems === 0 ? '\nTODO EN ORDEN\n' : `\n${problems} PROBLEMA(S): revisa las líneas [FALLA]\n`);
    process.exitCode = problems === 0 ? 0 : 1;
  } catch (e) {
    console.error('Error al verificar:', e && e.message ? e.message.split('\n').slice(-1)[0] : e);
    process.exitCode = 2;
  } finally {
    await prisma.$disconnect();
  }
})();
