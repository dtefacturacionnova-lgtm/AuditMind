// Lectura de la balanza de comprobación (CSV) y clasificación por rangos de cuenta de El Salvador.
// Lógica pura extraída de components/working-papers/TrialBalancePanel.tsx sin cambiar su comportamiento, para poder probarla (trial-balance-parse.spec.ts).
// No es inteligencia artificial: son reglas por rango de código de cuenta.

export interface TrialBalanceRow {
  cuenta:          string;
  descripcion:     string;
  saldo_actual:    number;
  saldo_anterior:  number;
  saldo_anterior2: number;
}


export interface CodeRange { from: number; to: number; sub: string; grupo: string }

export const SV_RANGES: CodeRange[] = [
  { from: 1100, to: 1199, sub: 'B-01a', grupo: 'Activos Corrientes'    },
  { from: 1200, to: 1299, sub: 'B-01b', grupo: 'Activos Corrientes'    },
  { from: 1300, to: 1399, sub: 'B-01c', grupo: 'Activos Corrientes'    },
  { from: 1400, to: 1499, sub: 'B-01d', grupo: 'Activos Corrientes'    },
  { from: 1500, to: 1699, sub: 'B-02a', grupo: 'Activos No Corrientes' },
  { from: 1700, to: 1799, sub: 'B-02b', grupo: 'Activos No Corrientes' },
  { from: 1800, to: 1999, sub: 'B-02c', grupo: 'Activos No Corrientes' },
  { from: 2100, to: 2299, sub: 'B-03a', grupo: 'Pasivos Corrientes'    },
  { from: 2300, to: 2499, sub: 'B-03b', grupo: 'Pasivos Corrientes'    },
  { from: 2500, to: 2699, sub: 'B-03c', grupo: 'Pasivos Corrientes'    },
  { from: 2700, to: 2999, sub: 'B-04a', grupo: 'Pasivos No Corrientes' },
  { from: 3000, to: 3999, sub: 'B-05a', grupo: 'Patrimonio'            },
  { from: 4000, to: 4999, sub: 'B-06a', grupo: 'Resultados'            },
  { from: 5000, to: 5999, sub: 'B-06b', grupo: 'Resultados'            },
  { from: 6000, to: 6999, sub: 'B-06c', grupo: 'Resultados'            },
  { from: 7000, to: 7999, sub: 'B-06d', grupo: 'Resultados'            },
];


export interface SkippedRow {
  lineNum:   number;
  rawCuenta: string;
  reason:    string;
}

export interface ParseResult {
  valid:       TrialBalanceRow[];
  skipped:     SkippedRow[];
  headers:     string[];                                   // encabezados tal como vienen en el archivo
  columnas:    { actual: string; anterior: string | null }; // qué columna se tomó para cada saldo
  actualIndex: number | null;                              // índice de la columna de saldo actual, si es una sola
  agrupadoras: string[];                                   // cuentas de mayor: el archivo trae sus subcuentas
  avisos:      string[];
}

/** Un solo separador por archivo: partir por coma y punto y coma a la vez rompe los montos «1.500,25». */
function detectDelimiter(headerLine: string): string {
  const n: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  let inQ = false;
  for (const ch of headerLine) {
    if (ch === '"') inQ = !inQ;
    else if (!inQ && ch in n) n[ch]++;
  }
  if (n['\t'] > 0 && n['\t'] >= n[';'] && n['\t'] >= n[',']) return '\t';
  return n[';'] > n[','] ? ';' : ',';
}

function splitLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQ = false;
  for (const ch of line) {
    if (ch === '"') { inQ = !inQ; continue; }
    if (ch === delimiter && !inQ) {
      result.push(cur.trim()); cur = '';
    } else { cur += ch; }
  }
  result.push(cur.trim());
  return result;
}

/**
 * Monto de una celda. En El Salvador es coma de miles y punto decimal; también se entiende «1.500,25».
 * Devuelve null si no se puede leer con seguridad (nunca un 0 silencioso).
 */
