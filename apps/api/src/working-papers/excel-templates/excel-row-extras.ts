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

export function conservarExtrasDeFila(existentes: Row[], entrantes: Row[]): { filas: Row[]; sinReconocer: number; nombres: string[] } {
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
  // 2. Editada: la fila libre que más se le parece (más de la mitad de sus datos). Con empate solo decide la posición.
  const candidatas = entrantes.flatMap((nueva, i) => {
    if (pareja[i]) return [];
    const parecidas = existentes.map((antes, j) => ({ i, j, p: libre(j) ? parecido(antes, nueva, columnas) : 0 })).filter(c => c.p > 0);
    const mejor = Math.max(0, ...parecidas.map(c => c.p));
    const mejores = parecidas.filter(c => c.p === mejor);
    const elegida = mejores.find(c => c.j === i) ?? (mejores.length === 1 ? mejores[0] : undefined);
    // Justo la mitad basta solo si no se borró ni agregó ninguna fila y nada más se le parece.
    const enSuLugar = !!elegida && elegida.j === i && parecidas.length === 1 && entrantes.length === existentes.length;
    return elegida && (elegida.p > 0.5 || (elegida.p === 0.5 && enSuLugar)) ? [elegida] : [];
  });
  candidatas.sort((a, b) => b.p - a.p || Math.abs(a.i - a.j) - Math.abs(b.i - b.j))
    .forEach(c => { if (!pareja[c.i] && libre(c.j)) tomar(c.i, c.j); });

  const filas = entrantes.map((nueva, i) => {
    const limpia = Object.fromEntries(Object.entries(nueva).map(([k, v]) => [k, v instanceof Date ? fechaIso(v) : v]));
    const antes = pareja[i];
    if (!antes) return limpia;
    return { ...Object.fromEntries(Object.entries(antes).filter(([k]) => esExtra(k))), ...limpia };
  });
  const huerfanas = existentes.filter((r, j) => libre(j) && tieneSoporte(r));
  // Para que el aviso diga cuáles son: el primer dato de texto de cada una.
  const nombres = huerfanas.map(r => columnas.map(k => String(r[k] ?? '').trim()).find(v => v && Number.isNaN(Number(v))) ?? '(sin texto)');
  return { filas: [...filas, ...huerfanas], sinReconocer: huerfanas.length, nombres };
}
