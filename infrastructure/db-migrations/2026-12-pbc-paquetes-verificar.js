#!/usr/bin/env node
/* eslint-disable */
'use strict';

/**
 * Verificación del SQL de paquetes e ítems del portal PBC (2026-12-pbc-paquetes.sql, fase F2). SOLO LEE: no escribe nada en la base.
 *
 *   node infrastructure/db-migrations/2026-12-pbc-paquetes-verificar.js antes   [--guardar=huellas-antes.json]
 *   node infrastructure/db-migrations/2026-12-pbc-paquetes-verificar.js despues [--comparar=huellas-antes.json]
 *
 * «antes»:   requisitos (tablas, tipos y roles que el SQL usa), si la migración ya está aplicada (entera o a medias), y las HUELLAS de lo
 *            que hay hoy: solicitudes, enlaces del portal (huella del conjunto de portalTokenHash), mensajes y archivos. Con --guardar
 *            escribe esas huellas (solo resúmenes md5 y conteos, ningún dato ni token) en un archivo local para compararlas después.
 * «despues»: estructura (tipos, columnas, CHECK, claves foráneas compuestas, índices), seguridad (RLS, ningún permiso para anon ni
 *            authenticated), relleno (0 paquetes de formato 0 sin ítem, 0 diferencias de estado, archivos con su ítem, ancla) y las mismas
 *            huellas; con --comparar las compara con las de «antes».
 *
 * Usa DATABASE_URL de la variable de entorno o, si no existe, de apps/api/.env. Imprime a qué base se conectó (servidor y nombre, nunca la
 * contraseña) y usa UNA sola conexión. Termina con código 0 si todo está en orden, 1 si hay algún problema y 2 si no pudo verificar.
 *
 * También es un módulo: 2026-12-pbc-paquetes-probar.js reutiliza estas mismas comprobaciones dentro de su transacción deshecha.
 */

const fs = require('fs');
const path = require('path');

