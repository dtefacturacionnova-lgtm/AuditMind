/**
 * Cómo se ven los estados y los niveles de riesgo en el diseño «Cuaderno contable» (láminas S3, P2 y P4): etiqueta neutra con un ÍCONO del color del estado,
 * y el riesgo como tres barras. La información no depende solo del color: siempre va el texto, y el ícono o las barras lo refuerzan.
 * Solo presentación: qué estados existen y cómo se llaman lo siguen decidiendo las pantallas.
 */

export type NcTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

/** Color del ícono de la etiqueta (la etiqueta en sí siempre es neutra). */
export const TONE_TEXT_CLASS: Record<NcTone, string> = {
  neutral: 'text-nc-muted',
  accent: 'text-nc-accent',
  success: 'text-nc-success',
  warning: 'text-nc-warning',
  danger: 'text-nc-danger',
};

/** Color de las barras de riesgo encendidas. */
export const TONE_STROKE_CLASS: Record<NcTone, string> = {
  neutral: 'stroke-nc-muted',
  accent: 'stroke-nc-accent',
  success: 'stroke-nc-success',
  warning: 'stroke-nc-warning',
  danger: 'stroke-nc-danger',
};

export type IconName = 'clock' | 'trending-up' | 'check-circle' | 'x-circle' | 'pencil' | 'eye' | 'lock' | 'alert-triangle' | 'shield-check';

/** Estados de una auditoría (`Audit.status`). */
export const AUDIT_STATUS_TONE: Readonly<Record<string, NcTone>> = {
  PLANNING: 'neutral',
  IN_PROGRESS: 'accent',
  REVIEW: 'warning',
  CLOSED: 'success',
  CANCELLED: 'danger',
};

export function auditStatusTone(status: string): NcTone {
  return AUDIT_STATUS_TONE[status] ?? 'neutral';
}

export interface StatusVisual {
  tone: NcTone;
  icon: IconName;
}

/** Estados de un hallazgo (`Finding.status`). */
export const FINDING_STATUS_VISUAL: Readonly<Record<string, StatusVisual>> = {
  DRAFT: { tone: 'neutral', icon: 'pencil' },
  IN_REVIEW: { tone: 'neutral', icon: 'eye' },
  APPROVED: { tone: 'success', icon: 'check-circle' },
  IN_PROGRESS: { tone: 'accent', icon: 'trending-up' },
  CLOSED: { tone: 'neutral', icon: 'lock' },
  OVERDUE: { tone: 'danger', icon: 'alert-triangle' },
  ACCEPTED_RISK: { tone: 'warning', icon: 'shield-check' },
};

export function findingStatusVisual(status: string): StatusVisual {
  return FINDING_STATUS_VISUAL[status] ?? { tone: 'neutral', icon: 'clock' };
}

export interface RiskVisual {
  /** Barras encendidas, de 1 a 3 (el diseño dibuja tres). */
  bars: 1 | 2 | 3;
  tone: NcTone;
}

/**
 * Nivel de riesgo de una auditoría (`riskLevel`) o severidad de un hallazgo (`severity`) → barras y color. Crítico y Alto encienden las tres barras (el texto
 * los distingue y el color: rojo / naranja); Medio, dos; Bajo, Mínimo e Informativo, una.
 */
export const RISK_VISUAL: Readonly<Record<string, RiskVisual>> = {
  CRITICAL: { bars: 3, tone: 'danger' },
  HIGH: { bars: 3, tone: 'warning' },
  MEDIUM: { bars: 2, tone: 'warning' },
  LOW: { bars: 1, tone: 'neutral' },
  MINIMAL: { bars: 1, tone: 'neutral' },
  INFORMATIONAL: { bars: 1, tone: 'neutral' },
};

export function riskVisual(level: string): RiskVisual {
  return RISK_VISUAL[level] ?? { bars: 1, tone: 'neutral' };
}

/** Las tres barras del indicador (lámina S3): trazos verticales de 16 × 16, alturas 3, 6 y 10. */
export const RISK_BAR_PATHS = ['M3.5 13.5v-3', 'M8 13.5v-6', 'M12.5 13.5v-10'] as const;
