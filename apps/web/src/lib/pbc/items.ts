/**
 * Lógica pura del tablero de requerimientos del portal PBC (fase F2; docs/requerimientos-f2-diseno.md §5, §6.2 y §7.1).
 * Sin React, sin red y sin reloj propio: todo lo que depende de la hora recibe `now`, para probarlo con fechas fijas.
 * La verdad la tiene siempre el servidor (estados, avance, transiciones válidas): esto solo ayuda a mostrarlo y a no ofrecer lo que de todas formas
 * se rechazaría con un 409. Los mismos textos de estado salen de UNA tabla: `PBC_ITEM_STATUS_CONFIG`.
 */
import type {
  PbcFileInfo, PbcImportPreview, PbcItemInput, PbcItemPriority, PbcItemStatus, PbcItemView, PbcMessage, PbcPackageEvent, PbcProgress,
  PbcReviewDecision,
} from '@/hooks/usePbc';

// ─── Etiquetas ────────────────────────────────────────────────────────────────
/** Estado de un ítem: una sola tabla para etiqueta y colores (mismo formato que `PBC_STATUS_CONFIG`, la del paquete). */
export const PBC_ITEM_STATUS_CONFIG: Record<PbcItemStatus, { label: string; color: string; bg: string; dot: string }> = {
  PENDING:        { label: 'Pendiente',        color: 'text-amber-700',   bg: 'bg-amber-50 border-amber-200',     dot: 'bg-amber-400' },
  SUBMITTED:      { label: 'Entregado',        color: 'text-blue-700',    bg: 'bg-blue-50 border-blue-200',       dot: 'bg-blue-500' },
  ACCEPTED:       { label: 'Aceptado',         color: 'text-emerald-700', bg: 'bg-emerald-50 border-emerald-200', dot: 'bg-emerald-500' },
  REJECTED:       { label: 'Necesita ajustes', color: 'text-red-700',     bg: 'bg-red-50 border-red-200',         dot: 'bg-red-500' },
  OVERDUE:        { label: 'Vencido',          color: 'text-red-700',     bg: 'bg-red-50 border-red-200',         dot: 'bg-red-600' },
  NOT_APPLICABLE: { label: 'No aplica',        color: 'text-gray-600',    bg: 'bg-gray-50 border-gray-200',       dot: 'bg-gray-400' },
};

export const PBC_PRIORITY_CONFIG: Record<PbcItemPriority, { label: string; color: string }> = {
  HIGH:   { label: 'Alta',  color: 'text-red-700' },
  MEDIUM: { label: 'Media', color: 'text-gray-700' },
  LOW:    { label: 'Baja',  color: 'text-gray-500' },
};
export const PRIORITIES: readonly PbcItemPriority[] = ['HIGH', 'MEDIUM', 'LOW'];

export const REVIEW_DECISION_LABEL: Record<PbcReviewDecision, string> = {
  ACCEPT: 'Aceptar',
  REJECT: 'Pedir ajustes',
  NOT_APPLICABLE: 'No aplica',
  REOPEN: 'Reabrir',
};

// ─── Estados: grupos y transiciones (espejo de `pbc-items.util.ts` del API) ───
export const AWAITING_CLIENT: readonly PbcItemStatus[] = ['PENDING', 'OVERDUE', 'REJECTED'];
export const FINAL_STATUSES: readonly PbcItemStatus[] = ['ACCEPTED', 'NOT_APPLICABLE'];
export const isAwaitingClient = (s: PbcItemStatus): boolean => AWAITING_CLIENT.includes(s);
export const isFinalStatus = (s: PbcItemStatus): boolean => FINAL_STATUSES.includes(s);

/** Estados desde los que el equipo puede tomar cada decisión (el servidor la comprueba de nuevo bajo candado; es «todo o nada»). */
export const ALLOWED_FROM: Readonly<Record<PbcReviewDecision, readonly PbcItemStatus[]>> = {
  ACCEPT: ['SUBMITTED'],
  REJECT: ['SUBMITTED'],
  NOT_APPLICABLE: ['PENDING', 'OVERDUE', 'REJECTED', 'SUBMITTED'],
  REOPEN: ['ACCEPTED', 'NOT_APPLICABLE'],
};

/** Todas las decisiones salvo aceptar exigen un motivo. */
export const reasonRequired = (d: PbcReviewDecision): boolean => d !== 'ACCEPT';

