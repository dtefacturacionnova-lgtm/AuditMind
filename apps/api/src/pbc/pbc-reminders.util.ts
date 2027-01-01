/**
 * Calendario de los recordatorios del portal PBC (docs/requerimientos-informacion-cliente-propuesta.md, §4.4, fase F1).
 * Lógica pura y sin reloj propio: todo recibe `now`, para probarla con fechas fijas.
 *
 * La fecha límite es un DÍA (la que el equipo eligió en el formulario, guardada a las 00:00 UTC). Se compara con el día de HOY en
 * El Salvador, no con la hora UTC: si no, a las 6 de la tarde (hora local) el día ya cambiaría.
 */

/** Etapas: 1 = 7 días antes, 2 = 3 días antes, 3 = el día del vencimiento, 4 = 3 días después. 0 = todavía no toca. */
export type ReminderStage = 0 | 1 | 2 | 3 | 4;
export const LAST_REMINDER_STAGE: ReminderStage = 4;
/** Días que «faltan» cuando toca el último recordatorio (3 días después de vencer). */
export const LAST_REMINDER_DAYS_LEFT = -3;

const DAY_MS = 24 * 3600 * 1000;
const TZ = 'America/El_Salvador';

/** Día de calendario de hoy en El Salvador, como `AAAA-MM-DD`. */
export function salvadorDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

const dayNumber = (isoDay: string) => Math.floor(Date.parse(`${isoDay}T00:00:00Z`) / DAY_MS);

/** Hora local (0–23) en El Salvador. */
export function salvadorHour(now: Date): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(now));
}

/** Los correos a un tercero externo solo salen en horario de oficina de El Salvador (8:00 a 16:59): la etapa cambia a medianoche y nadie quiere el aviso a las 00:25. */
export function inSendWindow(now: Date): boolean {
  const h = salvadorHour(now);
  return h >= 8 && h < 17;
}

/** Días que faltan para la fecha límite (0 = vence hoy; negativo = ya venció). */
export function daysLeft(dueDate: Date, now: Date): number {
  return dayNumber(dueDate.toISOString().slice(0, 10)) - dayNumber(salvadorDay(now));
}

/** Etapa que corresponde hoy. Si el sistema estuvo caído, se salta a la última que ya toca: no se mandan los recordatorios atrasados uno tras otro. */
export function reminderStageFor(left: number): ReminderStage {
  if (left <= LAST_REMINDER_DAYS_LEFT) return 4;
  if (left <= 0) return 3;
  if (left <= 3) return 2;
  if (left <= 7) return 1;
  return 0;
}

/** Instante desde el cual una solicitud con esa fecha límite ya está vencida (el día límite termina; vence al día siguiente). */
export function overdueCutoff(now: Date): Date {
  return new Date(`${salvadorDay(now)}T00:00:00Z`);
}

/** Frase para el correo: «vence en 3 días», «vence hoy», «venció hace 3 días». */
export function dueSentence(left: number): string {
  if (left > 1) return `vence en ${left} días`;
  if (left === 1) return 'vence mañana';
  if (left === 0) return 'vence hoy';
  return left === -1 ? 'venció ayer' : `venció hace ${-left} días`;
}
