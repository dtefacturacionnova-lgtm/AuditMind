import { celda } from './matrix-cell';

describe('celda: columnas guardadas por la pantalla', () => {
  it('toma el encabezado abreviado cuando el completo viene vacío', () => {
    expect(celda({ 'Diferencia ($)': '', Diferencia: '80,000' }, 'Diferencia ($)', 'Diferencia')).toBe('80,000');
  });

  it('entiende el encabezado con la ayuda pegada', () => {
    expect(celda({ 'Estado. # AJE con formato AJE-001': 'Aceptado' }, 'Estado')).toBe('Aceptado');
    expect(celda({ Naturaleza: 'Dr' }, 'Naturaleza (Dr o Cr)')).toBe('Dr');
  });

  it('no confunde columnas distintas', () => {
    expect(celda({ 'Estado de revisión': 'x', 'Monto Haber': '5' }, 'Estado', 'Monto Debe')).toBe('');
  });
});
