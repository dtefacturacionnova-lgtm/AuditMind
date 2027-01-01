import { coverageNote, rankedRows, tableForAi } from './table-for-ai';

const risks = (n: number) => Array.from({ length: n }, (_, i) => ({
  '#': String(i + 1), _origen: 'x', 'Área / Ciclo': `Área ${i + 1}`, 'Descripción del riesgo': `Riesgo ${i + 1}`, Nivel: i === n - 1 ? 'Muy Alto' : 'Bajo',
}));

describe('tableForAi', () => {
  it('manda el contenido de las filas, sin columnas internas', () => {
    const t = tableForAi(risks(2), 1000)!;
    expect(t.text).toContain('Descripción del riesgo: Riesgo 1');
    expect(t.text).not.toMatch(/_origen|#/);
    expect(coverageNote(t)).toBe('');
  });

  it('si no caben todas, entran las de mayor riesgo y se dice cuántas', () => {
    const t = tableForAi(risks(30), 300)!;
    expect(t.text.split('\n')[0]).toContain('Riesgo 30');
    expect(t.used).toBeLessThan(30);
    expect(t.text.length).toBeLessThanOrEqual(300);
    expect(coverageNote(t)).toBe(`(${t.used} de 30 filas, las de mayor riesgo primero)`);
  });

  it('una fila más larga que el tope se recorta, no desaparece', () => {
    const t = tableForAi([{ Riesgo: 'x'.repeat(900) }], 100, 900)!;
    expect(t.used).toBe(1);
    expect(t.text.length).toBeLessThanOrEqual(100);
  });

  it('«Sí» en riesgo significativo o de fraude pesa como alto', () => {
    const rows = rankedRows([{ Riesgo: 'a', RMM: 'MODERADO' }, { Riesgo: 'b', '¿Riesgo de fraude?': 'Sí' }, { Riesgo: 'c', RMM: 'MUY_ALTO' }]);
    expect(rows.map((r) => r.Riesgo)).toEqual(['c', 'b', 'a']);
  });

  it('sin filas escritas no es una tabla', () => {
    for (const v of [null, 'texto', [], [{ '#': '1', _id: 'x', Riesgo: '' }], ['uno']]) expect(tableForAi(v, 500)).toBeNull();
  });
});
