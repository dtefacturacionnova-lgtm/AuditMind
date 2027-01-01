'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import { useUser } from '@/hooks/useUser';

const CAMPO = 'mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
const CALIFICACIONES = [
  ['SATISFACTORY', 'Satisfactorio'],
  ['NEEDS_IMPROVEMENT', 'Con Observaciones'],
  ['UNSATISFACTORY', 'Insatisfactorio'],
  ['CRITICAL', 'Crítico'],
  ['NOT_RATED', 'Sin Calificación'],
] as const;

const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/El_Salvador' }).format(new Date());

interface Props {
  auditId: string;
  issuanceDate?: string | null;
  opinion?: string | null;
  /** La opinión viene del dictamen PT-FIN-DICT: aquí no se elige. */
  fromDictamen: boolean;
  missingPeriod: boolean;
}

/** Fija la fecha y la calificación del informe final. No se imprime. */
export function IssueReport({ auditId, issuanceDate, opinion, fromDictamen, missingPeriod }: Props) {
  const { hasRole } = useUser();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const inicial = () => ({
    issuanceDate: issuanceDate?.slice(0, 10) ?? hoy(),
    opinion: opinion ?? '',
  });
  const [form, setForm] = useState(inicial);
  const emitir = useMutation({
    mutationFn: () => apiClient.patch(`/audits/${auditId}/report-issuance`, {
      issuanceDate: form.issuanceDate,
      ...(!fromDictamen && form.opinion && { opinion: form.opinion }),
    }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['reports', 'audit', auditId] }); setOpen(false); },
  });
  const set = (k: keyof ReturnType<typeof inicial>) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  if (!hasRole(['AUDIT_MANAGER'])) return null;

  if (!open) {
    return (
      <div className="print:hidden mb-6 flex items-center justify-between gap-4 rounded-lg border border-gray-200 bg-gray-50 px-4 py-2 text-sm text-gray-700">
        <span>{issuanceDate ? 'Informe emitido. Puede corregir sus datos.' : 'El informe todavía no se ha emitido.'}</span>
        <button type="button" onClick={() => { setForm(inicial()); emitir.reset(); setOpen(true); }} className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700">
          {issuanceDate ? 'Corregir emisión' : 'Emitir informe'}
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); emitir.mutate(); }} className="print:hidden mb-6 space-y-3 rounded-xl border border-gray-200 bg-white p-4">
      {missingPeriod && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Falta el período examinado: complételo en el encargo, botón «Editar datos», antes de entregar el informe.
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-xs font-medium text-gray-600">Fecha de emisión<input type="date" required max={hoy()} value={form.issuanceDate} onChange={set('issuanceDate')} className={CAMPO} /></label>
        {fromDictamen ? (
          <p className="text-xs text-gray-500 sm:pt-6">La opinión sale del dictamen (PT-FIN-DICT).</p>
        ) : (
          <label className="block text-xs font-medium text-gray-600">Calificación
            <select value={form.opinion} onChange={set('opinion')} className={CAMPO}>
              <option value="">— Seleccione —</option>
              {CALIFICACIONES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
        )}
      </div>
      {emitir.isError && <p className="text-xs text-red-600">{(emitir.error as Error).message}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-gray-200 px-4 py-2 text-sm hover:bg-gray-50">Cancelar</button>
        <button type="submit" disabled={emitir.isPending || !form.issuanceDate || (!fromDictamen && !form.opinion)} className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700 disabled:opacity-60">
          {emitir.isPending ? 'Guardando…' : 'Emitir'}
        </button>
      </div>
    </form>
  );
}
