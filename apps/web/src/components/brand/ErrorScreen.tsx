import type { ReactNode } from 'react';
import { NovaCriterioLogo } from '@/components/brand/NovaCriterioLogo';

/** Pantalla completa de error o de página inexistente, con el logo oficial (lockup). Solo presentación. */
export function ErrorScreen({ title, children, action }: { title: string; children: ReactNode; action: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-nc-bg px-4 text-center">
      <NovaCriterioLogo shape="lockup" width={320} />
      <div role="alert" className="flex flex-col items-center gap-3">
        <h1 className="font-nc-display text-2xl font-semibold leading-tight text-nc-text">{title}</h1>
        <p className="max-w-sm text-sm text-nc-muted">{children}</p>
        {action}
      </div>
    </div>
  );
}

export const ERROR_ACTION_CLASS =
  'rounded-nc border border-nc-accent bg-nc-accent px-4 py-2 text-sm font-semibold text-nc-on-accent hover:border-nc-accent-hover hover:bg-nc-accent-hover focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-nc-text';
