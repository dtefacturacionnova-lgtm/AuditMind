import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PbcRequest } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService, PbcNoticeCounts } from '../email/email.service';
import { decryptSecret } from '../common/utils/signing-key.util';
import { OTP_MAX_LOCKS } from '../signatures/otp-limits';
import { dueSentence } from './pbc-reminders.util';
import { AWAITING_CLIENT, isAwaitingClient, PbcItemStatus } from './pbc-items.util';
import { PBC_NOTICE_COOLDOWN_MS } from './pbc-limits';

/** Lo que este servicio necesita saber de un paquete (= `PbcRequest`; el resto del registro no hace falta). */
export type NoticeRequest = Pick<PbcRequest, 'id' | 'organizationId' | 'auditId' | 'title' | 'createdById' | 'requestedToEmail' | 'requestedToName' | 'clientNoticesEnabled'>
  & Partial<Pick<PbcRequest, 'status' | 'portalTokenEncrypted' | 'portalTokenExpiresAt' | 'portalLockCount'>>;

/** `SKIPPED`: no correspondía enviarlo (apagado, sin enlace vigente); `FAILED`: debía salir y no salió (vale reintentar). */
export type SendOutcome = 'SENT' | 'SKIPPED' | 'FAILED';

/**
 * Avisos al equipo (F2, siempre POR PAQUETE, nunca por ítem):
 *  - `MESSAGE`: el auditado escribió (general o en un ítem). Campana siempre; correo 1 cada 10 min por paquete y usuario.
 *  - `SUBMITTED` (alias `DELIVERY`): el auditado entregó requerimientos. Campana Y correo como máximo 1 cada 10 min por paquete y usuario: 40 entregas
 *    seguidas son 1 campana y 1 correo. Los dos nombres son el mismo aviso (el diseño lo llama `SUBMITTED`; el portal puede usar `DELIVERY`).
 *  - `CLIENT_DONE`: el auditado pulsó «Terminé este paquete». Campana y correo SIEMPRE (el reclamo de `clientDoneAt` ya garantiza uno por ciclo).
 */
export type TeamNotice = 'MESSAGE' | 'SUBMITTED' | 'DELIVERY' | 'CLIENT_DONE';
export type ClientNotice = 'RESPONSE' | 'REJECTED';

type CanonicalTeamNotice = 'MESSAGE' | 'SUBMITTED' | 'CLIENT_DONE';

const TEAM_COPY: Record<CanonicalTeamNotice, { title: string; body: (r: NoticeRequest) => string; email: string }> = {
  MESSAGE: {
    title: 'El auditado escribió en el portal PBC',
    body: (r) => `${r.requestedToName ?? r.requestedToEmail} respondió en «${r.title}».`,
    email: 'escribió un mensaje en',
  },
  SUBMITTED: {
    title: 'El auditado entregó requerimientos PBC',
    body: (r) => `${r.requestedToName ?? r.requestedToEmail} entregó requerimientos en «${r.title}». Falta tu revisión.`,
    email: 'entregó requerimientos en',
  },
  CLIENT_DONE: {
    title: 'El auditado terminó su entrega PBC',
    body: (r) => `${r.requestedToName ?? r.requestedToEmail} indicó que terminó el paquete «${r.title}». Falta tu revisión.`,
    email: 'terminó',
  },
};

/** Tope de invitaciones por correo que una organización puede mandar al crear solicitudes en 24 h (`sendInvite` sale desde el dominio de la plataforma a cualquier dirección). */
export const MAX_PBC_INVITES_PER_ORG_PER_DAY = 50;

/** Opciones de la pequeña transacción que reclama el turno de un aviso al equipo (solo cuenta y crea: no espera ningún correo). */
const NOTICE_TX_OPTIONS = { timeout: 10_000, maxWait: 5_000 } as const;

/**
 * Números del paquete para los textos de los avisos («entregados 3 de 12», «2 requerimientos necesitan ajustes»). Función pura: los estados salen de la base.
 * `null` si el paquete no tiene nada que contar (no se imprime «0 de 0»).
 */
export function summarizeItemStatuses(statuses: readonly PbcItemStatus[]): (PbcNoticeCounts & { rejected: number }) | null {
  const applicable = statuses.filter((s) => s !== 'NOT_APPLICABLE');
  if (applicable.length === 0) return null;
  return {
    total: applicable.length,
    received: applicable.filter((s) => s === 'ACCEPTED' || s === 'SUBMITTED').length,
    pending: statuses.filter((s) => isAwaitingClient(s)).length,
    rejected: statuses.filter((s) => s === 'REJECTED').length,
  };
}

