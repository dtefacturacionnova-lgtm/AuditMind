import { reliabilityFactor } from './reliability-factor';
import { evaluateMus } from './mus-evaluation';

/**
 * Casos de libro del muestreo por unidad monetaria (MUS / PPS).
 * Los factores de confiabilidad son los de las tablas AICPA («Audit Sampling») para el nivel de riesgo indicado.
 */
describe('reliabilityFactor (factores de confiabilidad de la tabla AICPA)', () => {
  const tabla: Array<[number, number, number]> = [
    // [errores, riesgo, factor de la tabla publicada]
    [0, 0.05, 3.0], [1, 0.05, 4.75], [2, 0.05, 6.3], [3, 0.05, 7.76],
    [0, 0.10, 2.31], [1, 0.10, 3.89], [2, 0.10, 5.33],
    [0, 0.01, 4.61], [1, 0.01, 6.64],
  ];
  it.each(tabla)('%i errores, riesgo %f → %f', (n, riesgo, esperado) => {
    expect(reliabilityFactor(n, riesgo)).toBeCloseTo(esperado, 1);
  });

  it('con cero errores es −ln(riesgo)', () => {
    expect(reliabilityFactor(0, 0.05)).toBeCloseTo(-Math.log(0.05), 6);
  });

  it('rechaza niveles de riesgo fuera de (0, 1)', () => {
    expect(reliabilityFactor(0, 0)).toBeNaN();
    expect(reliabilityFactor(0, 1)).toBeNaN();
  });
});

describe('evaluateMus (error más probable, precisión y límite superior de error)', () => {
  const k95 = -Math.log(0.05); // 2.9957 ≈ 3.0
  const intervalo = 10_000;

  it('muestra sin errores: el límite superior es solo la precisión básica', () => {
    const r = evaluateMus(
      [{ bookValue: 5_000, diff: 0 }, { bookValue: 8_000, diff: 0 }],
      intervalo, k95,
    );
    expect(r.errorMasProbable).toBe(0);
    expect(r.ampliacionPrecision).toBe(0);
    expect(r.precisionBasica).toBeCloseTo(29_957.3, 0);
    expect(r.limiteSuperiorError).toBeCloseTo(r.precisionBasica, 6);
    expect(r.nivelConfianzaPct).toBe(95);
  });

  it('caso de libro con dos errores: tainting 20 % y 5 %', () => {
    // Partida 1: libros 2,000, auditado 1,600 → tainting 0.20. Partida 2: libros 4,000, auditado 3,800 → tainting 0.05.
    const r = evaluateMus(
      [{ bookValue: 2_000, diff: 400 }, { bookValue: 4_000, diff: 200 }, { bookValue: 6_000, diff: 0 }],
      intervalo, k95,
    );
    // Error más probable = (0.20 + 0.05) × 10,000
    expect(r.errorMasProbable).toBeCloseTo(2_500, 6);
    // Precisión básica = 2.9957 × 10,000
    expect(r.precisionBasica).toBeCloseTo(29_957.3, 0);
    // Ampliación = (4.7439 − 2.9957 − 1) × 0.20 × 10,000 + (6.2958 − 4.7439 − 1) × 0.05 × 10,000
    expect(r.ampliacionPrecision).toBeCloseTo(0.7482 * 2_000 + 0.5519 * 500, 0);
    expect(r.limiteSuperiorError).toBeCloseTo(29_957.3 + 2_500 + 1_496.4 + 275.95, 0);
  });

  it('un error del 100 % da el factor de tabla para un error (4.75) por el intervalo, no 5.75', () => {
    const r = evaluateMus([{ bookValue: 1_000, diff: 1_000 }], intervalo, k95);
    expect(r.limiteSuperiorError).toBeCloseTo(reliabilityFactor(1, 0.05) * intervalo, 0);
  });

  it('caso de la revisión: tres errores dan unos 74 mil, no 98,801', () => {
    const r = evaluateMus(
      [{ bookValue: 1_000, diff: 1_000 }, { bookValue: 1_000, diff: 1_000 }, { bookValue: 1_000, diff: 200 }],
      1_000_000 / 89, k95,
    );
    expect(r.errorMasProbable).toBeCloseTo(24_719, 0);
    expect(r.limiteSuperiorError).toBeCloseTo(74_015, -1);
  });

  it('los taintings se ordenan de mayor a menor (el orden de las partidas no cambia el resultado)', () => {
    const a = evaluateMus([{ bookValue: 2_000, diff: 400 }, { bookValue: 4_000, diff: 200 }], intervalo, k95);
    const b = evaluateMus([{ bookValue: 4_000, diff: 200 }, { bookValue: 2_000, diff: 400 }], intervalo, k95);
    expect(b.limiteSuperiorError).toBeCloseTo(a.limiteSuperiorError, 9);
  });

  it('una partida con valor ≥ intervalo (clave) entra al 100 % y no amplía la precisión', () => {
    const r = evaluateMus([{ bookValue: 25_000, diff: 3_000 }], intervalo, k95);
    expect(r.errorMasProbable).toBe(3_000);
    expect(r.ampliacionPrecision).toBe(0);
    expect(r.limiteSuperiorError).toBeCloseTo(k95 * intervalo + 3_000, 6);
  });

  it('un tainting mayor a 100 % se limita a 100 %', () => {
    // Libros 1,000, auditado −500 → diferencia 1,500 (150 %): el tainting se acota a 1.0
    const r = evaluateMus([{ bookValue: 1_000, diff: 1_500 }], intervalo, k95);
    expect(r.errorMasProbable).toBeCloseTo(intervalo, 6);
  });

  it('un error en una partida con saldo cero o negativo entra completo (no se descarta)', () => {
    const r = evaluateMus([{ bookValue: 0, diff: -80_000 }, { bookValue: -100, diff: 50 }], intervalo, k95);
    expect(r.errorMasProbable).toBe(80_050);
    expect(r.limiteSuperiorError).toBeCloseTo(r.precisionBasica + 80_050, 6);
  });

  it('nunca proyecta menos de lo encontrado: una subvaluación de 80,000 sobre libros 1,000', () => {
    const r = evaluateMus([{ bookValue: 1_000, diff: -80_000 }], intervalo, k95);
    expect(r.errorMasProbable).toBe(80_000);
  });

  it('el límite superior crece con cada error adicional', () => {
    const uno = evaluateMus([{ bookValue: 2_000, diff: 400 }], intervalo, k95).limiteSuperiorError;
    const dos = evaluateMus([{ bookValue: 2_000, diff: 400 }, { bookValue: 3_000, diff: 300 }], intervalo, k95).limiteSuperiorError;
    expect(dos).toBeGreaterThan(uno);
  });

  it('con más confianza (k mayor) el límite superior sube', () => {
    const items = [{ bookValue: 2_000, diff: 400 }];
    const k90 = -Math.log(0.10);
    const k99 = -Math.log(0.01);
    expect(evaluateMus(items, intervalo, k99).limiteSuperiorError)
      .toBeGreaterThan(evaluateMus(items, intervalo, k90).limiteSuperiorError);
  });
});
