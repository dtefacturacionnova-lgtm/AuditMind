import { readFileSync } from 'fs';
import { join } from 'path';
import { NAV_ITEMS, NavItem, ROLE_RANK, getVisibleNavItems } from './nav-config';
import { TAB_SHORT_LABEL, USER_MENU_GROUP, buildTopNav, isActiveEntry, isActiveHref, navState, reachableHrefs, splitColumns, tabLinkState } from './top-nav-model';
import type { ModuleKey } from '@/lib/billing/catalog';

/**
 * Registro congelado del menú (generado desde la barra lateral de `main` ANTES del rediseño de la navegación): 10 grupos y 48 opciones con su
 * ruta, rol mínimo, modalidad, fase, ayuda y marca de plan. El rediseño es solo visual: nada de esto puede cambiar sin decidirlo a propósito.
 */
interface Golden { label: string; href?: string; icon: string; children?: Golden[]; [k: string]: unknown }
const GOLDEN: Golden[] = JSON.parse(readFileSync(join(__dirname, '__fixtures__', 'nav-golden.json'), 'utf-8'));

const strip = (n: NavItem): Record<string, unknown> => {
  const { icon, children, ...rest } = n;
  if (!icon) throw new Error(`La opción «${n.label}» no tiene ícono`);
  const o: Record<string, unknown> = { ...rest };
  if (children) o.children = children.map(strip);
  return o;
};
const stripGolden = (g: Golden): Record<string, unknown> => {
  const { icon: _icon, children, ...rest } = g;
  const o: Record<string, unknown> = { ...rest };
  if (children) o.children = children.map(stripGolden);
  return o;
};

const links = (list: NavItem[]): NavItem[] => list.flatMap((i) => [...(i.href ? [i] : []), ...links(i.children ?? [])]);

describe('el menú de la aplicación no cambió (registro congelado)', () => {
  it('es idéntico, opción por opción y en el mismo orden, al de antes del rediseño', () => {
    expect(NAV_ITEMS.map(strip)).toEqual(GOLDEN.map(stripGolden));
  });
  it('tiene 10 grupos y 48 opciones con ruta, todas distintas', () => {
    expect(NAV_ITEMS).toHaveLength(10);
    const hrefs = links(NAV_ITEMS).map((i) => i.href);
    expect(hrefs).toHaveLength(48);
    expect(new Set(hrefs).size).toBe(48);
  });
  it('los grupos y su número de opciones son los de siempre', () => {
    expect(NAV_ITEMS.map((g) => [g.label, g.children ? g.children.length : 'enlace'])).toEqual([
      ['Dashboard', 'enlace'], ['Cartera', 2], ['Planificación Anual', 4], ['Ejecución del Plan Anual', 2], ['Seguimiento', 3],
      ['Horas y Rentabilidad', 12], ['Riesgos y Controles', 1], ['Reportería e IA', 5], ['Gobierno', 4], ['Administración', 14],
    ]);
  });
  it('conserva las reglas de visibilidad que tenía cada opción', () => {
    const by = (label: string) => links(NAV_ITEMS).find((i) => i.label === label)!;
    expect(by('Cobranza')).toMatchObject({ minRole: 'AUDIT_MANAGER' });
    expect(by('Cierre de Horas')).toMatchObject({ minRole: 'AUDIT_MANAGER' });
    expect(by('Organizaciones')).toMatchObject({ superAdminOnly: true });
    expect(by('Planes y suscripciones')).toMatchObject({ superAdminOnly: true });
    expect(by('Mi plan')).toMatchObject({ minRole: 'ADMIN', planOnly: true });
    expect(NAV_ITEMS.find((g) => g.label === 'Cartera')).toMatchObject({ module: 'EXTERNAL' });
    expect(by('ESG / Sostenibilidad')).toMatchObject({ phase: 'Fase 6' });
    expect(by('BCP / DRP')).toMatchObject({ phase: 'Fase 5' });
  });
});

