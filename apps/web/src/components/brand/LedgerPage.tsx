import type { ReactNode } from 'react';

/**
 * Aspecto de las pantallas de acceso de Nova-AudiTech (lámina P1 «Acceso» del diseño): papel de cuaderno contable con reglas de 1 px cada
 * 40 px y, desde pantallas anchas, la doble raya vertical. Lo usan el acceso, la creación de contraseña y la verificación de acceso.
 * Solo presentación: ninguna lógica.
 */

export const ncFocus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-nc-text';
export const ncLabel = 'mb-1 block text-[11px] font-medium text-nc-muted';
export const ncInput = 'h-10 w-full rounded-nc border border-nc-muted bg-nc-panel px-3 text-sm text-nc-text placeholder:text-nc-muted focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-nc-text';
export const ncPrimary = `flex h-10 items-center justify-center gap-2 rounded-nc border border-nc-accent bg-nc-accent px-5 text-sm font-semibold text-nc-on-accent hover:border-nc-accent-hover hover:bg-nc-accent-hover disabled:cursor-not-allowed disabled:opacity-60 ${ncFocus}`;
export const ncTextButton = `h-8 border-b border-nc-muted text-sm font-medium text-nc-text hover:border-nc-text ${ncFocus}`;

export function LedgerPage({ children, centered = false }: { children: ReactNode; centered?: boolean }) {
  return (
    <div
      className="relative min-h-screen bg-nc-bg text-nc-text"
      style={{ backgroundImage: 'repeating-linear-gradient(to bottom, transparent 0, transparent 39px, var(--nc-line) 39px, var(--nc-line) 40px)' }}
    >
      <div aria-hidden="true" className="absolute inset-y-0 left-[640px] hidden border-l border-nc-line-strong lg:block" />
      <div aria-hidden="true" className="absolute inset-y-0 left-[644px] hidden border-l border-nc-line-strong lg:block" />
      <div
        className={centered
          ? 'relative flex min-h-screen items-center justify-center px-4'
          : 'relative mx-auto w-full max-w-[440px] px-4 pb-12 pt-10 lg:mx-0 lg:ml-24 lg:px-0'}
      >
        {children}
      </div>
    </div>
  );
}
