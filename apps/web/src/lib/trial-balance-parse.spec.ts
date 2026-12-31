import { utils, write, read } from 'xlsx';
import { aoaToCsv, autoMap, parseCSVWithReport } from './trial-balance-parse';

/**
 * Importador de la balanza de comprobación (papel PT-FIN-B00) y clasificación por rangos de cuenta.
 * Respaldo automático de las afirmaciones A73 (importación desde Excel/CSV) y A74 (clasificación por rangos, sin IA) del brief de Nova-AudiTech.
 */
const FILAS = [
  ['Cuenta', 'Descripción', 'Saldo actual', 'Saldo anterior', 'Saldo anterior 2'],
  ['1101', 'Caja general', 1500, 1200, 900],
  ['1201', 'Clientes', 8000, 7000, 6500],
  ['2101', 'Proveedores', -5000, -4800, -4000],
  ['3101', 'Capital social', -4500, -3400, -3400],
];

describe('parseCSVWithReport', () => {
  const csv = aoaToCsv(FILAS);

  it('lee las cuentas con sus tres saldos', () => {
    const r = parseCSVWithReport(csv);
    expect(r.skipped).toHaveLength(0);
    expect(r.valid).toHaveLength(4);
    expect(r.valid[0]).toEqual({ cuenta: '1101', descripcion: 'Caja general', saldo_actual: 1500, saldo_anterior: 1200, saldo_anterior2: 900 });
    expect(r.valid[2].saldo_actual).toBe(-5000);
  });

  it('con saldos firmados la suma neta es cero (la pantalla muestra «Cuadre verificado»)', () => {
    const neto = parseCSVWithReport(csv).valid.reduce((s, r) => s + r.saldo_actual, 0);
    expect(Math.abs(neto)).toBeLessThan(1);
  });

  it('una balanza que no cuadra queda con diferencia neta distinta de cero', () => {
    const filas = FILAS.map(f => [...f]); filas[1][2] = 1600;
    const neto = parseCSVWithReport(aoaToCsv(filas)).valid.reduce((s, r) => s + r.saldo_actual, 0);
    expect(neto).toBe(100);
  });

  it('acepta separadores coma, punto y coma y tabulador', () => {
    for (const sep of [',', ';', '\t']) {
      const texto = FILAS.map(f => f.join(sep)).join('\n');
      expect(parseCSVWithReport(texto).valid).toHaveLength(4);
    }
  });

  it('interpreta negativos entre paréntesis y quita $ y comas de miles', () => {
    const texto = 'Cuenta,Descripción,Saldo actual,Saldo anterior\n2101,Proveedores,"($5,000.50)","$4,000"';
    const r = parseCSVWithReport(texto).valid[0];
    expect(r.saldo_actual).toBe(-5000.5);
    expect(r.saldo_anterior).toBe(4000);
  });

  it('encuentra el encabezado aunque haya filas de título arriba', () => {
    const texto = 'Distribuidora Ejemplo, S.A. de C.V.\nBalanza de comprobación\n' + aoaToCsv(FILAS);
    expect(parseCSVWithReport(texto).valid).toHaveLength(4);
  });

  it('informa las filas descartadas con su motivo en vez de perderlas en silencio', () => {
    const texto = aoaToCsv([...FILAS, ['TOTAL', 'Suma', 0, 0, 0], ['Notas varias', 'texto', 1, 1, 1]]);
    const r = parseCSVWithReport(texto);
    expect(r.valid).toHaveLength(4);
    expect(r.skipped.map(s => s.rawCuenta)).toEqual(['TOTAL', 'Notas varias']);
    expect(r.skipped.every(s => s.reason.length > 0)).toBe(true);
  });

  it('un archivo sin filas de datos no devuelve nada', () => {
    expect(parseCSVWithReport('Cuenta,Saldo')).toMatchObject({ valid: [], skipped: [] });
  });

  it('balanza con columnas Debe y Haber: el saldo actual es Debe − Haber', () => {
    const texto = 'Cuenta,Descripción,Debe,Haber\n1101,Caja,1500,0\n2101,Proveedores,0,1500';
    const r = parseCSVWithReport(texto).valid;
    expect(r.map(x => x.saldo_actual)).toEqual([1500, -1500]);
    expect(r.map(x => x.saldo_anterior)).toEqual([0, 0]);
    expect(r.reduce((s, x) => s + x.saldo_actual, 0)).toBe(0);
  });

  it('Debe/Haber no se usa cuando el archivo ya trae una columna de saldo actual', () => {
    const texto = 'Cuenta,Descripción,Debe,Haber,Saldo actual\n1101,Caja,9,9,1500';
    expect(parseCSVWithReport(texto).valid[0].saldo_actual).toBe(1500);
  });

  it('sin encabezados reconocibles toma la tercera columna como saldo actual y la cuarta como anterior', () => {
    const texto = 'Cuenta,Descripción,X,Y\n1101,Caja,1500,1200';
    const r = parseCSVWithReport(texto).valid[0];
    expect(r.saldo_actual).toBe(1500);
    expect(r.saldo_anterior).toBe(1200);
  });
});

