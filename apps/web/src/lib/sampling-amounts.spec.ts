import * as XLSX from 'xlsx';
import { readPopulation, readSampleAmount } from './sampling-amounts';

describe('montos de la población a muestrear', () => {
  it('lee coma decimal y coma de miles, y avisa lo ilegible', () => {
    expect(readSampleAmount('1.234,56')).toBe(1234.56);
    expect(readSampleAmount('$1,234.56')).toBe(1234.56);
    expect(readSampleAmount('US$ (500.00)')).toBe(500);
    expect(readSampleAmount('')).toBe(0);
    expect(readSampleAmount('pendiente')).toBeNull();
  });

  it('toma el valor real de la celda y no el texto con formato', () => {
    const ws = XLSX.utils.aoa_to_sheet([['ref', 'monto'], ['A', 1234.56]]);
    ws.B2.z = '#,##0';
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'x');
    const rows = readPopulation(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }), 'array');
    expect(rows[0].monto).toBe(1234.56);
  });

  it('un CSV conserva el texto para leerlo con las reglas de aquí', () => {
    const rows = readPopulation('ref;monto\nA;1.234,56\n');
    expect(readSampleAmount(rows[0].monto)).toBe(1234.56);
  });
});
