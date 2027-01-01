import { daysLeft } from '../../pbc/pbc-reminders.util';

/** Los plazos son DÍAS: lo hecho a cualquier hora del día límite, en hora de El Salvador, está a tiempo. */
export const metDeadline = (done: Date, deadline: Date | null): boolean => !deadline || daysLeft(deadline, done) >= 0;

/** Días de atraso en `at` respecto de la fecha límite (0 si todavía no vence). */
export const daysLate = (deadline: Date, at: Date): number => Math.max(0, -daysLeft(deadline, at));

export const countDays = (n: number): string => `${n} ${n === 1 ? 'día' : 'días'}`;
