/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { PbcPortalService } from './pbc-portal.service';
import { PbcFilesService } from './pbc-files.service';
import { PbcItemsService } from './pbc-items.service';
import { PbcEventsService } from './pbc-events.service';
import { PbcNotifierService } from './pbc-notifier.service';
import { generateToken, hashToken } from '../signatures/signature-crypto.util';
import { encryptSecret } from '../common/utils/signing-key.util';

/**
 * Los AVISOS por paquete contra un Postgres REAL (docs/requerimientos-f2-diseno.md §5.4 y §11.1 «40 entregas → 1 aviso»): aquí NO se sustituye el
 * notificador. El candado de avisos (`pg_advisory_xact_lock`), el conteo de la campana y los reclamos condicionales de `lastRejectNoticeAt` /
 * `lastClientNoticeAt` solo se prueban con transacciones de verdad concurrentes. Solo el correo (`EmailService`) es un doble que cuenta envíos.
 * Se OMITE sola si no hay base de pruebas. Requiere el esquema base + `2026-12-pbc-paquetes.sql`:
 *   COLLECTIONS_TEST_DATABASE_URL=postgresql://postgres:test@localhost:54329/cobros_test npx jest pbc-notices.integration
 */
const URL = process.env.COLLECTIONS_TEST_DATABASE_URL;
const suite = URL ? describe : describe.skip;
jest.setTimeout(180_000);

