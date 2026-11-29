import tailwindConfig from '../../../tailwind.config';
import {
  AUDIT_STATUS_TONE, FINDING_STATUS_VISUAL, RISK_BAR_PATHS, RISK_VISUAL, TONE_STROKE_CLASS, TONE_TEXT_CLASS, auditStatusTone, findingStatusVisual, riskVisual,
} from './status-visual';

describe('estados de auditoría', () => {
  it('cada estado que usa la lista de auditorías tiene su tono', () => {
    expect(Object.keys(AUDIT_STATUS_TONE).sort()).toEqual(['CANCELLED', 'CLOSED', 'IN_PROGRESS', 'PLANNING', 'REVIEW']);
    expect(auditStatusTone('PLANNING')).toBe('neutral');
    expect(auditStatusTone('IN_PROGRESS')).toBe('accent');
    expect(auditStatusTone('REVIEW')).toBe('warning');
    expect(auditStatusTone('CLOSED')).toBe('success');
    expect(auditStatusTone('CANCELLED')).toBe('danger');
  });
  it('un estado desconocido no rompe: se ve neutro', () => {
    expect(auditStatusTone('OTRO')).toBe('neutral');
    expect(auditStatusTone('')).toBe('neutral');
  });
});

describe('estados de hallazgo', () => {
  it('cubre los siete estados del producto, cada uno con tono e ícono', () => {
    expect(Object.keys(FINDING_STATUS_VISUAL).sort()).toEqual(['ACCEPTED_RISK', 'APPROVED', 'CLOSED', 'DRAFT', 'IN_PROGRESS', 'IN_REVIEW', 'OVERDUE']);
    for (const v of Object.values(FINDING_STATUS_VISUAL)) {
      expect(Object.keys(TONE_TEXT_CLASS)).toContain(v.tone);
      expect(v.icon).toMatch(/^[a-z-]+$/);
    }
  });
  it('lo vencido es rojo, lo aprobado verde, el riesgo aceptado advertencia y el borrador neutro', () => {
    expect(findingStatusVisual('OVERDUE')).toEqual({ tone: 'danger', icon: 'alert-triangle' });
    expect(findingStatusVisual('APPROVED').tone).toBe('success');
    expect(findingStatusVisual('ACCEPTED_RISK').tone).toBe('warning');
    expect(findingStatusVisual('DRAFT').tone).toBe('neutral');
  });
  it('un estado desconocido se ve neutro con reloj', () => {
    expect(findingStatusVisual('NUEVO')).toEqual({ tone: 'neutral', icon: 'clock' });
  });
});

describe('riesgo y severidad', () => {
  it('cubre los niveles de la auditoría y las severidades del hallazgo', () => {
    expect(Object.keys(RISK_VISUAL).sort()).toEqual(['CRITICAL', 'HIGH', 'INFORMATIONAL', 'LOW', 'MEDIUM', 'MINIMAL']);
  });
  it('más grave = más barras y color más fuerte', () => {
    expect(riskVisual('CRITICAL')).toEqual({ bars: 3, tone: 'danger' });
    expect(riskVisual('HIGH')).toEqual({ bars: 3, tone: 'warning' });
    expect(riskVisual('MEDIUM')).toEqual({ bars: 2, tone: 'warning' });
    expect(riskVisual('LOW')).toEqual({ bars: 1, tone: 'neutral' });
    expect(riskVisual('MINIMAL').bars).toBe(1);
    expect(riskVisual('INFORMATIONAL').bars).toBe(1);
  });
  it('siempre entre 1 y 3 barras; un nivel desconocido enciende una sola', () => {
    for (const v of Object.values(RISK_VISUAL)) { expect(v.bars).toBeGreaterThanOrEqual(1); expect(v.bars).toBeLessThanOrEqual(3); }
    expect(riskVisual('???')).toEqual({ bars: 1, tone: 'neutral' });
  });
  it('el dibujo son tres trazos de la lámina S3', () => {
    expect(RISK_BAR_PATHS).toEqual(['M3.5 13.5v-3', 'M8 13.5v-6', 'M12.5 13.5v-10']);
  });
  it('las clases de color existen para cada tono (texto y trazo)', () => {
    for (const tone of ['neutral', 'accent', 'success', 'warning', 'danger'] as const) {
      expect(TONE_TEXT_CLASS[tone]).toBe(tone === 'neutral' ? 'text-nc-muted' : `text-nc-${tone}`);
      expect(TONE_STROKE_CLASS[tone]).toBe(tone === 'neutral' ? 'stroke-nc-muted' : `stroke-nc-${tone}`);
    }
  });
});

describe('Tailwind genera las clases de color de las etiquetas', () => {
  it('el archivo con las clases está dentro de las rutas que escanea Tailwind (si no, las barras salen sin color)', () => {
    const content = (tailwindConfig as { content: string[] }).content;
    expect(content).toContain('./src/lib/brand/status-visual.ts');
  });
});
