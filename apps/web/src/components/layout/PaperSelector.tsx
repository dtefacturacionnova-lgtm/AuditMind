'use client';
import { FileText } from 'lucide-react';
import { cn } from '@/lib/utils';
import { PAPER_CHOICES, PAPER_LABELS, PAPER_SIZES } from '@/lib/paper';
import { usePaper } from '@/hooks/usePaper';

/**
 * Selector Carta / Oficio (menú del usuario): el tamaño de papel de los PDF que se descargan y de las hojas que se imprimen. En Latinoamérica se usa
 * carta (8.5 × 11 in) u oficio (8.5 × 13 in), no A4. La elección se guarda en este navegador.
 */
export function PaperSelector() {
  const { paper, setPaper } = usePaper();
  return (
    <div className="border-t border-nc-line px-4 py-3">
      <p id="nc-paper-label" className="pb-2 text-[11px] font-medium uppercase tracking-wide text-nc-muted">Papel de los informes</p>
      <div role="radiogroup" aria-labelledby="nc-paper-label" className="grid grid-cols-2 gap-1.5">
        {PAPER_CHOICES.map((value) => {
          const on = paper === value;
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setPaper(value)}
              className={cn(
                'flex h-9 items-center justify-center gap-1.5 rounded-nc border px-2 text-[12px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-nc-accent',
                on ? 'border-nc-text bg-nc-hover font-medium text-nc-text' : 'border-nc-line text-nc-muted hover:bg-nc-hover hover:text-nc-text',
              )}
            >
              <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{PAPER_LABELS[value]}</span>
              <span className="truncate font-nc-mono text-[10.5px] text-nc-muted">{PAPER_SIZES[value]}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
