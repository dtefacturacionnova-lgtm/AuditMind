'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown, Lock, LogOut, Menu, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useUser } from '@/hooks/useUser';
import { useOrganization } from '@/contexts/OrganizationContext';
import { useBilling } from '@/contexts/BillingContext';
import { lockedHref } from '@/lib/billing/menu';
import { missingRoleForPath, whoCan } from '@/lib/permissions';
import { roleLabel } from '@/lib/roles';
import { cn } from '@/lib/utils';
import { NovaAudiTechLogo } from '@/components/brand/NovaAudiTechLogo';
import { ThemeSelector } from '@/components/theme/ThemeSelector';
import { PaperSelector } from '@/components/layout/PaperSelector';
import { NAV_ITEMS, getVisibleNavItems, type NavItem } from './nav-config';
import { TopNavEntry, buildTopNav, isActiveEntry, isActiveHref, navState, tabLinkState } from './top-nav-model';

/**
 * Barra superior de la aplicación (rediseño Nova-AudiTech, fase 1; docs/rediseno-identidad-nova-auditech-plan.md).
 *
 * SOLO CAMBIA DÓNDE Y CÓMO SE MUESTRAN LAS OPCIONES. Qué opciones hay y quién las ve lo decide el mismo menú (`nav-config.ts`) y el mismo filtro
 * (`getVisibleNavItems`: modalidad, rol, SUPER_ADMIN, plan) que usaba la barra lateral; los candados del plan, las insignias de fase y los textos de
 * ayuda son los mismos. `nav-config.spec.ts` lo demuestra contra el registro congelado del menú anterior.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-nc-text';

/** Una opción dentro de un menú: mismas reglas que la barra lateral para el plan (oculta o con candado), deshabilitada, fase e insignia. */
function MenuLink({ item, pathname, role, depth = 1 }: { item: NavItem; pathname: string; role?: string; depth?: 0 | 1 }) {
  const billing = useBilling();
  const state = navState(item, depth, billing);
  if (state.kind === 'hidden') return null;

  if (state.kind === 'locked') {
    return (
      <Link
        href={lockedHref(state.module)}
        title="No está incluido en tu plan: toca para ver qué incluye"
        className={cn('flex h-9 items-center gap-2.5 px-4 text-[13px] text-nc-muted hover:bg-nc-hover hover:text-nc-text', FOCUS)}
      >
        <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="flex-1 truncate">{item.label}</span>
        <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="sr-only">No incluido en tu plan</span>
      </Link>
    );
  }

  const active = isActiveHref(pathname, item.href);
  const needed = missingRoleForPath(role, item.href); // con candado y quién puede; la opción no desaparece
  return (
    <Link
      href={item.disabled ? '#' : (item.href as string)}
      title={needed ? `La usa: ${whoCan(needed)}` : item.hint}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex h-9 items-center gap-2.5 px-4 text-[13px] hover:bg-nc-hover',
        needed ? 'text-nc-muted' : 'text-nc-text',
        active && 'font-semibold shadow-[inset_2px_0_0_var(--nc-text)]',
        item.disabled && 'cursor-not-allowed opacity-40',
        FOCUS,
      )}
    >
      <item.icon className="h-4 w-4 shrink-0 text-nc-muted" aria-hidden="true" />
      <span className="flex-1 whitespace-nowrap">{item.label}</span>
      {item.phase && <span className="ml-3 rounded-nc border border-nc-line px-1.5 py-0.5 text-[10px] text-nc-muted">{item.phase}</span>}
      {item.badge && <span className="ml-3 rounded-nc bg-nc-danger px-1.5 py-0.5 text-[10px] font-bold text-white">{item.badge}</span>}
      {needed && <><Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span className="sr-only">La usa: {whoCan(needed)}</span></>}
    </Link>
  );
}

/** Columnas de un menú (1 o 2, en el orden de siempre). */
function MenuColumns({ entry, pathname, role }: { entry: TopNavEntry; pathname: string; role?: string }) {
  return (
    <div className="flex">
      {entry.columns.map((col, i) => (
        <div key={i} className="min-w-[230px]">
          {col.map((child) => <MenuLink key={child.label} item={child} pathname={pathname} role={role} />)}
        </div>
      ))}
    </div>
  );
}

const TAB_BASE = 'flex items-center gap-1 px-3 text-[13px] whitespace-nowrap border-b-2 -mb-px transition-colors';

