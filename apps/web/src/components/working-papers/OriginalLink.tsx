/** Enlace al archivo tal como se recibió, cuando la copia mostrada se procesó (OCR y compresión). */
export function OriginalLink({ att }: { att: object }) {
  const url = (att as { originalUrl?: string }).originalUrl;
  if (!url) return null;
  return (
    <a href={url} target="_blank" rel="noreferrer" title="Archivo tal como se recibió" className="text-[10px] text-gray-500 underline shrink-0">
      original
    </a>
  );
}