// ── Lo que crea el SQL (debe coincidir con 2026-12-pbc-paquetes.sql) ─────────
const NEW_TABLES = ['pbc_templates', 'pbc_template_items', 'pbc_items', 'pbc_package_events'];
const NEW_TYPES = {
  PbcItemStatus: ['PENDING', 'SUBMITTED', 'ACCEPTED', 'REJECTED', 'OVERDUE', 'NOT_APPLICABLE'],
  PbcItemPriority: ['HIGH', 'MEDIUM', 'LOW'],
};
// [columna, udt_name, admite nulo, regex del valor por defecto (null = sin comprobar; '' = sin valor por defecto), largo máximo]
const COLUMNS = {
  pbc_requests: [
    ['formatVersion', 'int4', false, /^0$/],
    ['clientDoneAt', 'timestamp', true, ''],
    ['reminderAnchor', 'timestamp', true, ''],
    ['lastRejectNoticeAt', 'timestamp', true, ''],
    ['eventSeq', 'int4', false, /^0$/],
  ],
  pbc_files: [
    ['itemId', 'text', true, ''],
    ['round', 'int4', false, /^0$/],
  ],
  pbc_messages: [
    ['itemId', 'text', true, ''],
  ],
  pbc_templates: [
    ['id', 'text', false, ''], ['organizationId', 'text', false, ''], ['name', 'varchar', false, '', 150], ['description', 'text', true, ''],
    ['auditTypes', '_AuditType', false, /ARRAY\[\]/], ['subtypes', '_text', false, /ARRAY\[\]/], ['active', 'bool', false, /true/],
    ['createdById', 'text', false, ''], ['createdAt', 'timestamp', false, /CURRENT_TIMESTAMP/i], ['updatedAt', 'timestamp', false, /CURRENT_TIMESTAMP/i],
  ],
  pbc_template_items: [
    ['id', 'text', false, ''], ['templateId', 'text', false, ''], ['position', 'int4', false, /^0$/], ['code', 'varchar', true, '', 20],
    ['section', 'varchar', true, '', 120], ['title', 'varchar', false, '', 300], ['description', 'text', false, /''/],
    ['priority', 'PbcItemPriority', false, /MEDIUM/], ['dueOffsetDays', 'int4', true, ''],
    ['createdAt', 'timestamp', false, /CURRENT_TIMESTAMP/i], ['updatedAt', 'timestamp', false, /CURRENT_TIMESTAMP/i],
  ],
  pbc_items: [
    ['id', 'text', false, ''], ['packageId', 'text', false, ''], ['position', 'int4', false, /^0$/], ['code', 'varchar', true, '', 20],
    ['section', 'varchar', true, '', 120], ['title', 'varchar', false, '', 300], ['description', 'text', false, /''/],
    ['priority', 'PbcItemPriority', false, /MEDIUM/], ['dueDate', 'timestamp', false, ''], ['status', 'PbcItemStatus', false, /PENDING/],
    ['origin', 'varchar', false, /MANUAL/, 10], ['templateItemId', 'text', true, ''], ['submittedAt', 'timestamp', true, ''],
    ['submittedByEmail', 'text', true, ''], ['acceptedAt', 'timestamp', true, ''], ['reviewedAt', 'timestamp', true, ''],
    ['reviewedById', 'text', true, ''], ['rejectionReason', 'text', true, ''], ['rejectionCount', 'int4', false, /^0$/],
    ['notApplicableReason', 'text', true, ''], ['createdById', 'text', false, ''],
    ['createdAt', 'timestamp', false, /CURRENT_TIMESTAMP/i], ['updatedAt', 'timestamp', false, /CURRENT_TIMESTAMP/i],
  ],
  pbc_package_events: [
    ['id', 'text', false, ''], ['packageId', 'text', false, ''], ['seq', 'int4', false, ''], ['itemId', 'text', true, ''],
    ['type', 'varchar', false, '', 40], ['actorKind', 'varchar', false, '', 10], ['actorUserId', 'text', true, ''],
    ['actorEmail', 'text', true, ''], ['ip', 'text', true, ''], ['userAgent', 'text', true, ''], ['detail', 'jsonb', true, ''],
    ['at', 'timestamp', false, /CURRENT_TIMESTAMP/i],
  ],
};
const CHECKS = {
  pbc_templates: ['pbc_templates_name_nonblank'],
  pbc_template_items: ['pbc_template_items_title_nonblank', 'pbc_template_items_offset_range'],
  pbc_items: ['pbc_items_title_nonblank', 'pbc_items_origin_valid', 'pbc_items_rejection_count'],
  pbc_package_events: ['pbc_package_events_actor_valid', 'pbc_package_events_seq_positive'],
};
// confdeltype/confupdtype: c = CASCADE, n = SET NULL, a = NO ACTION
const FKS = [
  { name: 'pbc_templates_organizationId_fkey', table: 'pbc_templates', cols: 'organizationId', ref: 'organizations', refCols: 'id', del: 'c', upd: 'c', what: 'la plantilla cae con su organización' },
  { name: 'pbc_template_items_templateId_fkey', table: 'pbc_template_items', cols: 'templateId', ref: 'pbc_templates', refCols: 'id', del: 'c', upd: 'c', what: 'el ítem de plantilla cae con su plantilla' },
  { name: 'pbc_items_packageId_fkey', table: 'pbc_items', cols: 'packageId', ref: 'pbc_requests', refCols: 'id', del: 'c', upd: 'c', what: 'el ítem cae con su paquete' },
  { name: 'pbc_items_templateItemId_fkey', table: 'pbc_items', cols: 'templateItemId', ref: 'pbc_template_items', refCols: 'id', del: 'n', upd: 'c', what: 'borrar un ítem de plantilla deja el ítem del paquete sin procedencia, no lo borra' },
  { name: 'pbc_package_events_packageId_fkey', table: 'pbc_package_events', cols: 'packageId', ref: 'pbc_requests', refCols: 'id', del: 'c', upd: 'c', what: 'la bitácora cae con su paquete' },
  { name: 'pbc_package_events_itemId_fkey', table: 'pbc_package_events', cols: 'itemId', ref: 'pbc_items', refCols: 'id', del: 'n', upd: 'c', what: 'borrar un ítem deja el evento sin ítem, no lo borra' },
  { name: 'pbc_files_itemId_package_fkey', table: 'pbc_files', cols: 'itemId,requestId', ref: 'pbc_items', refCols: 'id,packageId', del: 'a', upd: 'a', match: 's', what: 'COMPUESTA: un archivo solo puede colgar de un ítem de SU paquete' },
  { name: 'pbc_messages_itemId_package_fkey', table: 'pbc_messages', cols: 'itemId,requestId', ref: 'pbc_items', refCols: 'id,packageId', del: 'a', upd: 'a', match: 's', what: 'COMPUESTA: un mensaje solo puede colgar de un ítem de SU paquete' },
];
// [nombre, tabla, único]
const INDEXES = [
  ['pbc_templates_organizationId_name_key', 'pbc_templates', true],
  ['pbc_templates_organizationId_idx', 'pbc_templates', false],
  ['pbc_template_items_templateId_position_idx', 'pbc_template_items', false],
  ['pbc_items_id_packageId_key', 'pbc_items', true],
  ['pbc_items_packageId_position_idx', 'pbc_items', false],
  ['pbc_items_status_dueDate_idx', 'pbc_items', false],
  ['pbc_items_templateItemId_idx', 'pbc_items', false],
  ['pbc_package_events_packageId_seq_key', 'pbc_package_events', true],
  ['pbc_package_events_itemId_idx', 'pbc_package_events', false],
  ['pbc_files_itemId_idx', 'pbc_files', false],
  ['pbc_messages_itemId_idx', 'pbc_messages', false],
];

// ── Utilidades ──────────────────────────────────────────────────────────────
function makeReporter() {
  let problems = 0;
  let warnings = 0;
  const r = {
    ok: (msg) => console.log(`  [OK]     ${msg}`),
    fail: (msg) => { problems++; console.log(`  [FALLA]  ${msg}`); },
    warn: (msg) => { warnings++; console.log(`  [AVISO]  ${msg}`); },
    info: (msg) => console.log(`           ${msg}`),
    title: (msg) => console.log(`\n${msg}`),
    check: (cond, good, bad) => (cond ? r.ok(good) : r.fail(bad)),
    problems: () => problems,
    warnings: () => warnings,
  };
  return r;
}

