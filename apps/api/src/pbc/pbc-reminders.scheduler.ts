import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PbcRequestStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PbcNotifierService } from './pbc-notifier.service';
import { daysLeft, LAST_REMINDER_STAGE, overdueCutoff, reminderStageFor } from './pbc-reminders.util';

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

  /** Recordatorios: 7, 3 y 0 días antes de la fecha límite y 3 días después. */
  @Cron('25 * * * *', { name: 'pbc-reminders' })
  reminders() { return this.once('reminders', 0, () => this.sendReminders()); }

  async sendReminders(now = new Date()): Promise<number> {
    if (!this.notifier.clientNoticesEnabled()) return 0;
    const rows = await this.prisma.pbcRequest.findMany({
      where: {
        status: { in: [PbcRequestStatus.PENDING, PbcRequestStatus.OVERDUE] },
        clientNoticesEnabled: true,
        reminderStage: { lt: LAST_REMINDER_STAGE },
        portalTokenEncrypted: { not: null },
        // No recordar de inmediato una solicitud recién creada: el equipo acaba de mandar el enlace.
        createdAt: { lte: new Date(now.getTime() - 24 * 3600 * 1000) },
        // Más allá de una semana de atraso ya no hay etapa que enviar; esto solo acota la consulta.
        dueDate: { gte: new Date(now.getTime() - 60 * 24 * 3600 * 1000) },
      },
      orderBy: { dueDate: 'asc' },
      take: 200,
    });

    let sent = 0;
    for (const r of rows) {
      const left = daysLeft(r.dueDate, now);
      const stage = reminderStageFor(left);
      const prevStage = r.reminderStage;
      const prevAt = r.lastReminderAt;
      if (stage <= prevStage) continue;
      // Se reclama la etapa ANTES de enviar, de forma condicional: si otra corrida la tomó, esta no repite el correo (lección #45).
      const claim = await this.prisma.pbcRequest.updateMany({
        where: { id: r.id, reminderStage: prevStage },
        data: { reminderStage: stage, lastReminderAt: now },
      });
      if (claim.count === 0) continue;
      const ok = await this.notifier.sendReminder(r, left);
      if (ok) { sent++; continue; }
      // No salió (sin enlace vigente, correo caído…): se devuelve la etapa para reintentar en la siguiente hora, mientras siga siendo esa etapa.
      await this.prisma.pbcRequest.updateMany({ where: { id: r.id, reminderStage: stage }, data: { reminderStage: prevStage, lastReminderAt: prevAt } });
    }
    return sent;
  }
}
