import { balanceChanged } from './balance-drift';

const balance = [{ cuenta: '1101', saldo_actual: 100, saldo_anterior: 90 }, { cuenta: '2101', saldo_actual: -100, saldo_anterior: -90 }];

describe('balanza contra clasificación', () => {
  it('no avisa si son las mismas cuentas y saldos, en cualquier orden o como texto', () => {
    expect(balanceChanged(balance, [balance[1], { cuenta: '1101', saldo_actual: '100.00', saldo_anterior: 90, saldo_anterior2: 0 }])).toBe(false);
    expect(balanceChanged([], balance)).toBe(false);
  });

  it('avisa si cambió un saldo o falta una cuenta', () => {
    expect(balanceChanged(balance, [balance[0], { ...balance[1], saldo_actual: -101 }])).toBe(true);
    expect(balanceChanged(balance, [balance[0]])).toBe(true);
  });
});