export function parseAmount(raw: string): number | null {
  let s = raw.replace(/[$\s]/g, '');
  if (s === '' || s === '-') return 0;
  let negative = false;
  const paren = s.match(/^\((.*)\)$/);
  if (paren) { negative = true; s = paren[1]; }
  if (s.startsWith('-')) { negative = true; s = s.slice(1); }
  else if (s.endsWith('-')) { negative = true; s = s.slice(0, -1); }
  if (/^(\d{1,3}(\.\d{3})+|\d+),\d{1,2}$/.test(s) || /^\d{1,3}(\.\d{3}){2,}$/.test(s)) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else {
    s = s.replace(/,/g, '');
  }
  if (!/^(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return negative ? -n : n;
}

/** ¿`child` es subcuenta de `parent`? Con separadores exige el separador («1.1» no es mayor de «1.10»). */
function isSubAccount(child: string, parent: string): boolean {
  if (child.length <= parent.length || !child.startsWith(parent)) return false;
  const next = child[parent.length];
  if (/[.\-\s/]/.test(next)) return true;
  return /^\d+$/.test(parent) && /^\d+$/.test(child);
}

// A valid account code must contain at least one digit and not be a metadata token
function isValidAccountCode(raw: string): { ok: boolean; reason?: string } {
  const code = raw.trim();
  if (!code) return { ok: false, reason: 'Código vacío' };
  if (code.length > 30) return { ok: false, reason: 'Texto demasiado largo para ser un código de cuenta' };
  if (code.startsWith('(') || code.startsWith(')')) return { ok: false, reason: 'Parece un año entre paréntesis (fila de encabezado)' };
  if (/[|]/.test(code)) return { ok: false, reason: 'Contiene separadores de fila de título' };
  if (!/\d/.test(code)) return { ok: false, reason: 'No contiene ningún dígito (fila de texto descriptivo)' };
  const lower = code.toLowerCase().replace(/[\s_\-]/g, '');
  const metaWords = ['cuenta', 'codigo', 'code', 'cta', 'descripcion', 'nombre',
                     'saldoactual', 'saldoanterior', 'saldo', 'balance', 'total'];
  if (metaWords.some(w => lower === w || lower.startsWith(w + '('))) {
    return { ok: false, reason: 'Fila de encabezado de columna' };
  }
  return { ok: true };
}

export function parseCSVWithReport(text: string, options: { actualIndex?: number } = {}): ParseResult {
  const empty: ParseResult = {
    valid: [], skipped: [], headers: [], columnas: { actual: '', anterior: null }, actualIndex: null, agrupadoras: [], avisos: [],
  };
  const lines = text.split('\n').map(l => l.replace(/\r/g, '').trim()).filter(Boolean);
  if (lines.length < 2) return empty;

  // Auto-detect header row: scan first 6 rows for recognizable column keywords
  const HDR_KEYWORDS = ['cuenta', 'codigo', 'code', 'cta', 'descripcion', 'nombre', 'saldo', 'debe', 'haber', 'actual', 'anterior'];
  let headerIdx = 0;
  for (let i = 0; i < Math.min(6, lines.length); i++) {
    const norm = lines[i].toLowerCase().replace(/[\s_\-\.]+/g, '');
    if (HDR_KEYWORDS.filter(k => norm.includes(k)).length >= 2) { headerIdx = i; break; }
  }

  const delimiter = detectDelimiter(lines[headerIdx]);
  const headers = splitLine(lines[headerIdx], delimiter);
  const hdr = headers.map(h =>
    h.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[\s_\-\.]+/g, '').replace(/\(.*?\)/g, ''),
  );

  const esSaldoPartido = (h: string) => h.includes('deudor') || h.includes('acreedor');
  const esMovimiento = (h: string) => /debe|haber|cargo|abono|debit|credit|movimiento|variacion|diferencia|ajuste|presupuesto/.test(h);
  const esPrevio = (h: string) => /anterior|inicial|prior|saldoant/.test(h);
  function col(patterns: string[]): number {
    for (const p of patterns) {
      const i = hdr.findIndex(h => h.includes(p));
      if (i >= 0) return i;
    }
    return -1;
  }
  const iCuenta = col(['cuenta', 'codigo', 'code', 'cta', 'num', 'nro']);
  const iDesc   = col(['descripcion', 'nombre', 'concepto', 'name', 'desc', 'detalle', 'detail']);

  const añoDe = (i: number) => (i >= 0 ? Number(headers[i].match(/(?<!\d)(19|20)\d\d(?!\d)/g)?.slice(-1)[0] ?? 0) : 0);
  const esDeSaldo = (i: number) => i !== iCuenta && i !== iDesc && !esSaldoPartido(hdr[i]) && !esMovimiento(hdr[i]);
  const porAño = (indices: number[]) => indices.sort((x, y) => añoDe(y) - añoDe(x)); // si traen año, la más reciente primero
  const candidatas = (patron: RegExp, sirve: (i: number) => boolean) =>
    porAño(hdr.map((_, i) => i).filter(i => esDeSaldo(i) && patron.test(hdr[i]) && sirve(i)));
  const primera = (patrones: RegExp[], sirve: (i: number) => boolean) => {
    for (const patron of patrones) {
      const encontradas = candidatas(patron, sirve);
      if (encontradas.length > 0) return encontradas[0];
    }
    return -1;
  };

  // Un número de período («Saldo 1», «Año 2») no puede ser el comienzo de un año («Saldo 2025»).
  let iActual = primera(
    [/actual/, /current/, /corriente/, /periodo1(?!\d)/, /ano1(?!\d)/, /saldo1(?!\d)/, /saldofinal/, /final/, /nuevosaldo|saldonuevo/,
      /cierre/, /saldoact/],
    i => !esPrevio(hdr[i]),
  );

  // Columnas «deudor» y «acreedor»: el saldo final es su diferencia. Si el archivo trae también el inicial, va como anterior.
  const columnasCon = (p: string) => hdr.map((h, i) => (h.includes(p) ? i : -1)).filter(i => i >= 0);
  const deudores = columnasCon('deudor');
  const acreedores = columnasCon('acreedor');
  const delFinal = (lista: number[]) => lista.find(i => /final|actual/.test(hdr[i])) ?? lista[lista.length - 1] ?? -1;
  const delInicio = (lista: number[]) => lista.find(i => /inicial|anterior/.test(hdr[i])) ?? (lista.length > 1 ? lista[0] : -1);
  const iDeudor = delFinal(deudores);
  const iAcreedor = delFinal(acreedores);
  const iDeudorIni = delInicio(deudores);
  const iAcreedorIni = delInicio(acreedores);
  const usaSaldos = iActual < 0 && iDeudor >= 0 && iAcreedor >= 0;

  // Una columna llamada solo «Saldo».
  if (iActual < 0 && !usaSaldos) iActual = hdr.findIndex(h => h === 'saldo' || h === 'saldos');

  // «Saldo 2025 | Saldo 2024» o «Dic 2024 | Dic 2025»: el año más reciente es el saldo actual.
  const fechadas = porAño(hdr.map((_, i) => i).filter(i => añoDe(i) > 0 && esDeSaldo(i) && !esPrevio(hdr[i])));
  if (iActual < 0 && !usaSaldos && fechadas.length > 0) iActual = fechadas[0];

  // Queda otra columna de saldo sin reconocer («Saldo a la fecha»): es preferible a tomar el movimiento del período.
  let saldoSupuesto = false;
  if (iActual < 0 && !usaSaldos && options.actualIndex === undefined) {
    const otras = candidatas(/saldo/, i => !esPrevio(hdr[i]));
    if (otras.length > 0) {
      iActual = otras[otras.length - 1];
      saldoSupuesto = true;
    }
  }
  if (options.actualIndex !== undefined) iActual = options.actualIndex;

  // El año anterior nunca es la misma columna que el actual.
  const esAnterior2 = /anterior2|anteriordos|prev2|periodo3(?!\d)|ano3(?!\d)|saldo3(?!\d)/;
  let iAnt = primera(
    [/anterior/, /prior/, /saldoant/, /periodo2(?!\d)/, /ano2(?!\d)/, /saldo2(?!\d)/, /saldoinicial/, /inicial/],
    i => i !== iActual && !esAnterior2.test(hdr[i]),
  );
  let iAnt2 = primera([esAnterior2], i => i !== iActual && i !== iAnt);
  if (añoDe(iActual) > 0) {
    const previas = fechadas.filter(i => i !== iActual && i !== iAnt && i !== iAnt2 && añoDe(i) < añoDe(iActual));
    if (iAnt < 0) iAnt = previas.shift() ?? -1;
    if (iAnt2 < 0) iAnt2 = previas.shift() ?? -1;
  }

  // Solo si no hay ninguna columna de saldo: Debe − Haber (deudor positivo, acreedor negativo).
  const iDebe   = col(['debe', 'debito', 'debit', 'cargo']);
  const iHaber  = col(['haber', 'credito', 'credit', 'abono']);
  const usaPar  = usaSaldos && options.actualIndex === undefined;
  const usaDebeHaber = iActual < 0 && !usaPar && iDebe >= 0 && iHaber >= 0 && iDebe !== iHaber;
  const [iMas, iMenos] = usaPar ? [iDeudor, iAcreedor] : [iDebe, iHaber];
  const usaDosColumnas = usaPar || usaDebeHaber;
  const antPartido = usaPar && iAnt < 0 && iDeudorIni >= 0 && iAcreedorIni >= 0 && iDeudorIni !== iDeudor;
  // Por posición solo cuando el encabezado no dice nada: con encabezados reconocidos, una columna que falta queda en 0.
  const porPosicion = iActual < 0 && !usaDosColumnas;

  // «1.234» es ambiguo en un archivo con coma decimal: podría ser mil doscientos treinta y cuatro.
  const comaDecimal = lines.slice(headerIdx + 1).some(line => splitLine(line, delimiter)
    .some((v, i) => i !== iCuenta && i !== iDesc && /^[\s$(-]*\d{1,3}(\.\d{3})*,\d{1,2}[\s)-]*$/.test(v)));
  const ambiguo = (raw: string) => comaDecimal && /^[\s$(-]*\d{1,3}\.\d{3}[\s)-]*$/.test(raw);

  const g = (cells: string[], i: number, fb: number) => (i >= 0 ? cells[i] : fb >= 0 ? cells[fb] : '') ?? '';

  const valid:   TrialBalanceRow[] = [];
  const skipped: SkippedRow[]      = [];
  const ilegibles: string[] = [];
  let noCuadran = 0;

  lines.slice(headerIdx + 1).forEach((line, idx) => {
    const c         = splitLine(line, delimiter);
    const lineNum   = headerIdx + idx + 2;
    const rawCuenta = g(c, iCuenta, 0);
    const malas: string[] = [];
    const num = (i: number, fb: number) => {
      const raw = g(c, i, fb);
      const n = ambiguo(raw) ? null : parseAmount(raw);
      if (n === null) malas.push(raw);
      return n ?? 0;
    };
    const actual = usaDosColumnas ? num(iMas, -1) - num(iMenos, -1) : num(iActual, 2);

    // Silently skip fully blank rows
    if (!rawCuenta && actual === 0) return;

    const { ok, reason } = isValidAccountCode(rawCuenta);
    if (!ok) {
      skipped.push({ lineNum, rawCuenta, reason: reason! });
      return;
    }

    const row = {
      cuenta:          rawCuenta,
      descripcion:     g(c, iDesc, 1),
      saldo_actual:    actual,
      saldo_anterior:  antPartido ? num(iDeudorIni, -1) - num(iAcreedorIni, -1) : num(iAnt, porPosicion ? 3 : -1),
      saldo_anterior2: num(iAnt2, porPosicion ? 4 : -1),
    };
    valid.push(row);
    for (const mala of malas) ilegibles.push(`Fila ${lineNum}: «${mala}» no es un monto legible; quedó en 0.`);

    // Si el archivo trae saldo inicial, Debe, Haber y saldo final, deben cuadrar entre sí.
    if (!usaDosColumnas && iActual >= 0 && iDebe >= 0 && iHaber >= 0 && iAnt >= 0 && /inicial|anterior/.test(hdr[iAnt])) {
      const movimiento = (parseAmount(g(c, iDebe, -1)) ?? 0) - (parseAmount(g(c, iHaber, -1)) ?? 0);
      const deudor   = Math.abs(row.saldo_anterior + movimiento - row.saldo_actual);
      const acreedor = Math.abs(row.saldo_anterior - movimiento - row.saldo_actual);
      if (Math.min(deudor, acreedor) > 1) noCuadran++;
    }
  });

  // Una cuenta es de mayor si su saldo es la suma de sus subcuentas; si no coincide se importa y se avisa (puede ser una cuenta plana).
  const codes = valid.map(v => v.cuenta.trim());
  const conHijas = codes.filter(parent => codes.some(child => isSubAccount(child, parent)));
  const comparadas = conHijas.map(parent => {
    const hojas = valid.filter(v => isSubAccount(v.cuenta.trim(), parent) && !conHijas.includes(v.cuenta.trim()));
    const suma = hojas.reduce((s, v) => s + v.saldo_actual, 0);
    return { parent, suma, mayor: valid.find(v => v.cuenta.trim() === parent)!.saldo_actual };
  });
  const agrupadoras = comparadas.filter(c => Math.abs(c.suma - c.mayor) <= 1).map(c => c.parent);

  const avisos: string[] = [...ilegibles.slice(0, 10)];
  if (ilegibles.length > 10) avisos.push(`Y ${ilegibles.length - 10} montos ilegibles más.`);
  if (saldoSupuesto) avisos.push(`Se tomó «${headers[iActual]}» como saldo actual: confirma que sea el saldo y no el movimiento.`);
  if (usaDebeHaber && iAnt >= 0) {
    avisos.push('El archivo no trae una columna de saldo final: se tomó Debe − Haber, que puede ser solo el movimiento del período.');
  }
  if (noCuadran > 0) avisos.push(`${noCuadran} cuenta(s) donde saldo inicial, Debe y Haber no dan el saldo final.`);
  for (const { parent, suma, mayor } of comparadas) {
    if (Math.abs(suma - mayor) > 1) {
      avisos.push(`La cuenta ${parent} (${mayor.toFixed(2)}) no coincide con la suma de sus subcuentas (${suma.toFixed(2)}): `
        + 'se importa; revisa que no quede sumada dos veces.');
    }
  }
  if (valid.length > 0 && !porPosicion && iAnt < 0 && !antPartido && headers.length > 3) {
    avisos.push('No se identificó una columna de saldo del año anterior: quedó en 0.');
  }

  const nombre = (i: number, fb: number) => (i >= 0 ? headers[i] : `columna ${fb + 1} (encabezado no reconocido)`);
  return {
    valid,
    skipped,
    headers,
    columnas: {
      actual:   usaDosColumnas ? `${headers[iMas]} − ${headers[iMenos]}` : nombre(iActual, 2),
      anterior: antPartido ? `${headers[iDeudorIni]} − ${headers[iAcreedorIni]}`
        : iAnt >= 0 || porPosicion ? nombre(iAnt, 3) : null,
    },
    actualIndex: usaDosColumnas ? null : iActual >= 0 ? iActual : 2,
    agrupadoras,
    avisos,
  };
}

export function autoMap(code: string): { sub: string; grupo: string } {
  const n = parseInt(code.replace(/[^0-9]/g, '').substring(0, 4), 10);
  if (!isNaN(n)) {
    for (const r of SV_RANGES) {
      if (n >= r.from && n <= r.to) return { sub: r.sub, grupo: r.grupo };
    }
  }
  return { sub: 'SIN_ASIGNAR', grupo: 'No Clasificado' };
}


/**
 * Convierte las filas de una hoja de Excel/ODS (ya leída con `xlsx`) al mismo texto CSV que lee `parseCSVWithReport`.
 * Quita los saltos de línea dentro de las celdas, que rompían la conversión con encabezados de varias líneas.
 */
export function aoaToCsv(aoa: unknown[][]): string {
  return aoa
    .map(row => row.map(c => `"${String(c ?? '').replace(/[\n\r]+/g, ' ').replace(/"/g, '""')}"`).join(','))
    .join('\n');
}
