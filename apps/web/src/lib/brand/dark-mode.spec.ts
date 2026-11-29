import { readFileSync } from 'fs';
import { join } from 'path';
import { BRIDGED_PALETTES, DARK_INK_ON_FILL, bridgeCss, darkOverrides } from './palette-bridge';
import {
  NC_DARK, NC_LIGHT, NC_TEXT_MIN_CONTRAST, NC_TINT_ALPHA, NC_TINT_ALPHA_DARK, NC_TINTED, blend, contrastRatio, deriveTokens,
} from './tokens';

/**
 * Modo oscuro, fase 1 (docs/modo-oscuro-plan.md): correcciones de contraste que salen de la auditoría de la fase 0. Todas son solo del tema oscuro.
 */
const D = NC_DARK;
const dd = deriveTokens(NC_DARK);
const dl = deriveTokens(NC_LIGHT);

describe('tokens del modo oscuro', () => {
  it('en oscuro los fondos suaves son más fuertes; en claro siguen igual', () => {
    expect(NC_TINT_ALPHA).toEqual({ t1: 0.08, t2: 0.15, t3: 0.28 });
    expect(NC_TINT_ALPHA_DARK).toEqual({ t1: 0.16, t2: 0.24, t3: 0.36 });
    expect(dl.accentT1).toBe(blend(NC_LIGHT.accent, NC_LIGHT.panel, 0.08));
    expect(dd.accentT1).toBe(blend(D.accent, D.panel, 0.16));
  });

  it('los fondos suaves de cada color se distinguen entre sí en oscuro (al 8 % se confundían)', () => {
    const t1 = NC_TINTED.map((c) => dd[`${c}T1` as keyof typeof dd]);
    expect(new Set(t1).size).toBe(4);
  });

  it('el texto de color en oscuro pasa 4.5:1 sobre el fondo, el panel y sus fondos suaves; en claro es el color tal cual', () => {
    for (const c of NC_TINTED) {
      const text = dd[`${c}Text` as keyof typeof dd];
      for (const g of [D.bg, D.panel, dd[`${c}T1` as keyof typeof dd], dd[`${c}T2` as keyof typeof dd]]) {
        expect(contrastRatio(text, g)).toBeGreaterThanOrEqual(NC_TEXT_MIN_CONTRAST);
      }
      expect(dl[`${c}Text` as keyof typeof dl]).toBe(NC_LIGHT[c]);
    }
  });

  it('el texto de color conserva su matiz (no se vuelve hueso): rojo sigue más rojo que verde, etc.', () => {
    const red = parseInt(dd.dangerText.slice(1, 3), 16);
    const green = parseInt(dd.successText.slice(3, 5), 16);
    expect(red).toBeGreaterThan(parseInt(dd.dangerText.slice(3, 5), 16));
    expect(green).toBeGreaterThan(parseInt(dd.successText.slice(1, 3), 16));
  });

  it('el texto tenue en oscuro (muted) pasa 4.5:1 sobre el fondo, el panel y el gris 200 corregido (hover)', () => {
    for (const g of [D.bg, D.panel, D.hover]) expect(contrastRatio(D.muted, g)).toBeGreaterThanOrEqual(4.5);
  });

  it('el texto tenue «de texto» (text-gray-400/500) pasa 4.5:1 también sobre los fondos suaves de los cuatro colores; en claro es el gris de apoyo', () => {
    for (const g of [D.bg, D.panel, D.hover, ...NC_TINTED.flatMap((c) => [dd[`${c}T1` as keyof typeof dd], dd[`${c}T2` as keyof typeof dd]])]) {
      expect(contrastRatio(dd.mutedText, g)).toBeGreaterThanOrEqual(NC_TEXT_MIN_CONTRAST);
    }
    expect(dl.mutedText).toBe(NC_LIGHT.muted);
    expect(dd.mutedText).not.toBe(D.muted); // el gris de apoyo solo no alcanza sobre el fondo suave del ocre
  });

  it('la tinta sobre rellenos de color pasa 4.5:1 sobre el ocre, el verde, el naranja y el rojo del oscuro', () => {
    for (const c of ['accent', 'accentHover', 'success', 'warning', 'danger'] as const) {
      expect(contrastRatio(DARK_INK_ON_FILL, D[c])).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('reglas generadas del modo oscuro', () => {
  const css = bridgeCss();
  const dark = darkOverrides(":root[data-theme='dark']");

  it('van en el CSS generado para el oscuro elegido y para el oscuro del sistema; ninguna sin el prefijo del tema', () => {
    expect(css).toContain(dark);
    expect(css).toContain(darkOverrides(":root:not([data-theme='light'])", '  '));
    for (const line of dark.split('\n')) expect(line.startsWith(":root[data-theme='dark']")).toBe(true);
  });

  it('campos de formulario: fondo del panel y color heredado, sin ganarle a las clases (especificidad cero) y sin tocar casillas ni deslizadores', () => {
    expect(dark).toMatch(/:where\(input:not\(\[type=checkbox\]\):not\(\[type=radio\]\):not\(\[type=range\]\)[^{]*\{ background-color: rgb\(var\(--nc-panel-rgb\)\); color: inherit; \}/);
    expect(dark).toContain('color-scheme: dark');
  });

  it('el texto sin color propio toma el del tema (antes quedaba negro sobre el petróleo)', () => {
    expect(dark).toContain("body { color: rgb(var(--nc-text-rgb)); background-color: rgb(var(--nc-bg-rgb)); }");
  });

  it('textos tenues, textos de color y texto sobre rellenos', () => {
    expect(dark).toContain(':is(.text-gray-300, .text-gray-400, .text-gray-500, .text-slate-300, .text-slate-400, .text-slate-500) { color: rgb(var(--nc-muted-text-rgb)); }');
    expect(dark).toContain('.placeholder\\:text-gray-400');
    expect(dark).toMatch(/\.text-red-600[^{]*\{ color: rgb\(var\(--nc-danger-text-rgb\)\); \}/);
    expect(dark).toMatch(/\.text-blue-600[^{]*\{ color: rgb\(var\(--nc-accent-text-rgb\)\); \}/);
    expect(dark).toContain(':is(.text-nc-accent) { color: rgb(var(--nc-accent-text-rgb)); }'); // el ocre como texto directo (4.4:1 sobre el panel sin esta regla)
    expect(dark).toContain(`{ color: ${DARK_INK_ON_FILL}; }`);
    expect(dark).toMatch(/:is\([^)]*\.bg-nc-accent[^)]*\):is\([^)]*\.text-white/);
  });

  it('cubre todas las paletas de color del puente salvo los grises', () => {
    for (const pal of Object.keys(BRIDGED_PALETTES).filter((p) => !['gray', 'slate'].includes(p))) {
      expect(dark).toContain(`.text-${pal}-600`);
      expect(dark).toContain(`.bg-${pal}-600`);
    }
  });

  it('el CSS del repositorio es el generado (UPDATE_NC_BRIDGE=1 npx jest palette-bridge)', () => {
    expect(readFileSync(join(__dirname, '..', '..', 'app', 'nc-bridge.css'), 'utf-8').replace(/\r\n/g, '\n')).toBe(css);
  });

  it('el claro no cambia: el bloque de tokens del claro y el del marco no llevan ninguna regla del oscuro', () => {
    const light = css.slice(css.indexOf(":root, :root[data-theme='light']"), css.indexOf(":root[data-theme='dark']"));
    expect(light).not.toContain('color-scheme');
    expect(light).toContain(`--nc-accent-t1-rgb: ${blend(NC_LIGHT.accent, NC_LIGHT.panel, 0.08).slice(1).match(/../g)!.map((h) => parseInt(h, 16)).join(' ')};`);
  });
});
