/* eslint-disable @typescript-eslint/no-explicit-any */
process.env.SUPABASE_URL ??= 'http://localhost:54321'; // el constructor de AuditsService crea un cliente de Supabase
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'clave-de-prueba';

// eslint-disable-next-line import/first
import { AuditsService } from '../audits.service';
// eslint-disable-next-line import/first
import { AuditVisitsService } from './audit-visits.service';
// eslint-disable-next-line import/first
import { VISIT_AUDIT_TYPES } from './visit-workflow';

/**
 * Paso 5 de visitas — REGRESIÓN: un encargo SIN visitas se comporta exactamente como antes de que existieran (docs/visitas-auditoria-financiera-propuesta.md §8.3 y §8.6).
 * Sin base de datos: un «prisma» de mentira que anota cada escritura. Las pruebas de integración con Postgres real están en audit-visits.service.integration.spec.ts.
 */
const user = (role = 'AUDIT_MANAGER', organizationId = 'org1') => ({ id: 'u1', role, organizationId } as any);
const WRITES = ['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany'];

/** Prisma de mentira: lecturas devuelven lo configurado (por defecto, nada) y CUALQUIER escritura o consulta cruda se anota. */
function fakePrisma(audit: any = { id: 'aud1', type: VISIT_AUDIT_TYPES[0], isInvestigationMode: false }) {
  const writes: string[] = [];
  const reads: string[] = [];
  const model = (name: string) => new Proxy({}, {
    get: (_t, method: string) => async (args?: any) => {
      if (WRITES.includes(method)) { writes.push(`${name}.${method}`); return { id: 'nuevo' }; }
      reads.push(`${name}.${method}`);
      if (name === 'audit' && (method === 'findFirst' || method === 'findUnique')) return args?.where?.id === audit.id ? audit : null;
      if (method === 'findMany') return [];
      return null;
    },
  });
  const prisma: any = new Proxy({}, {
    get: (_t, name: string) => {
      if (name === '$transaction') return async (fn: any) => (typeof fn === 'function' ? fn(prisma) : Promise.all(fn));
      if (name === '$executeRaw' || name === '$queryRaw' || name === '$executeRawUnsafe') return async () => { writes.push(name); return 0; };
      return model(name);
    },
  });
  return { prisma, writes, reads };
}

describe('encargo sin visitas: leer no escribe nada', () => {
  it('listar dice que no hay visitas y que el tipo de encargo las admite, sin crear ni cambiar nada', async () => {
    const { prisma, writes } = fakePrisma();
    const r: any = await new AuditVisitsService(prisma).list('aud1', user());
    expect(r).toMatchObject({ auditId: 'aud1', enabled: false, supported: true, visits: [], analysisBase: null });
    expect(writes).toEqual([]);
  });

  it('un encargo de otro tipo (interno) no admite visitas: la pantalla no muestra la pestaña', async () => {
    const { prisma, writes } = fakePrisma({ id: 'aud1', type: 'INTERNAL', isInvestigationMode: false });
    const r: any = await new AuditVisitsService(prisma).list('aud1', user());
    expect(r).toMatchObject({ enabled: false, supported: false, visits: [] });
    expect(writes).toEqual([]);
  });

  it('comparar, ver el puente y listar destinos sin visitas explican qué falta y no escriben', async () => {
    const { prisma, writes } = fakePrisma();
    const svc = new AuditVisitsService(prisma);
    await expect(svc.compare('aud1', 'PLANNING', 'INTERIM', user())).rejects.toThrow();
    await expect(svc.bridge('aud1', undefined, user())).rejects.toThrow();
    await svc.bridgeTargets('aud1', user()).catch(() => undefined);
    expect(writes).toEqual([]);
  });

  it('CONTROL: el detector sí ve una escritura (activar visitas crea registros)', async () => {
    const { prisma, writes } = fakePrisma();
    await new AuditVisitsService(prisma)
      .enable('aud1', { planning: '2026-03-31', interim: '2026-09-30', final: '2026-12-31' } as any, user())
      .catch(() => undefined);
    expect(writes.length).toBeGreaterThan(0);
  });
});

describe('importar el balance de B-00 como siempre (sin visita)', () => {
  const accounts = [
    { code: '1101', name: 'Caja', debit: 1000, credit: 0, balance: 1000 },
    { code: '3101', name: 'Capital', debit: 0, credit: 1000, balance: -1000 },
  ];

  function setup() {
    let created: any = null;
    const prisma: any = {
      audit: { findFirst: async () => ({ id: 'aud1', organizationId: 'org1', isInvestigationMode: false }) },
      trialBalance: { create: async (a: any) => { created = a; return { id: 'tb1', ...a.data }; } },
    };
    const svc = new AuditsService(prisma, {} as any, {} as any, {} as any);
    // findOne valida acceso y organización: aquí basta con que no falle.
    jest.spyOn(svc, 'findOne').mockResolvedValue({ id: 'aud1' } as any);
    return { svc, get created() { return created; } };
  }

  it('guarda exactamente los mismos campos de siempre: SIN visitId ni asOfDate (queda ligado a ninguna visita)', async () => {
    const t = setup();
    await t.svc.importTrialBalance('aud1', { filename: 'tb.xlsx', periodLabel: 'Dic 2025', accounts }, user());
    expect(Object.keys(t.created.data).sort()).toEqual(
      ['accounts', 'auditId', 'filename', 'importedById', 'isBalanced', 'orgId', 'periodLabel', 'totalCredit', 'totalDebit'].sort(),
    );
    expect(t.created.data).toMatchObject({
      auditId: 'aud1', orgId: 'org1', filename: 'tb.xlsx', periodLabel: 'Dic 2025', totalDebit: 1000, totalCredit: 1000, isBalanced: true, importedById: 'u1',
    });
    expect(t.created.data).not.toHaveProperty('visitId');
    expect(t.created.data).not.toHaveProperty('asOfDate');
  });

  it('una diferencia de UN centavo ya NO cuadra (en centavos enteros, sin errores de decimales de punto flotante)', async () => {
    const t = setup();
    await t.svc.importTrialBalance('aud1', { filename: 'x.csv', periodLabel: 'P', accounts: [{ ...accounts[0], debit: 1000.01 }, accounts[1]] }, user());
    expect(t.created.data).toMatchObject({ totalDebit: 1000.01, totalCredit: 1000, isBalanced: false });
  });

  it('el ruido de los decimales no descuadra un balance que sí cuadra (0.1 + 0.2 contra 0.3)', async () => {
    const t = setup();
    await t.svc.importTrialBalance('aud1', {
      filename: 'x.csv', periodLabel: 'P',
      accounts: [
        { code: '1', name: 'A', debit: 0.1, credit: 0, balance: 0.1 }, { code: '2', name: 'B', debit: 0.2, credit: 0, balance: 0.2 },
        { code: '3', name: 'C', debit: 0, credit: 0.3, balance: -0.3 },
      ],
    }, user());
    expect(t.created.data.isBalanced).toBe(true);
  });

  it('un balance que no cuadra se guarda igual, marcado como no cuadrado', async () => {
    const t = setup();
    await t.svc.importTrialBalance('aud1', { filename: 'x.csv', periodLabel: 'P', accounts: [{ ...accounts[0], debit: 1500 }, accounts[1]] }, user());
    expect(t.created.data).toMatchObject({ totalDebit: 1500, totalCredit: 1000, isBalanced: false });
  });
});
