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

/**
 * Fase 1b: páginas públicas y de acceso con la identidad nueva. Mismo principio: solo cambia el aspecto.
 */
describe('páginas públicas y de acceso (fase 1b)', () => {
  const files = [
    ['components', 'signature', 'PublicShell.tsx'], ['components', 'signature', 'PublicError.tsx'], ['components', 'signature', 'ui.tsx'],
    ['components', 'signature', 'CodeStep.tsx'], ['components', 'signature', 'DocumentStep.tsx'], ['components', 'signature', 'SignFlow.tsx'],
    ['components', 'signature', 'VerifyDocument.tsx'], ['components', 'signature', 'PdfViewer.tsx'], ['components', 'signature', 'PdfPages.tsx'],
    ['components', 'portal', 'PortalCodeStep.tsx'], ['app', 'portal', 'layout.tsx'], ['app', 'portal', 'page.tsx'],
    ['app', 'auth', 'set-password', 'page.tsx'], ['app', 'auth', 'callback', 'page.tsx'], ['app', '(auth)', 'login', 'page.tsx'],
  ];

  it('ya no queda ningún color de la paleta anterior (azul, gris, verde, rojo, ámbar ni hexadecimales sueltos)', () => {
    const OLD = /(?<![A-Za-z0-9:_-])(?:[a-z-]+:)*(?:bg|text|border|ring|outline|accent|marker|placeholder|divide)-(?:gray|slate|blue|emerald|red|amber|green|orange)(?:-\d+)?|(?:bg|text|border)-\[#[0-9A-Fa-f]{3,6}\]/;
    // Control: la expresión tiene que reconocer de verdad los colores de la paleta anterior (si no, esta prueba pasaría sin comprobar nada).
    for (const old of ['bg-blue-600', 'hover:bg-gray-50', 'text-emerald-700', 'border-red-200', 'bg-[#F8FAFC]', 'focus:ring-blue-200', 'divide-gray-100']) expect(OLD.test('className="x ' + old + ' y"')).toBe(true);
    for (const nuevo of ['bg-nc-accent', 'text-nc-muted', 'border-nc-line-strong', 'focus:outline-nc-text', 'rounded-nc']) expect(OLD.test('className="' + nuevo + '"')).toBe(false);
    const left = files.filter((f) => OLD.test(read(...f))).map((f) => f.join('/'));
    expect(left).toEqual([]);
  });

  it('el marco público conserva sus textos y el aviso de conexión segura', () => {
    const shell = read('components', 'signature', 'PublicShell.tsx');
    for (const t of ['Nova Criterio', 'Conexión segura', 'Firma electrónica simple · Cada firma queda registrada con fecha, hora y huella del documento.', '{subtitle}']) {
      expect(shell).toContain(t);
    }
    const portal = read('app', 'portal', 'layout.tsx');
    for (const t of ['Portal del Auditado', 'Conexión segura', 'Plataforma de auditoría inteligente', "robots: { index: false, follow: false, nocache: true }", "referrer: 'no-referrer'"]) {
      expect(portal).toContain(t);
    }
  });

  it('las páginas de firma y verificación siguen sin indexarse ni enviar Referer (no se tocaron)', () => {
    for (const d of ['firmar', 'verificar']) {
      const l = read('app', d, 'layout.tsx');
      expect(l).toContain("robots: { index: false, follow: false, nocache: true }");
      expect(l).toContain("referrer: 'no-referrer'");
    }
  });

  it('el portal y las pantallas de firma usan las mismas piezas compartidas de siempre', () => {
    const ui = read('components', 'signature', 'ui.tsx');
    for (const x of ['export function Card(', 'export function Alert(', 'export function Spinner(', 'export function Heading(', 'export function StatusScreen(',
      'export const primaryButton =', 'export const secondaryButton =', 'export const inputClass =', 'export function Field(', 'export function Stepper(']) {
      expect(ui).toContain(x);
    }
  });

  it('crear contraseña: el estado, los mensajes de error y el guardado son exactamente los de antes del rediseño', () => {
    const s = read('app', 'auth', 'set-password', 'page.tsx');
    const logic = s.slice(s.indexOf('function describePasswordError'), s.indexOf('  if (checkingSession) return null;'));
    expect(createHash('sha256').update(logic).digest('hex')).toBe('5fdb67cebcb32cc2cc6d957306637226c64ca1e3af91bdd2d667b141b3f268bc');
    for (const t of ['Crea tu contraseña', 'Nueva contraseña', 'Confirmar contraseña', 'Guardar y continuar', 'Guardando...', 'Mínimo 8 caracteres', 'Repite la contraseña',
      'Usa al menos 10 caracteres combinando mayúsculas, minúsculas, números y un símbolo.', "router.push('/dashboard')"]) {
      expect(s).toContain(t);
    }
  });

  it('verificación de acceso: la lógica es la de antes y solo cambió el aspecto', () => {
    const s = read('app', 'auth', 'callback', 'page.tsx');
    const logic = s.slice(s.indexOf('export default'), s.indexOf('  if (error) return null;'));
    expect(createHash('sha256').update(logic).digest('hex')).toBe('8e784d91fc4fdfa696d97bac4727f3abec73a6a5f5f17653d53c2345998dbbd4');
    expect(s).toContain('Verificando acceso…');
  });

  it('el favicon es el símbolo del logo (mismo dibujo) y se adapta al modo oscuro', () => {
    const svg = readFileSync(join(SRC, 'app', 'icon.svg'), 'utf-8');
    expect(svg).toContain('M3.5 11.5L9.5 5.5L15.5 11.5');
    expect(svg).toContain('M3 16.5H21M3 21H21');
    expect(svg).toContain('stroke-width="2.75"');
    expect(svg).toContain('prefers-color-scheme: dark');
  });

  it('el aspecto de las pantallas de acceso es una sola pieza compartida', () => {
    const ledger = read('components', 'brand', 'LedgerPage.tsx');
    for (const x of ['export function LedgerPage', 'export const ncInput', 'export const ncPrimary', 'export const ncLabel', 'export const ncTextButton']) expect(ledger).toContain(x);
    for (const f of [['app', '(auth)', 'login', 'page.tsx'], ['app', 'auth', 'set-password', 'page.tsx']]) expect(read(...f)).toContain("from '@/components/brand/LedgerPage'");
  });
});
