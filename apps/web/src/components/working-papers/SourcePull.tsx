'use client';

import { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { usePullFromSource } from '@/hooks/useWorkingPaperGraph';

interface Props {
  paperId: string;
  sectionKey: string;
  hasValue: boolean;
  /** Texto legible de la propuesta; la tabla se muestra fila por fila. */
  format: (value: unknown) => string;
  onUse: (value: unknown) => void;
}

const preview = (value: unknown, format: Props['format']) =>
  Array.isArray(value)
    ? value.map((r) => Object.entries(r as Record<string, unknown>).filter(([k, v]) => !k.startsWith('_') && v).map(([, v]) => String(v)).join(' · ')).join('\n')
    : format(value);

/** «Traer de la fuente»: muestra lo que propone el otro papel; nada se guarda hasta que el auditor lo usa. */
export function SourcePull({ paperId, sectionKey, hasValue, format, onUse }: Props) {
  const pull = usePullFromSource();
  const [open, setOpen] = useState(false);
  const button = 'flex items-center gap-1 rounded-[3px] border px-2 py-1 text-[11px] disabled:opacity-50';
  const result = pull.data;
  const replaces = hasValue && !Array.isArray(result?.value);

  return (
    <div className="mb-2">
      <button
        type="button"
        onClick={() => { setOpen(true); pull.mutate({ paperId, sectionKey }); }}
        disabled={pull.isPending}
        className={`${button} border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100`}
      >
        {pull.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />} Traer de la fuente
      </button>
      {open && pull.isError && <p role="alert" className="mt-1 text-[11px] text-red-600">{(pull.error as Error).message}</p>}
      {open && result && !pull.isPending && (
        <div className="mt-2 rounded-lg border border-gray-200 bg-white p-2.5 space-y-2">
          <p className="text-[11px] font-semibold text-gray-600">Propuesta desde {result.source}</p>
          {result.value !== null && <div className="max-h-64 overflow-y-auto whitespace-pre-wrap text-xs text-gray-700">{preview(result.value, format)}</div>}
          {result.notes.map((n) => <p key={n} className="text-[11px] text-gray-600">{n}</p>)}
          <div className="flex flex-wrap gap-2">
            {result.value !== null && (
              <button type="button" onClick={() => { onUse(result.value); setOpen(false); }} className={`${button} border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100`}>
                {replaces ? 'Usar y reemplazar lo escrito' : 'Usar la propuesta'}
              </button>
            )}
            <button type="button" onClick={() => setOpen(false)} className={`${button} border-gray-200 bg-white text-gray-700 hover:bg-gray-50`}>
              {result.value !== null ? 'Descartar' : 'Cerrar'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
