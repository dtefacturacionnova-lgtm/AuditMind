/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-var-requires */
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { PbcPortalService } from './pbc-portal.service';
import { PbcFilesService } from './pbc-files.service';
import { PbcItemsService } from './pbc-items.service';
import { PbcEventsService } from './pbc-events.service';
import { lockPackage, PBC_TX_OPTIONS } from './pbc-package-lock';
import { generateToken, hashToken } from '../signatures/signature-crypto.util';

/**
 * Migración de F2 con datos «reales» (docs/requerimientos-f2-diseno.md §11.3 y §10.1 paso 4): una copia SINTÉTICA de la solicitud real (paquete REJECTED con
 * 3 mensajes y 2 archivos, con su enlace y su estado de código) se inserta en el esquema ANTERIOR a F2 y después se corre `2026-12-pbc-paquetes.sql` dos veces.
 *
 * El esquema anterior a F2 sale de la plantilla `cobros_test_pref2` que deja `python infrastructure/test-db/rebuild_test_db.py` (todas las migraciones MENOS la
 * de F2): cada prueba clona una base desechable de esa plantilla (`CREATE DATABASE … TEMPLATE`), así que no toca `cobros_test` ni compite con las demás
 * pruebas de integración. Se OMITE sola sin `COLLECTIONS_TEST_DATABASE_URL`; con la variable pero sin plantilla FALLA con instrucciones (no se omite en silencio).
 *   COLLECTIONS_TEST_DATABASE_URL=postgresql://postgres:test@localhost:54329/cobros_test npx jest pbc-migration.integration
 */
const URL_ = process.env.COLLECTIONS_TEST_DATABASE_URL;
const suite = URL_ ? describe : describe.skip;
jest.setTimeout(180_000);

const { statementsOf } = require('../../../../infrastructure/db-migrations/2026-12-pbc-paquetes-probar.js') as { statementsOf: (file: string) => string[] };
const SQL_FILE = require('path').join(__dirname, '../../../../infrastructure/db-migrations/2026-12-pbc-paquetes.sql');
const TEMPLATE_DB = 'cobros_test_pref2';
const KEY = 'clave-maestra-de-prueba-0123456789';
const INFO = { ip: '203.0.113.7', userAgent: 'Jest' };

/** Misma URL con otra base (siempre la del servidor de pruebas: la variable de entorno es la única fuente). */
function urlFor(db: string, extra = ''): string {
  const u = new URL(URL_ as string);
  u.pathname = `/${db}`;
  return u.toString() + (extra ? (u.search ? '&' : '?') + extra : '');
}
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