describe('importación desde hojas de cálculo (la misma librería y conversión que usa la pantalla)', () => {
  function leerComoLaPantalla(bookType: 'xlsx' | 'xls' | 'ods') {
    const wb = utils.book_new();
    utils.book_append_sheet(wb, utils.aoa_to_sheet(FILAS), 'Balanza');
    const buf = write(wb, { type: 'array', bookType });
    const libro = read(buf, { type: 'array' });
    const aoa = utils.sheet_to_json<string[]>(libro.Sheets[libro.SheetNames[0]], { header: 1, defval: '' }) as string[][];
    return parseCSVWithReport(aoaToCsv(aoa));
  }

  it.each(['xlsx', 'xls', 'ods'] as const)('lee un archivo .%s con las cuatro cuentas', (tipo) => {
    const r = leerComoLaPantalla(tipo);
    expect(r.skipped).toHaveLength(0);
    expect(r.valid.map(v => v.cuenta)).toEqual(['1101', '1201', '2101', '3101']);
    expect(r.valid.reduce((s, v) => s + v.saldo_actual, 0)).toBe(0);
  });

  it('solo lee la primera hoja del libro', () => {
    const wb = utils.book_new();
    utils.book_append_sheet(wb, utils.aoa_to_sheet(FILAS), 'Balanza');
    utils.book_append_sheet(wb, utils.aoa_to_sheet([['Cuenta', 'Descripción', 'Saldo actual'], ['9999', 'Otra hoja', 1]]), 'Otra');
    const libro = read(write(wb, { type: 'array', bookType: 'xlsx' }), { type: 'array' });
    const aoa = utils.sheet_to_json<string[]>(libro.Sheets[libro.SheetNames[0]], { header: 1, defval: '' }) as string[][];
    expect(parseCSVWithReport(aoaToCsv(aoa)).valid.map(v => v.cuenta)).not.toContain('9999');
  });
});

