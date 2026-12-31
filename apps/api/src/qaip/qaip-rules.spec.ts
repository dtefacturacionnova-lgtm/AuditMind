import { EqrService } from './eqr.service';
import { assertEqrCompleted } from './eqr-gate';
import { FindingsService } from './findings.service';

const revisor = { id: 'rev', role: 'AUDIT_MANAGER', organizationId: 'o1' } as any;

function eqrService(eqr: Record<string, unknown>) {
  const update = jest.fn(async ({ data }: any) => ({ ...eqr, ...data }));
  const prisma: any = {
    audit: { findUnique: async () => ({ id: 'a1', organizationId: 'o1', isInvestigationMode: false, team: [] }) },
    auditTeam: { findFirst: async () => null },
    engagementQualityReview: { findUnique: async () => eqr, update },
  };
  return { service: new EqrService(prisma), update };
}

describe('revisión de calidad del encargo', () => {
  const abierta = { reviewerId: 'rev', completedAt: null, result: 'PENDING', notes: null };

  it('solo el revisor asignado la completa', async () => {
    const { service } = eqrService(abierta);
    await expect(service.complete('a1', { result: 'GREEN' } as any, { ...revisor, id: 'otro' })).rejects.toThrow(/revisor asignado/);
  });

  it('en rojo queda abierta y la compuerta sigue cerrada', async () => {
    const { service, update } = eqrService(abierta);
    await service.complete('a1', { result: 'RED', notes: 'falta evidencia' } as any, revisor);
    expect(update.mock.calls[0][0].data).toMatchObject({ completedAt: null, completedById: null });
    const db = { engagementQualityReview: { findUnique: async () => ({ completedAt: new Date(), result: 'RED' }) } };
    await expect(assertEqrCompleted(db, { id: 'a1', requiresEqr: true })).rejects.toThrow(/EQR/);
  });

  it('amarillo exige notas', async () => {
    const { service } = eqrService(abierta);
    await expect(service.complete('a1', { result: 'YELLOW' } as any, revisor)).rejects.toThrow(/notas/);
  });
});

describe('deficiencias de calidad', () => {
  it('una acción no se da por hecha sin evidencia de cierre', async () => {
    const prisma: any = {
      qaipRemediationAction: {
        findUnique: async () => ({ findingId: 'f1', closureEvidence: null, finding: { organizationId: 'o1', engagementId: null } }),
      },
    };
    await expect(new FindingsService(prisma).updateRemediationAction('x', { status: 'DONE' } as any, revisor))
      .rejects.toThrow(/evidencia/);
  });
});
