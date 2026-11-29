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

// ─── Semáforo y mapa de calor (manual de marca 1.0, p. 11) ───────────────────────────────────────────────────────────────────────────────────────────
// Misma escala que la web (`apps/web/src/lib/brand/semaforo.ts`); `brand.spec.ts` comprueba que los valores coinciden. Relleno del color con texto en tinta
// oscura, ícono de barras (1 a 4) y texto: el color nunca va solo, y el amarillo nunca es texto.

export const SEM_ORDER = ['rojo', 'naranja', 'amarillo', 'verde', 'gris'] as const;
export type SemColor = (typeof SEM_ORDER)[number];

export const SEMAFORO: Readonly<Record<SemColor, string>> = {
  rojo: '#E5484D',
  naranja: '#F0702A',
  amarillo: '#F2C200',
  verde: '#3FB68B',
  gris: '#8A9496',
};

/** Tinta oscura del texto y del ícono sobre cualquier relleno del semáforo. */
export const SEMAFORO_INK = '#0B0E14';

export type RiskLevel = 'critico' | 'alto' | 'medio' | 'bajo' | 'sin-evaluar';

export const RISK_LEVELS: Readonly<Record<RiskLevel, { label: string; color: SemColor; bars: 0 | 1 | 2 | 3 | 4 }>> = {
  critico: { label: 'Crítico', color: 'rojo', bars: 4 },
  alto: { label: 'Alto', color: 'naranja', bars: 3 },
  medio: { label: 'Medio', color: 'amarillo', bars: 2 },
  bajo: { label: 'Bajo', color: 'verde', bars: 1 },
  'sin-evaluar': { label: 'Sin evaluar', color: 'gris', bars: 0 },
};

/** Cortes del mapa de calor: Bajo 1–4, Medio 5–9, Alto 10–19 (el manual da 10–16; el residual puede dar 17–19), Crítico 20 o más. */
export const HEAT_CUTS = { medio: 5, alto: 10, critico: 20 } as const;

export function riskLevelFromScore(score: number | null | undefined): RiskLevel {
  if (score === null || score === undefined || !Number.isFinite(score) || score <= 0) return 'sin-evaluar';
  if (score >= HEAT_CUTS.critico) return 'critico';
  if (score >= HEAT_CUTS.alto) return 'alto';
  if (score >= HEAT_CUTS.medio) return 'medio';
  return 'bajo';
}

/** Nivel a partir de las claves que ya usa el producto (severidad del hallazgo, nivel de riesgo en español o inglés). Lo desconocido es «sin evaluar». */
export function riskLevelFromKey(key: string | null | undefined): RiskLevel {
  switch ((key ?? '').toString().trim().toUpperCase().replace(/[\s-]+/g, '_')) {
    case 'CRITICAL': case 'CRITICO': case 'CRÍTICO': case 'CRITICA': case 'MUY_ALTO': case 'MUY_ALTA': return 'critico';
    case 'HIGH': case 'ALTO': case 'ALTA': return 'alto';
    case 'MEDIUM': case 'MEDIO': case 'MEDIA': case 'MODERATE': case 'MODERADO': return 'medio';
    case 'LOW': case 'BAJO': case 'BAJA': case 'MINIMAL': case 'MINIMO': case 'MÍNIMO': case 'MUY_BAJO': case 'MUY_BAJA': case 'INFORMATIONAL': case 'INFORMATIVO': return 'bajo';
    default: return 'sin-evaluar';
  }
}

/** Trazos de las cuatro barras (lienzo 16 × 16), igual que en la web. */
export const RISK_BAR_PATHS = ['M2.5 14v-3', 'M6.5 14v-6', 'M10.5 14v-9', 'M14.5 14v-12'] as const;

/** Las cuatro barras como SVG en línea, con `bars` encendidas en la tinta oscura y el resto a un cuarto de opacidad. Para informes y correos. */
export function riskBarsSvg(bars: number, sizePx = 12): string {
  const paths = RISK_BAR_PATHS.map((d, i) => `<path d="${d}" stroke-opacity="${i < bars ? 1 : 0.25}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="${sizePx}" height="${sizePx}" fill="none" stroke="${SEMAFORO_INK}" stroke-width="2.5" style="vertical-align:-1px">${paths}</svg>`;
}

/** Etiqueta de riesgo completa para un informe: relleno del color + barras + texto en tinta oscura, esquinas de 3 px, sin píldora. */
export function riskTagHtml(level: RiskLevel, label?: string): string {
  const info = RISK_LEVELS[level];
  const text = (label ?? info.label).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<span style="display:inline-block;padding:0.8mm 2.2mm;border-radius:3px;background:${SEMAFORO[info.color]};color:${SEMAFORO_INK};font-weight:600;font-size:8.5pt;line-height:1.2;white-space:nowrap">${riskBarsSvg(info.bars)} ${text}</span>`;
}

/** Chip de estado para un informe (sin barras): relleno del semáforo + texto en tinta oscura, esquinas de 3 px. */
export function semChipHtml(color: SemColor, label: string, fontPt = 7.5): string {
  const text = label.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<span style="display:inline-block;padding:0.6mm 2.2mm;border-radius:3px;background:${SEMAFORO[color]};color:${SEMAFORO_INK};font-size:${fontPt}pt;font-weight:600;line-height:1.2;white-space:nowrap">${text}</span>`;
}

// ─── Aviso de derechos (manual de marca 1.0, p. 12) ──────────────────────────────────────────────────────────────────────────────────────────────────

export const COPYRIGHT_OWNER = 'NovaTech Intelligent Systems, S.A. de C.V.';

/** Idéntico al de la web (`apps/web/src/lib/brand/copyright.ts`): completa en portada y última página, corta en el pie de cada página. Sin ®; el año sale de la fecha. */
export function copyrightText(variant: 'full' | 'short', year: number = new Date().getFullYear()): string {
  return variant === 'full'
    ? `© ${year} ${COPYRIGHT_OWNER} · Nova Criterio es una marca de NovaTech · Todos los derechos reservados`
    : `© ${year} ${COPYRIGHT_OWNER} · Todos los derechos reservados`;
}
