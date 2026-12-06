'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Loader2, Landmark, Briefcase } from 'lucide-react';
import { cn, formatMoney } from '@/lib/utils';
import { useProfitabilityByClassification, type ClassificationRow } from '@/hooks/usePortfolio';

const fmtHours = (h: number) => h.toLocaleString('es-SV', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

type View = 'centro' | 'cargo';

/**
 * Horas y costos del año agrupados por centro de costo o por cargo. La clasificación de cada persona es la de su perfil de costeo de ese
 * año (así el reporte de un año cerrado no cambia si después la persona cambia de cargo). Quien no tiene el dato cae en «Sin …».
 */
export function ClassificationSection({ year }: { year: number }) {
  const [view, setView] = useState<View>('centro');
  const { data, isLoading, isError } = useProfitabilityByClassification(year);

  const rows: ClassificationRow[] = (view === 'centro' ? data?.byCostCenter : data?.byJobPosition) ?? [];
  const t = data?.totals;
  const missing = view === 'centro' ? t?.peopleWithoutCostCenter ?? 0 : t?.peopleWithoutJobPosition ?? 0;

  return (
    <section className="space-y-3" aria-labelledby="clasificacion-titulo">
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <h2 id="clasificacion-titulo" className="text-base font-semibold text-gray-900">Horas y costos por clasificación</h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Todas las horas de {year} (de clientes y de la firma), según el centro de costo o el cargo del perfil de costeo de cada persona.
          </p>
        </div>
        <div className="flex gap-1 p-1 bg-gray-100 rounded-xl" role="tablist" aria-label="Agrupar por">
          {([['centro', 'Por centro de costo', Landmark], ['cargo', 'Por cargo', Briefcase]] as const).map(([v, label, Icon]) => (
            <button
              key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)}
              className={cn('flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all', view === v ? 'bg-white shadow text-blue-700' : 'text-gray-600 hover:text-gray-900')}
            ><Icon className="w-3.5 h-3.5" />{label}</button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-gray-400"><Loader2 className="w-5 h-5 animate-spin" /> Cargando…</div>
      ) : isError || !data ? (
        <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">No se pudo cargar el reporte por clasificación.</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-gray-400 text-center py-8 bg-white rounded-xl border border-gray-200">Sin horas registradas en {year}.</p>
      ) : (
        <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50 text-[11px] uppercase tracking-wide text-gray-500">
                <th className="px-4 py-2.5 text-left font-medium">{view === 'centro' ? 'Centro de costo' : 'Cargo'}</th>
                <th className="px-4 py-2.5 text-right font-medium">Personas</th>
                <th className="px-4 py-2.5 text-right font-medium">Horas</th>
                <th className="px-4 py-2.5 text-right font-medium">Facturables</th>
                <th className="px-4 py-2.5 text-right font-medium">Costo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 tabular-nums">
              {rows.map(r => (
                <tr key={r.id ?? 'sin-asignar'} className={cn(r.id === null && 'bg-amber-50/50')}>
                  <td className="px-4 py-2.5 text-gray-800">
                    {r.code && <span className="mr-2 font-mono text-xs font-bold text-gray-500">{r.code}</span>}
                    <span className={cn(r.id === null && 'italic text-amber-800')}>{r.label}</span>
                    {r.uncostedHours > 0 && (
                      <span className="ml-2 rounded-[3px] bg-amber-50 text-amber-700 px-1.5 py-0.5 text-[10px] font-medium" title="Horas de personas sin costo/hora: no suman al costo.">
                        {fmtHours(r.uncostedHours)} h sin costear
                      </span>
                    )}
                    {r.zeroCostHours > 0 && (
                      <span className="ml-2 rounded-[3px] bg-gray-100 text-gray-600 px-1.5 py-0.5 text-[10px] font-medium" title="Horas con costo/hora de $0: suman $0 a propósito.">
                        {fmtHours(r.zeroCostHours)} h a $0
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right text-gray-600">{r.people}</td>
                  <td className="px-4 py-2.5 text-right text-gray-800">{fmtHours(r.hours)}</td>
                  <td className="px-4 py-2.5 text-right text-gray-600">{fmtHours(r.billableHours)}</td>
                  <td className="px-4 py-2.5 text-right font-medium text-gray-800">{formatMoney(r.cost)}</td>
                </tr>
              ))}
            </tbody>
            {t && (
              <tfoot>
                <tr className="border-t border-gray-200 bg-gray-50 font-semibold text-gray-800">
                  <td className="px-4 py-2.5">Total</td>
                  <td className="px-4 py-2.5" />
                  <td className="px-4 py-2.5 text-right">{fmtHours(t.hours)}</td>
                  <td className="px-4 py-2.5 text-right">{fmtHours(t.billableHours)}</td>
                  <td className="px-4 py-2.5 text-right">{formatMoney(t.cost)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {missing > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-px" />
          <span>
            {missing} {missing === 1 ? 'persona con horas' : 'personas con horas'} en {year} no tiene{missing === 1 ? '' : 'n'} {view === 'centro' ? 'centro de costo' : 'cargo'}.
            Asígnalo en <Link href="/dashboard/admin/users" className="underline font-medium">Usuarios</Link> o en su{' '}
            <Link href="/dashboard/admin/cost-profiles" className="underline font-medium">perfil de costeo</Link> de {year}.
          </span>
        </p>
      )}
    </section>
  );
}
