import { NC_DARK, NC_LIGHT } from './brand/tokens';

/**
 * Selector de tema claro / oscuro / según el sistema (plan docs/modo-oscuro-plan.md, fase 4).
 *
 * - El interruptor `NEXT_PUBLIC_DARK_MODE=true` (se hornea en el build) enciende todo. Apagado: no hay selector y `<html>` sigue fijo en `data-theme="light"`.
 * - La elección vive en el navegador (`localStorage`). Sin cookie: un script en línea al inicio de `<head>` fija `data-theme` ANTES del primer pintado, así que no hay
 *   parpadeo y las páginas no pasan a ser dinámicas (una cookie obligaría a leerla en el servidor).
 * - «Según el sistema» = sin atributo `data-theme`: entonces mandan las reglas `@media (prefers-color-scheme: dark)` de `globals.css` y `nc-bridge.css`.
 * - Quien nunca eligió ve el tema OSCURO (decisión del usuario, 2026-11-29: reemplaza la decisión 1 del plan, que era el claro). Quien elige otro lo conserva.
 */
export type ThemeChoice = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_CHOICES: readonly ThemeChoice[] = ['light', 'dark', 'system'];
export const THEME_STORAGE_KEY = 'nc-theme';
export const DEFAULT_THEME_CHOICE: ThemeChoice = 'dark';
export const THEME_LABELS: Readonly<Record<ThemeChoice, string>> = { light: 'Claro', dark: 'Oscuro', system: 'Según el sistema' };
/** Color de la barra del navegador en móviles (`<meta name="theme-color">`): el fondo de cada tema. */
export const THEME_COLOR: Readonly<Record<ResolvedTheme, string>> = { light: NC_LIGHT.bg, dark: NC_DARK.bg };

export function isDarkModeEnabled(value: string | undefined = process.env.NEXT_PUBLIC_DARK_MODE): boolean {
  return value === 'true';
}

export function parseThemeChoice(value: unknown): ThemeChoice {
  return value === 'light' || value === 'dark' || value === 'system' ? value : DEFAULT_THEME_CHOICE;
}

export function resolveTheme(choice: ThemeChoice, systemPrefersDark: boolean): ResolvedTheme {
  if (choice === 'system') return systemPrefersDark ? 'dark' : 'light';
  return choice;
}

/** Valor de `data-theme` para una elección; `null` = sin atributo (según el sistema). */
export function themeAttribute(choice: ThemeChoice): ResolvedTheme | null {
  return choice === 'system' ? null : choice;
}

export function readStoredTheme(storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): ThemeChoice {
  try { return parseThemeChoice(storage?.getItem(THEME_STORAGE_KEY)); } catch { return DEFAULT_THEME_CHOICE; }
}

export function storeTheme(choice: ThemeChoice, storage: Pick<Storage, 'setItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): void {
  try { storage?.setItem(THEME_STORAGE_KEY, choice); } catch { /* navegador sin almacenamiento: la elección vale solo en esta pestaña */ }
}

/** Aplica el tema al documento: atributo `data-theme` y color de la barra del navegador. */
export function applyTheme(choice: ThemeChoice, systemPrefersDark: boolean, doc: Document = document): ResolvedTheme {
  const root = doc.documentElement;
  const attr = themeAttribute(choice);
  if (attr) root.setAttribute('data-theme', attr); else root.removeAttribute('data-theme');
  const resolved = resolveTheme(choice, systemPrefersDark);
  let meta = doc.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) { meta = doc.createElement('meta'); meta.name = 'theme-color'; doc.head.appendChild(meta); }
  meta.content = THEME_COLOR[resolved];
  return resolved;
}

/**
 * Script en línea para `<head>` (ES5, sin dependencias): fija el tema antes del primer pintado. Misma lógica que `applyTheme`; una prueba ejecuta los dos
 * y comprueba que dan lo mismo.
 */
export function themeInitScript(): string {
  return `(function(){var d=document,r=d.documentElement,c='${DEFAULT_THEME_CHOICE}',dark=false;`
    + `try{c=localStorage.getItem('${THEME_STORAGE_KEY}')||c;}catch(e){}`
    + `try{dark=matchMedia('(prefers-color-scheme: dark)').matches;}catch(e){}`
    + `if(c!=='dark'&&c!=='light'&&c!=='system')c='${DEFAULT_THEME_CHOICE}';`
    + `if(c==='system')r.removeAttribute('data-theme');else r.setAttribute('data-theme',c);`
    + `var t=(c==='system'?dark:c==='dark')?'dark':'light',m=d.querySelector('meta[name="theme-color"]');`
    + `if(!m){m=d.createElement('meta');m.name='theme-color';d.head.appendChild(m);}`
    + `m.content=t==='dark'?'${THEME_COLOR.dark}':'${THEME_COLOR.light}';})();`;
}
