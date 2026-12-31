/* eslint-disable @typescript-eslint/no-explicit-any */
import { AuditsService } from './audits.service';
import { renderCaatsPdfBody } from '../pdf/caats-pdf';

/** La prueba de Benford solo señala: el borrador de hallazgo lo crea el auditor. */
const user = { id: 'u1', role: 'AUDITOR', organizationId: 'org1' } as any;
const accounts = Array.from({ length: 60 }, (_, i) => ({ code: String(1000 + i), name: `C${i}`, balance: 900 + i }));
const result = (conformity: string) => ({
  conformity, risk_score: 70, mad: 0.02, chi2_pvalue: 0.001, valid_records: 60, interpretation: '',
  top_anomalous_amounts: [{ code: '1000', name: 'C0', amount: 900 }],
  assessment: { sample_size_sufficient: false },
});

function setup(conformity: string) {
  const tb: any = { id: 'tb1', orgId: 'org1', auditId: 'a1', periodLabel: '2026', filename: 'b.csv', accounts, benfordFindingId: null, benfordResult: null };
  const create = jest.fn().mockResolvedValue({ id: 'f1' });
  const findFirst = jest.fn().mockResolvedValue(null);
  const prisma: any = {
    audit: { findFirst: async () => ({ isInvestigationMode: false, team: [] }) },
    trialBalance: {
      findUnique: async () => tb,
      update: async ({ data }: any) => Object.assign(tb, data),
    },
    finding: { create, findFirst, update: jest.fn() },
  };
  const service: AuditsService = Object.create(AuditsService.prototype);
  Object.assign(service, { prisma, aiService: { runCaats: async () => result(conformity) } });
  return { service, tb, create, findFirst };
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

  it('la muestra insuficiente tampoco permite crear un hallazgo', async () => {
    const { service, create } = setup('INSUFFICIENT_SAMPLE');
    await service.runBenfordOnTrialBalance('tb1', user);
    await expect(service.createBenfordFinding('tb1', user)).rejects.toThrow(/no señala desviaciones/);
    expect(create).not.toHaveBeenCalled();
  });

  it('un resultado anterior con menos de 500 montos pide volver a ejecutar', async () => {
    const { service, tb, create } = setup('NON_CONFORMING');
    const { assessment: _, ...anterior } = result('NON_CONFORMING');
    tb.benfordResult = anterior;
    await expect(service.createBenfordFinding('tb1', user)).rejects.toThrow(/Vuelva a ejecutarlo/);
    expect(create).not.toHaveBeenCalled();

    tb.benfordResult = { ...anterior, valid_records: 500 };
    await expect(service.createBenfordFinding('tb1', user)).resolves.toEqual({ findingId: 'f1' });
  });

  it('solo informa el hallazgo vinculado si todavía existe en la organización', async () => {
    const { service, tb, findFirst } = setup('NON_CONFORMING');
    tb.benfordFindingId = 'f9';
    await expect(service.getBenfordResult('tb1', user)).resolves.toMatchObject({ findingId: null });
    expect(findFirst).toHaveBeenCalledWith({ where: { id: 'f9', organizationId: 'org1' }, select: { id: true } });

    findFirst.mockResolvedValue({ id: 'f9' });
    await expect(service.getBenfordResult('tb1', user)).resolves.toMatchObject({ findingId: 'f9' });
  });
});

describe('PDF del análisis Benford', () => {
  const pdf = (extra: object) => renderCaatsPdfBody('benford', { valid_records: 60, interpretation: 'Texto guardado', ...extra }, 'Benford');

  it('la muestra pequeña sin desviación se rotula como insuficiente, no como aceptable', () => {
    const html = pdf({ conformity: 'INSUFFICIENT_SAMPLE', assessment: { requires_review: false } });
    expect(html).toContain('Muestra insuficiente (orientativo)');
    expect(html).not.toContain('Aceptable');
  });

  it('de un resultado anterior con menos de 500 montos no imprime la clasificación ni su texto', () => {
    const html = pdf({ conformity: 'NON_CONFORMING' });
    expect(html).toContain('vuelva a ejecutar el análisis');
    expect(html).not.toContain('No Conforme');
    expect(html).not.toContain('Texto guardado');
  });
});
