/**
 * El Excel fuera de línea solo lleva las columnas visibles. Las notas, la evidencia y el identificador de cada fila se pasan de la
 * fila que ya existía: primero la que tiene los mismos datos; si el auditor editó alguno, la que conserva la primera columna.
 */
type Row = Record<string, unknown>;

const esExtra = (k: string) => k.startsWith('_') || k === 'id' || k === 'attachments';

const norm = (v: unknown) => {
  const s = String(v ?? '').trim();
  return s !== '' && !Number.isNaN(Number(s)) ? String(Number(s)) : s;
};

const tieneSoporte = (r: Row) => [r['_nota'], r['_attachments'], r['attachments']]
  .some(v => (Array.isArray(v) ? v.length > 0 : !!String(v ?? '').trim() && String(v).trim() !== '[]'));

export function conservarExtrasDeFila(existentes: Row[], entrantes: Row[]): { filas: Row[]; perdidas: number } {
  const usadas = new Set<number>();
  const pareja: Array<Row | undefined> = entrantes.map(() => undefined);

  const emparejar = (coincide: (antes: Row, nueva: Row) => boolean) => {
    entrantes.forEach((nueva, i) => {
      if (pareja[i]) return;
      const j = existentes.findIndex((antes, n) => !usadas.has(n) && coincide(antes, nueva));
      if (j >= 0) { usadas.add(j); pareja[i] = existentes[j]; }
    });
  };

  const columnas = (r: Row) => Object.keys(r).filter(k => !esExtra(k));
  emparejar((antes, nueva) => columnas(nueva).every(k => norm(antes[k]) === norm(nueva[k])));
  emparejar((antes, nueva) => {
    const llave = columnas(nueva)[0];
    return !!llave && norm(nueva[llave]) !== '' && norm(antes[llave]) === norm(nueva[llave]);
  });

  const filas = entrantes.map((nueva, i) => {
    const antes = pareja[i];
    if (!antes) return nueva;
    return { ...Object.fromEntries(Object.entries(antes).filter(([k]) => esExtra(k))), ...nueva };
  });
  const perdidas = existentes.filter((r, i) => !usadas.has(i) && tieneSoporte(r)).length;
  return { filas, perdidas };
}
