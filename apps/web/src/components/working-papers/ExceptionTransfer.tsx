'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { apiClient } from '@/lib/api-client';

export interface ExceptionData {
  auditId: string;
  paperId: string;
  stepRef: string;
  description: string;
  amount: number | null;
  difRef: string | null;
  destinations: { id: string; code: string; title: string }[];
  suggestedId: string | null;
}

interface Props {
  step: { id: string; difRef?: string | null; exceptionAmount?: number | string | null };
  readOnly: boolean;
  onRegistered: (stepId: string, patch: { difRef: string; exceptionAmount: number }) => Promise<void>;
}

const money = new Intl.NumberFormat('es-SV', { style: 'currency', currency: 'USD' });
const button = 'rounded-[3px] border border-gray-200 bg-white px-2 py-1 text-[11px] text-gray-700 hover:bg-gray-50 disabled:opacity-50';
const field = 'mt-0.5 w-full rounded border border-gray-200 bg-white px-2 py-1 text-xs';

/** De la excepción a la diferencia o al hallazgo, prellenados: nada se registra hasta que el auditor confirma. */
export function ExceptionTransfer({ step, readOnly, onRegistered }: Props) {
  const [data, setData] = useState<ExceptionData | null>(null);
  const [form, setForm] = useState({ paperId: '', area: '', description: '', amount: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const hasAmount = step.exceptionAmount !== null && step.exceptionAmount !== undefined && step.exceptionAmount !== '';

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await action(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  const open = () => run(async () => {
    const x = await apiClient.get<ExceptionData>(`/audit-procedures/steps/${step.id}/exception`);
    setData(x);
    setForm({ paperId: x.suggestedId ?? '', area: '', description: x.description, amount: x.amount === null ? '' : String(x.amount) });
  });

  const save = () => run(async () => {
    const r = await apiClient.post<{ difRef: string; amount: number }>(`/audit-procedures/steps/${step.id}/difference`, { ...form, amount: Number(form.amount) });
    setData(null);
    await onRegistered(step.id, { difRef: r.difRef, exceptionAmount: r.amount });
  });

  return (
    <div className="mt-1.5 space-y-1.5 text-[11px] text-gray-700">
      <div className="flex flex-wrap items-center gap-2">
        {hasAmount && <span className="font-semibold text-red-700">{money.format(Number(step.exceptionAmount))}</span>}
        {step.difRef ? <span>Registrada en: {step.difRef}</span> : (
          <>
            <span>Sin registrar como diferencia ni hallazgo.</span>
            {!readOnly && !data && (
              <>
                <button type="button" onClick={open} disabled={busy} className={button}>{busy ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Registrar diferencia'}</button>
                <Link href={`/dashboard/findings/new?actividad=${step.id}`} className={button}>Crear hallazgo</Link>
              </>
            )}
          </>
        )}
      </div>

      {data && (data.destinations.length === 0 ? (
        <p>El encargo no tiene un papel abierto donde registrar diferencias (prueba sustantiva o Cédula de Diferencias). Agréguelo o cree un hallazgo.</p>
      ) : (
        <div className="max-w-xl space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-2.5">
          <label className="block">Papel que la recibe
            <select className={field} value={form.paperId} onChange={(e) => setForm({ ...form, paperId: e.target.value })}>
              <option value="">— Elegir —</option>
              {data.destinations.map((d) => <option key={d.id} value={d.id}>{d.code} {d.title}</option>)}
            </select>
          </label>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block">Área o cuenta
              <input className={field} value={form.area} onChange={(e) => setForm({ ...form, area: e.target.value })} />
            </label>
            <label className="block">Diferencia ($)
              <input type="number" step={0.01} className={field} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            </label>
          </div>
          <label className="block">Descripción
            <textarea rows={2} className={field} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </label>
          <div className="flex gap-2">
            <button type="button" onClick={save} disabled={busy || !form.paperId || !form.area.trim() || !form.description.trim() || !Number(form.amount)} className={button}>Registrar</button>
            <button type="button" onClick={() => setData(null)} disabled={busy} className={button}>Cancelar</button>
          </div>
        </div>
      ))}
      {error && <p role="alert" className="text-red-600">{error}</p>}
    </div>
  );
}
