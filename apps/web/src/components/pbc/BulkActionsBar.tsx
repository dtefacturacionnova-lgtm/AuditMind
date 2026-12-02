'use client';

import { Ban, CalendarClock, CheckCircle2, RotateCcw, Trash2, X, XCircle } from 'lucide-react';
import type { PbcItemView, PbcReviewDecision } from '@/hooks/usePbc';
import { decisionAvailability, deleteAvailability, scheduleAvailability, type Availability } from '@/lib/pbc/items';
import { cn } from '@/lib/utils';

const BTN = 'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45';

interface Action {
  key: string;
  label: string;
  icon: React.ElementType;
  availability: Availability;
  tone: 'ok' | 'danger' | 'neutral';
  run: () => void;
}

/**
 * Barra de acciones masivas: aparece con una casilla marcada o más. Si una acción no vale para alguno de los elegidos se deshabilita y el motivo queda
 * escrito debajo («3 de los seleccionados no están entregados»), no solo en un tooltip. El servidor decide de verdad (todo o nada).
 */
export function BulkActionsBar({
  selected, onClear, onDecision, onChangeDate, onDelete, busy,
}: {
  selected: PbcItemView[];
  onClear: () => void;
  onDecision: (decision: PbcReviewDecision) => void;
  onChangeDate: () => void;
  onDelete: () => void;
  busy: boolean;
}) {
  if (selected.length === 0) return null;
  const actions: Action[] = [
    { key: 'accept', label: 'Aceptar', icon: CheckCircle2, availability: decisionAvailability(selected, 'ACCEPT'), tone: 'ok', run: () => onDecision('ACCEPT') },
    { key: 'reject', label: 'Pedir ajustes', icon: XCircle, availability: decisionAvailability(selected, 'REJECT'), tone: 'danger', run: () => onDecision('REJECT') },
    { key: 'na', label: 'No aplica', icon: Ban, availability: decisionAvailability(selected, 'NOT_APPLICABLE'), tone: 'neutral', run: () => onDecision('NOT_APPLICABLE') },
    { key: 'reopen', label: 'Reabrir', icon: RotateCcw, availability: decisionAvailability(selected, 'REOPEN'), tone: 'neutral', run: () => onDecision('REOPEN') },
    { key: 'date', label: 'Cambiar fecha', icon: CalendarClock, availability: scheduleAvailability(selected), tone: 'neutral', run: onChangeDate },
    { key: 'delete', label: 'Eliminar', icon: Trash2, availability: deleteAvailability(selected), tone: 'danger', run: onDelete },
  ];
  const blocked = actions.filter((a) => !a.availability.ok && a.availability.message);

  return (
    <div role="region" aria-label="Acciones sobre los requerimientos elegidos" className="sticky bottom-3 z-20 rounded-xl border border-blue-200 bg-white p-3 shadow-lg">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-2 text-sm font-semibold text-gray-800" aria-live="polite">
          {selected.length} {selected.length === 1 ? 'elegido' : 'elegidos'}
        </p>
        {actions.map((a) => (
          <button
            key={a.key} type="button" onClick={a.run} disabled={!a.availability.ok || busy}
            title={a.availability.message ?? undefined}
            className={cn(
              BTN,
              a.tone === 'ok' && 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100',
              a.tone === 'danger' && 'border-red-200 text-red-700 hover:bg-red-50',
              a.tone === 'neutral' && 'border-gray-300 bg-white text-gray-800 hover:bg-gray-50',
            )}
          >
            <a.icon className="h-3.5 w-3.5" aria-hidden="true" />
            {a.label}
          </button>
        ))}
        <button type="button" onClick={onClear} className={cn(BTN, 'ml-auto border-transparent text-gray-600 hover:bg-gray-100')}>
          <X className="h-3.5 w-3.5" aria-hidden="true" /> Quitar selección
        </button>
      </div>
      {blocked.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-[11px] leading-snug text-gray-600">
          {blocked.map((a) => <li key={a.key}><span className="font-semibold">{a.label}:</span> {a.availability.message}</li>)}
        </ul>
      )}
    </div>
  );
}