describe('cifras que antes entraban mal', () => {
  it('Saldo inicial | Debe | Haber | Saldo final: toma el saldo final, no el movimiento', () => {
    const r = parseCSVWithReport('Cuenta,Nombre,Saldo inicial,Debe,Haber,Saldo final\n1101,Efectivo,10000,2000,500,11500');
    expect(r.valid[0]).toMatchObject({ saldo_actual: 11500, saldo_anterior: 10000 });
    expect(r.columnas).toEqual({ actual: 'Saldo final', anterior: 'Saldo inicial' });
    expect(r.avisos).toEqual([]);
  });

  it('avisa cuando inicial + Debe − Haber no da el saldo final', () => {
    const r = parseCSVWithReport('Cuenta,Saldo inicial,Debe,Haber,Saldo final\n1101,100,50,0,900');
    expect(r.avisos.join(' ')).toMatch(/no dan el saldo final/);
  });

  it('saldo deudor y acreedor en columnas separadas, aunque haya Debe y Haber', () => {
    const r = parseCSVWithReport('Cuenta,Debe,Haber,Saldo deudor,Saldo acreedor\n1101,9,9,1500,0\n2101,9,9,0,1500');
    expect(r.valid.map(v => v.saldo_actual)).toEqual([1500, -1500]);
  });

  it('«Saldo al …» de dos años: el más reciente es el actual aunque venga segundo', () => {
    const r = parseCSVWithReport('Cuenta,Saldo al 31/12/2024,Saldo al 31/12/2025\n1101,100,300');
    expect(r.valid[0]).toMatchObject({ saldo_actual: 300, saldo_anterior: 100 });
  });

  it('formato 1.500,25 separado por punto y coma', () => {
    const r = parseCSVWithReport('Cuenta;Nombre;Saldo actual;Saldo anterior\n1101;Caja;1.500,25;(2.000,50)');
    expect(r.valid[0]).toMatchObject({ saldo_actual: 1500.25, saldo_anterior: -2000.5 });
  });

  it('un monto ilegible se avisa', () => {
    const r = parseCSVWithReport('Cuenta,Saldo actual\n1101,mil');
    expect(r.avisos[0]).toMatch(/«mil» no es un monto legible/);
  });

  it('detecta las cuentas de mayor cuando el archivo trae subcuentas', () => {
    const r = parseCSVWithReport('Cuenta,Saldo actual\n1101,300\n110101,100\n110102,200');
    expect(r.agrupadoras).toEqual(['1101']);
    expect(r.avisos).toEqual([]);
  });

  it('«1.1» no se toma como cuenta de mayor de «1.10»', () => {
    expect(parseCSVWithReport('Cuenta,Saldo actual\n1.1,1\n1.10,2').agrupadoras).toEqual([]);
  });

  it('el auditor puede elegir otra columna para el saldo actual', () => {
    const texto = 'Cuenta,Nombre,Saldo actual,Ajustado\n1101,Caja,10,12';
    expect(parseCSVWithReport(texto, { actualIndex: 3 }).valid[0].saldo_actual).toBe(12);
  });
});

describe('autoMap (clasificación por rangos de cuenta de El Salvador; reglas, no IA)', () => {
  it.each([
    ['1101', 'B-01a'], ['1250', 'B-01b'], ['1301', 'B-01c'], ['1401', 'B-01d'],
    ['1501', 'B-02a'], ['1701', 'B-02b'], ['1901', 'B-02c'],
    ['2101', 'B-03a'], ['2301', 'B-03b'], ['2501', 'B-03c'], ['2701', 'B-04a'],
    ['3101', 'B-05a'], ['4101', 'B-06a'], ['5101', 'B-06b'], ['6101', 'B-06c'], ['7101', 'B-06d'],
  ])('la cuenta %s va a la sub-sumaria %s', (cuenta, sub) => {
    expect(autoMap(cuenta).sub).toBe(sub);
  });

  it('usa solo los cuatro primeros dígitos del código', () => {
    expect(autoMap('1101-01-002').sub).toBe('B-01a');
  });

  it('LIMITACIÓN: los códigos fuera de los rangos quedan «sin asignar» para que el auditor los clasifique', () => {
    for (const c of ['1000', '1050', '2000', '2050', '8000', '9100', 'ABC']) {
      expect(autoMap(c).sub).toBe('SIN_ASIGNAR');
    }
  });
});

