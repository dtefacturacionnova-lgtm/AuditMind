'use client';

import type { ReactNode } from 'react';
import type { PortalItem } from '@/lib/portal-api';
import { TAB_LABEL, TAB_ORDER, filterByTab, groupBySection, tabCounts, type PortalTab } from '@/lib/portal/package';

const EMPTY: Record<PortalTab, string> = {
  pending: 'No tienes requerimientos pendientes. Revisa «Entregados» para ver lo que ya está en manos del equipo auditor.',
  delivered: 'Todavía no hay requerimientos entregados esperando revisión.',
  accepted: 'Todavía no hay requerimientos aceptados.',
  all: 'El equipo auditor aún no agregó requerimientos a este paquete. Vuelve más tarde o escríbele en la conversación general.',
};

/** Pestañas (con contador) y, debajo, los requerimientos agrupados por sección. `renderItem` pinta cada tarjeta. */
export function PortalItemList({ items, tab, onTab, renderItem }: {
  items: PortalItem[]; tab: PortalTab; onTab: (t: PortalTab) => void; renderItem: (item: PortalItem) => ReactNode;
}) {
  const counts = tabCounts(items);
  const groups = groupBySection(filterByTab(items, tab));
  const onKey = (e: React.KeyboardEvent, i: number) => {
    // Flechas izquierda/derecha cambian de pestaña (patrón de pestañas del teclado).
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = TAB_ORDER[(i + (e.key === 'ArrowRight' ? 1 : TAB_ORDER.length - 1)) % TAB_ORDER.length];
    onTab(next);
    document.getElementById(`portal-tab-${next}`)?.focus();
  };

  return (
    <section aria-label="Requerimientos" className="space-y-4">
      <div role="tablist" aria-label="Filtrar requerimientos" className="flex flex-wrap gap-1 border-b border-nc-line">
        {TAB_ORDER.map((t, i) => {
          const on = t === tab;
          return (
            <button
              key={t} id={`portal-tab-${t}`} role="tab" type="button" aria-selected={on} aria-controls="portal-tabpanel" tabIndex={on ? 0 : -1}
              onClick={() => onTab(t)} onKeyDown={(e) => onKey(e, i)}
              className={`-mb-px border-b-2 px-3 py-2 text-sm transition-colors ${on ? 'border-nc-accent font-semibold text-nc-text' : 'border-transparent text-nc-muted hover:text-nc-text'}`}
            >
              {TAB_LABEL[t]} <span className="ml-1 rounded-[3px] bg-nc-hover px-1.5 py-0.5 text-[11px] font-semibold text-nc-muted">{counts[t]}</span>
            </button>
          );
        })}
      </div>

      <div id="portal-tabpanel" role="tabpanel" aria-labelledby={`portal-tab-${tab}`} className="space-y-6">
        {groups.length === 0 ? (
          <p className="rounded-nc border border-nc-line bg-nc-panel px-4 py-8 text-center text-sm text-nc-muted">{EMPTY[items.length === 0 ? 'all' : tab]}</p>
        ) : (
          groups.map((g) => (
            <div key={g.section ?? '__none'}>
              {/* Con una sola sección sin nombre no hace falta el título. */}
              {!(groups.length === 1 && g.section === null) && (
                <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-nc-muted break-words">{g.title}</h2>
              )}
              <ul className="space-y-2">{g.items.map((it) => renderItem(it))}</ul>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
