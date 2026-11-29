/**
 * Semáforo y mapa de calor de Nova Criterio (manual de marca 1.0, p. 11). Es la ÚNICA escala de riesgo y de estado del producto: listas, cédulas, hallazgos,
 * informes y tableros la usan igual. Rojo, naranja, amarillo y verde son convenciones internacionales de riesgo, fraude y alerta; no decoran nada.
 *
 * Reglas del manual que este archivo hace cumplir:
 * - El color nunca va solo: siempre con ícono (de 1 a 4 barras, en el riesgo) y texto.
 * - El relleno lleva texto en tinta oscura #0B0E14. El amarillo nunca es texto (no hay clase de texto en amarillo).
 * - Orden fijo: rojo, naranja, amarillo, verde, gris. El ocre y el coral no son semáforo.
 * - Riesgo en cuatro niveles: Crítico (4 barras), Alto (3), Medio (2), Bajo (1). Gris = sin evaluar, cerrado, no aplica.
 * La API repite la escala en `apps/api/src/common/brand/brand.ts` y una prueba comprueba que coinciden.
 */

/** Orden fijo del semáforo. */
export const SEM_ORDER = ['rojo', 'naranja', 'amarillo', 'verde', 'gris'] as const;
export type SemColor = (typeof SEM_ORDER)[number];

export const SEMAFORO: Readonly<Record<SemColor, string>> = {
  rojo: '#E5484D', // riesgo crítico, error, fraude, incumplimiento
  naranja: '#F0702A', // riesgo alto, alerta, anomalía, plazo por vencer
  amarillo: '#F2C200', // riesgo medio, precaución, en revisión
  verde: '#3FB68B', // riesgo bajo, conforme, subsanado
  gris: '#8A9496', // sin evaluar, cerrado, no aplica
};

/** Tinta oscura del texto y del ícono sobre cualquier relleno del semáforo. */
export const SEMAFORO_INK = '#0B0E14';

/**
 * Clases completas (Tailwind no genera nombres armados con texto): relleno + tinta oscura. `neutral` es la etiqueta sin color (borde de línea) para lo
 * que no es riesgo ni estado de semáforo, como un borrador o algo en curso.
 */
export const SEM_FILL_CLASS: Readonly<Record<SemColor, string>> = {
  rojo: 'bg-sem-rojo text-sem-ink',
  naranja: 'bg-sem-naranja text-sem-ink',
  amarillo: 'bg-sem-amarillo text-sem-ink',
  verde: 'bg-sem-verde text-sem-ink',
  gris: 'bg-sem-gris text-sem-ink',
};

export type SemTone = SemColor | 'neutral';

export const SEM_NEUTRAL_CLASS = 'border border-nc-line bg-nc-panel text-nc-text';

/** Clases de una etiqueta según su tono (relleno del semáforo o neutra). */
export function semToneClass(tone: SemTone): string {
  return tone === 'neutral' ? SEM_NEUTRAL_CLASS : SEM_FILL_CLASS[tone];
}

// ─── Riesgo en cuatro niveles ───────────────────────────────────────────────────

export type RiskLevel = 'critico' | 'alto' | 'medio' | 'bajo' | 'sin-evaluar';

export interface RiskLevelInfo {
  label: string;
  color: SemColor;
  /** Barras encendidas (de 4). Sin evaluar no enciende ninguna. */
  bars: 0 | 1 | 2 | 3 | 4;
}

export const RISK_LEVELS: Readonly<Record<RiskLevel, RiskLevelInfo>> = {
  critico: { label: 'Crítico', color: 'rojo', bars: 4 },
  alto: { label: 'Alto', color: 'naranja', bars: 3 },
  medio: { label: 'Medio', color: 'amarillo', bars: 2 },
  bajo: { label: 'Bajo', color: 'verde', bars: 1 },
  'sin-evaluar': { label: 'Sin evaluar', color: 'gris', bars: 0 },
};

/** Los cuatro niveles de riesgo, del más grave al más leve. */
export const RISK_LEVEL_ORDER: readonly RiskLevel[] = ['critico', 'alto', 'medio', 'bajo'];

/**
 * Nivel de riesgo a partir de las claves que ya usa el producto (`riskLevel` de la auditoría, `severity` del hallazgo, `riskLevel` de planes y universo).
 * Mínimo e Informativo son Bajo; MUY_ALTO es Crítico; lo desconocido es «sin evaluar» (gris), nunca un color de riesgo inventado.
 */
export function riskLevelFromKey(key: string | null | undefined): RiskLevel {
  switch ((key ?? '').toString().trim().toUpperCase().replace(/[\s-]+/g, '_')) {
    case 'CRITICAL': case 'CRITICO': case 'CRÍTICO': case 'MUY_ALTO': case 'MUY_ALTA': case 'CRITICA': return 'critico';
    case 'HIGH': case 'ALTO': case 'ALTA': return 'alto';
    case 'MEDIUM': case 'MEDIO': case 'MEDIA': case 'MODERATE': case 'MODERADO': return 'medio';
    case 'LOW': case 'BAJO': case 'BAJA': case 'MINIMAL': case 'MINIMO': case 'MÍNIMO': case 'MUY_BAJO': case 'MUY_BAJA': case 'INFORMATIONAL': case 'INFORMATIVO': return 'bajo';
    default: return 'sin-evaluar';
  }
}

// ─── Mapa de calor 5 × 5: probabilidad × impacto ────────────────────────────────

/** Cortes del manual: Bajo 1–4, Medio 5–9, Alto 10–16, Crítico 20–25. El riesgo residual puede dar 17–19 (no es un producto 1–5 × 1–5): es Alto. */
export const HEAT_CUTS = { medio: 5, alto: 10, critico: 20 } as const;

export function riskLevelFromScore(score: number | null | undefined): RiskLevel {
  if (score === null || score === undefined || !Number.isFinite(score) || score <= 0) return 'sin-evaluar';
  if (score >= HEAT_CUTS.critico) return 'critico';
  if (score >= HEAT_CUTS.alto) return 'alto';
  if (score >= HEAT_CUTS.medio) return 'medio';
  return 'bajo';
}

/** Puntaje de una celda: probabilidad × impacto (1 a 5 cada uno). */
export function heatScore(probability: number, impact: number): number {
  return probability * impact;
}

export const HEAT_PROBABILITY_LABELS = ['Muy baja', 'Baja', 'Media', 'Alta', 'Muy alta'] as const; // de 1 a 5
export const HEAT_IMPACT_LABELS = ['Insignificante', 'Menor', 'Moderado', 'Mayor', 'Severo'] as const; // de 1 a 5

// ─── Barras del ícono de riesgo ─────────────────────────────────────────────────

/** Cuatro barras de 16 × 16, alturas 3, 6, 9 y 12 (de izquierda a derecha); las encendidas son las primeras `bars`. */
export const RISK_BAR_PATHS = ['M2.5 14v-3', 'M6.5 14v-6', 'M10.5 14v-9', 'M14.5 14v-12'] as const;
