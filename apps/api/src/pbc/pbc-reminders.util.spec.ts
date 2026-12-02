import { daysLeft, dueSentence, inSendWindow, LAST_REMINDER_STAGE, overdueCutoff, reminderStageFor, salvadorDay, salvadorHour } from './pbc-reminders.util';

const due = (day: string) => new Date(`${day}T00:00:00.000Z`); // así se guarda la fecha límite que elige el equipo

describe('Recordatorios del portal PBC · calendario', () => {
  it('el día de hoy se mide en El Salvador, no en UTC', () => {
    // 2026-12-02 03:00 UTC = 1 de diciembre, 9 de la noche en El Salvador.
    expect(salvadorDay(new Date('2026-12-02T03:00:00Z'))).toBe('2026-12-01');
    expect(salvadorDay(new Date('2026-12-02T06:00:00Z'))).toBe('2026-12-02');
  });

  it('a las 9 de la noche local del día límite todavía «vence hoy» (no «venció ayer»)', () => {
    expect(daysLeft(due('2026-12-01'), new Date('2026-12-02T03:00:00Z'))).toBe(0);
  });

  it('cuenta días de calendario hacia adelante y hacia atrás', () => {
    const now = new Date('2026-12-01T18:00:00Z');
    expect(daysLeft(due('2026-12-08'), now)).toBe(7);
    expect(daysLeft(due('2026-12-04'), now)).toBe(3);
    expect(daysLeft(due('2026-12-01'), now)).toBe(0);
    expect(daysLeft(due('2026-11-28'), now)).toBe(-3);
  });

  it.each([
    [30, 0], [8, 0], [7, 1], [4, 1], [3, 2], [1, 2], [0, 3], [-1, 3], [-2, 3], [-3, 4], [-40, 4],
  ])('con %i días de margen toca la etapa %i', (left, stage) => {
    expect(reminderStageFor(left)).toBe(stage);
  });

  it('tras una caída del sistema salta a la última etapa que ya toca, sin mandar las atrasadas una por una', () => {
    // Una solicitud a 10 días que el sistema no revisó hasta el día del vencimiento: va directo a la etapa 3.
    expect(reminderStageFor(0)).toBe(3);
    expect(LAST_REMINDER_STAGE).toBe(4);
  });

  it('el corte de «vencida» es el inicio del día de hoy: la solicitud del día de hoy aún no está vencida', () => {
    const now = new Date('2026-12-02T03:00:00Z'); // 1 de dic en El Salvador
    const cutoff = overdueCutoff(now);
    expect(cutoff.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(due('2026-12-01').getTime() < cutoff.getTime()).toBe(false); // vence hoy: no
    expect(due('2026-11-30').getTime() < cutoff.getTime()).toBe(true); //  venció ayer: sí
  });

  it('frases del correo', () => {
    expect(dueSentence(7)).toBe('vence en 7 días');
    expect(dueSentence(1)).toBe('vence mañana');
    expect(dueSentence(0)).toBe('vence hoy');
    expect(dueSentence(-1)).toBe('venció ayer');
    expect(dueSentence(-3)).toBe('venció hace 3 días');
  });

  it('el horario de envío es de 8:00 a 16:59 hora de El Salvador (UTC-6)', () => {
    expect(salvadorHour(new Date('2026-12-04T06:25:00Z'))).toBe(0);
    expect(salvadorHour(new Date('2026-12-04T14:00:00Z'))).toBe(8);
    expect(inSendWindow(new Date('2026-12-04T13:59:00Z'))).toBe(false);
    expect(inSendWindow(new Date('2026-12-04T14:00:00Z'))).toBe(true);
    expect(inSendWindow(new Date('2026-12-04T22:59:00Z'))).toBe(true);
    expect(inSendWindow(new Date('2026-12-04T23:00:00Z'))).toBe(false);
  });
});
