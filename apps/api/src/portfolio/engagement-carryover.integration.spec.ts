/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';

process.env.SUPABASE_URL ??= 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'clave-de-prueba';

import { ClientsService } from './clients.service';
import { AcceptanceService } from './acceptance.service';
import { ProposalsService } from './proposals.service';
import { EngagementLettersService } from './engagement-letters.service';
import { EngagementsService } from './engagements.service';
import { AuditIndexService } from '../audits/audit-index.service';
import { AuditFoldersService } from '../audit-folders/audit-folders.service';
import { IndexTemplatesService } from '../index-templates/index-templates.service';
import { AuditTemplatesService } from '../audit-templates/audit-templates.service';
import { FeesService } from '../collections/fees.service';
import * as carryover from './engagement-carryover.util';
import { matchTeamMembers, normalizeName } from './engagement-carryover.util';

/**
 * Aprobar un encargo traslada lo pactado en la propuesta (brecha 2): el equipo propuesto → AuditTeam con sus horas presupuestadas, y el honorario → EngagementFee
 * (de donde lo leen el devengo y la rentabilidad). Contra un Postgres REAL. La materialidad NO se traslada.
 *
 *   COLLECTIONS_TEST_DATABASE_URL=postgresql://postgres:test@localhost:54329/cobros_test npx jest engagement-carryover
 */
const URL = process.env.COLLECTIONS_TEST_DATABASE_URL;
const suite = URL ? describe : describe.skip;
jest.setTimeout(180_000);

describe('matchTeamMembers (función pura)', () => {
  const users = [
    { id: 'u1', name: 'Ana Portillo' }, { id: 'u2', name: 'Luis Pérez' },
    { id: 'u3', name: 'Carlos Gómez' }, { id: 'u4', name: 'carlos gomez' },
  ];
  it('casa sin tildes, mayúsculas ni espacios de más', () => {
    expect(normalizeName('  LUIS   PEREZ ')).toBe('luis perez');
    const m = matchTeamMembers([{ name: ' ANA  portillo ', hours: 10 }, { name: 'Luis Perez', hours: 5.5 }], users);
    expect([...m.members]).toEqual([['u1', 10], ['u2', 5.5]]);
    expect(m.unmatched).toEqual([]);
  });
  it('separa los que no casan y los ambiguos (no adivina), e ignora basura', () => {
    const m = matchTeamMembers([{ name: 'Persona X', hours: 3 }, { name: 'Carlos Gomez' }, { name: '' }, { hours: 9 }, null, 'texto'], users);
    expect(m.unmatched).toEqual(['Persona X']);
    expect(m.ambiguous).toEqual(['Carlos Gomez']);
    expect(m.members.size).toBe(0);
  });
  it('suma las horas si la misma persona aparece dos veces; sin horas o negativas = null', () => {
    const m = matchTeamMembers([{ name: 'Ana Portillo', hours: 10 }, { name: 'ana portillo', hours: 2.5 }, { name: 'Luis Pérez', hours: -4 }], users);
    expect(m.members.get('u1')).toBe(12.5);
    expect(m.members.get('u2')).toBeNull();
  });
  it('teamJson que no es lista → nada', () => {
    expect(matchTeamMembers(null, users).members.size).toBe(0);
    expect(matchTeamMembers({ a: 1 }, users).members.size).toBe(0);
  });
});