const n = (v) => Number(v);
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
const listLit = (arr) => arr.map(lit).join(',');

/** Filtro opcional para que la prueba deshecha excluya sus filas sintéticas de las huellas («datos reales intactos»). */
function notSynthetic(col, opts) {
  const p = opts && opts.excludePrefix;
  if (!p) return 'true';
  if (!/^[a-z_]+$/.test(p)) throw new Error('excludePrefix inválido');
  return `${col} NOT LIKE '${p}%'`;
}

async function tableExists(q, table) {
  return n((await q(`select count(*)::int c from information_schema.tables where table_schema='public' and table_name=${lit(table)}`))[0].c) === 1;
}
async function typeExists(q, name) {
  return n((await q(`select count(*)::int c from pg_type t join pg_namespace s on s.oid=t.typnamespace where s.nspname='public' and t.typname=${lit(name)}`))[0].c) === 1;
}
async function columnsOf(q, table) {
  const rows = await q(`select column_name::text as name, udt_name::text as udt, is_nullable::text as nullable, column_default::text as def,
                               character_maximum_length::int as maxlen, datetime_precision::int as prec
                        from information_schema.columns where table_schema='public' and table_name=${lit(table)}`);
  return Object.fromEntries(rows.map((c) => [c.name, c]));
}

/** Cuántos de los objetos de la migración existen ya (0 = no aplicada; total = aplicada entera). */
async function migrationState(q) {
  const parts = [];
  for (const t of NEW_TABLES) parts.push([`tabla ${t}`, await tableExists(q, t)]);
  for (const t of Object.keys(NEW_TYPES)) parts.push([`tipo ${t}`, await typeExists(q, t)]);
  for (const table of ['pbc_requests', 'pbc_files', 'pbc_messages']) {
    const cols = (await tableExists(q, table)) ? await columnsOf(q, table) : {};
    for (const [c] of COLUMNS[table]) parts.push([`${table}.${c}`, !!cols[c]]);
  }
  const present = parts.filter((p) => p[1]).map((p) => p[0]);
  const missing = parts.filter((p) => !p[1]).map((p) => p[0]);
  return { total: parts.length, present, missing };
}

/**
 * Huellas de lo que existía ANTES de F2 (solo columnas viejas: el SQL no debe cambiarlas). md5 sobre la concatenación ordenada por id.
 * Nunca devuelve datos ni tokens: solo conteos y resúmenes.
 */
async function snapshot(q, opts) {
  const s = {};
  const reqWhere = notSynthetic('id', opts);
  const one = async (sql) => (await q(sql))[0];
  s.solicitudes = await one(`select count(*)::int n, coalesce(md5(string_agg(concat_ws('|', id, "auditId", "organizationId", status::text, "dueDate"::text,
      coalesce("submittedAt"::text,'-'), coalesce("acceptedAt"::text,'-'), coalesce(md5("rejectionReason"),'-'), md5(title), md5(description),
      "requestedToEmail", coalesce("templateId",'-'), "createdById", "createdAt"::text), ',' order by id)), 'vacio') h
    from pbc_requests where ${reqWhere}`);
  // Huella del conjunto de enlaces del portal: si cambia entre «antes» y «despues», algún enlace entregado al auditado dejó de servir.
  s.enlaces = await one(`select count(*) filter (where "portalTokenHash" is not null)::int n,
      coalesce(md5(string_agg(concat_ws('|', id, coalesce("portalTokenHash",'-'), coalesce(md5("portalTokenEncrypted"),'-'), coalesce("portalTokenExpiresAt"::text,'-')), ',' order by id)), 'vacio') h
    from pbc_requests where ${reqWhere}`);
  s.mensajes = await one(`select count(*)::int n, coalesce(md5(string_agg(concat_ws('|', id, "requestId", "senderEmail", coalesce("senderName",'-'), "isAuditor"::text,
      md5(content), md5("attachmentUrls"::text), "createdAt"::text), ',' order by id)), 'vacio') h
    from pbc_messages where ${notSynthetic('"requestId"', opts)}`);
  if (await tableExists(q, 'pbc_files')) {
    s.archivos = await one(`select count(*)::int n, coalesce(md5(string_agg(concat_ws('|', id, "requestId", coalesce("messageId",'-'), md5("originalName"), "detectedType",
        "sizeBytes"::text, "originalSha256", "safeSha256", "quarantinePath", "safePath", "scanStatus"::text, submitted::text, "createdAt"::text), ',' order by id)), 'vacio') h
      from pbc_files where ${notSynthetic('"requestId"', opts)}`);
  } else {
    s.archivos = { n: 0, h: 'sin-tabla' };
  }
  s.sesiones = await one(`select count(*)::int n, coalesce(md5(string_agg(concat_ws('|', id, "requestId", "tokenHash", "expiresAt"::text, coalesce("revokedAt"::text,'-')), ',' order by id)), 'vacio') h
    from pbc_portal_sessions where ${notSynthetic('"requestId"', opts)}`);
  s.porEstado = Object.fromEntries((await q(`select status::text s, count(*)::int c from pbc_requests where ${reqWhere} group by 1 order by 1`)).map((r) => [r.s, n(r.c)]));
  for (const k of ['solicitudes', 'enlaces', 'mensajes', 'archivos', 'sesiones']) s[k] = { n: n(s[k].n), h: String(s[k].h) };
  return s;
}

