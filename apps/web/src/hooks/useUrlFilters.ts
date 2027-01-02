'use client';

import { useCallback, useEffect, useState } from 'react';
import { hasFilters, readFilters, writeFilters, type Filters } from '@/lib/url-filters';

/**
 * Filtros de una lista guardados en la dirección. `defaults` debe ser una constante del módulo.
 * `ready` es falso hasta leer la dirección: la consulta espera, para no pedir antes la lista sin filtrar. Cambiar un filtro vuelve a la página 1.
 */
export function useUrlFilters<T extends Filters>(defaults: T) {
  const [filters, setFilters] = useState<T>(defaults);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setFilters(readFilters(window.location.search, defaults));
    setReady(true);
  }, [defaults]);

  useEffect(() => {
    if (!ready) return;
    const query = writeFilters(window.location.search, filters, defaults);
    if (query === window.location.search) return;
    try {
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${query}`);
    } catch { /* algunos navegadores limitan los cambios seguidos: la lista ya está filtrada */ }
  }, [ready, filters, defaults]);

  const setFilter = useCallback((patch: Partial<T>) => {
    setFilters((prev) => ({ ...prev, ...('page' in prev && !('page' in patch) ? { page: '1' } : {}), ...patch }));
  }, []);
  const clear = useCallback(() => setFilters(defaults), [defaults]);

  return { filters, setFilter, clear, ready, active: hasFilters(filters, defaults) };
}
