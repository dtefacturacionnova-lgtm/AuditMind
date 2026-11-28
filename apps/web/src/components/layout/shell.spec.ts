import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Protecciones del rediseño de la fase 1 (regla del usuario: el rediseño es solo visual).
 * Leen el código fuente porque aquí no hay motor de componentes: comprueban lo que no debe cambiar sin decidirlo a propósito.
 */
const SRC = join(__dirname, '..', '..');
const read = (...p: string[]) => readFileSync(join(SRC, ...p), 'utf-8').replace(/\r\n/g, '\n');

describe('marco del dashboard', () => {
  const layout = read('app', 'dashboard', 'layout.tsx');
  it('usa la barra superior y ya no la lateral, y conserva todo lo demás del marco', () => {
    expect(layout).toContain("import { TopNav } from '@/components/layout/TopNav'");
    expect(layout).toContain('<TopNav />');
    expect(layout).not.toMatch(/<Sidebar\s*\/>/);
    for (const keep of ['OrganizationProvider', 'BillingProvider', 'ContextualHelpProvider', '<ContextualHelpWidget />', '<PlanBanner />', '<PlanGate>', '<BillingNoticeHost />']) {
      expect(layout).toContain(keep);
    }
  });
  it('el contenedor es una columna con la marca `nc-shell` (las pantallas con h-screen descuentan la barra)', () => {
    expect(layout).toMatch(/className="nc-shell flex h-screen flex-col overflow-hidden/);
    const css = read('app', 'globals.css');
    expect(css).toMatch(/\.nc-shell \.h-screen\s*\{\s*height:\s*calc\(100vh - var\(--nc-topbar-h\)\)/);
    expect(css).toMatch(/\.nc-shell \.min-h-screen\s*\{\s*min-height:\s*calc\(100vh - var\(--nc-topbar-h\)\)/);
    expect(css).toContain('--nc-topbar-h: 48px');
  });
  it('la barra lateral anterior sigue en el repositorio (volver atrás es un cambio en un solo archivo)', () => {
    const sidebar = read('components', 'layout', 'Sidebar.tsx');
    expect(sidebar).toContain('export function Sidebar');
    expect(sidebar).toContain("from './nav-config'");
  });
});

describe('layout raíz', () => {
  const root = read('app', 'layout.tsx');
  it('fija el tema claro mientras el contenido de las pantallas use la paleta anterior', () => {
    expect(root).toContain('<html lang="es" data-theme="light"');
  });
  it('precarga Space Grotesk (la usa el logo en cada pantalla) y no las que aún no se usan', () => {
    expect(root).toMatch(/Space_Grotesk\(\{[^}]*display: 'swap' \}\)/);
    expect(root).not.toMatch(/Space_Grotesk\(\{[^}]*preload: false/);
    expect(root).toMatch(/JetBrains_Mono\(\{[^}]*preload: false/);
    expect(root).toMatch(/Playfair_Display\(\{[^}]*preload: false/);
  });
});

describe('barra superior', () => {
  const nav = read('components', 'layout', 'TopNav.tsx');
  it('usa el mismo menú, el mismo filtro y las mismas reglas del plan que la barra lateral', () => {
    expect(nav).toContain("from './nav-config'");
    expect(nav).toContain('getVisibleNavItems(NAV_ITEMS, organization?.auditModality, user?.role)');
    // La decisión «oculta / con candado / normal» está en una sola función pura (probada contra la regla de la lateral), no repetida en el componente.
    for (const rule of ['useBilling', 'navState(', 'tabLinkState(', 'lockedHref(']) expect(nav).toContain(rule);
    expect(nav).not.toMatch(/isLocked\(|moduleOfGroup\(|moduleOfItem\(/);
    // MenuLink, TabMenu y MobileGroup deciden con navState; TabLink con tabLinkState: ninguno de los cuatro puede saltárselo.
    expect(nav.match(/navState\(/g)).toHaveLength(3);
    expect(nav.match(/tabLinkState\(/g)).toHaveLength(1);
    const model = read('components', 'layout', 'top-nav-model.ts');
    expect(model).toContain('moduleOfGroup(item.label)');
    expect(model).toContain('moduleOfItem(item.label)');
    expect(model).toContain('item.planOnly && !billing.planActive');
  });
  it('conserva lo que mostraba la barra lateral: avisos de ayuda, fase, insignia, deshabilitada y cerrar sesión', () => {
    for (const keep of ['item.hint', 'item.phase', 'item.badge', 'item.disabled', 'signOut', 'user.organizationName', "user.role?.replace(/_/g, ' ')", 'user.email']) {
      expect(nav).toContain(keep);
    }
  });
  it('no inventa funciones que la aplicación no tiene (no hay buscador global)', () => {
    expect(nav).not.toMatch(/Ctrl K|Buscar/);
  });
});

describe('acceso: la lógica no cambió', () => {
  const login = read('app', '(auth)', 'login', 'page.tsx');
  const fn = (name: string) => {
    const a = login.indexOf(`const ${name} = async`);
    return login.slice(a, login.indexOf('\n  };\n', a) + 6);
  };
  const logic = [
    login.slice(login.indexOf('const [email'), login.indexOf('const supabase')),
    login.slice(login.indexOf('useEffect(() => {'), login.indexOf('}, []);')),
    fn('handlePasswordLogin'), fn('handleMagicLink'), fn('handleForgot'),
  ].join('\n@@\n');

  it('el estado, el aviso de enlace vencido y los tres envíos son exactamente los de antes del rediseño', () => {
    // Huella del código anterior al rediseño. Si cambia a propósito (p. ej. otro flujo de acceso), se actualiza aquí con la decisión.
    expect(createHash('sha256').update(logic).digest('hex')).toBe('1931e69bac2fcbe9388acc1cf048c07e706350ba9ebedb2af632dfb0d18e0dbd');
  });
  it('conserva los tres modos, sus textos y la navegación al entrar', () => {
    for (const t of ['Iniciar sesión', 'Recuperar contraseña', 'Contraseña', 'Enlace mágico', 'Correo electrónico', 'Ingresar', 'Ingresando...',
      '¿Olvidaste tu contraseña?', 'Volver a iniciar sesión', 'Enviar enlace para crear contraseña', 'Enviar enlace de acceso', 'Revisa tu correo',
      'Usar otro método', 'Nova Criterio © 2026 · Todos los derechos reservados', "router.push('/dashboard')"]) {
      expect(login).toContain(t);
    }
  });
});
