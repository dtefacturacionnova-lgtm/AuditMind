/**
 * Logo oficial de Nova Criterio (manual de marca 1.0, 29 nov. 2026; fuente: docs/brand/Manual-de-marca-Nova-Criterio.pdf).
 * Los archivos viven en `public/brand` tal como se entregaron: no se recolorean ni se retocan. Aquí solo se decide cuál se usa.
 * Aparte del componente para poder probarlo sin React.
 */

export type LogoShape = 'lockup' | 'simbolo' | 'horizontal' | 'chevron';
/** Versión del archivo según el fondo. `color` (con degradado) es solo para web pública y presentaciones: nunca dentro de la app ni de los informes. */
export type LogoInk = 'claro' | 'oscuro' | 'una-tinta-negro' | 'una-tinta-blanco' | 'color';

export const LOGO_INKS: readonly LogoInk[] = ['claro', 'oscuro', 'una-tinta-negro', 'una-tinta-blanco', 'color'];
export const LOGO_SHAPES: readonly LogoShape[] = ['lockup', 'simbolo', 'horizontal', 'chevron'];

/** Ancho / alto de cada pieza (viewBox del SVG oficial). */
export const LOGO_ASPECT: Readonly<Record<LogoShape, number>> = {
  lockup: 1826 / 560,
  simbolo: 522 / 556,
  horizontal: 1439 / 170,
  chevron: 464 / 294,
};

/** Mínimos del manual (página 6): ancho del lockup y del horizontal, alto del símbolo completo y del ^ solo. */
export const LOGO_MIN = {
  lockupWidth: 320,
  horizontalWidth: 120,
  simboloHeight: 56,
  chevronHeight: 16,
} as const;

export function logoSrc(shape: LogoShape, ink: LogoInk): string {
  return `/brand/${shape}-${ink}.svg`;
}

export interface ResolvedLogo {
  shape: LogoShape;
  width: number;
  height: number;
}

/**
 * Tamaño final de una pieza. Si el tamaño pedido queda por debajo del mínimo, se usa la versión siguiente más simple, no una reducción
 * (regla del manual): lockup → símbolo completo → ^ solo, y horizontal → ^ solo. Se pide el ancho o el alto, no los dos.
 */
export function resolveLogo(shape: LogoShape, size: { width?: number; height?: number }): ResolvedLogo {
  const dims = (s: LogoShape): { width: number; height: number } => {
    const aspect = LOGO_ASPECT[s];
    if (size.width !== undefined) return { width: size.width, height: size.width / aspect };
    const height = size.height ?? 0;
    return { width: height * aspect, height };
  };

  let current = shape;
  for (let i = 0; i < 3; i++) {
    const d = dims(current);
    if (current === 'lockup' && d.width < LOGO_MIN.lockupWidth) current = 'simbolo';
    else if (current === 'horizontal' && d.width < LOGO_MIN.horizontalWidth) current = 'chevron';
    else if (current === 'simbolo' && d.height < LOGO_MIN.simboloHeight) current = 'chevron';
    else break;
  }
  const d = dims(current);
  return { shape: current, width: Math.round(d.width * 100) / 100, height: Math.round(d.height * 100) / 100 };
}

export const BRAND_NAME = 'Nova Criterio';
/** El eslogan se usa solo dentro del SVG del lockup: no se recompone con CSS. Aquí queda como texto alternativo del logo completo. */
export const BRAND_TAGLINE = ['Inteligencia con criterio.', 'Auditoría con confianza.'] as const;