suite('avisos del portal PBC contra Postgres real', () => {
  let prisma: PrismaClient;
  let portal: PbcPortalService;
  let items: PbcItemsService;
  let notifier: PbcNotifierService;
  const mail = {
    team: [] as Array<{ to: string; p: any }>, done: [] as Array<{ to: string; p: any }>, client: [] as Array<{ to: string; p: any }>,
  };
  let n = 0;
  const INFO = { ip: '203.0.113.7', userAgent: 'Jest' };
  const KEY = 'clave-maestra-de-prueba-0123456789';

  beforeAll(async () => {
    const sep = (URL as string).includes('?') ? '&' : '?';
    prisma = new PrismaClient({ datasourceUrl: `${URL}${sep}connection_limit=16&pool_timeout=60` });
    await prisma.$connect();
    const config: any = { get: (k: string, d?: string) => (k === 'ENCRYPTION_KEY' ? KEY : k === 'PBC_CLIENT_NOTICES_ENABLED' ? 'true' : d) };
    const email: any = {
      portalUrl: (t: string) => `https://app.test/portal#${t}`,
      sendPbcTeamNotice: async (to: string, p: any) => { mail.team.push({ to, p }); return { sent: true }; },
      sendPbcTeamDone: async (to: string, p: any) => { mail.done.push({ to, p }); return { sent: true }; },
      sendPbcClientNotice: async (to: string, p: any) => { mail.client.push({ to, p }); return { sent: true }; },
    };
    notifier = new PbcNotifierService(prisma as any, config, email);
    const events = new PbcEventsService(prisma as any);
    const attachments: any = { acceptStandalone: async () => { throw new Error('no se sube nada en esta prueba'); } };
    const store: any = { upload: async () => undefined, download: async () => Buffer.from('%PDF-'), remove: async () => undefined };
    const files = new PbcFilesService(prisma as any, attachments, store, { scan: async () => ({ status: 'CLEAN' }) } as any, events);
    portal = new PbcPortalService(prisma as any, config, email, files, notifier, events);
    items = new PbcItemsService(prisma as any, events, notifier);
  });
  afterAll(async () => { await prisma?.$disconnect(); });
  beforeEach(() => { mail.team.length = 0; mail.done.length = 0; mail.client.length = 0; });

  async function seed(itemStatuses: string[]) {
    const tag = `${Date.now().toString(36)}${(n++).toString(36)}${randomUUID().slice(0, 6)}`;
    const org = await prisma.organization.create({ data: { name: `Org ${tag}`, slug: `org-${tag}` } });
    const user = await prisma.user.create({ data: { organizationId: org.id, supabaseUserId: randomUUID(), email: `u-${tag}@t.test`, name: 'Creador', role: 'AUDITOR' } });
    const audit = await prisma.audit.create({ data: { organizationId: org.id, title: 'Auditoría de prueba', type: 'EXTERNAL' } });
    const token = generateToken();
    const pkg = await prisma.pbcRequest.create({
      data: {
        auditId: audit.id, organizationId: org.id, title: 'Paquete', description: '', requestedToEmail: 'juan@cliente.com', requestedToName: 'Juan',
        dueDate: new Date(Date.now() + 30 * 86400e3), portalTokenHash: hashToken(token), portalTokenEncrypted: encryptSecret(token, KEY),
        portalTokenExpiresAt: new Date(Date.now() + 60 * 86400e3), createdById: user.id, formatVersion: 1, clientNoticesEnabled: true,
      },
    });
    const sessionToken = generateToken();
    await prisma.pbcPortalSession.create({
      data: { requestId: pkg.id, tokenHash: hashToken(sessionToken), expiresAt: new Date(Date.now() + 30 * 60e3), ip: INFO.ip, userAgent: INFO.userAgent },
    });
    const rows = [];
    for (let i = 0; i < itemStatuses.length; i++) {
      rows.push(await prisma.pbcItem.create({
        data: { packageId: pkg.id, position: i, title: `Ítem ${i}`, dueDate: new Date(Date.now() + 10 * 86400e3), status: itemStatuses[i] as any, createdById: user.id },
      }));
    }
    const au: any = { id: user.id, organizationId: org.id, role: 'AUDITOR', email: user.email, name: user.name };
    return { org, user, au, audit, pkg, token, sessionToken, rows };
  }
  const bells = (userId: string, type: string, entityId: string) => prisma.notification.count({ where: { userId, type, entityId } });

  it('40 entregas en paralelo del auditado (40 requerimientos) → UNA campana y UN correo al equipo, con el candado de avisos real', async () => {
    const s = await seed(Array(40).fill('PENDING'));
    const rs = await Promise.allSettled(s.rows.map((r) => portal.deliver(s.token, s.sessionToken, r.id, 'Va la respuesta', INFO)));
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(40);
    expect((await prisma.pbcItem.findMany({ where: { packageId: s.pkg.id } })).every((i) => i.status === 'SUBMITTED')).toBe(true);
    expect(await bells(s.user.id, 'PBC_SUBMITTED', s.pkg.id)).toBe(1);
    expect(mail.team).toHaveLength(1);
    expect(mail.team[0].to).toBe(s.user.email);
    expect(mail.team[0].p.counts).toMatchObject({ total: 40 });
    // el candado no dejó la bitácora con huecos: 40 entregas = 40 eventos consecutivos
    const seqs = (await prisma.pbcPackageEvent.findMany({ where: { packageId: s.pkg.id, type: 'ITEM_DELIVERED' }, select: { seq: true }, orderBy: { seq: 'asc' } })).map((e) => e.seq);
    expect(seqs).toHaveLength(40);
    expect(new Set(seqs).size).toBe(40);
  });

  it('el candado de avisos por paquete+tipo+usuario: 30 llamadas directas simultáneas al notificador → 1 campana, 1 correo; otro paquete no queda frenado', async () => {
    const a = await seed(['SUBMITTED']);
    const b = await seed(['SUBMITTED']);
    await Promise.all([
      ...Array.from({ length: 30 }, () => notifier.notifyTeam(a.pkg, 'DELIVERY')),
      notifier.notifyTeam(b.pkg, 'DELIVERY'),
    ]);
    expect(await bells(a.user.id, 'PBC_SUBMITTED', a.pkg.id)).toBe(1);
    expect(await bells(b.user.id, 'PBC_SUBMITTED', b.pkg.id)).toBe(1);
    expect(mail.team.filter((m) => m.to === a.user.email)).toHaveLength(1);
    expect(mail.team.filter((m) => m.to === b.user.email)).toHaveLength(1);
    // pasada la ventana de 10 min, el siguiente aviso vuelve a salir
    await prisma.notification.updateMany({ where: { entityId: a.pkg.id }, data: { createdAt: new Date(Date.now() - 11 * 60e3) } });
    await notifier.notifyTeam(a.pkg, 'DELIVERY');
    expect(await bells(a.user.id, 'PBC_SUBMITTED', a.pkg.id)).toBe(2);
    expect(mail.team.filter((m) => m.to === a.user.email)).toHaveLength(2);
  });

  it('mensajes: la campana sale SIEMPRE y el correo solo 1 cada 10 min (20 mensajes simultáneos → 20 campanas, 1 correo)', async () => {
    const s = await seed(['PENDING']);
    await Promise.all(Array.from({ length: 20 }, () => notifier.notifyTeam(s.pkg, 'MESSAGE')));
    expect(await bells(s.user.id, 'PBC_MESSAGE', s.pkg.id)).toBe(20);
    expect(mail.team).toHaveLength(1);
  });

  it('«Terminé» dos veces en paralelo con el notificador real → una campana y un correo CLIENT_DONE (el reclamo de clientDoneAt)', async () => {
    const s = await seed(['SUBMITTED', 'PENDING']);
    const rs = await Promise.allSettled([1, 2, 3].map(() => portal.done(s.token, s.sessionToken, 'Falta uno', INFO)));
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await bells(s.user.id, 'PBC_CLIENT_DONE', s.pkg.id)).toBe(1);
    expect(mail.done).toHaveLength(1);
  });

  it('rechazo masivo de 15 ítems → UN correo al auditado; una respuesta del equipo justo después NO se traga un segundo rechazo, pero el rechazo SÍ consume el turno de la respuesta', async () => {
    const s = await seed(Array(15).fill('SUBMITTED'));
    await items.review(s.pkg.id, { itemIds: s.rows.map((r) => r.id), decision: 'REJECT', reason: 'Falta la hoja 2' }, s.au);
    expect(mail.client.map((m) => m.p.kind)).toEqual(['REJECTED']);
    expect(mail.client[0].p.rejectedCount).toBe(15);
    // una respuesta del equipo en el hilo de un ítem a continuación: el rechazo consumió el turno de las respuestas → no hay correo
    await items.addItemMessage(s.pkg.id, s.rows[0].id, s.au, 'Aclaración');
    expect(mail.client).toHaveLength(1);
    // el correo del rechazo se reclama en la base: lastRejectNoticeAt y lastClientNoticeAt quedaron fijados
    const row = await prisma.pbcRequest.findUniqueOrThrow({ where: { id: s.pkg.id } });
    expect(row.lastRejectNoticeAt).not.toBeNull();
    expect(row.lastClientNoticeAt).not.toBeNull();
  });

  it('respuesta y luego rechazo dentro de la misma ventana → 2 correos (una respuesta reciente no se traga el rechazo)', async () => {
    const s = await seed(['SUBMITTED', 'SUBMITTED']);
    await items.addItemMessage(s.pkg.id, s.rows[0].id, s.au, 'Hola');
    expect(mail.client.map((m) => m.p.kind)).toEqual(['RESPONSE']);
    await items.review(s.pkg.id, { itemIds: [s.rows[1].id], decision: 'REJECT', reason: 'Falta algo' }, s.au);
    expect(mail.client.map((m) => m.p.kind)).toEqual(['RESPONSE', 'REJECTED']);
  });

  it('10 avisos de rechazo simultáneos al mismo paquete → un solo correo (el reclamo condicional de lastRejectNoticeAt)', async () => {
    const s = await seed(['REJECTED']);
    const rs = await Promise.all(Array.from({ length: 10 }, () => notifier.notifyClient(s.pkg as any, 'REJECTED')));
    expect(rs.filter(Boolean)).toHaveLength(1);
    expect(mail.client).toHaveLength(1);
  });
});