function printSnapshot(rep, s) {
  rep.info(`Solicitudes (paquetes): ${s.solicitudes.n}  por estado: ${JSON.stringify(s.porEstado)}`);
  rep.info(`  huella de solicitudes (columnas de antes de F2): ${s.solicitudes.h}`);
  rep.info(`Enlaces del portal: ${s.enlaces.n}  huella de tokens: ${s.enlaces.h}`);
  rep.info(`Mensajes: ${s.mensajes.n}  huella: ${s.mensajes.h}`);
  rep.info(`Archivos: ${s.archivos.n}  huella (columnas de antes de F2): ${s.archivos.h}`);
  rep.info(`Sesiones del portal: ${s.sesiones.n}  huella: ${s.sesiones.h}`);
}

/** Compara dos huellas. Diferencias = FALLA (el SQL no debe tocar nada de eso), salvo las sesiones (el auditado puede entrar mientras tanto). */
function compareSnapshots(rep, before, after, label) {
  const items = [
    ['solicitudes', 'Las solicitudes (sus columnas de antes de F2) son las mismas'],
    ['enlaces', 'Los enlaces del portal son los mismos (huella de tokens idéntica): ningún enlace entregado cambió'],
    ['mensajes', 'Los mensajes son los mismos'],
    ['archivos', 'Los archivos son los mismos (sus columnas de antes de F2)'],
  ];
  for (const [k, msg] of items) {
    const same = before[k] && after[k] && before[k].n === after[k].n && before[k].h === after[k].h;
    rep.check(same, `${msg} ${label}.`, `${k}: ${before[k] ? before[k].n : '?'} → ${after[k] ? after[k].n : '?'} filas, huella distinta ${label}. Si el código viejo trabajó en la ventana puede ser legítimo: revísalo antes de seguir.`);
  }
  const sameSessions = before.sesiones && after.sesiones && before.sesiones.h === after.sesiones.h;
  if (sameSessions) rep.ok(`Las sesiones del portal son las mismas ${label}.`);
  else rep.warn(`Las sesiones del portal cambiaron ${label} (puede ser un auditado entrando; el SQL no las toca).`);
}

/** Estado del paquete a partir de sus ítems: copia exacta de derivePackageStatus (docs/requerimientos-f2-diseno.md §4.3). */
function derivePackageStatus(statuses, clientDoneAt) {
  const FINAL = ['ACCEPTED', 'NOT_APPLICABLE'];
  if (statuses.length === 0) return 'PENDING';
  if (statuses.every((s) => FINAL.includes(s))) return 'ACCEPTED';
  if (clientDoneAt) return 'SUBMITTED';
  if (statuses.some((s) => s === 'REJECTED')) return 'REJECTED';
  if (!statuses.some((s) => s === 'PENDING' || s === 'OVERDUE')) return 'SUBMITTED';
  if (statuses.some((s) => s === 'OVERDUE')) return 'OVERDUE';
  return 'PENDING';
}

