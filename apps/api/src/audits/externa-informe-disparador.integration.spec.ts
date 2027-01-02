/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomUUID } from 'crypto';
import { BadRequestException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

process.env.SUPABASE_URL ??= 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'clave-de-prueba';

import { AuditIndexService } from './audit-index.service';
import { AuditsService } from './audits.service';
import { AuditTemplatesService } from '../audit-templates/audit-templates.service';
import { WorkingPapersService } from '../working-papers/working-papers.service';
import { FeesService } from '../collections/fees.service';

/**
 * Auditoría Externa · papel disparador del cierre (NIA 700), compuerta EQR y devengo — contra un Postgres REAL.
 * La plantilla «Auditoría Financiera Externa v1.0» no tenía ningún papel con `isCompletionTrigger` (solo Interna, en E-03): sin él el devengo por
 * informe nunca llegaba a 100 %, la compuerta de Revisión de Calidad del Encargo (EQR) nunca se activaba y el cierre `REVIEW → CLOSED` no la exigía.
 *
 *   COLLECTIONS_TEST_DATABASE_URL=postgresql://postgres:test@localhost:54329/cobros_test npx jest externa-informe-disparador
 */
const URL = process.env.COLLECTIONS_TEST_DATABASE_URL;
const suite = URL ? describe : describe.skip;
jest.setTimeout(120_000);

suite('Externa · papel disparador, EQR y devengo (Postgres real)', () => {
  let prisma: PrismaClient;
  let org: { id: string };
  let manager: any; let cae: any;
  let templates: AuditTemplatesService; let index: AuditIndexService; let papers: WorkingPapersService; let audits: AuditsService; let fees: FeesService;
  let externa: { id: string }; let interna: { id: string };

  beforeAll(async () => {
    const sep = (URL as string).includes('?') ? '&' : '?';
    prisma = new PrismaClient({ datasourceUrl: `${URL}${sep}connection_limit=10&pool_timeout=30` });
    await prisma.$connect();
    const tag = `${Date.now().toString(36)}${randomUUID().slice(0, 6)}`;
    org = await prisma.organization.create({ data: { name: `Externa ${tag}`, slug: `externa-${tag}`, auditModality: 'EXTERNAL' } });
    const mk = async (role: any, name: string) => {
      const u = await prisma.user.create({ data: { organizationId: org.id, supabaseUserId: randomUUID(), email: `${name}-${tag}@t.test`, name, role } });
      return { id: u.id, supabaseUserId: u.supabaseUserId, email: u.email, name: u.name, role: u.role, organizationId: org.id, aiAssistantPersonality: 'ATHENA' };
    };
    manager = await mk('AUDIT_MANAGER', 'gerente'); cae = await mk('CAE', 'cae');
    templates = new AuditTemplatesService(prisma as any, null as any);
    await templates.reseedSystemTemplates(cae); // siembra TODAS las plantillas de sistema de la organización, igual que el botón «Restaurar»
    const all = await prisma.auditTemplate.findMany({ where: { organizationId: org.id, isSystem: true }, select: { id: true, name: true } });
    externa = all.find((t) => t.name === 'Auditoría Financiera Externa v1.0')!;
    interna = all.find((t) => /Interna/i.test(t.name) && !/Gubernamental/i.test(t.name) && !/AML/i.test(t.name) && !/TI|Seguridad/i.test(t.name)) ?? all[0];
    index = new AuditIndexService(prisma as any);
    papers = new WorkingPapersService(prisma as any, null as any, null as any, null as any, null as any, null as any, null as any);
    audits = new AuditsService(prisma as any, index, null as any, null as any);
    fees = new FeesService(prisma as any);
  });
  afterAll(async () => { await prisma?.$disconnect(); });

  const newAudit = (type: any, o: any = {}) => prisma.audit.create({ data: { organizationId: org.id, title: `Auditoría ${randomUUID().slice(0, 6)}`, type, leadAuditorId: manager.id, ...o } });
  const triggers = (auditId: string) => prisma.workingPaper.findMany({ where: { auditId, isCompletionTrigger: true }, select: { code: true, title: true } });

  // ── 1) El expediente nace con su papel disparador ───────────────────────────
  it('la plantilla v1.0 armada por el expediente marca UN solo papel disparador: E-02 «Informe Final con Firma Digital del Socio»', async () => {
    const a = await newAudit('EXTERNAL_FINANCIAL', { templateId: externa.id });
    await index.scaffold(a.id, 'EXTERNAL_FINANCIAL' as any, manager.id, externa.id);
    expect(await triggers(a.id)).toEqual([{ code: 'E-02', title: 'Informe Final con Firma Digital del Socio' }]);
  });

  it('sin plantilla el expediente queda vacío, y con una plantilla que ya no existe falla sin crear papeles', async () => {
    const a = await newAudit('EXTERNAL_FINANCIAL');
    expect(await index.scaffold(a.id, 'EXTERNAL_FINANCIAL' as any, manager.id)).toMatchObject({ created: 0, failed: [] });
    await expect(index.scaffold(a.id, 'EXTERNAL_FINANCIAL' as any, manager.id, 'no-existe')).rejects.toThrow('ya no existe');
    expect(await prisma.workingPaper.count({ where: { auditId: a.id } })).toBe(0);
  });

  it('Auditoría Interna NO cambia: su disparador sigue siendo E-03 (PT-INFORME-FINAL) y es el único', async () => {
    const a = await newAudit('INTERNAL', { templateId: interna.id });
    await index.scaffold(a.id, 'INTERNAL' as any, manager.id, interna.id);
    const t = await prisma.workingPaper.findMany({ where: { auditId: a.id, isCompletionTrigger: true }, select: { code: true, paperCode: true } });
    expect(t).toEqual([{ code: 'E-03', paperCode: 'PT-INFORME-FINAL' }]);
  });

  // ── 2) Compuerta EQR + devengo ──────────────────────────────────────────────
  /** Encargo externo con honorario fijo de $1,000, auditoría con requiresEqr y su expediente armado. */
  async function engagement(requiresEqr: boolean) {
    const tag = randomUUID().slice(0, 6);
    const client = await prisma.client.create({ data: { organizationId: org.id, legalName: `Cliente ${tag} SA`, status: 'ACTIVE', createdById: cae.id } });
    const eng = await prisma.engagement.create({ data: { organizationId: org.id, clientId: client.id, fiscalYear: 2026, fiscalYearEndDate: new Date('2026-12-31'), createdById: cae.id } });
    const audit = await newAudit('EXTERNAL_FINANCIAL', { templateId: externa.id, requiresEqr, status: 'REVIEW' });
    await prisma.engagement.update({ where: { id: eng.id }, data: { auditId: audit.id, status: 'APPROVED' } });
    await prisma.auditTeam.create({ data: { auditId: audit.id, userId: manager.id, role: 'LEAD' } });
    await index.scaffold(audit.id, 'EXTERNAL_FINANCIAL' as any, manager.id, externa.id);
    await fees.setFee(eng.id, { feeType: 'FIXED', totalAmount: 1000 } as any, cae);
    const paper = await prisma.workingPaper.findFirstOrThrow({ where: { auditId: audit.id, isCompletionTrigger: true } });
    return { audit, eng, paper };
  }
  const accrual = async (engId: string) => (await fees.getFee(engId, manager) as any).accrual;
  const completeEqr = (auditId: string) => prisma.engagementQualityReview.upsert({
    where: { auditId }, create: { auditId, reviewerId: cae.id, completedById: cae.id, completedAt: new Date() }, update: { completedAt: new Date() },
  });

  it('con requiresEqr: firmar el informe y ponerlo «Aprobado» se bloquea hasta completar la EQR; después, el devengo llega a 100 %', async () => {
    const { audit, eng, paper } = await engagement(true);
    expect(await accrual(eng.id)).toMatchObject({ completionDone: false });

    await expect(papers.signOff(paper.id, 'signoff', manager)).rejects.toThrow(/Revisión de Calidad del Encargo/);
    await expect(papers.updateStatus(paper.id, { status: 'SIGNED_OFF' } as any, manager)).rejects.toBeInstanceOf(BadRequestException);
    await expect(papers.updateStatus(paper.id, { status: 'APPROVED' } as any, manager)).rejects.toBeInstanceOf(BadRequestException);
    expect((await prisma.workingPaper.findUniqueOrThrow({ where: { id: paper.id } })).status).not.toBe('SIGNED_OFF');
    expect(await accrual(eng.id)).toMatchObject({ completionDone: false });

    await completeEqr(audit.id);
    await papers.signOff(paper.id, 'signoff', manager);
    await papers.updateStatus(paper.id, { status: 'SIGNED_OFF' } as any, manager);
    expect(await accrual(eng.id)).toMatchObject({ progressPct: 100, accrued: 1000, completionDone: true, basis: 'COMPLETION' });
  });

  it('sin requiresEqr nada cambia: el informe se firma y el devengo llega a 100 % sin EQR', async () => {
    const { eng, paper } = await engagement(false);
    await papers.signOff(paper.id, 'signoff', manager);
    await papers.updateStatus(paper.id, { status: 'SIGNED_OFF' } as any, manager);
    expect(await accrual(eng.id)).toMatchObject({ progressPct: 100, accrued: 1000, completionDone: true });
  });

  it('el cambio de estado de OTRO papel no pasa por la compuerta (solo el disparador)', async () => {
    const { audit } = await engagement(true);
    const otro = await prisma.workingPaper.findFirstOrThrow({ where: { auditId: audit.id, isCompletionTrigger: false, code: 'A-01' } });
    await expect(papers.updateStatus(otro.id, { status: 'IN_PROGRESS' } as any, manager)).resolves.toMatchObject({ status: 'IN_PROGRESS' });
  });

  // ── 3) Cierre de la auditoría (PATCH /audits/:id/status) ────────────────────
  it('cerrar la auditoría externa (REVIEW → CLOSED) con requiresEqr exige la EQR completada', async () => {
    const { audit } = await engagement(true);
    await expect(audits.updateStatus(audit.id, { status: 'CLOSED' } as any, manager)).rejects.toThrow(/Revisión de Calidad del Encargo/);
    expect((await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })).status).toBe('REVIEW');
    // una EQR iniciada pero sin completar tampoco basta
    await prisma.engagementQualityReview.create({ data: { auditId: audit.id } });
    await expect(audits.updateStatus(audit.id, { status: 'CLOSED' } as any, manager)).rejects.toBeInstanceOf(BadRequestException);
    await completeEqr(audit.id);
    await expect(audits.updateStatus(audit.id, { status: 'CLOSED' } as any, manager)).resolves.toMatchObject({ status: 'CLOSED' });
  });

  it('cerrar una auditoría externa SIN requiresEqr se comporta como siempre; las demás transiciones no se tocan', async () => {
    const { audit } = await engagement(false);
    await expect(audits.updateStatus(audit.id, { status: 'IN_PROGRESS' } as any, manager)).resolves.toMatchObject({ status: 'IN_PROGRESS' });
    await prisma.audit.update({ where: { id: audit.id }, data: { status: 'REVIEW' } });
    await expect(audits.updateStatus(audit.id, { status: 'CLOSED' } as any, manager)).resolves.toMatchObject({ status: 'CLOSED' });
  });

  it('una auditoría INTERNA con requiresEqr conserva su comportamiento al cerrar (la compuerta de cierre es solo de la línea externa)', async () => {
    const a = await newAudit('INTERNAL', { requiresEqr: true, status: 'REVIEW' });
    await prisma.auditTeam.create({ data: { auditId: a.id, userId: manager.id, role: 'LEAD' } });
    await expect(audits.updateStatus(a.id, { status: 'CLOSED' } as any, manager)).resolves.toMatchObject({ status: 'CLOSED' });
  });

});
