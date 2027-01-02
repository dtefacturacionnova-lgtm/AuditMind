/* eslint-disable @typescript-eslint/no-explicit-any */
import { PaperQualityService } from './paper-quality.service';

const user = { id: 'u1', organizationId: 'org1', role: 'MANAGER' } as any;
async function check(sections: any[], procedures: any[] = []) {
  const prisma: any = {
    workingPaper: {
      findUnique: async () => ({ paperCode: 'PT-X', audit: { organizationId: 'org1', title: 'A', isInvestigationMode: false }, sections: sections.map((s, i) => ({ id: `s${i}`, sectionKey: `S${i}`, label: `Sección ${i}`, isRequired: true, ...s })) }),
      update: async () => ({}),
    },
    auditProcedure: { findMany: async () => procedures },
  };
  return new PaperQualityService(prisma, { get: () => undefined } as any).runQualityCheck('p1', user);
}

describe('revisión de calidad: qué cuenta como completo', () => {
  it('montos, fechas, listas y un «No» no se marcan como incompletos', async () => {
    const r = await check([{ fieldType: 'CURRENCY', value: 50000 }, { fieldType: 'DATE', value: '2026-12-31' }, { fieldType: 'ENUM_SELECT', value: 'ALTO' }, { fieldType: 'BOOLEAN', value: false }]);
    expect(r).toMatchObject({ score: 100, issues: [] });
  });

  it('una tabla con filas en blanco sí falta; un «No aplica» sin motivo solo se recomienda explicar', async () => {
    const r = await check([{ fieldType: 'MATRIX', value: [{ Riesgo: '' }] }, { fieldType: 'TEXTAREA', value: 'No aplica' }]);
    expect(r.issues.map((i) => [i.sectionKey, i.severity])).toEqual([['S0', 'ERROR'], ['S1', 'WARNING']]);
    expect(r.score).toBe(65);
  });

  it('el cuadro de procedimientos terminado cuenta, y uno a medias no', async () => {
    const proc = (conclusion: string) => [{ sectionId: 's0', description: 'Arqueo', status: 'IN_PROGRESS', steps: [{ conclusion }] }];
    expect((await check([{ fieldType: 'PROCEDURE_GRID', value: null }], proc('SATISFACTORY'))).issues).toEqual([]);
    expect((await check([{ fieldType: 'PROCEDURE_GRID', value: null }], proc('PENDING'))).issues).toHaveLength(1);
  });
});
