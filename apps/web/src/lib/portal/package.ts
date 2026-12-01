import { PortalApiError, type PortalFile, type PortalItem, type PortalItemPriority, type PortalItemStatus, type PortalMessage, type PortalPackage } from '../portal-api';
import { classifyApiError, type PortalErrorAction } from './flow';

/**
 * Lógica PURA de la pantalla del auditado con paquetes e ítems (docs/requerimientos-f2-diseno.md §4.3, §5, §7.4, §8). Sin React, sin red y sin
 * reloj propio: todo lo que depende de «hoy» recibe `now`, para probarlo con fechas fijas.
 */

// ─── Estados ─────────────────────────────────────────────────────────────────
/** Estados en que el auditado tiene algo que hacer. */
export const AWAITING_STATUSES: readonly PortalItemStatus[] = ['PENDING', 'OVERDUE', 'REJECTED'];
/** Estados cerrados: ya no se sube ni se entrega nada. */
export const FINAL_STATUSES: readonly PortalItemStatus[] = ['ACCEPTED', 'NOT_APPLICABLE'];

export const isAwaiting = (s: PortalItemStatus) => AWAITING_STATUSES.includes(s);
export const isFinal = (s: PortalItemStatus) => FINAL_STATUSES.includes(s);

export type StatusTone = 'muted' | 'accent' | 'success' | 'warning' | 'danger';

/** Rótulo, tono y símbolo de cada estado. El símbolo es de respaldo: el componente dibuja un ícono y el texto SIEMPRE acompaña (no se depende del color). */
export const ITEM_STATUS: Record<PortalItemStatus, { label: string; tone: StatusTone; symbol: string }> = {
  PENDING:        { label: 'Pendiente',        tone: 'muted',   symbol: '☐' },
  SUBMITTED:      { label: 'Entregado',        tone: 'accent',  symbol: '◐' },
  ACCEPTED:       { label: 'Aceptado',         tone: 'success', symbol: '☑' },
  REJECTED:       { label: 'Necesita ajustes', tone: 'danger',  symbol: '⚠' },
  OVERDUE:        { label: 'Vencido',          tone: 'danger',  symbol: '⏰' },
  NOT_APPLICABLE: { label: 'No aplica',        tone: 'muted',   symbol: '—' },
};

/** Estado del paquete entero (mismos rótulos que el portal de siempre). */
export const PACKAGE_STATUS: Record<PortalPackage['status'], { label: string; tone: StatusTone }> = {
  PENDING:   { label: 'Pendiente', tone: 'warning' },
  SUBMITTED: { label: 'Enviada',   tone: 'accent' },
  ACCEPTED:  { label: 'Aceptada',  tone: 'success' },
  REJECTED:  { label: 'Rechazada', tone: 'danger' },
  OVERDUE:   { label: 'Vencida',   tone: 'danger' },
};

export const PRIORITY_LABEL: Record<PortalItemPriority, string> = { HIGH: 'Prioridad alta', MEDIUM: 'Prioridad media', LOW: 'Prioridad baja' };

// ─── Fechas (día de El Salvador) ─────────────────────────────────────────────
const DAY_MS = 24 * 3600 * 1000;
const TZ = 'America/El_Salvador';

/** Día de calendario de hoy en El Salvador, `AAAA-MM-DD`. Misma regla que el servidor (`salvadorDay`): a las 6 de la tarde local el día NO cambia. */
export function salvadorDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

const dayNumber = (isoDay: string) => Math.floor(Date.parse(`${isoDay}T00:00:00Z`) / DAY_MS);

/** Días que faltan para la fecha límite (0 = vence hoy; negativo = ya venció). La fecha límite es un día guardado a las 00:00 UTC. */
export function daysLeft(dueDate: string, now: Date): number {
  return dayNumber(dueDate.slice(0, 10)) - dayNumber(salvadorDay(now));
}

/** «Vence hoy», «Vence mañana», «Vence en 3 días», «Venció ayer», «Venció hace 3 días». */
export function dueSentence(left: number): string {
  if (left > 1) return `Vence en ${left} días`;
  if (left === 1) return 'Vence mañana';
  if (left === 0) return 'Vence hoy';
  return left === -1 ? 'Venció ayer' : `Venció hace ${-left} días`;
}

/** ¿Está atrasado? Solo lo que espera al auditado y ya pasó su día. (Un rechazado con fecha pasada es «necesita ajustes» y a la vez atrasado.) */
export function isLate(item: Pick<PortalItem, 'status' | 'dueDate'>, now: Date): boolean {
  return isAwaiting(item.status) && daysLeft(item.dueDate, now) < 0;
}