/** Título, descripción, sección y código solo se cambian mientras el ítem espera su primera entrega. */
export const canEditContent = (s: PbcItemStatus): boolean => s === 'PENDING' || s === 'OVERDUE';
/** La fecha y la prioridad se cambian en cualquier estado no final. */
export const canEditSchedule = (s: PbcItemStatus): boolean => !isFinalStatus(s);
/** Solo se borra un ítem sin entregar y sin archivos ni mensajes. */
export const canDeleteItem = (i: Pick<PbcItemView, 'status' | 'fileCount' | 'messageCount'>): boolean =>
  (i.status === 'PENDING' || i.status === 'OVERDUE') && i.fileCount === 0 && i.messageCount === 0;

export interface Availability {
  /** Se puede aplicar a toda la selección. */
  ok: boolean;
  eligible: number;
  blocked: number;
  /** Por qué no (en español, para mostrar junto al botón deshabilitado). */
  message: string | null;
}

const WHY_BLOCKED: Record<PbcReviewDecision, string> = {
  ACCEPT: 'no están entregados',
  REJECT: 'no están entregados',
  NOT_APPLICABLE: 'ya están aceptados o marcados como no aplica',
  REOPEN: 'no están aceptados ni marcados como no aplica',
};

/** ¿Vale la decisión para toda la selección? Deshabilita el botón con una explicación, en vez de dejar que el servidor responda 409. */
export function decisionAvailability(selected: readonly Pick<PbcItemView, 'status'>[], decision: PbcReviewDecision): Availability {
  const eligible = selected.filter((i) => ALLOWED_FROM[decision].includes(i.status)).length;
  const blocked = selected.length - eligible;
  if (selected.length === 0) return { ok: false, eligible, blocked, message: 'Elige al menos un requerimiento.' };
  if (blocked === 0) return { ok: true, eligible, blocked, message: null };
  return { ok: false, eligible, blocked, message: `${blocked} de los seleccionados ${WHY_BLOCKED[decision]}.` };
}

export function deleteAvailability(selected: readonly Pick<PbcItemView, 'status' | 'fileCount' | 'messageCount'>[]): Availability {
  const eligible = selected.filter(canDeleteItem).length;
  const blocked = selected.length - eligible;
  if (selected.length === 0) return { ok: false, eligible, blocked, message: 'Elige al menos un requerimiento.' };
  if (blocked === 0) return { ok: true, eligible, blocked, message: null };
  return { ok: false, eligible, blocked, message: `${blocked} de los seleccionados ya tienen entrega, archivos o mensajes y no se pueden eliminar.` };
}

export function scheduleAvailability(selected: readonly Pick<PbcItemView, 'status'>[]): Availability {
  const eligible = selected.filter((i) => canEditSchedule(i.status)).length;
  const blocked = selected.length - eligible;
  if (selected.length === 0) return { ok: false, eligible, blocked, message: 'Elige al menos un requerimiento.' };
  if (blocked === 0) return { ok: true, eligible, blocked, message: null };
  return { ok: false, eligible, blocked, message: `${blocked} de los seleccionados ya están cerrados y no admiten cambio de fecha.` };
}

// ─── Fechas (día de El Salvador, igual que el servidor) ───────────────────────
const TZ = 'America/El_Salvador';
const DAY_MS = 24 * 3600 * 1000;

/** Día de calendario de hoy en El Salvador, como `AAAA-MM-DD`. */
export function salvadorDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
const dayNumber = (iso: string) => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY_MS);

/** Días que faltan para el día límite (0 = vence hoy; negativo = ya venció). `due` es el ISO que manda la API (medianoche UTC). */
export function daysLeft(due: string, now: Date): number {
  return dayNumber(due) - dayNumber(salvadorDay(now));
}

/** Un ítem con fecha en los próximos 0 a 6 días cuenta como «vence esta semana». */
export const DUE_SOON_DAYS = 6;

export type DueTone = 'overdue' | 'soon' | 'normal' | 'closed';

/** Rojo si espera al auditado y ya pasó su día; ámbar si vence en 6 días o menos; lo cerrado no se marca. Lo entregado espera al equipo, no al cliente. */
export function dueTone(item: Pick<PbcItemView, 'status' | 'dueDate'>, now: Date): DueTone {
  if (isFinalStatus(item.status)) return 'closed';
  if (!isAwaitingClient(item.status)) return 'normal';
  const left = daysLeft(item.dueDate, now);
  if (left < 0) return 'overdue';
  return left <= DUE_SOON_DAYS ? 'soon' : 'normal';
}

/** «Vence hoy», «Vence en 3 días», «Venció hace 2 días». */
export function dueSentence(left: number): string {
  if (left > 1) return `Vence en ${left} días`;
  if (left === 1) return 'Vence mañana';
  if (left === 0) return 'Vence hoy';
  return left === -1 ? 'Venció ayer' : `Venció hace ${-left} días`;
}

