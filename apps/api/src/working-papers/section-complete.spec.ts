import { readFileSync } from 'fs';
import { join } from 'path';
import { isProgramDone, isSectionComplete } from './section-complete';

const done = (fieldType: string, value: unknown, extra = {}) => isSectionComplete({ fieldType, value, ...extra });

describe('regla única de sección completa', () => {
  it('la copia de la web es idéntica', () => {
    const read = (p: string) => readFileSync(join(__dirname, p), 'utf8').replace(/\r\n/g, '\n');
    expect(read('../../../web/src/lib/section-complete.ts')).toBe(read('section-complete.ts'));
  });

  it.each([
    ['CURRENCY', 50000], ['CURRENCY', '50,000.00'], ['NUMBER', 0], ['DATE', '2026-12-31'], ['BOOLEAN', false], ['ENUM_SELECT', 'ALTO'], ['TEXTAREA', 'No aplica'],
    ['MATRIX', [{ Riesgo: '' }, { Riesgo: 'Ingresos' }]], ['MATRIX', '[{"Riesgo":"Ingresos"}]'], ['CHECKLIST', { items: [{ value: 'NO' }], conclusion: '' }],
  ])('%s con %j está completa', (type, value) => expect(done(type as string, value)).toBe(true));

  it.each([
    ['CURRENCY', ''], ['NUMBER', null], ['NUMBER', 'pendiente'], ['BOOLEAN', null], ['TEXTAREA', '  '], ['TEXTAREA', '<p>&nbsp;</p>'],
    ['MATRIX', []], ['MATRIX', [{ _rowId: 'x', Riesgo: '', Nivel: ' ' }]], ['MATRIX', '{}'], ['CHECKLIST', { items: [{ value: 'SI' }, { value: '' }] }],
    ['FLOWCHART', { nodes: [], edges: [] }],
  ])('%s con %j no está completa', (type, value) => expect(done(type as string, value)).toBe(false));

  it('las columnas que llegan de otra tabla no cuentan como trabajo hecho', () => {
    const linked = { linkedFrom: { keyColumns: ['Control'] } };
    expect(done('MATRIX', [{ Control: 'Conciliación', Resultado: '' }], linked)).toBe(false);
    expect(done('MATRIX', [{ Control: 'Conciliación', Resultado: 'Efectivo' }], linked)).toBe(true);
  });

  it('el programa termina cuando cada procedimiento tiene conclusión o no aplica', () => {
    const p = (status: string, ...c: string[]) => ({ status, steps: c.map((conclusion) => ({ conclusion })) });
    expect(isProgramDone([])).toBe(false);
    expect(isProgramDone([p('PENDING')])).toBe(false);
    expect(isProgramDone([p('IN_PROGRESS', 'SATISFACTORY', 'PENDING')])).toBe(false);
    expect(isProgramDone([p('NA'), p('IN_PROGRESS', 'SATISFACTORY', 'EXCEPTION')])).toBe(true);
    expect(done('PROCEDURE_GRID', null, { gridDone: true })).toBe(true);
  });
});
