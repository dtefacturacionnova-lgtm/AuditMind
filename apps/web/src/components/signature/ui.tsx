'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';

/** Piezas visuales compartidas por /firmar y /verificar. Solo presentación: ninguna lógica de negocio. */

export type Tone = 'blue' | 'green' | 'amber' | 'red' | 'gray';

const TONE: Record<Tone, { box: string; icon: string }> = {
  blue:  { box: 'bg-nc-hover border-nc-line-strong text-nc-text',      icon: 'text-nc-accent' },
  green: { box: 'bg-nc-panel border-nc-success text-nc-text', icon: 'text-nc-success' },
  amber: { box: 'bg-nc-panel border-nc-warning text-nc-text',   icon: 'text-nc-warning' },
  red:   { box: 'bg-nc-panel border-nc-danger text-nc-text',         icon: 'text-nc-danger' },
  gray:  { box: 'bg-nc-bg border-nc-line text-nc-text',      icon: 'text-nc-muted' },
};

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`bg-nc-panel rounded-nc border border-nc-line p-5 sm:p-7 ${className}`}>{children}</section>;
}

/** Mensaje en pantalla. Los errores se anuncian a lector de pantalla (role="alert"); los avisos, de forma educada. */
export function Alert({ tone = 'blue', children, id, live = true }: { tone?: Tone; children: ReactNode; id?: string; live?: boolean }) {
  const Icon = tone === 'red' ? XCircle : tone === 'green' ? CheckCircle2 : tone === 'amber' ? AlertTriangle : Info;
  return (
    <div id={id} role={live ? (tone === 'red' ? 'alert' : 'status') : undefined} className={`flex gap-3 rounded-nc border px-4 py-3 text-sm ${TONE[tone].box}`}>
      <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${TONE[tone].icon}`} aria-hidden="true" />
      <div className="min-w-0 leading-relaxed">{children}</div>
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-16 gap-4" role="status" aria-live="polite">
      <div className="w-10 h-10 border-2 border-nc-accent border-t-transparent rounded-full animate-spin" aria-hidden="true" />
      <p className="text-nc-muted text-sm">{label}</p>
    </div>
  );
}

/** Pone el foco en el título al cambiar de pantalla (lectores de pantalla y teclado). */
export function useFocusOnMount<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return ref;
}

export function Heading({ children, subtitle }: { children: ReactNode; subtitle?: ReactNode }) {
  const ref = useFocusOnMount<HTMLHeadingElement>();
  return (
    <div className="mb-5">
      <h1 ref={ref} tabIndex={-1} className="font-nc-display text-xl sm:text-2xl font-semibold text-nc-text leading-tight outline-none">{children}</h1>
      {subtitle && <p className="mt-1.5 text-sm text-nc-muted leading-relaxed">{subtitle}</p>}
    </div>
  );
}

/** Pantalla de estado final (enlace inválido, vencido, rechazado…). */
export function StatusScreen({ tone, icon, title, children, action }: {
  tone: Tone; icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode;
}) {
  const ref = useFocusOnMount<HTMLHeadingElement>();
  return (
    <Card className="text-center">
      <div className={`mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full border ${TONE[tone].box}`} aria-hidden="true">
        <span className={TONE[tone].icon}>{icon}</span>
      </div>
      <h1 ref={ref} tabIndex={-1} className="font-nc-display text-xl font-semibold text-nc-text outline-none">{title}</h1>
      {children && <div className="mt-2 text-sm text-nc-muted leading-relaxed max-w-md mx-auto">{children}</div>}
      {action && <div className="mt-6 flex justify-center">{action}</div>}
    </Card>
  );
}

export const primaryButton =
  'inline-flex items-center justify-center gap-2 rounded-nc bg-nc-accent px-5 py-2.5 text-sm font-semibold text-nc-on-accent ' +
  'hover:bg-nc-accent-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-nc-text ' +
  'disabled:cursor-not-allowed disabled:bg-nc-line disabled:text-nc-muted transition-colors';

export const secondaryButton =
  'inline-flex items-center justify-center gap-2 rounded-nc border border-nc-line-strong bg-nc-panel px-5 py-2.5 text-sm font-semibold text-nc-text ' +
  'hover:bg-nc-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-nc-text ' +
  'disabled:cursor-not-allowed disabled:opacity-50 transition-colors';

export const inputClass =
  'block w-full rounded-nc border border-nc-line-strong bg-nc-panel px-3.5 py-2.5 text-sm text-nc-text placeholder:text-nc-muted ' +
  'focus:border-nc-text focus:outline-none focus:ring-2 focus:ring-nc-line-strong disabled:bg-nc-hover aria-[invalid=true]:border-nc-danger';

/** Etiqueta + control + ayuda + error, enlazados con aria-describedby. */
export function Field({ id, label, required, help, error, children }: {
  id: string; label: string; required?: boolean; help?: string; error?: string; children: (a11y: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode;
}) {
  const describedBy = [help ? `${id}-help` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-nc-text">
        {label}{required && <span className="text-nc-danger" aria-hidden="true"> *</span>}
        {required && <span className="sr-only"> (obligatorio)</span>}
      </label>
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {help && <p id={`${id}-help`} className="mt-1 text-xs text-nc-muted">{help}</p>}
      {error && <p id={`${id}-error`} className="mt-1 text-xs font-medium text-nc-danger">{error}</p>}
    </div>
  );
}

/** Los 3 pasos del flujo. Es una secuencia real (verificar → revisar y firmar → listo), por eso va numerada. */
export function Stepper({ current }: { current: 1 | 2 | 3 }) {
  const steps = ['Verificar correo', 'Revisar y firmar', 'Listo'];
  return (
    <ol className="mb-6 flex items-center gap-2 text-xs sm:text-sm" aria-label="Progreso">
      {steps.map((label, i) => {
        const n = (i + 1) as 1 | 2 | 3;
        const state = n < current ? 'done' : n === current ? 'current' : 'todo';
        return (
          <li key={label} className="flex items-center gap-2 min-w-0" aria-current={state === 'current' ? 'step' : undefined}>
            <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
              state === 'done' ? 'bg-nc-success text-nc-on-accent' : state === 'current' ? 'bg-nc-accent text-nc-on-accent' : 'border border-nc-line-strong bg-nc-panel text-nc-muted'}`}>
              {state === 'done' ? '✓' : n}
            </span>
            {/* En pantallas angostas solo se escribe el nombre del paso actual; los demás quedan como número (sr-only para lectores). */}
            <span className={`${state === 'current' ? 'font-semibold text-nc-text' : 'sr-only text-nc-muted sm:not-sr-only'} truncate`}>{label}</span>
            {i < steps.length - 1 && <span className="h-px w-4 sm:w-8 bg-nc-line-strong" aria-hidden="true" />}
          </li>
        );
      })}
    </ol>
  );
}