// ── «antes» ─────────────────────────────────────────────────────────────────
async function checkAntes(q, rep) {
  rep.title('1) Requisitos que el SQL usa');
  for (const t of ['pbc_requests', 'pbc_messages', 'pbc_files', 'pbc_portal_sessions', 'organizations']) {
    rep.check(await tableExists(q, t), `Existe la tabla ${t}.`, `Falta la tabla ${t}: el SQL fallaría${t === 'pbc_files' ? ' (aplica antes 2026-11-pbc-archivos.sql)' : ''}.`);
  }
  rep.check(await typeExists(q, 'AuditType'), 'Existe el tipo AuditType (lo usan las plantillas).', 'Falta el tipo AuditType: el SQL fallaría.');
  rep.check(await typeExists(q, 'PbcRequestStatus'), 'Existe el tipo PbcRequestStatus (el relleno lo convierte al del ítem).', 'Falta el tipo PbcRequestStatus.');
  const roles = (await q(`select rolname::text r from pg_roles where rolname in ('anon','authenticated')`)).map((r) => r.r);
  rep.check(roles.length === 2, 'Existen los roles anon y authenticated (el REVOKE los nombra).', `Faltan roles (${['anon', 'authenticated'].filter((x) => !roles.includes(x)).join(', ')}): el REVOKE fallaría.`);
  if (await tableExists(q, 'pbc_requests')) {
    const reqCols = await columnsOf(q, 'pbc_requests');
    const f1 = ['clientNoticesEnabled', 'reminderStage', 'lastReminderAt', 'reminderFailures', 'lastClientNoticeAt', 'inviteSentAt'];
    const missingF1 = f1.filter((c) => !reqCols[c]);
    if (missingF1.length === 0) rep.ok('Las columnas de F1 (2026-12-pbc-avisos.sql) ya están: el código de F2 las necesita.');
    else rep.warn(`Faltan columnas de F1 (${missingF1.join(', ')}): este SQL no las necesita, pero el código de F2 sí. Aplica antes 2026-12-pbc-avisos.sql.`);
  }

  rep.title('2) ¿La migración ya está aplicada?');
  const st = await migrationState(q);
  if (st.present.length === 0) rep.ok(`No existe ninguno de los ${st.total} objetos nuevos: es la primera aplicación.`);
  else if (st.missing.length === 0) rep.warn(`Ya existen los ${st.total} objetos nuevos: el SQL ya se aplicó (esta sería la segunda corrida, la de después del despliegue).`);
  else rep.fail(`Migración A MEDIAS: existen ${st.present.join(', ')}; faltan ${st.missing.join(', ')}. Revisa a mano antes de aplicar.`);

  rep.title('3) Lo que hay hoy y que NO debe cambiar');
  const s = await snapshot(q);
  printSnapshot(rep, s);
  const tid = n((await q(`select count(*)::int c from pbc_requests where "templateId" is not null`))[0].c);
  if (tid === 0) rep.ok('pbc_requests.templateId está en null en todas las filas (F2 no la usa).');
  else rep.warn(`${tid} solicitud(es) con templateId no nulo: F2 no usa esa columna; confirmar de dónde salió antes de seguir.`);
  const blank = n((await q(`select count(*)::int c from pbc_requests where btrim(title) = ''`))[0].c);
  const long = n((await q(`select count(*)::int c from pbc_requests where char_length(btrim(title)) > 300`))[0].c);
  if (blank) rep.info(`${blank} solicitud(es) con título vacío: su ítem se llamará «(sin título)».`);
  if (long) rep.info(`${long} solicitud(es) con título de más de 300 caracteres: el ítem lo recorta (el paquete conserva el completo).`);
  return s;
}