/** Pestaña que va directo a una pantalla (el Dashboard, o un grupo con una sola opción visible). */
function TabLink({ entry, pathname }: { entry: TopNavEntry; pathname: string }) {
  const billing = useBilling();
  const { item } = entry;
  // Mismas reglas que la barra lateral: el grupo puede estar fuera del plan, y la opción suelta también.
  const state = tabLinkState(entry, billing);
  if (state.kind === 'hidden') return null;
  const target = state.target;

  if (state.kind === 'locked') {
    return (
      <Link
        href={lockedHref(state.module)}
        title="No está incluido en tu plan: toca para ver qué incluye"
        className={cn(TAB_BASE, 'border-transparent text-nc-muted hover:text-nc-text', FOCUS)}
      >
        {entry.shortLabel}
        <Lock className="h-3 w-3" aria-hidden="true" />
        <span className="sr-only">No incluido en tu plan</span>
      </Link>
    );
  }

  const active = isActiveEntry(entry, pathname);
  return (
    <Link
      href={target.disabled ? '#' : (target.href as string)}
      title={item.href ? item.hint : (target.hint ?? item.label)}
      aria-current={active ? 'page' : undefined}
      className={cn(TAB_BASE, active ? 'border-nc-text font-semibold text-nc-text' : 'border-transparent text-nc-muted hover:text-nc-text', FOCUS)}
    >
      {entry.shortLabel}
    </Link>
  );
}

/** Pestaña que abre un menú con las opciones del grupo. */
function TabMenu({ entry, pathname, role, open, onToggle }: { entry: TopNavEntry; pathname: string; role?: string; open: boolean; onToggle: () => void }) {
  const billing = useBilling();
  const state = navState(entry.item, 0, billing);
  if (state.kind === 'hidden') return null;

  // Un grupo fuera del plan se ve con candado y lleva a «no está en tu plan», como en la barra lateral.
  if (state.kind === 'locked') {
    return (
      <Link
        href={lockedHref(state.module)}
        title="No está incluido en tu plan: toca para ver qué incluye"
        className={cn(TAB_BASE, 'border-transparent text-nc-muted hover:text-nc-text', FOCUS)}
      >
        {entry.shortLabel}
        <Lock className="h-3 w-3" aria-hidden="true" />
        <span className="sr-only">No incluido en tu plan</span>
      </Link>
    );
  }

  const active = isActiveEntry(entry, pathname);
  return (
    <div className="relative flex">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        title={entry.shortLabel === entry.label ? undefined : entry.label}
        className={cn(TAB_BASE, active ? 'border-nc-text font-semibold text-nc-text' : 'border-transparent text-nc-muted hover:text-nc-text', open && 'bg-nc-hover text-nc-text', FOCUS)}
      >
        {entry.shortLabel}
        <ChevronDown className={cn('h-3 w-3 transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-50 border border-t-0 border-nc-line bg-nc-panel py-1.5 shadow-lg">
          <MenuColumns entry={entry} pathname={pathname} role={role} />
        </div>
      )}
    </div>
  );
}

