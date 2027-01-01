import * as XLSX from 'xlsx';
import { exceptionSheets, hasExceptions, safeCell } from './caats-exceptions';

const info = { analysis: 'Cuentas por Pagar', file: 'compras.csv', date: new Date('2027-01-02T15:00:00Z') };
const finding = (over = {}) => ({ test_name: 'PRUEBA_A/B', risk_level: 'HIGH', record_count: 2, description: 'dos casos', sample_records: [
  { proveedor: '=HYPERLINK("http://x")', monto: -50, 'Fila del archivo': 7 }, { proveedor: 'Ferretería', monto: 20, 'Fila del archivo': 9, nota: 'x' },
], ...over });

describe('Excel de excepciones', () => {
  it('una hoja por prueba con todos los casos, la fila del archivo primero y las columnas de seguimiento vacías', () => {
    const [index, sheet] = exceptionSheets({ findings: [finding()] }, info);
    expect(index.name).toBe('Índice');
    expect(index.rows.at(-1)).toEqual([sheet.name, 'PRUEBA A/B', 'Alto', 2, 2, 'dos casos']);
    expect(sheet.rows[0]).toEqual(['N.º', 'Fila del archivo', expect.any(String), expect.any(String), 'nota', 'Respuesta del cliente', 'Conclusión del auditor']);
    expect(sheet.rows[1]).toEqual([1, 7, `'=HYPERLINK("http://x")`, -50, null, '', '']);
    expect(sheet.rows[2]).toEqual([2, 9, 'Ferretería', 20, 'x', '', '']);
  });

  it('Excel acepta los nombres de hoja aunque la prueba tenga diagonales, sea larga o se repita', () => {
    const long = finding({ test_name: 'Crear orden de compra + Recibir/Aprobar [la misma]: orden*?' });
    const book = XLSX.utils.book_new();
    for (const s of exceptionSheets({ findings: [long, long, finding()] }, info)) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(s.rows), s.name);
    expect(book.SheetNames).toHaveLength(4);
    const again = XLSX.read(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }));
    expect(again.Sheets[again.SheetNames[3]].C2).toMatchObject({ t: 's', v: `'=HYPERLINK("http://x")` });
  });

  it('un hallazgo sin lista queda en el índice; las anomalías también salen; la cobertura parcial se avisa', () => {
    const sheets = exceptionSheets({
      findings: [finding({ sample_records: [] })], anomaly_count: 1, coverage: { notice: 'RESULTADO PARCIAL: …' },
      top_anomalies: [{ anomaly_score: -0.7, flags: ['ALTO: monto'], record: { 'Fila del archivo': 4, monto: 9 } }],
    }, info);
    expect(sheets.map(s => s.name)).toEqual(['Índice', '1 Anomalías']);
    expect(sheets[0].rows.some(r => r[0] === 'Sin detalle')).toBe(true);
    expect(sheets[0].rows).toContainEqual(['Cobertura', 'RESULTADO PARCIAL: …']);
    expect(hasExceptions({ findings: [finding({ sample_records: [] })] })).toBe(false);
  });

  it('protege las fórmulas sin tocar los números', () => {
    expect(['=1+1', '@x', '-1,250.00', '+503 2222', 'a=b', null, ['x', 'y']].map(safeCell)).toEqual(["'=1+1", "'@x", '-1,250.00', "'+503 2222", 'a=b', null, 'x, y']);
  });
});
