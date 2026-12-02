/**
 * Cliente HTTP del portal PBC PÚBLICO del auditado (sin login). Mismas reglas que lib/signature/api.ts:
 *  - el token del enlace viaja SOLO en la cabecera X-Portal-Token y la sesión (tras verificar el código del correo) SOLO en
 *    X-Portal-Session: nunca en la ruta ni en la query. Ninguno se guarda en localStorage ni en cookies;
 *  - sin cookies ni credenciales del sitio, sin caché y sin Referer;
 *  - un tiempo máximo por petición.
 * No usa `apiClient`: aquel adjunta la sesión de Supabase del navegador, y un auditado externo no debe enviar ninguna.
 */
const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api/v1';
const BASE = `${API_BASE}/pbc-portal`;

export class PortalApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** Solo en 423: 'locked-permanent' cuando el enlace quedó inservible hasta que el equipo lo regenere. */
    public readonly reason?: string,
  ) {
    super(message);
    this.name = 'PortalApiError';
  }
}

const NETWORK_MESSAGE = 'No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.';

/** Convierte el cuerpo de error de Nest ({ message: string | string[], reason? }) en un PortalApiError. */
export function toPortalError(status: number, body: unknown): PortalApiError {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const raw = b.message;
  const message = Array.isArray(raw) ? raw.filter((x) => typeof x === 'string').join(' ') : typeof raw === 'string' ? raw : '';
  return new PortalApiError(status, message || 'No se pudo completar la operación.', typeof b.reason === 'string' ? b.reason : undefined);
}

// ─── Tipos de la respuesta de `GET request` (docs/requerimientos-f2-diseno.md §6.4: lista blanca de lo que ve el auditado) ───
export type PortalItemStatus = 'PENDING' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED' | 'OVERDUE' | 'NOT_APPLICABLE';
export type PortalItemPriority = 'HIGH' | 'MEDIUM' | 'LOW';
export type PortalPackageStatus = 'PENDING' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED' | 'OVERDUE';

/** Un requerimiento del paquete. Nunca trae quién lo revisó, quién lo creó ni de dónde salió (el servidor no los manda). */
export interface PortalItem {
  id: string;
  position: number;
  code: string | null;
  section: string | null;
  title: string;
  description: string;
  priority: PortalItemPriority;
  /** Día límite a las 00:00 UTC: se muestra con `formatDateUTC`, nunca con la zona del navegador. */
  dueDate: string;
  status: PortalItemStatus;
  submittedAt: string | null;
  acceptedAt: string | null;
  rejectionReason: string | null;
  notApplicableReason: string | null;
  /** Ronda de entrega vigente (0 = primera; sube con cada rechazo). */
  rejectionCount: number;
}

/** Un archivo subido por el auditado. `itemId` null = adjunto de la conversación general. */
export interface PortalFile {
  id: string;
  originalName: string;
  sizeBytes: number;
  messageId: string | null;
  submitted: boolean;
  createdAt: string;
  itemId: string | null;
  round: number;
}

export interface PortalMessage {
  id: string;
  isAuditor: boolean;
  senderName: string;
  content: string;
  /** Solo nombres escritos antes de que el portal subiera archivos de verdad: se pintan como texto, nunca como enlace. */
  attachmentUrls?: string[];
  createdAt: string;
  /** null = conversación general del paquete. */
  itemId: string | null;
}

/** El paquete: lo que devuelve `GET request`. Conserva los campos de antes de F2 (una página vieja abierta sigue pintando). */
export interface PortalPackage {
  id?: string;
  title: string;
  description: string;
  status: PortalPackageStatus;
  dueDate: string;
  submittedAt?: string | null;
  acceptedAt?: string | null;
  rejectionReason?: string | null;
  requestedToName?: string | null;
  portalTokenExpiresAt?: string | null;
  /** El auditado pulsó «Terminé este paquete» (el equipo lo borra al rechazar, reabrir o agregar). */
  clientDoneAt?: string | null;
  audit?: { title: string } | null;
  items?: PortalItem[];
  files?: PortalFile[];
  messages?: PortalMessage[];
}

/** Portada: lo único que se ve con solo el enlace. */
export interface PortalCover { orgName: string; maskedEmail: string; expiresAt: string | null }
export interface PortalOtpSent { sent: boolean; maskedEmail: string; resendInSeconds: number }
export interface PortalOtpVerified { sessionToken: string; sessionExpiresAt: string }

interface CallInit { method?: 'GET' | 'POST' | 'DELETE'; json?: unknown; form?: FormData; session?: string; timeoutMs?: number }

async function call<T>(token: string, path: string, init: CallInit = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Portal-Token': token };
  if (init.session) headers['X-Portal-Session'] = init.session;
  if (init.json !== undefined) headers['Content-Type'] = 'application/json';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 30_000);
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method: init.method ?? 'GET', headers,
      body: init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined), // con FormData el navegador pone el Content-Type con su límite
      credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: controller.signal,
    });
  } catch {
    throw new PortalApiError(0, NETWORK_MESSAGE);
  } finally {
    clearTimeout(timer);
  }

  let body: unknown = null;
  try { body = await res.json(); } catch { /* sin cuerpo JSON */ }
  if (!res.ok) throw toPortalError(res.status, body);
  return body as T;
}

export const portalApi = {
  cover: (token: string) => call<PortalCover>(token, ''),
  sendOtp: (token: string) => call<PortalOtpSent>(token, '/otp/send', { method: 'POST', json: {} }),
  verifyOtp: (token: string, code: string) => call<PortalOtpVerified>(token, '/otp/verify', { method: 'POST', json: { code } }),
  request: <T>(token: string, session: string) => call<T>(token, '/request', { session }),
  post: <T>(token: string, session: string, path: '/message' | '/submit' | '/done', json: unknown) => call<T>(token, path, { method: 'POST', json, session }),
  /** Sube un archivo (PDF, JPG o PNG, hasta 10 MB): el servidor lo revisa por sus bytes y con antivirus. Queda pendiente hasta enviarlo con un mensaje o con la entrega. */
  uploadFile: <T>(token: string, session: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return call<T>(token, '/files', { method: 'POST', form, session, timeoutMs: 120_000 });
  },
  /** Igual, pero el archivo queda pendiente DE ESE REQUERIMIENTO (se entrega con `deliverItem`). */
  uploadItemFile: <T>(token: string, session: string, itemId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return call<T>(token, `/items/${encodeURIComponent(itemId)}/files`, { method: 'POST', form, session, timeoutMs: 120_000 });
  },
  /** Mensaje en la conversación de un requerimiento. */
  itemMessage: <T>(token: string, session: string, itemId: string, content: string) =>
    call<T>(token, `/items/${encodeURIComponent(itemId)}/messages`, { method: 'POST', json: { content }, session }),
  /** Entrega un requerimiento: los archivos pendientes de ese requerimiento pasan a entregados. La nota es obligatoria si no hay archivos nuevos. */
  deliverItem: <T>(token: string, session: string, itemId: string, note?: string) =>
    call<T>(token, `/items/${encodeURIComponent(itemId)}/deliver`, { method: 'POST', json: { note }, session }),
  /** Quita un archivo que todavía no se envió. */
  removeFile: <T>(token: string, session: string, id: string) => call<T>(token, `/files/${encodeURIComponent(id)}`, { method: 'DELETE', session }),
};
