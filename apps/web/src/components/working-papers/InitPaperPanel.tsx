'use client';

import { useState } from 'react';
import { FileText, LayoutTemplate, Loader2 } from 'lucide-react';
import { useInitFromTemplate, useBlankPaper } from '@/hooks/useWorkingPaperGraph';
import { usePaperCatalogue } from '@/hooks/useWorkingPapers';

/** Papel inteligente sin secciones: se inicia con su formato, se elige uno del catálogo o se usa en blanco. */
export function InitPaperPanel({ paperId, paperCode, auditType }: { paperId: string; paperCode?: string; auditType?: string }) {
  const { data: all, isLoading, isError } = usePaperCatalogue();
  const { data: allowed = [] } = usePaperCatalogue(auditType);
  const [selected, setSelected] = useState('');
  const init = useInitFromTemplate();
  const blank = useBlankPaper();
  const busy = init.isPending || blank.isPending;
  const error = (init.error ?? blank.error) as Error | null;
  const assigned = paperCode ? all?.find((p) => p.code === paperCode) : undefined;
  const key = assigned?.code ?? selected;

  if (isLoading) return <div className="flex justify-center py-20"><Loader2 className="w-7 h-7 animate-spin text-blue-500" /></div>;

  return (
    <div className="flex flex-col items-center py-16 gap-6 text-center">
      <div className="w-16 h-16 rounded-2xl bg-blue-50 border border-blue-200 flex items-center justify-center">
        <LayoutTemplate className="w-8 h-8 text-blue-400" />
      </div>
      <div>
        <p className="text-base font-semibold text-gray-800 mb-1">Este papel no tiene secciones todavía</p>
        {assigned ? (
          <>
            <p className="text-sm text-gray-500 max-w-sm">Formato asignado: <span className="font-semibold text-blue-700">{assigned.code}</span></p>
            <p className="text-xs text-gray-500 mt-1 max-w-sm">{assigned.title}</p>
          </>
        ) : (
          <p className="text-sm text-gray-500 max-w-sm">No tiene un formato asignado. Elija uno del catálogo o úselo en blanco para escribir su trabajo en texto libre.</p>
        )}
      </div>

      <div className="w-full max-w-xs space-y-3">
        {!assigned && (
          <select
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            aria-label="Formato del papel"
            className="w-full text-sm border border-gray-200 rounded-xl px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
          >
            <option value="">— Seleccionar formato —</option>
            {[...new Set(allowed.map((p) => p.group))].map((group) => (
              <optgroup key={group} label={group}>
                {allowed.filter((p) => p.group === group).map((p) => <option key={p.code} value={p.code}>{p.title} ({p.code})</option>)}
              </optgroup>
            ))}
          </select>
        )}
        <button
          type="button"
          onClick={() => init.mutate({ paperId, templateKey: key })}
          disabled={!key || busy}
          className="w-full flex items-center justify-center gap-2 py-2.5 bg-blue-600 text-white text-sm font-semibold rounded-xl hover:bg-blue-700 disabled:opacity-40 transition-colors"
        >
          {init.isPending ? <><Loader2 className="w-4 h-4 animate-spin" /> Iniciando…</> : <><LayoutTemplate className="w-4 h-4" /> {assigned ? 'Iniciar papel' : 'Usar este formato'}</>}
        </button>
        {!assigned && (
          <button
            type="button"
            onClick={() => blank.mutate(paperId)}
            disabled={busy}
            className="w-full flex items-center justify-center gap-2 py-2.5 border border-gray-300 text-gray-700 text-sm font-semibold rounded-xl hover:bg-gray-50 disabled:opacity-40 transition-colors"
          >
            {blank.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />} Usar como papel en blanco
          </button>
        )}
        {(error || isError) && <p role="alert" className="text-xs text-red-600">{error?.message ?? 'No se pudo leer el catálogo de formatos. Recargue la página.'}</p>}
      </div>
    </div>
  );
}
