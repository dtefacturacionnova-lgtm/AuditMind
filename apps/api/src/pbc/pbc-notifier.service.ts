import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PbcRequest } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { decryptSecret } from '../common/utils/signing-key.util';
import { OTP_MAX_LOCKS } from '../signatures/otp-limits';
import { dueSentence } from './pbc-reminders.util';

/** Lo que este servicio necesita saber de una solicitud (el resto del registro no hace falta). */
export type NoticeRequest = Pick<PbcRequest, 'id' | 'organizationId' | 'auditId' | 'title' | 'createdById' | 'requestedToEmail' | 'requestedToName' | 'clientNoticesEnabled'>
  & Partial<Pick<PbcRequest, 'status' | 'portalTokenEncrypted' | 'portalTokenExpiresAt' | 'portalLockCount'>>;

/** `SKIPPED`: no correspondía enviarlo (apagado, sin enlace vigente); `FAILED`: debía salir y no salió (vale reintentar). */
export type SendOutcome = 'SENT' | 'SKIPPED' | 'FAILED';

export type TeamNotice = 'MESSAGE' | 'SUBMITTED';
export type ClientNotice = 'RESPONSE' | 'REJECTED';

const TEAM_COPY: Record<TeamNotice, { title: string; body: (r: NoticeRequest) => string; email: string }> = {
  MESSAGE: {
    title: 'El auditado escribió en el portal PBC',
    body: (r) => `${r.requestedToName ?? r.requestedToEmail} respondió en «${r.title}».`,
    email: 'escribió un mensaje en',
  },
  SUBMITTED: {
    title: 'El auditado entregó una solicitud PBC',
    body: (r) => `${r.requestedToName ?? r.requestedToEmail} entregó «${r.title}». Falta tu revisión.`,
    email: 'entregó',
  },
};

/** Un correo al equipo por solicitud y tipo cada tanto: si el auditado manda cinco mensajes seguidos, la campana los muestra todos pero el correo avisa una vez. */
const TEAM_EMAIL_COOLDOWN_MS = 10 * 60 * 1000;
/** Igual para el auditado: cinco respuestas seguidas del equipo son un solo correo «tienes una respuesta». */
const CLIENT_NOTICE_COOLDOWN_MS = 10 * 60 * 1000;
/** Tope de invitaciones por correo que una organización puede mandar al crear solicitudes en 24 h (`sendInvite` sale desde el dominio de la plataforma a cualquier dirección). */
export const MAX_PBC_INVITES_PER_ORG_PER_DAY = 50;

