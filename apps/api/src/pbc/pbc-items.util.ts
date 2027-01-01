/**
 * Reglas puras de los ítems y paquetes del portal PBC (docs/requerimientos-f2-diseno.md, §4.3, §5 y §9.3, fase F2).
 * Sin Prisma, sin reloj propio y sin efectos: todo lo que depende de la hora recibe `now`, para probarlo con fechas fijas.
 *
 * Los estados son uniones de cadenas propias (no tipos de `@prisma/client`): este archivo no depende del esquema. Los valores coinciden con los enums
 * `PbcItemStatus` y `PbcRequestStatus` de la base; si un enum cambia, el compilador lo avisa donde un servicio pase el valor de Prisma a estas funciones.
 */
import { daysLeft, LAST_REMINDER_DAYS_LEFT, overdueCutoff, ReminderStage, reminderStageFor } from './pbc-reminders.util';
import { PBC_DUE_THIS_WEEK_DAYS } from './pbc-limits';

// ── Tipos ────────────────────────────────────────────────────────────────────────────────────────────────────────
export type PbcItemStatus = 'PENDING' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED' | 'OVERDUE' | 'NOT_APPLICABLE';
/** Estado del paquete (= `PbcRequestStatus`): se DERIVA de los ítems, nunca se escribe a mano fuera de `recomputePackage`. */
export type PbcPackageStatus = 'PENDING' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED' | 'OVERDUE';
export type PbcReviewDecision = 'ACCEPT' | 'REJECT' | 'NOT_APPLICABLE' | 'REOPEN';

export const ITEM_STATUSES: readonly PbcItemStatus[] = ['PENDING', 'SUBMITTED', 'ACCEPTED', 'REJECTED', 'OVERDUE', 'NOT_APPLICABLE'];
export const REVIEW_DECISIONS: readonly PbcReviewDecision[] = ['ACCEPT', 'REJECT', 'NOT_APPLICABLE', 'REOPEN'];

/** El auditado tiene que hacer algo. */
export const AWAITING_CLIENT = ['PENDING', 'OVERDUE', 'REJECTED'] as const;
/** Ítem cerrado: nadie tiene nada más que hacer (salvo que el equipo lo reabra). */
export const FINAL = ['ACCEPTED', 'NOT_APPLICABLE'] as const;

export const isAwaitingClient = (status: PbcItemStatus): boolean => (AWAITING_CLIENT as readonly string[]).includes(status);
export const isFinal = (status: PbcItemStatus): boolean => (FINAL as readonly string[]).includes(status);

// ── Transiciones del ítem (§5.1) ─────────────────────────────────────────────────────────────────────────────────
/**
 * Decisiones del equipo: `ALLOWED[decisión]` = estados desde los que se permite. Se comprueba BAJO el candado del paquete.
 * El equipo no acepta ni rechaza algo que no está entregado (D7: lo pedido nunca se acepta por fuera sin registrarlo).
 */
export const ALLOWED: Readonly<Record<PbcReviewDecision, readonly PbcItemStatus[]>> = {
  ACCEPT: ['SUBMITTED'],
  REJECT: ['SUBMITTED'],
  NOT_APPLICABLE: ['PENDING', 'OVERDUE', 'REJECTED', 'SUBMITTED'],
  REOPEN: ['ACCEPTED', 'NOT_APPLICABLE'],
};

/** El auditado entrega (o agrega a una entrega ya hecha) desde estos estados. Sobre ACCEPTED o NOT_APPLICABLE es 409. */
export const DELIVER_FROM: readonly PbcItemStatus[] = ['PENDING', 'OVERDUE', 'REJECTED', 'SUBMITTED'];

export const canReview = (decision: PbcReviewDecision, from: PbcItemStatus): boolean => ALLOWED[decision].includes(from);

/** Todas las decisiones salvo ACCEPT exigen motivo (REJECT: 1–2000 caracteres; NOT_APPLICABLE y REOPEN: obligatorio). */
export const reasonRequired = (decision: PbcReviewDecision): boolean => decision !== 'ACCEPT';

export interface ReviewPlan {
  /** Estado al que pasa el ítem. */
  to: PbcItemStatus;
  /** `rejectionCount + 1` (= nueva ronda de entrega). */
  bumpsRejectionCount: boolean;
  /** `clientDoneAt = null` del paquete (el auditado tendrá que volver a decir «Terminé»). */
  clearsClientDone: boolean;
  /** Correo «necesita ajustes» al auditado. Aceptar y «no aplica» no mandan correo; reabrir un «no aplica» tampoco (el equipo usa «Avisar al cliente»). */
  emailsClient: boolean;
  /** `notApplicableReason = null`. */
  clearsNotApplicableReason: boolean;
}

