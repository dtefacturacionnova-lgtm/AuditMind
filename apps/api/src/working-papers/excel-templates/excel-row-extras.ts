/**
 * El Excel fuera de línea solo lleva las columnas visibles. Las notas, la evidencia y el identificador de cada fila se pasan de la
 * fila que ya existía, reconocida por sus datos. Si no se puede saber con seguridad cuál es, no se adivina: la fila con notas o
 * evidencia se conserva al final para que el auditor decida.
 */
type Row = Record<string, unknown>;

const esExtra = (k: string) => k.startsWith('_') || k === 'id' || k === 'attachments';
/** La numeración de filas cambia al borrar o mover: no sirve para reconocer una fila. */
const esNumeracion = (k: string) => /^(#|n\.?\s*[°º]\.?|no\.?|n[úu]m\.?|correlativo|[íi]tem)$/i.test(k.trim());

const fechaIso = (d: Date) => (Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10));

const norm = (v: unknown): string => {
  if (v instanceof Date) return fechaIso(v);
  const s = String(v ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}T00:00:00(\.000)?Z$/.test(s)) return s.slice(0, 10);
  const sinMiles = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s) ? s.replace(/,/g, '') : s;
  return sinMiles !== '' && !Number.isNaN(Number(sinMiles)) ? String(Number(sinMiles)) : s;
};

const tieneSoporte = (r: Row) => [r['_nota'], r['_attachments'], r['attachments']]
  .some(v => (Array.isArray(v) ? v.length > 0 : !!String(v ?? '').trim() && String(v).trim() !== '[]'));

/** Proporción de celdas iguales entre las que tienen algo en alguna de las dos filas. */
function parecido(antes: Row, nueva: Row, columnas: string[]): number {
  const llenas = columnas.filter(k => norm(antes[k]) !== '' || norm(nueva[k]) !== '');
  return llenas.length ? llenas.filter(k => norm(antes[k]) === norm(nueva[k])).length / llenas.length : 0;
}

export function conservarExtrasDeFila(existentes: Row[], entrantes: Row[]): { filas: Row[]; sinReconocer: number } {
  const usadas = new Set<number>();
  const pareja: Array<Row | undefined> = entrantes.map(() => undefined);
  const columnas = [...new Set(entrantes.flatMap(r => Object.keys(r)))].filter(k => !esExtra(k) && !esNumeracion(k));
  const tomar = (i: number, j: number) => { usadas.add(j); pareja[i] = existentes[j]; };
  const libre = (j: number) => !usadas.has(j);

  // 1. Mismos datos.
  entrantes.forEach((nueva, i) => {
    const iguales = (antes: Row, j: number) => libre(j) && parecido(antes, nueva, columnas) === 1;
    const j = existentes[i] && iguales(existentes[i], i) ? i : existentes.findIndex(iguales);
    if (j >= 0) tomar(i, j);
  });
  // 2. Editada en su lugar: misma posición y al menos la mitad de sus datos.
  entrantes.forEach((nueva, i) => {
    if (!pareja[i] && existentes[i] && libre(i) && parecido(existentes[i], nueva, columnas) >= 0.5) tomar(i, i);
  });
  // 3. Editada y movida: solo si una única fila se le parece en más de la mitad.
  entrantes.forEach((nueva, i) => {
    if (pareja[i]) return;
    const candidatas = existentes.map((antes, j) => ({ j, p: libre(j) ? parecido(antes, nueva, columnas) : 0 })).filter(c => c.p > 0.5);
    if (candidatas.length === 1) tomar(i, candidatas[0].j);
  });

  const filas = entrantes.map((nueva, i) => {
    const limpia = Object.fromEntries(Object.entries(nueva).map(([k, v]) => [k, v instanceof Date ? fechaIso(v) : v]));
    const antes = pareja[i];
    if (!antes) return limpia;
    return { ...Object.fromEntries(Object.entries(antes).filter(([k]) => esExtra(k))), ...limpia };
  });
  const huerfanas = existentes.filter((r, j) => libre(j) && tieneSoporte(r));
  return { filas: [...filas, ...huerfanas], sinReconocer: huerfanas.length };
}