/**
 * Avisos del portal PBC (fase F1 y F2). Reglas que valen para todo lo de aquí:
 *  1. NUNCA rompe la acción que lo dispara: un correo que no sale no debe impedir que el auditado entregue ni que el equipo responda.
 *  2. Los correos al AUDITADO (respuestas, rechazos, recordatorios) están apagados salvo `PBC_CLIENT_NOTICES_ENABLED=true`, y además cada
 *     paquete puede excluirse (`clientNoticesEnabled`). Son mensajes automáticos a un tercero externo: se encienden a propósito.
 *     La campana y el correo al EQUIPO no dependen del interruptor. La invitación explícita (la pidió el equipo) tampoco, pero tiene tope diario.
 *  3. Los correos no llevan el contenido del mensaje, ni nombres de archivos, ni títulos de ítems: solo avisan que hay novedad (con números) y llevan al portal o al panel.
 *  4. Un aviso es por PAQUETE: las acciones masivas (40 entregas, un rechazo de 15 ítems) son un correo, no 40 ni 15.
 */
@Injectable()
export class PbcNotifierService {
  private readonly logger = new Logger(PbcNotifierService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly email: EmailService,
  ) {}

  clientNoticesEnabled(): boolean {
    return this.config.get<string>('PBC_CLIENT_NOTICES_ENABLED') === 'true';
  }

  /** Quién recibe los avisos del equipo: quien creó el paquete y el auditor líder de la auditoría (sin repetir, solo activos, solo de la organización). */
  private async teamRecipients(r: NoticeRequest): Promise<Array<{ id: string; email: string }>> {
    const audit = await this.prisma.audit.findFirst({ where: { id: r.auditId, organizationId: r.organizationId }, select: { leadAuditorId: true } });
    const ids = [...new Set([r.createdById, audit?.leadAuditorId].filter((x): x is string => !!x))];
    if (ids.length === 0) return [];
    return this.prisma.user.findMany({ where: { id: { in: ids }, organizationId: r.organizationId, active: true }, select: { id: true, email: true } });
  }

  /** Estados de los ítems del paquete, o `null` si no se pudieron leer (un texto sin números es mejor que ningún aviso). */
  private async itemStatuses(packageId: string): Promise<PbcItemStatus[] | null> {
    try {
      const rows = await this.prisma.pbcItem.findMany({ where: { packageId }, select: { status: true } });
      return rows.map((x) => x.status as PbcItemStatus);
    } catch (err) {
      this.logger.warn(`No se pudieron contar los ítems del paquete ${packageId}: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * Reclama el turno de un aviso al equipo para UN usuario y crea su campana, de forma atómica: el aviso recién creado ES el reclamo. Se serializa con un
   * candado de aviso por paquete + tipo + usuario (`pg_advisory_xact_lock`, con `::text`: lección #45), así que dos entregas simultáneas no mandan dos
   * correos. Devuelve si hay que mandar el correo. El correo se envía FUERA de la transacción.
   *  - `CLIENT_DONE`: siempre campana y correo.
   *  - `SUBMITTED`: dentro de la ventana de 10 minutos no hay campana ni correo (el primero ya avisó que hay entregas por revisar).
   *  - `MESSAGE`: campana siempre; correo solo si no hubo otro en la ventana.
   */
  private async claimTeamNotice(
    r: NoticeRequest, userId: string, kind: CanonicalTeamNotice, copy: (typeof TEAM_COPY)[CanonicalTeamNotice],
  ): Promise<boolean> {
    const type = `PBC_${kind}`;
    const data = { organizationId: r.organizationId, userId, type, title: copy.title, body: copy.body(r), entityType: 'pbcRequest', entityId: r.id };
    if (kind === 'CLIENT_DONE') {
      await this.prisma.notification.create({ data });
      return true;
    }
    const since = new Date(Date.now() - PBC_NOTICE_COOLDOWN_MS.teamEmail);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`pbc-team-notice:${r.id}:${type}:${userId}`}))::text AS locked`;
      // Se decide ANTES de crear el aviso de la campana: si no, el aviso recién creado frenaría su propio correo.
      const recent = await tx.notification.count({ where: { userId, type, entityId: r.id, createdAt: { gte: since } } });
      if (recent > 0 && kind === 'SUBMITTED') return false;
      await tx.notification.create({ data });
      return recent === 0;
    }, NOTICE_TX_OPTIONS);
  }

