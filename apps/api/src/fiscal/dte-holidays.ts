import type { PrismaService } from '../prisma/prisma.service';
import { loadHolidaySet } from '../timesheet/hours-close.util';
import { HOLIDAYS_SV_2026 } from './dte-validator.service';

/**
 * Feriados de la organización para los años de los documentos. Un año sin ningún feriado propio fechado en él queda como «no evaluado»
 * (los recurrentes sí se aplican; Semana Santa cambia cada año). 2026 trae además el calendario oficial incluido.
 */
export async function dteHolidays(prisma: PrismaService, organizationId: string, fechas: string[]) {
  const years = [...new Set(fechas.map((f) => Number(String(f).slice(0, 4))).filter((y) => y >= 2000 && y <= 2100))].sort();
  if (years.length === 0) return { holidays: [] as string[], missingYears: [] as number[] };

  const range = { gte: new Date(Date.UTC(years[0], 0, 1)), lt: new Date(Date.UTC(years[years.length - 1] + 1, 0, 1)) };
  const [set, dated] = await Promise.all([
    loadHolidaySet(prisma, organizationId, range),
    prisma.holidayConfig.findMany({ where: { organizationId, active: true, recurring: false }, select: { date: true } }),
  ]);
  if (years.includes(2026)) HOLIDAYS_SV_2026.forEach((d) => set.add(d));

  const loaded = new Set(dated.map((h) => h.date.getUTCFullYear()));
  return { holidays: [...set], missingYears: years.filter((y) => y !== 2026 && !loaded.has(y)) };
}