/** Vence en los próximos 6 días (incluido hoy) y todavía espera al auditado. */
export function isDueSoon(item: Pick<PortalItem, 'status' | 'dueDate'>, now: Date): boolean {
  if (!isAwaiting(item.status)) return false;
  const d = daysLeft(item.dueDate, now);
  return d >= 0 && d <= 6;
}

// ─── Avance ──────────────────────────────────────────────────────────────────
export interface PortalProgress {
  total: number;
  applicable: number;
  accepted: number;
  /** Entregados o aceptados («Entregaste N de M»). */
  received: number;
  awaiting: number;
  toReview: number;
  overdue: number;
  needsFixes: number;
  /** null si no hay nada que pedir. Se redondea hacia abajo: 100 % solo si de verdad está todo. */
  percentAccepted: number | null;
}

/** Igual que `packageProgress` del servidor: los «no aplica» salen del denominador. Se calcula aquí para que el avance no dependa de un campo opcional. */
export function packageProgress(items: Pick<PortalItem, 'status' | 'dueDate'>[], now: Date): PortalProgress {
  const applicable = items.filter((i) => i.status !== 'NOT_APPLICABLE');
  const accepted = applicable.filter((i) => i.status === 'ACCEPTED').length;
  const received = applicable.filter((i) => i.status === 'ACCEPTED' || i.status === 'SUBMITTED').length;
  const awaiting = items.filter((i) => isAwaiting(i.status));
  return {
    total: items.length,
    applicable: applicable.length,
    accepted,
    received,
    awaiting: awaiting.length,
    toReview: items.filter((i) => i.status === 'SUBMITTED').length,
    overdue: awaiting.filter((i) => isLate(i, now)).length,
    needsFixes: items.filter((i) => i.status === 'REJECTED').length,
    percentAccepted: applicable.length === 0 ? (items.length > 0 ? 100 : null) : Math.floor((accepted * 100) / applicable.length),
  };
}

// ─── Pestañas y secciones ────────────────────────────────────────────────────
export type PortalTab = 'pending' | 'delivered' | 'accepted' | 'all';
export const TAB_LABEL: Record<PortalTab, string> = { pending: 'Pendientes', delivered: 'Entregados', accepted: 'Aceptados', all: 'Todos' };
export const TAB_ORDER: readonly PortalTab[] = ['pending', 'delivered', 'accepted', 'all'];

/** A qué pestaña pertenece un estado (la de «Aceptados» recoge también los «no aplica»: ambos están cerrados). */
export function tabOfStatus(s: PortalItemStatus): Exclude<PortalTab, 'all'> {
  if (isAwaiting(s)) return 'pending';
  if (s === 'SUBMITTED') return 'delivered';
  return 'accepted';
}

export function filterByTab<T extends Pick<PortalItem, 'status'>>(items: T[], tab: PortalTab): T[] {
  return tab === 'all' ? items : items.filter((i) => tabOfStatus(i.status) === tab);
}

export function tabCounts(items: Pick<PortalItem, 'status'>[]): Record<PortalTab, number> {
  const c: Record<PortalTab, number> = { pending: 0, delivered: 0, accepted: 0, all: items.length };
  for (const i of items) c[tabOfStatus(i.status)]++;
  return c;
}

/** Pestaña con que se abre: la de pendientes; si no queda nada pendiente, la de todos (para no abrir en una pestaña vacía). */
export function defaultTab(items: Pick<PortalItem, 'status'>[]): PortalTab {
  return items.some((i) => isAwaiting(i.status)) ? 'pending' : 'all';
}

export interface ItemGroup<T> { section: string | null; title: string; items: T[] }
export const NO_SECTION_TITLE = 'Sin sección';

/** Agrupa por sección en el ORDEN DE APARICIÓN; los que no tienen sección van al final. Dentro de cada una se conserva el orden recibido (posición). */
export function groupBySection<T extends Pick<PortalItem, 'section'>>(items: T[]): ItemGroup<T>[] {
  const order: string[] = [];
  const map = new Map<string, T[]>();
  const none: T[] = [];
  for (const it of items) {
    const name = (it.section ?? '').trim();
    if (!name) { none.push(it); continue; }
    if (!map.has(name)) { map.set(name, []); order.push(name); }
    map.get(name)!.push(it);
  }
  const groups: ItemGroup<T>[] = order.map((name) => ({ section: name, title: name, items: map.get(name)! }));
  if (none.length > 0) groups.push({ section: null, title: NO_SECTION_TITLE, items: none });
  return groups;
}

