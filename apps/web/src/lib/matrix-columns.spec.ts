import { parseColumnsFromAiHint } from './matrix-columns';

describe('parseColumnsFromAiHint', () => {
  it('no pega la ayuda al último encabezado cuando la oración siguiente empieza con «#»', () => {
    expect(parseColumnsFromAiHint('Columnas: # AJE | Monto Debe | Estado. # AJE con formato AJE-001. Estado: Propuesto.'))
      .toEqual(['# AJE', 'Monto Debe', 'Estado']);
  });

  it('no corta en abreviaturas', () => {
    expect(parseColumnsFromAiHint('Columnas: Cuenta | Cambio vs. Año anterior.')).toEqual(['Cuenta', 'Cambio vs. Año anterior.']);
  });
});
