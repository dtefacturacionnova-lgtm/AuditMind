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
  /** Σ (RF(j+1) − RF(j) − 1) × tainting_j × intervalo, con los taintings de mayor a menor. El «− 1» es porque el error proyectado ya se suma aparte. */
  ampliacionPrecision: number;
  /** Precisión básica + error más probable + ampliación de precisión. */
  limiteSuperiorError: number;
  /** Nivel de confianza (%) implícito en k. */
  nivelConfianzaPct: number;
}

/**
 * Frase final del recálculo (PT-NIA530 S4). Solo dice «dentro de los límites» cuando TODAS las áreas se
 * pudieron evaluar y ninguna pide nada.
 */
export function samplingSummary(acciones: string[]): string {
  const count = (...keys: string[]) => acciones.filter(a => keys.includes(a)).length;
  const grupos: Array<[number, string]> = [
    [count('PROPONER_AJUSTE', 'MODIFICAR_OPINION'), 'con ajuste propuesto o efecto en la opinión'],
    [count('CONTROL_NO_EFECTIVO'), 'con control no efectivo'],
    [count('AMPLIAR_MUESTRA'), 'con muestra por ampliar'],
    [count('MUESTRA_INCOMPLETA'), 'con muestra incompleta'],
    [count('SIN_EVALUAR'), 'sin poder evaluarse'],
    [count('CERCA_DEL_LIMITE'), 'cerca del límite'],
  ];
  const partes = grupos.filter(([n]) => n > 0).map(([n, texto]) => `${n} ${texto}`);
  return partes.length > 0
    ? `Áreas: ${partes.join(', ')}. Revisa cada una antes de concluir.`
    : 'Todas las áreas evaluadas quedan dentro de los límites definidos.';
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
    if (it.diff === 0) continue;
    const encontrado = Math.abs(it.diff);
    if (it.bookValue <= 0 || it.bookValue >= interval) {
      // Partida clave (≥ intervalo) o fuera de la población por unidad monetaria (saldo cero o negativo): error conocido, al 100 %.
      certainErrorSum += encontrado;
    } else {
      const tainting = Math.min(1, encontrado / it.bookValue);
      logicalTaintings.push(tainting);
      // Nunca se proyecta menos de lo que ya se encontró (una subvaluación puede superar incluso el intervalo).
      logicalErrorSum += Math.max(tainting * interval, encontrado);
    }
  }
  logicalTaintings.sort((a, b) => b - a);

  const errorMasProbable = certainErrorSum + logicalErrorSum;
  const precisionBasica = k * interval;

  let ampliacionPrecision = 0;
  for (let j = 0; j < logicalTaintings.length; j++) {
    const incremento = Math.max(0, reliabilityFactor(j + 1, riskLevel) - reliabilityFactor(j, riskLevel) - 1);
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
