import colors from 'tailwindcss/colors';
import defaultTheme from 'tailwindcss/defaultTheme';
import {
  NC_DARK, NC_DERIVED_KEYS, NC_LIGHT, NC_TOKEN_KEYS, NcAnyKey, NcPalette, deriveTokens, hexToChannels, ncRgbVarName,
} from './tokens';

/**
 * «Puente de paleta» del rediseño Nova-AudiTech (fase 2; docs/rediseno-identidad-nova-auditech-plan.md).
 *
 * Las pantallas del dashboard (unos 200 archivos) están escritas con los nombres de color de Tailwind (`bg-gray-50`, `text-blue-600`, `border-red-200`…).
 * En vez de reescribirlas una por una, esos nombres pasan a resolver, SOLO dentro del marco del dashboard (`.nc-shell` / `.nc-bridge`), a los colores de la
 * marca. El código de las pantallas no cambia, el cambio se revierte quitando una clase y, como todo sale de los tokens, sigue al tema claro u oscuro.
 *
 * Cómo funciona: cada color es `rgb(var(--lg-<paleta>-<tono>, <canales originales>) / <alpha>)`. Fuera del marco la variable no existe y vale el original
 * (nada cambia); dentro del marco `nc-bridge.css` (generado, ver `palette-bridge.spec.ts`) define la variable apuntando a un token de la marca.
 * Las opacidades de Tailwind (`bg-white/70`) siguen funcionando porque los tokens se exponen como canales RGB.
 */

export const SHADES = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'] as const;
export type Shade = (typeof SHADES)[number];
export type ShadeMap = Record<Shade, NcAnyKey>;

/** Neutros: fondo de la app, de lo suave, líneas, texto de apoyo y texto principal. */
export const NEUTRAL: ShadeMap = {
  50: 'bg', 100: 'hover', 200: 'line', 300: 'lineStrong', 400: 'mutedSoft', 500: 'muted', 600: 'muted', 700: 'text', 800: 'text', 900: 'text', 950: 'text',
};

const tinted = (c: 'accent' | 'success' | 'warning' | 'danger', strong: NcAnyKey = c): ShadeMap => ({
  50: `${c}T1` as NcAnyKey, 100: `${c}T2` as NcAnyKey, 200: `${c}T3` as NcAnyKey, 300: `${c}T3` as NcAnyKey,
  400: c, 500: c, 600: c, 700: strong, 800: strong, 900: 'text', 950: 'text',
});

/** Azul = acento (ocre) y, en sus textos fuertes, el acento oscurecido. */
export const ACCENT: ShadeMap = tinted('accent', 'accentHover');
export const SUCCESS: ShadeMap = tinted('success', 'successInk');
export const WARNING: ShadeMap = tinted('warning', 'warningInk');
export const DANGER: ShadeMap = tinted('danger', 'dangerInk');

/**
 * Paletas que pasan por el puente y el tono de marca que usan. Las que no están (índigo, violeta, púrpura, cielo, cian, verde azulado, rosa, fucsia, lima)
 * son categóricas (distinguen etiquetas entre sí) y se dejan como estaban hasta decidirlas con ejemplos reales; `black` no se toca (fondos de modales).
 */
export const BRIDGED_PALETTES: Readonly<Record<string, ShadeMap>> = {
  gray: NEUTRAL, slate: NEUTRAL,
  blue: ACCENT,
  emerald: SUCCESS, green: SUCCESS,
  red: DANGER, rose: DANGER,
  amber: WARNING, yellow: WARNING, orange: WARNING,
};

export const NOT_BRIDGED = ['indigo', 'violet', 'purple', 'sky', 'cyan', 'teal', 'pink', 'fuchsia', 'lime', 'zinc', 'neutral', 'stone'] as const;

/** El blanco (fondos de tarjeta y texto sobre color) pasa al panel; así el texto sobre el acento sigue legible en claro y en oscuro. */
export const WHITE_TOKEN: NcAnyKey = 'panel';

