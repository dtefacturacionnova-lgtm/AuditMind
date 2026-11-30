/**
 * Identidad de marca Nova-AudiTech — valores de diseño (fuente única en código).
 *
 * Origen: canvas de Claude Design «Nova-AudiTech» (dirección «Cuaderno contable»), láminas S2 (paleta, contraste, tipo) y P1–P2 (pantallas).
 * Plan: docs/rediseno-identidad-nova-auditech-plan.md. Estos valores viven también como variables CSS `--nc-*` en `app/globals.css` y como colores
 * `nc-*` en `tailwind.config.ts`; `tokens.spec.ts` comprueba que los tres coinciden y que el contraste es el que el diseño declara.
 *
 * Sirven donde CSS no llega: gráficos (recharts), correos HTML, PDF/DOCX y pruebas.
 */

export const NC_TOKEN_KEYS = [
  'bg', 'panel', 'line', 'lineStrong', 'text', 'muted', 'accent', 'accentHover',
  'success', 'warning', 'danger', 'hover', 'pressed', 'onAccent',
] as const;

export type NcTokenKey = (typeof NC_TOKEN_KEYS)[number];
export type NcPalette = Record<NcTokenKey, string>;
export type NcTheme = 'light' | 'dark';

/** Oscuro: petróleo ajustado (matiz 190°). Es la base del diseño. */
export const NC_DARK: NcPalette = {
  bg: '#0B2A30',
  panel: '#103842',
  line: '#1E4A55',
  lineStrong: '#2C5E6B',
  text: '#E9E4D6',
  muted: '#93AAAD',
  accent: '#B8934A',
  accentHover: '#C9A55C',
  success: '#3FB68B',
  warning: '#F0702A',
  danger: '#E5484D',
  hover: '#15414D',
  pressed: '#1B4B58',
  onAccent: '#0B2A30',
};

/** Claro: hueso. El acento y los estados se oscurecen para pasar 4.5:1 sobre el fondo y el panel. */
export const NC_LIGHT: NcPalette = {
  bg: '#F6F3EC',
  panel: '#FFFFFF',
  line: '#D8D2C2',
  lineStrong: '#C9C3B2',
  text: '#0B0E14',
  muted: '#5A5F66',
  accent: '#8A6A1F',
  accentHover: '#7A5C16',
  success: '#1F7A58',
  warning: '#B24A12',
  danger: '#B8292E',
  hover: '#EEE9DC',
  pressed: '#E3DDCC',
  onAccent: '#FFFFFF',
};

export const NC_PALETTES: Record<NcTheme, NcPalette> = { light: NC_LIGHT, dark: NC_DARK };

