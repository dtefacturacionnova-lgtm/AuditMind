'use client';

import { Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ITEM_FILTERS, type ItemFilter } from '@/lib/pbc/items';

/** Chips con contador y buscador por título, código o sección. Filtra en el navegador (un paquete admite hasta 300 requerimientos). */
export function PackageFilters({
  filter, onFilter, counts, search, onSearch,
}: {
  filter: ItemFilter;
  onFilter: (f: ItemFilter) => void;
  counts: Record<ItemFilter, number>;
  search: string;
  onSearch: (s: string) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar requerimientos">
        {ITEM_FILTERS.map((f) => {
          const active = filter === f.key;
          return (
            <button
              key={f.key} type="button" onClick={() => onFilter(f.key)} aria-pressed={active}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-[3px] border px-3 py-1 text-xs font-medium transition-colors',
                active ? 'border-blue-300 bg-blue-50 text-blue-800' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50',
              )}
            >
              {f.label}
              <span className={cn('rounded-[3px] px-1.5 text-[11px] font-semibold', active ? 'bg-white text-blue-800' : 'bg-gray-100 text-gray-600')}>
                {counts[f.key]}
              </span>
            </button>
          );
        })}
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
        <input
          type="search" value={search} onChange={(e) => onSearch(e.target.value)} aria-label="Buscar requerimientos"
          placeholder="Buscar por título, código o sección…"
          className="w-full rounded-lg border border-gray-200 py-2 pl-9 pr-4 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>
    </div>
  );
}
