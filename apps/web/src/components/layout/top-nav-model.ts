import type { NavItem } from './nav-config';
import type { ModuleKey } from '@/lib/billing/catalog';
import { moduleOfGroup, moduleOfItem } from '@/lib/billing/menu';

/**
 * Modelo de la barra superior: cómo se reparten en pestañas, menús y menú de usuario las MISMAS opciones que ya tiene la barra lateral.
 * Es lógica pura (sin React): `top-nav-model.spec.ts` demuestra que, para cada rol y modalidad, la barra superior alcanza exactamente el mismo
 * conjunto de opciones, en el mismo orden, que la lateral. Los permisos, el plan y los candados los sigue decidiendo `getVisibleNavItems`
 * y los componentes; aquí solo se reparte lo que ya pasó ese filtro.
 */

/** Nombre corto de la pestaña (la barra tiene menos ancho). El nombre completo sigue siendo el de la opción, el del plan y el de la ayuda. */
export const TAB_SHORT_LABEL: Readonly<Record<string, string>> = {
  'Planificación Anual': 'Planificación',
  'Ejecución del Plan Anual': 'Ejecución',
  'Horas y Rentabilidad': 'Horas',
  'Riesgos y Controles': 'Riesgos',
};

/** El grupo que pasa al menú del usuario (la barra no tiene sitio para sus 14 opciones). */
export const USER_MENU_GROUP = 'Administración';

/** A partir de cuántas opciones un menú se parte en dos columnas (en el orden de siempre, sin títulos nuevos). */
export const TWO_COLUMNS_FROM = 9;

export interface TopNavEntry {
  /** `link`: la pestaña va directo a una pantalla; `menu`: abre una lista. */
  kind: 'link' | 'menu';
  /** El grupo tal como está en el menú del producto (conserva su nombre completo y sus marcas de plan, rol y modalidad). */
  item: NavItem;
  label: string;
  shortLabel: string;
  /** Opciones que contiene (en `link` de un grupo con una sola opción, esa única opción). */
  children: NavItem[];
  /** Las mismas `children` repartidas en 1 o 2 columnas, en orden. */
  columns: NavItem[][];
}

export interface TopNavModel {
  tabs: TopNavEntry[];
  /** El grupo Administración (si la persona lo puede ver) para el menú de usuario. */
  admin: TopNavEntry | null;
}

export function splitColumns(children: NavItem[]): NavItem[][] {
  if (children.length < TWO_COLUMNS_FROM) return [children];
  const half = Math.ceil(children.length / 2);
  return [children.slice(0, half), children.slice(half)];
}

function entryOf(item: NavItem): TopNavEntry {
  const children = item.children ?? [];
  const kind: 'link' | 'menu' = !item.children || children.length === 1 ? 'link' : 'menu';
  return {
    kind,
    item,
    label: item.label,
    shortLabel: TAB_SHORT_LABEL[item.label] ?? item.label,
    children,
    columns: kind === 'menu' ? splitColumns(children) : [children],
  };
}

/**
 * Reparte el menú ya filtrado. Un grupo sin ninguna opción visible (p. ej. «Cartera» para un Auditor, que la barra lateral mostraba como un
 * grupo vacío) no se pinta: no ofrece nada que hacer. Los grupos con una sola opción visible son una pestaña directa.
 */
export function buildTopNav(visible: NavItem[]): TopNavModel {
  const tabs: TopNavEntry[] = [];
  let admin: TopNavEntry | null = null;
  for (const item of visible) {
    if (item.label === USER_MENU_GROUP) {
      if ((item.children ?? []).length > 0) admin = entryOf(item);
      continue;
    }
    if (item.children && item.children.length === 0) continue;
    tabs.push(entryOf(item));
  }
  return { tabs, admin };
}

// ── Plan: qué se hace con una opción según el plan (la misma regla que la barra lateral) ───────────────────────────────────────────

export interface NavBilling {
  isLocked: (module: ModuleKey) => boolean;
  planActive: boolean;
}

/** `hidden`: no se pinta · `locked`: se pinta con candado y lleva a «no está en tu plan» · `open`: opción normal. */
export type NavState = { kind: 'hidden' } | { kind: 'locked'; module: ModuleKey } | { kind: 'open' };

/**
 * Estado de una opción por el plan. Es la regla de `NavGroup` de la barra lateral, en el mismo orden: una opción marcada `planOnly` no se muestra
 * si el plan no aplica a la sesión; un módulo fuera del plan se ve con candado. `depth` 0 = grupo o enlace de primer nivel (módulo por el nombre del
 * grupo); 1 = opción dentro de un grupo (módulo por el nombre de la opción). Con el interruptor del plan apagado `isLocked` es siempre falso.
 */
export function navState(item: NavItem, depth: 0 | 1, billing: NavBilling): NavState {
  if (item.planOnly && !billing.planActive) return { kind: 'hidden' };
  // (no se llama `module`: Next prohíbe ese nombre de variable y el build de producción falla con un error de lint)
  const planModule = depth === 0 ? moduleOfGroup(item.label) : moduleOfItem(item.label);
  if (planModule && billing.isLocked(planModule)) return { kind: 'locked', module: planModule };
  return { kind: 'open' };
}

/** Estado y destino de una pestaña directa: el Dashboard, o un grupo con una sola opción visible (que se salta el menú). */
export function tabLinkState(entry: TopNavEntry, billing: NavBilling): NavState & { target: NavItem } {
  const { item } = entry;
  if (item.href) return { ...navState(item, 0, billing), target: item };
  const target = entry.children[0];
  const group = navState(item, 0, billing);
  if (group.kind !== 'open') return { ...group, target };
  return { ...navState(target, 1, billing), target };
}

/** Misma regla que la barra lateral para marcar una opción como la actual. */
export function isActiveHref(pathname: string, href: string | undefined): boolean {
  if (!href) return false;
  return pathname === href || (href !== '/dashboard' && pathname.startsWith(href));
}

/** ¿Alguna opción del grupo es la pantalla actual? Marca la pestaña. */
export function isActiveEntry(entry: TopNavEntry, pathname: string): boolean {
  if (entry.item.href) return isActiveHref(pathname, entry.item.href);
  return entry.children.some((c) => isActiveHref(pathname, c.href));
}

/** Todas las rutas que la barra superior ofrece (pestañas, menús y menú de usuario), en el orden en que se leen. */
export function reachableHrefs(model: TopNavModel): string[] {
  const out: string[] = [];
  for (const t of model.tabs) {
    if (t.item.href) out.push(t.item.href);
    for (const c of t.children) if (c.href) out.push(c.href);
  }
  if (model.admin) for (const c of model.admin.children) if (c.href) out.push(c.href);
  return out;
}
