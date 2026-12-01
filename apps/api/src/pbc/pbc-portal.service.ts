import {
  BadRequestException, ConflictException, GoneException, HttpException, Injectable, Logger, NotFoundException, ServiceUnavailableException,
  UnauthorizedException, UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PbcRequest, PbcPortalSession, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { PbcNotifierService } from './pbc-notifier.service';
import { PORTAL_FILE_SELECT, PbcFilesService, clientActor, closedItemMessage } from './pbc-files.service';
import { PBC_EVENT, PbcEventsService } from './pbc-events.service';
import { PBC_TX_OPTIONS, lockPackage, recomputePackage } from './pbc-package-lock';
import { PBC_TEXT_LIMITS } from './pbc-limits';
import {
  PbcItemStatus, PbcPackageStatus, canClientDeliver, doneBlockReason, doneRequiresNote, hasDeliverableContent, isAwaitingClient, packageProgress,
} from './pbc-items.util';
import { cleanOrThrow } from './pbc-items.service';
import { ClientInfo } from '../signatures/request-info.util';
import {
  derivePortalOtpKey, generateOtp, generateToken, hashToken, hmacOtp, isWellFormedToken, maskEmail, verifyOtp,
} from '../signatures/signature-crypto.util';
import {
  DAY_MS, HOUR_MS, OTP_LOCK_MS, OTP_MAX_FAILS_PER_CODE, OTP_MAX_FAILS_PER_HOUR, OTP_MAX_LOCKS, OTP_MAX_SENDS_PER_DAY,
  OTP_MAX_SENDS_PER_HOUR, OTP_MIN_GAP_MS, OTP_TTL_MS, SESSION_TTL_MS,
} from '../signatures/otp-limits';

/** Códigos por organización y día para el portal PBC: presupuesto propio, no compite con el de la firma. */
export const MAX_PBC_OTP_EMAILS_PER_ORG_PER_DAY = 1000;

const TOKEN_ERROR = 'Solicitud no encontrada o token inválido';
const SESSION_ERROR = 'Verifica tu correo nuevamente.';
const TX_OPTIONS = PBC_TX_OPTIONS;
const NO_INFO: ClientInfo = { ip: null, userAgent: null };
const ITEM_ID_ERROR = 'Requerimiento no encontrado';

/** Tipos de aviso al equipo que el portal pide al notificador (§5.4/§6.4 del diseño F2). Los adapta el paso P7 (`pbc-notifier.service.ts`). */
export type PortalTeamNotice = 'DELIVERY' | 'CLIENT_DONE' | 'MESSAGE';

const locked = () => new HttpException('Demasiados intentos. Vuelve a intentarlo en una hora.', 423);
// `reason` deja que la pantalla distinga el bloqueo de 1 hora del definitivo sin interpretar el texto.
const lockedForGood = () => new HttpException(
  { message: 'Este enlace se bloqueó por demasiados intentos fallidos. Pide al equipo auditor que te envíe uno nuevo.', reason: 'locked-permanent' }, 423,
);

/**
 * Lo único que ve el auditado de cada requerimiento (lista blanca, §6.4). NUNCA: `reviewedById`, `createdById`, `origin`, `templateItemId`, huellas ni rutas.
 */
export const PORTAL_ITEM_SELECT = {
  id: true, position: true, code: true, section: true, title: true, description: true, priority: true, dueDate: true, status: true,
  submittedAt: true, acceptedAt: true, rejectionReason: true, notApplicableReason: true, rejectionCount: true,
} satisfies Prisma.PbcItemSelect;

export const PORTAL_MESSAGE_SELECT = {
  id: true, isAuditor: true, senderName: true, content: true, attachmentUrls: true, createdAt: true, itemId: true,
} satisfies Prisma.PbcMessageSelect;

/**
 * Lo único que ve el auditado en el portal público (sin login). Antes se devolvía el registro completo: token,
 * organizationId, createdById, etc. (auditoría de seguridad 2026-10-18). F2: conserva TODOS los campos de antes (una página vieja abierta sigue pintando) y
 * agrega `clientDoneAt`, los requerimientos y, en archivos y mensajes, el requerimiento al que pertenecen (`itemId`; null = conversación general).
 */
export const PORTAL_SELECT = {
  id: true, title: true, description: true, status: true, dueDate: true,
  submittedAt: true, acceptedAt: true, rejectionReason: true,
  requestedToName: true, fileUrls: true, portalTokenExpiresAt: true, clientDoneAt: true,
  files:    { orderBy: { createdAt: 'asc' as const }, select: PORTAL_FILE_SELECT }, // lo que el auditado ya subió (sin rutas ni huellas)
  audit:    { select: { title: true } },
  messages: { orderBy: { createdAt: 'asc' as const }, select: PORTAL_MESSAGE_SELECT },
  items:    { orderBy: [{ position: 'asc' as const }, { createdAt: 'asc' as const }], select: PORTAL_ITEM_SELECT },
} satisfies Prisma.PbcRequestSelect;

/**
 * Portal PBC PÚBLICO del auditado (sin cuenta). Tener el enlace NO basta para ver ni escribir: hace falta además un código de
 * 6 dígitos que llega al correo registrado en la solicitud y la sesión corta que se abre al acertarlo (mismo mecanismo y
 * mismos parámetros que la firma por enlace; docs/portal-pbc-codigo-por-correo.md).
 * Nunca se registran ni se devuelven tokens, códigos o sesiones.
 */
@Injectable()
export class PbcPortalService {
  private readonly logger = new Logger(PbcPortalService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly email: EmailService,
    private readonly files: PbcFilesService,
    private readonly notifier: PbcNotifierService,
    private readonly events: PbcEventsService,
  ) {}

  // ═══ Resolución del enlace y la sesión ══════════════════════════════════════
  private encryptionKey(): string {
    const key = this.config.get<string>('ENCRYPTION_KEY', '');
    if (!key) throw new ServiceUnavailableException('El portal no está disponible: falta la clave de cifrado del servidor.');
    return key;
  }

  private static assertLinkActive(r: Pick<PbcRequest, 'portalTokenExpiresAt'>, now = new Date()): void {
    if (r.portalTokenExpiresAt && r.portalTokenExpiresAt.getTime() < now.getTime()) {
      throw new GoneException('Este enlace venció. Pide uno nuevo al equipo auditor.');
    }
  }

  /** Busca por la HUELLA del token (nunca se compara el token en claro) y descarta basura antes de tocar la BD. */
  private async loadByToken(token: unknown): Promise<PbcRequest> {
    if (!isWellFormedToken(token)) throw new NotFoundException(TOKEN_ERROR);
    const r = await this.prisma.pbcRequest.findUnique({ where: { portalTokenHash: hashToken(token) } });
    if (!r) throw new NotFoundException(TOKEN_ERROR);
    PbcPortalService.assertLinkActive(r);
    return r;
  }

  private async requireSession(r: Pick<PbcRequest, 'id'>, sessionToken: unknown): Promise<PbcPortalSession> {
    if (!isWellFormedToken(sessionToken)) throw new UnauthorizedException(SESSION_ERROR);
    const s = await this.prisma.pbcPortalSession.findUnique({ where: { tokenHash: hashToken(sessionToken) } });
    if (!s || s.requestId !== r.id || s.revokedAt || s.expiresAt.getTime() <= Date.now()) throw new UnauthorizedException(SESSION_ERROR);
    return s;
  }

  /** Token + sesión válidos → la solicitud. Todas las rutas protegidas pasan por aquí. */
  private async authorize(token: unknown, sessionToken: unknown): Promise<PbcRequest> {
    return (await this.authorizeWithSession(token, sessionToken)).request;
  }

  /** Igual, y además devuelve la sesión: la subida de archivos la vuelve a comprobar bajo el bloqueo de la solicitud. */
  private async authorizeWithSession(token: unknown, sessionToken: unknown): Promise<{ request: PbcRequest; session: PbcPortalSession }> {
    const request = await this.loadByToken(token);
    const session = await this.requireSession(request, sessionToken);
    return { request, session };
  }

  private async orgName(organizationId: string): Promise<string> {
    return (await this.prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true } })).name;
  }

  // ═══ GET / — portada sin datos de la solicitud ══════════════════════════════
  async getCover(token: unknown) {
    const r = await this.loadByToken(token);
    return {
      orgName: await this.orgName(r.organizationId),
      maskedEmail: maskEmail(r.requestedToEmail),
      expiresAt: r.portalTokenExpiresAt ? r.portalTokenExpiresAt.toISOString() : null,
    };
  }

  // ═══ POST /otp/send ═════════════════════════════════════════════════════════
  async sendOtp(token: unknown, info: ClientInfo) {
    const key = derivePortalOtpKey(this.encryptionKey());
    const r0 = await this.loadByToken(token);
    await this.assertDailyOtpCap(r0.organizationId);

    const code = generateOtp();
    const outcome = await this.prisma.$transaction(async (tx) => {
      const cur = await lockPackage(tx, r0.id);
      PbcPortalService.assertLinkActive(cur);
      const now = new Date();
      if (cur.portalLockCount >= OTP_MAX_LOCKS) return { kind: 'lockedForGood' as const };
      if (cur.portalLockedUntil && cur.portalLockedUntil > now) return { kind: 'locked' as const };
      const sentToday = await tx.pbcPortalEvent.count({ where: { requestId: cur.id, type: 'OTP_SENT', at: { gte: new Date(now.getTime() - DAY_MS) } } });
      if (sentToday >= OTP_MAX_SENDS_PER_DAY) return { kind: 'limit' as const };

      const fresh = !cur.portalOtpWindowStart || now.getTime() - cur.portalOtpWindowStart.getTime() > HOUR_MS;
      const windowStart = fresh ? now : cur.portalOtpWindowStart!;
      const sentCount = fresh ? 0 : cur.portalOtpSentCount;
      const failures = fresh ? 0 : cur.portalOtpFailuresHour;

      if (cur.portalOtpLastSentAt) {
        const wait = OTP_MIN_GAP_MS - (now.getTime() - cur.portalOtpLastSentAt.getTime());
        if (wait > 0) return { kind: 'wait' as const, seconds: Math.ceil(wait / 1000) };
      }
      if (sentCount >= OTP_MAX_SENDS_PER_HOUR) return { kind: 'limit' as const };

      // Un código nuevo invalida el anterior y reinicia sus intentos.
      await tx.pbcRequest.update({
        where: { id: cur.id },
        data: {
          portalOtpHash: hmacOtp(code, key, cur.id), portalOtpExpiresAt: new Date(now.getTime() + OTP_TTL_MS), portalOtpAttempts: 0,
          portalOtpSentCount: sentCount + 1, portalOtpLastSentAt: now, portalOtpWindowStart: windowStart, portalOtpFailuresHour: failures,
        },
      });
      await tx.pbcPortalEvent.create({ data: { requestId: cur.id, type: 'OTP_SENT', ip: info.ip, userAgent: info.userAgent } });
      return { kind: 'ok' as const };
    }, TX_OPTIONS);

    if (outcome.kind === 'lockedForGood') throw lockedForGood();
    if (outcome.kind === 'locked') throw locked();
    if (outcome.kind === 'wait') throw new HttpException(`Espera ${outcome.seconds} segundos para pedir otro código.`, 429);
    if (outcome.kind === 'limit') throw new HttpException('Pediste demasiados códigos. Inténtalo de nuevo más tarde.', 429);

    const sent = await this.email.sendPbcPortalOtp(r0.requestedToEmail, { orgName: await this.orgName(r0.organizationId), code });
    if (!sent.sent) throw new ServiceUnavailableException('No pudimos enviar el código. Inténtalo de nuevo en unos minutos.');
    return { sent: true, maskedEmail: maskEmail(r0.requestedToEmail), resendInSeconds: OTP_MIN_GAP_MS / 1000 };
  }

  /** Códigos por organización y día: un tercero que los pide en bucle no puede dejar a la organización sin cupo. */
  private async assertDailyOtpCap(organizationId: string): Promise<void> {
    const since = new Date(Date.now() - DAY_MS);
    const sent = await this.prisma.pbcPortalEvent.count({ where: { type: 'OTP_SENT', at: { gte: since }, request: { organizationId } } });
    if (sent >= MAX_PBC_OTP_EMAILS_PER_ORG_PER_DAY) {
      throw new HttpException('No podemos enviar más códigos por hoy. Inténtalo mañana o avisa al equipo auditor.', 429);
    }
  }

  // ═══ POST /otp/verify ═══════════════════════════════════════════════════════
  async verifyOtp(token: unknown, code: string, info: ClientInfo) {
    const key = derivePortalOtpKey(this.encryptionKey());
    const r0 = await this.loadByToken(token);

    // El resultado se calcula dentro de la transacción y las excepciones se lanzan DESPUÉS: los contadores de intentos
    // fallidos deben guardarse aunque la respuesta sea un error.
    const outcome = await this.prisma.$transaction(async (tx) => {
      const cur = await lockPackage(tx, r0.id);
      PbcPortalService.assertLinkActive(cur);
      const now = new Date();
      if (cur.portalLockCount >= OTP_MAX_LOCKS) return { kind: 'lockedForGood' as const };
      if (cur.portalLockedUntil && cur.portalLockedUntil > now) return { kind: 'locked' as const };
      if (!cur.portalOtpHash || !cur.portalOtpExpiresAt || cur.portalOtpExpiresAt <= now) return { kind: 'none' as const };

      const fresh = !cur.portalOtpWindowStart || now.getTime() - cur.portalOtpWindowStart.getTime() > HOUR_MS;
      const windowStart = fresh ? now : cur.portalOtpWindowStart!;
      const sentCount = fresh ? 0 : cur.portalOtpSentCount;
      const failuresBefore = fresh ? 0 : cur.portalOtpFailuresHour;

      if (verifyOtp(code, key, cur.id, cur.portalOtpHash)) {
        const sessionToken = generateToken();
        await tx.pbcRequest.update({
          where: { id: cur.id },
          data: { portalOtpHash: null, portalOtpExpiresAt: null, portalOtpAttempts: 0, portalOtpWindowStart: windowStart, portalOtpSentCount: sentCount, portalOtpFailuresHour: failuresBefore },
        });
        const session = await tx.pbcPortalSession.create({
          data: { requestId: cur.id, tokenHash: hashToken(sessionToken), expiresAt: new Date(now.getTime() + SESSION_TTL_MS), ip: info.ip, userAgent: info.userAgent },
        });
        await tx.pbcPortalEvent.create({ data: { requestId: cur.id, type: 'SESSION_STARTED', ip: info.ip, userAgent: info.userAgent } });
        return { kind: 'ok' as const, sessionToken, sessionExpiresAt: session.expiresAt };
      }

      const attempts = cur.portalOtpAttempts + 1;
      const failures = failuresBefore + 1;
      const lockNow = failures >= OTP_MAX_FAILS_PER_HOUR;
      const burned = attempts >= OTP_MAX_FAILS_PER_CODE;
      const lockNumber = cur.portalLockCount + 1;
      await tx.pbcRequest.update({
        where: { id: cur.id },
        data: {
          portalOtpAttempts: attempts, portalOtpFailuresHour: failures, portalOtpWindowStart: windowStart, portalOtpSentCount: sentCount,
          ...(burned || lockNow ? { portalOtpHash: null, portalOtpExpiresAt: null } : {}),
          ...(lockNow ? { portalLockedUntil: new Date(now.getTime() + OTP_LOCK_MS), portalLockCount: lockNumber } : {}),
        },
      });
      await tx.pbcPortalEvent.create({ data: { requestId: cur.id, type: 'OTP_FAILED', ip: info.ip, userAgent: info.userAgent, detail: { attempt: attempts } } });
      if (lockNow) {
        await tx.pbcPortalEvent.create({ data: { requestId: cur.id, type: 'OTP_LOCKED', ip: info.ip, userAgent: info.userAgent, detail: { failuresInWindow: failures, lockNumber } } });
        if (lockNumber >= OTP_MAX_LOCKS) {
          // Intentos de adivinar el código: el enlace queda inservible y también se cierran las sesiones abiertas.
          await tx.pbcPortalSession.updateMany({ where: { requestId: cur.id, revokedAt: null }, data: { revokedAt: now } });
          return { kind: 'lockedForGood' as const, notify: true };
        }
      }
      return lockNow ? { kind: 'locked' as const } : burned ? { kind: 'burned' as const } : { kind: 'wrong' as const, left: OTP_MAX_FAILS_PER_CODE - attempts };
    }, TX_OPTIONS);

    switch (outcome.kind) {
      case 'ok': return { sessionToken: outcome.sessionToken, sessionExpiresAt: outcome.sessionExpiresAt.toISOString() };
      case 'lockedForGood':
        if ('notify' in outcome) void this.notifyCreator(r0);
        throw lockedForGood();
      case 'locked': throw locked();
      case 'none': throw new BadRequestException('El código venció o no se solicitó. Pide uno nuevo.');
      case 'burned': throw new BadRequestException('Demasiados intentos con este código. Pide uno nuevo.');
      default: throw new BadRequestException(`Código incorrecto. Te quedan ${outcome.left} intento(s).`);
    }
  }

  /** Aviso al equipo cuando el enlace queda inservible. Nunca debe romper la respuesta al visitante. */
  private async notifyCreator(r: PbcRequest) {
    try {
      const creator = await this.prisma.user.findUnique({ where: { id: r.createdById }, select: { email: true } });
      if (!creator?.email) return;
      await this.email.sendPbcPortalLockedAlert(creator.email, { title: r.title, requestedToEmail: r.requestedToEmail, panelPath: `/dashboard/audits/${r.auditId}` });
    } catch (err) {
      this.logger.warn(`No se pudo avisar al equipo del bloqueo del portal (${r.id}): ${(err as Error).message}`);
    }
  }

  // ═══ Rutas protegidas por sesión ════════════════════════════════════════════
  /**
   * Autocuración al LEER: un paquete anterior a F2 (formato 0) sin ítems recibe su ítem único (`ensureLegacyItem`, dentro del candado). Barato: una sola
   * consulta si ya tiene ítems; solo entra a la transacción si hace falta.
   */
  private async healLegacy(r: Pick<PbcRequest, 'id' | 'formatVersion'>): Promise<void> {
    if (r.formatVersion !== 0) return;
    if ((await this.prisma.pbcItem.count({ where: { packageId: r.id } })) > 0) return;
    await this.prisma.$transaction((tx) => lockPackage(tx, r.id), TX_OPTIONS);
  }

  /** Lo que ve el auditado: el registro acotado de `PORTAL_SELECT` más el avance (calculado de los requerimientos). */
  private async view(packageId: string, now = new Date()) {
    const row = await this.prisma.pbcRequest.findUniqueOrThrow({ where: { id: packageId }, select: PORTAL_SELECT });
    return { ...row, progress: packageProgress(row.items as unknown as Array<{ status: PbcItemStatus; dueDate: Date }>, now) };
  }

  async getRequest(token: unknown, sessionToken: unknown) {
    const r = await this.authorize(token, sessionToken);
    await this.healLegacy(r);
    return this.view(r.id);
  }

  /** El identificador de la ruta es texto del visitante: se descarta lo que no puede ser un id antes de tocar la base. */
  private static assertItemId(itemId: unknown): asserts itemId is string {
    if (typeof itemId !== 'string' || itemId.length === 0 || itemId.length > PBC_TEXT_LIMITS.itemId) throw new NotFoundException(ITEM_ID_ERROR);
  }

  /**
   * Comprobaciones que se repiten BAJO el candado de toda escritura del auditado: el paquete no se cerró (aceptado), el enlace no venció y la sesión sigue
   * vigente (el equipo pudo aceptar, regenerar el enlace o revocarla entre la autorización y aquí).
   */
  private async assertOpenUnderLock(tx: Prisma.TransactionClient, pkg: PbcRequest, sessionId: string, closedMessage: string): Promise<Date> {
    const now = new Date();
    if (pkg.status === 'ACCEPTED') throw new ConflictException(closedMessage);
    PbcPortalService.assertLinkActive(pkg, now);
    const s = await tx.pbcPortalSession.findUnique({ where: { id: sessionId } });
    if (!s || s.requestId !== pkg.id || s.revokedAt || s.expiresAt.getTime() <= now.getTime()) throw new UnauthorizedException(SESSION_ERROR);
    return now;
  }

  /** Aviso al equipo. Nombres de §5.4/§6.4; si el notificador aún no conoce alguno, el aviso falla en silencio dentro de él (nunca rompe la respuesta). */
  private notifyTeam(pkg: PbcRequest, kind: PortalTeamNotice): Promise<void> {
    return this.notifier.notifyTeam(pkg, kind as Parameters<PbcNotifierService['notifyTeam']>[1]);
  }

  // ─── Mensajes ─────────────────────────────────────────────────────────────────────────────────────────────────
  /** Mensaje del auditado (general si `itemId` es null, o en el hilo de un requerimiento). `fileIds`: archivos pendientes de ESE ámbito; pasan a colgar del mensaje. */
  private async postMessage(
    request: PbcRequest, sessionId: string, itemId: string | null, content: string, fileIds: string[] | undefined, info: ClientInfo,
  ) {
    const text = cleanOrThrow(content, 5000, 'El mensaje', { required: true });
    const { message, pkg } = await this.prisma.$transaction(async (tx) => {
      // Se vuelve a comprobar bajo el candado: el equipo pudo aceptar el paquete entre la autorización y aquí.
      const cur = await lockPackage(tx, request.id);
      await this.assertOpenUnderLock(tx, cur, sessionId, 'Esta solicitud ya fue aceptada y no acepta más mensajes');
      if (itemId) {
        const item = await tx.pbcItem.findFirst({ where: { id: itemId, packageId: cur.id }, select: { id: true } });
        if (!item) throw new NotFoundException(ITEM_ID_ERROR);
      }
      const msg = await tx.pbcMessage.create({
        data: { requestId: cur.id, itemId, senderEmail: cur.requestedToEmail, senderName: cur.requestedToName ?? 'Auditado', isAuditor: false, content: text },
        select: PORTAL_MESSAGE_SELECT,
      });
      // Paquete anterior a F2 con UN solo ítem: la página vieja sube sus archivos a ese ítem y los adjunta al mensaje general (compatibilidad).
      const only = itemId || cur.formatVersion !== 0 ? [] : await tx.pbcItem.findMany({ where: { packageId: cur.id }, select: { id: true }, take: 2 });
      const scope: Array<string | null> = itemId ? [itemId] : only.length === 1 ? [null, only[0].id] : [null];
      const attached = await this.files.attachToMessage(tx, cur.id, fileIds, msg.id, scope);
      await this.events.record(tx, cur.id, {
        itemId, type: PBC_EVENT.MESSAGE_SENT, actor: clientActor(cur, info), detail: { scope: itemId ? 'ITEM' : 'GENERAL', files: attached },
      });
      return { message: msg, pkg: cur };
    }, TX_OPTIONS);
    await this.notifyTeam(pkg, 'MESSAGE'); // campana + correo al equipo; nunca rompe la respuesta al auditado
    return message;
  }

  /** Mensaje del auditado en la conversación GENERAL del paquete. */
  async addMessage(token: unknown, sessionToken: unknown, content: string, fileIds?: string[], info: ClientInfo = NO_INFO) {
    const { request, session } = await this.authorizeWithSession(token, sessionToken);
    return this.postMessage(request, session.id, null, content, fileIds, info);
  }

  /** Mensaje del auditado en el hilo de UN requerimiento (`fileIds` = archivos pendientes de ese requerimiento). */
  async addItemMessage(token: unknown, sessionToken: unknown, itemId: unknown, content: string, fileIds?: string[], info: ClientInfo = NO_INFO) {
    const { request, session } = await this.authorizeWithSession(token, sessionToken);
    PbcPortalService.assertItemId(itemId);
    return this.postMessage(request, session.id, itemId, content, fileIds, info);
  }

  // ─── Entregar un requerimiento ────────────────────────────────────────────────────────────────────────────────
  /**
   * Núcleo de «entregar»: todo bajo el candado del paquete (§5.1). `target` = un requerimiento por id, o `single` (ruta vieja `submit`: el paquete debe tener
   * exactamente UN requerimiento). El ítem se carga SIEMPRE con `{ id, packageId }`. Los archivos pendientes del ítem forman la entrega (y cuelgan del mensaje
   * de la nota, si la hay); el cambio de estado se RECLAMA con `updateMany` condicional (lección #45) y el paquete se recalcula en la misma transacción.
   */
  private async deliverCore(
    request: PbcRequest, sessionId: string, target: { itemId: string } | { single: true }, rawNote: string | undefined, info: ClientInfo, maxNote: number,
  ) {
    const note = rawNote == null ? '' : cleanOrThrow(rawNote, maxNote, 'La nota');
    const pkg = await this.prisma.$transaction(async (tx) => {
      const cur = await lockPackage(tx, request.id);
      const now = await this.assertOpenUnderLock(tx, cur, sessionId, 'Esta solicitud ya fue aceptada');

      let item: { id: string; status: string; rejectionCount: number } | null;
      if ('itemId' in target) {
        item = await tx.pbcItem.findFirst({ where: { id: target.itemId, packageId: cur.id }, select: { id: true, status: true, rejectionCount: true } });
      } else {
        const rows = await tx.pbcItem.findMany({ where: { packageId: cur.id }, select: { id: true, status: true, rejectionCount: true }, take: 2 });
        if (rows.length !== 1) throw new ConflictException('Actualiza la página para ver la lista de requerimientos.');
        item = rows[0];
      }
      if (!item) throw new NotFoundException(ITEM_ID_ERROR);
      const from = item.status as PbcItemStatus;
      if (!canClientDeliver(from, cur.status as PbcPackageStatus)) {
        throw new ConflictException(from === 'NOT_APPLICABLE' ? 'Este requerimiento fue marcado como «no aplica».' : 'Este requerimiento ya fue aceptado.');
      }

      const pending = await this.files.pendingCount(tx, cur.id, item.id);
      if (!hasDeliverableContent(pending, note)) {
        throw new UnprocessableEntityException('Sube al menos un archivo o escribe una nota para entregar este requerimiento.');
      }
      const noteMessage = note
        ? await tx.pbcMessage.create({
            data: {
              requestId: cur.id, itemId: item.id, senderEmail: cur.requestedToEmail, senderName: cur.requestedToName ?? 'Auditado', isAuditor: false,
              content: `📎 Respuesta enviada: ${note}`,
            },
            select: { id: true },
          })
        : null;
      const delivered = await this.files.deliverItem(tx, { requestId: cur.id, itemId: item.id, noteMessageId: noteMessage?.id ?? null, round: item.rejectionCount });

      const claim = await tx.pbcItem.updateMany({
        where: { id: item.id, packageId: cur.id, status: from },
        data: { status: 'SUBMITTED', submittedAt: now, submittedByEmail: cur.requestedToEmail },
      });
      if (claim.count !== 1) throw new ConflictException('El requerimiento cambió mientras lo entregabas. Actualiza la página e inténtalo de nuevo.');

      await this.events.record(tx, cur.id, {
        itemId: item.id, type: PBC_EVENT.ITEM_DELIVERED, actor: clientActor(cur, info),
        detail: { from, files: delivered, note: note.length > 0, round: item.rejectionCount },
      });
      await recomputePackage(tx, cur.id, now);
      return cur;
    }, TX_OPTIONS);
    await this.notifyTeam(pkg, 'DELIVERY'); // el notificador agrupa: 40 entregas seguidas son un solo aviso por ventana
    return this.view(request.id);
  }

  /** «Entregar este requerimiento»: sus archivos pendientes (y la nota, obligatoria si no hay archivos nuevos) pasan a revisión del equipo. */
  async deliver(token: unknown, sessionToken: unknown, itemId: unknown, note?: string, info: ClientInfo = NO_INFO) {
    const { request, session } = await this.authorizeWithSession(token, sessionToken);
    PbcPortalService.assertItemId(itemId);
    return this.deliverCore(request, session.id, { itemId }, note, info, PBC_TEXT_LIMITS.note);
  }

  /**
   * COMPATIBILIDAD (página vieja abierta): `POST submit` vale solo si el paquete tiene exactamente UN requerimiento; entonces entrega ese con `auditeeNotes` como
   * nota. Con varios, 409 «Actualiza la página». Mantiene el tope de 5000 caracteres de la nota de antes.
   */
  async submit(token: unknown, sessionToken: unknown, auditeeNotes?: string, info: ClientInfo = NO_INFO) {
    const { request, session } = await this.authorizeWithSession(token, sessionToken);
    await this.healLegacy(request);
    return this.deliverCore(request, session.id, { single: true }, auditeeNotes, info, 5000);
  }

  // ─── «Terminé este paquete» ───────────────────────────────────────────────────────────────────────────────────
  /**
   * El auditado avisa que no tiene más que entregar (§5.2, decisión D2). Con requerimientos que aún esperan algo, la nota es OBLIGATORIA («qué falta y por qué»).
   * Se RECLAMA con `updateMany` condicional sobre `clientDoneAt` (dos clics a la vez: uno solo avisa al equipo). El equipo lo borra al rechazar, reabrir o agregar.
   */
  async done(token: unknown, sessionToken: unknown, rawNote?: string, info: ClientInfo = NO_INFO) {
    const { request, session } = await this.authorizeWithSession(token, sessionToken);
    const note = rawNote == null ? '' : cleanOrThrow(rawNote, PBC_TEXT_LIMITS.note, 'La nota');
    const pkg = await this.prisma.$transaction(async (tx) => {
      const cur = await lockPackage(tx, request.id);
      const now = await this.assertOpenUnderLock(tx, cur, session.id, 'Esta solicitud ya fue aceptada');
      const items = (await tx.pbcItem.findMany({ where: { packageId: cur.id }, select: { status: true } })) as Array<{ status: PbcItemStatus }>;
      const block = doneBlockReason(cur.status as PbcPackageStatus, cur.clientDoneAt, items.length);
      if (block === 'PACKAGE_ACCEPTED') throw new ConflictException('Esta solicitud ya fue aceptada');
      if (block === 'ALREADY_DONE') throw new ConflictException('Ya avisaste que terminaste. El equipo auditor revisará tus entregas.');
      if (block === 'NO_ITEMS') throw new ConflictException('Este paquete aún no tiene requerimientos.');
      if (doneRequiresNote(items) && note.length === 0) {
        throw new UnprocessableEntityException('Explica qué falta y por qué antes de avisar que terminaste.');
      }

      const claim = await tx.pbcRequest.updateMany({ where: { id: cur.id, clientDoneAt: null, status: { not: 'ACCEPTED' } }, data: { clientDoneAt: now } });
      if (claim.count !== 1) throw new ConflictException('Ya avisaste que terminaste. El equipo auditor revisará tus entregas.');

      if (note) {
        await tx.pbcMessage.create({
          data: {
            requestId: cur.id, itemId: null, senderEmail: cur.requestedToEmail, senderName: cur.requestedToName ?? 'Auditado', isAuditor: false,
            content: `✅ Terminé este paquete. ${note}`,
          },
          select: { id: true },
        });
      }
      await this.events.record(tx, cur.id, {
        type: PBC_EVENT.CLIENT_DONE, actor: clientActor(cur, info), detail: { pendingItems: items.filter((i) => isAwaitingClient(i.status)).length, note: note.length > 0 },
      });
      await recomputePackage(tx, cur.id, now);
      return cur;
    }, TX_OPTIONS);
    await this.notifyTeam(pkg, 'CLIENT_DONE'); // uno por ciclo: el reclamo de `clientDoneAt` lo garantiza
    return this.view(request.id);
  }

  // ═══ Archivos ═══════════════════════════════════════════════════════════════
  /**
   * COMPATIBILIDAD: `POST files` sin requerimiento. Paquete anterior a F2 con UN solo requerimiento → ese requerimiento; cualquier otro caso → adjunto de la
   * conversación general (un paquete con varios requerimientos no puede adivinar a cuál se refiere una página vieja).
   */
  private async compatItem(request: PbcRequest): Promise<{ id: string } | null> {
    if (request.formatVersion !== 0) return null;
    await this.healLegacy(request);
    const rows = await this.prisma.pbcItem.findMany({ where: { packageId: request.id }, select: { id: true }, take: 2 });
    return rows.length === 1 ? rows[0] : null;
  }

  async uploadFile(token: unknown, sessionToken: unknown, file: { originalname: string; buffer: Buffer } | undefined, info: ClientInfo = NO_INFO) {
    const { request, session } = await this.authorizeWithSession(token, sessionToken);
    if (!file) throw new BadRequestException('Falta el archivo.');
    if (request.status === 'ACCEPTED') throw new ConflictException('Esta solicitud ya fue aceptada y no recibe más archivos.');
    return this.files.accept(request, await this.compatItem(request), session.id, file, info);
  }

  /** Sube un archivo a UN requerimiento (el ítem se busca con el paquete del token: uno ajeno es 404). La misma tubería de defensa de siempre. */
  async uploadItemFile(
    token: unknown, sessionToken: unknown, itemId: unknown, file: { originalname: string; buffer: Buffer } | undefined, info: ClientInfo = NO_INFO,
  ) {
    const { request, session } = await this.authorizeWithSession(token, sessionToken);
    PbcPortalService.assertItemId(itemId);
    if (!file) throw new BadRequestException('Falta el archivo.');
    if (request.status === 'ACCEPTED') throw new ConflictException('Esta solicitud ya fue aceptada y no recibe más archivos.');
    const item = await this.prisma.pbcItem.findFirst({ where: { id: itemId, packageId: request.id }, select: { id: true, status: true } });
    if (!item) throw new NotFoundException(ITEM_ID_ERROR);
    // Aviso temprano (antes de gastar antivirus): el estado se vuelve a comprobar bajo el candado al registrar.
    if (!canClientDeliver(item.status as PbcItemStatus, request.status as PbcPackageStatus)) throw new ConflictException(closedItemMessage(item.status as PbcItemStatus));
    return this.files.accept(request, { id: item.id }, session.id, file, info);
  }

  async removeFile(token: unknown, sessionToken: unknown, fileId: string, info: ClientInfo = NO_INFO) {
    const r = await this.authorize(token, sessionToken);
    return { removed: await this.files.removePending(r.id, fileId, clientActor(r, info)) };
  }
}
