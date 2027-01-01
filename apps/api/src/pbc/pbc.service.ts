import {
  BadRequestException, Injectable, NotFoundException, ForbiddenException,
  ConflictException, ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { PbcFilesService } from './pbc-files.service';
import { PbcNotifierService } from './pbc-notifier.service';
import { CreatePbcRequestDto } from './dto/create-pbc-request.dto';
import { AuthUser } from '../auth/jwt.strategy';
import { PbcRequestStatus } from '@prisma/client';
import { decryptSecret, encryptSecret } from '../common/utils/signing-key.util';
import { assertInvestigationAccess, INVESTIGATION_SELECT, visibleAuditWhere } from '../common/utils/investigation-scope.util';
import { countByStatus, searchTerm } from '../common/utils/list-search.util';
import { generateToken, hashToken } from '../signatures/signature-crypto.util';
import { overdueCutoff } from './pbc-reminders.util';
import { PBC_EVENT, PbcEventsService } from './pbc-events.service';
import { NewItemSpec, PbcItemsService, cleanOrThrow, teamActor, toItemView } from './pbc-items.service';
import { PBC_TX_OPTIONS, lockPackage, recomputePackage } from './pbc-package-lock';
import { PBC_MAX_ITEMS_PER_PACKAGE, PBC_TEXT_LIMITS } from './pbc-limits';
import { AWAITING_CLIENT, nextClientDue, PbcItemStatus, packageProgress, portalExpiryFor } from './pbc-items.util';
import { portalLockOf, withoutPortalSecrets } from './pbc-secrets.util';

// Se siguen exportando desde aquí: otros módulos y pruebas los importan de `pbc.service`.
export { portalLockOf, withoutPortalSecrets };

/**
 * Vencimiento del enlace del portal público (decisión 2026-10-18): 30 días
 * después de la fecha límite de la solicitud (o desde hoy, si esa fecha ya
 * pasó). Mover una fecha lo extiende (`recomputePackage`) y "Regenerar enlace" lo renueva. Antes los enlaces no vencían nunca.
 */
const portalExpiry = (...dueDates: Date[]): Date => portalExpiryFor([...dueDates, new Date()]);

/**
 * Paquetes del portal PBC para el equipo (docs/requerimientos-f2-diseno.md). `PbcRequest` ES el paquete; sus ítems los maneja `PbcItemsService`. Todo cambio de
 * estado pasa por `lockPackage` + `recomputePackage` (`pbc-package-lock.ts`): aquí nunca se escribe `status` a mano salvo el valor inicial al crear.
 */
@Injectable()
export class PbcService {
  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private email: EmailService,
    private files: PbcFilesService,
    private notifier: PbcNotifierService,
    private items: PbcItemsService,
    private events: PbcEventsService,
  ) {}

  /** Genera un token nuevo y devuelve el token en claro (para el enlace) junto con lo único que se guarda de él. */
  private issueToken(): { token: string; stored: { portalTokenHash: string; portalTokenEncrypted: string } } {
    const key = this.config.get<string>('ENCRYPTION_KEY', '');
    if (!key) throw new ServiceUnavailableException('Falta la clave de cifrado del servidor (ENCRYPTION_KEY).');
    const token = generateToken();
    return { token, stored: { portalTokenHash: hashToken(token), portalTokenEncrypted: encryptSecret(token, key) } };
  }

  /**
   * La auditoría es de la organización y, si está en modo investigación, el usuario es del equipo (o CAE/ADMIN).
   * Revisión de seguridad F5b (2026-10-19): antes cualquiera de la organización podía leer la solicitud, recuperar el
   * enlace del auditado y escribir en el portal como si fuera él.
   */
  private async assertAuditVisible(auditId: string, user: AuthUser) {
    const audit = await this.prisma.audit.findFirst({
      where: { id: auditId, organizationId: user.organizationId },
      select: INVESTIGATION_SELECT,
    });
    if (!audit) throw new NotFoundException('Auditoría no encontrada');
    assertInvestigationAccess(audit, user);
  }

  /** Solicitud PBC de la organización y visible para el usuario; devuelve su id de auditoría. */
  private async assertRequestVisible(id: string, user: AuthUser): Promise<{ id: string; auditId: string }> {
    const request = await this.prisma.pbcRequest.findFirst({
      where: { id, organizationId: user.organizationId },
      select: { id: true, auditId: true },
    });
    if (!request) throw new NotFoundException('Solicitud PBC no encontrada');
    await this.assertAuditVisible(request.auditId, user);
    return request;
  }

  /**
   * Fila de un listado + avance. Un paquete de formato 0 que aún no tiene su ítem (nadie lo ha abierto desde que se desplegó F2) se cuenta como un ítem con el
   * estado del paquete: así el listado no muestra «0 de 0» a una solicitud real.
   */
  private withProgress<
    T extends { items: Array<{ status: PbcItemStatus; dueDate: Date }>; formatVersion: number; status: PbcItemStatus; dueDate: Date; reminderAnchor: Date | null },
  >(row: T, now: Date) {
    const { items, ...rest } = row;
    const effective = items.length === 0 && row.formatVersion === 0 ? [{ status: row.status, dueDate: row.dueDate }] : items;
    return {
      ...withoutPortalSecrets(rest),
      progress: packageProgress(effective, now),
      nextDue: nextClientDue(effective)?.toISOString() ?? null,
    };
  }

  // ─── Métodos autenticados (auditor) ──────────────────────────────────────────

  /**
   * Crea el PAQUETE (`formatVersion: 1`) con sus ítems, su evento de creación y el recálculo, todo en una transacción. Sin `items` ni `templateId` nace con UN
   * ítem (título, descripción y fecha del paquete: lo que hacía el formulario); `items: []` explícito crea un paquete vacío; con `templateId` se copian
   * primero los ítems de la plantilla de la organización (activa). El correo con el enlace sale DESPUÉS de confirmar y no rompe la creación.
   */
  async create(dto: CreatePbcRequestDto, user: AuthUser) {
    await this.assertAuditVisible(dto.auditId, user);
    const now = new Date();
    const title = cleanOrThrow(dto.title, PBC_TEXT_LIMITS.title, 'El título', { required: true });
    const description = cleanOrThrow(dto.description ?? '', PBC_TEXT_LIMITS.description, 'La descripción');
    const dueDate = new Date(dto.dueDate);

    const specs: NewItemSpec[] = [];
    if (dto.templateId) specs.push(...await this.items.templateSpecs(user.organizationId, dto.templateId, dueDate, now));
    if (dto.items) specs.push(...this.items.normalizeSpecs(dto.items, dueDate, 'MANUAL'));
    if (!dto.templateId && dto.items === undefined) {
      specs.push({ title, description, section: null, code: null, priority: 'MEDIUM', dueDate, origin: 'MANUAL' });
    }
    if (specs.length > PBC_MAX_ITEMS_PER_PACKAGE) {
      throw new UnprocessableEntityException(`Un paquete admite hasta ${PBC_MAX_ITEMS_PER_PACKAGE} ítems (llegaron ${specs.length}).`);
    }

    const { token, stored } = this.issueToken();
    const { created, rows } = await this.prisma.$transaction(async (tx) => {
      const pkg = await tx.pbcRequest.create({
        data: {
          auditId:          dto.auditId,
          organizationId:   user.organizationId,
          title,
          description,
          requestedToEmail: dto.assignedToEmail,
          requestedToName:  dto.assignedToName,
          dueDate,
          ...stored,
          portalTokenExpiresAt: portalExpiry(dueDate),
          // El estado inicial se confirma con `recomputePackage` más abajo (un paquete vacío o con ítems pendientes es PENDING).
          status:           PbcRequestStatus.PENDING,
          createdById:      user.id,
          // Avisos automáticos al auditado (respuestas y recordatorios): sí, salvo que el equipo los desmarque (fase F1).
          clientNoticesEnabled: dto.clientNoticesEnabled ?? true,
          // F2: todo paquete que crea este código es de formato 1 (nunca lo toca el relleno de los paquetes anteriores).
          formatVersion:    1,
        },
      });
      await this.events.record(tx, pkg.id, {
        type: PBC_EVENT.PACKAGE_CREATED, actor: teamActor(user), detail: { items: specs.length, templateId: dto.templateId ?? null },
      });
      const inserted = await this.items.insertItems(tx, pkg, specs, user, 'MANUAL');
      await recomputePackage(tx, pkg.id, now);
      const fresh = await tx.pbcRequest.findUniqueOrThrow({ where: { id: pkg.id }, include: { audit: { select: { id: true, title: true } } } });
      return { created: fresh, rows: inserted };
    }, PBC_TX_OPTIONS);

    // Invitación con el enlace: solo si el equipo la pidió. No rompe la creación si el correo no sale: el equipo sigue pudiendo copiar el enlace.
    const inviteSent = dto.sendInvite ? await this.notifier.sendInvite(created, token, created.audit.title) : false;
    return {
      ...withoutPortalSecrets(created),
      items: rows.map((r) => toItemView(r)),
      progress: packageProgress(rows as Array<{ status: PbcItemStatus; dueDate: Date }>, now),
      nextDue: nextClientDue(rows as Array<{ status: PbcItemStatus; dueDate: Date }>)?.toISOString() ?? null,
      inviteSent,
    };
  }

  async findAllForAudit(auditId: string, user: AuthUser) {
    await this.assertAuditVisible(auditId, user);

    const now = new Date();
    const rows = await this.prisma.pbcRequest.findMany({
      // organizationId además del auditId: el id de auditoría ya se validó arriba, esto es la segunda capa.
      where: { auditId, organizationId: user.organizationId },
      orderBy: [{ status: 'asc' }, { dueDate: 'asc' }],
      include: {
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
        items: { select: { status: true, dueDate: true } },
      },
    });
    return rows.map((r) => this.withProgress(r, now));
  }

  async findAllForOrg(
    user: AuthUser,
    page = 1,
    limit = 20,
    status?: PbcRequestStatus,
    search?: string,
  ) {
    const term = searchTerm(search);
    const base = {
      organizationId: user.organizationId,
      audit: visibleAuditWhere(user), // sin las auditorías en modo investigación ajenas a su equipo
      ...(term && { OR: [{ title: term }, { requestedToEmail: term }, { audit: { title: term } }] }),
    };
    const where = { ...base, ...(status && { status }) };

    const now = new Date();
    const [data, total, byStatus] = await Promise.all([
      this.prisma.pbcRequest.findMany({
        where,
        skip:    (page - 1) * limit,
        take:    limit,
        orderBy: [{ dueDate: 'asc' }, { status: 'asc' }],
        include: {
          audit:    { select: { id: true, title: true } },
          messages: { orderBy: { createdAt: 'desc' }, take: 1 },
          items:    { select: { status: true, dueDate: true } },
        },
      }),
      this.prisma.pbcRequest.count({ where }),
      // Las tarjetas cuentan todos los estados, aunque la lista esté filtrada por uno.
      this.prisma.pbcRequest.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
    ]);

    return {
      data: data.map((r) => this.withProgress(r, now)),
      meta: { total, page, totalPages: Math.ceil(total / limit), counts: countByStatus(byStatus) },
    };
  }

  /** Detalle del paquete para el equipo (`PackageDetail`, §6.2): ítems, archivos por ítem y ronda, conversación y avance. */
  async findOneForAuditor(id: string, user: AuthUser) {
    const request = await this.prisma.pbcRequest.findUnique({ where: { id }, select: { id: true, organizationId: true, auditId: true } });
    if (!request) throw new NotFoundException('Solicitud PBC no encontrada');
    if (request.organizationId !== user.organizationId) throw new ForbiddenException();
    await this.assertAuditVisible(request.auditId, user);
    await this.items.ensureLegacyItems(id); // un paquete anterior a F2 que nadie había abierto recibe aquí su ítem
    return this.items.loadDetail(id);
  }

  /**
   * Descarga de un archivo que entregó el auditado: la COPIA LIMPIA en PDF (el original queda en cuarentena y no se sirve) o, si es Excel o Word, el archivo revisado tal cual. Solo para el equipo autenticado
   * de la organización dueña y que pueda ver la auditoría (modo investigación). Otra organización recibe 404, no 403: no se revela que existe.
   */
  async downloadFile(fileId: string, user: AuthUser) {
    const file = await this.prisma.pbcFile.findFirst({
      where: { id: fileId, request: { organizationId: user.organizationId } },
      select: { id: true, requestId: true, safePath: true, originalName: true, detectedType: true },
    });
    if (!file) throw new NotFoundException('Archivo no encontrado');
    await this.assertRequestVisible(file.requestId, user);
    return this.files.readSafeCopy(file);
  }

  /** Mensaje del equipo en la conversación GENERAL del paquete (el de un ítem va por `PbcItemsService.addItemMessage`). */
  async addAuditorMessage(
    id: string,
    user: AuthUser,
    content: string,
    attachmentUrls?: string[],
  ) {
    const request = await this.prisma.pbcRequest.findUnique({
      where: { id },
      include: { audit: { select: { organizationId: true } } },
    });
    if (!request) throw new NotFoundException('Solicitud PBC no encontrada');
    if (request.audit.organizationId !== user.organizationId) throw new ForbiddenException();
    await this.assertAuditVisible(request.auditId, user);

    const message = await this.prisma.$transaction(async (tx) => {
      await lockPackage(tx, id);
      const m = await tx.pbcMessage.create({
        data: {
          requestId:      id,
          senderEmail:    user.email,
          senderName:     user.name,
          isAuditor:      true,
          content,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          attachmentUrls: (attachmentUrls ?? []) as any,
        },
      });
      await this.events.record(tx, id, { type: PBC_EVENT.MESSAGE_SENT, actor: teamActor(user), detail: { scope: 'GENERAL' } });
      return m;
    }, PBC_TX_OPTIONS);
    await this.notifier.notifyClient(request, 'RESPONSE'); // «tienes una respuesta», sin el contenido; nunca rompe el envío
    return message;
  }

  /**
   * Estadísticas de una auditoría. F2: `byStatus` y `overdue` son de ÍTEMS (los estados incluyen NOT_APPLICABLE) y `packages.byStatus` cuenta paquetes. El
   * `overdue` cuenta lo que espera al auditado y ya pasó su día límite, por día de El Salvador (corrige la nota «conocido y aceptado» de F1).
   */
  async getStats(auditId: string, user: AuthUser) {
    await this.assertAuditVisible(auditId, user);
    const itemWhere = { package: { auditId, organizationId: user.organizationId } };

    const [byStatus, overdue, packages] = await Promise.all([
      this.prisma.pbcItem.groupBy({ by: ['status'], where: itemWhere, _count: { id: true } }),
      this.prisma.pbcItem.count({
        where: { ...itemWhere, status: { in: [...AWAITING_CLIENT] }, dueDate: { lt: overdueCutoff(new Date()) } },
      }),
      this.prisma.pbcRequest.groupBy({ by: ['status'], where: { auditId, organizationId: user.organizationId }, _count: { id: true } }),
    ]);

    return { byStatus, overdue, packages: { byStatus: packages } };
  }

  /**
   * Ruta vieja `PATCH :id/review` (compatibilidad): solo vale con UN ítem; traduce a la revisión del ítem. Con varios, 409 «revisa cada uno».
   * Rechazar ahora exige motivo (antes las notas eran opcionales): el motivo es lo que ve el auditado.
   */
  async review(
    id: string,
    status: PbcRequestStatus,
    notes: string | undefined,
    user: AuthUser,
  ) {
    const request = await this.prisma.pbcRequest.findUnique({
      where: { id },
      include: { audit: { select: { organizationId: true } } },
    });
    if (!request) throw new NotFoundException('Solicitud PBC no encontrada');
    if (request.audit.organizationId !== user.organizationId) throw new ForbiddenException();
    await this.assertAuditVisible(request.auditId, user);

    const decision = status === PbcRequestStatus.ACCEPTED ? 'ACCEPT' : status === PbcRequestStatus.REJECTED ? 'REJECT' : null;
    if (!decision) throw new BadRequestException('Solo se puede aceptar o rechazar.');
    return this.items.review(id, { decision, reason: notes }, user, { single: true });
  }

  /** Rota el enlace: el anterior deja de servir al instante. Devuelve el enlace nuevo UNA vez y su vencimiento. */
  async regenerateToken(id: string, user: AuthUser) {
    await this.assertRequestVisible(id, user);
    const request = await this.prisma.pbcRequest.findFirst({
      where: { id, organizationId: user.organizationId },
      select: { id: true, dueDate: true },
    });
    if (!request) throw new NotFoundException('Solicitud no encontrada');

    const { token, stored } = this.issueToken();
    // Un enlace nuevo parte de cero: sin código vigente, sin contadores ni bloqueos, y las sesiones abiertas dejan de servir.
    // Bajo el candado del paquete: el portal escribe esos mismos contadores bajo el mismo candado.
    const updated = await this.prisma.$transaction(async (tx) => {
      await lockPackage(tx, id);
      const items = await tx.pbcItem.findMany({ where: { packageId: id }, select: { dueDate: true } });
      const u = await tx.pbcRequest.update({
        where: { id },
        data: {
          ...stored, portalTokenExpiresAt: portalExpiry(request.dueDate, ...items.map((i) => i.dueDate)),
          portalOtpHash: null, portalOtpExpiresAt: null, portalOtpAttempts: 0, portalOtpFailuresHour: 0, portalOtpWindowStart: null,
          portalOtpSentCount: 0, portalOtpLastSentAt: null, portalLockedUntil: null, portalLockCount: 0,
        },
        select: { id: true, portalTokenExpiresAt: true },
      });
      await tx.pbcPortalSession.updateMany({ where: { requestId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.events.record(tx, id, { type: PBC_EVENT.LINK_REGENERATED, actor: teamActor(user) });
      return u;
    }, PBC_TX_OPTIONS);
    return { id: updated.id, portalUrl: this.email.portalUrl(token), portalTokenExpiresAt: updated.portalTokenExpiresAt };
  }

  /**
   * El equipo auditor vuelve a copiar el enlace vigente de una solicitud. Se descifra la copia guardada; la BD sola
   * no revela el token. Solo de la propia organización. Una solicitud sin copia (creada antes del cambio) debe regenerarse.
   */
  async getPortalLink(id: string, user: AuthUser) {
    await this.assertRequestVisible(id, user);
    const request = await this.prisma.pbcRequest.findFirst({
      where: { id, organizationId: user.organizationId },
      select: { id: true, portalTokenEncrypted: true, portalTokenExpiresAt: true },
    });
    if (!request) throw new NotFoundException('Solicitud no encontrada');
    const key = this.config.get<string>('ENCRYPTION_KEY', '');
    if (!key) throw new ServiceUnavailableException('Falta la clave de cifrado del servidor (ENCRYPTION_KEY).');
    if (!request.portalTokenEncrypted) {
      throw new ConflictException('Esta solicitud no tiene un enlace guardado. Usa «Regenerar enlace» para crear uno nuevo.');
    }
    let token: string;
    try {
      token = decryptSecret(request.portalTokenEncrypted, key);
    } catch {
      throw new ConflictException('No se pudo recuperar el enlace. Usa «Regenerar enlace» para crear uno nuevo.');
    }
    return { url: this.email.portalUrl(token), expiresAt: request.portalTokenExpiresAt };
  }

  /**
   * «Avisar al cliente»: reenvía por correo la invitación con el enlace vigente (misma plantilla y MISMO tope diario por organización que al crear). 409 si
   * nada espera al auditado. Devuelve `sent: false` si el correo no salió o se alcanzó el tope.
   */
  async notifyClient(id: string, user: AuthUser): Promise<{ sent: boolean }> {
    const pkg = await this.items.loadPackage(id, user);
    await this.items.ensureLegacyItems(id);
    const awaiting = await this.prisma.pbcItem.count({ where: { packageId: id, status: { in: [...AWAITING_CLIENT] } } });
    if (awaiting === 0) throw new ConflictException('No hay requerimientos pendientes: no hay nada que avisar al cliente.');

    const key = this.config.get<string>('ENCRYPTION_KEY', '');
    if (!key) throw new ServiceUnavailableException('Falta la clave de cifrado del servidor (ENCRYPTION_KEY).');
    if (!pkg.portalTokenEncrypted) {
      throw new ConflictException('Esta solicitud no tiene un enlace guardado. Usa «Regenerar enlace» para crear uno nuevo.');
    }
    // No se manda un enlace que el cliente no podrá abrir
    const expired = !!pkg.portalTokenExpiresAt && pkg.portalTokenExpiresAt.getTime() < Date.now();
    if (expired || portalLockOf(pkg)?.permanent) {
      throw new ConflictException(`El enlace del cliente ${expired ? 'venció' : 'está bloqueado'}: use «Regenerar enlace» y vuelva a avisarle.`);
    }
    let token: string;
    try {
      token = decryptSecret(pkg.portalTokenEncrypted, key);
    } catch {
      throw new ConflictException('No se pudo recuperar el enlace. Usa «Regenerar enlace» para crear uno nuevo.');
    }
    const audit = await this.prisma.audit.findFirst({ where: { id: pkg.auditId, organizationId: user.organizationId }, select: { title: true } });
    const sent = await this.notifier.sendInvite(pkg, token, audit?.title ?? pkg.title);
    if (sent) {
      await this.prisma.$transaction(async (tx) => {
        await lockPackage(tx, id);
        await this.events.record(tx, id, { type: PBC_EVENT.CLIENT_NOTIFIED, actor: teamActor(user), detail: { awaiting } });
      }, PBC_TX_OPTIONS);
    }
    return { sent };
  }

  /** Bitácora del paquete (más reciente primero, máximo 500). `itemId` filtra por ítem: debe ser de este paquete (404 si no). */
  async listEvents(id: string, itemId: string | undefined, user: AuthUser) {
    await this.items.loadPackage(id, user);
    if (itemId) {
      const item = await this.prisma.pbcItem.findFirst({ where: { id: itemId, packageId: id }, select: { id: true } });
      if (!item) throw new NotFoundException('Requerimiento no encontrado');
    }
    return this.events.list(id, itemId);
  }

  /** ¿Los correos automáticos al auditado están encendidos en este servidor? La pantalla de nueva solicitud lo usa para no prometer lo que no sale. */
  getNoticesStatus() {
    return { clientNoticesEnabled: this.notifier.clientNoticesEnabled() };
  }

  /**
   * Botón manual «marcar vencidas»: mismo criterio que la tarea automática (`PbcItemsService.markOverdueDue`): solo ÍTEMS pendientes y por día de El
   * Salvador; una entrega ya hecha espera la revisión del equipo y marcarla «vencida» le mandaría recordatorios a quien ya entregó. Limitado a la
   * organización y, en modo investigación (2026-10-25), a lo que el usuario puede ver. `updated` = ítems que pasaron a OVERDUE.
   */
  async markOverdue(user: AuthUser) {
    const updated = await this.items.markOverdueDue(new Date(), {
      scope: { package: { organizationId: user.organizationId, audit: visibleAuditWhere(user) } },
      actor: teamActor(user),
      maxBatches: 20,
    });
    return { updated };
  }
}
