import { SEMAFORO, SEMAFORO_INK, SEM_ORDER } from './semaforo';
import { NC_DARK, NC_LIGHT, NC_TEXT_MIN_CONTRAST, NC_TINTED, contrastRatio, deriveTokens } from './tokens';

/**
 * Modo oscuro, fase 5 (docs/modo-oscuro-plan.md): contraste de cada pareja de tokens que las pantallas combinan, en los dos temas.
 * Complementa tokens.spec (cifras del manual) y dark-mode.spec (correcciones del oscuro): aquí se recorren TODAS las parejas texto/fondo posibles.
 */
const THEMES = [['claro', NC_LIGHT, deriveTokens(NC_LIGHT)], ['oscuro', NC_DARK, deriveTokens(NC_DARK)]] as const;
const AA = 4.5;

describe.each(THEMES)('parejas de tokens · %s', (_name, P, D) => {
  const surfaces = {
    fondo: P.bg, panel: P.panel, hover: P.hover, pressed: P.pressed,
    ...Object.fromEntries(NC_TINTED.flatMap((c) => [[`${c} suave 1`, D[`${c}T1` as keyof typeof D]], [`${c} suave 2`, D[`${c}T2` as keyof typeof D]]])),
  } as Record<string, string>;

  it('el texto principal pasa 4.5:1 sobre todas las superficies', () => {
    for (const [nombre, fondo] of Object.entries(surfaces)) {
      expect({ nombre, ratio: contrastRatio(P.text, fondo) >= AA }).toEqual({ nombre, ratio: true });
    }
  });

  it('el texto tenue «de texto» (mutedText, text-gray-400/500) pasa sobre fondo, panel, hover y los fondos suaves; el gris de apoyo solo sobre fondo, panel y hover', () => {
    for (const [nombre, fondo] of Object.entries(surfaces)) {
      expect({ nombre, ok: contrastRatio(D.mutedText, fondo) >= AA }).toEqual({ nombre, ok: true });
    }
    for (const fondo of [P.bg, P.panel, P.hover]) expect(contrastRatio(P.muted, fondo)).toBeGreaterThanOrEqual(AA);
  });

  // En claro el texto de estado es el color de la marca tal cual (text-red-600…): pasa sobre el fondo, el panel y el fondo suave 1 (bg-red-50); sobre el
  // fondo suave 2 (bg-red-100) las pantallas usan la tinta fuerte (text-red-700/800), que se prueba en la prueba siguiente. En oscuro la tinta se calcula
  // para pasar también sobre el suave 2.
  it('el texto de color de estado (accentText, successText…) pasa sobre el fondo, el panel y su fondo suave (1 y 2 en oscuro)', () => {
    for (const c of NC_TINTED) {
      const texto = D[`${c}Text` as keyof typeof D];
      const suaves = P === NC_DARK ? [D[`${c}T1` as keyof typeof D], D[`${c}T2` as keyof typeof D]] : [D[`${c}T1` as keyof typeof D]];
      for (const fondo of [P.bg, P.panel, ...suaves]) {
        expect({ c, ok: contrastRatio(texto, fondo) >= NC_TEXT_MIN_CONTRAST - 0.1 }).toEqual({ c, ok: true });
      }
    }
  });

  it('la tinta fuerte sobre fondo suave (successInk, warningInk, dangerInk: text-emerald-700 sobre bg-emerald-50) pasa sobre los fondos suaves 1 y 2 de su color', () => {
    for (const c of ['success', 'warning', 'danger'] as const) {
      const tinta = D[`${c}Ink` as keyof typeof D];
      for (const t of ['T1', 'T2']) {
        expect({ c, t, ok: contrastRatio(tinta, D[`${c}${t}` as keyof typeof D]) >= AA }).toEqual({ c, t, ok: true });
      }
    }
  });

  it('el rótulo sobre el acento (on-accent) pasa sobre el acento; el texto principal sobre el acento suave', () => {
    expect(contrastRatio(P.onAccent, P.accent)).toBeGreaterThanOrEqual(AA);
    expect(contrastRatio(P.text, D.accentT1)).toBeGreaterThanOrEqual(AA);
  });

  it('los íconos de estado y la línea fuerte cumplen 3:1 contra el panel y el fondo (elementos gráficos)', () => {
    for (const c of ['success', 'warning', 'danger', 'accent'] as const) {
      for (const fondo of [P.bg, P.panel]) expect({ c, ok: contrastRatio(P[c], fondo) >= 3 }).toEqual({ c, ok: true });
    }
  });
});

describe('semáforo (un solo valor en claro y en oscuro)', () => {
  it('la tinta oscura sobre cada color del semáforo pasa 4.5:1 (también sobre el gris)', () => {
    for (const color of SEM_ORDER) {
      expect({ color, ok: contrastRatio(SEMAFORO_INK, SEMAFORO[color]) >= AA }).toEqual({ color, ok: true });
    }
  });

  it('el rojo, el naranja y el verde se distinguen del fondo y el panel del oscuro a 3:1 (se usan como ícono o barra)', () => {
    for (const color of ['rojo', 'naranja', 'verde'] as const) {
      for (const fondo of [NC_DARK.bg, NC_DARK.panel]) expect(contrastRatio(SEMAFORO[color], fondo)).toBeGreaterThanOrEqual(3);
    }
  });
});
