import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import tailwindConfig from '../../../tailwind.config';
import {
  HEAT_CUTS, RISK_BAR_PATHS, RISK_LEVELS, RISK_LEVEL_ORDER, SEMAFORO, SEMAFORO_INK, SEM_FILL_CLASS, SEM_ORDER,
  heatScore, riskLevelFromKey, riskLevelFromScore, semToneClass,
} from './semaforo';

const SRC = join(__dirname, '..', '..');

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255);
}
const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe('semáforo del manual de marca (p. 11)', () => {
  it('los cinco colores y su orden fijo: rojo, naranja, amarillo, verde, gris', () => {
    expect(SEM_ORDER).toEqual(['rojo', 'naranja', 'amarillo', 'verde', 'gris']);
    expect(SEMAFORO).toEqual({ rojo: '#E5484D', naranja: '#F0702A', amarillo: '#F2C200', verde: '#3FB68B', gris: '#8A9496' });
    expect(SEMAFORO_INK).toBe('#0B0E14');
  });

  it('el texto en tinta oscura pasa 4.5:1 sobre cada relleno', () => {
    for (const c of SEM_ORDER) expect(contrast(SEMAFORO_INK, SEMAFORO[c])).toBeGreaterThanOrEqual(4.5);
  });

  it('el amarillo nunca es texto: no hay clase de texto del semáforo, solo relleno con tinta oscura', () => {
    for (const c of SEM_ORDER) expect(SEM_FILL_CLASS[c]).toBe(`bg-sem-${c} text-sem-ink`);
    const cfg = (tailwindConfig as unknown as { theme: { extend: { colors: { sem: Record<string, string> } } } }).theme.extend.colors.sem;
    expect(cfg.ink).toBe('#0B0E14');
    expect(cfg.amarillo).toBe('#F2C200');
    const walk = (d: string, out: string[] = []) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p, out);
        else if (/\.tsx?$/.test(f) && !f.endsWith('.spec.ts')) out.push(p);
      }
      return out;
    };
    for (const f of walk(SRC)) expect(readFileSync(f, 'utf-8')).not.toMatch(/text-sem-(rojo|naranja|amarillo|verde|gris)/);
  });

  it('el ocre y el coral no son semáforo', () => {
    const all = Object.values(SEMAFORO).join(' ').toUpperCase();
    expect(all).not.toContain('8A6A1F');
    expect(all).not.toContain('B8934A');
    expect(all).not.toContain('FF5A36');
  });

  it('Tailwind escanea el archivo con las clases del semáforo', () => {
    const content = (tailwindConfig as { content: string[] }).content;
    expect(content).toContain('./src/lib/brand/semaforo.ts');
  });
});

describe('riesgo en cuatro niveles', () => {
  it('Crítico 4 barras rojo, Alto 3 naranja, Medio 2 amarillo, Bajo 1 verde, sin evaluar gris', () => {
    expect(RISK_LEVELS.critico).toEqual({ label: 'Crítico', color: 'rojo', bars: 4 });
    expect(RISK_LEVELS.alto).toEqual({ label: 'Alto', color: 'naranja', bars: 3 });
    expect(RISK_LEVELS.medio).toEqual({ label: 'Medio', color: 'amarillo', bars: 2 });
    expect(RISK_LEVELS.bajo).toEqual({ label: 'Bajo', color: 'verde', bars: 1 });
    expect(RISK_LEVELS['sin-evaluar']).toEqual({ label: 'Sin evaluar', color: 'gris', bars: 0 });
    expect(RISK_LEVEL_ORDER).toEqual(['critico', 'alto', 'medio', 'bajo']);
  });

  it('cada nivel se distingue en escala de grises por su texto y su número de barras (nunca solo por el color)', () => {
    const labels = new Set(RISK_LEVEL_ORDER.map((l) => RISK_LEVELS[l].label));
    const bars = new Set(RISK_LEVEL_ORDER.map((l) => RISK_LEVELS[l].bars));
    expect(labels.size).toBe(4);
    expect(bars.size).toBe(4);
    expect(RISK_BAR_PATHS).toHaveLength(4);
  });

  it('las claves que ya usa el producto se llevan a los cuatro niveles', () => {
    for (const k of ['CRITICAL', 'CRITICO', 'critical', 'MUY_ALTO']) expect(riskLevelFromKey(k)).toBe('critico');
    for (const k of ['HIGH', 'ALTO']) expect(riskLevelFromKey(k)).toBe('alto');
    for (const k of ['MEDIUM', 'MEDIO']) expect(riskLevelFromKey(k)).toBe('medio');
    for (const k of ['LOW', 'BAJO', 'MINIMAL', 'INFORMATIONAL']) expect(riskLevelFromKey(k)).toBe('bajo');
  });

  it('lo desconocido o vacío es sin evaluar (gris), no un color de riesgo inventado', () => {
    for (const k of ['???', '', null, undefined]) expect(riskLevelFromKey(k as string)).toBe('sin-evaluar');
  });
});

describe('mapa de calor 5 × 5', () => {
  it('puntaje = probabilidad × impacto', () => {
    expect(heatScore(4, 5)).toBe(20);
    expect(heatScore(3, 3)).toBe(9);
  });

  it('cortes del manual: Bajo 1–4, Medio 5–9, Alto 10–16, Crítico 20–25 (el residual 17–19 es Alto)', () => {
    expect(HEAT_CUTS).toEqual({ medio: 5, alto: 10, critico: 20 });
    const expected: Record<number, string> = { 1: 'bajo', 4: 'bajo', 5: 'medio', 9: 'medio', 10: 'alto', 16: 'alto', 17: 'alto', 19: 'alto', 20: 'critico', 25: 'critico' };
    for (const [score, level] of Object.entries(expected)) expect(riskLevelFromScore(Number(score))).toBe(level);
  });

  it('cada una de las 25 celdas cae en el nivel que dice el manual', () => {
    const grid: Record<string, number[]> = { bajo: [1, 2, 3, 4], medio: [5, 6, 8, 9], alto: [10, 12, 15, 16], critico: [20, 25] };
    const seen: Record<string, Set<number>> = { bajo: new Set(), medio: new Set(), alto: new Set(), critico: new Set() };
    for (let p = 1; p <= 5; p++) for (let i = 1; i <= 5; i++) seen[riskLevelFromScore(p * i)].add(p * i);
    for (const l of Object.keys(grid)) expect([...seen[l]].sort((a, b) => a - b)).toEqual(grid[l]);
  });

  it('sin puntaje es sin evaluar', () => {
    for (const v of [0, -1, NaN, null, undefined]) expect(riskLevelFromScore(v as number)).toBe('sin-evaluar');
  });
});

describe('tonos de etiqueta', () => {
  it('neutral es una etiqueta con borde y el resto, relleno del semáforo', () => {
    expect(semToneClass('neutral')).toContain('border-nc-line');
    expect(semToneClass('rojo')).toBe('bg-sem-rojo text-sem-ink');
  });
});
