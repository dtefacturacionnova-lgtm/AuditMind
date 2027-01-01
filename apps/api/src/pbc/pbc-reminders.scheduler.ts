import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PbcRequestStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PbcNotifierService } from './pbc-notifier.service';
import { PbcItemsService } from './pbc-items.service';
import { AWAITING_CLIENT, reminderAnchorFor } from './pbc-items.util';
import { PBC_REMINDER_WINDOW } from './pbc-limits';
import {
  daysLeft, inSendWindow, LAST_REMINDER_DAYS_LEFT, LAST_REMINDER_STAGE, overdueCutoff, reminderStageFor, salvadorDay,
} from './pbc-reminders.util';

/** Intentos por etapa cuando el correo FALLA (Resend caído, red…). Pasado el tope se da por perdido ese recordatorio: no se insiste cada hora. */
export const MAX_REMINDER_ATTEMPTS = 3;
const BATCH = 200;
const MAX_BATCHES = 5;
const DAY_MS = 24 * 3600 * 1000;
/** Vueltas de 500 ítems de la tarea de vencidas por corrida (el mismo tope del botón manual). */
const OVERDUE_MAX_BATCHES = 20;

/** Paquetes que esperan al auditado: el estado se DERIVA de los ítems (`recomputePackage`), así que basta con mirar el del paquete. */
const AWAITING_PACKAGE_STATUSES = [PbcRequestStatus.PENDING, PbcRequestStatus.OVERDUE, PbcRequestStatus.REJECTED];

/**
 * Tareas programadas del portal PBC (fases F1 y F2): pasar a «vencido» los ítems sin entregar y mandar los recordatorios escalonados por PAQUETE.
 * Cada tarea tiene su guardia contra ejecuciones superpuestas (lección #35: un cron sin guardia corrompió datos reales).
 */
