import { AuditsService } from './audits.service';

describe('Emitir informe', () => {
  const user = { id: 'u1', organizationId: 'o1', role: 'AUDIT_MANAGER' } as any;
  const update = jest.fn().mockResolvedValue({ id: 'a1' });
  const prisma = {
    audit: { findFirst: jest.fn().mockResolvedValue({ id: 'a1', team: [], isInvestigationMode: false }), update },
    finding: { count: jest.fn().mockResolvedValue(0) },
  };
  const service = new AuditsService(prisma as any, {} as any, {} as any, {} as any);

  beforeEach(() => update.mockClear());

  it('guarda la fecha elegida como día calendario y no pisa la calificación si no se envía', async () => {
    await service.issueReport('a1', { issuanceDate: '2026-03-15' }, user);
    expect(update.mock.calls[0][0].data).toEqual({
      reportIssuanceDate: new Date('2026-03-15T00:00:00.000Z'),
    });
  });

  it('no acepta una fecha futura', async () => {
    await expect(service.issueReport('a1', { issuanceDate: '2999-01-01' }, user)).rejects.toThrow('futura');
    expect(update).not.toHaveBeenCalled();
  });
});
