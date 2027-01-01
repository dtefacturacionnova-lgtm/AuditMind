import { countDays, daysLate, metDeadline } from './deadline.util';
import { overdueActionWhere } from './finding-status.util';

describe('plazos por día de El Salvador', () => {
  const limite = new Date('2026-12-10T00:00:00Z'); // el día elegido en el formulario

  it('firmar el día límite, a cualquier hora, está a tiempo', () => {
    expect(metDeadline(new Date('2026-12-10T15:00:00Z'), limite)).toBe(true);
    expect(metDeadline(new Date('2026-12-11T05:59:00Z'), limite)).toBe(true); // 23:59 del día 10 en El Salvador
    expect(daysLate(limite, new Date('2026-12-11T05:59:00Z'))).toBe(0);
    expect(metDeadline(new Date('2026-12-11T06:00:00Z'), limite)).toBe(false); // ya es día 11
    expect(daysLate(limite, new Date('2026-12-11T06:00:00Z'))).toBe(1);
    expect(metDeadline(new Date(), null)).toBe(true);
    expect([countDays(1), countDays(3)]).toEqual(['1 día', '3 días']);
  });

  it('una acción vence al día siguiente y no cuenta si el hallazgo está cerrado o con riesgo aceptado', () => {
    const where: any = overdueActionWhere('o1', { organizationId: 'o1' }, new Date('2026-12-11T05:00:00Z'));
    expect(where.dueDate.lt).toEqual(limite);
    expect(where.status).toEqual({ not: 'COMPLETED' });
    expect(where.finding).toEqual({ audit: { organizationId: 'o1' }, status: { notIn: ['CLOSED', 'ACCEPTED_RISK'] } });
  });
});
