/**
 * Orden de columnas y agrupación por Principio de las tablas MATRIX.
 *
 * Las filas se guardan como objetos en una columna jsonb de Postgres, que NO conserva el
 * orden de las claves (las reordena por longitud y luego alfabéticamente). Por eso el orden
 * que ve el auditor no puede salir de `Object.keys(fila)`: se guarda aparte, en cada fila,
 * bajo la clave interna `_cols` (arreglo JSON de nombres de columna, en orden). Las claves
 * que empiezan con «_» nunca son columnas de datos y los PDF/Excel ya las ignoran.
 * Para papeles guardados antes de este cambio (sin `_cols`) se usa el orden de la plantilla
 * («Columnas: A | B | C» del aiHint) y, al final, las claves restantes.
 */

export type MatrixRow = Record<string, string>;

export const STORED_COLUMNS_KEY = '_cols';

/** Claves de datos de las filas, en el orden en que llegaron (sin las internas «_»). */
export function deriveColumns(rows: MatrixRow[]): string[] {
  const seen = new Set<string>();
  const cols: string[] = [];
  for (const row of rows) {
    for (const k of Object.keys(row)) {
      if (k.startsWith('_')) continue;
      if (!seen.has(k)) { seen.add(k); cols.push(k); }
    }
  }
  return cols;
}

/** Orden de columnas guardado en las filas, si existe y es válido. */
export function readStoredColumns(rows: MatrixRow[]): string[] | null {
  for (const r of rows) {
    const raw = r[STORED_COLUMNS_KEY];
    if (!raw) continue;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every(c => typeof c === 'string')) return parsed as string[];
    } catch { /* se ignora: se usa el orden de respaldo */ }
  }
  return null;
}

/**
 * Orden de visualización: primero el guardado (`_cols`); si no hay, el de la plantilla (`suggested`);
 * después, cualquier clave que no esté en esa lista, en el orden en que llegó.
 */
export function orderColumns(rows: MatrixRow[], suggested: string[] = []): string[] {
  const keys = deriveColumns(rows);
  const preferred = readStoredColumns(rows) ?? suggested;
  const ordered = preferred.filter((c, i) => keys.includes(c) && preferred.indexOf(c) === i);
  for (const k of keys) if (!ordered.includes(k)) ordered.push(k);
  return ordered;
}

/** Copia de la fila con el orden de columnas guardado. */
export function withStoredColumns(row: MatrixRow, columns: string[]): MatrixRow {
  return { ...row, [STORED_COLUMNS_KEY]: JSON.stringify(columns) };
}

function plain(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** Columna que agrupa filas consecutivas: la llamada «Principio» (por nombre); si no hay, la primera (comportamiento previo). */
export function findGroupColumn(columns: string[]): string | null {
  const byName = columns.find(c => plain(c).includes('principio'));
  if (byName) return byName;
  return columns.length > 1 ? columns[0] : null;
}

/** «N-A», «N/A», «NA» o «No aplica»: no cuentan en el conteo «X/Y Sí». */
export function isNotApplicableAnswer(answer: string): boolean {
  const n = plain(answer).replace(/[^a-z]/g, '');
  return n === 'na' || n === 'noaplica';
}

export interface GroupTally { positive: number; total: number }

/** «X/Y Sí» por grupo: Y = respuestas contestadas sin contar N/A. */
export function tallyByGroup(rows: MatrixRow[], groupCol: string, tallyCol: string, positiveOption: string): Map<string, GroupTally> {
  const stats = new Map<string, GroupTally>();
  for (const r of rows) {
    const key = r[groupCol] ?? '';
    const stat = stats.get(key) ?? { positive: 0, total: 0 };
    const answer = (r[tallyCol] ?? '').trim();
    if (answer && !isNotApplicableAnswer(answer)) {
      stat.total += 1;
      if (plain(answer) === plain(positiveOption)) stat.positive += 1;
    }
    stats.set(key, stat);
  }
  return stats;
}
