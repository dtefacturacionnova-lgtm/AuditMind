import { COSO_COMPONENTS, computeCosoAuditScore, computeCosoComponent, cosoBandFor } from './coso-score.util';

/** Filas de una sección MATRIX COSO: por principio, un arreglo de respuestas ('Sí' | 'No' | 'N-A' | ''). */
function filas(porPrincipio: Record<string, string[]>): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const [principio, resp] of Object.entries(porPrincipio)) {
    resp.forEach((r, i) => out.push({ Principio: principio, Pregunta: `${principio} pregunta ${i + 1}`, Respuesta: r }));
  }
  return out;
}
/** Secciones S1..S5 con una confianza fija por componente (Sí/No sobre 1 principio de 4 preguntas). */
function seccionesConSi(siPorComponente: Partial<Record<'S1' | 'S2' | 'S3' | 'S4' | 'S5', number>>): Map<string, unknown> {
  const m = new Map<string, unknown>();
  for (const [k, si] of Object.entries(siPorComponente)) {
    const resp = Array.from({ length: 4 }, (_, i) => (i < (si as number) ? 'Sí' : 'No'));
    m.set(k, filas({ 'P1 — Principio de prueba': resp }));
  }
  return m;
}

describe('cosoBandFor — bandas por cota superior inclusiva, sin huecos', () => {
  const casos: [number, string][] = [
    [100, 'Efectivo'], [175, 'Efectivo'], [175.01, 'Confiable'], [250, 'Confiable'], [250.01, 'Poco Confiable'],
    [325, 'Poco Confiable'], [325.01, 'No Confiable'], [400, 'No Confiable'],
    [175.4, 'Confiable'], [250.6, 'Poco Confiable'], [325.9, 'No Confiable'],
  ];
  it.each(casos)('puntaje %p → %s', (score, banda) => {
    expect(cosoBandFor(score).label).toBe(banda);
  });
  it('todo puntaje de 100 a 400 (paso 0.01) cae en la banda que dicen las cotas, sin huecos', () => {
    for (let c = 10000; c <= 40000; c += 1) {
      const x = c / 100;
      const esperado = x <= 175 ? 'Efectivo' : x <= 250 ? 'Confiable' : x <= 325 ? 'Poco Confiable' : 'No Confiable';
      expect(cosoBandFor(x).label).toBe(esperado);
    }
  });
});

describe('computeCosoComponent — N/A no cuenta', () => {
  it('un componente con solo N-A o sin respuestas queda sin evaluar', () => {
    const meta = COSO_COMPONENTS[0];
    expect(computeCosoComponent(filas({ 'P1 x': ['N-A', 'N/A', ''] }), meta).evaluated).toBe(false);
    expect(computeCosoComponent([], meta).evaluated).toBe(false);
    expect(computeCosoComponent(filas({ 'P1 x': ['Sí', 'N-A'] }), meta).evaluated).toBe(true);
  });
});

describe('computeCosoAuditScore — evaluación incompleta', () => {
  it.each([
    [0, {}],
    [1, { S1: 4 }],
    [4, { S1: 4, S2: 4, S3: 4, S4: 4 }],
  ])('con %p componentes evaluados no hay puntaje ni banda', (n, datos) => {
    const r = computeCosoAuditScore('a1', seccionesConSi(datos));
    expect(r.componentsEvaluated).toBe(n);
    expect(r.componentsTotal).toBe(5);
    expect(r.complete).toBe(false);
    expect(r.totalScore).toBeNull();
    expect(r.band).toBeNull();
    expect(r.confidencePct).toBeNull();
  });

  it('un componente en N-A cuenta como no evaluado', () => {
    const m = seccionesConSi({ S1: 4, S2: 4, S3: 4, S4: 4 });
    m.set('S5', filas({ 'P1 x': ['N-A', 'N-A'] }));
    expect(computeCosoAuditScore('a1', m).complete).toBe(false);
  });

  it('con 5 componentes todo Sí → 100 «Efectivo»; todo No → 400 «No Confiable»', () => {
    const si = computeCosoAuditScore('a1', seccionesConSi({ S1: 4, S2: 4, S3: 4, S4: 4, S5: 4 }));
    expect(si.complete).toBe(true);
    expect(si.totalScore).toBe(100);
    expect(si.band).toBe('Efectivo');
    expect(si.confidencePct).toBe(100);
    const no = computeCosoAuditScore('a1', seccionesConSi({ S1: 0, S2: 0, S3: 0, S4: 0, S5: 0 }));
    expect(no.totalScore).toBe(400);
    expect(no.band).toBe('No Confiable');
    expect(no.confidencePct).toBe(0);
  });

  it('con 5 componentes la fórmula no cambia: riesgo = 4 − confianza×3, promedio × peso', () => {
    // confianzas: S1 75% (3/4), S2 50%, S3 25%, S4 100%, S5 0%
    const r = computeCosoAuditScore('a1', seccionesConSi({ S1: 3, S2: 2, S3: 1, S4: 4, S5: 0 }));
    const esperado = (4 - 0.75 * 3) * 25 + (4 - 0.5 * 3) * 25 + (4 - 0.25 * 3) * 20 + (4 - 1 * 3) * 15 + (4 - 0 * 3) * 15;
    expect(r.totalScore).toBe(Math.round(esperado * 10) / 10);
    expect(r.complete).toBe(true);
    expect(r.band).toBe(cosoBandFor(esperado).label);
  });

  it('el total 175 exacto queda «Efectivo» (cota superior inclusiva)', () => {
    const r = computeCosoAuditScore('a1', seccionesConSi({ S1: 3, S2: 3, S3: 3, S4: 3, S5: 3 }));
    expect(r.totalScore).toBe(175);
    expect(r.band).toBe('Efectivo');
  });

  it('la banda sigue la cifra mostrada (1 decimal): 246.3 → «Confiable», 250.0x se redondea antes de clasificar', () => {
    const r = computeCosoAuditScore('a1', seccionesConSi({ S1: 3, S2: 2, S3: 1, S4: 4, S5: 0 }));
    expect(r.totalScore).toBe(246.3);
    expect(r.band).toBe('Confiable');
  });
});
