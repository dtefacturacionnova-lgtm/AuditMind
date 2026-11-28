import { NovaCriterioSymbol } from '@/components/brand/NovaCriterioLogo';

// Página PÚBLICA para el auditado externo: nunca debe indexarse ni enviar Referer
// (los encabezados HTTP equivalentes se fijan en next.config.js).
export const metadata = {
  title: 'Portal del Auditado — Nova Criterio',
  description: 'Portal seguro para respuesta de solicitudes de auditoría',
  robots: { index: false, follow: false, nocache: true },
  referrer: 'no-referrer' as const,
};

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <div className="min-h-screen bg-nc-bg text-nc-text">
        {/* Branded header */}
        <header className="bg-nc-bg border-b border-nc-line sticky top-0 z-10">
          <div className="max-w-4xl mx-auto px-4 h-14 flex items-center gap-3">
            <NovaCriterioSymbol size={26} decorative />
            <div>
              <p className="font-nc-display text-base font-semibold text-nc-text leading-none tracking-tight">Nova Criterio</p>
              <p className="mt-1 text-[10px] text-nc-muted">Portal del Auditado</p>
            </div>
            <div className="ml-auto">
              <span className="flex items-center gap-1.5 text-xs text-nc-text bg-nc-panel border border-nc-line px-2.5 py-1 rounded-nc font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-nc-success animate-pulse" />
                Conexión segura
              </span>
            </div>
          </div>
        </header>

        {/* Content */}
        <main className="max-w-4xl mx-auto px-4 py-8">
          {children}
        </main>

        {/* Footer */}
        <footer className="text-center py-6 text-xs text-nc-muted">
          © {new Date().getFullYear()} Nova Criterio — Plataforma de auditoría inteligente
        </footer>
      </div>
    </>
  );
}
