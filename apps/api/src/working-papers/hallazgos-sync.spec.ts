/* eslint-disable @typescript-eslint/no-explicit-any */
import { PaperSectionsService } from './paper-sections.service';

const user: any = { id: 'u1', organizationId: 'o1' };

function preparar(paperCode: string, sections: Array<{ sectionKey: string; value: unknown }>, existing: any = null) {
  const finding = { findFirst: jest.fn().mockResolvedValue(existing), create: jest.fn(), update: jest.fn() };
  const prisma: any = { paperSection: { findMany: jest.fn().mockResolvedValue(sections) }, finding };
  const s = new PaperSectionsService(prisma, {} as any, null as any, null as any, null as any);
  jest.spyOn(s as any, 'assertPaperAccess').mockResolvedValue({ id: 'wp1', auditId: 'a1', paperCode, title: 'Hoja' });
  return { s, finding };
}

const GOBIERNO = [
  { sectionKey: 'S1', value: 'H-001 / UACI' },
  { sectionKey: 'S2', value: 'Compra sin cotizaciones' },
  { sectionKey: 'S3', value: 'LCP art. 40' },
  { sectionKey: 'S7', value: 'MUY_GRAVE' },
];

describe('sincronizar hallazgos del papel con el módulo', () => {
  it('la hoja gubernamental crea el hallazgo con sus elementos y su gravedad', async () => {
    const { s, finding } = preparar('PT-GOV-HAL', GOBIERNO);
    await s.propagateHallazgosToFindings('wp1', user);
    expect(finding.create.mock.calls[0][0].data).toMatchObject({
      title: 'H-001 / UACI', condition: 'Compra sin cotizaciones', criteria: 'LCP art. 40', severity: 'CRITICAL', status: 'DRAFT',
    });
  });

  it('no toca un hallazgo que ya salió de borrador', async () => {
    const { s, finding } = preparar('PT-GOV-HAL', GOBIERNO, { id: 'f1', status: 'APPROVED' });
    const res = await s.propagateHallazgosToFindings('wp1', user);
    expect(finding.update).not.toHaveBeenCalled();
    expect(res.message).toMatch(/ya salieron de borrador/);
  });

  it('actualiza un borrador sin cambiarle el estado cuando el papel no lo dice, y avisa de filas que comparten texto', async () => {
    const { s, finding } = preparar('PT-HALL', [
      { sectionKey: 'S1', value: [{ 'ID Hallazgo': 'H-1', 'Área': 'Caja' }, { 'ID Hallazgo': 'H-2', 'Área': 'Bancos' }] },
      { sectionKey: 'S2', value: 'Condición' },
    ], { id: 'f1', status: 'DRAFT' });
    const res = await s.propagateHallazgosToFindings('wp1', user);
    expect(finding.update.mock.calls[0][0].data).not.toHaveProperty('status');
    expect(res.message).toMatch(/2 filas los comparten/);
  });
});
