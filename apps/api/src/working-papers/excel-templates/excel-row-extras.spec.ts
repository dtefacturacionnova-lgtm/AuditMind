import { conservarExtrasDeFila } from './excel-row-extras';

const antes = [
  { id: 'a', Cuenta: '1101', Saldo: 100, _nota: 'revisada', _attachments: '[{"filename":"x.pdf"}]' },
  { id: 'b', Cuenta: '1102', Saldo: 200, _nota: 'pendiente' },
];

describe('Excel fuera de línea: notas y evidencia por fila', () => {
  it('las conserva aunque cambie el orden o un valor de la fila en su lugar', () => {
    const movidas = conservarExtrasDeFila(antes, [{ Cuenta: '1102', Saldo: '200' }, { Cuenta: '1101', Saldo: '100.00' }]);
    expect(movidas.filas[0]).toMatchObject({ id: 'b', _nota: 'pendiente' });
    expect(movidas.filas[1]).toMatchObject({ id: 'a', _nota: 'revisada' });

    const editada = conservarExtrasDeFila(antes, [{ Cuenta: '1101', Saldo: 150 }, { Cuenta: '1102', Saldo: 200 }]);
    expect(editada.filas[0]).toMatchObject({ id: 'a', _nota: 'revisada', Saldo: 150 });
    expect(editada.sinReconocer).toBe(0);
  });

  it('al borrar una fila y renumerar, la evidencia no pasa a otra', () => {
    const tabla = [
      { '#': 1, Área: 'Caja', Deficiencia: 'Sin arqueo', _attachments: '[{"id":"1"}]' },
      { '#': 2, Área: 'Compras', Deficiencia: 'Sin cotizaciones', _attachments: '[{"id":"2"}]' },
      { '#': 3, Área: 'Nómina', Deficiencia: 'Sin contratos' },
    ];
    const { filas, sinReconocer } = conservarExtrasDeFila(tabla, [
      { '#': 1, Área: 'Caja', Deficiencia: 'Sin arqueo' },
      { '#': 2, Área: 'Nómina', Deficiencia: 'Sin contratos' },
    ]);
    expect(filas[1]).toEqual({ '#': 2, Área: 'Nómina', Deficiencia: 'Sin contratos' });
    expect(sinReconocer).toBe(1);
    expect(filas[2]).toEqual(tabla[1]);
  });

  it('reconoce las fechas que Excel devuelve como fecha y las guarda como texto', () => {
    const { filas } = conservarExtrasDeFila(
      [{ Fecha: '2026-01-31', _nota: 'ok' }],
      [{ Fecha: new Date('2026-01-31T00:00:00Z') }],
    );
    expect(filas).toEqual([{ Fecha: '2026-01-31', _nota: 'ok' }]);
  });

  it('una fila nueva no hereda nada y la que tenía soporte se conserva', () => {
    const { filas, sinReconocer } = conservarExtrasDeFila(antes, [{ Cuenta: '1102', Saldo: 200 }, { Cuenta: '1103', Saldo: 5 }]);
    expect(filas[1]).toEqual({ Cuenta: '1103', Saldo: 5 });
    expect(sinReconocer).toBe(1);
    expect(filas[2]).toEqual(antes[0]);
  });
});

describe('borrar una fila y corregir la siguiente', () => {
  it('la evidencia de la borrada no pasa a la que se corrigió', () => {
    const base = { Frecuencia: 'Mensual', Responsable: 'Conta', Resultado: 'Ok' };
    const tabla = [
      { ...base, Control: 'Arqueo', Muestra: 5, Nota: 'a', _attachments: '[{"id":"borrada"}]' },
      { ...base, Control: 'Conciliación', Muestra: 8, Nota: 'b', _nota: 'suya' },
    ];
    const { filas, sinReconocer } = conservarExtrasDeFila(tabla, [{ ...base, Control: 'Conciliación', Muestra: 10, Nota: 'b' }]);
    expect(filas[0]).toMatchObject({ Control: 'Conciliación', _nota: 'suya' });
    expect(filas[0]).not.toHaveProperty('_attachments');
    expect(sinReconocer).toBe(1);
  });
});