describe('columnas de saldo en formatos comunes', () => {
  const uno = (texto: string) => parseCSVWithReport(texto);

  it('usa «Saldo» antes que Cargos − Abonos', () => {
    const r = uno('Cuenta,Saldo mes anterior,Cargos,Abonos,Saldo\n1101,100,50,20,130');
    expect(r.valid[0]).toMatchObject({ saldo_actual: 130, saldo_anterior: 100, saldo_anterior2: 0 });
    expect(r.columnas.actual).toBe('Saldo');
  });

  it('«Saldo final deudor | Saldo final acreedor» da el saldo con signo y deja el anterior en 0', () => {
    const r = uno('Cuenta,Saldo final deudor,Saldo final acreedor\n2101,0,500');
    expect(r.valid[0]).toMatchObject({ saldo_actual: -500, saldo_anterior: 0 });
    expect(r.actualIndex).toBeNull();
  });

  it('con saldos inicial y final partidos toma cada par', () => {
    const r = uno('Cuenta,Saldo inicial deudor,Saldo inicial acreedor,Debe,Haber,Saldo final deudor,Saldo final acreedor\n1101,100,0,50,20,130,0');
    expect(r.valid[0]).toMatchObject({ saldo_actual: 130, saldo_anterior: 100, saldo_anterior2: 0 });
  });

  it('no rellena por posición una columna que no existe', () => {
    const r = uno('Cuenta,Inicial,Debe,Haber,Final\n1101,100,50,20,130');
    expect(r.valid[0]).toMatchObject({ saldo_actual: 130, saldo_anterior: 100, saldo_anterior2: 0 });
  });

  it('con encabezados de mes y año el más reciente es el actual', () => {
    const r = uno('Cuenta,Dic 2024,Dic 2025\n1101,100,130');
    expect(r.valid[0]).toMatchObject({ saldo_actual: 130, saldo_anterior: 100 });
  });

  it('en un archivo con coma decimal «1.234» es ambiguo y se avisa', () => {
    const r = uno('Cuenta;Saldo actual\n1101;1.500,25\n1102;1.234');
    expect(r.valid[0].saldo_actual).toBe(1500.25);
    expect(r.valid[1].saldo_actual).toBe(0);
    expect(r.avisos.join(' ')).toMatch(/1\.234/);
  });

  it('cuentas planas cuyo saldo no es la suma no se excluyen', () => {
    const r = uno('Cuenta,Saldo actual\n11,500\n110,200');
    expect(r.agrupadoras).toEqual([]);
    expect(r.avisos.join(' ')).toMatch(/no coincide con la suma/);
  });
});

describe('columnas con año y nombres de saldo final', () => {
  const uno = (texto: string) => parseCSVWithReport(texto);

  it.each(['Saldo', 'Año', 'Periodo'])('«%s 2025 | %s 2024» no toma 2025 como año anterior', palabra => {
    const r = uno(`Cuenta,Nombre,${palabra} 2025,${palabra} 2024\n1101,Caja,300,100`);
    expect(r.valid[0]).toMatchObject({ saldo_actual: 300, saldo_anterior: 100 });
  });

  it('«Saldo final 2024 | Saldo final 2025» ordena por año', () => {
    const r = uno('Cuenta,Saldo final 2024,Saldo final 2025\n1101,100,300');
    expect(r.valid[0]).toMatchObject({ saldo_actual: 300, saldo_anterior: 100 });
  });

  it.each(['Nuevo Saldo', 'Saldo cierre', 'Saldo Act.', 'Saldo a la fecha'])('«%s» es el saldo, no el movimiento', columna => {
    const r = uno(`Cuenta,Saldo Anterior,Débitos,Créditos,${columna}\n1101,100,50,20,130`);
    expect(r.valid[0]).toMatchObject({ saldo_actual: 130, saldo_anterior: 100 });
  });

  it('un saldo con nombre no reconocido se avisa', () => {
    const r = uno('Cuenta,Saldo Anterior,Débitos,Créditos,Saldo a la fecha\n1101,100,50,20,130');
    expect(r.avisos.join(' ')).toMatch(/confirma que sea el saldo/);
  });

  it('una columna de variación con año no es el año anterior', () => {
    const r = uno('Cuenta,Variación 2025,Saldo al 31/12/2025,Saldo al 31/12/2024\n1101,200,300,100');
    expect(r.valid[0]).toMatchObject({ saldo_actual: 300, saldo_anterior: 100 });
  });

  it('sin saldo final avisa que Debe − Haber puede ser solo el movimiento', () => {
    const r = uno('Cuenta,Saldo anterior,Debe,Haber\n1101,100,50,20');
    expect(r.valid[0].saldo_actual).toBe(30);
    expect(r.avisos.join(' ')).toMatch(/solo el movimiento/);
  });
});
