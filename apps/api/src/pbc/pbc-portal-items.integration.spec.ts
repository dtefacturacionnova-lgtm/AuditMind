/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { PbcPortalService } from './pbc-portal.service';
import { PbcFilesService } from './pbc-files.service';
import { PbcItemsService } from './pbc-items.service';
import { PbcEventsService } from './pbc-events.service';
import { generateToken, hashToken } from '../signatures/signature-crypto.util';

/**
 * Lo que el auditado hace con los requerimientos de su paquete, contra un Postgres REAL (docs/requerimientos-f2-diseno.md §11.1, puntos 2, 5, 7, 8 y 9, pasos P5/P6):
 * el candado de fila (`SELECT … FOR UPDATE`), los reclamos condicionales y los topes de archivos solo se prueban con transacciones de verdad concurrentes.
 * Se OMITE sola si no hay base de pruebas (como `pbc-portal.integration.spec.ts`). Requiere el esquema base + `2026-12-pbc-paquetes.sql`:
 *   COLLECTIONS_TEST_DATABASE_URL=postgresql://postgres:test@localhost:54329/cobros_test npx jest pbc-portal-items.integration
 * (paso P13 del plan; NO se ejecutó al escribirlo).
 */
const URL = process.env.COLLECTIONS_TEST_DATABASE_URL;
const suite = URL ? describe : describe.skip;
jest.setTimeout(180_000);

