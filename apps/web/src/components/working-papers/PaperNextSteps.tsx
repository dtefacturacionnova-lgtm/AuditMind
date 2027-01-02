'use client';

import Link from 'next/link';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { usePaperGraph } from '@/hooks/useWorkingPaperGraph';

interface Item { sectionKey: string; label: string }
interface Props {
  paperId: string;
  total: number;
  missing: Item[];
  /** Opcionales sin llenar: no impiden nada, solo se informan. */
  optionalEmpty: number;
  onGo: (sectionKey: string) => void;
}

/** Avance del papel: qué falta (con enlace a cada sección) y, al terminar, a qué papel sigue el trabajo. */
export function PaperNextSteps({ paperId, total, missing, optionalEmpty, onGo }: Props) {
  const { data: graph } = usePaperGraph(paperId);
  const done = total - missing.length;
  const pct = total === 0 ? 100 : Math.round((done / total) * 100);
  const next = [...new Map((graph?.targets ?? []).map((t) => [t.id, t])).values()].sort((a, b) => a.code.localeCompare(b.code, 'es', { numeric: true }));

  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 space-y-3">
      <div className="flex items-center gap-3">
        <p className="text-xs font-semibold text-gray-600">Secciones obligatorias</p>
        <div className="flex-1 h-2 bg-gray-100 rounded-full overflow-hidden">
          <div className={`h-full rounded-full ${pct === 100 ? 'bg-emerald-500' : pct >= 60 ? 'bg-blue-500' : 'bg-amber-400'}`} style={{ width: `${pct}%` }} />
        </div>
        <span className="text-xs text-gray-500 shrink-0 font-medium">{done} de {total}</span>
        {missing.length === 0 && <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />}
      </div>

      {missing.length > 0 ? (
        <div className="text-xs text-gray-700">
          <p className="mb-1.5 font-semibold">Falta:</p>
          <ul className="flex flex-wrap gap-1.5">
            {missing.map((s) => (
              <li key={s.sectionKey}>
                <button type="button" onClick={() => onGo(s.sectionKey)} className="rounded-[3px] border border-gray-200 bg-gray-50 px-2 py-1 text-left hover:bg-gray-100">{s.label}</button>
              </li>
            ))}
          </ul>
        </div>
      ) : next.length > 0 && (
        <div className="text-xs text-gray-700">
          <p className="mb-1.5 font-semibold">Lo obligatorio está completo. Este papel alimenta a:</p>
          <ul className="flex flex-wrap gap-1.5">
            {next.map((t) => (
              <li key={t.id}>
                <Link href={`/dashboard/working-papers/${t.id}`} className="inline-flex items-center gap-1 rounded-[3px] border border-gray-200 bg-gray-50 px-2 py-1 hover:bg-gray-100">
                  {t.code} {t.title} <ArrowRight className="h-3 w-3" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      {optionalEmpty > 0 && <p className="text-[11px] text-gray-500">{optionalEmpty === 1 ? 'Queda 1 sección opcional vacía' : `Quedan ${optionalEmpty} secciones opcionales vacías`}; llénelas solo si aplican.</p>}
    </div>
  );
}
