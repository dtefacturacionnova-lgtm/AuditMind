import { effectivePbcItems, mergeStatusCounts, PBC_AWAITING_CLIENT, PBC_LEGACY_EMPTY_PACKAGE, PBC_OPEN_ITEM_STATUSES } from './pbc-counts.util';

describe('conteos de PBC fuera del portal (F2, D10)', () => {
  it('los estados que esperan al auditado y los abiertos son los de las reglas del portal', () => {
    expect([...PBC_AWAITING_CLIENT].sort()).toEqual(['OVERDUE', 'PENDING', 'REJECTED']);
    expect([...PBC_OPEN_ITEM_STATUSES].sort()).toEqual(['OVERDUE', 'PENDING', 'REJECTED', 'SUBMITTED']); // todo menos ACCEPTED y NOT_APPLICABLE
  });

  it('el filtro de paquete de formato 0 sin ítems', () => {
    expect(PBC_LEGACY_EMPTY_PACKAGE).toEqual({ formatVersion: 0, items: { none: {} } });
  });

  describe('effectivePbcItems', () => {
    const due = new Date('2026-12-20T00:00:00Z');
    it('formato 0 sin ítems → UN ítem con el estado y la fecha del paquete', () => {
      expect(effectivePbcItems({ formatVersion: 0, status: 'SUBMITTED', dueDate: due, items: [] })).toEqual([{ status: 'SUBMITTED', dueDate: due }]);
    });
    it('formato 0 con ítems → los suyos', () => {
      const items = [{ status: 'PENDING' as const, dueDate: due }];
      expect(effectivePbcItems({ formatVersion: 0, status: 'PENDING', dueDate: due, items })).toBe(items);
    });
    it('formato 1 vacío → ninguno (no se inventa un ítem)', () => {
      expect(effectivePbcItems({ formatVersion: 1, status: 'PENDING', dueDate: due, items: [] })).toEqual([]);
    });
  });

  it('mergeStatusCounts suma por estado y conserva la forma de groupBy', () => {
    const merged = mergeStatusCounts(
      [{ status: 'PENDING', _count: { id: 2 } }, { status: 'ACCEPTED', _count: { id: 1 } }],
      [{ status: 'PENDING', _count: { id: 3 } }, { status: 'SUBMITTED', _count: { id: 1 } }],
    );
    expect(Object.fromEntries(merged.map((r) => [r.status, r._count.id]))).toEqual({ PENDING: 5, ACCEPTED: 1, SUBMITTED: 1 });
    expect(mergeStatusCounts([], [])).toEqual([]);
  });
});
