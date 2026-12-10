import { deriveColumns, findGroupColumn, isNotApplicableAnswer, orderColumns, readStoredColumns, tallyByGroup, withStoredColumns, type MatrixRow } from './matrix-columns';

const COLS = ['Principio', 'Pregunta', 'Respuesta (Sí/No/N-A)', 'Evidencia y Observaciones'];

/** Simula el viaje por jsonb de Postgres: claves ordenadas por longitud y luego alfabéticamente. */
function viajeJsonb(row: MatrixRow): MatrixRow {
  const keys = Object.keys(row).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(keys.map(k => [k, row[k]]));
}
const fila = (principio: string, pregunta: string, respuesta: string): MatrixRow =>
  ({ Principio: principio, Pregunta: pregunta, 'Respuesta (Sí/No/N-A)': respuesta, 'Evidencia y Observaciones': '' });

describe('orden de columnas tras guardar y recargar', () => {
  it('el viaje por jsonb desordena las claves (el defecto original)', () => {
    expect(Object.keys(viajeJsonb(fila('P1', 'q', 'Sí')))[0]).toBe('Pregunta');
  });

  it('con `_cols` guardado el orden se conserva, aunque el jsonb reordene las claves', () => {
    const guardadas = [withStoredColumns(fila('P1', 'q1', 'Sí'), COLS)].map(viajeJsonb);
    expect(deriveColumns(guardadas)[0]).toBe('Pregunta');           // sin orden guardado: mal
    expect(orderColumns(guardadas)).toEqual(COLS);                  // con `_cols`: bien
  });

  it('agregar una columna y recargar mantiene el orden y deja la nueva al final', () => {
    const cols = [...COLS, 'Columna 5'];
    const filas = [withStoredColumns({ ...fila('P1', 'q1', 'Sí'), 'Columna 5': 'x' }, cols)].map(viajeJsonb);
    expect(orderColumns(filas)).toEqual(cols);
  });

  it('un papel guardado antes del cambio (sin `_cols`) usa el orden de la plantilla', () => {
    const viejas = [fila('P1', 'q1', 'Sí')].map(viajeJsonb);
    expect(readStoredColumns(viejas)).toBeNull();
    expect(orderColumns(viejas, COLS)).toEqual(COLS);
  });

  it('claves fuera de la plantilla o del orden guardado se agregan al final sin perderse', () => {
    const filas = [{ ...fila('P1', 'q1', 'Sí'), Extra: 'x' }].map(viajeJsonb);
    expect(orderColumns(filas, COLS)).toEqual([...COLS, 'Extra']);
    const sinUna = [withStoredColumns(fila('P1', 'q1', 'Sí'), ['Pregunta', 'Principio'])].map(viajeJsonb);
    expect(orderColumns(sinUna).slice(0, 2)).toEqual(['Pregunta', 'Principio']);
    expect(orderColumns(sinUna)).toHaveLength(4);
  });

  it('`_cols` no es una columna de datos', () => {
    expect(deriveColumns([withStoredColumns(fila('P1', 'q', 'Sí'), COLS)])).not.toContain('_cols');
  });
});

describe('agrupación por Principio', () => {
  it('localiza la columna por nombre, no por posición', () => {
    expect(findGroupColumn(['Pregunta', 'Principio', 'Respuesta (Sí/No/N-A)'])).toBe('Principio');
    expect(findGroupColumn(['Pregunta', 'PRINCIPIO COSO'])).toBe('PRINCIPIO COSO');
  });
  it('sin columna «Principio» conserva el comportamiento previo (la primera)', () => {
    expect(findGroupColumn(['Área', 'Riesgo', 'Respuesta (Sí/No)'])).toBe('Área');
    expect(findGroupColumn(['Única'])).toBeNull();
  });

  it('«X/Y Sí» por principio con N/A fuera del conteo', () => {
    const rows = [
      fila('P1', 'a', 'Sí'), fila('P1', 'b', 'No'), fila('P1', 'c', 'N-A'), fila('P1', 'd', ''),
      fila('P2', 'e', 'Sí'), fila('P2', 'f', 'Sí'),
      fila('P3', 'g', 'N-A'),
    ];
    const t = tallyByGroup(rows, 'Principio', 'Respuesta (Sí/No/N-A)', 'Sí');
    expect(t.get('P1')).toEqual({ positive: 1, total: 2 });
    expect(t.get('P2')).toEqual({ positive: 2, total: 2 });
    expect(t.get('P3')).toEqual({ positive: 0, total: 0 });
  });

  it.each([['N-A', true], ['N/A', true], ['na', true], ['No aplica', true], ['No', false], ['Sí', false]])('%p N/A → %p', (a, esperado) => {
    expect(isNotApplicableAnswer(a)).toBe(esperado);
  });
});