/** `accentHover` → `--nc-accent-hover`. */
export function ncCssVarName(key: NcTokenKey): string {
  return `--nc-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
}

export const ncCssVar = (key: NcTokenKey): string => `var(${ncCssVarName(key)})`;

// ── Tipografía ──────────────────────────────────────────────────────────────────────────────────

export const NC_FONT = {
  /** Títulos y el nombre de la marca. */
  display: "'Space Grotesk', system-ui, sans-serif",
  /** Cuerpo y etiquetas. */
  body: "Inter, system-ui, sans-serif",
  /** Cifras (siempre tabulares) y referencias. */
  mono: "'JetBrains Mono', ui-monospace, monospace",
  /** Solo el eslogan del logo. */
  tagline: "'Playfair Display', Georgia, serif",
} as const;

/** Escala tipográfica del diseño (S2): tamaño y altura de línea en px. */
export const NC_TYPE_SCALE = {
  t1: { name: 'Título de pantalla', family: 'display', weight: 600, size: 24, line: 30 },
  t2: { name: 'Título de sección', family: 'display', weight: 600, size: 16, line: 22 },
  t3: { name: 'Cuerpo', family: 'body', weight: 400, size: 13.5, line: 20 },
  t4: { name: 'Cuerpo con énfasis', family: 'body', weight: 600, size: 13.5, line: 20 },
  t5: { name: 'Etiquetas y controles', family: 'body', weight: 500, size: 12, line: 16 },
  t6: { name: 'Cifra', family: 'mono', weight: 400, size: 12, line: 16 },
  t7: { name: 'Referencia', family: 'mono', weight: 500, size: 11, line: 14 },
  t8: { name: 'Pies y avisos', family: 'body', weight: 400, size: 10.5, line: 16 },
} as const;

/** Radio de esquina y alturas de control/fila (px). */
export const NC_SHAPE = {
  radius: 2,
  /** Botón principal e input. */
  control: 40,
  /** Botón secundario y filtros. */
  controlSm: 32,
  /** Fila de tabla: cómoda y compacta (uso diario del auditor). */
  rowComfortable: 40,
  rowCompact: 32,
} as const;

// ── Contraste (WCAG 2.x) ────────────────────────────────────────────────────────────────────────

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`Color hexadecimal inválido: ${hex}`);
  const n = parseInt(m[1], 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** Razón de contraste WCAG entre dos colores `#RRGGBB` (1 a 21). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

// ── Derivados: canales RGB y versiones suaves (fase 2: «puente de paleta») ──────────────────────────────────────

/** `#B8934A` → `184 147 74` (canales para `rgb(var(--x) / <alpha>)`, que permite las opacidades de Tailwind como `bg-white/70`). */
export function hexToChannels(hex: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`Color hexadecimal inválido: ${hex}`);
  const n = parseInt(m[1], 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

/** Mezcla `fg` sobre `bg` con opacidad `a` (0 a 1) y devuelve `#RRGGBB`. */
export function blend(fg: string, bg: string, a: number): string {
  const f = hexToChannels(fg).split(' ').map(Number);
  const b = hexToChannels(bg).split(' ').map(Number);
  const mix = f.map((c, i) => Math.round(c * a + b[i] * (1 - a)));
  return '#' + mix.map((c) => c.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** Opacidad de las tres versiones suaves de cada color (fondos de aviso, de seleccionado y de borde). */
export const NC_TINT_ALPHA = { t1: 0.08, t2: 0.15, t3: 0.28 } as const;

/**
 * Modo oscuro (plan `docs/modo-oscuro-plan.md`, fase 1): sobre el petróleo, los fondos suaves al 8 % casi no se distinguen entre colores, así que en
 * oscuro se suben. El claro no cambia.
 */
export const NC_TINT_ALPHA_DARK = { t1: 0.16, t2: 0.24, t3: 0.36 } as const;

/** Contraste mínimo que buscan las tintas de texto calculadas (un poco por encima de 4.5:1 para no quedar al límite por redondeo). */
export const NC_TEXT_MIN_CONTRAST = 4.6;

export const NC_TINTED = ['accent', 'success', 'warning', 'danger'] as const;
export type NcTinted = (typeof NC_TINTED)[number];

export const NC_DERIVED_KEYS = [
  'mutedSoft',
  'accentT1', 'accentT2', 'accentT3',
  'successT1', 'successT2', 'successT3',
  'warningT1', 'warningT2', 'warningT3',
  'dangerT1', 'dangerT2', 'dangerT3',
  'successInk', 'warningInk', 'dangerInk',
  'accentText', 'successText', 'warningText', 'dangerText',
  'mutedText',
] as const;
export type NcDerivedKey = (typeof NC_DERIVED_KEYS)[number];

/**
 * Colores que no existen en el diseño como tales pero que las pantallas necesitan: un gris atenuado para íconos y textos de apoyo y un fondo suave de
 * cada color de estado (mezcla del color sobre el panel). Se calculan de la paleta de cada tema, así que siguen al tema claro u oscuro.
 */
export function deriveTokens(p: NcPalette, theme: NcTheme = p === NC_DARK ? 'dark' : 'light'): Record<NcDerivedKey, string> {
  const alpha = theme === 'dark' ? NC_TINT_ALPHA_DARK : NC_TINT_ALPHA;
  const out = { mutedSoft: blend(p.muted, p.panel, 0.7) } as Record<NcDerivedKey, string>;
  for (const c of NC_TINTED) {
    out[`${c}T1` as NcDerivedKey] = blend(p[c], p.panel, alpha.t1);
    out[`${c}T2` as NcDerivedKey] = blend(p[c], p.panel, alpha.t2);
    out[`${c}T3` as NcDerivedKey] = blend(p[c], p.panel, alpha.t3);
  }
  // Texto en color (text-red-600, text-blue-600…). En claro es el color tal cual (ya pasa 4.5:1). En oscuro el rojo y el naranja de la marca no
  // llegan como texto sobre el panel, así que se mezclan con el texto principal lo justo para pasar sobre el fondo, el panel y los fondos suaves,
  // conservando el matiz lo más posible.
  for (const c of NC_TINTED) {
    let text = p[c];
    if (theme === 'dark') {
      const grounds = [p.bg, p.panel, out[`${c}T1` as NcDerivedKey], out[`${c}T2` as NcDerivedKey]];
      for (let a = 100; a >= 0; a -= 5) {
        const candidate = blend(p[c], p.text, a / 100);
        if (grounds.every((g) => contrastRatio(candidate, g) >= NC_TEXT_MIN_CONTRAST)) { text = candidate; break; }
      }
    }
    out[`${c}Text` as NcDerivedKey] = text;
  }
  // Texto tenue sobre cualquier fondo (text-gray-400/500…): en claro es el gris de apoyo tal cual; en oscuro se aclara hacia el texto principal lo justo para
  // pasar también sobre los fondos suaves de los cuatro colores (el gris de apoyo da 4.1:1 sobre el fondo suave del ocre).
  let mutedText = p.muted;
  if (theme === 'dark') {
    const grounds = [p.bg, p.panel, p.hover, ...NC_TINTED.flatMap((c) => [out[`${c}T1` as NcDerivedKey], out[`${c}T2` as NcDerivedKey]])];
    for (let a = 100; a >= 0; a -= 5) {
      const candidate = blend(p.muted, p.text, a / 100);
      if (grounds.every((g) => contrastRatio(candidate, g) >= NC_TEXT_MIN_CONTRAST)) { mutedText = candidate; break; }
    }
  }
  out.mutedText = mutedText;
  // Tinta de los textos fuertes sobre fondo suave (p. ej. text-emerald-700 sobre bg-emerald-50): el color de estado mezclado con el texto principal,
  // así queda más oscuro en el tema claro y más claro en el oscuro, y alcanza el contraste en los dos.
  for (const c of ['success', 'warning', 'danger'] as const) out[`${c}Ink` as NcDerivedKey] = blend(p[c], p.text, 0.2);
  return out;
}

export type NcAnyKey = NcTokenKey | NcDerivedKey;

/** `accentT1` → `--nc-accent-t1-rgb`; `bg` → `--nc-bg-rgb`. */
export function ncRgbVarName(key: NcAnyKey): string {
  return `${ncCssVarName(key as NcTokenKey)}-rgb`;
}