suite('portal PBC · requerimientos contra Postgres real', () => {
  let prisma: PrismaClient;
  let portal: PbcPortalService;
  let files: PbcFilesService;
  let items: PbcItemsService;
  const notifier: any = { notifyClient: jest.fn(), notifyTeam: jest.fn(), sendInvite: jest.fn().mockResolvedValue(false), clientNoticesEnabled: () => true };
  const storage = { removed: [] as string[], stored: new Set<string>() };
  let scanHook: (() => Promise<void>) | null = null;
  let n = 0;
  const INFO = { ip: '203.0.113.7', userAgent: 'Jest' };
  const KEY = 'clave-maestra-de-prueba-0123456789';

  beforeAll(async () => {
    const sep = (URL as string).includes('?') ? '&' : '?';
    prisma = new PrismaClient({ datasourceUrl: `${URL}${sep}connection_limit=12&pool_timeout=30` });
    await prisma.$connect();
    const config: any = { get: (k: string, d?: string) => (k === 'ENCRYPTION_KEY' ? KEY : d) };
    const email: any = { portalUrl: (t: string) => `https://app.test/portal#${t}` };
    // La cadena de defensa (tipo real, antivirus, Storage) se sustituye por dobles: aquí se prueba el candado y los topes, no el escaneo.
    const attachments: any = {
      acceptStandalone: async (file: { originalname: string; buffer: Buffer }, folder: string) => {
        if (scanHook) await scanHook();
        const id = randomUUID();
        const out = {
          id, name: file.originalname, sizeBytes: file.buffer.length, originalSha256: 'o'.repeat(64), safePath: `${folder}/${id}.pdf`, safeSha256: 's'.repeat(64),
          quarantinePath: `${folder}/quarantine/${id}.pdf`, detectedType: 'pdf',
        };
        storage.stored.add(out.safePath); storage.stored.add(out.quarantinePath);
        return out;
      },
    };
    const store: any = {
      upload: async () => undefined, download: async () => Buffer.from('%PDF-'),
      remove: async (paths: string[]) => { for (const p of paths) { storage.removed.push(p); storage.stored.delete(p); } },
    };
    const events = new PbcEventsService(prisma as any);
    files = new PbcFilesService(prisma as any, attachments, store, { scan: async () => ({ status: 'CLEAN' }) } as any, events);
    portal = new PbcPortalService(prisma as any, config, email, files, notifier, events);
    items = new PbcItemsService(prisma as any, events, notifier);
  });
  afterAll(async () => { await prisma?.$disconnect(); });
  beforeEach(() => { storage.removed.length = 0; storage.stored.clear(); notifier.notifyTeam.mockClear(); scanHook = null; });

  async function seed(itemStatuses: string[] = ['PENDING'], itemOver: Record<string, any> = {}) {
    const tag = `${Date.now().toString(36)}${(n++).toString(36)}${randomUUID().slice(0, 6)}`;
    const org = await prisma.organization.create({ data: { name: `Org ${tag}`, slug: `org-${tag}` } });
    const user = await prisma.user.create({ data: { organizationId: org.id, supabaseUserId: randomUUID(), email: `u-${tag}@t.test`, name: 'Creador', role: 'AUDITOR' } });
    const audit = await prisma.audit.create({ data: { organizationId: org.id, title: 'Auditoría de prueba', type: 'EXTERNAL' } });
    const token = generateToken();
    const pkg = await prisma.pbcRequest.create({
      data: {
        auditId: audit.id, organizationId: org.id, title: 'Paquete', description: '', requestedToEmail: 'juan@cliente.com', requestedToName: 'Juan',
        dueDate: new Date(Date.now() + 30 * 86400e3), portalTokenHash: hashToken(token), portalTokenEncrypted: 'x.y.z',
        portalTokenExpiresAt: new Date(Date.now() + 60 * 86400e3), createdById: user.id, formatVersion: 1,
      },
    });
    const sessionToken = generateToken();
    const session = await prisma.pbcPortalSession.create({
      data: { requestId: pkg.id, tokenHash: hashToken(sessionToken), expiresAt: new Date(Date.now() + 30 * 60e3), ip: INFO.ip, userAgent: INFO.userAgent },
    });
    const rows = [];
    for (let i = 0; i < itemStatuses.length; i++) {
      rows.push(await prisma.pbcItem.create({
        data: { packageId: pkg.id, position: i, title: `Ítem ${i}`, dueDate: new Date(Date.now() + 10 * 86400e3), status: itemStatuses[i] as any, createdById: user.id, ...itemOver },
      }));
    }
    const au: any = { id: user.id, organizationId: org.id, role: 'AUDITOR', email: user.email, name: user.name };
    return { org, user, au, audit, pkg, token, sessionToken, session, rows };
  }
  const pdf = (name: string) => ({ originalname: name, buffer: Buffer.alloc(200, 1) });
  const settle = (ps: Promise<unknown>[]) => Promise.allSettled(ps);

  it('25 subidas en paralelo a un ítem con tope 20 → exactamente 20 filas y los 5 archivos que no cupieron se borran de Storage (§11.1 punto 7)', async () => {
    const s = await seed(['PENDING']);
    const rs = await settle(Array.from({ length: 25 }, (_, i) => portal.uploadItemFile(s.token, s.sessionToken, s.rows[0].id, pdf(`p${i}.pdf`), INFO)));
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(20);
    expect(await prisma.pbcFile.count({ where: { requestId: s.pkg.id, itemId: s.rows[0].id } })).toBe(20);
    expect(storage.removed).toHaveLength(10); // 5 archivos × (original en cuarentena + copia limpia)
    // la bitácora quedó consecutiva, sin huecos ni repetidos, aun con 20 transacciones compitiendo
    const seqs = (await prisma.pbcPackageEvent.findMany({ where: { packageId: s.pkg.id }, orderBy: { seq: 'asc' }, select: { seq: true } })).map((e) => e.seq);
    expect(seqs).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('sesión revocada entre el escaneo y el registro → 401, el archivo no queda y se borra de Storage (§11.1 punto 8)', async () => {
    const s = await seed(['PENDING']);
    scanHook = async () => { await prisma.pbcPortalSession.update({ where: { id: s.session.id }, data: { revokedAt: new Date() } }); }; // el equipo regenera el enlace en ese instante
    await expect(portal.uploadItemFile(s.token, s.sessionToken, s.rows[0].id, pdf('a.pdf'), INFO)).rejects.toMatchObject({ status: 401 });
    expect(await prisma.pbcFile.count({ where: { requestId: s.pkg.id } })).toBe(0);
    expect(storage.removed).toHaveLength(2);
    expect(storage.stored.size).toBe(0);
  });

  it('«Terminé este paquete» dos veces en paralelo → una sola vez: un aviso CLIENT_DONE, un evento, un mensaje (§11.1 punto 9)', async () => {
    const s = await seed(['PENDING', 'SUBMITTED']);
    const rs = await settle([portal.done(s.token, s.sessionToken, 'Falta uno', INFO), portal.done(s.token, s.sessionToken, 'Falta uno', INFO), portal.done(s.token, s.sessionToken, 'Falta uno', INFO)]);
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(rs.filter((r) => r.status === 'rejected').every((r: any) => r.reason.getStatus() === 409)).toBe(true);
    expect(notifier.notifyTeam.mock.calls.filter((c: any[]) => c[1] === 'CLIENT_DONE')).toHaveLength(1);
    expect(await prisma.pbcPackageEvent.count({ where: { packageId: s.pkg.id, type: 'CLIENT_DONE' } })).toBe(1);
    expect(await prisma.pbcMessage.count({ where: { requestId: s.pkg.id, itemId: null } })).toBe(1);
    expect((await prisma.pbcRequest.findUniqueOrThrow({ where: { id: s.pkg.id } })).clientDoneAt).not.toBeNull();
  });

  it('el equipo ACEPTA un requerimiento mientras el auditado le agrega una entrega → se serializan: o se entregó antes de aceptar, o la entrega es 409; nunca archivos entregados después de aceptado (§11.1 punto 2)', async () => {
    for (let round = 0; round < 5; round++) {
      const s = await seed(['SUBMITTED']);
      await portal.uploadItemFile(s.token, s.sessionToken, s.rows[0].id, pdf('extra.pdf'), INFO);
      const [deliver, review] = await settle([
        portal.deliver(s.token, s.sessionToken, s.rows[0].id, undefined, INFO),
        items.review(s.pkg.id, { itemIds: [s.rows[0].id], decision: 'ACCEPT' }, s.au),
      ]);
      const item = await prisma.pbcItem.findUniqueOrThrow({ where: { id: s.rows[0].id } });
      const file = await prisma.pbcFile.findFirstOrThrow({ where: { requestId: s.pkg.id } });
      expect(review.status).toBe('fulfilled'); // el equipo siempre puede aceptar: el ítem estaba entregado
      expect(item.status).toBe('ACCEPTED');
      if (deliver.status === 'fulfilled') {
        expect(file.submitted).toBe(true);
        expect(item.submittedAt!.getTime()).toBeLessThanOrEqual(item.acceptedAt!.getTime()); // la entrega fue ANTES de aceptar
      } else {
        expect((deliver.reason as any).getStatus()).toBe(409);
        expect(file.submitted).toBe(false); // ya aceptado: lo que llegó tarde no entra a la entrega
      }
    }
  });

  it('la tarea de vencidas corre mientras el auditado entrega el mismo requerimiento → nunca queda vencido con la entrega de esa ronda (§11.1 punto 5)', async () => {
    for (let round = 0; round < 5; round++) {
      const s = await seed(['PENDING'], { dueDate: new Date(Date.now() - 10 * 86400e3) });
      await portal.uploadItemFile(s.token, s.sessionToken, s.rows[0].id, pdf('a.pdf'), INFO);
      await settle([
        portal.deliver(s.token, s.sessionToken, s.rows[0].id, undefined, INFO),
        items.markOverdueDue(new Date(), { scope: { packageId: s.pkg.id } }),
      ]);
      const item = await prisma.pbcItem.findUniqueOrThrow({ where: { id: s.rows[0].id } });
      expect(item.status).toBe('SUBMITTED'); // o se entregó antes de que el cron mirara, o el cron lo pasó a OVERDUE y la entrega lo pasó a SUBMITTED
      expect(item.submittedAt).not.toBeNull();
      expect((await prisma.pbcRequest.findUniqueOrThrow({ where: { id: s.pkg.id } })).status).toBe('SUBMITTED');
    }
  });

  it('un archivo de la conversación general o de un ítem de OTRO paquete no se puede colgar de un ítem ajeno: la clave foránea compuesta lo impide aun saltándose el servicio', async () => {
    const a = await seed(['PENDING']);
    const b = await seed(['PENDING']);
    await expect(prisma.pbcFile.create({
      data: {
        requestId: a.pkg.id, itemId: b.rows[0].id, originalName: 'x.pdf', detectedType: 'pdf', sizeBytes: 1, originalSha256: 'o', quarantinePath: 'q', safePath: 's', safeSha256: 's', scanStatus: 'CLEAN', uploadedByEmail: 'x@y.z',
      },
    })).rejects.toThrow();
  });
});