/**
 * Qué pasa cuando el equipo decide sobre un ítem. `null` = transición inválida (el servicio responde 409).
 * REOPEN de un «no aplica» vuelve a PENDING, o a OVERDUE si su fecha ya pasó (día de El Salvador, igual que el cron de vencidas).
 */
export function planReview(decision: PbcReviewDecision, from: PbcItemStatus, dueDate: Date, now: Date): ReviewPlan | null {
  if (!canReview(decision, from)) return null;
  switch (decision) {
    case 'ACCEPT':
      return { to: 'ACCEPTED', bumpsRejectionCount: false, clearsClientDone: false, emailsClient: false, clearsNotApplicableReason: false };
    case 'REJECT':
      return { to: 'REJECTED', bumpsRejectionCount: true, clearsClientDone: true, emailsClient: true, clearsNotApplicableReason: false };
    case 'NOT_APPLICABLE':
      return { to: 'NOT_APPLICABLE', bumpsRejectionCount: false, clearsClientDone: false, emailsClient: false, clearsNotApplicableReason: false };
    case 'REOPEN':
      // Reabrir algo ACEPTADO es pedir una corrección: se trata como un rechazo (ronda nueva y correo).
      if (from === 'ACCEPTED') {
        return { to: 'REJECTED', bumpsRejectionCount: true, clearsClientDone: true, emailsClient: true, clearsNotApplicableReason: false };
      }
      return {
        to: daysLeft(dueDate, now) < 0 ? 'OVERDUE' : 'PENDING',
        bumpsRejectionCount: false,
        clearsClientDone: true,
        emailsClient: false,
        clearsNotApplicableReason: true,
      };
  }
}

/** ¿Puede el auditado entregar este ítem? El paquete aceptado es de solo lectura; el ítem debe estar en un estado desde el que se entrega. */
export const canClientDeliver = (itemStatus: PbcItemStatus, packageStatus: PbcPackageStatus): boolean =>
  packageStatus !== 'ACCEPTED' && DELIVER_FROM.includes(itemStatus);

/** Una entrega necesita al menos un archivo pendiente del ítem o una nota con texto (ya limpia con `cleanText`). */
export const hasDeliverableContent = (pendingFileCount: number, note: string | null | undefined): boolean =>
  pendingFileCount > 0 || (typeof note === 'string' && note.trim().length > 0);

/**
 * Por qué el auditado no puede pulsar «Terminé este paquete» (409), o `null` si puede. D2: se permite con ítems pendientes (con nota obligatoria, ver
 * `doneRequiresNote`). Un paquete vacío no tiene nada que terminar: se bloquea para no mandar un aviso al equipo por nada.
 */
export function doneBlockReason(
  packageStatus: PbcPackageStatus,
  clientDoneAt: Date | null,
  itemCount: number,
): 'PACKAGE_ACCEPTED' | 'ALREADY_DONE' | 'NO_ITEMS' | null {
  if (packageStatus === 'ACCEPTED') return 'PACKAGE_ACCEPTED';
  if (clientDoneAt) return 'ALREADY_DONE';
  if (itemCount === 0) return 'NO_ITEMS';
  return null;
}

/** «Terminé» con algo que aún espera al auditado exige una nota que explique qué falta y por qué. */
export const doneRequiresNote = (items: { status: PbcItemStatus }[]): boolean => items.some((i) => isAwaitingClient(i.status));

/** El cron de vencidas: solo PENDING (un REJECTED con fecha pasada sigue siendo «necesita ajustes») y solo cuando el día límite ya terminó. */
export const canMarkOverdue = (status: PbcItemStatus, dueDate: Date, now: Date): boolean =>
  status === 'PENDING' && dueDate.getTime() < overdueCutoff(now).getTime();

/** Cambiar la fecha de un ítem OVERDUE a hoy o después lo devuelve a PENDING; cualquier otro caso conserva el estado (lo demás lo recalcula el cron). */
export const statusAfterDueDateChange = (status: PbcItemStatus, newDueDate: Date, now: Date): PbcItemStatus =>
  status === 'OVERDUE' && daysLeft(newDueDate, now) >= 0 ? 'PENDING' : status;

/** Título, descripción, sección y código solo se cambian mientras el ítem espera la primera entrega: lo pedido no se reescribe después. */
export const canEditContent = (status: PbcItemStatus): boolean => status === 'PENDING' || status === 'OVERDUE';

/** La fecha y la prioridad se cambian en cualquier estado no final. */
export const canEditSchedule = (status: PbcItemStatus): boolean => !isFinal(status);