@Injectable()
export class PbcRemindersScheduler {
  private readonly logger = new Logger(PbcRemindersScheduler.name);
  private readonly running = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifier: PbcNotifierService,
    private readonly items: PbcItemsService,
  ) {}

  private async once<T>(name: string, fallback: T, fn: () => Promise<T>): Promise<T> {
    if (this.running.has(name)) return fallback;
    this.running.add(name);
    try { return await fn(); }
    catch (err) { this.logger.error(`Tarea «${name}» falló: ${(err as Error).message}`); return fallback; }
    finally { this.running.delete(name); }
  }

  /**
   * Los ÍTEMS que siguen PENDIENTES después de su fecha límite pasan solos a «vencido» y cada paquete afectado se recalcula (`PbcItemsService.markOverdueDue`,
   * de a un paquete por transacción y bajo su candado: esta tarea ya no escribe el estado del paquete). Solo los pendientes: un ítem entregado espera la
   * revisión del equipo, y eso no es atraso del auditado. Corre aunque los avisos por correo estén apagados (es un cambio de estado, no un mensaje).
   */
  @Cron('10 * * * *', { name: 'pbc-mark-overdue' })
  markOverdue() { return this.once('overdue', 0, () => this.markOverdueDue()); }

  async markOverdueDue(now = new Date()): Promise<number> {
    const count = await this.items.markOverdueDue(now, { maxBatches: OVERDUE_MAX_BATCHES });
    if (count > 0) this.logger.log(`Requerimientos PBC pasados a vencidos: ${count}`);
    return count;
  }

  /**
   * Recordatorios POR PAQUETE: 7, 3 y 0 días antes de la fecha límite más próxima de lo que falta (`reminderAnchor`) y 3 días después. Solo en horario de
   * oficina de El Salvador. Un paquete donde el auditado pulsó «Terminé» (`clientDoneAt`) queda en pausa hasta que el equipo rechace, reabra o agregue algo.
   */
  @Cron('25 * * * *', { name: 'pbc-reminders' })
  reminders() { return this.once('reminders', 0, () => this.sendReminders()); }

  async sendReminders(now = new Date()): Promise<number> {
    if (!this.notifier.clientNoticesEnabled() || !inSendWindow(now)) return 0;
    await this.advanceAnchors(now);
    let sent = 0;
    let after = '';
    // En páginas por id: así las filas que no tienen nada que enviar (esperan su próxima etapa) no acaparan el lote y las demás se alcanzan.
    for (let page = 0; page < MAX_BATCHES; page++) {
      const rows = await this.prisma.pbcRequest.findMany({
        where: {
          id: { gt: after },
          // Estado derivado: hay algo que espera al auditado (pendiente, vencido o rechazado). Un paquete cuyo auditado ya entregó todo está SUBMITTED, y uno
          // aceptado, ACCEPTED: no son destinatarios.
          status: { in: AWAITING_PACKAGE_STATUSES },
          // «Terminé este paquete» pausa los recordatorios (decisión D2) hasta que el equipo rechace, reabra o agregue algo (eso borra `clientDoneAt`).
          clientDoneAt: null,
          clientNoticesEnabled: true,
          reminderStage: { lt: LAST_REMINDER_STAGE },
          portalTokenEncrypted: { not: null },
          // No recordar de inmediato un paquete recién creado: el equipo acaba de mandar el enlace.
          createdAt: { lte: new Date(now.getTime() - PBC_REMINDER_WINDOW.minPackageAgeDays * DAY_MS) },
          // Entre 8 días antes (la primera etapa es a los 7) y 60 días después de la fecha más próxima de lo que falta. Acota la consulta y las filas viejas
          // dejan de pesar. `not: null` aparte porque `gte`/`lte` no excluyen los nulos en todas las bases.
          reminderAnchor: {
            not: null,
            gte: new Date(now.getTime() - PBC_REMINDER_WINDOW.pastDays * DAY_MS),
            lte: new Date(now.getTime() + PBC_REMINDER_WINDOW.futureDays * DAY_MS),
          },
        },
        orderBy: { id: 'asc' },
        take: BATCH,
      });
      if (rows.length === 0) break;
      after = rows[rows.length - 1].id;

      for (const r of rows) {
        const anchor = r.reminderAnchor;
        if (!anchor) continue;
        const left = daysLeft(anchor, now);
        const stage = reminderStageFor(left);
        const prevStage = r.reminderStage;
        const prevAt = r.lastReminderAt;
        const prevFailures = r.reminderFailures;
        if (stage <= prevStage) continue;
        if (prevAt && salvadorDay(prevAt) === salvadorDay(now)) continue; // un solo recordatorio por día y paquete
        // Se reclama la etapa ANTES de enviar, de forma condicional: si otra corrida la tomó, esta no repite el correo (lección #45). La condición incluye el
        // ancla, el estado y «Terminé» leídos: si el equipo cambió el paquete entre la consulta y aquí (recalcular mueve el ancla y fija SU etapa de hoy), esta
        // etapa —calculada con el ancla vieja— ya no vale y el reclamo no gana.
        const claim = await this.prisma.pbcRequest.updateMany({
          where: { id: r.id, reminderStage: prevStage, reminderAnchor: anchor, clientDoneAt: null, status: { in: AWAITING_PACKAGE_STATUSES } },
          data: { reminderStage: stage, lastReminderAt: now, reminderFailures: 0 },
        });
        if (claim.count === 0) continue;
        const outcome = await this.notifier.sendReminder(r, left, await this.pendingCount(r.id), left < 0 ? undefined : await this.pendingCount(r.id, now));
        if (outcome === 'SENT') { sent++; continue; }
        // SKIPPED (sin enlace vigente, paquete excluido): la etapa queda reclamada; reintentar no cambiaría nada.
        if (outcome === 'SKIPPED') continue;
        // FAILED (el correo no salió): se devuelve la etapa para reintentar en la siguiente hora, hasta MAX_REMINDER_ATTEMPTS veces por etapa.
        const failures = prevFailures + 1;
        if (failures >= MAX_REMINDER_ATTEMPTS) {
          this.logger.warn(`Recordatorio del paquete ${r.id} (etapa ${stage}) no salió tras ${failures} intentos: se da por perdido.`);
          continue;
        }
        // Solo si nadie tocó el paquete mientras tanto (el ancla sigue igual): si el equipo lo cambió, el recálculo ya fijó su propia etapa y no se pisa.
        await this.prisma.pbcRequest.updateMany({
          where: { id: r.id, reminderStage: stage, reminderAnchor: anchor },
          data: { reminderStage: prevStage, lastReminderAt: prevAt, reminderFailures: failures },
        });
      }
      if (rows.length < BATCH) break;
    }
    return sent;
  }

  /**
   * Un paquete cuya fecha de referencia ya agotó sus recordatorios pasa a la siguiente fecha que aún los tenga: lo atrasado no apaga los avisos de
   * lo que vence después. La etapa queda en la de ayer (la de hoy sale en esta misma corrida), o en la de hoy si hoy ya salió un correo.
   */
  private async advanceAnchors(now: Date): Promise<void> {
    const from = new Date(overdueCutoff(now).getTime() + LAST_REMINDER_DAYS_LEFT * DAY_MS);
    let after = '';
    for (let page = 0; page < MAX_BATCHES; page++) {
      const rows = await this.prisma.pbcRequest.findMany({
        where: {
          id: { gt: after }, status: { in: AWAITING_PACKAGE_STATUSES }, clientDoneAt: null, clientNoticesEnabled: true,
          reminderStage: LAST_REMINDER_STAGE,
          items: { some: { status: { in: [...AWAITING_CLIENT] }, dueDate: { gte: from } } },
        },
        orderBy: { id: 'asc' },
        take: BATCH,
        select: {
          id: true, reminderAnchor: true, lastReminderAt: true,
          items: { where: { status: { in: [...AWAITING_CLIENT] } }, select: { status: true, dueDate: true } },
        },
      });
      for (const r of rows) {
        const next = reminderAnchorFor(r.items, now);
        if (!next || !r.reminderAnchor || next.getTime() <= r.reminderAnchor.getTime()) continue;
        const sentToday = !!r.lastReminderAt && salvadorDay(r.lastReminderAt) === salvadorDay(now);
        await this.prisma.pbcRequest.updateMany({
          where: { id: r.id, reminderStage: LAST_REMINDER_STAGE, reminderAnchor: r.reminderAnchor },
          data: { reminderAnchor: next, reminderStage: reminderStageFor(daysLeft(next, now) + (sentToday ? 0 : 1)), reminderFailures: 0 },
        });
      }
      if (rows.length < BATCH) return;
      after = rows[rows.length - 1].id;
    }
  }

  /**
   * Requerimientos que esperan al auditado (con `overdueAt`, solo los ya vencidos en ese momento), para el texto del correo. Si no se puede contar,
   * el correo sale con el texto de siempre (sin número).
   */
  private async pendingCount(packageId: string, overdueAt?: Date): Promise<number | undefined> {
    try {
      return await this.prisma.pbcItem.count({
        where: { packageId, status: { in: [...AWAITING_CLIENT] }, ...(overdueAt && { dueDate: { lt: overdueCutoff(overdueAt) } }) },
      });
    } catch (err) {
      this.logger.warn(`No se pudieron contar los requerimientos pendientes del paquete ${packageId}: ${(err as Error).message}`);
      return undefined;
    }
  }
}
