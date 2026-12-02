/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { PbcService } from './pbc.service';
import { PbcItemsService } from './pbc-items.service';
import { PbcEventsService } from './pbc-events.service';
import { PBC_TX_OPTIONS, lockPackage } from './pbc-package-lock';
import { generateToken, hashToken } from '../signatures/signature-crypto.util';

/**
 * Paquetes e ítems del portal PBC contra un Postgres REAL (docs/requerimientos-f2-diseno.md §11.1, puntos 1, 3, 4 y 6, más el cron de vencidas): el candado de
 * fila, los reclamos condicionales, el `seq` de la bitácora y la clave foránea compuesta no se pueden probar con una base falsa.
 * Se omite sola si no hay base de pruebas (como `pbc-portal.integration.spec.ts`). Requiere el esquema base + `2026-12-pbc-paquetes.sql`:
 *   COLLECTIONS_TEST_DATABASE_URL=postgresql://postgres:test@localhost:54329/cobros_test npx jest pbc-items.integration
 * (paso P13 del plan; NO se ejecutó al escribirlo).
 */
const URL = process.env.COLLECTIONS_TEST_DATABASE_URL;
const suite = URL ? describe : describe.skip;
jest.setTimeout(120_000);

suite('paquetes e ítems del portal PBC contra Postgres real', () => {
  let prisma: PrismaClient;
  let items: PbcItemsService;
  let team: PbcService;
  let events: PbcEventsService;
  const sent: string[] = [];
  const KEY = 'clave-maestra-de-prueba-0123456789';

  beforeAll(async () => {
    const sep = (URL as string).includes('?') ? '&' : '?';
    prisma = new PrismaClient({ datasourceUrl: `${URL}${sep}connection_limit=12&pool_timeout=30` });
    await prisma.$connect();
    const config: any = { get: (k: string, d?: string) => (k === 'ENCRYPTION_KEY' ? KEY : d) };
    const email: any = { portalUrl: (t: string) => `https://app.test/portal#${t}` };
    const notifier: any = {
      notifyClient: jest.fn(async (_r: unknown, kind: string) => { sent.push(kind); return true; }),
      notifyTeam: jest.fn(), sendInvite: jest.fn().mockResolvedValue(false), clientNoticesEnabled: () => true,
    };
    events = new PbcEventsService(prisma as any);
    items = new PbcItemsService(prisma as any, events, notifier);
    team = new PbcService(prisma as any, config, email, {} as any, notifier, items, events);
  });
  afterAll(async () => { await prisma?.$disconnect(); });
  beforeEach(() => { sent.length = 0; });

  let seq = 0;
  async function seed(itemStatuses: string[] = ['SUBMITTED']) {
    const tag = `${Date.now().toString(36)}${(seq++).toString(36)}${randomUUID().slice(0, 6)}`;
    const org = await prisma.organization.create({ data: { name: `Org ${tag}`, slug: `org-${tag}` } });
    const user = await prisma.user.create({ data: { organizationId: org.id, supabaseUserId: randomUUID(), email: `u-${tag}@t.test`, name: 'Creador', role: 'AUDITOR' } });
    const audit = await prisma.audit.create({ data: { organizationId: org.id, title: 'Auditoría de prueba', type: 'EXTERNAL' } });
    const pkg = await prisma.pbcRequest.create({
      data: {
        auditId: audit.id, organizationId: org.id, title: 'Paquete', description: '', requestedToEmail: 'juan@cliente.com', requestedToName: 'Juan',
        dueDate: new Date(Date.now() + 30 * 86400e3), portalTokenHash: hashToken(generateToken()), portalTokenEncrypted: 'x.y.z',
        portalTokenExpiresAt: new Date(Date.now() + 60 * 86400e3), createdById: user.id, formatVersion: 1,
      },
    });
    const rows = [];
    for (let i = 0; i < itemStatuses.length; i++) {
      rows.push(await prisma.pbcItem.create({
        data: { packageId: pkg.id, position: i, title: `Ítem ${i}`, dueDate: new Date(Date.now() + 10 * 86400e3), status: itemStatuses[i] as any, createdById: user.id },
      }));
    }
    const au: any = { id: user.id, organizationId: org.id, role: 'AUDITOR', email: user.email, name: user.name };
    return { org, user, au, audit, pkg, rows };
  }

  it('doble clic: dos ACCEPT simultáneos del mismo ítem → uno gana, el otro 409; un evento; acceptedAt una vez', async () => {
    const { pkg, rows, au } = await seed(['SUBMITTED']);
    const rs = await Promise.allSettled([
      items.review(pkg.id, { itemIds: [rows[0].id], decision: 'ACCEPT' }, au), items.review(pkg.id, { itemIds: [rows[0].id], decision: 'ACCEPT' }, au),
    ]);
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((rs.find((r) => r.status === 'rejected') as any).reason.getStatus()).toBe(409);
    expect(await prisma.pbcPackageEvent.count({ where: { packageId: pkg.id, type: 'ITEM_ACCEPTED' } })).toBe(1);
    const item = await prisma.pbcItem.findUniqueOrThrow({ where: { id: rows[0].id } });
    expect(item.status).toBe('ACCEPTED');
    expect(item.acceptedAt).not.toBeNull();
    expect((await prisma.pbcRequest.findUniqueOrThrow({ where: { id: pkg.id } })).status).toBe('ACCEPTED');
  });

  it('rechazo masivo de 15 ítems → 1 correo, 15 mensajes, 15 eventos con seq consecutivos sin huecos', async () => {
    const { pkg, rows, au } = await seed(Array(15).fill('SUBMITTED'));
    await items.review(pkg.id, { itemIds: rows.map((r) => r.id), decision: 'REJECT', reason: 'Misma observación' }, au);
    expect(sent).toEqual(['REJECTED']);
    expect(await prisma.pbcMessage.count({ where: { requestId: pkg.id } })).toBe(15);
    const ev = await prisma.pbcPackageEvent.findMany({ where: { packageId: pkg.id, type: 'ITEM_REJECTED' }, orderBy: { seq: 'asc' } });
    expect(ev.map((e) => e.seq)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    expect((await prisma.pbcRequest.findUniqueOrThrow({ where: { id: pkg.id } })).status).toBe('REJECTED');
  });

  it('50 eventos concurrentes en el mismo paquete → seq 1..50 sin repetidos (el único (packageId, seq) no se dispara)', async () => {
    const { pkg } = await seed([]);
    await Promise.all(Array.from({ length: 50 }, (_, i) => prisma.$transaction(async (tx) => {
      await lockPackage(tx, pkg.id);
      await events.record(tx, pkg.id, { type: 'FILE_UPLOADED', actor: { kind: 'CLIENT', email: 'juan@cliente.com' }, detail: { i } });
    }, PBC_TX_OPTIONS)));
    const seqs = (await prisma.pbcPackageEvent.findMany({ where: { packageId: pkg.id }, select: { seq: true } })).map((e) => e.seq).sort((a, b) => a - b);
    expect(seqs).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });

  it('revisión masiva todo o nada: si uno no admite la decisión, ningún ítem cambia (la transacción se deshace entera)', async () => {
    const { pkg, rows, au } = await seed(['SUBMITTED', 'SUBMITTED', 'PENDING']);
    await expect(items.review(pkg.id, { itemIds: rows.map((r) => r.id), decision: 'ACCEPT' }, au)).rejects.toThrow(/No se puede/);
    expect((await prisma.pbcItem.findMany({ where: { packageId: pkg.id }, orderBy: { position: 'asc' } })).map((i) => i.status)).toEqual(['SUBMITTED', 'SUBMITTED', 'PENDING']);
    expect(await prisma.pbcPackageEvent.count({ where: { packageId: pkg.id } })).toBe(0);
  });

  it('cron de vencidas y revisión a la vez sobre el mismo paquete: quedan serializados (nunca un ítem OVERDUE con submittedAt de esa ronda)', async () => {
    const { pkg, rows, au } = await seed(['PENDING', 'SUBMITTED']);
    await prisma.pbcItem.update({ where: { id: rows[0].id }, data: { dueDate: new Date(Date.now() - 5 * 86400e3) } });
    await Promise.all([
      items.markOverdueDue(new Date(), { scope: { packageId: pkg.id } }),
      items.review(pkg.id, { itemIds: [rows[1].id], decision: 'ACCEPT' }, au),
    ]);
    const now = await prisma.pbcItem.findMany({ where: { packageId: pkg.id }, orderBy: { position: 'asc' } });
    expect(now.map((i) => i.status)).toEqual(['OVERDUE', 'ACCEPTED']);
    expect((await prisma.pbcRequest.findUniqueOrThrow({ where: { id: pkg.id } })).status).toBe('OVERDUE');
  });

  it('clave foránea compuesta: un archivo o mensaje con itemId de OTRO paquete lo rechaza la base', async () => {
    const a = await seed(['PENDING']);
    const b = await seed(['PENDING']);
    await expect(prisma.pbcFile.create({
      data: {
        requestId: a.pkg.id, itemId: b.rows[0].id, originalName: 'x.pdf', detectedType: 'pdf', sizeBytes: 1, originalSha256: 'a', quarantinePath: 'q', safePath: 's', safeSha256: 'b',
      },
    })).rejects.toThrow();
    await expect(prisma.pbcMessage.create({ data: { requestId: a.pkg.id, itemId: b.rows[0].id, senderEmail: 'x@y.z', content: 'hola' } })).rejects.toThrow();
    // y el del propio paquete sí entra
    await expect(prisma.pbcMessage.create({ data: { requestId: a.pkg.id, itemId: a.rows[0].id, senderEmail: 'x@y.z', content: 'hola' } })).resolves.toBeDefined();
  });

  it('crear un paquete con ítems es atómico y deja la bitácora desde seq 1; formatVersion 1', async () => {
    const { au, audit } = await seed([]);
    const r: any = await team.create({ auditId: audit.id, title: 'Con ítems', assignedToEmail: 'c@c.com', dueDate: '2030-01-31', items: [{ title: 'A' }, { title: 'B' }] } as any, au);
    const row = await prisma.pbcRequest.findUniqueOrThrow({ where: { id: r.id } });
    expect(row).toMatchObject({ formatVersion: 1, status: 'PENDING', eventSeq: 3 });
    expect((await prisma.pbcPackageEvent.findMany({ where: { packageId: r.id }, orderBy: { seq: 'asc' } })).map((e) => e.type)).toEqual(['PACKAGE_CREATED', 'ITEM_CREATED', 'ITEM_CREATED']);
  });

  it('borrar un ítem con archivos o mensajes lo impide el servicio y, si se saltara, la base (la clave compuesta no tiene cascada)', async () => {
    const { pkg, rows, au } = await seed(['PENDING']);
    await prisma.pbcMessage.create({ data: { requestId: pkg.id, itemId: rows[0].id, senderEmail: 'x@y.z', content: 'hola' } });
    await expect(items.deleteItem(pkg.id, rows[0].id, au)).rejects.toThrow(/sin entregar/);
    await expect(prisma.pbcItem.delete({ where: { id: rows[0].id } })).rejects.toThrow();
  });
});
