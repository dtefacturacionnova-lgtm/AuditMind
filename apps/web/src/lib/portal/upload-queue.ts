import { PortalApiError } from '../portal-api';
import { waitSecondsOf } from './flow';

/**
 * Cola de subidas del portal (docs/requerimientos-f2-diseno.md §7.4): sube DE A UNO (el antivirus corre dentro de cada petición y el servidor limita
 * las subidas por minuto), reintenta con espera ante «demasiadas peticiones», se PAUSA si la sesión vence y SIGUE donde iba cuando el auditado vuelve a
 * verificar su correo, sin perder la selección y sin subir dos veces el mismo archivo.
 *
 * Todo lo de aquí es lógica pura: el reloj, la espera y la red llegan por `DrainDeps`, para probarla sin navegador. El hook de React
 * (`hooks/usePortalUploadQueue.ts`) solo conecta esto con el estado de la página.
 */

export type QueueStatus = 'queued' | 'uploading' | 'waiting' | 'error';

export interface QueueEntry<F extends { name: string; size: number } = File> {
  key: string;
  /** Requerimiento al que va el archivo; null = adjunto de la conversación general. */
  itemId: string | null;
  file: F;
  name: string;
  size: number;
  status: QueueStatus;
  /** Reintentos ya gastados por «demasiadas peticiones». */
  attempts: number;
  error?: string;
  /** Error de antes de subir (tipo, tamaño, tope): no hay nada que reintentar. */
  local?: boolean;
  /** No se pudo confirmar si llegó (red caída o tiempo agotado): antes de reintentar se comprueba en el servidor para no duplicarlo. */
  maybeReceived?: boolean;
  /** Momento (epoch ms) en que empezó el primer intento: sirve para reconocer el archivo en el servidor. */
  startedAt: number;
  /** Mientras `waiting`: hasta cuándo se espera. */
  waitUntil?: number;
}

export type QueueAction =
  | { type: 'ADD'; entries: QueueEntry<any>[] }
  | { type: 'START'; key: string }
  | { type: 'WAIT'; key: string; until: number }
  | { type: 'REQUEUE'; key: string; resetAttempts?: boolean }
  | { type: 'FAIL'; key: string; message: string; maybeReceived?: boolean }
  | { type: 'REMOVE'; key: string };

/** Máximo de reintentos automáticos ante «demasiadas peticiones» antes de pedirle al auditado que reintente a mano. */
export const MAX_AUTO_RETRIES = 3;

export function queueReducer<E extends QueueEntry<any>>(state: E[], a: QueueAction): E[] {
  const patch = (key: string, f: (e: E) => E) => state.map((e) => (e.key === key ? f(e) : e));
  switch (a.type) {
    case 'ADD': return [...state, ...(a.entries as E[])];
    case 'START': return patch(a.key, (e) => ({ ...e, status: 'uploading', error: undefined, waitUntil: undefined }));
    case 'WAIT': return patch(a.key, (e) => ({ ...e, status: 'waiting', attempts: e.attempts + 1, waitUntil: a.until }));
    case 'REQUEUE': return patch(a.key, (e) => ({ ...e, status: 'queued', error: undefined, waitUntil: undefined, attempts: a.resetAttempts ? 0 : e.attempts }));
    case 'FAIL': return patch(a.key, (e) => ({ ...e, status: 'error', error: a.message, maybeReceived: a.maybeReceived ?? false, waitUntil: undefined }));
    case 'REMOVE': return state.filter((e) => e.key !== a.key);
  }
}

/** Entrada nueva en cola (o con error local si no se puede ni intentar). */
export function makeEntry<F extends { name: string; size: number }>(
  file: F, itemId: string | null, key: string, now: number, localProblem?: string | null,
): QueueEntry<F> {
  return {
    key, itemId, file, name: file.name, size: file.size, attempts: 0, startedAt: now,
    ...(localProblem ? { status: 'error' as const, error: localProblem, local: true } : { status: 'queued' as const }),
  };
}

/** ¿Ya hay en la cola (sin error) este mismo archivo para este mismo requerimiento? Elegirlo dos veces no lo sube dos veces. */
export function isDuplicateInQueue(queue: QueueEntry<any>[], itemId: string | null, file: { name: string; size: number }): boolean {
  return queue.some((e) => e.itemId === itemId && e.name === file.name && e.size === file.size && e.status !== 'error');
}

/** Los de un requerimiento que todavía cuentan para su tope (en cola, subiéndose o esperando). */
export const activeOfItem = (queue: QueueEntry<any>[], itemId: string | null) => queue.filter((e) => e.itemId === itemId && e.status !== 'error');

/** Cuántos están en curso (en cola, subiéndose o esperando): mientras haya, no se puede entregar. */
export const activeCount = (queue: QueueEntry<any>[], itemId?: string | null) =>
  queue.filter((e) => e.status !== 'error' && (itemId === undefined || e.itemId === itemId)).length;

