import { reconcileLinkedRows } from './linked-rows';

const cols = ['Procedimiento', 'Resultado'];
const key = ['Procedimiento'];

describe('filas vinculadas', () => {
  it('crea una fila por cada registro del origen y no repite las que ya están', () => {
    const rows = [{ Procedimiento: 'Arqueo', Resultado: 'Sin diferencias' }];
    const out = reconcileLinkedRows(rows, [{ Procedimiento: 'Arqueo' }, { Procedimiento: 'Conciliación' }, { Procedimiento: '' }], key, cols);
    expect(out).toEqual([...rows, { _auto: '1', Procedimiento: 'Conciliación', Resultado: '' }]);
  });

  it('retira el texto intermedio que quedó al escribir o corregir', () => {
    const rows = [{ _auto: '1', Procedimiento: 'Arq', Resultado: '' }];
    const out = reconcileLinkedRows(rows, [{ Procedimiento: 'Arqueo' }], key, cols);
    expect(out).toEqual([{ _auto: '1', Procedimiento: 'Arqueo', Resultado: '' }]);
  });

  it('no retira una fila completada ni una escrita a mano', () => {
    const rows = [
      { _auto: '1', Procedimiento: 'Viejo', Resultado: 'Revisado' },
      { _auto: '1', Procedimiento: 'Con nota', Resultado: '', _nota: 'ver anexo' },
      { Procedimiento: 'A mano', Resultado: '' },
    ];
    const out = reconcileLinkedRows(rows, [{ Procedimiento: 'Arqueo' }], key, cols)!;
    expect(out.map(r => r.Procedimiento)).toEqual(['Viejo', 'Con nota', 'A mano', 'Arqueo']);
  });

  it('si todo está al día no propone cambios', () => {
    expect(reconcileLinkedRows([{ Procedimiento: 'Arqueo', Resultado: '' }], [{ Procedimiento: 'Arqueo ' }], key, cols)).toBeNull();
  });
});
