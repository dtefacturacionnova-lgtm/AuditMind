'use client';
import { Monitor, Moon, Sun } from 'lucide-react';
import { cn } from '@/lib/utils';
import { THEME_CHOICES, THEME_LABELS, type ThemeChoice } from '@/lib/theme';
import { useTheme } from './ThemeProvider';

const ICONS: Record<ThemeChoice, typeof Sun> = { light: Sun, dark: Moon, system: Monitor };

/** Selector Claro / Oscuro / Según el sistema (menú del usuario). No aparece con el interruptor NEXT_PUBLIC_DARK_MODE apagado. */
export function ThemeSelector() {
  const { enabled, choice, setChoice } = useTheme();
  if (!enabled) return null;
  return (
    <div className="border-t border-nc-line px-4 py-3">
      <p id="nc-theme-label" className="pb-2 text-[11px] font-medium uppercase tracking-wide text-nc-muted">Apariencia</p>
      <div role="radiogroup" aria-labelledby="nc-theme-label" className="grid grid-cols-3 gap-1.5">
        {THEME_CHOICES.map((value) => {
          const Icon = ICONS[value];
          const on = choice === value;
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setChoice(value)}
              className={cn(
                'flex h-9 items-center justify-center gap-1.5 rounded-nc border px-2 text-[12px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-nc-accent',
                on ? 'border-nc-text bg-nc-hover font-medium text-nc-text' : 'border-nc-line text-nc-muted hover:bg-nc-hover hover:text-nc-text',
              )}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{THEME_LABELS[value]}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
