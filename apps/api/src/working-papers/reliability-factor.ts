/**
 * Factores de confiabilidad para evaluación de muestreo MUS/PPS (NIA 530).
 *
 * En vez de una tabla AICPA hardcodeada (fácil de transcribir mal), se resuelve
 * numéricamente la relación matemática exacta detrás de esas tablas: el factor
 * de confiabilidad para n errores a un nivel de riesgo dado es el valor λ de una
 * distribución de Poisson tal que P(X ≤ n | Poisson(λ)) = nivel de riesgo.
 * Para n=0 esto se reduce a λ = -ln(nivelDeRiesgo) — la misma fórmula que ya usa
 * este papel para el factor "k" de S1/S3 (Bajo=3.0 ⇢ 95%, Medio=1.9 ⇢ 85%, Alto=0.9 ⇢ 60%).
 */

function poissonCDF(lambda: number, n: number): number {
  if (lambda <= 0) return 1;
  let term = Math.exp(-lambda);
  let sum = term;
  for (let i = 1; i <= n; i++) {
    term *= lambda / i;
    sum += term;
  }
  return sum;
}

/**
 * Factor de confiabilidad para `n` errores (logical units) a un nivel de riesgo
 * `riskLevel` (ej. 0.05 = 95% de confianza). Resuelto por bisección — 80
 * iteraciones dan precisión sobrada para uso monetario.
 */
export function reliabilityFactor(n: number, riskLevel: number): number {
  if (!(riskLevel > 0) || !(riskLevel < 1)) return NaN;
  let lo = 0;
  let hi = 60; // suficiente incluso para riskLevel muy pequeño y n grande
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (poissonCDF(mid, n) > riskLevel) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Nivel de confianza (%) implícito en un factor k ya calculado (k = RF(0, riesgo) = -ln(riesgo)). */
export function confidenceFromK(k: number): number {
  return (1 - Math.exp(-k)) * 100;
}

/** Nivel de riesgo (0-1) implícito en un factor k ya calculado. */
export function riskFromK(k: number): number {
  return Math.exp(-k);
}

/** Con un millón de ítems o más la binomial da lo mismo que la hipergeométrica. */
function isFinitePopulation(population?: number | null): population is number {
  return population != null && Number.isInteger(population) && population > 0 && population < 1_000_000;
}

function logCombinations(total: number, chosen: number): number {
  const k = Math.min(chosen, total - chosen);
  if (k < 0) return -Infinity;
  let sum = 0;
  for (let j = 1; j <= k; j++) sum += Math.log((total - k + j) / j);
  return sum;
}

/** P(X ≤ deviations) al examinar `n` ítems, sin reposición, de una población con `cases` desviaciones. */
export function hypergeometricCdf(deviations: number, population: number, cases: number, n: number): number {
  const clean = population - cases;
  const first = Math.max(0, n - clean);
  const last = Math.min(deviations, cases, n);
  if (first > last) return deviations >= Math.min(cases, n) ? 1 : 0;
  let term = Math.exp(logCombinations(cases, first) + logCombinations(clean, n - first) - logCombinations(population, n));
  let sum = term;
  for (let x = first; x < last; x++) {
    term *= ((cases - x) * (n - x)) / ((x + 1) * (clean - n + x + 1));
    sum += term;
  }
  return Math.min(1, sum);
}

/** Mayor número de desviaciones que la población todavía podría tener: con una más, ver tan pocas sería menos probable que el riesgo. */
function finiteUpperDeviations(deviations: number, n: number, riskLevel: number, population: number): number {
  let lo = deviations;                         // siempre posible
  let hi = population - (n - deviations) + 1;  // imposible: ya se vieron n − deviations ítems conformes
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (hypergeometricCdf(deviations, population, mid, n) > riskLevel + 1e-12) lo = mid; else hi = mid;
  }
  return lo;
}

/**
 * ¿La cota pasa de la tasa tolerable? En una muestra de población conocida la cota es un número entero de casos que NO se puede
 * descartar, así que igualar la tolerable tampoco alcanza (es la regla con la que se calculó el tamaño). Examinada toda la
 * población ya no hay riesgo de muestreo: igualarla sí se acepta.
 */
export function exceedsTolerableRate(upperPct: number, tolerablePct: number, n: number, population?: number | null): boolean {
  return isFinitePopulation(population) && n < population ? upperPct >= tolerablePct - 1e-9 : upperPct > tolerablePct + 1e-9;
}

/** Muestra total con la que `deviations` desviaciones bastarían para aceptar la tasa tolerable; null si la población no es conocida. */
export function requiredAttributeSample(deviations: number, tolerablePct: number, riskLevel: number, population?: number | null): number | null {
  if (!isFinitePopulation(population)) return null;
  const cases = Math.ceil((population * tolerablePct) / 100 - 1e-9);
  let lo = deviations;
  let hi = population;
  while (hi - lo > 1) {                        // a más ítems examinados, menos probable ver tan pocas
    const mid = Math.floor((lo + hi) / 2);
    if (hypergeometricCdf(deviations, population, cases, mid) > riskLevel + 1e-12) lo = mid; else hi = mid;
  }
  return hi;
}

/**
 * Cota superior exacta (binomial) de la tasa de desviación de un muestreo por atributos, como proporción 0-1. Es la misma base de la
 * tabla con la que se calcula el tamaño de muestra (59 ítems sin desviaciones al 95 % → 4.95 %). Con la población conocida usa la
 * hipergeométrica, igual que la calculadora.
 */
export function binomialUpperRate(deviations: number, n: number, riskLevel: number, population?: number | null): number {
  if (!(n > 0) || !(riskLevel > 0) || !(riskLevel < 1)) return NaN;
  if (deviations >= n) return 1;
  if (population != null && n >= population) return deviations / n;
  if (isFinitePopulation(population)) return finiteUpperDeviations(deviations, n, riskLevel, population) / population;
  const size = n;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 60; i++) {
    const p = (lo + hi) / 2;
    let term = Math.pow(1 - p, size);
    let cdf = term;
    for (let x = 1; x <= deviations; x++) {
      term *= ((size - x + 1) / x) * (p / (1 - p));
      cdf += term;
    }
    if (cdf > riskLevel) lo = p; else hi = p;
  }
  return (lo + hi) / 2;
}
