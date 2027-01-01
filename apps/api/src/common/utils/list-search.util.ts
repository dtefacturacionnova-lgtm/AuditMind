/** Apoyo de los listados: la búsqueda y los conteos se calculan en el servidor, sobre todos los registros y no solo la página. */

/** Texto a buscar, sin espacios sobrantes y con un largo razonable; undefined si no hay nada que buscar. */
export function searchTerm(raw: unknown): { contains: string; mode: 'insensitive' } | undefined {
  const text = typeof raw === 'string' ? raw.trim().slice(0, 100) : '';
  return text ? { contains: text, mode: 'insensitive' } : undefined;
}

/** Convierte las filas de un `groupBy` por estado en `{ ESTADO: cantidad }`. */
export function countByStatus(rows: Array<{ status: string; _count: { _all: number } }>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) counts[row.status] = (counts[row.status] ?? 0) + row._count._all;
  return counts;
}
