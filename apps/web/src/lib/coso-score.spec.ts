import { COSO_BAND_DEFS, computeCosoComponent, computeCosoTotals, cosoBandFor, COSO_COMPONENTS } from './coso-score';

const filas = (resp: string[]) => resp.map((r, i) => ({ Principio: 'P1 — x', Pregunta: `q${i}`, Respuesta: r }));
const secciones = (si: Record<string, number>) => (key: string) =>
  key in si ? filas(Array.from({ length: 4 }, (_, i) => (i < si[key] ? 'Sí' : 'No'))) : undefined;

describe('cosoBandFor — cota superior inclusiva, sin huecos', () => {
  it.each([
    [100, 'Efectivo'], [175, 'Efectivo'], [175.01, 'Confiable'], [250, 'Confiable'], [250.01, 'Poco Confiable'],
    [325, 'Poco Confiable'], [325.01, 'No Confiable'], [400, 'No Confiable'],
    [175.4, 'Confiable'], [250.6, 'Poco Confiable'], [325.9, 'No Confiable'],
  ])('%p → %s', (score, banda) => { expect(cosoBandFor(score).label).toBe(banda); });

  it('cada puntaje de 100 a 400 (paso 0.01) tiene la banda que dicen las cotas', () => {
    for (let c = 10000; c <= 40000; c += 1) {
      const x = c / 100;
      expect(cosoBandFor(x).label).toBe(x <= 175 ? 'Efectivo' : x <= 250 ? 'Confiable' : x <= 325 ? 'Poco Confiable' : 'No Confiable');
    }
  });
  it('los rótulos de la matriz no dejan huecos', () => {
    expect(COSO_BAND_DEFS.map(b => b.pointsLabel)).toEqual(['hasta 175', 'más de 175 hasta 250', 'más de 250 hasta 325', 'más de 325 hasta 400']);
  });
});

describe('computeCosoComponent / computeCosoTotals', () => {
  it('sin ninguna pregunta Sí/No (solo N-A o vacías) el componente queda sin evaluar', () => {
    expect(computeCosoComponent(filas(['N-A', 'N/A', '']), COSO_COMPONENTS[0]).evaluated).toBe(false);
    expect(computeCosoComponent(undefined, COSO_COMPONENTS[0]).evaluated).toBe(false);
    expect(computeCosoComponent(filas(['Sí', 'N-A']), COSO_COMPONENTS[0]).evaluated).toBe(true);
  });

  it.each([
    [0, {}], [1, { S1: 4 }], [4, { S1: 4, S2: 4, S3: 4, S4: 4 }],
  ])('con %p componentes evaluados no hay puntaje, confianza ni banda', (n, datos) => {
    const t = computeCosoTotals(secciones(datos));
    expect(t.componentsEvaluated).toBe(n);
    expect(t.complete).toBe(false);
    expect(t.totalScore).toBeNull();
    expect(t.totalConfidencePct).toBeNull();
    expect(t.band).toBeNull();
  });

  it('con 5 componentes: fórmula idéntica a la anterior (riesgo = 4 − conf×3, promedio × peso)', () => {
    const t = computeCosoTotals(secciones({ S1: 3, S2: 2, S3: 1, S4: 4, S5: 0 }));
    const esperado = (4 - 0.75 * 3) * 25 + (4 - 0.5 * 3) * 25 + (4 - 0.25 * 3) * 20 + (4 - 3) * 15 + 4 * 15;
    expect(t.complete).toBe(true);
    expect(t.totalScore).toBe(Math.round(esperado * 10) / 10); // 246.3
    expect(t.band?.label).toBe('Confiable');
  });

  it('todo Sí = 100 Efectivo; todo No = 400 No Confiable', () => {
    expect(computeCosoTotals(secciones({ S1: 4, S2: 4, S3: 4, S4: 4, S5: 4 })).totalScore).toBe(100);
    const peor = computeCosoTotals(secciones({ S1: 0, S2: 0, S3: 0, S4: 0, S5: 0 }));
    expect(peor.totalScore).toBe(400);
    expect(peor.band?.label).toBe('No Confiable');
  });
});
