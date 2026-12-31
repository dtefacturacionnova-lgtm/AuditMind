/* eslint-disable @typescript-eslint/no-explicit-any */
import { AuditsService } from './audits.service';

/** La prueba de Benford solo señala: el borrador de hallazgo lo crea el auditor. */
const user = { id: 'u1', role: 'AUDITOR', organizationId: 'org1' } as any;
const accounts = Array.from({ length: 60 }, (_, i) => ({ code: String(1000 + i), name: `C${i}`, balance: 900 + i }));
const result = (conformity: string) => ({
  conformity, risk_score: 70, mad: 0.02, chi2_pvalue: 0.001, valid_records: 60, interpretation: '',
  top_anomalous_amounts: [{ code: '1000', name: 'C0', amount: 900 }],
});

function setup(conformity: string) {
  const tb: any = { id: 'tb1', orgId: 'org1', auditId: 'a1', periodLabel: '2026', filename: 'b.csv', accounts, benfordFindingId: null, benfordResult: null };
  const create = jest.fn().mockResolvedValue({ id: 'f1' });
  const prisma: any = {
    audit: { findFirst: async () => ({ isInvestigationMode: false, team: [] }) },
    trialBalance: {
      findUnique: async () => tb,
      update: async ({ data }: any) => Object.assign(tb, data),
    },
    finding: { create, findFirst: async () => null, update: jest.fn() },
  };
  const service: AuditsService = Object.create(AuditsService.prototype);
  Object.assign(service, { prisma, aiService: { runCaats: async () => result(conformity) } });
  return { service, tb, create };
}

describe('Benford sobre la balanza', () => {
  it('correr el análisis no crea ningún hallazgo', async () => {
    const { service, create } = setup('NON_CONFORMING');
    const res = await service.runBenfordOnTrialBalance('tb1', user);
    expect(res.findingId).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it('a pedido del auditor crea un borrador que no afirma manipulación', async () => {
    const { service, tb, create } = setup('NON_CONFORMING');
    await service.runBenfordOnTrialBalance('tb1', user);
    await expect(service.createBenfordFinding('tb1', user)).resolves.toEqual({ findingId: 'f1' });
    expect(create.mock.calls[0][0].data).toMatchObject({ status: 'DRAFT', severity: 'MEDIUM', organizationId: 'org1' });
    expect(JSON.stringify(create.mock.calls[0][0].data)).not.toMatch(/Alta probabilidad/);
    expect(tb.benfordFindingId).toBe('f1');
  });

  it('sin desviaciones no hay nada que crear', async () => {
    const { service } = setup('CLOSE');
    await service.runBenfordOnTrialBalance('tb1', user);
    await expect(service.createBenfordFinding('tb1', user)).rejects.toThrow(/no señala desviaciones/);
  });
});
