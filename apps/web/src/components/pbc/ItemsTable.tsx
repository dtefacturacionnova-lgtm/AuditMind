'use client';

import { ArrowDown, ArrowUp, MessageSquare, Paperclip } from 'lucide-react';
import { cn, formatDateUTC } from '@/lib/utils';
import type { PbcItemView } from '@/hooks/usePbc';
import { daysLeft, dueSentence, dueTone, groupBySection, moveWithinSection } from '@/lib/pbc/items';
import { ItemStatusBadge, PriorityLabel } from './PbcBadges';

/**
 * Tabla de requerimientos agrupada por sección (en el orden de aparición; «Sin sección» al final). Casillas para las acciones masivas, fecha en rojo si
 * está atrasado y en ámbar si vence en 6 días o menos, y flechas para reordenar dentro de la sección (solo con todo visible: el servidor exige la lista completa).
 * Los títulos, códigos y secciones son texto escrito por el equipo o importado de un Excel: se pintan como texto.
 */
export function ItemsTable({
  items, allItems, selected, onToggle, onToggleMany, onOpen, openId, now, canReorder, reorderBusy, onReorder,
}: {
  /** Los que pasan el filtro. */
  items: PbcItemView[];
  /** Todos, en el orden del paquete (para reordenar). */
  allItems: PbcItemView[];
  selected: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onToggleMany: (ids: string[], on: boolean) => void;
  onOpen: (id: string) => void;
  openId: string | null;
  now: Date;
  /** Hay permiso y no hay filtro ni búsqueda activos. */
  canReorder: boolean;
  reorderBusy: boolean;
  onReorder: (orderedIds: string[]) => void;
}) {
  const groups = groupBySection(items);
  const allIds = items.map((i) => i.id);
  const allSelected = allIds.length > 0 && allIds.every((id) => selected.has(id));
  const someSelected = allIds.some((id) => selected.has(id));

  return (
    <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
      <table className="w-full min-w-[760px] border-collapse text-left">
        <caption className="sr-only">Requerimientos del paquete</caption>
        <thead>
          <tr className="border-b border-gray-200 bg-gray-50 text-xs font-medium uppercase tracking-wide text-gray-500">
            <th scope="col" className="w-10 px-3 py-2.5">
              <input
                type="checkbox" aria-label="Elegir todos los requerimientos visibles" checked={allSelected}
                ref={(el) => { if (el) el.indeterminate = !allSelected && someSelected; }}
                onChange={(e) => onToggleMany(allIds, e.target.checked)}
              />
            </th>
            <th scope="col" className="w-20 px-2 py-2.5">Código</th>
            <th scope="col" className="px-2 py-2.5">Requerimiento</th>
            <th scope="col" className="w-20 px-2 py-2.5">Prioridad</th>
            <th scope="col" className="w-44 px-2 py-2.5">Fecha límite</th>
            <th scope="col" className="w-36 px-2 py-2.5">Estado</th>
            <th scope="col" className="w-16 px-2 py-2.5 text-center">Archivos</th>
            <th scope="col" className="w-16 px-2 py-2.5 text-center">Mensajes</th>
            <th scope="col" className="w-24 px-2 py-2.5"><span className="sr-only">Acciones</span></th>
          </tr>
        </thead>
        {groups.map((g) => {
          const ids = g.items.map((i) => i.id);
          const groupAll = ids.every((id) => selected.has(id));
          return (
            <tbody key={g.key || '__none__'} className="divide-y divide-gray-100">
              <tr className="bg-gray-50/70">
                <td className="px-3 py-1.5">
                  <input type="checkbox" aria-label={`Elegir toda la sección ${g.label}`} checked={groupAll} onChange={(e) => onToggleMany(ids, e.target.checked)} />
                </td>
                <th scope="rowgroup" colSpan={8} className="px-2 py-1.5 text-left text-xs font-semibold text-gray-700">
                  {g.label} <span className="font-normal text-gray-500">· {g.items.length}</span>
                </th>
              </tr>
              {g.items.map((i) => {
                const tone = dueTone(i, now);
                const left = daysLeft(i.dueDate, now);
                const up = canReorder ? moveWithinSection(allItems, i.id, -1) : null;
                const down = canReorder ? moveWithinSection(allItems, i.id, 1) : null;
                return (
                  <tr key={i.id} className={cn('hover:bg-gray-50', openId === i.id && 'bg-blue-50/50')}>
                    <td className="px-3 py-2.5">
                      <input type="checkbox" aria-label={`Elegir «${i.title}»`} checked={selected.has(i.id)} onChange={() => onToggle(i.id)} />
                    </td>
                    <td className="px-2 py-2.5 font-mono text-xs text-gray-600">{i.code ?? '—'}</td>
                    <td className="px-2 py-2.5">
                      <button type="button" onClick={() => onOpen(i.id)} className="block max-w-full text-left text-sm font-medium text-gray-800 hover:text-blue-700 hover:underline">
                        <span className="line-clamp-2 break-words">{i.title}</span>
                      </button>
                    </td>
                    <td className="px-2 py-2.5"><PriorityLabel priority={i.priority} /></td>
                    <td className="px-2 py-2.5">
                      <span className={cn('text-xs', tone === 'overdue' ? 'font-semibold text-red-600' : tone === 'soon' ? 'font-semibold text-amber-700' : 'text-gray-600')}>
                        {formatDateUTC(i.dueDate)}
                      </span>
                      {(tone === 'overdue' || tone === 'soon') && (
                        <span className={cn('block text-[11px]', tone === 'overdue' ? 'text-red-600' : 'text-amber-700')}>{dueSentence(left)}</span>
                      )}
                    </td>
                    <td className="px-2 py-2.5"><ItemStatusBadge status={i.status} /></td>
                    <td className="px-2 py-2.5 text-center text-xs text-gray-600">
                      {i.fileCount > 0 ? <span className="inline-flex items-center gap-1"><Paperclip className="h-3 w-3" aria-hidden="true" />{i.fileCount}<span className="sr-only"> archivos</span></span> : '—'}
                    </td>
                    <td className="px-2 py-2.5 text-center text-xs text-gray-600">
                      {i.messageCount > 0 ? <span className="inline-flex items-center gap-1"><MessageSquare className="h-3 w-3" aria-hidden="true" />{i.messageCount}<span className="sr-only"> mensajes</span></span> : '—'}
                    </td>
                    <td className="px-2 py-2.5">
                      <div className="flex items-center justify-end gap-0.5">
                        {canReorder && (
                          <>
                            <button
                              type="button" disabled={!up || reorderBusy} onClick={() => up && onReorder(up)}
                              aria-label={`Subir «${i.title}»`} title="Subir dentro de su sección"
                              className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-30"
                            ><ArrowUp className="h-3.5 w-3.5" aria-hidden="true" /></button>
                            <button
                              type="button" disabled={!down || reorderBusy} onClick={() => down && onReorder(down)}
                              aria-label={`Bajar «${i.title}»`} title="Bajar dentro de su sección"
                              className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-30"
                            ><ArrowDown className="h-3.5 w-3.5" aria-hidden="true" /></button>
                          </>
                        )}
                        <button type="button" onClick={() => onOpen(i.id)} className="rounded border border-gray-200 px-2 py-0.5 text-xs font-medium text-gray-700 hover:bg-gray-100">Ver</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}