// ─── Archivos y mensajes por requerimiento ───────────────────────────────────
export const filesOfItem = (files: PortalFile[] | undefined, itemId: string): PortalFile[] => (files ?? []).filter((f) => f.itemId === itemId);
/** Adjuntos de la conversación general (sin requerimiento). */
export const generalFiles = (files: PortalFile[] | undefined): PortalFile[] => (files ?? []).filter((f) => !f.itemId);
/** Subidos a un requerimiento y todavía sin entregar. Los de un mensaje ya no son pendientes. */
export const pendingFilesOfItem = (files: PortalFile[] | undefined, itemId: string): PortalFile[] => filesOfItem(files, itemId).filter((f) => !f.submitted && !f.messageId);
/** Pendientes de la conversación general: viajan con el próximo mensaje general. */
export const pendingGeneralFiles = (files: PortalFile[] | undefined): PortalFile[] => generalFiles(files).filter((f) => !f.submitted && !f.messageId);
export const messagesOfItem = (messages: PortalMessage[] | undefined, itemId: string): PortalMessage[] => (messages ?? []).filter((m) => m.itemId === itemId);
export const generalMessages = (messages: PortalMessage[] | undefined): PortalMessage[] => (messages ?? []).filter((m) => !m.itemId);
/** Archivos de un mensaje del hilo (los entregados con un mensaje de nota cuelgan de él). */
export const filesOfMsg = (files: PortalFile[] | undefined, messageId: string): PortalFile[] => (files ?? []).filter((f) => f.messageId === messageId);
/** Entregados con un requerimiento y que no cuelgan de ningún mensaje (entrega sin nota). */
export const deliveredWithoutNote = (files: PortalFile[] | undefined, itemId: string): PortalFile[] => filesOfItem(files, itemId).filter((f) => f.submitted && !f.messageId);

export interface DeliveryRound { round: number; label: string; files: PortalFile[] }

/** Los archivos ya entregados de un requerimiento, por ronda: «Entrega 1», «Entrega 2 — tras ajustes». Nunca se reemplaza un archivo entregado (§8). */
export function deliveryRounds(files: PortalFile[] | undefined, itemId: string): DeliveryRound[] {
  const by = new Map<number, PortalFile[]>();
  for (const f of filesOfItem(files, itemId)) {
    if (!f.submitted) continue;
    by.set(f.round, [...(by.get(f.round) ?? []), f]);
  }
  return [...by.entries()]
    .sort(([a], [b]) => a - b)
    .map(([round, fs]) => ({ round, label: round === 0 ? 'Entrega 1' : `Entrega ${round + 1} — tras ajustes`, files: fs }));
}

/** Estado de un archivo de un requerimiento tal como lo ve el auditado. */
export function fileStateLabel(file: Pick<PortalFile, 'submitted' | 'round'>, item: Pick<PortalItem, 'status' | 'rejectionCount'>): string {
  if (!file.submitted) return 'Listo para entregar';
  if (file.round < item.rejectionCount) return 'Entregado · se pidieron ajustes';
  if (item.status === 'ACCEPTED') return 'Aceptado';
  if (item.status === 'SUBMITTED') return 'Recibido';
  return 'Entregado';
}

// ─── Entregar y terminar ─────────────────────────────────────────────────────
export const NOTE_MAX = 2000;
export const MESSAGE_MAX = 5000;

export interface DeliverInput { packageStatus: PortalPackage['status']; item: Pick<PortalItem, 'status'>; pendingCount: number; uploadingCount: number; note: string }

/** ¿Se puede entregar ya? Si no, el motivo (se muestra junto al botón). §5.1: hace falta ≥1 archivo pendiente del requerimiento o una nota. */
export function deliverProblem(i: DeliverInput): string | null {
  if (i.packageStatus === 'ACCEPTED') return 'Este requerimiento ya fue aceptado por completo.';
  if (isFinal(i.item.status)) return i.item.status === 'ACCEPTED' ? 'Este requerimiento ya fue aceptado.' : 'Este requerimiento no aplica: no hay nada que entregar.';
  if (i.uploadingCount > 0) return 'Espera a que terminen de subirse los archivos.';
  const note = i.note.trim();
  if (note.length > NOTE_MAX) return `La nota supera los ${NOTE_MAX} caracteres.`;
  if (i.pendingCount === 0 && !note) return 'Sube al menos un archivo o escribe una nota para poder entregar.';
  return null;
}

/** Los requerimientos que esperan al auditado (lo que el diálogo de «Terminé» lista). */
export const awaitingItems = <T extends Pick<PortalItem, 'status'>>(items: T[]): T[] => items.filter((i) => isAwaiting(i.status));

