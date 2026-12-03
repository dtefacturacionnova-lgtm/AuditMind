/**
 * Ayudas del visor de Office de los papeles de trabajo (revisión de privacidad, 2026-12-02).
 *
 * El visor de Microsoft solo existe si el SERVIDOR lo enciende (OFFICE_ONLINE_VIEWER_ENABLED, apagado por defecto) y el servidor es quien arma
 * la URL con un enlace de vida corta: este código NO sabe construir esa URL, solo comprueba que lo que recibe apunta a Microsoft antes de ponerlo
 * en un iframe. La confirmación de la persona se recuerda únicamente en `sessionStorage` (por pestaña, desaparece al cerrarla).
 */

export const OFFICE_VIEWER_ORIGIN = 'https://view.officeapps.live.com/';
export const OFFICE_CONSENT_KEY = 'nova.officeViewer.consent.v1';

/** ¿Es una dirección del visor de Microsoft por HTTPS? (el único destino que se admite dentro del iframe) */
export function isMicrosoftViewerUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.origin + '/' === OFFICE_VIEWER_ORIGIN;
  } catch {
    return false;
  }
}

type SessionStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function store(s?: SessionStore): SessionStore | null {
  if (s) return s;
  try { return typeof window !== 'undefined' ? window.sessionStorage : null; } catch { return null; }
}

/** ¿La persona ya aceptó en esta pestaña? Sin almacenamiento disponible (modo privado, bloqueado) = no recordado. */
export function hasOfficeConsent(s?: SessionStore): boolean {
  try { return store(s)?.getItem(OFFICE_CONSENT_KEY) === 'yes'; } catch { return false; }
}

export function rememberOfficeConsent(s?: SessionStore): void {
  try { store(s)?.setItem(OFFICE_CONSENT_KEY, 'yes'); } catch { /* sin almacenamiento: se vuelve a preguntar */ }
}

export function forgetOfficeConsent(s?: SessionStore): void {
  try { store(s)?.removeItem(OFFICE_CONSENT_KEY); } catch { /* nada */ }
}

/** Qué contesta `GET /working-papers/:id/file-viewer`. */
export interface OfficeViewerOptions {
  officeKind: 'word' | 'excel' | 'powerpoint' | null;
  officeViewerEnabled: boolean;
  officeViewerTtlMinutes: number;
  localPreview: { available: boolean; maxMb: number; tooLarge: boolean };
}

/**
 * Por qué falló la vista previa convertida en el servidor, según el estado HTTP que devuelve la API. Se distinguen porque lo que se le dice a la
 * persona cambia: «ocupado» (429) se puede reintentar en unos segundos; «tiempo agotado» (504) NO (volvería a pasarse del tiempo y dejaría ocupado
 * otro cupo); «demasiado grande» (413) y «servicio no disponible» (502/503) tampoco. En todos los casos se ofrece «Descargar».
 */
export type PreviewErrorKind = 'busy' | 'timeout' | 'too-large' | 'unavailable' | 'other';

export function previewErrorKind(status: number | undefined): PreviewErrorKind {
  if (status === 429) return 'busy';
  if (status === 504) return 'timeout';
  if (status === 413) return 'too-large';
  if (status === 502 || status === 503) return 'unavailable';
  return 'other';
}

export const PREVIEW_ERROR_TITLE: Record<PreviewErrorKind, string> = {
  busy: 'El servidor está ocupado con otras vistas previas',
  timeout: 'La conversión superó el tiempo máximo',
  'too-large': 'El archivo es demasiado grande para la vista previa',
  unavailable: 'La vista previa no está disponible ahora',
  other: 'No se pudo generar la vista previa',
};

/** Solo «ocupado» se reintenta. */
export const canRetryPreview = (kind: PreviewErrorKind): boolean => kind === 'busy';