/** Solo se borra un ítem que sigue sin entregar y sin rastro: sin archivos de ninguna ronda y sin mensajes. */
export const canDeleteItem = (status: PbcItemStatus, fileCount: number, messageCount: number): boolean =>
  (status === 'PENDING' || status === 'OVERDUE') && fileCount === 0 && messageCount === 0;

// ── Estado y avance del paquete (§4.3) ───────────────────────────────────────────────────────────────────────────
/** Estado del paquete a partir de sus ítems. ORDEN ESTRICTO: la primera regla que se cumple gana. */
export function derivePackageStatus(items: { status: PbcItemStatus }[], clientDoneAt: Date | null): PbcPackageStatus {
  if (items.length === 0) return 'PENDING'; //                                                    1. paquete vacío
  if (items.every((i) => isFinal(i.status))) return 'ACCEPTED'; //                                2. todo cerrado (incluye «todo no aplica»)
  if (clientDoneAt) return 'SUBMITTED'; //                                                        3. el auditado dijo «terminé»: le toca al equipo
  if (items.some((i) => i.status === 'REJECTED')) return 'REJECTED'; //                           4. hay algo que corregir
  if (!items.some((i) => i.status === 'PENDING' || i.status === 'OVERDUE')) return 'SUBMITTED'; // 5. nada espera al auditado
  if (items.some((i) => i.status === 'OVERDUE')) return 'OVERDUE'; //                             6.
  return 'PENDING'; //                                                                            7.
}

export interface PackageProgress {
  total: number;
  /** Ítems que cuentan para el avance (todo menos «no aplica»). */
  applicable: number;
  accepted: number;
  /** Aceptados + entregados sin revisar. */
  received: number;
  awaitingClient: number;
  toReview: number;
  overdue: number;
  dueThisWeek: number;
  /** Número principal del tablero; `null` solo si el paquete no tiene ítems. */
  percentAccepted: number | null;
  /** Secundario: «recibido». */
  percentReceived: number | null;
}

/**
 * Avance. Los «no aplica» salen del denominador. Solo lo ACEPTADO cuenta como hecho; lo entregado sin revisar se muestra aparte como «recibido».
 * Se redondea HACIA ABAJO: 39,9 % nunca se muestra como 40 %, y 100 % solo si de verdad está todo. Si todo es «no aplica» → 100 %; sin ítems → null.
 * `overdue` cuenta lo que espera al auditado y ya pasó su día límite (en un ítem OVERDUE la fecha siempre ya pasó: el estado vuelve a PENDING si se mueve la fecha).
 */
export function packageProgress(items: { status: PbcItemStatus; dueDate: Date }[], now: Date): PackageProgress {
  const applicable = items.filter((i) => i.status !== 'NOT_APPLICABLE');
  const accepted = applicable.filter((i) => i.status === 'ACCEPTED').length;
  const received = applicable.filter((i) => i.status === 'ACCEPTED' || i.status === 'SUBMITTED').length;
  const awaiting = items.filter((i) => isAwaitingClient(i.status));
  const pct = (n: number): number | null =>
    applicable.length === 0 ? (items.length > 0 ? 100 : null) : Math.floor((n * 100) / applicable.length);
  return {
    total: items.length,
    applicable: applicable.length,
    accepted,
    received,
    awaitingClient: awaiting.length,
    toReview: items.filter((i) => i.status === 'SUBMITTED').length,
    overdue: awaiting.filter((i) => daysLeft(i.dueDate, now) < 0).length,
    dueThisWeek: awaiting.filter((i) => {
      const d = daysLeft(i.dueDate, now);
      return d >= 0 && d <= PBC_DUE_THIS_WEEK_DAYS;
    }).length,
    percentAccepted: pct(accepted),
    percentReceived: pct(received),
  };
}

/** Fecha más próxima de lo que espera al auditado; null si nada. Ancla de los recordatorios. */
export function nextClientDue(items: { status: PbcItemStatus; dueDate: Date }[]): Date | null {
  let min: Date | null = null;
  for (const i of items) {
    if (isAwaitingClient(i.status) && (min === null || i.dueDate.getTime() < min.getTime())) min = i.dueDate;
  }
  return min ? new Date(min.getTime()) : null;
}

/**
 * Ancla de los recordatorios: la fecha más próxima que todavía tiene recordatorios por mandar (el último sale 3 días después de vencer). Así un
 * requerimiento muy atrasado no apaga los avisos de los que vencen después. Si todas las fechas ya agotaron los suyos, la más próxima.
 */
export function reminderAnchorFor(items: { status: PbcItemStatus; dueDate: Date }[], now: Date): Date | null {
  return nextClientDue(items.filter((i) => daysLeft(i.dueDate, now) >= LAST_REMINDER_DAYS_LEFT)) ?? nextClientDue(items);
}

