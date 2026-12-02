import {
  ConflictException, Injectable, Logger, NotFoundException, UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PbcItem, PbcMessage, PbcRequest, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/jwt.strategy';
import { assertAuditVisible } from '../common/utils/investigation-scope.util';
import { AUDITOR_FILE_SELECT } from './pbc-files.service';
import { PbcNotifierService } from './pbc-notifier.service';
import { PBC_EVENT, PbcEventActor, PbcEventsService, PbcEventInput } from './pbc-events.service';
import { PBC_TX_OPTIONS, lockPackage, recomputePackage } from './pbc-package-lock';
import { PBC_MAX_ITEMS_PER_PACKAGE, PBC_TEXT_LIMITS } from './pbc-limits';
import { daysLeft, overdueCutoff } from './pbc-reminders.util';
import {
  PbcItemStatus, PbcReviewDecision, PbcTextError, canDeleteItem, canEditContent, canEditSchedule, cleanText, nextClientDue, packageProgress,
  planReview, reasonRequired, statusAfterDueDateChange,
} from './pbc-items.util';
import { portalLockOf, withoutPortalSecrets } from './pbc-secrets.util';
import {
  AddItemsDto, CreateItemDto, ReviewItemsDto, UpdateItemDto, UpdatePackageDto, isRealIsoDay,
} from './dto/pbc-items.dto';

const DAY_MS = 24 * 3600 * 1000;
const PRIORITIES = ['HIGH', 'MEDIUM', 'LOW'] as const;
type Priority = (typeof PRIORITIES)[number];
const CLOSED: PbcItemStatus[] = ['ACCEPTED', 'NOT_APPLICABLE'];

// ── Utilidades de texto y fecha (también las usan `PbcService` y, más adelante, plantillas y Excel) ─────────────────
/**
 * `cleanText` + el error de Nest que corresponde: un texto demasiado largo o no válido es 422 con un mensaje que dice QUÉ campo (`label`). Con
 * `required`, un texto que queda vacío tras limpiarlo también es 422.
 */
export function cleanOrThrow(value: unknown, max: number, label: string, opts: { required?: boolean } = {}): string {
  let out: string;
  try {
    out = cleanText(value as string, max);
  } catch (err) {
    if (err instanceof PbcTextError) throw new UnprocessableEntityException(`${label}: ${err.message}`);
    throw err;
  }
  if (opts.required && out.length === 0) throw new UnprocessableEntityException(`${label} es obligatorio.`);
  return out;
}

/** `AAAA-MM-DD` real → día UTC a las 00:00 (igual que `dueDate` del paquete). 422 si no existe en el calendario. */
export function parseIsoDay(value: unknown, label: string): Date {
  if (!isRealIsoDay(value)) throw new UnprocessableEntityException(`${label}: escribe una fecha válida (AAAA-MM-DD).`);
  return new Date(`${value}T00:00:00.000Z`);
}

export const teamActor = (user: Pick<AuthUser, 'id' | 'email'>): PbcEventActor => ({ kind: 'TEAM', userId: user.id, email: user.email });

// ── Formas de respuesta (§6.2) ────────────────────────────────────────────────────────────────────────────────────
export interface ItemView {
  id: string; position: number; code: string | null; section: string | null; title: string; description: string;
  priority: Priority; dueDate: string; status: PbcItemStatus; origin: string;
  submittedAt: string | null; acceptedAt: string | null; reviewedAt: string | null; reviewedBy: { id: string; name: string } | null;
  rejectionReason: string | null; rejectionCount: number; notApplicableReason: string | null;
  fileCount: number; messageCount: number;
}

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

export function toItemView(
  i: PbcItem, counts: { files: number; messages: number } = { files: 0, messages: 0 }, reviewedBy: { id: string; name: string } | null = null,
): ItemView {
  return {
    id: i.id, position: i.position, code: i.code, section: i.section, title: i.title, description: i.description,
    priority: i.priority as Priority, dueDate: i.dueDate.toISOString(), status: i.status as PbcItemStatus, origin: i.origin,
    submittedAt: iso(i.submittedAt), acceptedAt: iso(i.acceptedAt), reviewedAt: iso(i.reviewedAt), reviewedBy,
    rejectionReason: i.rejectionReason, rejectionCount: i.rejectionCount, notApplicableReason: i.notApplicableReason,
    fileCount: counts.files, messageCount: counts.messages,
  };
}

/** Ítem ya limpio y validado, listo para insertarse. */
export interface NewItemSpec {
  title: string; description: string; section: string | null; code: string | null; priority: Priority; dueDate: Date;
  /** Solo al aplicar una plantilla. */
  templateItemId?: string | null;
  /** Por defecto, el origen de la operación. */
  origin?: 'MANUAL' | 'TEMPLATE' | 'IMPORT';
}

/** Lo que `review` acepta: igual que `ReviewItemsDto`, pero la ruta de compatibilidad no trae ids (el único ítem del paquete). */
export type ReviewInput = Omit<ReviewItemsDto, 'itemIds'> & { itemIds?: string[] };

const DECISION_LABEL: Record<PbcReviewDecision, string> = {
  ACCEPT: 'Aceptar', REJECT: 'Pedir ajustes en', NOT_APPLICABLE: 'Marcar como «no aplica»', REOPEN: 'Reabrir',
};
const DECISION_EVENT: Record<PbcReviewDecision, string> = {
  ACCEPT: PBC_EVENT.ITEM_ACCEPTED, REJECT: PBC_EVENT.ITEM_REJECTED, NOT_APPLICABLE: PBC_EVENT.ITEM_NOT_APPLICABLE, REOPEN: PBC_EVENT.ITEM_REOPENED,
};
const THREAD_PREFIX: Record<PbcReviewDecision, string> = {
  ACCEPT: '', REJECT: 'Ajustes solicitados: ', NOT_APPLICABLE: 'Marcado como «no aplica»: ', REOPEN: 'Reabierto: ',
};

function titlesOf(rows: Array<{ title: string }>): string {
  const shown = rows.slice(0, 10).map((r) => `«${r.title}»`).join(', ');
  return rows.length > 10 ? `${shown} y ${rows.length - 10} más` : shown;
}

/**
 * Ítems de un paquete del portal PBC (docs/requerimientos-f2-diseno.md §5.1 y §6.2): alta, edición, orden, borrado, revisión del equipo (masiva y de todo o
 * nada), plantillas y marcado de vencidos. Toda operación corre en UNA transacción bajo `lockPackage`, escribe su evento en la bitácora y termina con
 * `recomputePackage`: el estado del paquete nunca se escribe a mano. El ítem se carga SIEMPRE con `{ id, packageId }`.
 * Los avisos (correos y campana) salen DESPUÉS de confirmar la transacción y nunca rompen la acción (`PbcNotifierService`).
 */
@Injectable()
export class PbcItemsService {
  private readonly logger = new Logger(PbcItemsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: PbcEventsService,
    private readonly notifier: PbcNotifierService,
  ) {}

  // ─── Acceso ───────────────────────────────────────────────────────────────────────────────────────────────────
  /**
   * El paquete es de la organización del usuario (404 «Solicitud no encontrada» si no: no se revela que existe) y su auditoría es visible para él
   * (403 en modo investigación ajeno, como el resto de las rutas del módulo).
   */
  async loadPackage(id: string, user: AuthUser): Promise<PbcRequest> {
    const pkg = await this.prisma.pbcRequest.findFirst({ where: { id, organizationId: user.organizationId } });
    if (!pkg) throw new NotFoundException('Solicitud no encontrada');
    await assertAuditVisible(this.prisma, pkg.auditId, user);
    return pkg;
  }

  /**
   * Autocuración al LEER: un paquete de formato 0 sin ítems (nadie lo había abierto desde F2 y el relleno del SQL no lo alcanzó) recibe su ítem LEGACY.
   * Barato: una sola consulta si ya tiene ítems; solo entra a la transacción (y toma el candado) si hace falta.
   */
  async ensureLegacyItems(packageId: string): Promise<void> {
    const pkg = await this.prisma.pbcRequest.findUnique({ where: { id: packageId }, select: { formatVersion: true } });
    if (!pkg || pkg.formatVersion !== 0) return; // solo los de formato 0 se curan: un paquete de formato 1 vacío es un paquete vacío
    if ((await this.prisma.pbcItem.count({ where: { packageId } })) > 0) return;
    await this.prisma.$transaction((tx) => lockPackage(tx, packageId), PBC_TX_OPTIONS);
  }

  // ─── Vista del paquete ────────────────────────────────────────────────────────────────────────────────────────
  /** Todo lo que ve el equipo de un paquete (`PackageDetail`, §6.2). El llamador ya comprobó organización y visibilidad. */
  async loadDetail(packageId: string, now = new Date()) {
    const request = await this.prisma.pbcRequest.findUnique({
      where: { id: packageId },
      include: {
        audit:    { select: { id: true, title: true, startDate: true, endDate: true } },
        messages: { orderBy: { createdAt: 'asc' } },
        files:    { orderBy: { createdAt: 'asc' }, select: { ...AUDITOR_FILE_SELECT, itemId: true, round: true } }, // sin rutas de Storage
        items:    { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], include: { _count: { select: { files: true, messages: true } } } },
      },
    });
    if (!request) throw new NotFoundException('Solicitud no encontrada');
    const { items: rows, ...rest } = request;

    const reviewerIds = [...new Set(rows.map((i) => i.reviewedById).filter((x): x is string => !!x))];
    const reviewers = reviewerIds.length === 0 ? [] : await this.prisma.user.findMany({
      where: { id: { in: reviewerIds }, organizationId: request.organizationId }, select: { id: true, name: true },
    });
    const byId = new Map(reviewers.map((u) => [u.id, u]));
    const items = rows.map((i) => toItemView(i, { files: i._count.files, messages: i._count.messages }, i.reviewedById ? byId.get(i.reviewedById) ?? null : null));
    const next = nextClientDue(rows as Array<{ status: PbcItemStatus; dueDate: Date }>);

    return {
      ...withoutPortalSecrets(rest),
      items,
      progress: packageProgress(rows as Array<{ status: PbcItemStatus; dueDate: Date }>, now),
      nextDue: iso(next),
      portalLock: portalLockOf(request, now),
    };
  }

  // ─── Alta de ítems ────────────────────────────────────────────────────────────────────────────────────────────
  /** Limpia y valida los ítems que llegan de un DTO (a mano, Excel o al crear el paquete). Nunca confía en lo que ya validó la capa anterior. */
  normalizeSpecs(dtos: CreateItemDto[], defaultDue: Date, origin: 'MANUAL' | 'IMPORT' = 'MANUAL'): NewItemSpec[] {
    return dtos.map((d, idx) => {
      const n = `Ítem ${idx + 1}`;
      const priority = (d.priority ?? 'MEDIUM') as Priority;
      if (!PRIORITIES.includes(priority)) throw new UnprocessableEntityException(`${n}: la prioridad no es válida.`);
      return {
        title: cleanOrThrow(d.title, PBC_TEXT_LIMITS.title, `${n}: el título`, { required: true }),
        description: d.description == null ? '' : cleanOrThrow(d.description, PBC_TEXT_LIMITS.description, `${n}: la descripción`),
        section: d.section == null ? null : cleanOrThrow(d.section, PBC_TEXT_LIMITS.section, `${n}: la sección`) || null,
        code: d.code == null ? null : cleanOrThrow(d.code, PBC_TEXT_LIMITS.code, `${n}: el código`) || null,
        priority,
        dueDate: d.dueDate == null ? defaultDue : parseIsoDay(d.dueDate, `${n}: la fecha límite`),
        origin,
      };
    });
  }

  /**
   * Ítems de una plantilla de la organización (activa) como especificaciones listas para insertar (§6.3): `dueDate = fecha del paquete + dueOffsetDays`
   * (o la del paquete), sin ir antes de hoy (día de El Salvador). Es una COPIA. 404 si la plantilla es de otra organización o está inactiva.
   */
  async templateSpecs(organizationId: string, templateId: string, packageDue: Date, now: Date): Promise<NewItemSpec[]> {
    const t = await this.prisma.pbcTemplate.findFirst({
      where: { id: templateId, organizationId, active: true },
      include: { items: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] } },
    });
    if (!t) throw new NotFoundException('Plantilla no encontrada');
    const floor = overdueCutoff(now).getTime();
    return t.items.map((ti) => ({
      title: ti.title, description: ti.description, section: ti.section, code: ti.code, priority: ti.priority as Priority,
      dueDate: new Date(Math.max(packageDue.getTime() + (ti.dueOffsetDays ?? 0) * DAY_MS, floor)),
      templateItemId: ti.id, origin: 'TEMPLATE' as const,
    }));
  }

  /**
   * Inserta ítems al final del paquete (tope de 300 en total), con su evento `ITEM_CREATED` cada uno. Debe correr DENTRO de la transacción y bajo el candado
   * (o sobre un paquete recién creado en esa misma transacción). No recalcula el paquete: lo hace el llamador.
   */
  async insertItems(
    tx: Prisma.TransactionClient, pkg: Pick<PbcRequest, 'id'>, specs: NewItemSpec[], user: AuthUser, defaultOrigin: 'MANUAL' | 'TEMPLATE' | 'IMPORT',
  ): Promise<PbcItem[]> {
    if (specs.length === 0) return [];
    const existing = await tx.pbcItem.findMany({ where: { packageId: pkg.id }, select: { position: true } });
    if (existing.length + specs.length > PBC_MAX_ITEMS_PER_PACKAGE) {
      throw new UnprocessableEntityException(
        `Un paquete admite hasta ${PBC_MAX_ITEMS_PER_PACKAGE} ítems (tiene ${existing.length} y quieres agregar ${specs.length}).`,
      );
    }
    const base = existing.reduce((m, r) => Math.max(m, r.position), -1) + 1;
    const now = new Date();
    const rows: PbcItem[] = specs.map((s, i) => ({
      id: randomUUID(), packageId: pkg.id, position: base + i, code: s.code, section: s.section, title: s.title, description: s.description,
      priority: s.priority, dueDate: s.dueDate, status: 'PENDING', origin: s.origin ?? defaultOrigin, templateItemId: s.templateItemId ?? null,
      submittedAt: null, submittedByEmail: null, acceptedAt: null, reviewedAt: null, reviewedById: null, rejectionReason: null, rejectionCount: 0,
      notApplicableReason: null, createdById: user.id, createdAt: now, updatedAt: now,
    }));
    await tx.pbcItem.createMany({ data: rows });
    await this.events.recordMany(tx, pkg.id, rows.map((r): PbcEventInput => ({
      itemId: r.id, type: PBC_EVENT.ITEM_CREATED, actor: teamActor(user), detail: { origin: r.origin, title: r.title, position: r.position },
    })));
    return rows;
  }

  async addItems(packageId: string, dto: AddItemsDto, user: AuthUser) {
    const pkg0 = await this.loadPackage(packageId, user);
    const specs = this.normalizeSpecs(dto.items, pkg0.dueDate, dto.origin === 'IMPORT' ? 'IMPORT' : 'MANUAL');
    const created = await this.prisma.$transaction(async (tx) => {
      const pkg = await lockPackage(tx, pkg0.id);
      const rows = await this.insertItems(tx, pkg, specs, user, dto.origin === 'IMPORT' ? 'IMPORT' : 'MANUAL');
      // Agregar pedidos reabre el paquete (si estaba todo aceptado) y obliga al auditado a volver a decir «Terminé» (§5.2).
      await recomputePackage(tx, pkg.id, new Date(), { clearClientDone: true });
      return rows;
    }, PBC_TX_OPTIONS);
    return { created: created.length, items: created.map((r) => toItemView(r)) };
  }

  async applyTemplate(packageId: string, templateId: string, user: AuthUser) {
    const pkg0 = await this.loadPackage(packageId, user);
    const now = new Date();
    const specs = await this.templateSpecs(pkg0.organizationId, templateId, pkg0.dueDate, now);
    const created = await this.prisma.$transaction(async (tx) => {
      const pkg = await lockPackage(tx, pkg0.id);
      const rows = await this.insertItems(tx, pkg, specs, user, 'TEMPLATE');
      if (rows.length > 0) await recomputePackage(tx, pkg.id, now, { clearClientDone: true });
      return rows;
    }, PBC_TX_OPTIONS);
    return { created: created.length };
  }

  // ─── Edición, orden y borrado ─────────────────────────────────────────────────────────────────────────────────
  async updateItem(packageId: string, itemId: string, dto: UpdateItemDto, user: AuthUser): Promise<ItemView> {
    const pkg0 = await this.loadPackage(packageId, user);
    const text = (v: string | undefined, max: number, label: string, required = false) =>
      (v === undefined ? undefined : cleanOrThrow(v, max, label, { required }));
    const title = text(dto.title, PBC_TEXT_LIMITS.title, 'El título', true);
    const description = text(dto.description, PBC_TEXT_LIMITS.description, 'La descripción');
    const section = text(dto.section, PBC_TEXT_LIMITS.section, 'La sección');
    const code = text(dto.code, PBC_TEXT_LIMITS.code, 'El código');
    if (dto.priority !== undefined && !PRIORITIES.includes(dto.priority as Priority)) throw new UnprocessableEntityException('La prioridad no es válida.');
    const dueDate = dto.dueDate === undefined ? undefined : parseIsoDay(dto.dueDate, 'La fecha límite');
    const now = new Date();

    const { updated, counts } = await this.prisma.$transaction(async (tx) => {
      const pkg = await lockPackage(tx, pkg0.id);
      const item = await tx.pbcItem.findFirst({ where: { id: itemId, packageId: pkg.id } });
      if (!item) throw new NotFoundException('Requerimiento no encontrado');

      const status = item.status as PbcItemStatus;
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      const data: Prisma.PbcItemUncheckedUpdateManyInput = {};
      const note = (field: string, from: unknown, to: unknown) => { changes[field] = { from, to }; };

      // Lo pedido no se reescribe después de entregado: título, descripción, sección y código solo mientras espera la primera entrega.
      const contentEdits: Array<[keyof PbcItem & string, string | null | undefined, string | null]> = [
        ['title', title, item.title], ['description', description, item.description], ['section', section === '' ? null : section, item.section],
        ['code', code === '' ? null : code, item.code],
      ];
      for (const [field, next, cur] of contentEdits) {
        if (next === undefined || next === cur) continue;
        if (!canEditContent(status)) {
          throw new ConflictException('Este requerimiento ya fue entregado: no se pueden cambiar su título, descripción, sección ni código. Puedes cambiar la fecha y la prioridad.');
        }
        (data as Record<string, unknown>)[field] = next;
        note(field, cur, next);
      }
      if (dto.priority !== undefined && dto.priority !== item.priority) {
        if (!canEditSchedule(status)) throw new ConflictException('Este requerimiento ya está cerrado: no se puede cambiar su prioridad ni su fecha.');
        data.priority = dto.priority;
        note('priority', item.priority, dto.priority);
      }
      if (dueDate && dueDate.getTime() !== item.dueDate.getTime()) {
        if (!canEditSchedule(status)) throw new ConflictException('Este requerimiento ya está cerrado: no se puede cambiar su prioridad ni su fecha.');
        data.dueDate = dueDate;
        const next = statusAfterDueDateChange(status, dueDate, now);
        if (next !== status) data.status = next;
        note('dueDate', item.dueDate.toISOString().slice(0, 10), dueDate.toISOString().slice(0, 10));
      }

      if (Object.keys(data).length > 0) {
        // Reclamo condicional sobre el estado que acabamos de leer bajo el candado (lección #45).
        const res = await tx.pbcItem.updateMany({ where: { id: item.id, packageId: pkg.id, status: item.status }, data });
        if (res.count !== 1) throw new ConflictException('El requerimiento cambió mientras lo editabas. Actualiza e inténtalo de nuevo.');
        await this.events.record(tx, pkg.id, { itemId: item.id, type: PBC_EVENT.ITEM_UPDATED, actor: teamActor(user), detail: { changes } as Prisma.InputJsonValue });
        await recomputePackage(tx, pkg.id, now);
      }
      const fresh = await tx.pbcItem.findFirstOrThrow({ where: { id: item.id, packageId: pkg.id } });
      const [files, messages] = await Promise.all([
        tx.pbcFile.count({ where: { requestId: pkg.id, itemId: item.id } }), tx.pbcMessage.count({ where: { requestId: pkg.id, itemId: item.id } }),
      ]);
      return { updated: fresh, counts: { files, messages } };
    }, PBC_TX_OPTIONS);
    return toItemView(updated, counts);
  }

  /** Reordena TODOS los ítems del paquete: la lista debe traer exactamente los ids del paquete (ni más ni menos). */
  async reorder(packageId: string, itemIds: string[], user: AuthUser): Promise<{ ok: true }> {
    const pkg0 = await this.loadPackage(packageId, user);
    await this.prisma.$transaction(async (tx) => {
      const pkg = await lockPackage(tx, pkg0.id);
      const current = await tx.pbcItem.findMany({ where: { packageId: pkg.id }, select: { id: true, position: true } });
      const ids = new Set(itemIds);
      if (ids.size !== itemIds.length || itemIds.length !== current.length || current.some((c) => !ids.has(c.id))) {
        throw new UnprocessableEntityException('La lista debe traer todos los ítems del paquete, sin repetir ninguno.');
      }
      const pos = new Map(current.map((c) => [c.id, c.position]));
      for (let i = 0; i < itemIds.length; i++) {
        if (pos.get(itemIds[i]) === i) continue;
        await tx.pbcItem.updateMany({ where: { id: itemIds[i], packageId: pkg.id }, data: { position: i } });
      }
      await this.events.record(tx, pkg.id, { type: PBC_EVENT.ITEMS_REORDERED, actor: teamActor(user), detail: { count: itemIds.length } });
    }, PBC_TX_OPTIONS);
    return { ok: true };
  }

  async deleteItem(packageId: string, itemId: string, user: AuthUser): Promise<{ deleted: true }> {
    const pkg0 = await this.loadPackage(packageId, user);
    await this.prisma.$transaction(async (tx) => {
      const pkg = await lockPackage(tx, pkg0.id);
      const item = await tx.pbcItem.findFirst({ where: { id: itemId, packageId: pkg.id } });
      if (!item) throw new NotFoundException('Requerimiento no encontrado');
      const [files, messages] = await Promise.all([
        tx.pbcFile.count({ where: { requestId: pkg.id, itemId: item.id } }), tx.pbcMessage.count({ where: { requestId: pkg.id, itemId: item.id } }),
      ]);
      if (!canDeleteItem(item.status as PbcItemStatus, files, messages)) {
        throw new ConflictException('Solo se puede eliminar un requerimiento que sigue sin entregar y sin archivos ni mensajes.');
      }
      const res = await tx.pbcItem.deleteMany({ where: { id: item.id, packageId: pkg.id, status: { in: ['PENDING', 'OVERDUE'] } } });
      if (res.count !== 1) throw new ConflictException('El requerimiento cambió mientras lo eliminabas. Actualiza e inténtalo de nuevo.');
      // `itemId` queda nulo (la clave foránea del evento es SET NULL): el título y el id viajan en `detail`.
      await this.events.record(tx, pkg.id, { type: PBC_EVENT.ITEM_DELETED, actor: teamActor(user), detail: { itemId: item.id, title: item.title, code: item.code } });
      const left = await tx.pbcItem.count({ where: { packageId: pkg.id } });
      // Un paquete anterior a F2 al que se le quitó su último ítem ya no es «de formato 0»: si no, el autocurado le recrearía el ítem que se borró a propósito.
      if (left === 0 && pkg.formatVersion === 0) await tx.pbcRequest.update({ where: { id: pkg.id }, data: { formatVersion: 1 } });
      await recomputePackage(tx, pkg.id, new Date());
    }, PBC_TX_OPTIONS);
    return { deleted: true };
  }

  // ─── Datos generales del paquete ──────────────────────────────────────────────────────────────────────────────
  /**
   * Cambia título, descripción y fecha general. Al mover la fecha, `dueDateScope` decide a qué ítems NO cerrados se la pasa (def. los que tenían la
   * fecha vieja del paquete); un ítem vencido que recibe una fecha de hoy o futura vuelve a PENDING. NO se toca el vencimiento del enlace del portal:
   * si el equipo extiende mucho la fecha, debe regenerar el enlace.
   */
  async updatePackage(packageId: string, dto: UpdatePackageDto, user: AuthUser) {
    const pkg0 = await this.loadPackage(packageId, user);
    const title = dto.title === undefined ? undefined : cleanOrThrow(dto.title, PBC_TEXT_LIMITS.title, 'El título', { required: true });
    const description = dto.description === undefined ? undefined : cleanOrThrow(dto.description, PBC_TEXT_LIMITS.description, 'La descripción');
    const dueDate = dto.dueDate === undefined ? undefined : parseIsoDay(dto.dueDate, 'La fecha límite');
    const scope = dto.dueDateScope ?? 'ITEMS_WITH_OLD_DATE';
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      const pkg = await lockPackage(tx, pkg0.id);
      const data: Prisma.PbcRequestUncheckedUpdateInput = {};
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      if (title !== undefined && title !== pkg.title) { data.title = title; changes.title = { from: pkg.title, to: title }; }
      if (description !== undefined && description !== pkg.description) { data.description = description; changes.description = { from: `${pkg.description.length} caracteres`, to: `${description.length} caracteres` }; }
      const dateChanged = dueDate !== undefined && dueDate.getTime() !== pkg.dueDate.getTime();
      if (dateChanged && dueDate) { data.dueDate = dueDate; changes.dueDate = { from: pkg.dueDate.toISOString().slice(0, 10), to: dueDate.toISOString().slice(0, 10) }; }
      if (Object.keys(data).length === 0) return;
      await tx.pbcRequest.update({ where: { id: pkg.id }, data });

      let moved = 0;
      if (dateChanged && dueDate && scope !== 'PACKAGE_ONLY') {
        const open = await tx.pbcItem.findMany({
          where: { packageId: pkg.id, status: { notIn: CLOSED }, ...(scope === 'ITEMS_WITH_OLD_DATE' && { dueDate: pkg.dueDate }) },
          select: { id: true, status: true },
        });
        const reopened = open.filter((i) => statusAfterDueDateChange(i.status as PbcItemStatus, dueDate, now) !== i.status).map((i) => i.id);
        const rest = open.filter((i) => !reopened.includes(i.id)).map((i) => i.id);
        if (reopened.length > 0) {
          await tx.pbcItem.updateMany({ where: { id: { in: reopened }, packageId: pkg.id, status: 'OVERDUE' }, data: { dueDate, status: 'PENDING' } });
        }
        if (rest.length > 0) {
          await tx.pbcItem.updateMany({ where: { id: { in: rest }, packageId: pkg.id, status: { notIn: CLOSED } }, data: { dueDate } });
        }
        moved = open.length;
      }
      await this.events.record(tx, pkg.id, {
        type: PBC_EVENT.PACKAGE_UPDATED, actor: teamActor(user), detail: { changes, scope: dateChanged ? scope : null, itemsMoved: moved } as Prisma.InputJsonValue,
      });
      await recomputePackage(tx, pkg.id, now);
    }, PBC_TX_OPTIONS);
    return this.loadDetail(pkg0.id, now);
  }

  // ─── Revisión del equipo ──────────────────────────────────────────────────────────────────────────────────────
  /**
   * Revisión del equipo sobre uno o varios ítems (§5.1): TODO O NADA. Si algún ítem no admite la decisión, nada cambia y el 409 lista cuáles. Cada ítem
   * se reclama con `updateMany` condicional dentro de la transacción (un doble clic: el segundo ve el estado nuevo y recibe 409). Rechazar y reabrir
   * generan UN solo correo «necesita ajustes» por acción, sin importar cuántos ítems (lo frena además el enfriamiento del notificador).
   * `single`: ruta vieja `PATCH :id/review` — vale solo si el paquete tiene exactamente un ítem.
   */
  async review(packageId: string, dto: ReviewInput, user: AuthUser, opts: { single?: boolean } = {}) {
    const pkg0 = await this.loadPackage(packageId, user);
    const decision = dto.decision as PbcReviewDecision;
    const now = new Date();
    const reason = dto.reason == null ? '' : cleanOrThrow(dto.reason, PBC_TEXT_LIMITS.reason, 'El motivo');
    if (reasonRequired(decision) && reason.length === 0) throw new UnprocessableEntityException('Escribe el motivo.');
    let newDue: Date | null = null;
    if (dto.newDueDate != null) {
      if (decision !== 'REJECT') throw new UnprocessableEntityException('La nueva fecha solo se indica al pedir ajustes.');
      newDue = parseIsoDay(dto.newDueDate, 'La nueva fecha');
      if (daysLeft(newDue, now) < 0) throw new UnprocessableEntityException('La nueva fecha no puede ser anterior a hoy.');
    }
    const wanted = opts.single ? null : [...new Set(dto.itemIds ?? [])];
    if (wanted && wanted.length === 0) throw new UnprocessableEntityException('Elige al menos un requerimiento.');

    const outcome = await this.prisma.$transaction(async (tx) => {
      const pkg = await lockPackage(tx, pkg0.id);
      // El reloj de las marcas de la revisión se lee BAJO el candado: si se leyera antes y la revisión esperara su turno detrás de una entrega, `acceptedAt`
      // quedaría ANTERIOR a `submittedAt` aunque la entrega se haya serializado primero (bitácora con el orden de los hechos al revés).
      const lockedAt = new Date();
      const rows = await tx.pbcItem.findMany({ where: { packageId: pkg.id, ...(wanted && { id: { in: wanted } }) } });
      if (opts.single) {
        if (rows.length !== 1) throw new ConflictException('Este requerimiento tiene varios ítems: revisa cada uno.');
      } else if (rows.length !== (wanted?.length ?? 0)) {
        throw new NotFoundException('Requerimiento no encontrado'); // algún id no es de este paquete
      }

      const plans = rows.map((row) => ({ row, plan: planReview(decision, row.status as PbcItemStatus, row.dueDate, lockedAt) }));
      const bad = plans.filter((p) => !p.plan).map((p) => p.row);
      if (bad.length > 0) {
        throw new ConflictException(`No se puede ${DECISION_LABEL[decision].toLowerCase()}: ${titlesOf(bad)}. Revisa su estado y vuelve a intentarlo.`);
      }

      // Un solo `updateMany` por grupo (mismo estado de origen y de destino): 300 ítems no son 300 viajes a la base.
      const groups = new Map<string, typeof plans>();
      for (const p of plans) {
        const key = `${p.row.status}->${p.plan!.to}`;
        groups.set(key, [...(groups.get(key) ?? []), p]);
      }
      for (const group of groups.values()) {
        const { plan } = group[0];
        const from = group[0].row.status;
        const data: Prisma.PbcItemUncheckedUpdateManyInput = { status: plan!.to, reviewedAt: lockedAt, reviewedById: user.id };
        if (decision === 'ACCEPT') data.acceptedAt = lockedAt;
        if (decision === 'NOT_APPLICABLE') data.notApplicableReason = reason;
        if (plan!.bumpsRejectionCount) {
          data.rejectionCount = { increment: 1 };
          data.rejectionReason = reason;
          if (from === 'ACCEPTED') data.acceptedAt = null;
        }
        if (plan!.clearsNotApplicableReason) data.notApplicableReason = null;
        if (decision === 'REJECT' && newDue) data.dueDate = newDue;
        const ids = group.map((p) => p.row.id);
        const res = await tx.pbcItem.updateMany({ where: { id: { in: ids }, packageId: pkg.id, status: from }, data });
        if (res.count !== ids.length) throw new ConflictException('Algún requerimiento cambió mientras lo revisabas. Actualiza e inténtalo de nuevo.');
      }

      // Hilo del ítem: el motivo queda a la vista del auditado (y del equipo) en la conversación de ese requerimiento.
      if (reason.length > 0) {
        await tx.pbcMessage.createMany({
          data: plans.map(({ row }) => ({
            requestId: pkg.id, itemId: row.id, senderEmail: user.email, senderName: user.name, isAuditor: true,
            content: `${THREAD_PREFIX[decision]}${reason}`, attachmentUrls: [],
          })),
        });
      }
      await this.events.recordMany(tx, pkg.id, plans.map(({ row, plan }): PbcEventInput => ({
        itemId: row.id, type: DECISION_EVENT[decision], actor: teamActor(user),
        detail: {
          from: row.status, to: plan!.to, ...(reason && { reason }),
          ...(plan!.bumpsRejectionCount && { round: row.rejectionCount + 1 }),
          ...(decision === 'REJECT' && newDue && { newDueDate: newDue.toISOString().slice(0, 10) }),
        } as Prisma.InputJsonValue,
      })));

      await recomputePackage(tx, pkg.id, lockedAt, {
        resetStageToToday: plans.some((p) => p.plan!.bumpsRejectionCount),
        clearClientDone: plans.some((p) => p.plan!.clearsClientDone),
      });
      return { pkg, emailClient: plans.some((p) => p.plan!.emailsClient) };
    }, PBC_TX_OPTIONS);

    // Al pedir ajustes el auditado debe enterarse: UN correo por acción. Aceptar y «no aplica» no mandan correo.
    if (outcome.emailClient) await this.notifier.notifyClient(outcome.pkg, 'REJECTED');
    return this.loadDetail(pkg0.id, now);
  }

  /** Mensaje del equipo en el hilo de UN ítem (sin adjuntos). Avisa al auditado como cualquier respuesta del equipo. */
  async addItemMessage(packageId: string, itemId: string, user: AuthUser, content: string): Promise<PbcMessage> {
    const pkg0 = await this.loadPackage(packageId, user);
    const text = cleanOrThrow(content, 5000, 'El mensaje', { required: true });
    const { message, pkg } = await this.prisma.$transaction(async (tx) => {
      const locked = await lockPackage(tx, pkg0.id);
      const item = await tx.pbcItem.findFirst({ where: { id: itemId, packageId: locked.id }, select: { id: true } });
      if (!item) throw new NotFoundException('Requerimiento no encontrado');
      const msg = await tx.pbcMessage.create({
        data: { requestId: locked.id, itemId: item.id, senderEmail: user.email, senderName: user.name, isAuditor: true, content: text, attachmentUrls: [] },
      });
      await this.events.record(tx, locked.id, { itemId: item.id, type: PBC_EVENT.MESSAGE_SENT, actor: teamActor(user), detail: { scope: 'ITEM' } });
      return { message: msg, pkg: locked };
    }, PBC_TX_OPTIONS);
    await this.notifier.notifyClient(pkg, 'RESPONSE'); // «tienes una respuesta», sin el contenido; nunca rompe el envío
    return message;
  }

  // ─── Vencidos ─────────────────────────────────────────────────────────────────────────────────────────────────
  /**
   * Pasa a OVERDUE los ítems PENDING cuyo día límite ya terminó (día de El Salvador), de a un paquete por transacción (§5.5). `scope` limita a la organización
   * y a lo visible (botón manual); sin él mira todas las organizaciones (tarea programada). Un fallo en un paquete se registra y no detiene los demás.
   * Devuelve cuántos ítems cambiaron. Hasta 500 ítems por vuelta y `maxBatches` vueltas.
   */
  async markOverdueDue(
    now: Date, opts: { scope?: Prisma.PbcItemWhereInput; actor?: PbcEventActor; maxBatches?: number } = {},
  ): Promise<number> {
    const cutoff = overdueCutoff(now);
    const actor = opts.actor ?? { kind: 'SYSTEM' as const };
    let total = 0;
    for (let batch = 0; batch < (opts.maxBatches ?? 1); batch++) {
      const rows = await this.prisma.pbcItem.findMany({
        where: { status: 'PENDING', dueDate: { lt: cutoff }, ...opts.scope },
        select: { id: true, packageId: true }, orderBy: { packageId: 'asc' }, take: 500,
      });
      if (rows.length === 0) break;
      const byPackage = new Map<string, string[]>();
      for (const r of rows) byPackage.set(r.packageId, [...(byPackage.get(r.packageId) ?? []), r.id]);
      for (const [packageId, ids] of byPackage) {
        try {
          total += await this.overduePackage(packageId, ids, now, cutoff, actor);
        } catch (err) {
          this.logger.error(`No se pudieron marcar vencidos los ítems del paquete ${packageId}: ${(err as Error).message}`);
        }
      }
      if (rows.length < 500) break;
    }
    return total;
  }

  private async overduePackage(packageId: string, ids: string[], now: Date, cutoff: Date, actor: PbcEventActor): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const pkg = await lockPackage(tx, packageId);
      // Bajo el candado se vuelve a mirar: entre la consulta y aquí el auditado pudo entregar el ítem.
      const due = await tx.pbcItem.findMany({ where: { id: { in: ids }, packageId: pkg.id, status: 'PENDING', dueDate: { lt: cutoff } }, select: { id: true } });
      if (due.length === 0) return 0;
      const res = await tx.pbcItem.updateMany({
        where: { id: { in: due.map((d) => d.id) }, packageId: pkg.id, status: 'PENDING', dueDate: { lt: cutoff } }, data: { status: 'OVERDUE' },
      });
      if (res.count === 0) return 0;
      const flipped = res.count === due.length
        ? due
        : await tx.pbcItem.findMany({ where: { id: { in: due.map((d) => d.id) }, packageId: pkg.id, status: 'OVERDUE' }, select: { id: true } });
      await this.events.recordMany(tx, pkg.id, flipped.map((f): PbcEventInput => ({ itemId: f.id, type: PBC_EVENT.ITEM_OVERDUE, actor, detail: { from: 'PENDING', to: 'OVERDUE' } })));
      await recomputePackage(tx, pkg.id, now);
      return flipped.length;
    }, PBC_TX_OPTIONS);
  }
}

export type PackageDetail = Awaited<ReturnType<PbcItemsService['loadDetail']>>;
