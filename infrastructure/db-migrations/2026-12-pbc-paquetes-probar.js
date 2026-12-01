#!/usr/bin/env node
/* eslint-disable */
'use strict';

/**
 * Prueba del SQL 2026-12-pbc-paquetes.sql (fase F2) y de su reversa dentro de UNA transacción que SIEMPRE se deshace: nada queda en la base.
 *
 *   node infrastructure/db-migrations/2026-12-pbc-paquetes-probar.js
 *
 * Qué hace, todo dentro de la misma transacción (BEGIN … ROLLBACK):
 *   1. crea filas SINTÉTICAS (prefijo «zzprobar_») sobre un encargo existente: un paquete RECHAZADO con 3 mensajes y 2 archivos (uno
 *      entregado, uno pendiente) como la fila real, y uno PENDIENTE;
 *   2. aplica el SQL (1.ª corrida) y corre las comprobaciones de «despues» del verificador + las propias de las filas sintéticas;
 *   3. simula la VENTANA entre el SQL y el despliegue: el código viejo crea un paquete con un archivo, entrega el rechazado con un archivo
 *      nuevo; además un paquete de formato 1 vacío y un ítem «no aplica» como los dejaría el código nuevo;
 *   4. aplica el SQL otra vez (2.ª), el código viejo vuelve a rechazar, 3.ª corrida, y una 4.ª sin cambios que no debe tocar nada;
 *   5. prueba las claves compuestas y un CHECK (deben fallar, dentro de un SAVEPOINT);
 *   6. comprueba que el cliente de Prisma ACTUAL (sea el de hoy o el de F2) sigue leyendo y creando con el esquema nuevo;
 *   7. prueba la reversa: primero sin permiso (debe negarse porque hay un paquete de formato 1), después con permiso;
 *   8. lanza un error centinela para forzar el ROLLBACK y, ya fuera de la transacción, confirma que no quedó nada.
 *
 * OJO, base compartida con producción (lección #39): los ALTER TABLE toman un candado exclusivo de pbc_requests, pbc_files y pbc_messages
 * mientras dura la transacción (unos segundos): durante ese rato el portal y las pantallas PBC esperan. Correrlo en un momento tranquilo y
 * solo con la aprobación del usuario. Espera máxima por candados: 5 s (si no los consigue, falla y no toca nada).
 *
 * Usa DATABASE_URL de la variable de entorno o, si no existe, de apps/api/.env; imprime servidor y base (nunca la contraseña) y usa UNA
 * sola conexión (connection_limit=1). Código de salida: 0 todo en orden, 1 algún problema, 2 no se pudo probar.
 */

const fs = require('fs');
const path = require('path');
const V = require('./2026-12-pbc-paquetes-verificar.js');

const SQL_FILE = path.join(__dirname, '2026-12-pbc-paquetes.sql');
const REV_FILE = path.join(__dirname, '2026-12-pbc-paquetes.REVERSA.sql');
const PREFIX = 'zzprobar_';
const ROLLBACK = new Error('ROLLBACK_INTENCIONAL');

/**
 * Parte un archivo SQL en sentencias (Prisma no admite varias en una consulta). Respeta comillas simples, identificadores entre comillas
 * dobles, bloques $$ … $$ (con o sin etiqueta) y comentarios; quita los comentarios que quedan fuera de los bloques.
 */