  /** Campana + correo para el equipo. Nunca lanza. */
  async notifyTeam(r: NoticeRequest, kind: TeamNotice): Promise<void> {
    try {
      const canonical: CanonicalTeamNotice = kind === 'DELIVERY' ? 'SUBMITTED' : kind;
      const copy = TEAM_COPY[canonical];
      if (!copy) return;
      const recipients = await this.teamRecipients(r);
      if (recipients.length === 0) return;
      let counts: PbcNoticeCounts | undefined;
      let loaded = false;
      for (const u of recipients) {
        try {
          const sendEmail = await this.claimTeamNotice(r, u.id, canonical, copy);
          if (!sendEmail || !u.email) continue;
          if (canonical !== 'MESSAGE' && !loaded) {
            loaded = true;
            const statuses = await this.itemStatuses(r.id);
            const s = statuses ? summarizeItemStatuses(statuses) : null;
            counts = s ? { total: s.total, received: s.received, pending: s.pending } : undefined;
          }
          const who = r.requestedToName ?? r.requestedToEmail;
          const panelPath = `/dashboard/pbc/${r.id}`;
          if (canonical === 'CLIENT_DONE') await this.email.sendPbcTeamDone(u.email, { title: r.title, who, panelPath, ...(counts && { counts }) });
          else await this.email.sendPbcTeamNotice(u.email, { title: r.title, who, action: copy.email, panelPath, ...(counts && { counts }) });
        } catch (err) {
          // Un fallo con un usuario no impide avisar a los demás.
          this.logger.warn(`No se pudo avisar al usuario ${u.id} del paquete ${r.id}: ${(err as Error).message}`);
        }
      }
    } catch (err) {
      this.logger.warn(`No se pudo avisar al equipo del paquete ${r.id}: ${(err as Error).message}`);
    }
  }

  /** El enlace vigente del paquete, o null si no se puede recuperar o ya no sirve (vencido o bloqueado para siempre): un aviso con un enlace muerto confunde. */
  private linkOf(r: NoticeRequest): string | null {
    const key = this.config.get<string>('ENCRYPTION_KEY', '');
    if (!key || !r.portalTokenEncrypted) return null;
    if (r.portalTokenExpiresAt && r.portalTokenExpiresAt.getTime() < Date.now()) return null;
    if ((r.portalLockCount ?? 0) >= OTP_MAX_LOCKS) return null;
    try { return this.email.portalUrl(decryptSecret(r.portalTokenEncrypted, key)); } catch { return null; }
  }

