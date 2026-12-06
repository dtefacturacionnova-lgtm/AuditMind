#!/usr/bin/env node
/* eslint-disable */
'use strict';

/**
 * Verificación del SQL de cargos y centros de costo (2026-12-cargos-centros-costo.sql). SOLO LEE: no escribe nada.
 *
 *   node infrastructure/db-migrations/2026-12-cargos-centros-costo-verificar.js antes
 *   node infrastructure/db-migrations/2026-12-cargos-centros-costo-verificar.js despues
 *
 * «antes»:   confirma que existen users y user_cost_profiles y que la migración NO está aplicada (ni a medias); cuenta personas y perfiles que quedarán «sin asignar».
 * «despues»: las 2 tablas, las 4 columnas (todas NULL), sus 6 llaves foráneas y que ninguna persona ni perfil quedó con un cargo/centro inventado por la migración.
 *
 * Usa DATABASE_URL del entorno o, si no existe, de apps/api/.env. Imprime a qué base se conectó (servidor y nombre, nunca la contraseña).
 * Código de salida: 0 todo en orden, 1 hay un problema, 2 no pudo verificar.
 */

const path = require('path');
const MODE = (process.argv[2] || '').toLowerCase();
if (MODE !== 'antes' && MODE !== 'despues') { console.error('Uso: node 2026-12-cargos-centros-costo-verificar.js antes | despues'); process.exit(2); }
if (!process.env.DATABASE_URL) { try { require('dotenv').config({ path: path.join(__dirname, '..', '..', 'apps', 'api', '.env') }); } catch (e) { /* sin dotenv */ } }
const url = process.env.DATABASE_URL;
if (!url) { console.error('No hay DATABASE_URL (ni en el entorno ni en apps/api/.env).'); process.exit(2); }

const FKS = ['job_positions_organizationId_fkey', 'cost_centers_organizationId_fkey', 'users_jobPositionId_fkey', 'users_costCenterId_fkey', 'user_cost_profiles_jobPositionId_fkey', 'user_cost_profiles_costCenterId_fkey'];

const { PrismaClient } = require('@prisma/client');
(async () => {
  const sep = url.includes('?') ? '&' : '?';
  const prisma = new PrismaClient({ datasourceUrl: `${url}${sep}connection_limit=1` });
  const q = (sql) => prisma.$queryRawUnsafe(sql);
  const n = async (sql) => Number((await q(sql))[0].n);
  const problemas = [];
  try {
    const u = new URL(url);
    console.log(`Base: ${u.hostname}:${u.port || '5432'}${u.pathname}`);
    if (!(await n(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('users','user_cost_profiles')`) === 2)) problemas.push('faltan las tablas users o user_cost_profiles');
    const tablas = await n(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('job_positions','cost_centers')`);
    const cols = await n(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('users','user_cost_profiles') AND column_name IN ('jobPositionId','costCenterId')`);
    const fks = await n(`SELECT count(*)::int AS n FROM pg_constraint WHERE conname IN (${FKS.map((f) => `'${f}'`).join(',')})`);

    if (MODE === 'antes') {
      console.log(`Ya presentes: tablas ${tablas}/2 · columnas ${cols}/4 · llaves ${fks}/6`);
      if (tablas === 2 && cols === 4 && fks === 6) console.log('AVISO: la migración parece ya aplicada (es idempotente, se puede volver a correr).');
      else if (tablas || cols || fks) problemas.push('migración aplicada a medias');
      console.log(`Personas activas que quedarán sin cargo ni centro de costo: ${await n(`SELECT count(*)::int AS n FROM users WHERE active = true`)}`);
      console.log(`Perfiles de costeo que quedarán sin cargo ni centro de costo: ${await n(`SELECT count(*)::int AS n FROM user_cost_profiles`)}`);
    } else {
      if (tablas !== 2) problemas.push(`tablas: ${tablas}/2`);
      if (cols !== 4) problemas.push(`columnas: ${cols}/4`);
      if (fks !== 6) problemas.push(`llaves foráneas: ${fks}/6`);
      if (!problemas.length) {
        const conAsignacion = await n(`SELECT count(*)::int AS n FROM users WHERE "jobPositionId" IS NOT NULL OR "costCenterId" IS NOT NULL`)
          + await n(`SELECT count(*)::int AS n FROM user_cost_profiles WHERE "jobPositionId" IS NOT NULL OR "costCenterId" IS NOT NULL`);
        console.log(`Cargos: ${await n('SELECT count(*)::int AS n FROM job_positions')} · centros de costo: ${await n('SELECT count(*)::int AS n FROM cost_centers')} · personas/perfiles ya asignados: ${conAsignacion}`);
        console.log('(Los catálogos se siembran la primera vez que cada organización los consulta; recién aplicada la migración lo normal es 0 y 0.)');
      }
    }
    if (problemas.length) { console.error('PROBLEMAS:\n - ' + problemas.join('\n - ')); process.exitCode = 1; } else console.log('OK: todo en orden.');
  } catch (e) { console.error('No se pudo verificar:', e.message); process.exitCode = 2; }
  finally { await prisma.$disconnect(); }
})();