// ─── Filtros del tablero ──────────────────────────────────────────────────────
export type ItemFilter = 'all' | 'toReview' | 'awaiting' | 'dueSoon' | 'overdue' | 'accepted' | 'notApplicable';

export const ITEM_FILTERS: readonly { key: ItemFilter; label: string }[] = [
  { key: 'all', label: 'Todos' },
  { key: 'toReview', label: 'Por revisar' },
  { key: 'awaiting', label: 'Esperan al cliente' },
  { key: 'dueSoon', label: 'Vencen esta semana' },
  { key: 'overdue', label: 'Atrasados' },
  { key: 'accepted', label: 'Aceptados' },
  { key: 'notApplicable', label: 'No aplica' },
];

export function matchesFilter(item: Pick<PbcItemView, 'status' | 'dueDate'>, filter: ItemFilter, now: Date): boolean {
  switch (filter) {
    case 'all': return true;
    case 'toReview': return item.status === 'SUBMITTED';
    case 'awaiting': return isAwaitingClient(item.status);
    case 'dueSoon': return dueTone(item, now) === 'soon';
    case 'overdue': return dueTone(item, now) === 'overdue';
    case 'accepted': return item.status === 'ACCEPTED';
    case 'notApplicable': return item.status === 'NOT_APPLICABLE';
  }
}

/** Minúsculas y sin tildes: «Conciliación» se encuentra escribiendo «conciliacion». */
export const normalizeSearch = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export function matchesSearch(item: Pick<PbcItemView, 'title' | 'code' | 'section'>, query: string): boolean {
  const q = normalizeSearch(query);
  if (!q) return true;
  return [item.title, item.code ?? '', item.section ?? ''].some((v) => normalizeSearch(v).includes(q));
}

export function filterItems<T extends PbcItemView>(items: readonly T[], opts: { filter: ItemFilter; search: string }, now: Date): T[] {
  return items.filter((i) => matchesFilter(i, opts.filter, now) && matchesSearch(i, opts.search));
}

export function countByFilter(items: readonly PbcItemView[], now: Date): Record<ItemFilter, number> {
  const out = { all: 0, toReview: 0, awaiting: 0, dueSoon: 0, overdue: 0, accepted: 0, notApplicable: 0 } as Record<ItemFilter, number>;
  for (const f of ITEM_FILTERS) out[f.key] = items.filter((i) => matchesFilter(i, f.key, now)).length;
  return out;
}

// ─── Secciones y orden ────────────────────────────────────────────────────────
export const NO_SECTION_LABEL = 'Sin sección';
export const sectionKeyOf = (i: Pick<PbcItemView, 'section'>): string => (i.section ?? '').trim();

export interface SectionGroup<T> {
  /** '' = sin sección. */
  key: string;
  label: string;
  items: T[];
}

/** Agrupa por sección en el orden de aparición; «Sin sección» al final. */
export function groupBySection<T extends Pick<PbcItemView, 'section'>>(items: readonly T[]): SectionGroup<T>[] {
  const map = new Map<string, T[]>();
  for (const i of items) {
    const k = sectionKeyOf(i);
    map.set(k, [...(map.get(k) ?? []), i]);
  }
  const groups: SectionGroup<T>[] = [];
  for (const [key, list] of map) if (key !== '') groups.push({ key, label: key, items: list });
  const none = map.get('');
  if (none) groups.push({ key: '', label: NO_SECTION_LABEL, items: none });
  return groups;
}

/**
 * Nuevo orden completo de ids al subir (-1) o bajar (+1) un ítem DENTRO de su sección: intercambia posición con el vecino de la misma sección más cercano.
 * Devuelve `null` si ya está en el extremo. `items` debe venir en el orden actual (`position`) y completo: el servidor exige todos los ids.
 */
export function moveWithinSection(items: readonly Pick<PbcItemView, 'id' | 'section'>[], id: string, dir: -1 | 1): string[] | null {
  const idx = items.findIndex((i) => i.id === id);
  if (idx < 0) return null;
  const key = sectionKeyOf(items[idx]);
  let j = idx + dir;
  while (j >= 0 && j < items.length && sectionKeyOf(items[j]) !== key) j += dir;
  if (j < 0 || j >= items.length) return null;
  const ids = items.map((i) => i.id);
  [ids[idx], ids[j]] = [ids[j], ids[idx]];
  return ids;
}

// ─── Avance ───────────────────────────────────────────────────────────────────
export const percentText = (pct: number | null): string => (pct === null ? '—' : `${pct} %`);

