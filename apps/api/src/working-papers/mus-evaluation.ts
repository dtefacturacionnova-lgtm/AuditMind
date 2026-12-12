import { reliabilityFactor } from './reliability-factor';

/**
 * Evaluación de un muestreo por unidad monetaria (MUS / PPS, NIA 530): error más probable, precisión básica,
 * ampliación de precisión y límite superior de error (UEL).
 *
 * Es el mismo cálculo que corría dentro de `PaperSectionsService.recalculateSamplingEvaluation`, extraído sin
 * cambios para poder probarlo con casos de libro sin necesidad de base de datos.
 */
export interface MusItem {
  /** Valor en libros de la partida examinada. */
  bookValue: number;
  /** Valor en libros − valor auditado (con signo). 0 si no hay diferencia. */
  diff: number;
}

export interface MusEvaluation {
  /** Σ errores de partidas «clave» (≥ intervalo, 100 %) + Σ (tainting × intervalo) de las demás. */
  errorMasProbable: number;
  /** k × intervalo. */
  precisionBasica: number;
  /** Σ (RF(j+1) − RF(j)) × tainting_j × intervalo, con los taintings de mayor a menor. */
  ampliacionPrecision: number;
  /** Precisión básica + error más probable + ampliación de precisión. */
  limiteSuperiorError: number;
  /** Nivel de confianza (%) implícito en k. */
  nivelConfianzaPct: number;
}

/**
 * @param items     partidas examinadas
 * @param interval  intervalo de muestreo (valor total de la población / tamaño de muestra)
 * @param k         factor de confiabilidad con cero errores (k = −ln(riesgo)), p. ej. 3.0 ≈ 95 %
 */
export function evaluateMus(items: MusItem[], interval: number, k: number): MusEvaluation {
  const riskLevel = Math.exp(-k);

  // Partidas «ciertas» (valor en libros ≥ intervalo: se examinan con certeza, su error entra al 100 %) frente a
  // «unidades lógicas» (< intervalo: sujetas a tainting y al margen por riesgo de muestreo).
  const logicalTaintings: number[] = [];
  let certainErrorSum = 0;
  let logicalErrorSum = 0;
  for (const it of items) {
    if (it.diff === 0 || it.bookValue <= 0) continue;
    if (it.bookValue >= interval) {
      certainErrorSum += Math.abs(it.diff);
    } else {
      const tainting = Math.min(1, Math.abs(it.diff) / it.bookValue);
      logicalTaintings.push(tainting);
      logicalErrorSum += tainting * interval;
    }
  }
  logicalTaintings.sort((a, b) => b - a);

  const errorMasProbable = certainErrorSum + logicalErrorSum;
  const precisionBasica = k * interval;

  let ampliacionPrecision = 0;
  for (let j = 0; j < logicalTaintings.length; j++) {
    const incremento = reliabilityFactor(j + 1, riskLevel) - reliabilityFactor(j, riskLevel);
    ampliacionPrecision += incremento * logicalTaintings[j] * interval;
  }

  return {
    errorMasProbable,
    precisionBasica,
    ampliacionPrecision,
    limiteSuperiorError: precisionBasica + errorMasProbable + ampliacionPrecision,
    nivelConfianzaPct: Math.round((1 - riskLevel) * 100),
  };
}