  private async orgName(organizationId: string): Promise<string> {
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true } });
    return org?.name ?? 'Tu equipo auditor';
  }

  private async replyTo(r: NoticeRequest): Promise<string | undefined> {
    const creator = await this.prisma.user.findUnique({ where: { id: r.createdById }, select: { email: true } });
    return creator?.email ?? undefined;
  }

  /**
   * Aviso al auditado de que el equipo respondió o pidió ajustes. Devuelve si salió un correo. Cada tipo tiene su PROPIO turno por paquete:
   *  - RESPUESTA: como máximo una cada 10 minutos (`lastClientNoticeAt`); ninguna si el paquete ya fue aceptado (el portal ya no deja contestar).
   *  - RECHAZO: UN correo por acción (el rechazo masivo de 15 ítems es un correo, porque quien lo llama avisa una vez) y como máximo uno cada 10 minutos
   *    (`lastRejectNoticeAt`). Una respuesta enviada minutos antes NO se traga el rechazo (F1, decisión 7), y el rechazo sí consume el turno de la respuesta
   *    (si no, «tienes una respuesta» llegaría pegado a «necesita ajustes»).
   * Los turnos se reclaman ANTES de enviar y de forma condicional: dos avisos casi simultáneos mandan un solo correo (lección #45).
   */
  async notifyClient(r: NoticeRequest, kind: ClientNotice): Promise<boolean> {
    try {
      if (!this.clientNoticesEnabled() || !r.clientNoticesEnabled) return false;
      if (kind === 'RESPONSE' && r.status === 'ACCEPTED') return false;
      const url = this.linkOf(r);
      if (!url) return false;
      const now = new Date();
      const claim = kind === 'REJECTED'
        ? await this.prisma.pbcRequest.updateMany({
          where: { id: r.id, OR: [{ lastRejectNoticeAt: null }, { lastRejectNoticeAt: { lt: new Date(now.getTime() - PBC_NOTICE_COOLDOWN_MS.clientReject) } }] },
          data: { lastRejectNoticeAt: now, lastClientNoticeAt: now },
        })
        : await this.prisma.pbcRequest.updateMany({
          where: { id: r.id, OR: [{ lastClientNoticeAt: null }, { lastClientNoticeAt: { lt: new Date(now.getTime() - PBC_NOTICE_COOLDOWN_MS.clientResponse) } }] },
          data: { lastClientNoticeAt: now },
        });
      if (claim.count === 0) return false;
      let rejectedCount: number | undefined;
      if (kind === 'REJECTED') {
        const statuses = await this.itemStatuses(r.id);
        const s = statuses ? summarizeItemStatuses(statuses) : null;
        rejectedCount = s && s.rejected > 0 ? s.rejected : undefined;
      }
      const res = await this.email.sendPbcClientNotice(r.requestedToEmail, {
        orgName: await this.orgName(r.organizationId), title: r.title, kind, portalUrl: url, replyTo: await this.replyTo(r),
        ...(rejectedCount !== undefined && { rejectedCount }),
      });
      return res.sent;
    } catch (err) {
      this.logger.warn(`No se pudo avisar al auditado del paquete ${r.id}: ${(err as Error).message}`);
      return false;
    }
  }

  /**
   * Recordatorio de vencimiento POR PAQUETE. `left` = días que faltan para la fecha más próxima de lo que espera al auditado (`reminderAnchor`) y
   * `pendingCount` = cuántos requerimientos esperan (el texto lo dice si son 2 o más). `SENT` solo si el correo salió; `FAILED` si debía salir y no salió
   * (el scheduler reintenta unas veces).
   */
  async sendReminder(r: NoticeRequest, left: number, pendingCount?: number, overdueCount?: number): Promise<SendOutcome> {
    try {
      if (!this.clientNoticesEnabled() || !r.clientNoticesEnabled) return 'SKIPPED';
      const url = this.linkOf(r);
      if (!url) return 'SKIPPED';
      const res = await this.email.sendPbcReminder(r.requestedToEmail, {
        orgName: await this.orgName(r.organizationId), title: r.title, when: dueSentence(left), overdue: left < 0, portalUrl: url, replyTo: await this.replyTo(r),
        ...(pendingCount !== undefined && { pendingCount }),
        ...(overdueCount ? { overdueCount } : {}), // hay otros ya vencidos además del que se recuerda
      });
      return res.sent ? 'SENT' : 'FAILED';
    } catch (err) {
      this.logger.warn(`No se pudo enviar el recordatorio del paquete ${r.id}: ${(err as Error).message}`);
      return 'FAILED';
    }
  }

  /**
   * Invitación explícita (la pidió el equipo al crear el paquete o con «Avisar al cliente»): no depende del interruptor de avisos automáticos, pero sí
   * tiene un tope diario por organización: sin él, cualquier auditor podría usar el formulario para mandar correos a direcciones ajenas desde el dominio
   * de la plataforma. `requestCount` = requerimientos que esperan al auditado (0 si no hay o no se pudo contar: el correo no promete una cantidad).
   */
  async sendInvite(r: NoticeRequest, token: string, auditTitle: string): Promise<boolean> {
    try {
      const sentToday = await this.prisma.pbcRequest.count({ where: { organizationId: r.organizationId, inviteSentAt: { gte: new Date(Date.now() - 24 * 3600 * 1000) } } });
      if (sentToday >= MAX_PBC_INVITES_PER_ORG_PER_DAY) {
        this.logger.warn(`Tope diario de invitaciones PBC alcanzado en la organización ${r.organizationId}`);
        return false;
      }
      let requestCount = 0;
      try {
        requestCount = await this.prisma.pbcItem.count({ where: { packageId: r.id, status: { in: [...AWAITING_CLIENT] } } });
      } catch (err) {
        this.logger.warn(`No se pudieron contar los requerimientos pendientes del paquete ${r.id}: ${(err as Error).message}`);
      }
      const res = await this.email.sendPbcInvite(r.requestedToEmail, {
        auditeeName: r.requestedToName ?? 'equipo', auditTitle, requestCount, portalUrl: this.email.portalUrl(token),
      });
      if (res.sent) await this.prisma.pbcRequest.update({ where: { id: r.id }, data: { inviteSentAt: new Date() } });
      return res.sent;
    } catch (err) {
      this.logger.warn(`No se pudo enviar la invitación del paquete ${r.id}: ${(err as Error).message}`);
      return false;
    }
  }
}
