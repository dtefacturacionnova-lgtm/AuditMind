/** Filtros de una lista en la dirección de la página: al volver, recargar o compartir el enlace se ve lo mismo. */
export type Filters = Record<string, string>;

/** Lee de `?a=1&b=2` solo las claves conocidas; lo demás de la dirección no entra a los filtros. */
export function readFilters<T extends Filters>(search: string, defaults: T): T {
  const q = new URLSearchParams(search);
  return Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, q.get(key) ?? value])) as T;
}

/** La dirección con los filtros puestos: lo que está en su valor inicial no se escribe y los parámetros ajenos se conservan. */
export function writeFilters<T extends Filters>(search: string, filters: T, defaults: T): string {
  const q = new URLSearchParams(search);
  for (const [key, value] of Object.entries(filters)) {
    if (value.trim() && value !== defaults[key]) q.set(key, value.trim());
    else q.delete(key);
  }
  const query = q.toString();
  return query ? `?${query}` : '';
}

/** ¿Hay algún filtro puesto? La página no cuenta. */
export const hasFilters = <T extends Filters>(filters: T, defaults: T): boolean =>
  Object.entries(filters).some(([key, value]) => key !== 'page' && value.trim() !== defaults[key]);

/** Número de página de la dirección: cualquier otra cosa es la primera. */
export const pageOf = (value: string): number => Math.max(1, Math.floor(Number(value)) || 1);