/**
 * ¿Se muestra «Terminé este paquete»? Solo si hay algo que espera al auditado y aún no avisó. Con un solo requerimiento no se ofrece: «Entregar» ya
 * deja el paquete en manos del equipo, y avisar que terminó sin entregar solo confundiría (decisión de interfaz; el servidor lo permitiría).
 */
export function canShowDone(pkg: Pick<PortalPackage, 'status' | 'clientDoneAt'>, items: Pick<PortalItem, 'status'>[]): boolean {
  if (pkg.status === 'ACCEPTED' || pkg.clientDoneAt) return false;
  return items.length >= 2 && awaitingItems(items).length > 0;
}

/** «Terminé» con requerimientos pendientes exige una nota que explique qué falta y por qué (decisión D2). */
export function doneProblem(awaitingCount: number, note: string): string | null {
  const n = note.trim();
  if (n.length > NOTE_MAX) return `La nota supera los ${NOTE_MAX} caracteres.`;
  if (awaitingCount > 0 && !n) return 'Explica qué falta y por qué: es obligatorio mientras queden requerimientos pendientes.';
  return null;
}

/** Texto de un conteo: «1 requerimiento», «3 requerimientos». */
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// ─── Errores de la API ───────────────────────────────────────────────────────
/** 404 de un REQUERIMIENTO (borrado o de otro paquete) — no es lo mismo que el 404 del enlace inválido, que sí cierra la página. */
export function isItemGone(err: unknown): boolean {
  return err instanceof PortalApiError && err.status === 404 && /requerimiento no encontrado/i.test(err.message);
}

export type PortalOpAction = PortalErrorAction | { action: 'inline'; message: string; refresh: true };

/**
 * Qué hacer ante el error de una operación con sesión: sesión vencida → volver a pedir el código; enlace inválido o vencido → pantalla final;
 * requerimiento que ya no existe o conflicto (409: ya aceptado, ya entregado…) → mensaje claro y la lista se actualiza.
 */
export function classifyOperationError(err: unknown, fallback: string): PortalOpAction {
  if (isItemGone(err)) return { action: 'inline', message: 'Este requerimiento ya no está en la lista. Actualizamos la página.', refresh: true };
  const a = classifyApiError(err, 'session');
  if (err instanceof PortalApiError && (err.status === 409 || err.status === 422) && a.action === 'inline') {
    return { action: 'inline', message: err.message || fallback, refresh: true };
  }
  if (a.action === 'inline' && !a.message) return { action: 'inline', message: fallback };
  return a;
}

// ─── Límites de archivos por requerimiento (D3; el servidor manda: esto solo da un mensaje antes de gastar la subida) ───
export const ITEM_FILE_LIMITS = { maxFiles: 20, maxTotalBytes: 100 * 1024 * 1024 } as const;

/** Mensaje si un archivo más rebasaría el tope del requerimiento, o null. `queued` = archivos en cola o subiéndose para ese requerimiento. */
export function itemLimitProblem(
  serverFiles: Pick<PortalFile, 'sizeBytes'>[],
  queued: { size: number }[],
  file: { name: string; size: number },
): string | null {
  const count = serverFiles.length + queued.length;
  if (count + 1 > ITEM_FILE_LIMITS.maxFiles) return `«${file.name}»: este requerimiento ya tiene el máximo de ${ITEM_FILE_LIMITS.maxFiles} archivos. Entrega lo que tienes y, si necesitas más, escríbele al equipo.`;
  const bytes = serverFiles.reduce((a, f) => a + f.sizeBytes, 0) + queued.reduce((a, f) => a + f.size, 0);
  if (bytes + file.size > ITEM_FILE_LIMITS.maxTotalBytes) return `«${file.name}»: con este archivo se superarían los ${ITEM_FILE_LIMITS.maxTotalBytes / 1024 / 1024} MB de este requerimiento.`;
  return null;
}

/**
 * ¿El servidor ya tiene este archivo? Se usa antes de reintentar una subida cuyo resultado no se pudo confirmar (red caída o tiempo agotado: el
 * servidor pudo haberlo guardado) para NO duplicarlo. Compara requerimiento, nombre y que se haya registrado después de que empezó la subida.
 */
export function alreadyOnServer(
  files: Pick<PortalFile, 'itemId' | 'originalName' | 'createdAt' | 'submitted'>[] | undefined,
  entry: { itemId: string | null; name: string; startedAt: number },
  skewMs = 60_000,
): boolean {
  return (files ?? []).some((f) =>
    (f.itemId ?? null) === entry.itemId && f.originalName === entry.name && !f.submitted && Date.parse(f.createdAt) >= entry.startedAt - skewMs);
}