function splitSql(text) {
  const out = [];
  let cur = '';
  let i = 0;
  const len = text.length;
  const closeAt = (needle, from, what) => {
    const j = text.indexOf(needle, from);
    if (j === -1) throw new Error(`SQL mal formado: falta cerrar ${what}`);
    return j;
  };
  while (i < len) {
    const c = text[i];
    const two = text.slice(i, i + 2);
    if (two === '--') { const j = text.indexOf('\n', i); i = j === -1 ? len : j; continue; }
    if (two === '/*') { i = closeAt('*/', i + 2, 'un comentario /* */') + 2; cur += ' '; continue; }
    if (c === "'") {
      let j = i + 1;
      for (;;) { j = closeAt("'", j, 'una cadena'); if (text[j + 1] === "'") { j += 2; continue; } break; }
      cur += text.slice(i, j + 1); i = j + 1; continue;
    }
    if (c === '"') { const j = closeAt('"', i + 1, 'un identificador'); cur += text.slice(i, j + 1); i = j + 1; continue; }
    if (c === '$') {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(text.slice(i, i + 64));
      if (m) { const j = closeAt(m[0], i + m[0].length, `un bloque ${m[0]}`); cur += text.slice(i, j + m[0].length); i = j + m[0].length; continue; }
    }
    if (c === ';') { if (cur.trim()) out.push(cur.trim()); cur = ''; i++; continue; }
    cur += c; i++;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Sentencias del archivo sin el BEGIN/COMMIT exterior (la transacción la pone este script). Exige que el archivo SÍ los tenga. */
function statementsOf(file) {
  const all = splitSql(fs.readFileSync(file, 'utf8'));
  if (!/^BEGIN$/i.test(all[0] || '') || !/^COMMIT$/i.test(all[all.length - 1] || '')) {
    throw new Error(`${path.basename(file)} debe empezar con BEGIN y terminar con COMMIT (se aplica en producción como una sola transacción).`);
  }
  const inner = all.slice(1, -1);
  if (inner.some((s) => /^(BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION)\b/i.test(s))) throw new Error(`${path.basename(file)} tiene un BEGIN/COMMIT intermedio.`);
  return inner;
}

async function main() {
  const url = V.loadDatabaseUrl();
  if (!url) { console.error('No hay DATABASE_URL (ni en el entorno ni en apps/api/.env).'); process.exit(2); }
  let stmts;
  let revStmts;
  try {
    stmts = statementsOf(SQL_FILE);
    revStmts = statementsOf(REV_FILE);
  } catch (e) { console.error(e.message); process.exit(2); }

  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient({ datasourceUrl: V.withOneConnection(url) });
  const rep = V.makeReporter();
  const q0 = (sql) => prisma.$queryRawUnsafe(sql);

  console.log('\nPrueba del SQL de paquetes e ítems (F2) en una transacción que se DESHACE');
  console.log(`Base: ${V.target(url)}`);
  console.log(`Sentencias: ${stmts.length} del SQL, ${revStmts.length} de la reversa.`);

  let pre;
  try {
    rep.title('0) Antes (fuera de la transacción)');
    const st = await V.migrationState(q0);
    if (st.present.length > 0) {
      rep.fail(`La migración ya está aplicada (entera o en parte: ${st.present.slice(0, 4).join(', ')}…). Esta prueba es para ANTES de aplicarla: no se hace nada.`);
      await prisma.$disconnect();
      process.exit(1);
    }
    rep.ok('La migración no está aplicada.');
    pre = await V.snapshot(q0);
    V.printSnapshot(rep, pre);
  } catch (e) {
    console.error('No se pudo leer el estado inicial:', e && e.message ? e.message.split('\n').slice(-1)[0] : e);
    await prisma.$disconnect();
    process.exit(2);
  }

  try {
    await prisma.$transaction(async (tx) => {
      const q = (sql) => tx.$queryRawUnsafe(sql);
      const x = (sql) => tx.$executeRawUnsafe(sql);
      const one = async (sql) => (await q(sql))[0];
      const applySql = async (label) => {
        for (const s of stmts) await x(s);
        rep.ok(`${label}: el SQL corrió completo sin errores.`);
      };
      /**
       * Ejecuta una sentencia aislada en un SAVEPOINT y SIEMPRE la deshace (falle o no), para que ni un error aborte la transacción ni un
       * éxito cambie los datos de los pasos siguientes. Devuelve el mensaje de error completo (en una línea) o null si no falló.
       */
      const mustFail = async (sql) => {
        await x('SAVEPOINT probar_falla');
        let err = null;
        try { await x(sql); } catch (e) { err = (e && e.message ? e.message : String(e)).replace(/\s+/g, ' ').trim(); }
        await x('ROLLBACK TO SAVEPOINT probar_falla');
        await x('RELEASE SAVEPOINT probar_falla');
        return err;
      };

      await x(`SET LOCAL lock_timeout = '5s'`);
      await x(`SET LOCAL statement_timeout = '30s'`);

      // ── 1. Filas sintéticas como la real (todavía sin las columnas de F2) ──
      rep.title('1) Filas sintéticas (solo existen dentro de esta transacción)');
      const audit = await one(`select id, "organizationId" from audits order by id limit 1`);
      if (!audit) { rep.warn('No hay ningún encargo en la base: no se pueden crear filas sintéticas; solo se prueba la estructura.'); }
      const user = audit ? await one(`select id from users where "organizationId" = '${audit.organizationId.replace(/'/g, "''")}' order by id limit 1`) : null;
      const creator = user ? user.id : 'zzprobar_usuario';
      const ids = { A: `${PREFIX}pkg_a`, B: `${PREFIX}pkg_b`, C: `${PREFIX}pkg_c`, D: `${PREFIX}pkg_d` };
      const DUE_A = '2026-11-20 00:00:00';
      const DUE_D = '2027-01-15 00:00:00';
      const insertReq = (id, status, extra) => x(`insert into pbc_requests (id, "auditId", "organizationId", title, description, "requestedToEmail", "dueDate", status,
          "rejectionReason", "submittedAt", "acceptedAt", "createdById", "createdAt", "updatedAt")
        values ('${id}', '${audit.id}', '${audit.organizationId}', ${extra.title || "'Prueba sintética'"}, 'descripcion', 'auditado@prueba.invalid', '${extra.due}', '${status}',
          ${extra.reason ? `'${extra.reason}'` : 'null'}, ${extra.submittedAt ? `'${extra.submittedAt}'` : 'null'}, ${extra.acceptedAt ? `'${extra.acceptedAt}'` : 'null'},
          '${creator}', now(), now())`);
      const insertFile = (id, reqId, messageId, submitted) => x(`insert into pbc_files (id, "requestId", "messageId", "originalName", "detectedType", "sizeBytes",
          "originalSha256", "quarantinePath", "safePath", "safeSha256", submitted)
        values ('${id}', '${reqId}', ${messageId ? `'${messageId}'` : 'null'}, 'prueba.pdf', 'application/pdf', 1,
          '${'0'.repeat(64)}', 'pbc-requests/zz/q', 'pbc-requests/zz/s', '${'0'.repeat(64)}', ${submitted})`);
      if (audit) {
        // A: como la fila real (REJECTED, con motivo, entregada antes y aceptada en algún momento: acceptedAt NO debe pasar al ítem rechazado).
        await insertReq(ids.A, 'REJECTED', { due: DUE_A, reason: 'Falta la página 2', submittedAt: '2026-11-18 10:00:00', acceptedAt: '2026-11-19 09:00:00', title: "'   Estados de cuenta   '" });
        for (let k = 1; k <= 3; k++) {
          await x(`insert into pbc_messages (id, "requestId", "senderEmail", "isAuditor", content) values ('${PREFIX}msg_a${k}', '${ids.A}', 'x@prueba.invalid', ${k === 2}, 'mensaje ${k}')`);
        }
        await insertFile(`${PREFIX}file_a1`, ids.A, `${PREFIX}msg_a1`, true);   // entregado con el mensaje 1
        await insertFile(`${PREFIX}file_a2`, ids.A, null, false);              // pendiente (subido para corregir)
        // D: pendiente, sin archivos.
        await insertReq(ids.D, 'PENDING', { due: DUE_D, title: "''" });       // título vacío → «(sin título)»
        rep.ok('Paquete A (REJECTED, 3 mensajes, 1 archivo entregado y 1 pendiente) y paquete D (PENDING, título vacío).');
      }

      // ── 2. Primera corrida ──
      rep.title('2) Primera corrida del SQL');
      await applySql('1.ª corrida');
      await V.checkDespues(q, rep, { excludePrefix: 'zzprobar' });

      if (audit) {
        rep.title('2b) Filas sintéticas tras la 1.ª corrida');
        const ia = await one(`select id, status::text s, "rejectionCount" rc, "rejectionReason" rr, "acceptedAt" aa, "submittedAt" sa, "submittedByEmail" se, title, origin, position from pbc_items where "packageId"='${ids.A}'`);
        rep.check(ia && ia.id === `pbci_${ids.A}` && ia.s === 'REJECTED' && V2(ia.rc) === 1 && ia.rr === 'Falta la página 2' && ia.origin === 'LEGACY' && V2(ia.position) === 0,
          'A: ítem LEGACY pbci_<id>, REJECTED, rejectionCount 1, motivo copiado.', `A: el ítem no quedó como se espera: ${JSON.stringify(ia)}.`);
        rep.check(ia && ia.aa === null, 'A: el ítem rechazado NO hereda acceptedAt.', 'A: el ítem rechazado heredó acceptedAt.');
        rep.check(ia && ia.sa !== null && ia.se === 'auditado@prueba.invalid', 'A: submittedAt y submittedByEmail copiados de la entrega.', 'A: falta submittedAt o submittedByEmail.');
        rep.check(ia && ia.title === 'Estados de cuenta', 'A: título del ítem recortado de espacios.', `A: título inesperado «${ia && ia.title}».`);
        const fa = await q(`select id, "itemId", round from pbc_files where "requestId"='${ids.A}' order by id`);
        rep.check(fa.length === 2 && fa.every((f) => f.itemId === `pbci_${ids.A}`), 'A: sus 2 archivos quedaron en el ítem LEGACY.', `A: archivos sin ítem: ${JSON.stringify(fa)}.`);
        rep.check(fa.length === 2 && V2(fa[0].round) === 0 && V2(fa[1].round) === 1, 'A: el entregado es de la ronda 0 y el pendiente de la ronda vigente (1).', `A: rondas inesperadas: ${JSON.stringify(fa.map((f) => f.round))}.`);
        const ma = await one(`select count(*)::int c from pbc_messages where "requestId"='${ids.A}' and "itemId" is null`);
        rep.check(V2(ma.c) === 3, 'A: los 3 mensajes siguen en la conversación general.', `A: solo ${ma.c} mensajes en la conversación general.`);
        const ra = await one(`select "reminderAnchor" ra, "formatVersion" f, "eventSeq" e, "clientDoneAt" d from pbc_requests where id='${ids.A}'`);
        rep.check(ra.ra !== null && new Date(ra.ra).toISOString().startsWith('2026-11-20') && V2(ra.f) === 0 && V2(ra.e) === 0 && ra.d === null,
          'A: formato 0, eventSeq 0, sin «Terminé», ancla = su fecha límite.', `A: columnas del paquete inesperadas: ${JSON.stringify(ra)}.`);
        const idd = await one(`select title, status::text s from pbc_items where "packageId"='${ids.D}'`);
        rep.check(idd && idd.title === '(sin título)' && idd.s === 'PENDING', 'D: ítem PENDING con título «(sin título)».', `D: ítem inesperado: ${JSON.stringify(idd)}.`);
      }

      // ── 3. La ventana: el código viejo sigue trabajando; el nuevo, también (simulado) ──
      if (audit) {
        rep.title('3) Ventana entre el SQL y el despliegue (simulada)');
        // Código viejo: crea una solicitud con el cliente de Prisma ACTUAL (no conoce formatVersion → 0 por defecto) y le suben un archivo.
        await tx.pbcRequest.create({ data: { id: ids.B, auditId: audit.id, organizationId: audit.organizationId, title: 'Nueva en la ventana', description: 'd',
          requestedToEmail: 'auditado@prueba.invalid', dueDate: new Date('2027-02-01T00:00:00.000Z'), createdById: creator } });
        await insertFile(`${PREFIX}file_b1`, ids.B, null, false);
        // Código viejo: el auditado sube un archivo y entrega A (submit marca todos los pendientes como entregados).
        await insertFile(`${PREFIX}file_a3`, ids.A, null, false);
        await x(`update pbc_files set submitted = true where "requestId"='${ids.A}' and submitted = false`);
        await x(`update pbc_requests set status='SUBMITTED', "submittedAt"='2026-11-25 12:00:00', "updatedAt"=now() where id='${ids.A}'`);
        // Código nuevo: un paquete de formato 1 vacío (items: []) y D con su ítem «no aplica» y el paquete derivado a ACCEPTED.
        await insertReq(ids.C, 'PENDING', { due: DUE_D });
        await x(`update pbc_requests set "formatVersion" = 1 where id='${ids.C}'`);
        await x(`update pbc_items set status='NOT_APPLICABLE', "notApplicableReason"='No aplica' where "packageId"='${ids.D}'`);
        await x(`update pbc_requests set status='ACCEPTED', "acceptedAt"=now() where id='${ids.D}'`);
        rep.ok('Código viejo: paquete B nuevo con archivo; A entregado con un archivo nuevo. Código nuevo: C de formato 1 vacío; D «no aplica».');

        rep.title('4) Segunda corrida del SQL (la de después del despliegue)');
        await applySql('2.ª corrida');
        const ia2 = await one(`select status::text s, "rejectionCount" rc, "submittedAt" sa from pbc_items where id='pbci_${ids.A}'`);
        rep.check(ia2.s === 'SUBMITTED' && V2(ia2.rc) === 1 && new Date(ia2.sa).toISOString().startsWith('2026-11-25'),
          'A: la entrega del código viejo pasó al ítem (SUBMITTED, misma ronda 1, nueva fecha de entrega).', `A: el ítem no se sincronizó: ${JSON.stringify(ia2)}.`);
        const fa3 = await one(`select "itemId", round from pbc_files where id='${PREFIX}file_a3'`);
        rep.check(fa3.itemId === `pbci_${ids.A}` && V2(fa3.round) === 0, 'A: el archivo nuevo quedó en su ítem (ronda 0: ya entregado, ver nota del SQL).', `A: archivo nuevo inesperado: ${JSON.stringify(fa3)}.`);
        const ib = await q(`select id, status::text s from pbc_items where "packageId"='${ids.B}'`);
        const fb = await one(`select "itemId", round from pbc_files where id='${PREFIX}file_b1'`);
        const rb = await one(`select "formatVersion" f, "reminderAnchor" ra from pbc_requests where id='${ids.B}'`);
        rep.check(ib.length === 1 && ib[0].id === `pbci_${ids.B}` && ib[0].s === 'PENDING' && fb.itemId === `pbci_${ids.B}` && V2(rb.f) === 0 && rb.ra !== null,
          'B (creado por el código viejo): formato 0, un ítem LEGACY PENDING, su archivo en el ítem y ancla puesta.', `B: ${JSON.stringify({ ib, fb, rb })}.`);
        const ic = await one(`select count(*)::int c from pbc_items where "packageId"='${ids.C}'`);
        rep.check(V2(ic.c) === 0, 'C (formato 1 vacío): el relleno NO le crea ítem.', `C: el relleno le creó ${ic.c} ítem(s).`);
        const id2 = await one(`select status::text s from pbc_items where "packageId"='${ids.D}'`);
        rep.check(id2.s === 'NOT_APPLICABLE', 'D: el ítem «no aplica» NO se pisó (ACCEPTED del paquete = NOT_APPLICABLE del ítem).', `D: el ítem quedó ${id2.s}.`);
        const dup = await one(`select count(*)::int c from (select "packageId" from pbc_items where origin='LEGACY' group by 1 having count(*) > 1) z`);
        rep.check(V2(dup.c) === 0, 'Ningún paquete tiene dos ítems LEGACY.', `${dup.c} paquete(s) con ítems LEGACY duplicados.`);

        rep.title('5) El código viejo vuelve a rechazar A; tercera corrida');
        await x(`update pbc_requests set status='REJECTED', "rejectionReason"='Sigue faltando la firma', "updatedAt"=now() where id='${ids.A}'`);
        await applySql('3.ª corrida');
        const ia3 = await one(`select status::text s, "rejectionCount" rc, "rejectionReason" rr from pbc_items where id='pbci_${ids.A}'`);
        rep.check(ia3.s === 'REJECTED' && V2(ia3.rc) === 2 && ia3.rr === 'Sigue faltando la firma', 'A: segundo rechazo → ronda 2 y motivo nuevo.', `A: ${JSON.stringify(ia3)}.`);
      }

      rep.title(audit ? '6) Cuarta corrida sin cambios: no debe tocar NADA' : '6) Segunda corrida: no debe tocar NADA');
      const fp = async () => one(`select
          (select md5(coalesce(string_agg(t::text, ',' order by id), '')) from pbc_items t) as items,
          (select md5(coalesce(string_agg(concat_ws('|', id, "itemId", round, submitted), ',' order by id), '')) from pbc_files) as files,
          (select md5(coalesce(string_agg(concat_ws('|', id, "itemId"), ',' order by id), '')) from pbc_messages) as msgs,
          (select md5(coalesce(string_agg(concat_ws('|', id, status, "formatVersion", "clientDoneAt", "reminderAnchor", "lastRejectNoticeAt", "eventSeq", "updatedAt"), ',' order by id), '')) from pbc_requests) as reqs`);
      const before = await fp();
      await applySql(audit ? '4.ª corrida' : '2.ª corrida');
      const after = await fp();
      rep.check(JSON.stringify(before) === JSON.stringify(after), 'Volver a correrlo no cambió ni una fila (ítems, archivos, mensajes, paquetes).', `Volver a correrlo CAMBIÓ datos: ${JSON.stringify({ before, after })}.`);

      rep.title('7) Comprobaciones de «despues» tras todas las corridas');
      const sIn = await V.checkDespues(q, rep, { excludePrefix: 'zzprobar' });
      if (sIn) V.compareSnapshots(rep, pre, sIn, 'dentro de la transacción, sin contar las filas sintéticas');

      // ── 8. Claves compuestas y CHECK ──
      if (audit) {
        rep.title('8) La base impone las reglas');
        const e1 = await mustFail(`insert into pbc_files (id, "requestId", "itemId", "originalName", "detectedType", "sizeBytes", "originalSha256", "quarantinePath", "safePath", "safeSha256")
          values ('${PREFIX}file_x', '${ids.A}', 'pbci_${ids.B}', 'x.pdf', 'application/pdf', 1, 'x', 'x', 'x', 'x')`);
        rep.check(e1 && /foreign key|llave foránea|clave foránea|23503/i.test(e1), 'Un archivo del paquete A con un ítem del paquete B: la base lo rechaza (FK compuesta).', `La base aceptó un archivo con un ítem de otro paquete (${e1}).`);
        const e2 = await mustFail(`update pbc_messages set "itemId"='pbci_${ids.B}' where id='${PREFIX}msg_a1'`);
        rep.check(e2 && /foreign key|llave foránea|clave foránea|23503/i.test(e2), 'Un mensaje del paquete A movido a un ítem del paquete B: la base lo rechaza.', `La base aceptó un mensaje con un ítem de otro paquete (${e2}).`);
        const e3 = await mustFail(`insert into pbc_items (id, "packageId", title, "dueDate", "createdById") values ('${PREFIX}it_blank', '${ids.A}', '   ', now(), 'x')`);
        rep.check(e3 && /check|pbc_items_title_nonblank/i.test(e3), 'Un ítem con título en blanco: la base lo rechaza (CHECK).', `La base aceptó un ítem con título en blanco (${e3}).`);
        const e4 = await mustFail(`insert into pbc_items (id, "packageId", title, "dueDate", "createdById", origin) values ('${PREFIX}it_origin', '${ids.A}', 'x', now(), 'x', 'AI')`);
        rep.check(e4 && /check|pbc_items_origin_valid/i.test(e4), 'Un ítem con origen desconocido: la base lo rechaza (CHECK).', `La base aceptó un origen desconocido (${e4}).`);
        // Borrar un paquete con ítems, archivos de ítem y mensajes: la cascada + NO ACTION no deben chocar.
        const e5 = await mustFail(`delete from pbc_requests where id='${ids.A}'`);
        rep.check(e5 === null, 'Borrar un paquete con ítems, archivos de ítem y mensajes funciona (cascada; la FK compuesta NO ACTION no estorba).', `Borrar el paquete falló: ${e5}.`);
      }

      // ── 9. Prisma (el cliente generado que haya hoy en node_modules) ──
      rep.title('9) Cliente de Prisma con el esquema nuevo');
      try {
        const r = await tx.pbcRequest.findMany({ take: 3 });
        const f = await tx.pbcFile.findMany({ take: 3 });
        const m = await tx.pbcMessage.findMany({ take: 3 });
        rep.ok(`El cliente actual lee pbc_requests/pbc_files/pbc_messages completos con las columnas nuevas (${r.length}/${f.length}/${m.length} filas de muestra).`);
        if (tx.pbcItem && typeof tx.pbcItem.findMany === 'function') {
          const it = await tx.pbcItem.findMany({ take: 3, include: { files: true, messages: true } });
          const tp = await tx.pbcTemplate.findMany({ take: 1 });
          const ev = await tx.pbcPackageEvent.findMany({ take: 1 });
          rep.ok(`El cliente de F2 lee pbc_items (${it.length}), pbc_templates (${tp.length}) y pbc_package_events (${ev.length}).`);
        } else {
          rep.info('El cliente de Prisma instalado aún no tiene los modelos de F2 (falta `prisma generate` del paso P2): se omite esa lectura.');
        }
      } catch (e) {
        rep.fail(`Prisma no pudo leer con el esquema nuevo: ${(e && e.message ? e.message : String(e)).split('\n').filter(Boolean).slice(-1)[0]}`);
      }

      // ── 10. Reversa ──
      rep.title('10) Reversa');
      const guardStmt = revStmts.find((s) => /^DO\b/i.test(s) && /reversa_pbc_paquetes/.test(s));
      if (audit) {
        const g = await mustFail(guardStmt);
        rep.check(g && /Reversa de F2 detenida/.test(g), 'Sin permiso explícito, la reversa se NIEGA porque perdería un paquete de formato 1.', `La reversa no se negó (${g}).`);
      }
      await x(`SET LOCAL auditmind.reversa_pbc_paquetes = 'perder-datos'`);
      for (const s of revStmts) await x(s);
      const stRev = await V.migrationState(q);
      rep.check(stRev.present.length === 0, `La reversa quitó los ${stRev.total} objetos (tablas, tipos y columnas).`, `La reversa dejó: ${stRev.present.join(', ')}.`);
      const sRev = await V.snapshot(q, { excludePrefix: 'zzprobar' });
      V.compareSnapshots(rep, pre, sRev, 'tras la reversa (sin contar las filas sintéticas)');

      throw ROLLBACK;
    }, { timeout: 120000, maxWait: 10000 });
  } catch (e) {
    if (e !== ROLLBACK) {
      rep.fail(`Error dentro de la transacción (se deshizo todo): ${(e && e.message ? e.message : String(e)).split('\n').filter(Boolean).slice(-2).join(' ')}`);
    }
  }

  // ── Fuera de la transacción: no debe quedar nada ──
  try {
    rep.title('11) Después de deshacer (fuera de la transacción)');
    const st = await V.migrationState(q0);
    rep.check(st.present.length === 0, 'La transacción se deshizo: no quedó ninguna tabla, tipo ni columna de F2.', `¡QUEDARON objetos en la base!: ${st.present.join(', ')}.`);
    const syn = Number((await q0(`select count(*)::int c from pbc_requests where id like 'zzprobar%'`))[0].c)
      + Number((await q0(`select count(*)::int c from pbc_messages where id like 'zzprobar%'`))[0].c)
      + Number((await q0(`select count(*)::int c from pbc_files where id like 'zzprobar%'`))[0].c);
    rep.check(syn === 0, 'No quedó ninguna fila sintética.', `¡QUEDARON ${syn} filas sintéticas! Bórralas a mano (prefijo zzprobar).`);
    const post = await V.snapshot(q0);
    V.compareSnapshots(rep, pre, post, 'que al empezar');
  } catch (e) {
    rep.fail(`No se pudo comprobar el estado final: ${e && e.message ? e.message.split('\n').slice(-1)[0] : e}`);
  } finally {
    await prisma.$disconnect();
  }

  const w = rep.warnings() ? ` (${rep.warnings()} aviso(s): léelos)` : '';
  console.log(rep.problems() === 0 ? `\nTODO EN ORDEN${w}\n` : `\n${rep.problems()} PROBLEMA(S): revisa las líneas [FALLA]${w}\n`);
  process.exit(rep.problems() === 0 ? 0 : 1);
}

/** Prisma devuelve enteros como number (o BigInt en count sin cast): normaliza. */
function V2(v) { return Number(v); }

module.exports = { splitSql, statementsOf };

// Solo se conecta a la base si se ejecuta directamente (al importarlo, p. ej. para probar splitSql, no hace nada).
if (require.main === module) {
  main().catch((e) => { console.error('Error inesperado:', e && e.message ? e.message.split('\n').slice(-1)[0] : e); process.exit(2); });
}
