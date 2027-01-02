/* eslint-disable @typescript-eslint/no-explicit-any */
import { ExceptionTransferService } from './exception-transfer.service';

const user = { id: 'u1', organizationId: 'org1', role: 'AUDITOR' } as any;
const dto = { paperId: 'c02', area: 'Cuentas por cobrar', description: 'Factura duplicada', amount: 18000 };

function setup({ conclusion = 'EXCEPTION', rows = [] as any[], org = 'org1', target = {} as any } = {}) {
  const audit = { organizationId: org, isInvestigationMode: false, status: 'IN_PROGRESS' };
  const step = {
    id: 'st1', refNumber: 'P-01-A', conclusion, exceptionText: 'Factura duplicada', resultDescription: null, description: 'Recalcular', exceptionAmount: '18000.00', difRef: null, wpRef: 'C-02',
    procedure: { section: { paper: { id: 'prog', auditId: 'a1', code: 'A-08', status: 'DRAFT', audit } } },
  };
  const papers = [
    { id: 'c01', code: 'C-01', title: 'Bancos', paperCode: 'PT-FIN-C-SUST', status: 'DRAFT' },
    { id: 'c02', code: 'C-02', title: 'CxC', paperCode: 'PT-FIN-C-SUST', status: 'DRAFT', ...target },
  ];
  const prisma: any = {
    auditStep: { findUnique: async () => step, update: jest.fn(async () => ({})) },
    workingPaper: {
      findMany: async () => papers,
      findFirst: async ({ where }: any) => { const p = papers.find((x) => x.id === where.id && where.auditId === 'a1' && where.paperCode.in.includes(x.paperCode)); return p && { ...p, sections: [{ value: rows }] }; },
    },
  };
  const sections = { updateSection: jest.fn(async () => ({})) };
  return { svc: new ExceptionTransferService(prisma, sections as any), prisma, sections };
}

describe('de la excepción a la diferencia', () => {
  it('prellena con el texto y el monto, y sugiere el papel que la actividad referencia', async () => {
    expect(await setup().svc.getException('st1', user)).toMatchObject({ description: 'Factura duplicada', amount: 18000, suggestedId: 'c02', auditId: 'a1', paperId: 'prog' });
  });

  it('agrega la fila sin tocar las que ya estaban, con los encabezados que usa la tabla, y deja la referencia', async () => {
    const mine = { 'N°': '1', 'Área/Cuenta': 'Otra', 'Diferencia': '10', 'Proponer AJE (Sí/No/Pendiente)': 'No' };
    const { svc, sections, prisma } = setup({ rows: [mine] });
    expect(await svc.registerDifference('st1', dto, user)).toEqual({ difRef: 'C-02, fila 2', amount: 18000 });
    const [paperId, key, value] = (sections.updateSection.mock.calls as any)[0];
    expect([paperId, key]).toEqual(['c02', 'S1']);
    expect(value[0]).toBe(mine);
    expect(value[1]).toMatchObject({ _exceptionStepId: 'st1', 'N°': '2', 'Área/Cuenta': 'Cuentas por cobrar', 'Diferencia': '18000.00', 'Proponer AJE (Sí/No/Pendiente)': 'Pendiente' });
    expect(prisma.auditStep.update).toHaveBeenCalledWith({ where: { id: 'st1' }, data: { difRef: 'C-02, fila 2', exceptionAmount: 18000 } });
  });

  it('no registra dos veces la misma, ni lo que no es excepción, ni en un papel ajeno al encargo', async () => {
    await expect(setup({ rows: [{ _exceptionStepId: 'st1' }] }).svc.registerDifference('st1', dto, user)).rejects.toThrow('ya está registrada en C-02');
    await expect(setup({ conclusion: 'SATISFACTORY' }).svc.registerDifference('st1', dto, user)).rejects.toThrow('no está concluida como excepción');
    await expect(setup().svc.registerDifference('st1', { ...dto, paperId: 'otro' }, user)).rejects.toThrow('no recibe diferencias');
    await expect(setup({ org: 'org2' }).svc.getException('st1', user)).rejects.toThrow();
  });
});
