import type { PbcFileInfo } from '@/hooks/usePbc';

/**
 * Archivos del portal del auditado (docs/requerimientos-informacion-cliente-propuesta.md, fase 0). Lógica pura, con pruebas.
 * La revisión de verdad la hace el servidor (tipo por sus bytes, antivirus, copia limpia); esto solo evita subir lo que de todas formas se rechazaría.
 */
export const MAX_PORTAL_FILE_BYTES = 10 * 1024 * 1024;
/** Atributo `accept` del selector de archivos. */
export const PORTAL_FILE_ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';
export const PORTAL_FILE_RULE = 'PDF, JPG o PNG, hasta 10 MB cada uno. Cada archivo se revisa con un antivirus.';

/** Mensaje si el archivo no se puede subir (por su extensión o su tamaño), o null si puede intentarse. */
export function localFileProblem(file: { name: string; size: number }): string | null {
  if (!/\.(pdf|jpe?g|png)$/i.test(file.name)) return `«${file.name}»: solo se aceptan archivos PDF, JPG o PNG.`;
  if (file.size === 0) return `«${file.name}» está vacío.`;
  if (file.size > MAX_PORTAL_FILE_BYTES) return `«${file.name}» supera los 10 MB.`;
  return null;
}

/** Subidos y todavía sin enviar (ni a un mensaje ni a la entrega): son los que viajan con el próximo mensaje o con «Enviar respuesta». */
export function pendingFiles(files: PbcFileInfo[] | undefined): PbcFileInfo[] {
  return (files ?? []).filter((f) => !f.messageId && !f.submitted);
}

/** Los archivos que cuelgan de un mensaje. */
export function filesOfMessage(files: PbcFileInfo[] | undefined, messageId: string): PbcFileInfo[] {
  return (files ?? []).filter((f) => f.messageId === messageId);
}

/** Entregados con «Enviar respuesta» y sin mensaje de notas: no cuelgan de ningún mensaje, se listan aparte. */
export function deliveredWithoutMessage(files: PbcFileInfo[] | undefined): PbcFileInfo[] {
  return (files ?? []).filter((f) => f.submitted && !f.messageId);
}

/** Nombre con que se guarda la descarga del equipo: el del cliente sin su extensión y `.pdf` (lo que se entrega es la copia limpia reconstruida). */
export function receivedFileName(originalName: string): string {
  return `${originalName.replace(/\.[A-Za-z0-9]{1,5}$/, '') || 'archivo'}.pdf`;
}
