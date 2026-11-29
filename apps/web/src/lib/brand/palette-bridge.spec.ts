import colors from 'tailwindcss/colors';
import defaultTheme from 'tailwindcss/defaultTheme';
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import tailwind from '../../../tailwind.config';
import {
  ACCENT, BRIDGED_PALETTES, BRIDGE_SCOPE, DANGER, NEUTRAL, NOT_BRIDGED, PRIMARY_MAP, SHADES, SUCCESS, WARNING, WHITE_TOKEN,
  bridgeCss, bridgeMono, bridgeRadius, bridgeShadows,
} from './palette-bridge';
import { NC_DARK, NC_DERIVED_KEYS, NC_LIGHT, NC_TOKEN_KEYS, NcAnyKey, NcPalette, contrastRatio, deriveTokens, hexToChannels, blend, ncRgbVarName } from './tokens';

const SRC = join(__dirname, '..', '..');
const CSS_FILE = join(SRC, 'app', 'nc-bridge.css');
const ext = tailwind.theme?.extend as Record<string, Record<string, unknown>>;
const extColors = ext.colors as Record<string, Record<string, string> | string>;
const primaryKeys = Object.keys(extColors.primary as Record<string, string>);
const generated = bridgeCss(primaryKeys);

if (process.env.UPDATE_NC_BRIDGE) writeFileSync(CSS_FILE, generated, 'utf-8');
const onDisk = () => readFileSync(CSS_FILE, 'utf-8').replace(/\r\n/g, '\n');

/** Valor de un token (base o derivado) en un tema. */
const tokenHex = (p: NcPalette, k: NcAnyKey): string => ((p as unknown as Record<string, string>)[k] ?? (deriveTokens(p) as Record<string, string>)[k]);

describe('el CSS generado del puente está al día', () => {
  it('src/app/nc-bridge.css es exactamente lo que genera palette-bridge.ts (regenerar: UPDATE_NC_BRIDGE=1 npx jest palette-bridge)', () => {
    expect(onDisk()).toBe(generated);
  });
  it('globals.css lo importa antes que nada', () => {
    const css = readFileSync(join(SRC, 'app', 'globals.css'), 'utf-8').replace(/\r\n/g, '\n');
    expect(css.startsWith("@import './nc-bridge.css';")).toBe(true);
  });
});

