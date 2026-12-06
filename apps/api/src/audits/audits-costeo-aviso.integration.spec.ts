/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';

process.env.SUPABASE_URL ??= 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'clave-de-prueba';

import { AuditsService } from './audits.service';
import { AuditIndexService } from './audit-index.service';

/**
 * Costeo del encargo (brecha 4): (a) la opción «COST» de la tarifa pactada se muestra como «Tarifa base (sugerida)» sin cambiar su comportamiento
 * (el monto sigue siendo effectiveOverrideRate ?? suggestedBillingRate y el tipo sigue siendo COST); (b) el informe de presupuesto vs. real avisa de las
 * horas costeadas a $0 (perfil con costo/hora 0, p. ej. sin horas netas de disponibilidad) sin cambiar la fórmula del costo.
 *
 *   COLLECTIONS_TEST_DATABASE_URL=postgresql://postgres:test@localhost:54329/cobros_test npx jest audits-costeo-aviso
 */
const URL = process.env.COLLECTIONS_TEST_DATABASE_URL;
const suite = URL ? describe : describe.skip;
jest.setTimeout(120_000);

suite('Costeo · etiqueta de la tarifa base y aviso de horas a $0 (Postgres real)', () => {
  let prisma: PrismaClient;
  let org: { id: string };
  let cae: any; let manager: any; let uCero: any; let uConCosto: any; let uSinPerfil: any;
  let audits: AuditsService;
  let auditId: string; let memberId: string;
  const year = new Date().getUTCFullYear();

  beforeAll(async () => {
    const sep = (URL as string).includes('?') ? '&' : '?';
    prisma = new PrismaClient({ datasourceUrl: `${URL}${sep}connection_limit=10&pool_timeout=30` });
    await prisma.$connect();
    const tag = `${Date.now().toString(36)}${randomUUID().slice(0, 6)}`;
    org = await prisma.organization.create({ data: { name: `Costeo ${tag}`, slug: `costeo-${tag}`, auditModality: 'EXTERNAL' } });
    const mk = async (role: any, name: string) => {
      const u = await prisma.user.create({ data: { organizationId: org.id, supabaseUserId: randomUUID(), email: `${name}-${tag}@t.test`, name, role } });
      return { id: u.id, supabaseUserId: u.supabaseUserId, email: u.email, name: u.name, role: u.role, organizationId: org.id, aiAssistantPersonality: 'ATHENA' };
    };
    cae = await mk('CAE', 'cae'); manager = await mk('AUDIT_MANAGER', 'gerente');
    uCero = await mk('AUDITOR', 'cero'); uConCosto = await mk('AUDITOR', 'concosto'); uSinPerfil = await mk('AUDITOR', 'sinperfil');
    const profile = (userId: string, costRatePerHour: number, suggested = 0) => prisma.userCostProfile.create({
      data: { organizationId: org.id, userId, year, annualBaseSalary: 12000, costRatePerHour, suggestedBillingRate: suggested, saleTier1Amount: 30, saleTier1Label: 'Senior' },
    });
    await profile(uCero.id, 0, 55); // existe el perfil pero sin disponibilidad neta → costo/hora 0
    await profile(uConCosto.id, 20, 60);
    audits = new AuditsService(prisma as any, new AuditIndexService(prisma as any), null as any, null as any);
    const audit = await prisma.audit.create({ data: { organizationId: org.id, title: `Auditoría ${tag}`, type: 'EXTERNAL_FINANCIAL', leadAuditorId: manager.id } });
    auditId = audit.id;
    for (const u of [manager, uCero, uConCosto, uSinPerfil]) await prisma.auditTeam.create({ data: { auditId, userId: u.id, role: u.id === manager.id ? 'LEAD' : 'AUDITOR' } });
    memberId = (await prisma.auditTeam.findFirstOrThrow({ where: { auditId, userId: uConCosto.id } })).id;
    const hours = (userId: string, h: number) => prisma.timeEntry.create({ data: { organizationId: org.id, auditId, userId, workDate: new Date(Date.UTC(year, 0, 15)), hours: h, category: 'CLIENT_BILLABLE' } });
    await hours(uCero.id, 5); await hours(uConCosto.id, 2); await hours(uSinPerfil.id, 3);
  });
  afterAll(async () => { await prisma?.$disconnect(); });

  it('(a) la opción COST se llama «Tarifa base (sugerida)»; el tipo y el monto no cambian', async () => {
    const r = await audits.getTeamMemberRateOptions(auditId, memberId, cae);
    const cost = r.options.find((o) => o.type === 'COST')!;
    expect(cost.label).toBe('Tarifa base (sugerida)');
    expect(cost.amount).toBe(60); // suggestedBillingRate del perfil (sin override), igual que antes
    expect(r.options.map((o) => o.type)).toEqual(['COST', 'TIER1', 'TIER2', 'TIER3']);
    expect(r.options.find((o) => o.type === 'TIER1')).toMatchObject({ label: 'Senior', amount: 30 });
  });

  it('(a) elegir COST sigue congelando el mismo monto en el equipo', async () => {
    await audits.updateTeamMemberRate(auditId, memberId, { billingRateType: 'COST' } as any, cae);
    const m = await prisma.auditTeam.findUniqueOrThrow({ where: { id: memberId } });
    expect(m.billingRateType).toBe('COST');
    expect(Number(m.agreedRatePerHour)).toBe(60);
  });

  it('(b) el informe separa «sin costear» (sin perfil) de «costeadas a $0» (perfil en 0) y no cambia el costo', async () => {
    const r: any = await audits.getBudgetReport(auditId, cae);
    const by = (id: string) => r.porPersona.find((p: any) => p.userId === id);
    expect(by(uCero.id)).toMatchObject({ costoReal: 0, horasSinCostear: 0, horasCostoCero: 5 });
    expect(by(uConCosto.id)).toMatchObject({ costoReal: 40, horasSinCostear: 0, horasCostoCero: 0 }); // 2 h × $20
    expect(by(uSinPerfil.id)).toMatchObject({ costoReal: null, horasSinCostear: 3, horasCostoCero: 0 });
    expect(r.costoTotal).toBe(40); // la fórmula no cambió: lo de $0 suma $0
  });

  it('(b) quien no es de dirección no recibe ningún dato de costos', async () => {
    const r: any = await audits.getBudgetReport(auditId, manager);
    for (const p of r.porPersona) {
      expect(p).not.toHaveProperty('horasCostoCero');
      expect(p).not.toHaveProperty('costoReal');
    }
  });
});
