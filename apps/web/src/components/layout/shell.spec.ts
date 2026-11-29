import { createHash } from 'crypto';
import { readFileSync, readdirSync, statSync } from 'fs';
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
  it('precarga Space Grotesk (logo en cada pantalla) y JetBrains Mono (cifras del dashboard); Playfair solo sale en el eslogan y no se precarga', () => {
    expect(root).toMatch(/spaceGrotesk = localFont\(\{[^}]*display: 'swap' \}\)/);
    expect(root).not.toMatch(/spaceGrotesk = localFont\(\{[^}]*preload: false/);
    expect(root).toMatch(/jetbrainsMono = localFont\(\{[^}]*weight: '100 800'[^}]*display: 'swap' \}\)/);
    expect(root).not.toMatch(/jetbrainsMono = localFont\(\{[^}]*preload: false/);
    expect(root).toMatch(/playfair = localFont\(\{[^}]*preload: false/);
  });
  it('las fuentes se sirven desde el repositorio, NO desde Google Fonts (el build no depende de la red: lección #50)', () => {
    expect(root).toContain("from 'next/font/local'");
    expect(root).not.toContain('next/font/google');
    for (const f of ['Inter-latin-variable', 'SpaceGrotesk-latin-variable', 'JetBrainsMono-latin-variable', 'PlayfairDisplay-Italic-latin-variable']) {
      expect(root).toContain(`./fonts/${f}.woff2`);
      const bytes = readFileSync(join(SRC, 'app', 'fonts', `${f}.woff2`));
      expect(bytes.subarray(0, 4).toString('latin1')).toBe('wOF2'); // es un woff2 de verdad, no una página de error descargada
      expect(bytes.length).toBeGreaterThan(10_000);
    }
  });
  it('ningún archivo del código vuelve a importar next/font/google', () => {
    const left: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) { walk(full); continue; }
        if (!/\.tsx?$/.test(name) || /\.spec\.tsx?$/.test(name)) continue;
        if (readFileSync(full, 'utf-8').includes('next/font/google')) left.push(full.slice(SRC.length + 1));
      }
    };
    walk(SRC);
    expect(left).toEqual([]);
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

/**
 * Fase 2: «puente de paleta». Las pantallas del dashboard conservan su código y sus nombres de color; dentro del marco resuelven a los de la marca.
 */
describe('puente de paleta en el dashboard (fase 2)', () => {
  const layout = read('app', 'dashboard', 'layout.tsx');

  it('todo el dashboard va dentro del contenedor del puente, incluidos la ayuda contextual y los avisos del plan', () => {
    expect(layout).toContain('<div className="nc-bridge contents">');
    const open = layout.indexOf('<div className="nc-bridge contents">');
    const close = layout.indexOf('</ContextualHelpProvider>');
    const closeBridge = layout.lastIndexOf('</div>', close); // el cierre del contenedor es el último </div> antes del proveedor
    const inside = layout.slice(open, closeBridge);
    for (const piece of ['<TopNav />', '<PlanBanner />', '<PlanGate>', '<ContextualHelpWidget />', '<BillingNoticeHost />']) expect(inside).toContain(piece);
  });

  it('el CSS del puente se importa y el ámbito lo define el marco, no la raíz (fuera del dashboard nada cambia)', () => {
    const css = read('app', 'globals.css');
    expect(css.startsWith("@import './nc-bridge.css';")).toBe(true);
    const bridge = read('app', 'nc-bridge.css');
    expect(bridge).toMatch(/^\.nc-shell, \.nc-bridge \{/m);
    for (const publicPage of ['firmar', 'verificar', 'portal']) expect(read('app', publicPage, 'layout.tsx')).not.toContain('nc-bridge');
  });

  it('no queda ningún color hexadecimal suelto en las clases (salvo la barra lateral anterior, que se conserva intacta para poder volver atrás)', () => {
    const { readdirSync, statSync } = require('fs') as typeof import('fs');
    const HEX = /(?<![A-Za-z0-9:_-])(?:[a-z-]+:)*(?:bg|text|border|ring|outline|accent|from|to|via|fill|stroke|divide|placeholder)-\[#[0-9A-Fa-f]{3,8}\]/;
    expect(HEX.test('className="x bg-[#0F2D4A] y"')).toBe(true); // control: la expresión reconoce un hexadecimal suelto
    expect(HEX.test('className="bg-nc-accent focus:ring-nc-text/20"')).toBe(false);
    const left: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) { walk(full); continue; }
        if (!/\.tsx?$/.test(name) || /\.spec\.tsx?$/.test(name) || name === 'Sidebar.tsx') continue;
        if (HEX.test(readFileSync(full, 'utf-8'))) left.push(full.slice(SRC.length + 1));
      }
    };
    walk(join(SRC, 'app'));
    walk(join(SRC, 'components'));
    expect(left).toEqual([]);
  });

  it('la barra lateral anterior conserva su aspecto original (azul marino) por si hay que volver atrás', () => {
    expect(read('components', 'layout', 'Sidebar.tsx')).toContain('bg-[#0F2D4A]');
  });
});

