'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import type { Audit } from '@/hooks/useAudits';

const CAMPO = 'mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';

/** Corrige los datos del encargo después de creado. La materialidad se define en su papel, no aquí. */
export function EditAuditData({ audit }: { audit: Audit }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const inicial = () => ({
    title: audit.title ?? '',
    startDate: audit.startDate?.slice(0, 10) ?? '',
    endDate: audit.endDate?.slice(0, 10) ?? '',
    auditPeriodStart: audit.auditPeriodStart?.slice(0, 10) ?? '',
    auditPeriodEnd: audit.auditPeriodEnd?.slice(0, 10) ?? '',
    plannedHours: audit.estimatedHours ? String(audit.estimatedHours) : '',
    scope: audit.scope ?? '',
    objectives: typeof audit.objectives === 'string' ? audit.objectives : '',
  });
  const [form, setForm] = useState(inicial);
  const guardar = useMutation({
    mutationFn: () => apiClient.patch(`/audits/${audit.id}`, {
      title: form.title.trim(),
      scope: form.scope,
      objectives: form.objectives,
      ...(form.startDate && { startDate: form.startDate }),
      ...(form.endDate && { endDate: form.endDate }),
      ...(form.auditPeriodStart && { auditPeriodStart: form.auditPeriodStart }),
      ...(form.auditPeriodEnd && { auditPeriodEnd: form.auditPeriodEnd }),
      ...(form.plannedHours && { plannedHours: Number(form.plannedHours) }),
    }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['audits'] }); setOpen(false); },
  });
  const set = (k: keyof ReturnType<typeof inicial>) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const fechasMal = !!form.startDate && !!form.endDate && form.endDate < form.startDate;
  const periodoMal = !!form.auditPeriodStart && !!form.auditPeriodEnd && form.auditPeriodEnd < form.auditPeriodStart;

  if (!open) {
    return (
      <div className="flex justify-end">
        <button type="button" onClick={() => { setForm(inicial()); guardar.reset(); setOpen(true); }} className="text-sm text-blue-600 hover:underline">
          Editar datos
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}
      className="mb-6 space-y-3 rounded-xl border border-gray-200 bg-white p-4"
    >
      <label className="block text-xs font-medium text-gray-600">Título<input required value={form.title} onChange={set('title')} className={CAMPO} /></label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="block text-xs font-medium text-gray-600">Inicio<input type="date" value={form.startDate} onChange={set('startDate')} className={CAMPO} /></label>
        <label className="block text-xs font-medium text-gray-600">Fin<input type="date" value={form.endDate} onChange={set('endDate')} className={CAMPO} /></label>
        <label className="block text-xs font-medium text-gray-600">Horas estimadas<input type="number" min="0" value={form.plannedHours} onChange={set('plannedHours')} className={CAMPO} /></label>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-xs font-medium text-gray-600">Período examinado: desde<input type="date" value={form.auditPeriodStart} onChange={set('auditPeriodStart')} className={CAMPO} /></label>
        <label className="block text-xs font-medium text-gray-600">hasta<input type="date" value={form.auditPeriodEnd} onChange={set('auditPeriodEnd')} className={CAMPO} /></label>
      </div>
      <label className="block text-xs font-medium text-gray-600">Objetivos<textarea rows={3} value={form.objectives} onChange={set('objectives')} className={CAMPO} /></label>
      <label className="block text-xs font-medium text-gray-600">Alcance<textarea rows={3} value={form.scope} onChange={set('scope')} className={CAMPO} /></label>
      {fechasMal && <p className="text-xs text-red-600">La fecha de fin es anterior a la de inicio.</p>}
      {periodoMal && <p className="text-xs text-red-600">El período examinado termina antes de empezar.</p>}
      {guardar.isError && <p className="text-xs text-red-600">{(guardar.error as Error).message}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-gray-200 px-4 py-2 text-sm hover:bg-gray-50">Cancelar</button>
        <button type="submit" disabled={guardar.isPending || !form.title.trim() || fechasMal || periodoMal} className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700 disabled:opacity-60">
          {guardar.isPending ? 'Guardando…' : 'Guardar'}
        </button>
      </div>
    </form>
  );
}
