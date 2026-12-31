/**
 * Rellena cada fila con las columnas de la tabla. Las claves internas (las que empiezan con «_») se conservan siempre: el
 * servidor las usa para saber de dónde vino cada fila (confirmación, plantilla) y qué está pendiente.
 */
export function padMatrixRows(rows: Record<string, string>[], columns: string[]): Record<string, string>[] {
  return rows.map(r => {
    const out: Record<string, string> = {};
    for (const c of columns) out[c] = r[c] ?? '';
    for (const k of Object.keys(r)) {
      if (k.startsWith('_')) out[k] = r[k];
    }
    return out;
  });
}