describe('componentes propios del diseño (fase 2b)', () => {
  const TOTAL_ROWS: Array<[string[], RegExp]> = [
    [['app', 'dashboard', 'projects', 'page.tsx'], /<tfoot[^>]*>\s*<tr className="nc-total">/],
    [['app', 'dashboard', 'timesheet', 'page.tsx'], /<tr className="bg-slate-50 nc-total">/],
    [['components', 'working-papers', 'AccountScheduleSection.tsx'], /<tr className="bg-gray-50 nc-total font-semibold">/],
    [['components', 'working-papers', 'LeadScheduleMasterView.tsx'], /<tr className="bg-gray-50 nc-total font-semibold">/],
    [['components', 'working-papers', 'TrialBalancePanel.tsx'], /<tr className="nc-total bg-gray-50">/],
  ];

  it.each(TOTAL_ROWS)('la fila de total de %j lleva la doble raya', (file, pattern) => {
    expect(read(...file)).toMatch(pattern);
  });

  it('la clase nc-total (regla arriba y doble raya abajo) está definida con los tokens', () => {
    const css = read('app', 'globals.css');
    expect(css).toMatch(/\.nc-total\s*\{[^}]*border-top:\s*1px solid rgb\(var\(--nc-text-rgb\)\)[^}]*border-bottom:\s*3px double rgb\(var\(--nc-text-rgb\)\)/);
  });

  it('la lista de auditorías usa las etiquetas del diseño y conserva los textos de estado y riesgo', () => {
    const page = read('app', 'dashboard', 'audits', 'page.tsx');
    expect(page).toContain("import { StatusTag, RiskTag } from '@/components/brand/NcTags'");
    expect(page).toContain('<StatusTag tone={auditStatusTone(audit.status)} icon={StatusIcon}>');
    expect(page).toContain('{st.label}');
    expect(page).toContain('<RiskTag level={audit.riskLevel as string}>');
    expect(page).toContain('{risk.label}');
    // los textos de cada estado y nivel siguen siendo los mismos
    for (const label of ['Planificación', 'En Progreso', 'En Revisión', 'Cerrada', 'Cancelada', 'Crítico', 'Alto', 'Medio', 'Bajo', 'Mínimo']) {
      expect(page).toContain(`label: '${label}'`);
    }
  });

  it('la lista de hallazgos usa barras de riesgo y etiqueta de estado, con la misma abreviatura y el mismo texto', () => {
    const page = read('app', 'dashboard', 'findings', 'page.tsx');
    expect(page).toContain('<RiskBars level={finding.severity} />');
    expect(page).toContain('{sev.label.slice(0, 3).toUpperCase()}');
    expect(page).toContain('<FindingStatusTag status={finding.status} label={st.label} />');
    expect(page).toContain('↩ Recurrente');
  });

  it('las etiquetas son neutras (borde de línea, 2 px) y los tonos salen de los tokens de marca', () => {
    const tags = read('components', 'brand', 'NcTags.tsx');
    expect(tags).toContain('rounded-nc border border-nc-line');
    expect(tags).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(tags).toContain('aria-hidden="true"');
  });
});

describe('retiro del azul `primary` (fase 4)', () => {
  const PRIMARY_CLASS = /\b(?:bg|text|border|ring|from|to|via|fill|stroke|outline|divide|accent|decoration|caret|shadow|placeholder)-primary(?:-(?:light|\d{2,3}))?(?:\/\d+)?\b/;

  it('ninguna pantalla ni componente usa clases de la paleta primary (que ya no existe)', () => {
    const left: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) { walk(full); continue; }
        if (!/\.(tsx?|css)$/.test(name) || /\.spec\.tsx?$/.test(name)) continue;
        if (PRIMARY_CLASS.test(readFileSync(full, 'utf-8'))) left.push(full.slice(SRC.length + 1));
      }
    };
    walk(SRC);
    expect(left).toEqual([]);
  });

  it('la prueba detecta lo que debe detectar (control negativo)', () => {
    for (const s of ['bg-primary', 'hover:bg-primary-light', 'text-primary-600', 'ring-primary/50', 'outline-primary']) expect(PRIMARY_CLASS.test(s)).toBe(true);
    for (const s of ['primaryButton', 'bg-nc-accent', 'primary ?', 'isPrimary']) expect(PRIMARY_CLASS.test(s)).toBe(false);
  });

  it('la página de precios usa el puente y los colores de la marca', () => {
    expect(read('components', 'pricing', 'PricingChrome.tsx')).toContain('nc-bridge flex min-h-screen');
    expect(read('components', 'pricing', 'PricingCatalog.tsx')).toContain('bg-nc-accent');
  });
});
