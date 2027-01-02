'use client';

import { useState } from 'react';
import { Loader2, ShieldAlert } from 'lucide-react';
import { NormsNote, type Norms } from './NormsNote';

interface ProposedStep {
  description: string; assertions: string[]; testType: string; nature: string; timing: string; extent: string | null; population: string | null;
}
export interface ProposedProcedure {
  description: string; assertions: string[]; significantRisk: boolean; rmmLevel: string | null; steps: ProposedStep[];
}

export interface ProgramProposal {
  procedures: ProposedProcedure[];
  risks: { considered: number; total: number };
  norms?: Norms;
}

function riskNotice({ considered, total }: ProgramProposal['risks']): string {
  if (total === 0) return 'El encargo todavía no tiene riesgos registrados: la propuesta se basa solo en el contenido de este papel.';
  if (considered < total) return `Se consideraron ${considered} de ${total} riesgos registrados, los de mayor nivel primero. Revise que los demás queden cubiertos.`;
  return total === 1 ? 'Se consideró el riesgo registrado en el encargo.' : `Se consideraron los ${total} riesgos registrados en el encargo.`;
}

/** Lo que propuso la IA, con casillas: no se crea nada hasta que el auditor acepte. */
export function ProgramProposalReview({ proposal, onAccept, onDiscard }: {
  proposal: ProgramProposal;
  onAccept: (accepted: ProposedProcedure[]) => Promise<void>;
  onDiscard: () => void;
}) {
  const [chosen, setChosen] = useState<Set<number>>(() => new Set(proposal.procedures.map((_, i) => i)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (i: number) => setChosen(prev => {
    const next = new Set(prev);
    if (!next.delete(i)) next.add(i);
    return next;
  });

  async function accept() {
    setSaving(true);
    setError(null);
    try {
      await onAccept(proposal.procedures.filter((_, i) => chosen.has(i)));
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }

  return (
    <section className="rounded-xl border border-gray-300 bg-white p-4" aria-label="Programa propuesto por la IA">
      <h4 className="text-sm font-semibold text-gray-800">Programa propuesto por la IA</h4>
      <p className="mt-0.5 text-xs text-gray-600">Todavía no se ha creado nada. Elija los procedimientos que correspondan; después podrá editarlos.</p>
      <p className={`mt-2 rounded-lg border px-3 py-2 text-xs ${proposal.risks.considered < proposal.risks.total || proposal.risks.total === 0 ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-gray-200 bg-gray-50 text-gray-700'}`}>
        {riskNotice(proposal.risks)}
      </p>
      <NormsNote norms={proposal.norms} />

      <ul className="mt-3 space-y-2">
        {proposal.procedures.map((p, i) => (
          <li key={i} className="rounded-lg border border-gray-200 p-3">
            <label className="flex cursor-pointer items-start gap-2 text-sm text-gray-800">
              <input type="checkbox" checked={chosen.has(i)} onChange={() => toggle(i)} disabled={saving} className="mt-1" />
              <span>
                {p.description}
                {p.significantRisk && <span className="ml-2 inline-flex items-center gap-1 text-xs text-red-600"><ShieldAlert className="h-3 w-3" /> Riesgo significativo</span>}
              </span>
            </label>
            {p.steps.length > 0 && (
              <ol className="ml-7 mt-2 list-decimal space-y-1 pl-3 text-xs text-gray-600">
                {p.steps.map((s, n) => (
                  <li key={n}>{s.description}{s.extent && <span className="text-gray-500"> · Alcance: {s.extent}</span>}</li>
                ))}
              </ol>
            )}
          </li>
        ))}
      </ul>

      {error && <p role="alert" className="mt-3 text-xs text-red-600">No se agregó ningún procedimiento: {error}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void accept()} disabled={saving || chosen.size === 0}
          className="inline-flex items-center gap-2 rounded-lg bg-nc-accent px-4 py-2 text-sm font-medium text-white hover:bg-nc-accent-hover disabled:opacity-50">
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          Agregar {chosen.size} {chosen.size === 1 ? 'procedimiento' : 'procedimientos'}
        </button>
        <button type="button" onClick={onDiscard} disabled={saving} className="rounded-lg border border-gray-200 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">
          Descartar
        </button>
      </div>
    </section>
  );
}