suite('Aprobar encargo · traslado de equipo y honorario de la propuesta (Postgres real)', () => {
  let prisma: PrismaClient;
  let org: { id: string };
  let manager: any; let cae: any; let ana: any; let luis: any;
  let clients: ClientsService; let acceptance: AcceptanceService; let proposals: ProposalsService; let letters: EngagementLettersService;
  let engagements: EngagementsService; let fees: FeesService;
  const year = new Date().getFullYear();

  beforeAll(async () => {
    const sep = (URL as string).includes('?') ? '&' : '?';
    prisma = new PrismaClient({ datasourceUrl: `${URL}${sep}connection_limit=10&pool_timeout=30` });
    await prisma.$connect();
    const tag = `${Date.now().toString(36)}${randomUUID().slice(0, 6)}`;
    org = await prisma.organization.create({ data: { name: `Traslado ${tag}`, slug: `traslado-${tag}`, auditModality: 'EXTERNAL' } });
    const mk = async (role: any, name: string, active = true) => {
      const u = await prisma.user.create({ data: { organizationId: org.id, supabaseUserId: randomUUID(), email: `${randomUUID().slice(0, 8)}-${tag}@t.test`, name, role, active } });
      return { id: u.id, supabaseUserId: u.supabaseUserId, email: u.email, name: u.name, role: u.role, organizationId: org.id, aiAssistantPersonality: 'ATHENA' };
    };
    manager = await mk('AUDIT_MANAGER', 'Marta Gerente'); cae = await mk('CAE', 'Cecilia Cae');
    ana = await mk('AUDITOR', 'Ana Portillo'); luis = await mk('AUDITOR', 'Luis Pérez');
    await mk('AUDITOR', 'Carlos Gómez'); await mk('AUDITOR', 'carlos gomez'); // ambiguos
    await mk('AUDITOR', 'Sofía Inactiva', false);
    const folders = new AuditFoldersService(prisma as any, new IndexTemplatesService(prisma as any));
    await new AuditTemplatesService(prisma as any, folders).reseedSystemTemplates(cae);
    const index = new AuditIndexService(prisma as any);
    clients = new ClientsService(prisma as any);
    acceptance = new AcceptanceService(prisma as any, clients, { runCaats: async () => ({ findings: [], total_screened: 1, matches_found: 0 }) } as any);
    proposals = new ProposalsService(prisma as any, { get: () => '' } as any, clients);
    letters = new EngagementLettersService(prisma as any, { revokeActiveForTarget: async () => undefined } as any);
    engagements = new EngagementsService(prisma as any, clients, index, folders);
    fees = new FeesService(prisma as any);
  });
  afterAll(async () => { await prisma?.$disconnect(); });

  const checklist = [
    { key: 'PREDECESSOR', item: 'x', status: 'NOT_APPLICABLE', comment: 'Cliente nuevo sin auditor predecesor: lo audita el despacho por primera vez.' },
    { key: 'CONFLICTS', item: 'x', status: 'DONE', comment: 'Se revisaron el socio, el equipo y sus familiares: sin conflictos.' },
    { key: 'PRIOR_SERVICES', item: 'x', status: 'DONE', comment: 'El despacho no presta otros servicios al cliente.' },
  ];
  const greens = {
    independenceStatus: 'GREEN', competenceStatus: 'GREEN', integrityStatus: 'GREEN', riskStatus: 'GREEN', sanctionsStatus: 'GREEN',
    sanctionsNotes: 'El despacho no es sujeto obligado para este cliente.', checklist, overallJustification: 'Sin amenazas a la independencia ni a la integridad.',
  } as any;
  async function draft(prop: Record<string, any> = {}) {
    const c: any = await clients.create({ legalName: `Cliente ${randomUUID().slice(0, 6)} SA` } as any, manager);
    const check = await acceptance.startAcceptance(c.id, manager);
    await acceptance.decide(check.id, greens, manager);
    const p: any = await proposals.create({ clientId: c.id, fiscalPeriodEnd: `${year}-12-31`, ...prop } as any, manager);
    await proposals.send(p.id, manager); await proposals.accept(p.id, manager);
    const l: any = await letters.create({ proposalId: p.id, reportingFramework: 'NIIF_PYMES' } as any, manager);
    await letters.sign(l.id, { signedByClientName: 'Lic. Representante', signedByClientRole: 'Representante legal' } as any, manager);
    const eng: any = await engagements.create({ clientId: c.id, fiscalYear: year, fiscalYearEndDate: `${year}-12-31` } as any, manager);
    return { eng, proposalId: p.id as string, clientId: c.id as string };
  }
  const team = (auditId: string) => prisma.auditTeam.findMany({ where: { auditId }, orderBy: { assignedAt: 'asc' } });

  it('propuesta de 3 personas + honorario: el equipo, las horas y el honorario pasan a la auditoría', async () => {
    const { eng, proposalId } = await draft({
      feeAmount: 12500.5,
      teamJson: [
        { name: 'Marta Gerente', role: 'Socio de encargo', hours: 40 }, // es el responsable (LEAD)
        { name: ' ANA portillo ', role: 'Senior', hours: 120 },
        { name: 'Luis Perez', role: 'Junior', hours: 80.5 },
      ],
    });
    const approved: any = await engagements.approve(eng.id, manager);

    const members = await team(approved.auditId);
    expect(members).toHaveLength(3);
    const by = (id: string) => members.find((m) => m.userId === id)!;
    expect(by(manager.id)).toMatchObject({ role: 'LEAD', budgetedHours: 40 }); // sigue LEAD, con sus horas
    expect(by(ana.id)).toMatchObject({ role: 'AUDITOR', budgetedHours: 120, billingRateType: 'COST' });
    expect(by(luis.id)).toMatchObject({ role: 'AUDITOR', budgetedHours: 80.5, billingRateType: 'COST' });
    expect(by(ana.id).agreedRatePerHour).toBeNull(); // la propuesta no trae tarifa: no se inventa
    // las horas por persona suman las horas estimadas de la auditoría
    expect((await prisma.audit.findUniqueOrThrow({ where: { id: approved.auditId } })).estimatedHours).toBe(240.5);

    const fee = await prisma.engagementFee.findUniqueOrThrow({ where: { engagementId: eng.id } });
    expect(fee).toMatchObject({ feeType: 'FIXED', source: 'PROPOSAL', proposalId, organizationId: org.id, createdById: manager.id });
    expect(Number(fee.totalAmount)).toBe(12500.5);
    expect((await fees.getFee(eng.id, manager) as any).fee).toMatchObject({ totalAmount: 12500.5, source: 'PROPOSAL' });
    expect(await prisma.collectionLog.count({ where: { entityType: 'ENGAGEMENT_FEE', entityId: fee.id, action: 'FEE_SET' } })).toBe(1);

    expect(approved.carryOver).toMatchObject({ teamCreated: 2, teamUnmatched: [], teamAmbiguous: [], fee: 'CREATED', feeSkippedReason: null });
  });

  it('IVA: el honorario se traslada tal cual porque la propuesta es NETA; la carta NIA 210 lo dice («más los impuestos que correspondan»)', async () => {
    const { eng, proposalId } = await draft({ feeAmount: 10000 });
    const letter = await prisma.engagementLetter.findFirstOrThrow({ where: { proposalId } });
    expect(letter.content).toContain('USD 10,000.00, más los impuestos que correspondan'); // el mismo monto que se traslada, antes de impuestos
    await engagements.approve(eng.id, manager);
    const fee = await prisma.engagementFee.findUniqueOrThrow({ where: { engagementId: eng.id } });
    expect(Number(fee.totalAmount)).toBe(10000); // sin dividir entre 1.13: el IVA vive en cada factura, no en el honorario
  });

  it('la materialidad NO se traslada', async () => {
    const { eng } = await draft({ feeAmount: 5000, teamJson: [{ name: 'Ana Portillo', hours: 10 }] });
    const approved: any = await engagements.approve(eng.id, manager);
    const audit = await prisma.audit.findUniqueOrThrow({ where: { id: approved.auditId } });
    expect(audit.materiality).toBeNull();
  });

  it('nombres sin usuario, ambiguos o inactivos NO se crean y se avisan; la aprobación sigue y el resto pasa', async () => {
    const { eng } = await draft({
      feeAmount: 3000,
      teamJson: [{ name: 'Luis Pérez', hours: 20 }, { name: 'Persona Inexistente', hours: 30 }, { name: 'Carlos Gómez', hours: 8 }, { name: 'Sofía Inactiva', hours: 9 }],
    });
    const approved: any = await engagements.approve(eng.id, manager);
    expect(approved.status).toBe('APPROVED');
    const members = await team(approved.auditId);
    expect(members.map((m) => m.userId).sort()).toEqual([manager.id, luis.id].sort());
    expect(approved.carryOver.teamUnmatched.sort()).toEqual(['Persona Inexistente', 'Sofía Inactiva']);
    expect(approved.carryOver.teamAmbiguous).toEqual(['Carlos Gómez']);
    // las horas de la propuesta siguen siendo las estimadas de la auditoría (suma de TODO lo propuesto, como antes)
    expect((await prisma.audit.findUniqueOrThrow({ where: { id: approved.auditId } })).estimatedHours).toBe(67);
  });

  it('sin equipo ni honorario en la propuesta: nada cambia (solo el LEAD, sin EngagementFee)', async () => {
    const { eng } = await draft();
    const approved: any = await engagements.approve(eng.id, manager);
    expect(await team(approved.auditId)).toHaveLength(1);
    expect(await prisma.engagementFee.count({ where: { engagementId: eng.id } })).toBe(0);
    expect(approved.carryOver).toMatchObject({ teamCreated: 0, fee: 'SKIPPED', feeSkippedReason: 'La propuesta no tiene honorario.' });
  });

  it('propuesta en otra moneda: no se crea el honorario y se avisa', async () => {
    const { eng } = await draft({ feeAmount: 900, feeCurrency: 'EUR' });
    const approved: any = await engagements.approve(eng.id, manager);
    expect(await prisma.engagementFee.count({ where: { engagementId: eng.id } })).toBe(0);
    expect(approved.carryOver.feeSkippedReason).toMatch(/EUR/);
  });

  it('si la propuesta ya respalda el honorario de otro encargo, no se duplica (índice único) y se avisa', async () => {
    const { eng, proposalId, clientId } = await draft({ feeAmount: 4000 });
    const other = await prisma.engagement.create({ data: { organizationId: org.id, clientId, fiscalYear: year - 1, fiscalYearEndDate: new Date(`${year - 1}-12-31`), createdById: cae.id, status: 'APPROVED' } });
    await prisma.engagementFee.create({ data: { organizationId: org.id, engagementId: other.id, feeType: 'FIXED', totalAmount: 4000, source: 'PROPOSAL', proposalId, createdById: cae.id } });
    const approved: any = await engagements.approve(eng.id, manager);
    expect(approved.status).toBe('APPROVED');
    expect(await prisma.engagementFee.count({ where: { engagementId: eng.id } })).toBe(0);
    expect(approved.carryOver.feeSkippedReason).toMatch(/ya se us/);
  });

  it('organización de auditoría interna: no maneja honorarios, no se crea', async () => {
    const { eng } = await draft({ feeAmount: 7000 });
    await prisma.organization.update({ where: { id: org.id }, data: { auditModality: 'INTERNAL' } });
    try {
      const approved: any = await engagements.approve(eng.id, manager);
      expect(await prisma.engagementFee.count({ where: { engagementId: eng.id } })).toBe(0);
      expect(approved.carryOver.feeSkippedReason).toMatch(/interna/);
    } finally {
      await prisma.organization.update({ where: { id: org.id }, data: { auditModality: 'EXTERNAL' } });
    }
  });

  it('es atómico: si falla el traslado, el encargo sigue en borrador y no queda auditoría huérfana', async () => {
    const { eng } = await draft({ feeAmount: 2000, teamJson: [{ name: 'Ana Portillo', hours: 5 }] });
    const auditsBefore = await prisma.audit.count({ where: { organizationId: org.id } });
    const spy = jest.spyOn(carryover, 'carryOverProposal').mockRejectedValueOnce(new Error('falla simulada'));
    await expect(engagements.approve(eng.id, manager)).rejects.toThrow('falla simulada');
    spy.mockRestore();
    const after = await prisma.engagement.findUniqueOrThrow({ where: { id: eng.id } });
    expect(after.status).toBe('DRAFT');
    expect(after.auditId).toBeNull();
    expect(await prisma.audit.count({ where: { organizationId: org.id } })).toBe(auditsBefore);
    expect(await prisma.engagementFee.count({ where: { engagementId: eng.id } })).toBe(0);
    // y se puede aprobar después, con todo el traslado
    const approved: any = await engagements.approve(eng.id, manager);
    expect(approved.carryOver).toMatchObject({ teamCreated: 1, fee: 'CREATED' });
  });
});
