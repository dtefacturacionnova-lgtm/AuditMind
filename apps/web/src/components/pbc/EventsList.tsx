'use client';

import { Loader2 } from 'lucide-react';
import { formatRelativeTime } from '@/lib/utils';
import { eventActor, eventLabel, eventNote, errorText } from '@/lib/pbc/items';
import type { PbcPackageEvent } from '@/hooks/usePbc';

/**
 * Bitácora del paquete o de un ítem (más reciente primero). Los motivos y títulos son texto escrito por personas: se pintan como texto.
 */
export function EventsList({
  events, loading, error, onRetry, emptyHint = 'Todavía no hay movimientos.',
}: {
  events: PbcPackageEvent[] | undefined;
  loading: boolean;
  error: unknown;
  onRetry?: () => void;
  emptyHint?: string;
}) {
  if (loading) {
    return <p className="flex items-center gap-2 py-3 text-xs text-gray-500" role="status"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Cargando historial…</p>;
  }
  if (error) {
    return (
      <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
        {errorText(error, 'No se pudo cargar el historial.')}{' '}
        {onRetry && <button type="button" onClick={onRetry} className="font-semibold underline">Reintentar</button>}
      </p>
    );
  }
  if (!events || events.length === 0) return <p className="py-3 text-xs text-gray-500">{emptyHint}</p>;
  return (
    <ol className="space-y-2.5">
      {events.map((e) => {
        const note = eventNote(e);
        return (
          <li key={e.id} className="border-l-2 border-gray-200 pl-3">
            <p className="text-xs font-medium text-gray-800">{eventLabel(e.type)}</p>
            {note && <p className="mt-0.5 line-clamp-3 whitespace-pre-wrap break-words text-xs text-gray-600">{note}</p>}
            <p className="mt-0.5 text-[11px] text-gray-500">
              {eventActor(e)} · {formatRelativeTime(e.at)}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
