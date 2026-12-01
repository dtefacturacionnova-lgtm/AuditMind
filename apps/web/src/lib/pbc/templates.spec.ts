import {
  MATCH_LABEL, TEMPLATE_LIMITS, auditTypesLabel, moveRow, newRow, parseOffset, parseSubtypes, rowErrors, rowsChanged, rowsFromItems, rowsToPayload,
  subtypesToText, validateRows,
} from './templates';

describe('plazo en días', () => {
  it('vacío = la fecha del paquete; entero entre -365 y 365', () => {
    expect(parseOffset('')).toBeNull();
    expect(parseOffset('   ')).toBeNull();
    expect(parseOffset('0')).toBe(0);
    expect(parseOffset('15')).toBe(15);
    expect(parseOffset('+7')).toBe(7);
    expect(parseOffset('-30')).toBe(-30);
    expect(parseOffset('365')).toBe(365);
    expect(parseOffset('-365')).toBe(-365);
  });
  it('lo demás no vale', () => {
    for (const bad of ['366', '-366', '1.5', '1,5', 'abc', '1e2', '--1', '12 días']) expect(parseOffset(bad)).toBeUndefined();
  });
});

describe('validación de filas', () => {
  it('una fila con título y datos razonables está bien', () => {
    expect(rowErrors(newRow({ title: 'Balance general', dueOffsetDays: '-5' }))).toEqual([]);
  });
  it('exige el título (los espacios no cuentan)', () => {
    expect(rowErrors(newRow({ title: '   ' }))).toEqual(['Escribe el título.']);
  });
  it('respeta los topes de largo y de plazo', () => {
    const e = rowErrors(newRow({
      title: 'x'.repeat(TEMPLATE_LIMITS.title + 1), code: 'c'.repeat(21), section: 's'.repeat(121), description: 'd'.repeat(4001), dueOffsetDays: '999',
    }));
    expect(e).toHaveLength(5);
    expect(e[0]).toMatch(/título no puede pasar de 300/);
    expect(e[4]).toMatch(/plazo debe ser un número entero/);
  });
  it('validateRows solo trae las filas con errores, por su clave', () => {
    const a = newRow({ title: 'Bien' });
    const b = newRow({ title: '' });
    const m = validateRows([a, b]);
    expect([...m.keys()]).toEqual([b.key]);
  });
});

describe('de filas a lo que se guarda', () => {
  it('conserva el orden, recorta, manda el id de las existentes y el plazo como número o null', () => {
    const rows = [
      newRow({ id: 'x1', code: ' A-1 ', section: ' Tesorería ', title: ' Conciliación ', description: 'Detalle', priority: 'HIGH', dueOffsetDays: '-3' }),
      newRow({ title: 'Otro', dueOffsetDays: '' }),
    ];
    expect(rowsToPayload(rows)).toEqual([
      { id: 'x1', code: 'A-1', section: 'Tesorería', title: 'Conciliación', description: 'Detalle', priority: 'HIGH', dueOffsetDays: -3 },
      { title: 'Otro', description: '', priority: 'MEDIUM', dueOffsetDays: null },
    ]);
  });
  it('ida y vuelta desde lo que trae el servidor', () => {
    const rows = rowsFromItems([
      { id: 'a', code: null, section: null, title: 'Uno', description: '', priority: 'LOW', dueOffsetDays: null },
      { id: 'b', code: 'B', section: 'S', title: 'Dos', description: 'd', priority: 'MEDIUM', dueOffsetDays: 10 },
    ]);
    expect(rows.map((r) => [r.id, r.dueOffsetDays])).toEqual([['a', ''], ['b', '10']]);
    expect(rowsToPayload(rows)[1]).toEqual({ id: 'b', code: 'B', section: 'S', title: 'Dos', description: 'd', priority: 'MEDIUM', dueOffsetDays: 10 });
    expect(rowsChanged(rows, rows.map((r) => ({ ...r })))).toBe(false);
  });
});

describe('mover filas y detectar cambios', () => {
  const rows = [newRow({ title: 'a' }), newRow({ title: 'b' }), newRow({ title: 'c' })];
  it('sube y baja una posición; en el extremo no cambia nada', () => {
    expect(moveRow(rows, rows[1].key, -1).map((r) => r.title)).toEqual(['b', 'a', 'c']);
    expect(moveRow(rows, rows[1].key, 1).map((r) => r.title)).toEqual(['a', 'c', 'b']);
    expect(moveRow(rows, rows[0].key, -1).map((r) => r.title)).toEqual(['a', 'b', 'c']);
    expect(moveRow(rows, rows[2].key, 1).map((r) => r.title)).toEqual(['a', 'b', 'c']);
    expect(moveRow(rows, 'nada', 1).map((r) => r.title)).toEqual(['a', 'b', 'c']);
  });
  it('mover no modifica la lista original', () => {
    moveRow(rows, rows[1].key, -1);
    expect(rows.map((r) => r.title)).toEqual(['a', 'b', 'c']);
  });
  it('rowsChanged ve un título, un orden o un largo distinto', () => {
    expect(rowsChanged(rows, rows)).toBe(false);
    expect(rowsChanged(rows, rows.map((r, i) => (i === 0 ? { ...r, title: 'z' } : r)))).toBe(true);
    expect(rowsChanged(rows, moveRow(rows, rows[1].key, -1))).toBe(true);
    expect(rowsChanged(rows, rows.slice(1))).toBe(true);
  });
});

describe('subtipos', () => {
  it('separa por comas, punto y coma o líneas; sin vacíos ni repetidos', () => {
    expect(parseSubtypes('Financiero, financiero ,, Operativo;Fiscal\nOtro')).toEqual({ subtypes: ['Financiero', 'Operativo', 'Fiscal', 'Otro'], error: null });
    expect(parseSubtypes('')).toEqual({ subtypes: [], error: null });
  });
  it('avisa si uno es muy largo o hay demasiados', () => {
    expect(parseSubtypes('x'.repeat(41)).error).toMatch(/hasta 40 caracteres/);
    const many = Array.from({ length: 21 }, (_, i) => `s${i}`).join(',');
    expect(parseSubtypes(many).error).toBe('Máximo 20 subtipos.');
  });
  it('subtypesToText es la inversa legible', () => {
    expect(subtypesToText(['a', 'b'])).toBe('a, b');
    expect(parseSubtypes(subtypesToText(['a', 'b'])).subtypes).toEqual(['a', 'b']);
  });
});

describe('etiquetas', () => {
  it('coincidencias', () => {
    expect(MATCH_LABEL.exact).toBe('Recomendada para esta auditoría');
    expect(Object.keys(MATCH_LABEL)).toEqual(['exact', 'type', 'generic', 'other']);
  });
  it('tipos de auditoría de una plantilla', () => {
    expect(auditTypesLabel([], (v) => v)).toBe('Cualquier tipo');
    expect(auditTypesLabel(['FISCAL', 'AML'], (v) => v.toLowerCase())).toBe('fiscal · aml');
  });
});
