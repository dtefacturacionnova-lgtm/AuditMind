import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { FindingsService, titulosParecidos } from './findings.service';

const gerente = { id: 'u1', role: 'AUDIT_MANAGER', organizationId: 'o1' } as any;

function armar(hallazgo: Record<string, unknown>) {
  const prisma: any = {
    finding: {
      findUnique: jest.fn(async () => ({ id: 'h1', auditId: 'a1', audit: { organizationId: 'o1', isInvestigationMode: false, team: [] }, ...hallazgo })),
      update: jest.fn(async ({ data }: any) => data),
      findMany: jest.fn(async () => []),
    },
    findingComment: { create: jest.fn(async ({ data }: any) => data) },
    $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
  };
  return { prisma, svc: new FindingsService(prisma) };
}

describe('seguimiento de hallazgos', () => {
  it('no cierra un borrador ni sin motivo', async () => {
    await expect(armar({ status: 'DRAFT' }).svc.close('h1', 'Remediado y verificado', gerente)).rejects.toThrow(ForbiddenException);
    await expect(armar({ status: 'APPROVED' }).svc.close('h1', '   corto   ', gerente)).rejects.toThrow(BadRequestException);
    await expect(armar({ status: 'APPROVED' }).svc.close('h1', 'Remediado y verificado', { ...gerente, role: 'AUDITOR' })).rejects.toThrow(ForbiddenException);
  });

  it('al cerrar deja el motivo como nota y al reabrir vuelve al seguimiento', async () => {
    const cierre = armar({ status: 'OVERDUE' });
    await expect(cierre.svc.close('h1', 'Remediado y verificado', gerente)).resolves.toMatchObject({ status: 'CLOSED', closedById: 'u1' });
    expect(cierre.prisma.findingComment.create.mock.calls[0][0].data.content).toBe('[CIERRE] Remediado y verificado');

    const reapertura = armar({ status: 'CLOSED', responsibleId: 'r1', dueDate: new Date() });
    await expect(reapertura.svc.reopen('h1', 'La deficiencia se repitió', gerente)).resolves.toMatchObject({ status: 'IN_PROGRESS', closedAt: null });
  });

  it('un hallazgo vence al día siguiente de la fecha límite, en hora de El Salvador', async () => {
    const { prisma, svc } = armar({});
    prisma.finding.findMany = jest.fn(async () => [
      { id: 'hoy', dueDate: new Date('2026-12-10T00:00:00Z'), escalationLevel: 'NONE' },
      { id: 'ayer', dueDate: new Date('2026-12-09T00:00:00Z'), escalationLevel: 'NONE' },
    ]);
    // 10 de diciembre a las 20:00 en El Salvador (ya es 11 en UTC)
    const r = await svc.processOverdueEscalation('o1', new Date('2026-12-11T02:00:00Z'));
    expect(r.findings.map(f => f.id)).toEqual(['ayer']);
  });

  it('cambiar el monto recalcula si es material y lo avisa; lo marcado por su naturaleza se conserva', async () => {
    const conMonto = (h: Record<string, unknown>) => armar({
      status: 'DRAFT', recommendation: '', isMaterial: null, effectAmount: 5000,
      audit: { organizationId: 'o1', isInvestigationMode: false, team: [], materiality: 50000 }, ...h,
    }).svc;
    const sube: any = await conMonto({}).update('h1', { effectAmount: 80000 }, gerente);
    expect(sube).toMatchObject({ isMaterial: true, materialityNotice: expect.stringContaining('pasa a ser material') });
    const baja: any = await conMonto({ effectAmount: 80000, isMaterial: true }).update('h1', { effectAmount: 5000 }, gerente);
    expect(baja).toMatchObject({ isMaterial: false, materialityNotice: expect.stringContaining('deja de ser material') });
    const porNaturaleza: any = await conMonto({ isMaterial: true }).update('h1', { effectAmount: 6000 }, gerente);
    expect(porNaturaleza).toMatchObject({ isMaterial: true, materialityNotice: null });
    const sinMonto: any = await conMonto({}).update('h1', { title: 'otro' }, gerente);
    expect(sinMonto.isMaterial).toBeUndefined();
  });

  it('no agrega acciones a un borrador ni a un hallazgo cerrado', async () => {
    for (const status of ['DRAFT', 'IN_REVIEW', 'CLOSED', 'ACCEPTED_RISK']) {
      await expect(armar({ status }).svc.createAction('h1', { description: 'x', dueDate: '2026-12-01' }, gerente)).rejects.toThrow(BadRequestException);
    }
  });

  it('completar una acción exige decir qué se verificó y deja constancia de quién', async () => {
    const { prisma, svc } = armar({});
    prisma.findingAction = {
      findUnique: jest.fn(async () => ({
        id: 'x1', findingId: 'h1', organizationId: 'o1', status: 'IN_PROGRESS', description: 'Conciliar', comments: 'Avance de marzo',
        finding: { audit: { organizationId: 'o1', isInvestigationMode: false, team: [] } },
      })),
      update: jest.fn(async ({ data }: any) => data),
    };
    await expect(svc.updateAction('x1', { status: 'COMPLETED' }, gerente)).rejects.toThrow('qué se verificó');
    expect(prisma.findingAction.update).not.toHaveBeenCalled();
    const r: any = await svc.updateAction('x1', { status: 'COMPLETED', verification: 'Se revisó la conciliación firmada' }, gerente);
    expect(r).toMatchObject({ progressPct: 100, comments: 'Avance de marzo\nVerificado: Se revisó la conciliación firmada' });
    expect(prisma.findingComment.create.mock.calls[0][0].data).toMatchObject({ authorId: 'u1', findingId: 'h1' });
  });

  it('una sola palabra en común no basta para sugerir recurrencia', () => {
    expect(titulosParecidos('Falta de segregación en tesorería', 'Falta de arqueos de caja')).toBe(false);
    expect(titulosParecidos('Segregación de funciones en tesorería', 'Tesorería sin segregación')).toBe(true);
  });
});