/** El enlace del portal sirve hasta 30 días después de la fecha límite más lejana del paquete (decisión 2026-10-18, ampliada 2027-01-01). */
const PORTAL_LINK_GRACE_MS = 30 * 24 * 3600 * 1000;
export const portalExpiryFor = (dates: Date[]): Date => new Date(Math.max(...dates.map((d) => d.getTime())) + PORTAL_LINK_GRACE_MS);

export interface ReminderAnchorPatch {
  reminderAnchor?: Date | null;
  reminderStage?: ReminderStage;
  reminderFailures?: 0;
}

/**
 * Paso 3 de `recomputePackage` (§4.3): qué cambia en la ancla de recordatorios del paquete. Devuelve solo los campos que hay que escribir ({} = nada).
 *  - nada espera al auditado → ancla null (la etapa no se toca);
 *  - ancla vacía → se fija sin tocar la etapa (paquete nuevo: etapa 0, como F1);
 *  - ancla en otro día → se fija y la etapa pasa a la de HOY con fallos en 0 (no se repite una etapa ya pasada);
 *  - `resetStageToToday` (rechazo y «reabrir») → además la etapa se recalcula contra la ancla vigente, con fallos en 0 (regla de F1 en `review`).
 */
export function planReminderAnchor(args: {
  currentAnchor: Date | null;
  next: Date | null;
  now: Date;
  resetStageToToday?: boolean;
}): ReminderAnchorPatch {
  const { currentAnchor, next, now, resetStageToToday } = args;
  if (next === null) return currentAnchor === null ? {} : { reminderAnchor: null };
  const patch: ReminderAnchorPatch = {};
  const changedDay = currentAnchor !== null && currentAnchor.getTime() !== next.getTime();
  if (currentAnchor === null || changedDay) patch.reminderAnchor = next;
  if (changedDay || resetStageToToday) {
    patch.reminderStage = reminderStageFor(daysLeft(next, now));
    patch.reminderFailures = 0;
  }
  return patch;
}

// ── Texto (§9.3) ─────────────────────────────────────────────────────────────────────────────────────────────────
/** Error de validación de `cleanText`: el servicio lo traduce a 422 con `message` (en español, listo para mostrar). */
export class PbcTextError extends Error {
  constructor(message: string, readonly code: 'TOO_LONG' | 'NOT_TEXT') {
    super(message);
    this.name = 'PbcTextError';
  }
}

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g; // C0 y C1 salvo \t (09) y \n (0A); \r se normaliza antes
const INVISIBLE_AND_BIDI = /[​-‏‪-‮⁦-⁩﻿]/g;
const LONE_SURROGATES = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * Limpia un texto libre antes de guardarlo (título, descripción, sección, código, motivos, notas, nombres de plantilla):
 * quita caracteres de control salvo `\n` y `\t`, ceros de ancho y marcas de dirección (U+200B–U+200F, U+202A–U+202E, U+2066–U+2069, U+FEFF) y
 * sustitutos sueltos (UTF-16 inválido, que la base rechaza); normaliza a NFC; recorta espacios; colapsa más de 2 saltos de línea seguidos.
 * Si lo que queda es más largo que `max` (en unidades UTF-16, como `@MaxLength`) lanza `PbcTextError`: no se trunca en silencio.
 * Puede devolver '' (el que lo llama decide si un texto vacío es válido).
 */
export function cleanText(s: string, max: number): string {
  if (typeof s !== 'string') throw new PbcTextError('El texto no es válido.', 'NOT_TEXT');
  const out = s
    .replace(/\r\n?/g, '\n') // CRLF y CR suelto → salto de línea (si no, un CR suelto uniría dos líneas al quitarlo como control)
    .replace(CONTROL_CHARS, '')
    .replace(INVISIBLE_AND_BIDI, '')
    .replace(LONE_SURROGATES, '')
    .normalize('NFC')
    .trim()
    .replace(/\n{3,}/g, '\n\n');
  if (out.length > max) throw new PbcTextError(`El texto no puede pasar de ${max} caracteres.`, 'TOO_LONG');
  return out;
}

/**
 * Defensa contra inyección de fórmulas al exportar a Excel: si el texto empieza con `=`, `+`, `-`, `@`, tabulación o retorno de carro se antepone `'`
 * (en un .xlsx una cadena no se evalúa, pero el usuario puede guardarlo como CSV). null/undefined → ''. Solo para texto: nunca se escribe `{ formula }`.
 */
export function safeCellText(value: string | null | undefined): string {
  if (value === null || value === undefined) return '';
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}
