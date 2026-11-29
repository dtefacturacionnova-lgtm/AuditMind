/**
 * Aviso de derechos de Nova Criterio (manual de marca 1.0, p. 12). La firma de NovaTech no va junto al logo: va aquí, en el pie de cada pantalla y de cada
 * documento. Aparte del componente para poder probarlo sin React. La API repite estos textos en `common/brand/brand.ts` y una prueba comprueba que coinciden.
 */

export const COPYRIGHT_OWNER = 'NovaTech Intelligent Systems, S.A. de C.V.';

export type CopyrightVariant = 'full' | 'short';

/** `full`: acceso, barra de pie de cada pantalla, portada y última página del informe. `short`: vista compacta (1024 px) y pie de cada página del informe. */
export function copyrightText(variant: CopyrightVariant, year: number = new Date().getFullYear()): string {
  // Sin el símbolo ®: no consta que la marca esté registrada. El año sale de la fecha actual, nunca escrito a mano.
  return variant === 'full'
    ? `© ${year} ${COPYRIGHT_OWNER} · Nova Criterio es una marca de NovaTech · Todos los derechos reservados`
    : `© ${year} ${COPYRIGHT_OWNER} · Todos los derechos reservados`;
}

/** Isotipo de NovaTech en una tinta (hueso sobre fondo oscuro, carbón sobre fondo claro). Nunca en coral dentro de Nova Criterio. */
export const NOVATECH_ISOTYPE_FILES = {
  light: '/brand/isotipo-novatech/isotipo-NT-onda-claro.svg',
  dark: '/brand/isotipo-novatech/isotipo-NT-onda-oscuro.svg',
} as const;
