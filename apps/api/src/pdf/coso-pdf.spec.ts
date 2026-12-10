import { renderCosoResultsBlock } from './coso-pdf';

const sec = (sectionKey: string, si: number, no: number) => ({
  sectionKey,
  value: [
    ...Array.from({ length: si }, (_, i) => ({ Principio: 'P1 — x', Pregunta: `q${i}`, Respuesta: 'Sí' })),
    ...Array.from({ length: no }, (_, i) => ({ Principio: 'P1 — x', Pregunta: `n${i}`, Respuesta: 'No' })),
  ],
});

describe('renderCosoResultsBlock', () => {
  it('con evaluación incompleta muestra «Evaluación incompleta» y no un puntaje ni una banda', () => {
    const html = renderCosoResultsBlock([sec('S1', 1, 3), sec('S2', 3, 1)]);
    expect(html).toContain('Evaluación incompleta: faltan 3 de 5 componentes');
    expect(html).not.toContain('/ 400');
    expect(html).toContain('sin evaluar');
  });

  it('con los 5 componentes evaluados muestra el puntaje con un decimal y la banda', () => {
    const html = renderCosoResultsBlock(['S1', 'S2', 'S3', 'S4', 'S5'].map(k => sec(k, 4, 0)));
    expect(html).toContain('100.0');
    expect(html).toContain('/ 400');
    expect(html).not.toContain('Evaluación incompleta');
  });

  it('la matriz de bandas no deja huecos entre 175 y 176', () => {
    const html = renderCosoResultsBlock(['S1', 'S2', 'S3', 'S4', 'S5'].map(k => sec(k, 4, 0)));
    expect(html).toContain('hasta 175');
    expect(html).toContain('más de 175 hasta 250');
    expect(html).not.toContain('176');
  });
});
