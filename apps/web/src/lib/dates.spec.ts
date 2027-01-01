import { dateOnlyZone, formatDate } from './utils';

describe('fechas sin hora', () => {
  it('una fecha guardada a medianoche UTC se muestra con su día, no con el anterior', () => {
    expect(formatDate('2026-03-31T00:00:00.000Z')).toBe('31/03/2026');
    expect(formatDate('2026-03-31')).toBe('31/03/2026');
  });

  it('distingue una fecha sin hora de una marca de tiempo', () => {
    expect(dateOnlyZone('2026-03-31T00:00:00.000Z')).toBe('UTC');
    expect(dateOnlyZone(new Date('2026-03-31T00:00:00.000Z'))).toBe('UTC');
    expect(dateOnlyZone('2026-03-31T14:25:10.000Z')).toBeUndefined();
    expect(dateOnlyZone(null)).toBeUndefined();
  });
});
