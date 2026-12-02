'use client';

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { primaryButton, secondaryButton } from '@/components/signature/ui';

/**
 * Confirmación DENTRO de la página (no `window.confirm`) para lo que no se deshace: entregar un requerimiento y terminar el paquete.
 * Esc cancela (salvo mientras se envía); el foco queda dentro del diálogo y vuelve a donde estaba al cerrarlo.
 */
export function PortalDialog({ title, children, confirmLabel, busyLabel, cancelLabel = 'Cancelar', busy, confirmDisabled, error, onConfirm, onCancel }: {
  title: string; children: ReactNode; confirmLabel: string; busyLabel: string; cancelLabel?: string;
  busy: boolean; confirmDisabled?: boolean; error?: string | null; onConfirm: () => void; onCancel: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => before?.focus?.();
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && !busy) { e.stopPropagation(); onCancel(); return; }
    if (e.key !== 'Tab' || !ref.current) return;
    // El foco no sale del diálogo con el teclado.
    const nodes = Array.from(ref.current.querySelectorAll<HTMLElement>('button:not([disabled]), textarea, input, [href], [tabindex]:not([tabindex="-1"])'));
    if (nodes.length === 0) return;
    const first = nodes[0], last = nodes[nodes.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-nc-bg/80 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onCancel(); }}>
      <div
        ref={ref} role="dialog" aria-modal="true" aria-labelledby="portal-dialog-title" tabIndex={-1} onKeyDown={onKeyDown}
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-nc border border-nc-line-strong bg-nc-panel p-5 sm:p-6 outline-none"
      >
        <h2 id="portal-dialog-title" className="font-nc-display text-lg font-semibold text-nc-text">{title}</h2>
        <div className="mt-3 space-y-3 text-sm text-nc-text">{children}</div>
        {error && <p role="alert" className="mt-3 rounded-nc border border-nc-danger bg-nc-panel px-3 py-2 text-xs text-nc-danger">{error}</p>}
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onCancel} disabled={busy} className={secondaryButton}>{cancelLabel}</button>
          <button type="button" onClick={onConfirm} disabled={busy || confirmDisabled} className={primaryButton}>{busy ? busyLabel : confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}
