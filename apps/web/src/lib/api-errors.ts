/** Mensajes de error de la API en español: el del servidor si ya es claro, y uno por estado HTTP si viene en inglés o con códigos. */

export const OFFLINE_MESSAGE = 'No hay conexión con el servidor. Revisa tu internet e intenta de nuevo.';

const BY_STATUS: Record<number, string> = {
  400: 'Hay datos que no son válidos. Revísalos e intenta de nuevo.',
  401: 'Tu sesión venció. Vuelve a iniciar sesión.',
  403: 'No tienes permiso para hacer esto.',
  404: 'No se encontró. Puede que alguien lo haya eliminado o movido.',
  409: 'Otra persona cambió esto mientras tanto. Actualiza la página y vuelve a intentarlo.',
  413: 'Lo que intenta guardar es demasiado grande para enviarlo de una vez. Divida la tabla o el archivo.',
  429: 'Hiciste muchas solicitudes seguidas. Espera un momento e intenta de nuevo.',
};

/** Textos que ponen el servidor o nginx por su cuenta; no los escribió nadie para el usuario. */
const TECHNICAL = new RegExp(
  '^\\s*$|^(unauthorized|forbidden( resource)?|not found|conflict|bad request|internal server error|bad gateway|service unavailable'
  + '|gateway time-?out|request entity too large|payload too large|unprocessable( entity| content)?|too many requests|unexpected field'
  + '|failed to fetch|fetch failed|api error.*|throttlerexception.*|cannot (get|post|put|patch|delete) .*)$|<html', 'i');

/** «CAATs analysis failed: {"detail":"…"}»: la API reenvía la respuesta del servicio de IA; lo útil es el detalle. */
function innerDetail(text: string): string | null {
  const start = text.indexOf('{');
  if (start < 0) return null;
  try {
    const { detail, message } = JSON.parse(text.slice(start)) as { detail?: unknown; message?: unknown };
    const found = detail ?? message;
    return typeof found === 'string' ? found : '';
  } catch { return null; }
}

export function describeApiError(status: number, raw: unknown): string {
  const fallback = BY_STATUS[status]
    ?? (status >= 500 ? 'El servidor no pudo completar la acción. Intenta de nuevo en un momento.' : 'No se pudo completar la acción.');
  if (status === 413) return fallback;
  const text = (Array.isArray(raw) ? raw.map(String).join('. ') : typeof raw === 'string' ? raw : '').trim();
  const message = innerDetail(text) ?? text;
  return TECHNICAL.test(message) ? fallback : message;
}
