/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

process.env.SUPABASE_URL ??= 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'clave-de-prueba';

import { ClientsService } from './clients.service';
import { AcceptanceService } from './acceptance.service';
import { ProposalsService } from './proposals.service';
import { EngagementLettersService } from './engagement-letters.service';
import { EngagementsService } from './engagements.service';
import { AuditsService } from '../audits/audits.service';
import { AuditIndexService } from '../audits/audit-index.service';
import { AuditFoldersService } from '../audit-folders/audit-folders.service';
import { IndexTemplatesService } from '../index-templates/index-templates.service';
import { AuditTemplatesService } from '../audit-templates/audit-templates.service';
import { SCAFFOLD_STALE_MS } from '../audits/expediente-scaffold';

/**
 * El armado del expediente al aprobar un encargo ya no falla en silencio (brecha 3): queda en `Audit.scaffoldStatus` (PENDING → OK | FAILED con el motivo),
 * y «Reintentar armado» lo repite sin duplicar papeles ni vínculos. Contra un Postgres REAL.
 *
 *   COLLECTIONS_TEST_DATABASE_URL=postgresql://postgres:test@localhost:54329/cobros_test npx jest engagement-scaffold
 */
const URL = process.env.COLLECTIONS_TEST_DATABASE_URL;
const suite = URL ? describe : describe.skip;
jest.setTimeout(180_000);

