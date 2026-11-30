import type { PbcFileInfo } from '@/hooks/usePbc';

/**
 * Archivos del portal del auditado (docs/requerimientos-informacion-cliente-propuesta.md, fase 0). Lógica pura, con pruebas.
 * La revisión de verdad la hace el servidor (tipo por sus bytes, antivirus, copia limpia); esto solo evita subir lo que de todas formas se rechazaría.
 */
export const MAX_PORTAL_FILE_BYTES = 10 * 1024 * 1024;
/** Atributo `accept` del selector de archivos. */
export const PORTAL_FILE_ACCEPT = '.pdf,.jpg,.jpeg,.png,.xlsx,.docx,application/pdf,image/jpeg,image/png,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const PORTAL_FILE_RULE = 'PDF, JPG, PNG, Excel (.xlsx) o Word (.docx), sin macros, hasta 10 MB cada uno. Cada archivo se revisa con un antivirus.';

/** Mensaje si el archivo no se puede subir (por su extensión o su tamaño), o null si puede intentarse. La revisión de verdad la hace el servidor. */
export function localFileProblem(file: { name: string; size: number }): string | null {
  const ext = (/\.([A-Za-z0-9]+)$/.exec(file.name)?.[1] ?? '').toLowerCase();
  if (/^(xls|doc)$/.test(ext)) return `«${file.name}» está en el formato antiguo de Office, que puede esconder macros. Guárdalo como .xlsx o .docx y vuelve a subirlo.`;
  if (/^(xlsm|xlsb|xltx|xltm|docm|dotx|dotm)$/.test(ext)) return `«${file.name}» tiene macros o es una plantilla. Guárdalo como un Excel (.xlsx) o un Word (.docx) normal.`;
  if (!/^(pdf|jpe?g|png|xlsx|docx)$/.test(ext)) return `«${file.name}»: solo se aceptan archivos PDF, JPG, PNG, Excel (.xlsx) o Word (.docx).`;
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

/**
 * Nombre con que se guarda la descarga del equipo. PDF/JPG/PNG: el del cliente sin su extensión y `.pdf` (se entrega la copia limpia reconstruida).
 * Excel y Word: el nombre original con su extensión (se entregan tal cual, ya revisados).
 */
export function receivedFileName(originalName: string, detectedType?: string): string {
  const base = originalName.replace(/\.[A-Za-z0-9]{1,5}$/, '') || 'archivo';
  return `${base}.${detectedType === 'xlsx' || detectedType === 'docx' ? detectedType : 'pdf'}`;
}

/** ¿Se entrega el archivo original (Excel o Word) y no una copia reconstruida en PDF? */
export function isOriginalDelivery(detectedType?: string): boolean {
  return detectedType === 'xlsx' || detectedType === 'docx';
}
