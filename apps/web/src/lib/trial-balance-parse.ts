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
  valid:   TrialBalanceRow[];
  skipped: SkippedRow[];
}

function splitLine(line: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQ = false;
  for (const ch of line) {
    if (ch === '"') { inQ = !inQ; continue; }
    if ((ch === ',' || ch === ';' || ch === '\t') && !inQ) {
      result.push(cur.trim()); cur = '';
    } else { cur += ch; }
  }
  result.push(cur.trim());
  return result;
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

export function parseCSVWithReport(text: string): ParseResult {
  const lines = text.split('\n').map(l => l.replace(/\r/g, '').trim()).filter(Boolean);
  if (lines.length < 2) return { valid: [], skipped: [] };

  // Auto-detect header row: scan first 6 rows for recognizable column keywords
  const HDR_KEYWORDS = ['cuenta', 'codigo', 'code', 'cta', 'descripcion', 'nombre', 'saldo', 'debe', 'haber', 'actual', 'anterior'];
  let headerIdx = 0;
  for (let i = 0; i < Math.min(6, lines.length); i++) {
    const norm = lines[i].toLowerCase().replace(/[\s_\-\.]+/g, '');
    if (HDR_KEYWORDS.filter(k => norm.includes(k)).length >= 2) { headerIdx = i; break; }
  }

  const hdr = splitLine(lines[headerIdx]).map(h =>
    h.toLowerCase().replace(/[\s_\-\.]+/g, '').replace(/\(.*?\)/g, ''),
  );

  function col(patterns: string[]): number {
    for (const p of patterns) {
      const i = hdr.findIndex(h => h.includes(p));
      if (i >= 0) return i;
    }
    return -1;
  }
  const iCuenta = col(['cuenta', 'codigo', 'code', 'cta', 'num', 'nro']);
  const iDesc   = col(['descripcion', 'nombre', 'concepto', 'name', 'desc', 'detalle', 'detail']);
  const iActual = col(['actual', 'current', 'saldoactual', 'corriente', 'periodo1', 'ano1', 'saldo1']);
  const iAnt    = col(['anterior', 'prior', 'saldoanterior', 'periodo2', 'ano2', 'saldo2']);
  const iAnt2   = col(['anterior2', 'prev2', 'periodo3', 'ano3', 'saldo3', 'anteriordos']);
  // Balanza con columnas Debe y Haber (sin una columna de saldo actual): el saldo es Debe − Haber (deudor positivo, acreedor negativo).
  const iDebe   = iActual < 0 ? col(['debe', 'debito', 'debit', 'cargo']) : -1;
  const iHaber  = iActual < 0 ? col(['haber', 'credito', 'credit', 'abono']) : -1;
  const usaDebeHaber = iDebe >= 0 && iHaber >= 0 && iDebe !== iHaber;

  const toN = (v: string) => parseFloat(v.replace(/[$,\s]/g, '').replace(/\(([^)]+)\)/, '-$1')) || 0;
  const g   = (cells: string[], i: number, fb: number) => cells[i >= 0 ? i : fb] ?? '';

  const valid:   TrialBalanceRow[] = [];
  const skipped: SkippedRow[]      = [];

  lines.slice(headerIdx + 1).forEach((line, idx) => {
    const c        = splitLine(line);
    const rawCuenta = g(c, iCuenta, 0);
    const actual    = usaDebeHaber ? toN(g(c, iDebe, 2)) - toN(g(c, iHaber, 3)) : toN(g(c, iActual, 2));

    // Silently skip fully blank rows
    if (!rawCuenta && actual === 0) return;

    const { ok, reason } = isValidAccountCode(rawCuenta);
    if (!ok) {
      skipped.push({ lineNum: headerIdx + idx + 2, rawCuenta, reason: reason! });
      return;
    }

    valid.push({
      cuenta:          rawCuenta,
      descripcion:     g(c, iDesc, 1),
      saldo_actual:    actual,
      saldo_anterior:  usaDebeHaber && iAnt < 0 ? 0 : toN(g(c, iAnt, 3)),
      saldo_anterior2: usaDebeHaber && iAnt2 < 0 ? 0 : toN(g(c, iAnt2, 4)),
    });
  });

  return { valid, skipped };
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