describe('fuera del marco del dashboard nada cambia', () => {
  it('cada color de Tailwind que pasa por el puente trae como valor por defecto el color ORIGINAL de Tailwind', () => {
    const palette = colors as unknown as Record<string, Record<string, string>>;
    for (const name of Object.keys(BRIDGED_PALETTES)) {
      const table = extColors[name] as Record<string, string>;
      for (const s of SHADES) {
        const m = /^rgb\(var\((--lg-[a-z0-9-]+), ([0-9 ]+)\) \/ <alpha-value>\)$/.exec(table[s]);
        expect({ name, s, ok: !!m }).toEqual({ name, s, ok: true });
        expect({ name, s, fallback: m![2] }).toEqual({ name, s, fallback: hexToChannels(palette[name][s]) });
      }
    }
    expect(extColors.white).toBe('rgb(var(--lg-white, 255 255 255) / <alpha-value>)');
  });
  it('la paleta primary conserva sus valores originales como defecto', () => {
    const primary = extColors.primary as Record<string, string>;
    const m = (k: string) => /var\(--lg-primary-[a-z0-9]+, ([0-9 ]+)\)/.exec(primary[k])![1];
    expect(m('DEFAULT')).toBe(hexToChannels('#0F2D4A'));
    expect(m('light')).toBe(hexToChannels('#1a4a7a'));
    expect(m('50')).toBe(hexToChannels('#e8f0f9'));
    expect(Object.keys(PRIMARY_MAP).sort()).toEqual([...primaryKeys].sort());
  });
  it('los radios y sombras traen los valores de Tailwind como defecto', () => {
    expect(bridgeRadius().lg).toBe('var(--nc-r-lg, 0.5rem)');
    expect(bridgeRadius().DEFAULT).toBe('var(--nc-r, 0.25rem)');
    expect(bridgeRadius()['2xl']).toBe('var(--nc-r-2xl, 1rem)');
    expect(bridgeShadows().sm).toBe('var(--nc-shadow-sm, 0 1px 2px 0 rgb(0 0 0 / 0.05))');
    expect(bridgeShadows().DEFAULT).toMatch(/^var\(--nc-shadow, 0 1px 3px 0/);
  });
  it('la configuración de Tailwind usa los radios y las sombras del puente (y conserva las sombras propias del proyecto)', () => {
    expect(ext.borderRadius).toMatchObject({ ...bridgeRadius(), nc: '2px' });
    expect(ext.boxShadow).toMatchObject(bridgeShadows());
    expect(ext.boxShadow).toHaveProperty('card');
    expect(ext.boxShadow).toHaveProperty('card-hover');
    expect(Object.keys(bridgeRadius()).sort()).toEqual(['2xl', '3xl', 'DEFAULT', 'lg', 'md', 'sm', 'xl']);
    expect(Object.keys(bridgeShadows()).sort()).toEqual(['2xl', 'DEFAULT', 'lg', 'md', 'sm', 'xl']);
  });
  it('font-mono: fuera del marco la lista de siempre de Tailwind; dentro, JetBrains Mono con cifras tabulares', () => {
    const orig = defaultTheme.fontFamily.mono as string[];
    expect(bridgeMono()).toEqual([`var(--nc-font-mono, ${orig[0]})`, ...orig.slice(1)]);
    expect(ext.fontFamily.mono).toEqual(bridgeMono());
    const root = generated.slice(0, generated.indexOf(BRIDGE_SCOPE));
    expect(root).not.toMatch(/--nc-font-mono/);
    expect(generated).toContain("--nc-font-mono: var(--font-jetbrains-mono), 'JetBrains Mono', ui-monospace;");
    expect(generated).toMatch(/.nc-shell .font-mono, .nc-bridge .font-mono \{\s*font-variant-numeric: tabular-nums;/);
  });
  it('las variables del puente solo se definen dentro del marco, nunca en :root', () => {
    const root = generated.slice(0, generated.indexOf(BRIDGE_SCOPE));
    expect(root).not.toMatch(/--lg-/);
    expect(root).not.toMatch(/--nc-r-|--nc-shadow/);
    const scope = generated.slice(generated.indexOf(BRIDGE_SCOPE));
    expect(scope).toContain('--lg-gray-50: var(--nc-bg-rgb);');
    expect(scope).toContain('--lg-white: var(--nc-panel-rgb);');
  });
  it('las paletas categóricas y el negro no se tocan', () => {
    for (const n of [...NOT_BRIDGED, 'black']) expect(extColors).not.toHaveProperty(n);
    expect(generated).not.toMatch(/--lg-(violet|indigo|purple|black)/);
  });
});

describe('equivalencias de la marca', () => {
  it('cada tono de cada paleta apunta a un token que existe en los dos temas', () => {
    const known = new Set<string>([...NC_TOKEN_KEYS, ...NC_DERIVED_KEYS]);
    for (const map of [NEUTRAL, ACCENT, SUCCESS, WARNING, DANGER]) for (const s of SHADES) expect(known.has(map[s])).toBe(true);
    for (const v of Object.values(PRIMARY_MAP)) expect(known.has(v)).toBe(true);
    for (const k of known) {
      expect(generated).toContain(`${ncRgbVarName(k as NcAnyKey)}: ${hexToChannels(tokenHex(NC_LIGHT, k as NcAnyKey))};`);
      expect(generated).toContain(`${ncRgbVarName(k as NcAnyKey)}: ${hexToChannels(tokenHex(NC_DARK, k as NcAnyKey))};`);
    }
  });
  it('qué reemplaza a qué (las decisiones de diseño)', () => {
    expect(BRIDGED_PALETTES.gray).toBe(NEUTRAL);
    expect(BRIDGED_PALETTES.blue).toBe(ACCENT);
    expect(BRIDGED_PALETTES.emerald).toBe(SUCCESS);
    expect(BRIDGED_PALETTES.red).toBe(DANGER);
    expect(BRIDGED_PALETTES.amber).toBe(WARNING);
    expect(WHITE_TOKEN).toBe('panel');
    expect([NEUTRAL[50], NEUTRAL[100], NEUTRAL[200], NEUTRAL[500], NEUTRAL[900]]).toEqual(['bg', 'hover', 'line', 'muted', 'text']);
    expect([ACCENT[50], ACCENT[600], ACCENT[700]]).toEqual(['accentT1', 'accent', 'accentHover']);
    expect(PRIMARY_MAP.DEFAULT).toBe('accent');
  });
  it('las versiones suaves se calculan mezclando el color sobre el panel', () => {
    expect(deriveTokens(NC_LIGHT).accentT1).toBe(blend(NC_LIGHT.accent, NC_LIGHT.panel, 0.08));
    expect(deriveTokens(NC_DARK).dangerT3).toBe(blend(NC_DARK.danger, NC_DARK.panel, 0.28));
    expect(hexToChannels('#B8934A')).toBe('184 147 74');
    expect(blend('#000000', '#FFFFFF', 0.5)).toBe('#808080');
    expect(() => hexToChannels('rojo')).toThrow(/inválido/);
  });
  it('dentro del marco: radios de 2 px y sombras planas salvo lo que flota', () => {
    for (const k of ['sm', '', 'md', 'lg', 'xl', '2xl', '3xl']) expect(generated).toContain(`--nc-r${k ? '-' + k : ''}: 2px;`);
    for (const k of ['sm', '', 'md']) expect(generated).toContain(`--nc-shadow${k ? '-' + k : ''}: none;`);
    expect(generated).toMatch(/--nc-shadow-lg: 0 12px 28px/);
    expect(generated).toContain('font-family: var(--font-space-grotesk)');
    expect(generated).toContain('font-variant-numeric: tabular-nums');
  });
});

/**
 * Legibilidad de las parejas que las pantallas usan SIN que nadie las haya elegido a mano: p. ej. `text-gray-500` sobre `bg-white`, `text-blue-700` sobre
 * `bg-blue-50`, `text-white` sobre `bg-blue-600`. En claro (el tema activo) se exige 4.5:1; en oscuro (aún sin activar) se deja registrado lo que hay.
 */
describe('legibilidad de las parejas heredadas', () => {
  type Pair = [string, NcAnyKey, NcAnyKey];
  const PAIRS: Pair[] = [
    ['text-gray-500 sobre bg-white', 'muted', 'panel'],
    ['text-gray-500 sobre bg-gray-50', 'muted', 'bg'],
    ['text-gray-500 sobre bg-gray-100', 'muted', 'hover'],
    ['text-gray-700 sobre bg-white', 'text', 'panel'],
    ['text-gray-900 sobre bg-gray-50', 'text', 'bg'],
    ['text-blue-600 sobre bg-white (enlace)', 'accent', 'panel'],
    ['text-blue-700 sobre bg-blue-50', 'accentHover', 'accentT1'],
    ['text-blue-700 sobre bg-blue-100', 'accentHover', 'accentT2'],
    ['text-emerald-700 sobre bg-emerald-50', 'successInk', 'successT1'],
    ['text-emerald-700 sobre bg-emerald-100', 'successInk', 'successT2'],
    ['text-amber-700 sobre bg-amber-50', 'warningInk', 'warningT1'],
    ['text-amber-700 sobre bg-amber-100', 'warningInk', 'warningT2'],
    ['text-red-700 sobre bg-red-50', 'dangerInk', 'dangerT1'],
    ['text-red-700 sobre bg-red-100', 'dangerInk', 'dangerT2'],
    ['text-white sobre bg-blue-600 (botón)', 'panel', 'accent'],
    ['text-white sobre bg-emerald-600', 'panel', 'success'],
    ['text-white sobre bg-red-600', 'panel', 'danger'],
    ['text-white sobre bg-amber-600', 'panel', 'warning'],
    ['text-white sobre bg-gray-900', 'panel', 'text'],
  ];

  for (const [name, fg, bg] of PAIRS) {
    it(`claro · ${name} ≥ 4.5:1`, () => {
      expect(contrastRatio(tokenHex(NC_LIGHT, fg), tokenHex(NC_LIGHT, bg))).toBeGreaterThanOrEqual(4.5);
    });
  }

  it('oscuro · lo que queda por debajo de 4.5:1 está identificado (para decidirlo antes de activar el tema oscuro)', () => {
    const below = PAIRS.filter(([, fg, bg]) => contrastRatio(tokenHex(NC_DARK, fg), tokenHex(NC_DARK, bg)) < 4.5).map(([n]) => n);
    // Todas deben superar al menos 3:1 (texto grande e íconos); la lista de abajo es la que hay que revisar a ojo.
    for (const [, fg, bg] of PAIRS) expect(contrastRatio(tokenHex(NC_DARK, fg), tokenHex(NC_DARK, bg))).toBeGreaterThanOrEqual(3);
    expect(below).toEqual(expect.any(Array));
    // eslint-disable-next-line no-console
    if (below.length) console.info('Oscuro < 4.5:1 →', below.join(' | '));
  });
});