suite('migración de F2 sobre el esquema anterior (Postgres real)', () => {
  let admin: PrismaClient;
  let db: PrismaClient;
  let dbName: string;
  let stmts: string[];
  let portal: PbcPortalService;
  let items: PbcItemsService;
  const sent: string[] = [];
  const notifier: any = { notifyClient: jest.fn(async (_r: unknown, k: string) => { sent.push(k); return true; }), notifyTeam: jest.fn(), sendInvite: jest.fn(), clientNoticesEnabled: () => true };

  beforeAll(async () => {
    expect(URL_).toContain('localhost:54329'); // nunca la base compartida con producción
    stmts = statementsOf(SQL_FILE);
    admin = new PrismaClient({ datasourceUrl: urlFor('postgres', 'connection_limit=1') });
    const has = await admin.$queryRawUnsafe<Array<{ n: number }>>(`select count(*)::int n from pg_database where datname = ${q(TEMPLATE_DB)}`);
    if (!has[0] || has[0].n !== 1) {
      throw new Error(`Falta la plantilla «${TEMPLATE_DB}» (esquema anterior a F2). Córrelo: python infrastructure/test-db/rebuild_test_db.py`);
    }
  });
  afterAll(async () => { await admin?.$disconnect(); });

  /** Una base nueva por prueba, clonada de la plantilla (sin F2). */
  beforeEach(async () => {
    dbName = `mig_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await admin.$executeRawUnsafe(`CREATE DATABASE ${dbName} TEMPLATE ${TEMPLATE_DB}`);
    db = new PrismaClient({ datasourceUrl: urlFor(dbName, 'connection_limit=6&pool_timeout=30') });
    await db.$connect();
    const config: any = { get: (k: string, d?: string) => (k === 'ENCRYPTION_KEY' ? KEY : d) };
    const email: any = { portalUrl: (t: string) => `https://app.test/portal#${t}` };
    const attachments: any = { acceptStandalone: async () => { throw new Error('no se sube nada aquí'); } };
    const store: any = { upload: async () => undefined, download: async () => Buffer.from('%PDF-'), remove: async () => undefined };
    const events = new PbcEventsService(db as any);
    const files = new PbcFilesService(db as any, attachments, store, { scan: async () => ({ status: 'CLEAN' }) } as any, events);
    portal = new PbcPortalService(db as any, config, email, files, notifier, events);
    items = new PbcItemsService(db as any, events, notifier);
    sent.length = 0;
  });
  afterEach(async () => {
    await db?.$disconnect();
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  });

  const applyF2 = () => db.$transaction(async (tx) => { for (const s of stmts) await tx.$executeRawUnsafe(s); }, { timeout: 60_000, maxWait: 10_000 });

  /** Estado completo de los datos que el SQL de F2 NO debe tocar (y de los que sí rellena), sin la hora de actualización. */
  const fingerprint = async () => (await db.$queryRawUnsafe<any[]>(`select
      (select md5(coalesce(string_agg(t::text, ',' order by id), '')) from pbc_items t) as items,
      (select md5(coalesce(string_agg(concat_ws('|', id, "itemId", round, submitted), ',' order by id), '')) from pbc_files) as files,
      (select md5(coalesce(string_agg(concat_ws('|', id, "itemId"), ',' order by id), '')) from pbc_messages) as msgs,
      (select md5(coalesce(string_agg(concat_ws('|', id, status, "formatVersion", "clientDoneAt", "reminderAnchor", "lastRejectNoticeAt", "eventSeq", "updatedAt"), ',' order by id), '')) from pbc_requests) as reqs`))[0];

  /** Las columnas del enlace, del código por correo y del bloqueo: lo que NO puede cambiar (si no, el enlace entregado al cliente deja de servir). */
  const linkColumns = (id: string) => db.$queryRawUnsafe<any[]>(`select "portalTokenHash", "portalTokenEncrypted", "portalTokenExpiresAt", "portalOtpHash", "portalOtpExpiresAt",
      "portalOtpAttempts", "portalOtpFailuresHour", "portalOtpWindowStart", "portalOtpSentCount", "portalOtpLastSentAt", "portalLockedUntil", "portalLockCount"
    from pbc_requests where id = ${q(id)}`).then((r) => r[0]);

  /** La fila real, antes de F2: REJECTED, con motivo, entregada y aceptada alguna vez, enlace vigente, un código a medio usar y 2 bloqueos previos. */
  async function seedRealRow() {
    const tag = randomUUID().slice(0, 8);
    const org = await db.organization.create({ data: { name: `Org ${tag}`, slug: `org-${tag}` } });
    const user = await db.user.create({ data: { organizationId: org.id, supabaseUserId: randomUUID(), email: `u-${tag}@t.test`, name: 'Creador', role: 'AUDITOR' } });
    const audit = await db.audit.create({ data: { organizationId: org.id, title: 'Auditoría', type: 'EXTERNAL' } });
    const token = generateToken();
    const id = `req_${tag}`;
    await db.$executeRawUnsafe(`insert into pbc_requests (id, "auditId", "organizationId", title, description, "requestedToEmail", "requestedToName", "dueDate", status,
        "portalTokenHash", "portalTokenEncrypted", "portalTokenExpiresAt", "portalOtpHash", "portalOtpExpiresAt", "portalOtpAttempts", "portalOtpFailuresHour",
        "portalOtpWindowStart", "portalOtpSentCount", "portalOtpLastSentAt", "portalLockedUntil", "portalLockCount",
        "rejectionReason", "submittedAt", "acceptedAt", "createdById", "createdAt", "updatedAt", "reminderStage", "lastReminderAt", "reminderFailures", "inviteSentAt")
      values (${q(id)}, ${q(audit.id)}, ${q(org.id)}, '  Estados de cuenta  ', 'Los de todo el año', 'cliente@empresa.test', 'Cliente', '2026-11-20 00:00:00', 'REJECTED',
        ${q(hashToken(token))}, 'iv.tag.cifrado', '2027-02-01 00:00:00', 'hash-del-codigo', '2026-11-18 10:10:00', 2, 1,
        '2026-11-18 10:00:00', 3, '2026-11-18 10:05:00', null, 2,
        'Falta la página 2', '2026-11-18 10:00:00', '2026-11-19 09:00:00', ${q(user.id)}, '2026-11-10 08:00:00', '2026-11-19 09:30:00', 1, '2026-11-13 12:00:00', 0, '2026-11-10 08:01:00')`);
    for (let k = 1; k <= 3; k++) {
      await db.$executeRawUnsafe(`insert into pbc_messages (id, "requestId", "senderEmail", "isAuditor", content, "createdAt")
        values (${q(`msg_${tag}_${k}`)}, ${q(id)}, ${q(k === 2 ? 'u@t.test' : 'cliente@empresa.test')}, ${k === 2}, ${q(`mensaje ${k}`)}, '2026-11-1${k} 10:00:00')`);
    }
    const insertFile = (fid: string, messageId: string | null, submitted: boolean) => db.$executeRawUnsafe(`insert into pbc_files (id, "requestId", "messageId", "originalName",
        "detectedType", "sizeBytes", "originalSha256", "quarantinePath", "safePath", "safeSha256", submitted)
      values (${q(fid)}, ${q(id)}, ${messageId ? q(messageId) : 'null'}, 'estado.pdf', 'pdf', 10, ${q('a'.repeat(64))}, 'q/x', 's/x', ${q('b'.repeat(64))}, ${submitted})`);
    await insertFile(`file_${tag}_1`, `msg_${tag}_1`, true);   // entregado con el mensaje 1
    await insertFile(`file_${tag}_2`, null, false);            // subido para corregir, aún sin entregar
    const sessionToken = generateToken();
    const session = await db.pbcPortalSession.create({ data: { requestId: id, tokenHash: hashToken(sessionToken), expiresAt: new Date(Date.now() + 30 * 60e3), ip: INFO.ip, userAgent: INFO.userAgent } });
    const au: any = { id: user.id, organizationId: org.id, role: 'AUDITOR', email: user.email, name: user.name };
    return { tag, id, org, user, audit, token, sessionToken, session, au, file1: `file_${tag}_1`, file2: `file_${tag}_2` };
  }

  it('el esquema de partida es el de ANTES de F2 (la plantilla no trae nada de F2)', async () => {
    const t = await db.$queryRawUnsafe<any[]>(`select count(*)::int n from information_schema.tables where table_name in ('pbc_items','pbc_templates','pbc_template_items','pbc_package_events')`);
    const c = await db.$queryRawUnsafe<any[]>(`select count(*)::int n from information_schema.columns where (table_name = 'pbc_requests' and column_name in ('formatVersion','clientDoneAt','reminderAnchor','lastRejectNoticeAt','eventSeq'))
      or (table_name in ('pbc_files','pbc_messages') and column_name in ('itemId','round'))`);
    expect([t[0].n, c[0].n]).toEqual([0, 0]);
  });

  it('la solicitud real queda como paquete de 1 ítem LEGACY con el mismo estado; el enlace y el código NO cambian; 2 corridas = 1 corrida', async () => {
    const r = await seedRealRow();
    const reqBefore = (await db.$queryRawUnsafe<any[]>(`select id, "auditId", "organizationId", title, description, "requestedToEmail", "dueDate", status::text s, "rejectionReason",
      "submittedAt", "acceptedAt", "createdById", "createdAt", "updatedAt", "reminderStage", "lastReminderAt", "reminderFailures", "inviteSentAt", "clientNoticesEnabled" from pbc_requests where id = ${q(r.id)}`))[0];
    const linkBefore = await linkColumns(r.id);
    expect(linkBefore.portalTokenHash).toBe(hashToken(r.token));

    await applyF2();

    // el paquete: estado idéntico, formato 0, sin «Terminé», sin eventos, y NINGUNA columna anterior cambió (ni siquiera updatedAt)
    const reqAfter = (await db.$queryRawUnsafe<any[]>(`select id, "auditId", "organizationId", title, description, "requestedToEmail", "dueDate", status::text s, "rejectionReason",
      "submittedAt", "acceptedAt", "createdById", "createdAt", "updatedAt", "reminderStage", "lastReminderAt", "reminderFailures", "inviteSentAt", "clientNoticesEnabled" from pbc_requests where id = ${q(r.id)}`))[0];
    expect(reqAfter).toEqual(reqBefore);
    expect(await linkColumns(r.id)).toEqual(linkBefore);
    const pkg = await db.pbcRequest.findUniqueOrThrow({ where: { id: r.id } });
    expect(pkg).toMatchObject({ formatVersion: 0, clientDoneAt: null, eventSeq: 0, lastRejectNoticeAt: null, status: 'REJECTED' });
    expect(pkg.reminderAnchor?.toISOString().slice(0, 10)).toBe('2026-11-20'); // el ancla de los recordatorios = la fecha del ítem que espera al auditado
    expect(await db.pbcPackageEvent.count({ where: { packageId: r.id } })).toBe(0);

    // el ítem LEGACY
    const its = await db.pbcItem.findMany({ where: { packageId: r.id } });
    expect(its).toHaveLength(1);
    expect(its[0]).toMatchObject({
      id: `pbci_${r.id}`, origin: 'LEGACY', status: 'REJECTED', rejectionCount: 1, rejectionReason: 'Falta la página 2', position: 0, title: 'Estados de cuenta',
      submittedByEmail: 'cliente@empresa.test', acceptedAt: null, createdById: r.user.id,
    });
    expect(its[0].dueDate.toISOString()).toBe(pkg.dueDate.toISOString());
    expect(its[0].submittedAt?.toISOString()).toBe(pkg.submittedAt?.toISOString());

    // archivos: los 2 con itemId; el entregado en la ronda 0 y el pendiente en la vigente (1); sus rutas, hashes y banderas intactos
    const fs = await db.pbcFile.findMany({ where: { requestId: r.id }, orderBy: { id: 'asc' } });
    expect(fs.map((f) => [f.id, f.itemId, f.round, f.submitted, f.messageId !== null])).toEqual([
      [r.file1, `pbci_${r.id}`, 0, true, true], [r.file2, `pbci_${r.id}`, 1, false, false],
    ]);
    expect(fs.every((f) => f.safePath === 's/x' && f.quarantinePath === 'q/x' && f.originalSha256 === 'a'.repeat(64))).toBe(true);
    // mensajes: los 3 siguen en la conversación general
    const ms = await db.pbcMessage.findMany({ where: { requestId: r.id } });
    expect(ms).toHaveLength(3);
    expect(ms.every((m) => m.itemId === null)).toBe(true);

    // volver a correrlo no cambia NI UNA fila (§10.1 paso 4)
    const before = await fingerprint();
    await applyF2();
    expect(await fingerprint()).toEqual(before);
    expect(await db.pbcItem.count({ where: { packageId: r.id } })).toBe(1);
  });

  it('con el código nuevo: el enlace del cliente (token y sesión) sigue sirviendo, el ítem se ve «rechazado» y se corrige entregando', async () => {
    const r = await seedRealRow();
    await applyF2();

    // el enlace entregado al cliente: el MISMO token abre el paquete; la sesión que ya tenía sigue vigente
    const view: any = await portal.getRequest(r.token, r.sessionToken);
    expect(view.id).toBe(r.id);
    expect(view.items).toHaveLength(1);
    expect(view.items[0]).toMatchObject({ id: `pbci_${r.id}`, status: 'REJECTED', rejectionReason: 'Falta la página 2' });
    // lista blanca: el portal no filtra campos internos
    for (const k of ['origin', 'templateItemId', 'reviewedById', 'createdById']) expect(view.items[0]).not.toHaveProperty(k);
    for (const k of ['portalTokenHash', 'portalTokenEncrypted', 'eventSeq', 'createdById']) expect(view).not.toHaveProperty(k);

    // el equipo ve el paquete con su ítem, sus archivos y su conversación
    const detail: any = await items.loadDetail(r.id);
    expect(detail.items).toHaveLength(1);
    expect(detail.items[0]).toMatchObject({ id: `pbci_${r.id}`, status: 'REJECTED' });
    expect(detail.status ?? detail.package?.status).toBe('REJECTED');

    // el auditado corrige: entregar el ítem pasa su archivo pendiente (ronda 1) a la entrega y deja el paquete SUBMITTED
    await portal.deliver(r.token, r.sessionToken, `pbci_${r.id}`, undefined, INFO);
    expect((await db.pbcItem.findUniqueOrThrow({ where: { id: `pbci_${r.id}` } })).status).toBe('SUBMITTED');
    expect((await db.pbcRequest.findUniqueOrThrow({ where: { id: r.id } })).status).toBe('SUBMITTED');
    expect((await db.pbcFile.findUniqueOrThrow({ where: { id: r.file2 } })).submitted).toBe(true);
    // y el enlace sigue siendo el mismo
    expect((await linkColumns(r.id)).portalTokenHash).toBe(hashToken(r.token));
  });

  it('la VENTANA: el código viejo sigue escribiendo entre el SQL y el despliegue; la segunda corrida lo recoge sin duplicar ni pisar', async () => {
    const r = await seedRealRow();
    await applyF2();

    // el código VIEJO (que no conoce los ítems): el auditado sube un archivo y entrega todo (submit marca los pendientes como entregados y la solicitud SUBMITTED)
    await db.$executeRawUnsafe(`insert into pbc_files (id, "requestId", "originalName", "detectedType", "sizeBytes", "originalSha256", "quarantinePath", "safePath", "safeSha256")
      values (${q(`file_${r.tag}_3`)}, ${q(r.id)}, 'nuevo.pdf', 'pdf', 5, ${q('c'.repeat(64))}, 'q/y', 's/y', ${q('d'.repeat(64))})`);
    await db.$executeRawUnsafe(`update pbc_files set submitted = true where "requestId" = ${q(r.id)} and submitted = false`);
    await db.$executeRawUnsafe(`update pbc_requests set status = 'SUBMITTED', "submittedAt" = '2026-11-25 12:00:00', "updatedAt" = now() where id = ${q(r.id)}`);
    // ... y crea una solicitud NUEVA (no conoce formatVersion: nace en 0) con un archivo
    const idB = `req_b_${r.tag}`;
    await db.$executeRawUnsafe(`insert into pbc_requests (id, "auditId", "organizationId", title, description, "requestedToEmail", "dueDate", "createdById", "updatedAt")
      values (${q(idB)}, ${q(r.audit.id)}, ${q(r.org.id)}, 'Nueva en la ventana', 'd', 'cliente@empresa.test', '2027-02-01 00:00:00', ${q(r.user.id)}, now())`);
    await db.$executeRawUnsafe(`insert into pbc_files (id, "requestId", "originalName", "detectedType", "sizeBytes", "originalSha256", "quarantinePath", "safePath", "safeSha256")
      values (${q(`file_b_${r.tag}`)}, ${q(idB)}, 'b.pdf', 'pdf', 5, ${q('e'.repeat(64))}, 'q/z', 's/z', ${q('f'.repeat(64))})`);

    await applyF2();

    const it = await db.pbcItem.findUniqueOrThrow({ where: { id: `pbci_${r.id}` } });
    expect(it.status).toBe('SUBMITTED');
    expect(it.rejectionCount).toBe(1); // sigue en la misma ronda
    expect(it.submittedAt?.toISOString().slice(0, 10)).toBe('2026-11-25');
    expect((await db.pbcFile.findUniqueOrThrow({ where: { id: `file_${r.tag}_3` } })).itemId).toBe(`pbci_${r.id}`);
    // la solicitud creada en la ventana tiene su ítem LEGACY pendiente, con su archivo y su ancla de recordatorio
    const itB = await db.pbcItem.findMany({ where: { packageId: idB } });
    expect(itB.map((i) => [i.id, i.status, i.origin])).toEqual([[`pbci_${idB}`, 'PENDING', 'LEGACY']]);
    expect((await db.pbcFile.findUniqueOrThrow({ where: { id: `file_b_${r.tag}` } })).itemId).toBe(`pbci_${idB}`);
    expect((await db.pbcRequest.findUniqueOrThrow({ where: { id: idB } })).reminderAnchor).not.toBeNull();
    // el enlace de la solicitud real sigue exactamente igual
    expect((await linkColumns(r.id)).portalTokenHash).toBe(hashToken(r.token));

    // el código viejo la vuelve a rechazar → tercera corrida → ronda 2 con el motivo nuevo
    await db.$executeRawUnsafe(`update pbc_requests set status = 'REJECTED', "rejectionReason" = 'Sigue faltando la firma', "updatedAt" = now() where id = ${q(r.id)}`);
    await applyF2();
    expect(await db.pbcItem.findUniqueOrThrow({ where: { id: `pbci_${r.id}` } })).toMatchObject({ status: 'REJECTED', rejectionCount: 2, rejectionReason: 'Sigue faltando la firma' });

    // y una corrida sin cambios no toca nada
    const before = await fingerprint();
    await applyF2();
    expect(await fingerprint()).toEqual(before);
    // ningún paquete con dos ítems LEGACY
    const dup = await db.$queryRawUnsafe<any[]>(`select count(*)::int c from (select "packageId" from pbc_items where origin = 'LEGACY' group by 1 having count(*) > 1) z`);
    expect(dup[0].c).toBe(0);
  });

  it('autocuración: una solicitud de formato 0 que el código viejo creó DESPUÉS de la última corrida recibe su ítem al abrirla o al tomar el candado', async () => {
    const r = await seedRealRow();
    await applyF2();
    const idC = `req_c_${r.tag}`;
    const mk = async (id: string, status: string) => {
      await db.$executeRawUnsafe(`insert into pbc_requests (id, "auditId", "organizationId", title, description, "requestedToEmail", "dueDate", status, "portalTokenHash", "createdById", "updatedAt")
        values (${q(id)}, ${q(r.audit.id)}, ${q(r.org.id)}, 'Tardía', 'd', 'cliente@empresa.test', '2027-03-01 00:00:00', ${q(status)}, ${q(hashToken(generateToken()))}, ${q(r.user.id)}, now())`);
    };
    await mk(idC, 'PENDING');
    expect(await db.pbcItem.count({ where: { packageId: idC } })).toBe(0);
    await db.$transaction((tx) => lockPackage(tx, idC), PBC_TX_OPTIONS);
    expect((await db.pbcItem.findMany({ where: { packageId: idC } })).map((i) => [i.id, i.status, i.origin])).toEqual([[`pbci_${idC}`, 'PENDING', 'LEGACY']]);
    // dos candados a la vez sobre otra solicitud tardía: un solo ítem (id determinista, createMany con skipDuplicates)
    const idD = `req_d_${r.tag}`;
    await mk(idD, 'SUBMITTED');
    await Promise.all([1, 2, 3, 4].map(() => db.$transaction((tx) => lockPackage(tx, idD), PBC_TX_OPTIONS)));
    expect((await db.pbcItem.findMany({ where: { packageId: idD } })).map((i) => [i.id, i.status])).toEqual([[`pbci_${idD}`, 'SUBMITTED']]);
  });

  it('un paquete de formato 1 creado por el código nuevo no se toca en la corrida posterior (el relleno no le agrega un ítem LEGACY ni cambia su estado)', async () => {
    const r = await seedRealRow();
    await applyF2();
    const idN = `req_n_${r.tag}`;
    await db.$executeRawUnsafe(`insert into pbc_requests (id, "auditId", "organizationId", title, description, "requestedToEmail", "dueDate", status, "formatVersion", "createdById", "updatedAt")
      values (${q(idN)}, ${q(r.audit.id)}, ${q(r.org.id)}, 'Formato 1', 'd', 'cliente@empresa.test', '2027-03-01 00:00:00', 'ACCEPTED', 1, ${q(r.user.id)}, now())`);
    await db.$executeRawUnsafe(`insert into pbc_items (id, "packageId", title, "dueDate", status, "notApplicableReason", "createdById") values ('it_na', ${q(idN)}, 'No aplica', '2027-03-01', 'NOT_APPLICABLE', 'x', ${q(r.user.id)})`);
    await db.$executeRawUnsafe(`insert into pbc_requests (id, "auditId", "organizationId", title, description, "requestedToEmail", "dueDate", "formatVersion", "createdById", "updatedAt")
      values (${q(idN + 'v')}, ${q(r.audit.id)}, ${q(r.org.id)}, 'Formato 1 vacío', 'd', 'cliente@empresa.test', '2027-03-01', 1, ${q(r.user.id)}, now())`);
    const before = await fingerprint();
    await applyF2();
    expect(await fingerprint()).toEqual(before);
    expect(await db.pbcItem.count({ where: { packageId: idN + 'v' } })).toBe(0);
    expect((await db.pbcItem.findMany({ where: { packageId: idN } })).map((i) => i.status)).toEqual(['NOT_APPLICABLE']);
  });

  it('la base impone las reglas nuevas tras migrar: clave compuesta (archivo/mensaje con ítem de OTRO paquete), CHECK y borrado en cascada del paquete', async () => {
    const r = await seedRealRow();
    await applyF2();
    const idB = `req_b_${r.tag}`;
    await db.$executeRawUnsafe(`insert into pbc_requests (id, "auditId", "organizationId", title, description, "requestedToEmail", "dueDate", "formatVersion", "createdById", "updatedAt")
      values (${q(idB)}, ${q(r.audit.id)}, ${q(r.org.id)}, 'Otro', 'd', 'c@c.test', '2027-03-01', 1, ${q(r.user.id)}, now())`);
    await db.$executeRawUnsafe(`insert into pbc_items (id, "packageId", title, "dueDate", "createdById") values ('it_b', ${q(idB)}, 'Del otro', '2027-03-01', ${q(r.user.id)})`);
    await expect(db.$executeRawUnsafe(`update pbc_files set "itemId" = 'it_b' where id = ${q(r.file1)}`)).rejects.toThrow(/foreign key|violates/i);
    await expect(db.$executeRawUnsafe(`update pbc_messages set "itemId" = 'it_b' where "requestId" = ${q(r.id)}`)).rejects.toThrow(/foreign key|violates/i);
    await expect(db.$executeRawUnsafe(`insert into pbc_items (id, "packageId", title, "dueDate", "createdById") values ('it_blank', ${q(idB)}, '   ', '2027-03-01', 'x')`)).rejects.toThrow(/check|nonblank/i);
    await expect(db.$executeRawUnsafe(`insert into pbc_items (id, "packageId", title, "dueDate", "createdById", origin) values ('it_orig', ${q(idB)}, 'x', '2027-03-01', 'x', 'AI')`)).rejects.toThrow(/check|origin/i);
    // borrar el paquete real (con ítem, archivos de ítem y mensajes) no choca con la clave compuesta NO ACTION
    await db.$executeRawUnsafe(`delete from pbc_requests where id = ${q(r.id)}`);
    expect(await db.pbcItem.count({ where: { packageId: r.id } })).toBe(0);
    expect(await db.pbcFile.count({ where: { requestId: r.id } })).toBe(0);
    expect(await db.pbcMessage.count({ where: { requestId: r.id } })).toBe(0);
  });
});
