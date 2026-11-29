/**
 * Cómo se ven los estados en el semáforo del manual de marca (lib/brand/semaforo.ts): etiqueta con relleno del color del estado, ícono y texto en tinta
 * oscura. Lo que no es un estado de semáforo (borrador, en curso, planificación) va en etiqueta neutra con ícono, nunca en un color inventado.
 * Solo presentación: qué estados existen y cómo se llaman lo siguen decidiendo las pantallas.
 */
import { RiskLevel, SemTone, riskLevelFromKey } from './semaforo';

export type IconName = 'clock' | 'trending-up' | 'check-circle' | 'x-circle' | 'pencil' | 'eye' | 'lock' | 'alert-triangle' | 'shield-check';

/**
 * Estados de una auditoría (`Audit.status`): en revisión = amarillo; cerrada y cancelada = gris (cerrado / no aplica); planificación y en progreso, neutros.
 */
export const AUDIT_STATUS_TONE: Readonly<Record<string, SemTone>> = {
  PLANNING: 'neutral',
  IN_PROGRESS: 'neutral',
  REVIEW: 'amarillo',
  CLOSED: 'gris',
  CANCELLED: 'gris',
};

export function auditStatusTone(status: string): SemTone {
  return AUDIT_STATUS_TONE[status] ?? 'neutral';
}

export interface StatusVisual {
  tone: SemTone;
  icon: IconName;
}

/**
 * Estados de un hallazgo (`Finding.status`): vencido = rojo (incumplimiento); riesgo aceptado = naranja (alerta); en revisión = amarillo; aprobado = verde
 * (conforme); cerrado = gris; borrador y en progreso, neutros.
 */
export const FINDING_STATUS_VISUAL: Readonly<Record<string, StatusVisual>> = {
  DRAFT: { tone: 'neutral', icon: 'pencil' },
  IN_REVIEW: { tone: 'amarillo', icon: 'eye' },
  APPROVED: { tone: 'verde', icon: 'check-circle' },
  IN_PROGRESS: { tone: 'neutral', icon: 'trending-up' },
  CLOSED: { tone: 'gris', icon: 'lock' },
  OVERDUE: { tone: 'rojo', icon: 'alert-triangle' },
  ACCEPTED_RISK: { tone: 'naranja', icon: 'shield-check' },
};

export function findingStatusVisual(status: string): StatusVisual {
  return FINDING_STATUS_VISUAL[status] ?? { tone: 'neutral', icon: 'clock' };
}

/** Nivel de riesgo de una auditoría (`riskLevel`) o severidad de un hallazgo (`severity`) → uno de los cuatro niveles del semáforo. */
export function riskLevelOf(level: string): RiskLevel {
  return riskLevelFromKey(level);
}
