import { binomialUpperRate, exceedsTolerableRate, hypergeometricCdf, requiredAttributeSample } from './reliability-factor';

describe('atributos con población conocida (hipergeométrica)', () => {
  // Los mismos casos están en apps/ai-service/tests/test_sampling.py: el tamaño de muestra y la evaluación deben coincidir.
  const CASES = [
    { population: 100, tolerable: 5, deviations: 0, n: 45 },
    { population: 50, tolerable: 5, deviations: 0, n: 31 },
    { population: 12, tolerable: 10, deviations: 0, n: 9 },
    { population: 200, tolerable: 5, deviations: 1, n: 78 },
  ];

  it.each(CASES)('la muestra calculada basta y una menos no ($n de $population)', ({ population, tolerable, deviations, n }) => {
    const exceeds = (size: number) =>
      exceedsTolerableRate(binomialUpperRate(deviations, size, 0.05, population) * 100, tolerable, size, population);
    expect(exceeds(n)).toBe(false);
    expect(exceeds(n - 1)).toBe(true);
    expect(requiredAttributeSample(deviations, tolerable, 0.05, population)).toBe(n);
  });

  it('probabilidad calculada a mano: 2 de 5 con 2 casos, sin ver ninguno = 3/10', () => {
    expect(hypergeometricCdf(0, 5, 2, 2)).toBeCloseTo(0.3, 12);
    expect(hypergeometricCdf(1, 5, 2, 2)).toBeCloseTo(0.9, 12);
    expect(hypergeometricCdf(0, 5, 4, 2)).toBe(0); // con un solo ítem limpio es imposible no ver ninguno
  });

  it('examinada toda la población no queda riesgo de muestreo', () => {
    expect(binomialUpperRate(5, 100, 0.05, 100)).toBe(0.05);
    expect(exceedsTolerableRate(5, 5, 100, 100)).toBe(false);
  });

  it('sin población, o con una muy grande, es la binomial de siempre', () => {
    expect(binomialUpperRate(0, 59, 0.05) * 100).toBeCloseTo(4.95, 2);
    expect(binomialUpperRate(0, 59, 0.05, 900_000) * 100).toBeCloseTo(4.95, 2);
    expect(requiredAttributeSample(0, 5, 0.05, null)).toBeNull();
  });
});