/** Texto del encabezado: lo aceptado es lo hecho; lo entregado sin revisar se muestra aparte como «recibido». */
export function progressSummary(p: PbcProgress): { main: string; secondary: string } {
  if (p.total === 0) return { main: 'Sin requerimientos todavía', secondary: '' };
  if (p.applicable === 0) return { main: 'Todos los requerimientos están marcados como «no aplica»', secondary: '' };
  return {
    main: `Aceptado ${p.accepted} de ${p.applicable} (${percentText(p.percentAccepted)})`,
    secondary: `Recibido ${p.received} de ${p.applicable}`,
  };
}

/** «12/38» para las filas de los listados; `null` si el paquete no tiene requerimientos que contar. */
export function listProgressLabel(p: PbcProgress | undefined): string | null {
  if (!p || p.applicable === 0) return null;
  return `${p.accepted}/${p.applicable}`;
}

/** Ancho de la barra (0–100). Nunca llena la barra si no está todo aceptado. */
export function progressBarPercent(p: PbcProgress | undefined): number {
  if (!p || p.percentAccepted === null) return 0;
  return Math.max(0, Math.min(100, p.percentAccepted));
}

// ─── Archivos y mensajes ──────────────────────────────────────────────────────
export const filesOfItem = (files: readonly PbcFileInfo[] | undefined, itemId: string): PbcFileInfo[] =>
  (files ?? []).filter((f) => f.itemId === itemId);

/** Subidos por el cliente y todavía sin entregar ni adjuntar a un mensaje. */
export const isUnsentFile = (f: PbcFileInfo): boolean => !f.submitted && !f.messageId;

export interface RoundGroup {
  round: number;
  label: string;
  files: PbcFileInfo[];
}

/** «Entrega 1», «Entrega 2 — tras ajustes»… Las rondas empiezan en 0 en la base y en 1 en pantalla. */
export function roundLabel(round: number): string {
  return round <= 0 ? 'Entrega 1' : `Entrega ${round + 1} — tras ajustes`;
}

/** Archivos ya entregados (o adjuntos a un mensaje) de un ítem, por ronda ascendente y, dentro de cada una, por fecha. */
export function groupFilesByRound(files: readonly PbcFileInfo[]): RoundGroup[] {
  const map = new Map<number, PbcFileInfo[]>();
  for (const f of files) {
    if (isUnsentFile(f)) continue;
    const r = f.round ?? 0;
    map.set(r, [...(map.get(r) ?? []), f]);
  }
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([round, list]) => ({
      round, label: roundLabel(round), files: [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    }));
}

export const messagesOfItem = (messages: readonly PbcMessage[] | undefined, itemId: string): PbcMessage[] =>
  (messages ?? []).filter((m) => m.itemId === itemId);

/** Conversación general del paquete: la que no cuelga de ningún ítem (incluye toda la de paquetes anteriores a F2). */
export const generalMessages = (messages: readonly PbcMessage[] | undefined): PbcMessage[] =>
  (messages ?? []).filter((m) => !m.itemId);

/** Adjuntos de la conversación general (sin ítem). */
export const generalFiles = (files: readonly PbcFileInfo[] | undefined): PbcFileInfo[] =>
  (files ?? []).filter((f) => !f.itemId);

// ─── Lista escrita a mano al crear el paquete ─────────────────────────────────
export const MAX_ITEMS_PER_PACKAGE = 300;
const MAX_TITLE = 300;

/**
 * «Un requerimiento por línea» → ítems con solo título (prioridad media y la fecha general del paquete). Las líneas vacías se saltan. Si una línea pasa del largo
 * del título, se avisa cuál (no se trunca en silencio). El servidor vuelve a limpiar y validar cada texto.
 */
export function parseItemLines(text: string): { items: PbcItemInput[]; tooLong: number[]; overLimit: boolean } {
  const items: PbcItemInput[] = [];
  const tooLong: number[] = [];
  text.split(/\r?\n/).forEach((raw, idx) => {
    const title = raw.trim();
    if (!title) return;
    if (title.length > MAX_TITLE) tooLong.push(idx + 1);
    else items.push({ title });
  });
  return { items, tooLong, overLimit: items.length > MAX_ITEMS_PER_PACKAGE };
}

