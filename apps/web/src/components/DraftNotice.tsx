'use client';

import { History } from 'lucide-react';

/** Aviso de que en pantalla hay texto recuperado que todavía no se ha guardado. */
export function DraftNotice({ text, onDiscard }: { text: string; onDiscard: () => void }) {
  return (
    <div role="status" className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 text-xs text-amber-800">
      <History className="w-4 h-4 shrink-0" />
      <span className="flex-1">{text}</span>
      <button type="button" onClick={onDiscard} className="font-semibold underline shrink-0">Descartar</button>
    </div>
  );
}
