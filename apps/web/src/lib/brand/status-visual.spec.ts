import { AUDIT_STATUS_TONE, FINDING_STATUS_VISUAL, auditStatusTone, findingStatusVisual, riskLevelOf } from './status-visual';

describe('estados de auditoría en el semáforo', () => {
  it('cada estado que usa la lista de auditorías tiene su tono', () => {
    expect(Object.keys(AUDIT_STATUS_TONE).sort()).toEqual(['CANCELLED', 'CLOSED', 'IN_PROGRESS', 'PLANNING', 'REVIEW']);
  });
  it('en revisión = amarillo; cerrada y cancelada = gris (cerrado / no aplica); planificación y en progreso, neutros', () => {
    expect(auditStatusTone('REVIEW')).toBe('amarillo');
    expect(auditStatusTone('CLOSED')).toBe('gris');
    expect(auditStatusTone('CANCELLED')).toBe('gris');
    expect(auditStatusTone('PLANNING')).toBe('neutral');
    expect(auditStatusTone('IN_PROGRESS')).toBe('neutral');
  });
  it('un estado desconocido no rompe: se ve neutro', () => {
    expect(auditStatusTone('OTRO')).toBe('neutral');
    expect(auditStatusTone('')).toBe('neutral');
  });
});

describe('estados de hallazgo en el semáforo', () => {
  it('cubre los siete estados del producto, cada uno con tono e ícono', () => {
    expect(Object.keys(FINDING_STATUS_VISUAL).sort()).toEqual(['ACCEPTED_RISK', 'APPROVED', 'CLOSED', 'DRAFT', 'IN_PROGRESS', 'IN_REVIEW', 'OVERDUE']);
    for (const v of Object.values(FINDING_STATUS_VISUAL)) expect(v.icon).toMatch(/^[a-z-]+$/);
  });
  it('vencido rojo, riesgo aceptado naranja, en revisión amarillo, aprobado verde, cerrado gris, borrador y en progreso neutros', () => {
    expect(findingStatusVisual('OVERDUE')).toEqual({ tone: 'rojo', icon: 'alert-triangle' });
    expect(findingStatusVisual('ACCEPTED_RISK').tone).toBe('naranja');
    expect(findingStatusVisual('IN_REVIEW').tone).toBe('amarillo');
    expect(findingStatusVisual('APPROVED').tone).toBe('verde');
    expect(findingStatusVisual('CLOSED').tone).toBe('gris');
    expect(findingStatusVisual('DRAFT').tone).toBe('neutral');
    expect(findingStatusVisual('IN_PROGRESS').tone).toBe('neutral');
  });
  it('un estado desconocido se ve neutro con reloj', () => {
    expect(findingStatusVisual('NUEVO')).toEqual({ tone: 'neutral', icon: 'clock' });
  });
});

describe('riesgo y severidad', () => {
  it('la severidad del hallazgo y el nivel de la auditoría usan los mismos cuatro niveles', () => {
    expect(riskLevelOf('CRITICAL')).toBe('critico');
    expect(riskLevelOf('HIGH')).toBe('alto');
    expect(riskLevelOf('MEDIUM')).toBe('medio');
    expect(riskLevelOf('LOW')).toBe('bajo');
    expect(riskLevelOf('MINIMAL')).toBe('bajo');
    expect(riskLevelOf('INFORMATIONAL')).toBe('bajo');
    expect(riskLevelOf('???')).toBe('sin-evaluar');
  });
});
