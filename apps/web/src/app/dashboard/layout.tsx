import { TopNav } from '@/components/layout/TopNav';
import { OrganizationProvider } from '@/contexts/OrganizationContext';
import { BillingProvider } from '@/contexts/BillingContext';
import { ContextualHelpProvider } from '@/contexts/ContextualHelpContext';
import { ContextualHelpWidget } from '@/components/layout/ContextualHelpWidget';
import { PlanBanner } from '@/components/billing/PlanBanner';
import { PlanGate } from '@/components/billing/PlanGate';
import { BillingNoticeHost } from '@/components/billing/BillingNoticeHost';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <OrganizationProvider>
      <BillingProvider>
        <ContextualHelpProvider>
          {/* Navegación: barra superior (rediseño Nova Criterio). La barra lateral anterior (Sidebar.tsx) sigue en el repositorio sin usarse:
              volver atrás es cambiar TopNav por Sidebar y la dirección de este contenedor a `flex-row`. */}
          <div className="nc-shell flex h-screen flex-col overflow-hidden bg-gray-50">
            <TopNav />
            <main className="flex-1 overflow-y-auto">
              <PlanBanner />
              <PlanGate>{children}</PlanGate>
            </main>
          </div>
          <ContextualHelpWidget />
          <BillingNoticeHost />
        </ContextualHelpProvider>
      </BillingProvider>
    </OrganizationProvider>
  );
}