// ─── Importar y exportar Excel ────────────────────────────────────────────────
/** Nombre de la descarga: mismo criterio que el servidor (`Requerimientos_<titulo-sin-tildes>_<AAAA-MM-DD>.xlsx`). */
export function exportFileName(title: string, now: Date): string {
  const slug = String(title ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return `Requerimientos_${slug || 'paquete'}_${salvadorDay(now)}.xlsx`;
}

export const IMPORT_MAX_FILE_BYTES = 2 * 1024 * 1024;

/** Problema local del archivo elegido, antes de subirlo (el servidor revisa de verdad: tipo por sus bytes, macros, antivirus). */
export function importFileProblem(file: { name: string; size: number }): string | null {
  const ext = (/\.([A-Za-z0-9]+)$/.exec(file.name)?.[1] ?? '').toLowerCase();
  if (ext !== 'xlsx') {
    return /^(xls|xlsm|xlsb|csv)$/.test(ext)
      ? `«${file.name}» no es un Excel (.xlsx) normal. Ábrelo y guárdalo como «Libro de Excel (.xlsx)», sin macros.`
      : `«${file.name}»: solo se aceptan archivos de Excel (.xlsx).`;
  }
  if (file.size === 0) return `«${file.name}» está vacío.`;
  if (file.size > IMPORT_MAX_FILE_BYTES) return `«${file.name}» supera los 2 MB.`;
  return null;
}

/** Filas válidas de la vista previa, listas para `POST /pbc/:id/items`. Solo las de `selected` (números de fila de Excel) y hasta `capacity`. */
export function importableItems(preview: PbcImportPreview, selected: ReadonlySet<number>, capacity = Infinity): PbcItemInput[] {
  const out: PbcItemInput[] = [];
  for (const r of preview.rows) {
    if (!r.item || !selected.has(r.rowNumber)) continue;
    if (out.length >= capacity) break;
    out.push(r.item);
  }
  return out;
}

/** Números de fila válidos, para marcar todo de entrada (hasta la capacidad que le queda al paquete). */
export function defaultSelection(preview: PbcImportPreview): Set<number> {
  const valid = preview.rows.filter((r) => r.item).map((r) => r.rowNumber);
  return new Set(valid.slice(0, Math.max(0, preview.summary.remainingCapacity)));
}

// ─── Bitácora ─────────────────────────────────────────────────────────────────
export const EVENT_LABEL: Record<string, string> = {
  PACKAGE_CREATED: 'Se creó el requerimiento',
  PACKAGE_UPDATED: 'Se cambiaron los datos del paquete',
  LINK_REGENERATED: 'Se regeneró el enlace del portal',
  CLIENT_NOTIFIED: 'Se avisó al cliente por correo',
  ITEM_CREATED: 'Se agregó el ítem',
  ITEM_UPDATED: 'Se editó el ítem',
  ITEM_DELETED: 'Se eliminó un ítem',
  ITEMS_REORDERED: 'Se reordenaron los ítems',
  ITEM_DELIVERED: 'El cliente entregó',
  ITEM_ACCEPTED: 'Se aceptó',
  ITEM_REJECTED: 'Se pidieron ajustes',
  ITEM_NOT_APPLICABLE: 'Se marcó como «no aplica»',
  ITEM_REOPENED: 'Se reabrió',
  ITEM_OVERDUE: 'Pasó a vencido',
  FILE_UPLOADED: 'El cliente subió un archivo',
  FILE_REMOVED: 'El cliente quitó un archivo',
  MESSAGE_SENT: 'Se escribió un mensaje',
  CLIENT_DONE: 'El cliente avisó que terminó',
};

export const eventLabel = (type: string): string => EVENT_LABEL[type] ?? 'Cambio registrado';

export function eventActor(e: Pick<PbcPackageEvent, 'actorKind' | 'actorEmail'>): string {
  if (e.actorKind === 'SYSTEM') return 'Sistema';
  if (e.actorKind === 'CLIENT') return e.actorEmail ? `Cliente (${e.actorEmail})` : 'Cliente';
  return e.actorEmail ?? 'Equipo';
}

/** Motivo o título escrito por una persona, si el evento lo trae. Es texto libre: la pantalla lo pinta SIEMPRE como texto. */
export function eventNote(e: Pick<PbcPackageEvent, 'detail'>): string | null {
  const d = e.detail;
  if (!d) return null;
  for (const k of ['reason', 'title']) {
    const v = d[k];
    if (typeof v === 'string' && v.trim()) return v;
  }
  return null;
}

// ─── Mensajes y errores ───────────────────────────────────────────────────────
/** Mensaje de un error de la API, o el de reserva. `ApiError` ya trae el texto del servidor. */
export function errorText(err: unknown, fallback: string): string {
  const m = err instanceof Error ? err.message : '';
  return m && !/^API error \d+$/.test(m) ? m : fallback;
}