// ── «despues» ───────────────────────────────────────────────────────────────
async function checkDespues(q, rep, opts) {
  rep.title('1) Tipos');
  for (const [t, labels] of Object.entries(NEW_TYPES)) {
    const got = (await q(`select e.enumlabel::text l from pg_enum e join pg_type t on t.oid=e.enumtypid join pg_namespace s on s.oid=t.typnamespace
                          where s.nspname='public' and t.typname=${lit(t)} order by e.enumsortorder`)).map((r) => r.l);
    rep.check(JSON.stringify(got) === JSON.stringify(labels), `${t} = ${labels.join(', ')}.`, `${t}: se esperaba [${labels.join(', ')}] y hay [${got.join(', ')}].`);
  }

  rep.title('2) Tablas y columnas');
  const tablesOk = {};
  for (const t of [...NEW_TABLES, 'pbc_requests', 'pbc_files', 'pbc_messages']) {
    tablesOk[t] = await tableExists(q, t);
    if (!tablesOk[t]) { rep.fail(`Falta la tabla ${t}: el SQL no se aplicó.`); continue; }
    const cols = await columnsOf(q, t);
    const bad = [];
    for (const [name, udt, nullable, def, maxlen] of COLUMNS[t]) {
      const c = cols[name];
      if (!c) { bad.push(`${name} no existe`); continue; }
      if (c.udt !== udt) bad.push(`${name} es ${c.udt}, no ${udt}`);
      if ((c.nullable === 'YES') !== nullable) bad.push(`${name} ${nullable ? 'debería' : 'no debería'} admitir nulo`);
      if (def === '' && c.def != null) bad.push(`${name} tiene valor por defecto inesperado (${c.def})`);
      if (def instanceof RegExp && !(c.def != null && def.test(c.def))) bad.push(`${name}: valor por defecto ${c.def} no es el esperado`);
      if (maxlen != null && n(c.maxlen) !== maxlen) bad.push(`${name}: largo ${c.maxlen}, se esperaba ${maxlen}`);
      if (udt === 'timestamp' && n(c.prec) !== 3) bad.push(`${name}: precisión ${c.prec}, se esperaba TIMESTAMP(3)`);
    }
    if (NEW_TABLES.includes(t)) {
      const extra = Object.keys(cols).filter((c) => !COLUMNS[t].some(([name]) => name === c));
      if (extra.length) bad.push(`columnas no previstas: ${extra.join(', ')}`);
    }
    rep.check(bad.length === 0, `${t}: ${COLUMNS[t].length} columna(s) ${NEW_TABLES.includes(t) ? '' : 'nuevas '}con tipo, nulos y valor por defecto esperados.`, `${t}: ${bad.join('; ')}.`);
  }

  rep.title('3) Restricciones e índices');
  for (const [t, names] of Object.entries(CHECKS)) {
    if (!tablesOk[t]) continue;
    const got = (await q(`select conname::text c from pg_constraint where contype='c' and conrelid=${lit('"' + t + '"')}::regclass`)).map((r) => r.c);
    const missing = names.filter((x) => !got.includes(x));
    rep.check(missing.length === 0, `${t}: CHECK ${names.join(', ')}.`, `${t}: faltan los CHECK ${missing.join(', ')}.`);
    const pk = n((await q(`select count(*)::int c from pg_constraint where contype='p' and conname=${lit(t + '_pkey')} and conrelid=${lit('"' + t + '"')}::regclass`))[0].c);
    rep.check(pk === 1, `${t}: clave primaria ${t}_pkey.`, `${t}: falta la clave primaria ${t}_pkey.`);
  }
  const fkRows = await q(`
    select c.conname::text as name, cl.relname::text as tbl, rf.relname::text as ref, c.confdeltype::text as del, c.confupdtype::text as upd,
           c.confmatchtype::text as match, c.convalidated as valid,
           (select string_agg(a.attname::text, ',' order by k.ord) from unnest(c.conkey) with ordinality k(attnum, ord)
              join pg_attribute a on a.attrelid=c.conrelid and a.attnum=k.attnum) as cols,
           (select string_agg(a.attname::text, ',' order by k.ord) from unnest(c.confkey) with ordinality k(attnum, ord)
              join pg_attribute a on a.attrelid=c.confrelid and a.attnum=k.attnum) as refcols
    from pg_constraint c join pg_class cl on cl.oid=c.conrelid join pg_class rf on rf.oid=c.confrelid
    join pg_namespace s on s.oid=cl.relnamespace
    where c.contype='f' and s.nspname='public' and c.conname in (${listLit(FKS.map((f) => f.name))})`);
  const fkBy = Object.fromEntries(fkRows.map((r) => [r.name, r]));
  for (const f of FKS) {
    const r = fkBy[f.name];
    const good = r && r.tbl === f.table && r.cols === f.cols && r.ref === f.ref && r.refcols === f.refCols && r.del === f.del && r.upd === f.upd
      && (!f.match || r.match === f.match) && r.valid === true;
    rep.check(good, `${f.name}: ${f.what}.`, r ? `${f.name} no es como se espera (${r.tbl}(${r.cols}) → ${r.ref}(${r.refcols}), del=${r.del}, upd=${r.upd}, match=${r.match}, validada=${r.valid}).` : `Falta la clave foránea ${f.name}.`);
  }
  const prismaFks = (await q(`select conname::text c from pg_constraint where contype='f' and conname in ('pbc_files_itemId_fkey','pbc_messages_itemId_fkey')`)).map((r) => r.c);
  if (prismaFks.length) rep.warn(`Existen claves simples ${prismaFks.join(', ')} que no crea este SQL: ¿alguien corrió prisma db push? Revísalo.`);
  const idx = await q(`select indexname::text as name, tablename::text as tbl, indexdef::text as def from pg_indexes where schemaname='public' and indexname in (${listLit(INDEXES.map((i) => i[0]))})`);
  const idxBy = Object.fromEntries(idx.map((r) => [r.name, r]));
  const badIdx = INDEXES.filter(([name, tbl, unique]) => !idxBy[name] || idxBy[name].tbl !== tbl || /UNIQUE/i.test(idxBy[name].def) !== unique).map((i) => i[0]);
  rep.check(badIdx.length === 0, `Los ${INDEXES.length} índices esperados (3 únicos) existen en su tabla.`, `Índices que faltan o no son como se espera: ${badIdx.join(', ')}.`);

  rep.title('4) Seguridad');
  for (const t of NEW_TABLES) {
    if (!tablesOk[t]) continue;
    const rls = (await q(`select relrowsecurity r from pg_class where oid=${lit('"' + t + '"')}::regclass`))[0].r;
    rep.check(rls === true, `RLS activo en ${t}.`, `RLS NO está activo en ${t}.`);
  }
  const existing = NEW_TABLES.filter((t) => tablesOk[t]);
  if (existing.length) {
    const grants = n((await q(`select count(*)::int c from information_schema.role_table_grants where table_schema='public' and table_name in (${listLit(existing)}) and grantee in ('anon','authenticated')`))[0].c);
    rep.check(grants === 0, 'anon y authenticated no tienen ningún permiso sobre las 4 tablas nuevas.', `anon/authenticated tienen ${grants} permiso(s) sobre las tablas nuevas.`);
    const colGrants = n((await q(`select count(*)::int c from information_schema.column_privileges where table_schema='public' and grantee in ('anon','authenticated')
        and (table_name in (${listLit(existing)}) or (table_name='pbc_requests' and column_name in (${listLit(COLUMNS.pbc_requests.map((c) => c[0]))}))
             or (table_name in ('pbc_files','pbc_messages') and column_name in ('itemId','round')))`))[0].c);
    rep.check(colGrants === 0, 'Tampoco tienen permisos por columna sobre lo nuevo.', `anon/authenticated tienen ${colGrants} permiso(s) por columna sobre lo nuevo.`);
  }
  for (const t of ['pbc_requests', 'pbc_files', 'pbc_messages']) {
    const rls = (await q(`select relrowsecurity r from pg_class where oid=${lit('"' + t + '"')}::regclass`))[0].r;
    if (rls !== true) rep.warn(`RLS no está activo en ${t} (tabla anterior; este SQL no la cambia, pero la regla de seguridad lo exige).`);
    const g = n((await q(`select count(*)::int c from information_schema.role_table_grants where table_schema='public' and table_name=${lit(t)} and grantee in ('anon','authenticated')`))[0].c);
    rep.check(g === 0, `anon/authenticated sin permisos sobre ${t}.`, `anon/authenticated tienen ${g} permiso(s) sobre ${t}.`);
  }

  if (!tablesOk.pbc_items) return null;

  rep.title('5) Relleno de los paquetes de formato 0');
  const one = async (sql) => n((await q(sql))[0].c);
  const fmt = Object.fromEntries((await q(`select "formatVersion"::int f, count(*)::int c from pbc_requests group by 1 order by 1`)).map((r) => [n(r.f), n(r.c)]));
  rep.info(`Paquetes por formato: ${JSON.stringify(fmt)} (0 = anteriores a F2, 1 = creados por F2)`);
  const badFmt = Object.keys(fmt).filter((f) => f !== '0' && f !== '1');
  rep.check(badFmt.length === 0, 'Solo hay formatos 0 y 1.', `Hay paquetes con formato desconocido: ${badFmt.join(', ')}.`);
  rep.check(await one(`select count(*)::int c from pbc_requests r where r."formatVersion"=0 and not exists (select 1 from pbc_items i where i."packageId"=r.id)`) === 0,
    '0 paquetes de formato 0 sin ítem.', 'Hay paquetes de formato 0 SIN ítem: vuelve a correr el SQL (el relleno es idempotente).');
  rep.check(await one(`select count(*)::int c from pbc_items where origin='LEGACY' and id <> 'pbci_' || "packageId"`) === 0,
    'Todo ítem LEGACY tiene el id determinista pbci_<paquete>.', 'Hay ítems LEGACY con un id que no es pbci_<paquete>.');
  rep.check(await one(`select count(*)::int c from pbc_items i join pbc_requests r on r.id=i."packageId" where i.origin='LEGACY' and r."formatVersion"<>0`) === 0,
    'Ningún paquete de formato 1 tiene ítems LEGACY.', 'Hay ítems LEGACY en paquetes de formato 1.');
  rep.check(await one(`select count(*)::int c from pbc_items where origin='LEGACY' and status='REJECTED' and "rejectionCount" < 1`) === 0,
    'Los ítems LEGACY rechazados tienen rejectionCount ≥ 1 (la corrección es la ronda siguiente).', 'Hay ítems LEGACY rechazados con rejectionCount 0.');
  rep.check(await one(`select count(*)::int c from pbc_files f join pbc_requests r on r.id=f."requestId" where r."formatVersion"=0 and f."itemId" is null`) === 0,
    '0 archivos de paquetes de formato 0 sin ítem.', 'Hay archivos de paquetes de formato 0 sin ítem: vuelve a correr el SQL.');
  rep.check(await one(`select count(*)::int c from pbc_files f join pbc_items i on i.id=f."itemId" where i."packageId" <> f."requestId"`) === 0,
    'Ningún archivo cuelga de un ítem de otro paquete.', 'Hay archivos colgando de un ítem de OTRO paquete.');
  rep.check(await one(`select count(*)::int c from pbc_messages m join pbc_items i on i.id=m."itemId" where i."packageId" <> m."requestId"`) === 0,
    'Ningún mensaje cuelga de un ítem de otro paquete.', 'Hay mensajes colgando de un ítem de OTRO paquete.');
  rep.check(await one(`select count(*)::int c from pbc_requests r where r."formatVersion"=0 and r."reminderAnchor" is null
      and exists (select 1 from pbc_items i where i."packageId"=r.id and i.status in ('PENDING','OVERDUE','REJECTED'))`) === 0,
    'Los paquetes de formato 0 que esperan al auditado tienen su ancla de recordatorios.', 'Hay paquetes de formato 0 esperando al auditado sin reminderAnchor.');

  // Estado guardado = estado derivado de los ítems, para TODOS los paquetes (los de formato 0 los dejó así el relleno; los de formato 1, recomputePackage).
  const pk = await q(`select id, status::text s, "formatVersion"::int f, "clientDoneAt" d from pbc_requests where ${notSynthetic('id', null)}`);
  const its = await q(`select "packageId" p, status::text s from pbc_items`);
  const byPkg = {};
  for (const r of its) (byPkg[r.p] = byPkg[r.p] || []).push(r.s);
  const diffs = pk.filter((r) => derivePackageStatus(byPkg[r.id] || [], r.d) !== r.s);
  const diff0 = diffs.filter((r) => n(r.f) === 0);
  const diff1 = diffs.filter((r) => n(r.f) !== 0);
  const show = (arr) => arr.slice(0, 5).map((r) => `${r.id} (${r.s} ≠ ${derivePackageStatus(byPkg[r.id] || [], r.d)})`).join(', ');
  rep.check(diff0.length === 0, '0 diferencias de estado en los paquetes de formato 0 (estado del paquete = derivado de su ítem).', `${diff0.length} paquete(s) de formato 0 con estado distinto al derivado: ${show(diff0)}. Vuelve a correr el SQL; si persiste, revisa a mano.`);
  rep.check(diff1.length === 0, '0 diferencias de estado en los paquetes de formato 1.', `${diff1.length} paquete(s) de formato 1 con estado distinto al derivado (recomputePackage no se llamó): ${show(diff1)}.`);

  const tid = await one(`select count(*)::int c from pbc_requests where "templateId" is not null`);
  if (tid === 0) rep.ok('pbc_requests.templateId sigue en null en todas las filas (F2 no la usa).');
  else rep.warn(`${tid} paquete(s) con templateId no nulo: F2 no usa esa columna.`);

  const byStatus = (await q(`select status::text s, origin o, count(*)::int c from pbc_items group by 1,2 order by 2,1`)).map((r) => `${r.o}/${r.s}: ${n(r.c)}`);
  rep.info(`Ítems: ${byStatus.join('; ') || 'ninguno'}`);
  rep.info(`Plantillas: ${await one(`select count(*)::int c from pbc_templates`)}; ítems de plantilla: ${await one(`select count(*)::int c from pbc_template_items`)}; eventos: ${await one(`select count(*)::int c from pbc_package_events`)}`);
  rep.info(`Archivos con ítem: ${await one(`select count(*)::int c from pbc_files where "itemId" is not null`)}; mensajes con ítem: ${await one(`select count(*)::int c from pbc_messages where "itemId" is not null`)}`);

  rep.title('6) Datos de hoy intactos');
  const s = await snapshot(q, opts);
  printSnapshot(rep, s);
  return s;
}

