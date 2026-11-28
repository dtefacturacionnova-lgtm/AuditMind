import type { ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { NovaCriterioSymbol } from '@/components/brand/NovaCriterioLogo';

/** Marco común de las páginas públicas de firma y verificación: cabecera de marca, contenido y pie. Sin lógica. */
export function PublicShell({ subtitle, children }: { subtitle: string; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-nc-bg text-nc-text">
      <header className="sticky top-0 z-10 border-b border-nc-line bg-nc-bg">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-3 px-4">
          <NovaCriterioSymbol size={26} decorative />
          <div>
            <p className="font-nc-display text-base font-semibold leading-none tracking-tight text-nc-text">Nova Criterio</p>
            <p className="mt-1 text-[10px] text-nc-muted">{subtitle}</p>
          </div>
          <span className="ml-auto flex items-center gap-1.5 rounded-nc border border-nc-line bg-nc-panel px-2.5 py-1 text-xs font-medium text-nc-text">
            <Lock className="h-3 w-3 text-nc-success" aria-hidden="true" /> Conexión segura
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-6 sm:py-8">{children}</main>

      <footer className="px-4 py-6 text-center text-xs text-nc-muted">
        <p>Firma electrónica simple · Cada firma queda registrada con fecha, hora y huella del documento.</p>
        <p className="mt-1">© {new Date().getFullYear()} Nova Criterio</p>
      </footer>
    </div>
  );
}