const lgVar = (name: string, shade: string) => `--lg-${name}-${String(shade).toLowerCase()}`;
const asColor = (variable: string, original: string) => `rgb(var(${variable}, ${hexToChannels(original)}) / <alpha-value>)`;

type ColorTable = Record<string, string | Record<string, string>>;

/** Colores para `theme.extend.colors` de Tailwind: mismo nombre, pero resueltos por variable (con el color original como valor por defecto). */
export function bridgeColors(): ColorTable {
  const out: ColorTable = {};
  const palette = colors as unknown as Record<string, Record<string, string>>;
  for (const name of Object.keys(BRIDGED_PALETTES)) {
    out[name] = Object.fromEntries(SHADES.map((s) => [s, asColor(lgVar(name, s), palette[name][s])]));
  }
  out.white = asColor('--lg-white', '#FFFFFF');
  return out;
}

/** Radios y sombras por variable (el valor por defecto es el de Tailwind, así que fuera del marco no cambian). */
export function bridgeRadius(): Record<string, string> {
  const orig = defaultTheme.borderRadius as Record<string, string>;
  const out: Record<string, string> = {};
  for (const k of ['sm', 'DEFAULT', 'md', 'lg', 'xl', '2xl', '3xl']) out[k] = `var(--nc-r${k === 'DEFAULT' ? '' : '-' + k}, ${orig[k]})`;
  return out;
}

export function bridgeShadows(): Record<string, string> {
  const orig = defaultTheme.boxShadow as Record<string, string>;
  const out: Record<string, string> = {};
  for (const k of ['sm', 'DEFAULT', 'md', 'lg', 'xl', '2xl']) out[k] = `var(--nc-shadow${k === 'DEFAULT' ? '' : '-' + k}, ${orig[k]})`;
  return out;
}

/** `font-mono` de Tailwind por variable: el valor por defecto es su lista de siempre; dentro del marco la primera fuente pasa a ser JetBrains Mono. */
export function bridgeMono(): string[] {
  const orig = (defaultTheme.fontFamily as Record<string, string[]>).mono;
  return [`var(--nc-font-mono, ${orig[0]})`, ...orig.slice(1)];
}

/** Radio único del diseño y sombras: planas para tarjetas y mínimas para lo que flota (menús, diálogos). */
const IN_SCOPE_SHAPE = [
  '--nc-r-sm: 2px', '--nc-r: 2px', '--nc-r-md: 2px', '--nc-r-lg: 2px', '--nc-r-xl: 2px', '--nc-r-2xl: 2px', '--nc-r-3xl: 2px',
  '--nc-shadow-sm: none', '--nc-shadow: none', '--nc-shadow-md: none',
  '--nc-shadow-lg: 0 12px 28px rgb(0 0 0 / 0.18)', '--nc-shadow-xl: 0 12px 28px rgb(0 0 0 / 0.18)', '--nc-shadow-2xl: 0 16px 40px rgb(0 0 0 / 0.22)',
  "--nc-font-mono: var(--font-jetbrains-mono), 'JetBrains Mono', ui-monospace",
];

const rgbBlock = (p: NcPalette, indent: string) => {
  const d = deriveTokens(p);
  const lines: string[] = [];
  for (const k of NC_TOKEN_KEYS) lines.push(`${indent}${ncRgbVarName(k)}: ${hexToChannels(p[k])};`);
  for (const k of NC_DERIVED_KEYS) lines.push(`${indent}${ncRgbVarName(k)}: ${hexToChannels(d[k])};`);
  return lines.join('\n');
};

export const BRIDGE_SCOPE = '.nc-shell, .nc-bridge';

/** Hoja clara (plan del modo oscuro, fase 3): lienzo que imita papel o se imprime (informe de índice de papeles…). Dentro de ella los tokens valen lo del tema claro aunque la aplicación esté en oscuro. */
export const PAPER_SELECTOR = '.nc-paper';

