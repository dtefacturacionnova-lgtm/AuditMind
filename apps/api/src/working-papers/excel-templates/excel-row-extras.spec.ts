import { conservarExtrasDeFila } from './excel-row-extras';

const antes = [
  { id: 'a', Cuenta: '1101', Saldo: 100, _nota: 'revisada', _attachments: '[{"filename":"x.pdf"}]' },
  { id: 'b', Cuenta: '1102', Saldo: 200, _nota: 'pendiente' },
];

describe('Excel fuera de línea: notas y evidencia por fila', () => {
  it('las conserva aunque cambie el orden o un valor de la fila', () => {
    const { filas, perdidas } = conservarExtrasDeFila(antes, [{ Cuenta: '1102', Saldo: '200' }, { Cuenta: '1101', Saldo: 150 }]);
    expect(filas[0]).toMatchObject({ id: 'b', _nota: 'pendiente', Saldo: '200' });
    expect(filas[1]).toMatchObject({ id: 'a', _nota: 'revisada', Saldo: 150 });
    expect(perdidas).toBe(0);
  });

  it('cuenta las filas con soporte que ya no vienen en el archivo', () => {
    const { filas, perdidas } = conservarExtrasDeFila(antes, [{ Cuenta: '1102', Saldo: 200 }, { Cuenta: '1103', Saldo: 5 }]);
    expect(filas[1]).toEqual({ Cuenta: '1103', Saldo: 5 });
    expect(perdidas).toBe(1);
  });
});
