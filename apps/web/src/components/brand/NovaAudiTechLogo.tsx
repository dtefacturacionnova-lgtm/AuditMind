import type { CSSProperties } from 'react';
import { BRAND_NAME, BRAND_TAGLINE, LogoInk, LogoShape, logoSrc, resolveLogo } from '@/lib/brand/logo-files';

/**
 * Logo oficial de Nova-AudiTech (manual de marca 1.0). Siempre se dibuja con el SVG entregado en `public/brand`: no se recolorea ni se recompone.
 *
 * - `shape`: `lockup` (símbolo, nombre y eslogan escalonado), `simbolo` (símbolo completo, desde 56 px de alto), `horizontal` (^ y nombre; barras
 *   superiores) o `chevron` (solo el ^, menos de 56 px). Si el tamaño pedido no alcanza el mínimo, baja solo a la pieza siguiente más simple.
 * - `ink`: por defecto `auto`, que elige la versión de claro u oscuro según el tema de la página. También `una-tinta-negro`, `una-tinta-blanco`
 *   (impresión en blanco y negro, sellos, fondos de color) y `color` (solo web pública y presentaciones).
 *   `color-auto` (decisión del usuario, 2026-11-30): a todo color en el tema claro y la versión oscura en el tema oscuro; se usa en Acceso y en el menú
 *   del usuario. El manual reserva el degradado para la web pública y las presentaciones: dentro de las pantallas con tablas y cifras sigue siendo `auto`.
 * - El logo no lleva «Sistema de auditoría» ni «por NovaTech»: la firma de la empresa va en el aviso de derechos (`CopyrightNotice`).
 */

export interface NovaAudiTechLogoProps {
  shape?: LogoShape;
  ink?: LogoInk | 'auto' | 'color-auto';
  /** Ancho en px (o alto, con `height`); se pide uno solo. */
  width?: number;
  height?: number;
  /** `true` cuando el nombre ya está escrito al lado: se oculta a los lectores de pantalla. */
  decorative?: boolean;
  className?: string;
  style?: CSSProperties;
}

export function NovaAudiTechLogo({ shape = 'horizontal', ink = 'auto', width, height, decorative = false, className, style }: NovaAudiTechLogoProps) {
  const size = resolveLogo(shape, width !== undefined ? { width } : { height: height ?? 32 });
  const alt = decorative ? '' : size.shape === 'lockup' ? `${BRAND_NAME}. ${BRAND_TAGLINE.join(' ')}` : BRAND_NAME;
  const img = (variant: LogoInk, extra?: string) => (
    <img
      src={logoSrc(size.shape, variant)}
      width={size.width}
      height={size.height}
      alt={alt}
      aria-hidden={decorative ? true : undefined}
      className={[extra, className].filter(Boolean).join(' ') || undefined}
      style={{ display: 'block', flex: 'none', height: size.height, width: size.width, maxWidth: 'none', ...style }}
    />
  );

  if (ink !== 'auto' && ink !== 'color-auto') return img(ink);
  return (
    <>
      {img(ink === 'color-auto' ? 'color' : 'claro', 'nc-logo-light')}
      {img('oscuro', 'nc-logo-dark')}
    </>
  );
}
