'use client';

import { useState } from 'react';
import { ShieldCheck, Sparkles } from 'lucide-react';

interface Props {
  current: string;
  proposal: string;
  busy: boolean;
  onKeep: () => void;
  onUse: () => void;
  /** Lleva la propuesta al editor para combinarla a mano. */
  onEdit: () => void;
}

/** Lo que escribió el auditor junto a lo que redactó la consolidación: nada cambia hasta que elija. */
export function ConsolidationProposal({ current, proposal, busy, onKeep, onUse, onEdit }: Props) {
  const [asking, setAsking] = useState(false);
  const button = 'flex items-center gap-1 rounded-[3px] border px-2 py-1 text-[11px] disabled:opacity-50';
  return (
    <div className="mt-2 space-y-2">
      <div className="grid gap-2 md:grid-cols-2">
        {[['Su texto (es el que está en el papel)', current], ['Propuesta de la IA', proposal]].map(([title, text]) => (
          <div key={title} className="rounded-lg border border-gray-200 bg-white p-2">
            <p className="mb-1 text-[11px] font-semibold text-gray-600">{title}</p>
            <div className="max-h-64 overflow-y-auto whitespace-pre-wrap text-xs text-gray-700">{text}</div>
          </div>
        ))}
      </div>
      {asking ? (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-orange-800">
          <span>Su texto se reemplazará por la propuesta. ¿Continuar?</span>
          <button type="button" onClick={onUse} disabled={busy} className={`${button} border-orange-300 bg-orange-100`}>Sí, reemplazar</button>
          <button type="button" onClick={() => setAsking(false)} disabled={busy} className={`${button} border-gray-200 bg-white text-gray-700`}>Cancelar</button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onKeep} disabled={busy} className={`${button} border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100`}>
            <ShieldCheck className="h-3 w-3" /> Conservar mi texto
          </button>
          <button type="button" onClick={() => setAsking(true)} disabled={busy} className={`${button} border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100`}>
            <Sparkles className="h-3 w-3" /> Usar la propuesta
          </button>
          <button type="button" onClick={onEdit} disabled={busy} className={`${button} border-gray-200 bg-white text-gray-700 hover:bg-gray-50`}>
            Combinar a mano
          </button>
        </div>
      )}
    </div>
  );
}
