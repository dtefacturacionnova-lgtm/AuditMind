import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PbcRequestStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PbcNotifierService } from './pbc-notifier.service';
import { daysLeft, inSendWindow, LAST_REMINDER_STAGE, overdueCutoff, reminderStageFor } from './pbc-reminders.util';

/** Intentos por etapa cuando el correo FALLA (Resend caído, red…). Pasado el tope se da por perdido ese recordatorio: no se insiste cada hora. */
export const MAX_REMINDER_ATTEMPTS = 3;
const BATCH = 200;
const MAX_BATCHES = 5;
const DAY_MS = 24 * 3600 * 1000;

/**
 * Tareas programadas del portal PBC (fase F1): pasar a «vencida» las solicitudes sin entregar y mandar los recordatorios escalonados.
 * Cada tarea tiene su guardia contra ejecuciones superpuestas (lección #35: un cron sin guardia corrompió datos reales).
 */
@Injectable()
export class PbcRemindersScheduler {
  private readonly logger = new Logger(PbcRemindersScheduler.name);
  private readonly running = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifier: PbcNotifierService,
  ) {}

  private async once<T>(name: string, fallback: T, fn: () => Promise<T>): Promise<T> {
    if (this.running.has(name)) return fallback;
    this.running.add(name);
    try { return await fn(); }
    catch (err) { this.logger.error(`Tarea «${name}» falló: ${(err as Error).message}`); return fallback; }
    finally { this.running.delete(name); }
  }

  /**
   * Solicitudes que siguen PENDIENTES después de su fecha límite pasan solas a «vencida». Solo las pendientes: una solicitud ya entregada
   * espera la revisión del equipo, y eso no es atraso del auditado. Corre aunque los avisos por correo estén apagados (es un cambio de estado,
   * no un mensaje).
   */
  @Cron('10 * * * *', { name: 'pbc-mark-overdue' })
  markOverdue() { return this.once('overdue', 0, () => this.markOverdueDue()); }

  async markOverdueDue(now = new Date()): Promise<number> {
    const res = await this.prisma.pbcRequest.updateMany({
      where: { status: PbcRequestStatus.PENDING, dueDate: { lt: overdueCutoff(now) } },
      data: { status: PbcRequestStatus.OVERDUE },
    });
    if (res.count > 0) this.logger.log(`Solicitudes PBC pasadas a vencidas: ${res.count}`);
    return res.count;
  }

  /** Recordatorios: 7, 3 y 0 días antes de la fecha límite y 3 días después. Solo en horario de oficina de El Salvador. */
  @Cron('25 * * * *', { name: 'pbc-reminders' })
  reminders() { return this.once('reminders', 0, () => this.sendReminders()); }

  async sendReminders(now = new Date()): Promise<number> {
    if (!this.notifier.clientNoticesEnabled() || !inSendWindow(now)) return 0;
    let sent = 0;
    let after = '';
    // En páginas por id: así las filas que no tienen nada que enviar (esperan su próxima etapa) no acaparan el lote y las demás se alcanzan.
    for (let page = 0; page < MAX_BATCHES; page++) {
      const rows = await this.prisma.pbcRequest.findMany({
        where: {
          id: { gt: after },
          // Pendientes y vencidas que nunca entregó (si ya entregó no es destinatario, aunque el estado quedara en «vencida» por otra vía), y las RECHAZADAS:
          // el rechazo reabre la solicitud y el auditado debe corregirla.
          OR: [
            { status: { in: [PbcRequestStatus.PENDING, PbcRequestStatus.OVERDUE] }, submittedAt: null },
            { status: PbcRequestStatus.REJECTED },
          ],
          clientNoticesEnabled: true,
          reminderStage: { lt: LAST_REMINDER_STAGE },
          portalTokenEncrypted: { not: null },
          // No recordar de inmediato una solicitud recién creada: el equipo acaba de mandar el enlace.
          createdAt: { lte: new Date(now.getTime() - DAY_MS) },
          // Entre 8 días antes (la primera etapa es a los 7) y 60 días después. Acota la consulta y las filas viejas dejan de pesar.
          dueDate: { gte: new Date(now.getTime() - 60 * DAY_MS), lte: new Date(now.getTime() + 8 * DAY_MS) },
        },
        orderBy: { id: 'asc' },
        take: BATCH,
      });
      if (rows.length === 0) break;
      after = rows[rows.length - 1].id;

      for (const r of rows) {
        const left = daysLeft(r.dueDate, now);
        const stage = reminderStageFor(left);
        const prevStage = r.reminderStage;
        const prevAt = r.lastReminderAt;
        const prevFailures = r.reminderFailures;
        if (stage <= prevStage) continue;
        // Se reclama la etapa ANTES de enviar, de forma condicional: si otra corrida la tomó, esta no repite el correo (lección #45).
        const claim = await this.prisma.pbcRequest.updateMany({
          where: { id: r.id, reminderStage: prevStage },
          data: { reminderStage: stage, lastReminderAt: now, reminderFailures: 0 },
        });
        if (claim.count === 0) continue;
        const outcome = await this.notifier.sendReminder(r, left);
        if (outcome === 'SENT') { sent++; continue; }
        // SKIPPED (sin enlace vigente, solicitud excluida): la etapa queda reclamada; reintentar no cambiaría nada.
        if (outcome === 'SKIPPED') continue;
        // FAILED (el correo no salió): se devuelve la etapa para reintentar en la siguiente hora, hasta MAX_REMINDER_ATTEMPTS veces por etapa.
        const failures = prevFailures + 1;
        if (failures >= MAX_REMINDER_ATTEMPTS) {
          this.logger.warn(`Recordatorio de la solicitud ${r.id} (etapa ${stage}) no salió tras ${failures} intentos: se da por perdido.`);
          continue;
        }
        await this.prisma.pbcRequest.updateMany({
          where: { id: r.id, reminderStage: stage },
          data: { reminderStage: prevStage, lastReminderAt: prevAt, reminderFailures: failures },
        });
      }
      if (rows.length < BATCH) break;
    }
    return sent;
  }
}