export function TopNav() {
  const { user, signOut } = useUser();
  const { organization } = useOrganization();
  const pathname = usePathname();
  const [openId, setOpenId] = useState<string | null>(null);
  const rootRef = useRef<HTMLElement>(null);

  const visible = getVisibleNavItems(NAV_ITEMS, organization?.auditModality, user?.role);
  const { tabs, admin } = buildTopNav(visible);

  // Se cierra al cambiar de pantalla, con Escape y al tocar fuera.
  useEffect(() => { setOpenId(null); }, [pathname]);
  useEffect(() => {
    if (!openId) return;
    const onDown = (e: MouseEvent) => { if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpenId(null); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpenId(null);
      rootRef.current?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [openId]);

  const toggle = (id: string) => setOpenId((cur) => (cur === id ? null : id));
  const initial = user?.name?.charAt(0).toUpperCase() ?? '';

  return (
    <header ref={rootRef} className="relative z-40 flex h-12 flex-none items-stretch gap-3 border-b border-nc-line bg-nc-bg px-3 md:px-5 xl:gap-6" style={{ height: 'var(--nc-topbar-h)' }}>
      {/* Menú de todos los grupos en pantallas angostas */}
      <button
        type="button"
        onClick={() => toggle('mobile')}
        aria-expanded={openId === 'mobile'}
        aria-label={openId === 'mobile' ? 'Cerrar el menú' : 'Abrir el menú'}
        className={cn('flex w-9 items-center justify-center text-nc-text xl:hidden', FOCUS)}
      >
        {openId === 'mobile' ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
      </button>

      <Link href="/dashboard" aria-label="Nova-AudiTech, ir al inicio" className={cn('flex items-center gap-2.5 text-nc-text', FOCUS)}>
        <NovaAudiTechLogo shape="horizontal" height={20} />
      </Link>

      {/* Pestañas (desde 1280 px) */}
      <nav aria-label="Principal" className="hidden items-stretch xl:flex">
        {tabs.map((entry) => (
          entry.kind === 'link'
            ? <TabLink key={entry.label} entry={entry} pathname={pathname} />
            : <TabMenu key={entry.label} entry={entry} pathname={pathname} role={user?.role} open={openId === entry.label} onToggle={() => toggle(entry.label)} />
        ))}
      </nav>

      {/* Menú del usuario: sesión y Administración */}
      <div className="relative ml-auto flex items-center">
        {user && (
          <button
            type="button"
            onClick={() => toggle('user')}
            aria-expanded={openId === 'user'}
            aria-label={`Menú de ${user.name}`}
            className={cn('flex h-8 min-w-8 items-center justify-center rounded-nc border border-nc-line px-1.5 font-nc-mono text-[11px] font-medium text-nc-text hover:bg-nc-hover', openId === 'user' && 'bg-nc-hover', FOCUS)}
          >
            {initial}
          </button>
        )}
        {user && openId === 'user' && (
          <div className="absolute right-0 top-full z-50 max-h-[calc(100vh-56px)] w-[calc(100vw-16px)] max-w-[500px] overflow-y-auto border border-t-0 border-nc-line bg-nc-panel shadow-lg">
            <div className="nc-logo-band flex justify-center border-b border-nc-line px-4 py-4">
              <NovaAudiTechLogo shape="lockup" ink="color-auto" width={320} />
            </div>
            <div className="border-b border-nc-line px-4 py-3">
              <p className="truncate text-[11px] font-medium text-nc-muted">{user.organizationName ?? 'Mi Organización'}</p>
              <p className="text-[11px] text-nc-muted">{roleLabel(user.role)}</p>
              <p className="mt-1.5 truncate text-[13px] font-semibold text-nc-text">{user.name}</p>
              <p className="truncate text-[11px] text-nc-muted">{user.email}</p>
            </div>
            {admin && (
              <div className="py-1.5">
                <p className="px-4 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-nc-muted">{admin.label}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2">
                  {admin.children.map((child) => <MenuLink key={child.label} item={child} pathname={pathname} role={user?.role} />)}
                </div>
              </div>
            )}
            <ThemeSelector />
            <PaperSelector />
            <div className="border-t border-nc-line py-1.5">
              <button
                type="button"
                onClick={signOut}
                className={cn('flex h-9 w-full items-center gap-2.5 px-4 text-left text-[13px] text-nc-text hover:bg-nc-hover', FOCUS)}
              >
                <LogOut className="h-4 w-4 text-nc-muted" aria-hidden="true" />
                Cerrar sesión
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Panel con todos los grupos en pantallas angostas */}
      {openId === 'mobile' && (
        <nav aria-label="Menú" className="absolute inset-x-0 top-full z-50 max-h-[calc(100vh-56px)] overflow-y-auto border-b border-nc-line bg-nc-panel shadow-lg xl:hidden">
          {tabs.map((entry) => (
            <MobileGroup key={entry.label} entry={entry} pathname={pathname} role={user?.role} />
          ))}
        </nav>
      )}
    </header>
  );
}

/** Un grupo del panel angosto: título con sus opciones debajo (todo visible, sin menús anidados). */
function MobileGroup({ entry, pathname, role }: { entry: TopNavEntry; pathname: string; role?: string }) {
  const billing = useBilling();
  const { item } = entry;
  const state = navState(item, 0, billing);
  if (state.kind === 'hidden') return null;

  if (state.kind === 'locked') {
    return (
      <Link
        href={lockedHref(state.module)}
        title="No está incluido en tu plan: toca para ver qué incluye"
        className={cn('flex h-10 items-center gap-2 border-b border-nc-line px-4 text-[13px] text-nc-muted', FOCUS)}
      >
        <span className="flex-1">{item.label}</span>
        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="sr-only">No incluido en tu plan</span>
      </Link>
    );
  }

  if (entry.item.href) {
    return <div className="border-b border-nc-line py-1"><MenuLink item={item} pathname={pathname} role={role} depth={0} /></div>;
  }
  return (
    <div className="border-b border-nc-line py-1.5">
      <p className="px-4 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-nc-muted">{item.label}</p>
      {entry.children.map((child) => <MenuLink key={child.label} item={child} pathname={pathname} role={role} />)}
    </div>
  );
}
