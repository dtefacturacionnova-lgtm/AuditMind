import { readFileSync } from 'fs';
import { join } from 'path';
import {
  DEFAULT_THEME_CHOICE, THEME_CHOICES, THEME_COLOR, THEME_STORAGE_KEY, applyTheme, isDarkModeEnabled, parseThemeChoice, readStoredTheme, resolveTheme,
  storeTheme, themeAttribute, themeInitScript, type ThemeChoice,
} from './theme';
import { NC_DARK, NC_LIGHT } from './brand/tokens';

/** Documento mínimo para ejecutar el script de <head> y applyTheme sin navegador (jest corre en node). */
function fakeDocument() {
  const attrs: Record<string, string> = {};
  const metas: Array<{ name: string; content: string }> = [];
  const doc = {
    documentElement: {
      setAttribute: (k: string, v: string) => { attrs[k] = v; },
      removeAttribute: (k: string) => { delete attrs[k]; },
      getAttribute: (k: string) => (k in attrs ? attrs[k] : null),
    },
    querySelector: (sel: string) => (sel === 'meta[name="theme-color"]' ? metas[0] ?? null : null),
    createElement: () => { const m = { name: '', content: '' }; return m; },
    head: { appendChild: (m: { name: string; content: string }) => { metas.push(m); } },
  };
  return { doc: doc as unknown as Document, attrs, metas };
}

function runScript(stored: string | null | 'throws', systemDark: boolean) {
  const { doc, attrs, metas } = fakeDocument();
  const localStorage = { getItem: () => { if (stored === 'throws') throw new Error('bloqueado'); return stored; } };
  const matchMedia = () => ({ matches: systemDark });
  new Function('document', 'localStorage', 'matchMedia', themeInitScript())(doc, localStorage, matchMedia);
  return { theme: attrs['data-theme'] ?? null, color: metas[0]?.content };
}

describe('elección de tema', () => {
  it('quien nunca eligió ve el oscuro (decisión del usuario, 2026-11-29); lo desconocido también', () => {
    expect(DEFAULT_THEME_CHOICE).toBe('dark');
    expect(parseThemeChoice(null)).toBe('dark');
    expect(parseThemeChoice('azul')).toBe('dark');
    expect(parseThemeChoice(undefined)).toBe('dark');
    for (const c of THEME_CHOICES) expect(parseThemeChoice(c)).toBe(c);
  });

  it('claro, oscuro y según el sistema; «sistema» sigue al sistema operativo y no lleva atributo', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(themeAttribute('light')).toBe('light');
    expect(themeAttribute('dark')).toBe('dark');
    expect(themeAttribute('system')).toBeNull();
  });

  it('el interruptor NEXT_PUBLIC_DARK_MODE solo se enciende con «true»', () => {
    expect(isDarkModeEnabled(undefined)).toBe(false);
    expect(isDarkModeEnabled('')).toBe(false);
    expect(isDarkModeEnabled('false')).toBe(false);
    expect(isDarkModeEnabled('1')).toBe(false);
    expect(isDarkModeEnabled('true')).toBe(true);
  });

  it('la elección se guarda y se lee; sin almacenamiento o con almacenamiento roto vuelve al oscuro (el predeterminado) sin lanzar', () => {
    const mem: Record<string, string> = {};
    const storage = { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; } };
    storeTheme('dark', storage);
    expect(mem[THEME_STORAGE_KEY]).toBe('dark');
    expect(readStoredTheme(storage)).toBe('dark');
    expect(readStoredTheme(undefined)).toBe('dark');
    expect(readStoredTheme({ getItem: () => { throw new Error('bloqueado'); } })).toBe('dark');
    storeTheme('light', storage);
    expect(readStoredTheme(storage)).toBe('light'); // quien eligió el claro lo conserva
    expect(() => storeTheme('dark', { setItem: () => { throw new Error('cuota'); } })).not.toThrow();
  });
});