suite('Encargo · armado del expediente con estado y reintento (Postgres real)', () => {
  let prisma: PrismaClient;
  let org: { id: string };
  let manager: any; let cae: any; let auditor: any;
  let clients: ClientsService; let acceptance: AcceptanceService; let proposals: ProposalsService; let letters: EngagementLettersService;
  let engagements: EngagementsService; let audits: AuditsService; let index: AuditIndexService;
  const year = new Date().getFullYear();

  beforeAll(async () => {
    const sep = (URL as string).includes('?') ? '&' : '?';
    prisma = new PrismaClient({ datasourceUrl: `${URL}${sep}connection_limit=10&pool_timeout=30` });
    await prisma.$connect();
    const tag = `${Date.now().toString(36)}${randomUUID().slice(0, 6)}`;
    org = await prisma.organization.create({ data: { name: `Armado ${tag}`, slug: `armado-${tag}` } });
    const mk = async (role: any, name: string) => {
      const u = await prisma.user.create({ data: { organizationId: org.id, supabaseUserId: randomUUID(), email: `${name}-${tag}@t.test`, name, role } });
      return { id: u.id, supabaseUserId: u.supabaseUserId, email: u.email, name: u.name, role: u.role, organizationId: org.id, aiAssistantPersonality: 'ATHENA' };
    };
    manager = await mk('AUDIT_MANAGER', 'gerente'); cae = await mk('CAE', 'cae'); auditor = await mk('AUDITOR', 'auditor');
    const folders = new AuditFoldersService(prisma as any, new IndexTemplatesService(prisma as any));
    await new AuditTemplatesService(prisma as any, folders).reseedSystemTemplates(cae); // plantillas de sistema reales de la organización
    index = new AuditIndexService(prisma as any);
    clients = new ClientsService(prisma as any);
    acceptance = new AcceptanceService(prisma as any, clients, { runCaats: async () => ({ findings: [], total_screened: 1, matches_found: 0 }) } as any);
    proposals = new ProposalsService(prisma as any, { get: () => '' } as any, clients);
    letters = new EngagementLettersService(prisma as any, { revokeActiveForTarget: async () => undefined } as any);
    engagements = new EngagementsService(prisma as any, clients, index, folders);
    audits = new AuditsService(prisma as any, index, null as any, folders);
  });
  afterAll(async () => { await prisma?.$disconnect(); });
  afterEach(() => jest.restoreAllMocks());

  const resolvedChecklist = [
    { key: 'PREDECESSOR', item: 'x', status: 'NOT_APPLICABLE', comment: 'Cliente nuevo sin auditor predecesor: lo audita el despacho por primera vez.' },
    { key: 'CONFLICTS', item: 'x', status: 'DONE', comment: 'Se revisaron el socio, el equipo y sus familiares: sin conflictos.' },
    { key: 'PRIOR_SERVICES', item: 'x', status: 'DONE', comment: 'El despacho no presta otros servicios al cliente.' },
  ];
  const greens = {
    independenceStatus: 'GREEN', competenceStatus: 'GREEN', integrityStatus: 'GREEN', riskStatus: 'GREEN', sanctionsStatus: 'GREEN',
    sanctionsNotes: 'El despacho no es sujeto obligado para este cliente.', checklist: resolvedChecklist,
    overallJustification: 'Sin amenazas a la independencia ni a la integridad.',
  } as any;
  /** Encargo en borrador con todo lo previo resuelto (aceptación, propuesta aceptada, carta firmada). */
  async function draft() {
    const c: any = await clients.create({ legalName: `Cliente ${randomUUID().slice(0, 6)} SA` } as any, manager);
    const check = await acceptance.startAcceptance(c.id, manager);
    await acceptance.decide(check.id, greens, manager);
    const p: any = await proposals.create({ clientId: c.id, feeAmount: 12500.5, fiscalPeriodEnd: `${year}-12-31` } as any, manager);
    await proposals.send(p.id, manager); await proposals.accept(p.id, manager);
    const l: any = await letters.create({ proposalId: p.id, reportingFramework: 'NIIF_PYMES' } as any, manager);
    await letters.sign(l.id, { signedByClientName: 'Lic. Representante', signedByClientRole: 'Representante legal' } as any, manager);
    return engagements.create({ clientId: c.id, fiscalYear: year, fiscalYearEndDate: `${year}-12-31` } as any, manager) as Promise<any>;
  }
  /** El armado corre en segundo plano: se espera a que salga de PENDING. */
  async function settled(auditId: string) {
    for (let i = 0; i < 300; i++) {
      const a = await prisma.audit.findUniqueOrThrow({ where: { id: auditId } });
      if (a.scaffoldStatus !== 'PENDING') return a;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error('El armado no terminó');
  }
  const codes = async (auditId: string) => (await prisma.workingPaper.findMany({ where: { auditId }, select: { code: true } })).map((p) => p.code);
  const linkCount = async (auditId: string) => prisma.paperLink.count({ where: { source: { auditId } } });

  it('aprobar deja la auditoría «armando» y termina en OK con el expediente completo', async () => {
    const eng = await draft();
    const approved: any = await engagements.approve(eng.id, manager);
    expect(approved.audit.scaffoldStatus).toBe('PENDING'); // lo ve el encargo desde el primer momento
    const audit = await settled(approved.auditId);
    expect(audit.scaffoldStatus).toBe('OK');
    expect(audit.scaffoldError).toBeNull();
    expect((await codes(approved.auditId)).length).toBeGreaterThan(40);
    expect(await prisma.auditPhase.count({ where: { auditId: approved.auditId } })).toBeGreaterThan(0);
  });

  it('un fallo del armado queda en FAILED con el motivo (no solo en el log) y el encargo sigue APROBADO', async () => {
    const real = (index as any)._createOnePaper.bind(index);
    jest.spyOn(index as any, '_createOnePaper').mockImplementation(async (...[auditId, def, by]: any[]) => {
      if (def.code === 'C-05' || def.code === 'E-02') throw new Error('falla simulada');
      return real(auditId, def, by);
    });
    const eng = await draft();
    const approved: any = await engagements.approve(eng.id, manager);
    const audit = await settled(approved.auditId);
    expect(audit.scaffoldStatus).toBe('FAILED');
    expect(audit.scaffoldError).toMatch(/2 papel\(es\).*C-05.*E-02/);
    expect((await prisma.engagement.findUniqueOrThrow({ where: { id: eng.id } })).status).toBe('APPROVED');
    expect(await codes(approved.auditId)).not.toContain('C-05');
  });

  it('un error que escapa del armado (excepción) también queda en FAILED', async () => {
    jest.spyOn(index, 'scaffold').mockRejectedValue(new Error('la base se cayó'));
    const approved: any = await engagements.approve((await draft()).id, manager);
    const audit = await settled(approved.auditId);
    expect(audit).toMatchObject({ scaffoldStatus: 'FAILED', scaffoldError: 'la base se cayó' });
  });

  it('«Reintentar armado» completa lo que faltaba SIN duplicar papeles ni vínculos, y queda en OK', async () => {
    const real = (index as any)._createOnePaper.bind(index);
    const spy = jest.spyOn(index as any, '_createOnePaper').mockImplementation(async (...[auditId, def, by]: any[]) => {
      if (def.code === 'C-05') throw new Error('falla simulada');
      return real(auditId, def, by);
    });
    const approved: any = await engagements.approve((await draft()).id, manager);
    expect((await settled(approved.auditId)).scaffoldStatus).toBe('FAILED');
    const before = await codes(approved.auditId);
    const linksBefore = await linkCount(approved.auditId);
    expect(before).not.toContain('C-05');

    spy.mockRestore(); // la causa desapareció
    const res = await audits.retryScaffold(approved.auditId, manager);
    expect(res).toMatchObject({ scaffoldStatus: 'OK', scaffoldError: null });

    const after = await codes(approved.auditId);
    expect(after).toContain('C-05');
    expect(after.length).toBe(before.length + 1);
    expect(new Set(after).size).toBe(after.length); // ningún código repetido
    expect(await linkCount(approved.auditId)).toBeGreaterThanOrEqual(linksBefore);
    expect(new Set((await prisma.paperLink.findMany({ where: { source: { auditId: approved.auditId } } })).map((l) => `${l.sourceId}|${l.targetId}|${l.sourceField}|${l.targetField}`)).size)
      .toBe(await linkCount(approved.auditId)); // ningún vínculo repetido
    const stored = await prisma.audit.findUniqueOrThrow({ where: { id: approved.auditId } });
    expect(stored).toMatchObject({ scaffoldStatus: 'OK', scaffoldError: null });
    // estructura de carpetas: una sola vez
    const phases = await prisma.auditPhase.count({ where: { auditId: approved.auditId } });
    await audits.retryScaffold(approved.auditId, manager).catch(() => undefined);
    expect(await prisma.auditPhase.count({ where: { auditId: approved.auditId } })).toBe(phases);
  });

  it('reintentar con el armado ya OK, o mientras se está armando, se rechaza; un armado PENDING caído hace más de 10 min sí se puede reintentar', async () => {
    const approved: any = await engagements.approve((await draft()).id, manager);
    await settled(approved.auditId);
    await expect(audits.retryScaffold(approved.auditId, manager)).rejects.toBeInstanceOf(BadRequestException); // OK: nada que reintentar

    await prisma.audit.update({ where: { id: approved.auditId }, data: { scaffoldStatus: 'PENDING', scaffoldAt: new Date() } });
    await expect(audits.retryScaffold(approved.auditId, manager)).rejects.toBeInstanceOf(ConflictException); // en curso

    await prisma.audit.update({ where: { id: approved.auditId }, data: { scaffoldStatus: 'PENDING', scaffoldAt: new Date(Date.now() - SCAFFOLD_STALE_MS - 60_000) } });
    await expect(audits.retryScaffold(approved.auditId, manager)).resolves.toMatchObject({ scaffoldStatus: 'OK' }); // caído
  });

  it('dos reintentos simultáneos: uno gana y el otro recibe 409 (reclamo atómico)', async () => {
    const real = (index as any)._createOnePaper.bind(index);
    const spy = jest.spyOn(index as any, '_createOnePaper').mockImplementation(async (...[a, d, b]: any[]) => { if (d.code === 'C-05') throw new Error('x'); return real(a, d, b); });
    const approved: any = await engagements.approve((await draft()).id, manager);
    await settled(approved.auditId);
    spy.mockRestore();
    const [r1, r2] = await Promise.allSettled([audits.retryScaffold(approved.auditId, manager), audits.retryScaffold(approved.auditId, manager)]);
    expect([r1.status, r2.status].sort()).toEqual(['fulfilled', 'rejected']);
    const codesNow = await codes(approved.auditId);
    expect(new Set(codesNow).size).toBe(codesNow.length);
  });

  it('crear una auditoría directamente también registra el estado del armado (OK) y su fallo (FAILED)', async () => {
    const unit = await prisma.auditEntity.create({ data: { organizationId: org.id, name: `Unidad ${randomUUID().slice(0, 5)}`, category: 'DEPARTMENT' as any } as any });
    const a: any = await audits.create({ title: 'Directa', type: 'INTERNAL', auditableUnitId: unit.id } as any, manager);
    expect((await settled(a.id)).scaffoldStatus).toBe('OK');
    jest.spyOn(index, 'scaffold').mockRejectedValue(new Error('boom'));
    const b: any = await audits.create({ title: 'Directa 2', type: 'INTERNAL', auditableUnitId: unit.id } as any, manager);
    expect(await settled(b.id)).toMatchObject({ scaffoldStatus: 'FAILED', scaffoldError: 'boom' });
  });

  it('las auditorías que ya existían quedan en OK (el SQL no inventa fallos)', async () => {
    const a = await prisma.audit.create({ data: { organizationId: org.id, title: 'Antigua', type: 'INTERNAL', leadAuditorId: manager.id } });
    expect(a).toMatchObject({ scaffoldStatus: 'OK', scaffoldError: null, scaffoldAt: null });
    void auditor;
  });
});