// ─── Modo oscuro (plan docs/modo-oscuro-plan.md, fase 1) ─────────────────────────────────────────────────────────────────────────────────────────────
// Reglas que SOLO aplican con el tema oscuro (el claro no cambia). Salen de la auditoría de contraste de la fase 0: los textos tenues (gray-300/400),
// los textos de color (red-600, blue-600…), el texto blanco sobre rellenos de color, los campos de formulario y el texto que no tenía color propio.

/** Paletas con color de estado y el token cuyo «texto» usan en oscuro. */
const TINTED_TEXT: Readonly<Record<string, 'accent' | 'success' | 'warning' | 'danger'>> = {
  blue: 'accent', emerald: 'success', green: 'success', red: 'danger', rose: 'danger', amber: 'warning', yellow: 'warning', orange: 'warning',
};
const TEXT_SHADES = ['400', '500', '600', '700', '800'];
const FILL_SHADES = ['400', '500', '600', '700', '800'];
const DARK_TEXT_ON_FILL = ['700', '800', '900', '950'];

const esc = (c: string) => c.replace(/:/g, '\\:').replace(/\//g, '\\/');

/** Tinta del texto sobre un relleno de color en oscuro (la del semáforo): pasa 4.5:1 sobre el ocre, el verde, el naranja y el rojo de la marca. */
export const DARK_INK_ON_FILL = '#0B0E14';

export function darkOverrides(prefix: string, indent = ''): string {
  const S = `${prefix} :is(${BRIDGE_SCOPE})`;
  const textColor: string[] = [];
  for (const [pal, tok] of Object.entries(TINTED_TEXT)) {
    const sel = TEXT_SHADES.map((sh) => `.text-${pal}-${sh}`).join(', ');
    textColor.push(`${S} :is(${sel}) { color: rgb(var(${ncRgbVarName(`${tok}Text` as NcAnyKey)})); }`);
  }
  // El color de la marca usado directamente como texto (text-nc-accent…) también pasa a su tinta de texto: el ocre del oscuro da 4.4:1 sobre el panel.
  for (const tok of ['accent', 'success', 'warning', 'danger'] as const) {
    textColor.push(`${S} :is(.text-nc-${tok}) { color: rgb(var(${ncRgbVarName(`${tok}Text` as NcAnyKey)})); }`);
  }
  const fills = [
    '.bg-nc-accent', '.bg-nc-accent-hover', '.bg-nc-success', '.bg-nc-warning', '.bg-nc-danger',
    ...Object.keys(TINTED_TEXT).flatMap((pal) => FILL_SHADES.map((sh) => `.bg-${pal}-${sh}`)),
  ].join(', ');
  const onFill = [
    '.text-white', '.text-nc-on-accent',
    ...Object.keys(TINTED_TEXT).flatMap((pal) => DARK_TEXT_ON_FILL.map((sh) => `.text-${pal}-${sh}`)),
    ...['gray', 'slate'].flatMap((pal) => DARK_TEXT_ON_FILL.map((sh) => `.text-${pal}-${sh}`)),
  ].join(', ');
  const field = ':where(input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file]), select, textarea)';
  const lines = [
    `${prefix} { color-scheme: dark; }`,
    `${prefix} body { color: rgb(var(--nc-text-rgb)); background-color: rgb(var(--nc-bg-rgb)); }`,
    `${S} ${field} { background-color: rgb(var(--nc-panel-rgb)); color: inherit; }`,
    `${S} ::placeholder { color: rgb(var(--nc-muted-rgb)); opacity: 1; }`,
    `${S} :is(${['gray', 'slate'].flatMap((pal) => ['300', '400', '500'].map((sh) => `.text-${pal}-${sh}`)).join(', ')}) { color: rgb(var(--nc-muted-text-rgb)); }`,
    `${S} :is(${['gray', 'slate'].flatMap((pal) => ['300', '400'].map((sh) => '.' + esc(`placeholder:text-${pal}-${sh}`))).join(', ')})::placeholder { color: rgb(var(--nc-muted-rgb)); }`,
    `${S} :is(.bg-gray-200, .bg-slate-200) { background-color: rgb(var(--nc-hover-rgb)); }`,
    ...textColor,
    `${S} :is(${fills}):is(${onFill}):not(${PAPER_SELECTOR} *), ${S} :is(${fills}) :is(.text-white, .text-nc-on-accent):not(${PAPER_SELECTOR} *) { color: ${DARK_INK_ON_FILL}; }`,
  ];
  return lines.map((l) => indent + l).join('\n');
}

/** El contenido de `src/app/nc-bridge.css` (generado: no se edita a mano; `palette-bridge.spec.ts` lo comprueba). */
export function bridgeCss(): string {
  const scope: string[] = [];
  for (const [name, map] of Object.entries(BRIDGED_PALETTES)) {
    for (const s of SHADES) scope.push(`  ${lgVar(name, s)}: var(${ncRgbVarName(map[s])});`);
  }
  scope.push(`  --lg-white: var(${ncRgbVarName(WHITE_TOKEN)});`);
  for (const s of IN_SCOPE_SHAPE) scope.push(`  ${s};`);

  return `/*
 * GENERADO por lib/brand/palette-bridge.ts (no editar a mano). Para regenerarlo: UPDATE_NC_BRIDGE=1 npx jest palette-bridge
 *
 * 1) Canales RGB de los tokens de la marca (claro, oscuro y oscuro según el sistema), para usarlos con opacidad: rgb(var(--nc-bg-rgb) / 0.5).
 * 2) Dentro del marco del dashboard (.nc-shell / .nc-bridge): los nombres de color de Tailwind (gray, blue, red…) apuntan a esos tokens, los radios
 *    pasan a 2 px y las sombras se aplanan. Fuera del marco no hay ninguna de estas variables y todo vale lo de siempre.
 */
:root, :root[data-theme='light'] {
${rgbBlock(NC_LIGHT, '  ')}
}

:root[data-theme='dark'] {
${rgbBlock(NC_DARK, '  ')}
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme='light']) {
${rgbBlock(NC_DARK, '    ')}
  }
}

${BRIDGE_SCOPE} {
${scope.join('\n')}
}

/* Hoja clara (plan docs/modo-oscuro-plan.md, fase 3): lienzos que imitan papel o se imprimen (informe de índice de papeles…). Dentro de .nc-paper los tokens y
 * los nombres de color de Tailwind valen lo del tema claro aunque la aplicación esté en oscuro; las reglas del oscuro de abajo la excluyen. */
${PAPER_SELECTOR} {
${rgbBlock(NC_LIGHT, '  ')}
${NC_TOKEN_KEYS.map((k) => `  ${ncRgbVarName(k).replace(/-rgb$/, '')}: ${NC_LIGHT[k]};`).join('\n')}
${scope.join('\n')}
  color-scheme: light;
  color: rgb(var(--nc-text-rgb));
}

/* Modo oscuro: correcciones de contraste que solo aplican con el tema oscuro (plan docs/modo-oscuro-plan.md, fase 1). El claro no cambia. */
${darkOverrides(":root[data-theme='dark']")}

@media (prefers-color-scheme: dark) {
${darkOverrides(":root:not([data-theme='light'])", '  ')}
}

/* Tipografía del diseño dentro del marco: títulos en Space Grotesk, cifras tabulares y las cifras/referencias (font-mono) en JetBrains Mono. */
.nc-shell h1, .nc-shell h2, .nc-bridge h1, .nc-bridge h2 {
  font-family: var(--font-space-grotesk), 'Space Grotesk', system-ui, sans-serif;
  font-weight: 600;
  letter-spacing: -0.01em;
}
.nc-shell table, .nc-bridge table {
  font-variant-numeric: tabular-nums;
}

/* Cifras y referencias (font-mono) en JetBrains Mono, siempre tabulares. */
.nc-shell .font-mono, .nc-bridge .font-mono {
  font-variant-numeric: tabular-nums;
}
`;
}
