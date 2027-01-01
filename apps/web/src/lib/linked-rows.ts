/**
 * Filas vinculadas de una tabla a otra (p. ej. una fila de resultados por cada procedimiento).
 * Las que crea el sistema llevan `_auto`; mientras nadie las complete, siguen a la tabla de origen.
 */
type Row = Record<string, string>;

const text = (v: unknown): string => String(v ?? '').trim();

/** Devuelve las filas como deben quedar, o null si no hay nada que cambiar. Nunca retira una fila escrita por el auditor. */
export function reconcileLinkedRows(rows: Row[], source: Row[], keyColumns: string[], columns: string[]): Row[] | null {
  const keyOf = (r: Row) => JSON.stringify(keyColumns.map(k => text(r[k])));
  const filled = source.filter(r => keyColumns.some(k => text(r[k])));
  const sourceKeys = new Set(filled.map(keyOf));

  const untouched = (r: Row) => Object.entries(r).every(([column, value]) =>
    keyColumns.includes(column) || column === '_auto' || column === '_id' || !text(value) || value === '[]');

  // Sobran las automáticas sin completar cuya clave ya no está en el origen (se corrigió lo que se estaba escribiendo).
  const kept = rows.filter(r => !(r._auto === '1' && !sourceKeys.has(keyOf(r)) && untouched(r)));
  const present = new Set(kept.map(keyOf));

  const additions: Row[] = [];
  for (const origin of filled) {
    const key = keyOf(origin);
    if (present.has(key)) continue;
    present.add(key);
    const row: Row = { _auto: '1' };
    for (const c of columns) row[c] = keyColumns.includes(c) ? (origin[c] ?? '') : '';
    additions.push(row);
  }

  return additions.length || kept.length !== rows.length ? [...kept, ...additions] : null;
}