describe('getVisibleNavItems (el filtro de siempre)', () => {
  const visibleHrefs = (role: string | undefined, modality: Parameters<typeof getVisibleNavItems>[1]) => links(getVisibleNavItems(NAV_ITEMS, modality, role)).map((i) => i.href);

  it('un Auditor no ve las opciones de Gerente ni las de administración de la plataforma', () => {
    const h = visibleHrefs('AUDITOR', 'BOTH');
    expect(h).not.toContain('/dashboard/collections');
    expect(h).not.toContain('/dashboard/timesheet/close');
    expect(h).not.toContain('/dashboard/admin/organizations');
    expect(h).not.toContain('/dashboard/billing');
    expect(h).toContain('/dashboard/audits');
  });
  it('solo SUPER_ADMIN ve las opciones de plataforma', () => {
    expect(visibleHrefs('SUPER_ADMIN', 'BOTH')).toEqual(expect.arrayContaining(['/dashboard/admin/organizations', '/dashboard/admin/billing']));
    expect(visibleHrefs('ADMIN', 'BOTH')).not.toContain('/dashboard/admin/organizations');
  });
  it('una organización Interna no ve Cartera; una Externa sí', () => {
    expect(getVisibleNavItems(NAV_ITEMS, 'INTERNAL', 'ADMIN').map((g) => g.label)).not.toContain('Cartera');
    expect(getVisibleNavItems(NAV_ITEMS, 'EXTERNAL', 'ADMIN').map((g) => g.label)).toContain('Cartera');
    expect(getVisibleNavItems(NAV_ITEMS, undefined, 'ADMIN').map((g) => g.label)).toContain('Cartera');
  });
  it('la jerarquía de roles es la del servidor', () => {
    expect(ROLE_RANK.SUPER_ADMIN).toBeGreaterThan(ROLE_RANK.ADMIN);
    expect(ROLE_RANK.AUDIT_MANAGER).toBeGreaterThan(ROLE_RANK.AUDITOR);
    expect(ROLE_RANK.AUDITOR).toBeGreaterThan(ROLE_RANK.READ_ONLY);
  });
});

describe('la barra superior ofrece exactamente las mismas opciones que la lateral', () => {
  const ROLES = ['SUPER_ADMIN', 'ADMIN', 'CAE', 'AUDIT_MANAGER', 'SENIOR_AUDITOR', 'AUDITOR', 'AUDITEE', 'READ_ONLY', undefined];
  const MODALITIES: Array<Parameters<typeof getVisibleNavItems>[1]> = ['BOTH', 'INTERNAL', 'EXTERNAL', undefined];

  for (const role of ROLES) {
    for (const modality of MODALITIES) {
      it(`${role ?? 'sin sesión'} · ${modality ?? 'cargando'}: mismas rutas y mismo orden`, () => {
        const visible = getVisibleNavItems(NAV_ITEMS, modality, role);
        const sidebar = links(visible).map((i) => i.href);
        const top = reachableHrefs(buildTopNav(visible));
        // Mismo conjunto…
        expect([...top].sort()).toEqual([...sidebar].sort());
        // …sin repetir ninguna…
        expect(new Set(top).size).toBe(top.length);
        // …y en el mismo orden relativo salvo Administración, que pasa al final (menú de usuario).
        const adminHrefs = new Set(links((visible.find((g) => g.label === USER_MENU_GROUP)?.children ?? [])).map((i) => i.href));
        expect(top.filter((h) => !adminHrefs.has(h))).toEqual(sidebar.filter((h) => !adminHrefs.has(h)));
      });
    }
  }
});

