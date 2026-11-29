import { COPYRIGHT_OWNER, CopyrightVariant, NOVATECH_ISOTYPE_FILES, copyrightText } from '@/lib/brand/copyright';

/**
 * Aviso de derechos con el isotipo NT en una tinta delante (manual de marca 1.0, p. 12). Tamaño del aviso: 10.5 px en pantalla.
 * `responsive`: la versión completa desde 1280 px de ancho y la corta por debajo (vista compacta); `full` y `short` fijan una.
 * Se renderiza en el servidor con el año de la fecha actual.
 */
export function CopyrightNotice({ variant = 'responsive', className }: { variant?: CopyrightVariant | 'responsive'; className?: string }) {
  const year = new Date().getFullYear();
  const iso = (src: string, extra: string) => (
    <img src={src} width={14} height={14} alt="" aria-hidden="true" className={`mt-px h-3.5 w-3.5 flex-none ${extra}`} style={{ maxWidth: 'none' }} />
  );
  return (
    <p className={`flex items-start justify-center gap-2 text-[10.5px] leading-4 text-nc-muted ${className ?? ''}`} aria-label={`Derechos de ${COPYRIGHT_OWNER}`}>
      {iso(NOVATECH_ISOTYPE_FILES.light, 'nc-logo-light')}
      {iso(NOVATECH_ISOTYPE_FILES.dark, 'nc-logo-dark')}
      {variant === 'responsive' ? (
        <>
          <span className="hidden xl:inline">{copyrightText('full', year)}</span>
          <span className="xl:hidden">{copyrightText('short', year)}</span>
        </>
      ) : (
        <span>{copyrightText(variant, year)}</span>
      )}
    </p>
  );
}