/**
 * Avisos del portal PBC (fase F1). Dos reglas que valen para todo lo de aquí:
 *  1. NUNCA rompe la acción que lo dispara: un correo que no sale no debe impedir que el auditado entregue ni que el equipo responda.
 *  2. Los correos al AUDITADO (respuestas, rechazos, recordatorios) están apagados salvo `PBC_CLIENT_NOTICES_ENABLED=true`, y además cada
 *     solicitud puede excluirse (`clientNoticesEnabled`). Son mensajes automáticos a un tercero externo: se encienden a propósito.
 *     La campana y el correo al EQUIPO no dependen del interruptor.
 * Los correos no llevan el contenido del mensaje ni nombres de archivos: solo avisan que hay novedad y llevan al portal o al panel.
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

  /** Quién recibe los avisos del equipo: quien creó la solicitud y el auditor líder de la auditoría (sin repetir, solo activos, solo de la organización). */
  private async teamRecipients(r: NoticeRequest): Promise<Array<{ id: string; email: string }>> {
    const audit = await this.prisma.audit.findFirst({ where: { id: r.auditId, organizationId: r.organizationId }, select: { leadAuditorId: true } });
    const ids = [...new Set([r.createdById, audit?.leadAuditorId].filter((x): x is string => !!x))];
    if (ids.length === 0) return [];
    return this.prisma.user.findMany({ where: { id: { in: ids }, organizationId: r.organizationId, active: true }, select: { id: true, email: true } });
  }

  /** Campana + correo para el equipo. */
  async notifyTeam(r: NoticeRequest, kind: TeamNotice): Promise<void> {
    try {
      const copy = TEAM_COPY[kind];
      const type = `PBC_${kind}`;
      const recipients = await this.teamRecipients(r);
      const since = new Date(Date.now() - TEAM_EMAIL_COOLDOWN_MS);
      for (const u of recipients) {
        // El correo se decide ANTES de crear el aviso de la campana: si no, el aviso recién creado frenaría su propio correo.
        const recent = await this.prisma.notification.count({ where: { userId: u.id, type, entityId: r.id, createdAt: { gte: since } } });
        await this.prisma.notification.create({
          data: { organizationId: r.organizationId, userId: u.id, type, title: copy.title, body: copy.body(r), entityType: 'pbcRequest', entityId: r.id },
        });
        if (recent === 0 && u.email) {
          await this.email.sendPbcTeamNotice(u.email, { title: r.title, who: r.requestedToName ?? r.requestedToEmail, action: copy.email, panelPath: `/dashboard/pbc/${r.id}` });
        }
      }
    } catch (err) {
      this.logger.warn(`No se pudo avisar al equipo de la solicitud ${r.id}: ${(err as Error).message}`);
    }
  }

  /** El enlace vigente de la solicitud, o null si no se puede recuperar o ya no sirve (vencido o bloqueado para siempre): un aviso con un enlace muerto confunde. */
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
   * Aviso al auditado de que el equipo respondió o rechazó. Devuelve si salió un correo. Las RESPUESTAS salen como máximo una cada 10 minutos por
   * solicitud (la segunda seguida no aporta nada) y ninguna si ya fue aceptada (el portal ya no deja contestar). El RECHAZO nunca se frena: es la
   * orden de corregir, y una respuesta enviada minutos antes no debe tragárselo.
   */
  async notifyClient(r: NoticeRequest, kind: ClientNotice): Promise<boolean> {
    try {
      if (!this.clientNoticesEnabled() || !r.clientNoticesEnabled) return false;
      if (kind === 'RESPONSE' && r.status === 'ACCEPTED') return false;
      const url = this.linkOf(r);
      if (!url) return false;
      // Se reclama el turno ANTES de enviar y de forma condicional: dos respuestas casi simultáneas mandan un solo correo.
      const now = new Date();
      const claim = await this.prisma.pbcRequest.updateMany({
        where: kind === 'REJECTED'
          ? { id: r.id }
          : { id: r.id, OR: [{ lastClientNoticeAt: null }, { lastClientNoticeAt: { lt: new Date(now.getTime() - CLIENT_NOTICE_COOLDOWN_MS) } }] },
        data: { lastClientNoticeAt: now },
      });
      if (claim.count === 0) return false;
      const res = await this.email.sendPbcClientNotice(r.requestedToEmail, {
        orgName: await this.orgName(r.organizationId), title: r.title, kind, portalUrl: url, replyTo: await this.replyTo(r),
      });
      return res.sent;
    } catch (err) {
      this.logger.warn(`No se pudo avisar al auditado de la solicitud ${r.id}: ${(err as Error).message}`);
      return false;
    }
  }

  /** Recordatorio de vencimiento. `SENT` solo si el correo salió; `FAILED` si debía salir y no salió (el scheduler reintenta unas veces). */
  async sendReminder(r: NoticeRequest, left: number): Promise<SendOutcome> {
    try {
      if (!this.clientNoticesEnabled() || !r.clientNoticesEnabled) return 'SKIPPED';
      const url = this.linkOf(r);
      if (!url) return 'SKIPPED';
      const res = await this.email.sendPbcReminder(r.requestedToEmail, {
        orgName: await this.orgName(r.organizationId), title: r.title, when: dueSentence(left), overdue: left < 0, portalUrl: url, replyTo: await this.replyTo(r),
      });
      return res.sent ? 'SENT' : 'FAILED';
    } catch (err) {
      this.logger.warn(`No se pudo enviar el recordatorio de la solicitud ${r.id}: ${(err as Error).message}`);
      return 'FAILED';
    }
  }

  /**
   * Invitación explícita (la pidió el equipo al crear la solicitud): no depende del interruptor de avisos automáticos, pero sí tiene un tope diario
   * por organización: sin él, cualquier auditor podría usar el formulario para mandar correos a direcciones ajenas desde el dominio de la plataforma.
   */
  async sendInvite(r: NoticeRequest, token: string, auditTitle: string): Promise<boolean> {
    try {
      const sentToday = await this.prisma.pbcRequest.count({ where: { organizationId: r.organizationId, inviteSentAt: { gte: new Date(Date.now() - 24 * 3600 * 1000) } } });
      if (sentToday >= MAX_PBC_INVITES_PER_ORG_PER_DAY) {
        this.logger.warn(`Tope diario de invitaciones PBC alcanzado en la organización ${r.organizationId}`);
        return false;
      }
      const res = await this.email.sendPbcInvite(r.requestedToEmail, {
        auditeeName: r.requestedToName ?? 'equipo', auditTitle, requestCount: 1, portalUrl: this.email.portalUrl(token),
      });
      if (res.sent) await this.prisma.pbcRequest.update({ where: { id: r.id }, data: { inviteSentAt: new Date() } });
      return res.sent;
    } catch (err) {
      this.logger.warn(`No se pudo enviar la invitación de la solicitud ${r.id}: ${(err as Error).message}`);
      return false;
    }
  }
}