describe('buildTopNav', () => {
  const all = getVisibleNavItems(NAV_ITEMS, 'BOTH', 'SUPER_ADMIN');
  const model = buildTopNav(all);

  it('9 pestañas (Administración va al menú del usuario)', () => {
    expect(model.tabs.map((t) => t.label)).toEqual([
      'Dashboard', 'Cartera', 'Planificación Anual', 'Ejecución del Plan Anual', 'Seguimiento', 'Horas y Rentabilidad', 'Riesgos y Controles', 'Reportería e IA', 'Gobierno',
    ]);
    expect(model.admin?.children).toHaveLength(14);
  });
  it('Dashboard y Riesgos (una sola opción) son pestañas directas; el resto, menús', () => {
    const kind = Object.fromEntries(model.tabs.map((t) => [t.label, t.kind]));
    expect(kind).toMatchObject({ Dashboard: 'link', 'Riesgos y Controles': 'link', Cartera: 'menu', 'Horas y Rentabilidad': 'menu', Gobierno: 'menu' });
  });
  it('los nombres cortos solo existen en la pestaña; el grupo conserva el completo', () => {
    expect(model.tabs.map((t) => t.shortLabel)).toEqual([
      'Dashboard', 'Cartera', 'Planificación', 'Ejecución', 'Seguimiento', 'Horas', 'Riesgos', 'Reportería e IA', 'Gobierno',
    ]);
    expect(model.tabs.find((t) => t.shortLabel === 'Horas')!.item.label).toBe('Horas y Rentabilidad');
    expect(Object.keys(TAB_SHORT_LABEL)).toHaveLength(4);
  });
  it('Horas se parte en dos columnas en el orden de siempre y sin perder ninguna', () => {
    const horas = model.tabs.find((t) => t.label === 'Horas y Rentabilidad')!;
    expect(horas.columns).toHaveLength(2);
    expect(horas.columns.flat().map((c) => c.label)).toEqual(horas.children.map((c) => c.label));
    expect(horas.columns[0].map((c) => c.label)).toEqual(['Captura de Horas', 'Cierre de Horas', 'Reporte Consolidado', 'Asistencia', 'Mi Utilización', 'Dashboard de la Firma']);
  });
  it('los menús chicos van en una sola columna', () => {
    expect(model.tabs.find((t) => t.label === 'Gobierno')!.columns).toHaveLength(1);
    expect(splitColumns([])).toEqual([[]]);
  });
  it('un grupo sin ninguna opción visible no se pinta (la lateral lo mostraba vacío)', () => {
    const auditor = buildTopNav(getVisibleNavItems(NAV_ITEMS, 'BOTH', 'AUDITOR'));
    expect(auditor.tabs.map((t) => t.label)).not.toContain('Cartera');
    const sidebarShowsEmpty = getVisibleNavItems(NAV_ITEMS, 'BOTH', 'AUDITOR').find((g) => g.label === 'Cartera');
    expect(sidebarShowsEmpty?.children).toHaveLength(0);
  });
  it('si la persona no ve nada de Administración, no hay menú de administración', () => {
    expect(buildTopNav([{ label: 'Administración', icon: NAV_ITEMS[0].icon, children: [] }]).admin).toBeNull();
  });
});

describe('opción actual', () => {
  it('es la misma regla que la barra lateral (el Dashboard solo con coincidencia exacta)', () => {
    expect(isActiveHref('/dashboard', '/dashboard')).toBe(true);
    expect(isActiveHref('/dashboard/audits', '/dashboard')).toBe(false);
    expect(isActiveHref('/dashboard/audits/abc', '/dashboard/audits')).toBe(true);
    expect(isActiveHref('/dashboard/auditsX', '/dashboard/audits')).toBe(true); // igual que antes: prefijo simple
    expect(isActiveHref('/dashboard', undefined)).toBe(false);
  });
  it('marca la pestaña del grupo que contiene la pantalla actual', () => {
    const model = buildTopNav(getVisibleNavItems(NAV_ITEMS, 'BOTH', 'SUPER_ADMIN'));
    const active = model.tabs.filter((t) => isActiveEntry(t, '/dashboard/audits/123')).map((t) => t.label);
    expect(active).toEqual(['Ejecución del Plan Anual']);
    expect(model.tabs.filter((t) => isActiveEntry(t, '/dashboard')).map((t) => t.label)).toEqual(['Dashboard']);
  });
});