describe('script de <head> (sin parpadeo)', () => {
  it('es ES5 sin dependencias: ni flechas, ni const/let, ni plantillas', () => {
    const script = themeInitScript();
    expect(script).not.toMatch(/=>|\bconst\b|\blet\b|`/);
    expect(() => new Function(script)).not.toThrow();
  });

  it('sin elección guardada fija el oscuro aunque el sistema sea claro; con «claro» el claro aunque el sistema sea oscuro', () => {
    expect(runScript(null, true)).toEqual({ theme: 'dark', color: THEME_COLOR.dark });
    expect(runScript(null, false)).toEqual({ theme: 'dark', color: THEME_COLOR.dark });
    expect(runScript('dark', false)).toEqual({ theme: 'dark', color: THEME_COLOR.dark });
    expect(runScript('light', true)).toEqual({ theme: 'light', color: THEME_COLOR.light });
  });

  it('«sistema» quita el atributo (mandan las reglas de prefers-color-scheme) y el color de la barra sigue al sistema', () => {
    expect(runScript('system', true)).toEqual({ theme: null, color: THEME_COLOR.dark });
    expect(runScript('system', false)).toEqual({ theme: null, color: THEME_COLOR.light });
  });

  it('un valor guardado inválido o un almacenamiento bloqueado dan el oscuro (el predeterminado)', () => {
    expect(runScript('azul', false).theme).toBe('dark');
    expect(runScript('throws', false).theme).toBe('dark');
  });

  it('da lo mismo que applyTheme para todas las combinaciones', () => {
    for (const choice of THEME_CHOICES as readonly ThemeChoice[]) {
      for (const systemDark of [true, false]) {
        const viaScript = runScript(choice, systemDark);
        const { doc, attrs, metas } = fakeDocument();
        applyTheme(choice, systemDark, doc);
        expect({ theme: attrs['data-theme'] ?? null, color: metas[0]?.content }).toEqual(viaScript);
      }
    }
  });

  it('el color de la barra es el fondo de cada tema del manual', () => {
    expect(THEME_COLOR).toEqual({ light: NC_LIGHT.bg, dark: NC_DARK.bg });
  });
});

describe('cableado', () => {
  const src = (...p: string[]) => readFileSync(join(__dirname, '..', ...p), 'utf-8');

  it('el layout raíz: con el interruptor apagado queda data-theme="light" fijo y sin script; encendido, sin atributo del servidor y con el script en <head>', () => {
    const layout = src('app', 'layout.tsx');
    expect(layout).toMatch(/darkMode \? \{ suppressHydrationWarning: true \} : \{ 'data-theme': 'light' \}/);
    expect(layout).toMatch(/\{darkMode && \(\s*<head>\s*<script dangerouslySetInnerHTML=\{\{ __html: themeInitScript\(\) \}\} \/>/);
    expect(layout).not.toMatch(/<html[^>]*data-theme="light"/); // ya no está fijo a secas
  });

  it('el proveedor de tema envuelve la aplicación y el selector está en el menú del usuario, antes de «Cerrar sesión»', () => {
    expect(src('components', 'providers.tsx')).toContain('<ThemeProvider>{children}</ThemeProvider>');
    const nav = src('components', 'layout', 'TopNav.tsx');
    expect(nav.indexOf('<ThemeSelector />')).toBeGreaterThan(0);
    expect(nav.indexOf('<ThemeSelector />')).toBeLessThan(nav.indexOf('Cerrar sesión'));
  });

  it('el selector no pinta nada con el interruptor apagado y es un grupo de opciones accesible (Claro, Oscuro, Según el sistema)', () => {
    const sel = src('components', 'theme', 'ThemeSelector.tsx');
    expect(sel).toMatch(/if \(!enabled\) return null;/);
    expect(sel).toContain('role="radiogroup"');
    expect(sel).toContain('role="radio"');
    expect(sel).toContain('aria-checked={on}');
  });

  it('al imprimir el papel va en claro: beforeprint pasa a claro y afterprint restaura la elección', () => {
    const prov = src('components', 'theme', 'ThemeProvider.tsx');
    expect(prov).toContain("window.addEventListener('beforeprint', before)");
    expect(prov).toContain("const before = () => applyTheme('light', false);");
    expect(prov).toContain("const after = () => applyTheme(choice, systemDark);");
    expect(prov).toContain("window.addEventListener('afterprint', after)");
  });

  it('el proveedor no toca el documento hasta leer lo guardado (evita pisar lo que fijó el script de <head>)', () => {
    const prov = src('components', 'theme', 'ThemeProvider.tsx');
    expect(prov).toMatch(/if \(enabled && ready\) applyTheme\(choice, systemDark\);/);
  });
});
