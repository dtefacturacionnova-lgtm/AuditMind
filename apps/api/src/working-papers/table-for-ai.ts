/**
 * Una tabla del papel como texto para la IA: una línea por fila, las de mayor riesgo primero, hasta donde quepa, y cuántas quedaron fuera.
 * Antes toda tabla se resumía en «[30 elementos]» (la IA nunca veía los riesgos) o se cortaba a media fila.
 */
type Row = Record<string, unknown>;

export interface TableText { text: string; used: number; total: number }

const plain = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/_/g, ' ').trim();
const LEVELS: Record<string, number> = {
  critico: 4, critica: 4, 'muy alto': 4, 'muy alta': 4, alto: 3, alta: 3, significativo: 3, moderado: 2, medio: 2, media: 2, bajo: 1, 'muy bajo': 0,
};
const LEVEL_COLUMN = /riesgo|rmm|residual|nivel|score|severidad|calificacion|^ri$|^rc$/;
const FLAG_COLUMN = /significativ|fraude|presente|pervasiv/;
const KEY_COLUMN = /riesgo|descripcion|area|ciclo|cuenta|impuesto|indicador|presuncion|nivel|rmm|score|respuesta|enfoque|asercion|afirmacion/;

const isRow = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);

function visibleCells(row: Row): [string, string][] {
  return Object.entries(row)
    .filter(([column, v]) => !column.startsWith('_') && column !== '#' && column !== 'id' && ['string', 'number', 'boolean'].includes(typeof v))
    .map(([column, v]): [string, string] => [column, (typeof v === 'boolean' ? (v ? 'Sí' : 'No') : String(v)).replace(/\s+/g, ' ').trim()])
    .filter(([, v]) => v !== '');
}

/** Importancia de la fila: el nivel más alto que declare, y «Sí» en las columnas de riesgo significativo o de fraude. */
export function rowPriority(row: Row): number {
  let level = -1;
  for (const [column, value] of visibleCells(row)) {
    const name = plain(column);
    const text = plain(value);
    if (LEVEL_COLUMN.test(name) && text in LEVELS) level = Math.max(level, LEVELS[text]);
    if (FLAG_COLUMN.test(name) && /^(si|x|true)$/.test(text)) level = Math.max(level, 3);
  }
  return level;
}

/** Filas con algo escrito, las más importantes primero (a igual nivel, en el orden del papel). */
export function rankedRows(value: unknown): Row[] {
  return (Array.isArray(value) ? value : [])
    .filter((r): r is Row => isRow(r) && visibleCells(r).length > 0)
    .map((row, i) => ({ row, i, p: rowPriority(row) }))
    .sort((a, b) => b.p - a.p || a.i - b.i)
    .map(({ row }) => row);
}

const cut = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, Math.max(0, max - 1)).trimEnd()}…`);

/** null si el valor no es una tabla con filas escritas. */
export function tableForAi(value: unknown, maxChars: number, cellChars = 220): TableText | null {
  const rows = rankedRows(value);
  if (rows.length === 0) return null;
  const lines: string[] = [];
  let length = 0;
  for (const row of rows) {
    const cells = visibleCells(row);
    const important = cells.filter(([c]) => KEY_COLUMN.test(plain(c)));
    const line = `- ${[...important, ...cells.filter((c) => !important.includes(c))].map(([c, v]) => `${c}: ${cut(v, cellChars)}`).join(' | ')}`;
    const fits = length + line.length + 1 <= maxChars;
    if (!fits && lines.length > 0) break;
    lines.push(fits ? line : cut(line, maxChars)); // la primera fila siempre entra, aunque recortada
    length += line.length + 1;
  }
  return { text: lines.join('\n'), used: lines.length, total: rows.length };
}

/** «(8 de 30 filas, las de mayor riesgo primero)»; vacío si van todas. */
export const coverageNote = (t: TableText): string => (t.used < t.total ? `(${t.used} de ${t.total} filas, las de mayor riesgo primero)` : '');
