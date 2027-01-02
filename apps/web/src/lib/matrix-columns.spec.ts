import { parseColumnsFromAiHint, columnOptions, keepsFullName } from './matrix-columns';

describe('parseColumnsFromAiHint', () => {
  it('no pega la ayuda al último encabezado cuando la oración siguiente empieza con «#»', () => {
    expect(parseColumnsFromAiHint('Columnas: # AJE | Monto Debe | Estado. # AJE con formato AJE-001. Estado: Propuesto.'))
      .toEqual(['# AJE', 'Monto Debe', 'Estado']);
  });

  it('no corta en abreviaturas', () => {
    expect(parseColumnsFromAiHint('Columnas: Cuenta | Cambio vs. Año anterior.')).toEqual(['Cuenta', 'Cambio vs. Año anterior.']);
  });
});

describe('opciones de una columna', () => {
  it.each([
    ['Respuesta (Sí/No/N-A)', ['Sí', 'No', 'N-A']],
    ['Cumple (Sí/No/N/A)', ['Sí', 'No', 'N/A']],
    ['Posición del área (Acepta / Rechaza / Acepta con condiciones)', ['Acepta', 'Rechaza', 'Acepta con condiciones']],
    ['RI (BAJO/MODERADO/ALTO/MUY_ALTO — de PT-A2 S4)', ['BAJO', 'MODERADO', 'ALTO', 'MUY_ALTO']],
    ['Riesgo Inherente heredado (opcional — Bajo/Moderado/Alto/Muy Alto)', ['Bajo', 'Moderado', 'Alto', 'Muy Alto']],
    ['Materialidad (🔴 >MG / 🟡 ME-MG / 🟢 <ME, de S6)', ['🔴 >MG', '🟡 ME-MG', '🟢 <ME']],
    ['Variación (🔴 Crítica / 🟡 Moderada / 🟢 Estable, de S1/S7)', ['🔴 Crítica', '🟡 Moderada', '🟢 Estable']],
    ['Criticidad (A/M/B).', ['A', 'M', 'B']],
  ])('%s se elige de una lista', (col, options) => expect(columnOptions(col)).toEqual(options));

  it.each([
    'Autoriza (persona/rol)', 'Respondido por (Nombre / Cargo)', 'Comunicado (Sí/No/Fecha)', 'Ref. Control (PT-A3/PT-ITGC)',
    'Intervalo de muestreo (I = Universo / n)', 'Afirmaciones clave (Existencia / Integridad / Valuación)',
    'Base (monto pagado/determinado de ese tributo)', 'Estado general (N implementados / N parciales / N no implementados)', 'Observaciones',
  ])('%s se escribe libre', (col) => expect(columnOptions(col)).toBeNull());

  it('el nombre con que se guarda la columna no cambia', () => {
    expect(keepsFullName('Respuesta (Sí/No/N-A)')).toBe(true);
    expect(keepsFullName('Autoriza (persona/rol)')).toBe(true);
    expect(keepsFullName('Posición del área (Acepta / Rechaza / Acepta con condiciones)')).toBe(false);
  });
});
