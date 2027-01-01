import * as XLSX from 'xlsx';
import { parseAmount } from './trial-balance-parse';

/**
 * Lectura del archivo de población del muestreo (PT-A4). Los números de Excel se toman con su valor real, no con el texto que
 * muestra la celda (1,234.56 visto sin decimales entraba como 1,235), y el texto se lee con el mismo lector que la balanza
 * («1.234,56» entraba mil veces menor).
 */
export type PopulationRow = Record<string, string | number>;

export function readPopulation(data: string | ArrayBuffer, type: 'binary' | 'array' = 'binary'): PopulationRow[] {
  // `raw` deja el texto de un CSV tal cual; `cellDates` distingue una fecha de un número
  const wb = XLSX.read(data, { type, raw: true, cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const shown = XLSX.utils.sheet_to_json<Record<string, string>>(ws, { raw: false, defval: '' });
  const real = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { raw: true, defval: '' });
  return shown.map((row, i) => {
    const out: PopulationRow = {};
    for (const key of Object.keys(row)) {
      const value = real[i]?.[key];
      out[key] = typeof value === 'number' ? value : row[key];
    }
    return out;
  });
}

/** Monto sin signo de una celda; null si hay algo escrito que no se puede leer. */
export function readSampleAmount(cell: string | number | undefined): number | null {
  if (typeof cell === 'number') return Number.isFinite(cell) ? Math.abs(cell) : null;
  const text = String(cell ?? '').replace(/us\$|usd/gi, '');
  const value = parseAmount(text);
  return value === null ? null : Math.abs(value);
}
