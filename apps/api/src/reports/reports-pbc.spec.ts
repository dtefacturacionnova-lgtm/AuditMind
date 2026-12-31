/* eslint-disable @typescript-eslint/no-explicit-any */
import { ReportsService } from './reports.service';
import { day } from '../common/testing/pbc-mini-prisma';

/**
 * Informe de la auditoría, sección PBC (F2, paso P10, decisión D10): `summary.pbc.total/accepted/pending` cuentan ÍTEMS aplicables (la web los
 * muestra como «N aceptadas · M pendientes»); la lista `pbcRequests` y su cabecera «Solicitudes PBC (N)» siguen siendo de PAQUETES. Un paquete de
 * formato 0 sin ítems cuenta como UN ítem con el estado del paquete.
 */
const NOW = new Date('2026-12-10T15:00:00.000Z');
const user = { id: 'u1', role: 'AUDIT_MANAGER', organizationId: 'org1' } as any;

const pkg = (id: string, over: Record<string, any>, items: Array<{ status: string; dueDate?: Date }> = []) => ({
  id, title: `Solicitud ${id}`, status: 'PENDING', requestedToName: 'Cliente', dueDate: day('2026-12-20'), submittedAt: null,
  formatVersion: 1, items: items.map((i) => ({ dueDate: day('2026-12-20'), ...i })), ...over,
});

function service(pbcRequests: any[]) {
  const audit = {
    id: 'aud1', title: 'Auditoría', type: 'FINANCIAL', status: 'IN_PROGRESS', organizationId: 'org1', isInvestigationMode: false,
    team: [], findings: [], workingPapers: [], externalConfirmations: [], organization: { name: 'Org' }, auditEntity: null,
    estimatedHours: 0, actualHours: 0, pbcRequests,
  };
  const prisma: any = { audit: { findFirst: async () => audit }, workingPaper: { findFirst: async () => null } };
  return new ReportsService(prisma, {} as any);
}

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(NOW);
});
afterEach(() => jest.useRealTimers());

describe('Informe de auditoría: resumen PBC por ÍTEMS', () => {
  it('aceptadas y pendientes cuentan ítems; «no aplica» sale de la cuenta; los paquetes se cuentan aparte', async () => {
    const svc = service([
      pkg('A', { status: 'REJECTED' }, [
        { status: 'ACCEPTED' }, { status: 'ACCEPTED' }, { status: 'SUBMITTED' }, { status: 'REJECTED' },
        { status: 'PENDING', dueDate: day('2026-12-01') }, // atrasado
        { status: 'NOT_APPLICABLE' },
      ]),
      pkg('B', { status: 'ACCEPTED' }, [{ status: 'ACCEPTED' }, { status: 'NOT_APPLICABLE' }]),
    ]);
    const r: any = await svc.getAuditReport('aud1', user);

    expect(r.summary.pbc).toMatchObject({ total: 6, accepted: 3, pending: 3, notApplicable: 2, toReview: 1, overdue: 1 });
    expect(r.summary.pbc.accepted + r.summary.pbc.pending).toBe(r.summary.pbc.total);
    expect(r.summary.pbc.packages).toEqual({ total: 2, accepted: 1, pending: 1 });
  });

  it('un paquete de formato 0 sin ítems cuenta como UN ítem con el estado del paquete', async () => {
    const svc = service([
      pkg('L1', { formatVersion: 0, status: 'ACCEPTED' }),
      pkg('L2', { formatVersion: 0, status: 'SUBMITTED' }),
      pkg('L3', { formatVersion: 1, status: 'PENDING' }), // formato 1 vacío: 0 ítems (no se inventa uno)
    ]);
    const r: any = await svc.getAuditReport('aud1', user);
    expect(r.summary.pbc).toMatchObject({ total: 2, accepted: 1, pending: 1, toReview: 1 });
    expect(r.summary.pbc.packages.total).toBe(3);
  });

  it('la lista pbcRequests conserva sus campos de siempre, agrega itemCounts y no filtra los ítems ni el formato', async () => {
    const svc = service([pkg('A', { status: 'SUBMITTED', submittedAt: day('2026-12-02') }, [{ status: 'ACCEPTED' }, { status: 'SUBMITTED' }])]);
    const r: any = await svc.getAuditReport('aud1', user);
    expect(r.pbcRequests).toHaveLength(1);
    const row = r.pbcRequests[0];
    expect(row).toMatchObject({ id: 'A', title: 'Solicitud A', status: 'SUBMITTED', requestedToName: 'Cliente', dueDate: day('2026-12-20'), submittedAt: day('2026-12-02') });
    expect(row.itemCounts).toEqual({ total: 2, applicable: 2, accepted: 1, toReview: 1, awaitingClient: 0, overdue: 0 });
    expect(row).not.toHaveProperty('items');
    expect(row).not.toHaveProperty('formatVersion');
  });

  it('sin solicitudes PBC: ceros, sin romper', async () => {
    const r: any = await service([]).getAuditReport('aud1', user);
    expect(r.summary.pbc).toMatchObject({ total: 0, accepted: 0, pending: 0, notApplicable: 0, packages: { total: 0, accepted: 0, pending: 0 } });
    expect(r.pbcRequests).toEqual([]);
  });
});