describe('plan: oculta, con candado o normal (la regla de la barra lateral)', () => {
  const group = (label: string) => NAV_ITEMS.find((g) => g.label === label)!;
  const leaf = (label: string) => links(NAV_ITEMS).find((i) => i.label === label)!;
  const billing = (locked: ModuleKey[] = [], planActive = true) => ({ isLocked: (m: ModuleKey) => locked.includes(m), planActive });

  it('con el plan apagado o sin módulos bloqueados todo es normal', () => {
    for (const g of NAV_ITEMS) expect(navState(g, 0, billing([], false)).kind).toBe(g.planOnly ? 'hidden' : 'open');
    expect(navState(group('Horas y Rentabilidad'), 0, billing())).toEqual({ kind: 'open' });
  });
  it('un grupo fuera del plan se ve con candado (por el nombre del grupo)', () => {
    expect(navState(group('Horas y Rentabilidad'), 0, billing(['HORAS']))).toEqual({ kind: 'locked', module: 'HORAS' });
    expect(navState(group('Cartera'), 0, billing(['CARTERA']))).toEqual({ kind: 'locked', module: 'CARTERA' });
    expect(navState(group('Gobierno'), 0, billing(['GOBIERNO']))).toEqual({ kind: 'locked', module: 'GOBIERNO' });
    expect(navState(group('Seguimiento'), 0, billing(['HORAS']))).toEqual({ kind: 'open' });
  });
  it('una opción suelta fuera del plan se ve con candado (por el nombre de la opción), no el grupo entero', () => {
    expect(navState(leaf('Portal Auditado (PBC)'), 1, billing(['SEGUIMIENTO_EXT']))).toEqual({ kind: 'locked', module: 'SEGUIMIENTO_EXT' });
    expect(navState(leaf('Confirmaciones Ext.'), 1, billing(['SEGUIMIENTO_EXT']))).toEqual({ kind: 'locked', module: 'SEGUIMIENTO_EXT' });
    expect(navState(leaf('Hallazgos'), 1, billing(['SEGUIMIENTO_EXT']))).toEqual({ kind: 'open' });
    expect(navState(group('Seguimiento'), 0, billing(['SEGUIMIENTO_EXT']))).toEqual({ kind: 'open' });
  });
  it('lo marcado planOnly («Mi plan») solo aparece cuando el plan aplica a la sesión', () => {
    expect(navState(leaf('Mi plan'), 1, billing([], false))).toEqual({ kind: 'hidden' });
    expect(navState(leaf('Mi plan'), 1, billing([], true))).toEqual({ kind: 'open' });
  });
  it('el nivel importa: el nombre de una opción no bloquea como si fuera un grupo y al revés', () => {
    expect(navState(leaf('Portal Auditado (PBC)'), 0, billing(['SEGUIMIENTO_EXT']))).toEqual({ kind: 'open' });
    expect(navState(group('Horas y Rentabilidad'), 1, billing(['HORAS']))).toEqual({ kind: 'open' });
  });

  describe('pestañas directas (un solo destino)', () => {
    const model = buildTopNav(getVisibleNavItems(NAV_ITEMS, 'BOTH', 'SUPER_ADMIN'));
    const tab = (label: string) => model.tabs.find((t) => t.label === label)!;
    it('el Dashboard va a su pantalla; Riesgos salta directo a su única opción', () => {
      expect(tabLinkState(tab('Dashboard'), billing())).toMatchObject({ kind: 'open', target: { href: '/dashboard' } });
      expect(tabLinkState(tab('Riesgos y Controles'), billing())).toMatchObject({ kind: 'open', target: { href: '/dashboard/risks' } });
    });
    it('si el grupo de Riesgos está fuera del plan, la pestaña lleva el candado del grupo', () => {
      expect(tabLinkState(tab('Riesgos y Controles'), billing(['RIESGOS']))).toMatchObject({ kind: 'locked', module: 'RIESGOS' });
    });
    it('el Dashboard nunca se bloquea por el plan', () => {
      expect(tabLinkState(tab('Dashboard'), billing(['CARTERA', 'HORAS', 'RIESGOS', 'GOBIERNO', 'PLAN_ANUAL', 'REPORTES_IA']))).toMatchObject({ kind: 'open' });
    });
    it('una pestaña directa cuya única opción es planOnly se oculta con el plan apagado', () => {
      const solo = buildTopNav([{ label: 'Grupo', icon: NAV_ITEMS[0].icon, children: [{ label: 'Mi plan', href: '/dashboard/billing', icon: NAV_ITEMS[0].icon, planOnly: true }] }]).tabs[0];
      expect(tabLinkState(solo, billing([], false)).kind).toBe('hidden');
      expect(tabLinkState(solo, billing([], true)).kind).toBe('open');
    });
  });
});