// ─── Qué hacer ante el error de una subida ───────────────────────────────────
export type UploadOutcome =
  | { kind: 'session' }                                              // sesión vencida: pausa y vuelve a pedir el código (no se pierde nada)
  | { kind: 'terminal'; reason: 'invalid' | 'expired' }              // el enlace ya no sirve
  | { kind: 'retry'; waitMs: number }                                // demasiadas peticiones: esperar y reintentar solo
  | { kind: 'retry-exhausted'; message: string }
  | { kind: 'stop'; message: string; maybeReceived: boolean }        // sin conexión o enlace bloqueado: no tiene caso seguir con los demás
  | { kind: 'fail'; message: string; maybeReceived: boolean };       // este archivo falló; los demás siguen

const RETRY_BASE_MS = 20_000;
const RETRY_MAX_MS = 60_000;

export function classifyUploadError(err: unknown, attempts: number): UploadOutcome {
  if (!(err instanceof PortalApiError)) return { kind: 'fail', message: 'Ocurrió un error inesperado al subir el archivo. Inténtalo de nuevo.', maybeReceived: false };
  const { status, message } = err;
  if (status === 401) return { kind: 'session' };
  // Un 404 con «Requerimiento no encontrado» es del requerimiento (lo quitaron), no del enlace: solo ese archivo falla.
  if (status === 404 && /requerimiento no encontrado/i.test(message)) return { kind: 'fail', message: 'Este requerimiento ya no está en la lista. Actualiza la página.', maybeReceived: false };
  if (status === 404) return { kind: 'terminal', reason: 'invalid' };
  if (status === 410) return { kind: 'terminal', reason: 'expired' };
  if (status === 423) return { kind: 'stop', message, maybeReceived: false };
  if (status === 429) {
    if (attempts >= MAX_AUTO_RETRIES) return { kind: 'retry-exhausted', message: 'Se enviaron muchos archivos seguidos y el servidor pidió esperar. Pulsa «Reintentar» en un minuto.' };
    const fromServer = waitSecondsOf(message);
    const waitMs = fromServer !== null ? Math.min(fromServer * 1000, RETRY_MAX_MS) : Math.min(RETRY_BASE_MS * (attempts + 1), RETRY_MAX_MS);
    return { kind: 'retry', waitMs };
  }
  if (status === 0) {
    return { kind: 'stop', message: 'No pudimos confirmar si el archivo llegó (se cortó la conexión). Revisa tu internet y pulsa «Reintentar»: no se duplicará.', maybeReceived: true };
  }
  // 502/504: el servidor pudo haberlo guardado antes de cortarse la respuesta.
  return { kind: 'fail', message: message || 'No se pudo subir el archivo.', maybeReceived: status === 502 || status === 504 };
}

// ─── El motor: sube de a uno hasta que no quede nada o haya que pausar ───────
export interface DrainDeps<E extends QueueEntry<any>> {
  getEntries(): E[];
  /** Sesión vigente, o null si venció (la cola se pausa). */
  getSession(): string | null;
  dispatch(a: QueueAction): void;
  upload(entry: E, session: string): Promise<unknown>;
  /** Tras una subida buena: refrescar la lista del servidor ANTES de quitar la entrada de la cola, para que el archivo no «parpadee». */
  afterUpload(entry: E): Promise<void>;
  onSessionExpired(): void;
  onTerminal(reason: 'invalid' | 'expired'): void;
  sleep(ms: number): Promise<void>;
  now(): number;
  isAlive(): boolean;
}

export async function drainQueue<E extends QueueEntry<any>>(deps: DrainDeps<E>): Promise<void> {
  while (deps.isAlive()) {
    const session = deps.getSession();
    if (!session) return; // sin sesión: en pausa hasta que vuelva a verificar su correo
    const entry = deps.getEntries().find((e) => e.status === 'queued');
    if (!entry) return;

    deps.dispatch({ type: 'START', key: entry.key });
    try {
      await deps.upload(entry, session);
    } catch (err) {
      const o = classifyUploadError(err, entry.attempts);
      if (o.kind === 'session') {
        // El 401 se responde ANTES de procesar el archivo: no quedó guardado. Vuelve a la cola tal cual y se pausa.
        deps.dispatch({ type: 'REQUEUE', key: entry.key });
        deps.onSessionExpired();
        return;
      }
      if (o.kind === 'terminal') {
        deps.dispatch({ type: 'FAIL', key: entry.key, message: o.reason === 'expired' ? 'El enlace venció.' : 'El enlace ya no es válido.' });
        deps.onTerminal(o.reason);
        return;
      }
      if (o.kind === 'retry') {
        deps.dispatch({ type: 'WAIT', key: entry.key, until: deps.now() + o.waitMs });
        await deps.sleep(o.waitMs);
        deps.dispatch({ type: 'REQUEUE', key: entry.key }); // vuelve a su lugar: sigue siendo el primero de la cola
        continue;
      }
      if (o.kind === 'retry-exhausted') { deps.dispatch({ type: 'FAIL', key: entry.key, message: o.message }); continue; }
      deps.dispatch({ type: 'FAIL', key: entry.key, message: o.message, maybeReceived: o.maybeReceived });
      if (o.kind === 'stop') return;
      continue;
    }
    try { await deps.afterUpload(entry); } catch { /* la lista se refresca sola en la próxima consulta */ }
    deps.dispatch({ type: 'REMOVE', key: entry.key });
  }
}