// ── Línea de comandos ───────────────────────────────────────────────────────
function withOneConnection(url) {
  if (/[?&]connection_limit=/.test(url)) return url;
  return url + (url.includes('?') ? '&' : '?') + 'connection_limit=1';
}
function target(url) {
  try { const u = new URL(url); return `${u.hostname}:${u.port || '5432'}${u.pathname}`; } catch (e) { return '(dirección ilegible)'; }
}
function loadDatabaseUrl() {
  if (!process.env.DATABASE_URL) {
    try { require('dotenv').config({ path: path.join(__dirname, '..', '..', 'apps', 'api', '.env') }); } catch (e) { /* sin dotenv */ }
  }
  return process.env.DATABASE_URL || null;
}

module.exports = {
  NEW_TABLES, NEW_TYPES, COLUMNS, FKS, INDEXES,
  makeReporter, snapshot, printSnapshot, compareSnapshots, migrationState, checkAntes, checkDespues, derivePackageStatus,
  tableExists, typeExists, columnsOf, withOneConnection, target, loadDatabaseUrl,
};

if (require.main === module) {
  const MODE = (process.argv[2] || '').toLowerCase();
  const arg = (name) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
  if (MODE !== 'antes' && MODE !== 'despues') {
    console.error('Uso: node 2026-12-pbc-paquetes-verificar.js antes [--guardar=archivo.json] | despues [--comparar=archivo.json]');
    process.exit(2);
  }
  const url = loadDatabaseUrl();
  if (!url) { console.error('No hay DATABASE_URL (ni en el entorno ni en apps/api/.env).'); process.exit(2); }

  const { PrismaClient } = require('@prisma/client');
  (async () => {
    const prisma = new PrismaClient({ datasourceUrl: withOneConnection(url) });
    const q = (sql, ...params) => prisma.$queryRawUnsafe(sql, ...params);
    const rep = makeReporter();
    try {
      console.log(`\nVerificación «${MODE}» de paquetes e ítems del portal PBC (F2)`);
      console.log(`Base: ${target(url)}`);
      if (MODE === 'antes') {
        const s = await checkAntes(q, rep);
        const out = arg('guardar');
        if (out) {
          fs.writeFileSync(out, JSON.stringify({ base: target(url), at: new Date().toISOString(), huellas: s }, null, 2));
          rep.info(`Huellas guardadas en ${out} (solo conteos y md5; ningún dato ni token).`);
        }
      } else {
        const s = await checkDespues(q, rep, null);
        const cmp = arg('comparar');
        if (cmp && s) {
          rep.title('7) Comparación con «antes»');
          const saved = JSON.parse(fs.readFileSync(cmp, 'utf8'));
          if (saved.base !== target(url)) rep.fail(`El archivo ${cmp} es de otra base (${saved.base}).`);
          else compareSnapshots(rep, saved.huellas, s, `que antes (${saved.at})`);
        } else if (s) {
          rep.info('Compara a mano estas huellas con las de «antes» (o usa --comparar=archivo.json).');
        }
      }
      const w = rep.warnings() ? ` (${rep.warnings()} aviso(s): léelos)` : '';
      console.log(rep.problems() === 0 ? `\nTODO EN ORDEN${w}\n` : `\n${rep.problems()} PROBLEMA(S): revisa las líneas [FALLA]${w}\n`);
      process.exitCode = rep.problems() === 0 ? 0 : 1;
    } catch (e) {
      console.error('Error al verificar:', e && e.message ? e.message.split('\n').slice(-1)[0] : e);
      process.exitCode = 2;
    } finally {
      await prisma.$disconnect();
    }
  })();
}
