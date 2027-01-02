import { TopNav } from '@/components/layout/TopNav';
import { ErrorNoticeHost } from '@/components/layout/ErrorNoticeHost';
import { DraftGuard } from '@/components/layout/DraftGuard';
import { CopyrightNotice } from '@/components/brand/CopyrightNotice';
import { OrganizationProvider } from '@/contexts/OrganizationContext';
import { BillingProvider } from '@/contexts/BillingContext';
import { ContextualHelpProvider } from '@/contexts/ContextualHelpContext';
import { ContextualHelpWidget } from '@/components/layout/ContextualHelpWidget';
import { PlanBanner } from '@/components/billing/PlanBanner';
import { PlanGate } from '@/components/billing/PlanGate';
import { RoleGate } from '@/components/RoleGate';
import { BillingNoticeHost } from '@/components/billing/BillingNoticeHost';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <OrganizationProvider>
      <BillingProvider>
        <ContextualHelpProvider>
          {/* nc-bridge: dentro de este contenedor los colores de Tailwind (gray, blue, red…) resuelven a los de la marca (puente de paleta, lib/brand/palette-bridge.ts).
              Es `contents` para no afectar al diseño y envuelve también la ayuda contextual y los avisos del plan, que están fuera del marco. Quitarle la clase
              devuelve todas las pantallas a su aspecto anterior. */}
          <div className="nc-bridge contents">
          {/* Navegación: barra superior (rediseño Nova-AudiTech). La barra lateral anterior (Sidebar.tsx) sigue en el repositorio sin usarse:
              volver atrás es cambiar TopNav por Sidebar y la dirección de este contenedor a `flex-row`. */}
          <div className="nc-shell flex h-screen flex-col overflow-hidden bg-gray-50">
            <TopNav />
            <main className="flex-1 overflow-y-auto">
              <PlanBanner />
              <PlanGate><RoleGate>{children}</RoleGate></PlanGate>
            </main>
            <footer className="flex-none border-t border-nc-line bg-nc-bg px-4 py-1.5">
              <CopyrightNotice />
            </footer>
          </div>
          <ContextualHelpWidget />
          <BillingNoticeHost />
          <ErrorNoticeHost />
          <DraftGuard />
          </div>
        </ContextualHelpProvider>
      </BillingProvider>
    </OrganizationProvider>
  );
}
