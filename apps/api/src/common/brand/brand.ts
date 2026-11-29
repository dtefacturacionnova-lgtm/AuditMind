/**
 * Identidad de marca Nova Criterio para lo que sale del servidor: correos HTML y PDF (fase 3 del rediseño).
 *
 * La fuente de verdad es `apps/web/src/lib/brand/tokens.ts` (paleta CLARA: el papel y el correo son claros). Como la API es otra aplicación y no puede
 * importar el código de la web, los valores se repiten aquí y `brand.spec.ts` comprueba que siguen siendo idénticos a los de la web.
 * Plan: docs/rediseno-identidad-nova-criterio-plan.md (dirección «Cuaderno contable»).
 */

export const BRAND = {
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
  onAccent: '#FFFFFF',
} as const;

/** Radio de esquina del diseño (px). */
export const BRAND_RADIUS_PX = 2;

/**
 * Tipografías con alternativas. Un correo no puede cargar fuentes web y el Chromium del servidor no las tiene instaladas, así que en la práctica
 * se ven las del sistema; si algún día se instalan en el servidor, ya quedan nombradas aquí.
 */
export const BRAND_FONT = {
  display: "'Space Grotesk', 'Segoe UI', Helvetica, Arial, sans-serif",
  body: "Inter, 'Segoe UI', Helvetica, Arial, sans-serif",
  mono: "'JetBrains Mono', Consolas, 'Courier New', monospace",
} as const;

/** Mezcla `fg` sobre `bg` con opacidad `a` (0 a 1) y devuelve `#RRGGBB`. */
export function blend(fg: string, bg: string, a: number): string {
  const ch = (hex: string) => {
    const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
    if (!m) throw new Error(`Color hexadecimal inválido: ${hex}`);
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const f = ch(fg);
  const b = ch(bg);
  return '#' + f.map((c, i) => Math.round(c * a + b[i] * (1 - a)).toString(16).padStart(2, '0')).join('').toUpperCase();
}

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** Razón de contraste WCAG entre dos colores `#RRGGBB` (1 a 21). */
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
  };
  const [la, lb] = [lum(a), lum(b)];
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

export type BrandTone = 'danger' | 'warning' | 'accent' | 'success' | 'neutral';

/**
 * Colores de una etiqueta (fondo suave + texto + borde) para un tono. El texto es el color del estado oscurecido un 20 % hacia el texto, como en la web
 * (`successInk` y compañía), para que pase 4.5:1 sobre su propio fondo suave.
 */
export function brandTag(tone: BrandTone): { bg: string; fg: string; border: string } {
  const base = tone === 'neutral' ? BRAND.muted : BRAND[tone];
  return {
    bg: blend(base, BRAND.panel, 0.1),
    fg: blend(base, BRAND.text, 0.8),
    border: blend(base, BRAND.panel, 0.35),
  };
}

/** Gravedad de un hallazgo → tono. */
export const SEVERITY_TONE: Readonly<Record<string, BrandTone>> = {
  CRITICAL: 'danger',
  HIGH: 'warning',
  MEDIUM: 'accent',
  LOW: 'success',
  INFORMATIONAL: 'neutral',
};
