import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(value: number, currency = 'USD'): string {
  return new Intl.NumberFormat('es-SV', {
    style: 'currency',
    currency,
    minimumFractionDigits: 0,
  }).format(value);
}

/** Formatea montos monetarios con 2 decimales, sin atarse a una moneda/locale
 *  específica (la plataforma no modela "moneda de la organización" todavía).
 *  Los campos `Decimal` de Prisma llegan del backend serializados como string —
 *  por eso acepta string|number y siempre normaliza con `Number(...)`. */
export function formatMoney(value: number | string | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '$0.00';
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** ¿Ya pasó el día límite? Vence al terminar ese día en El Salvador, no a la medianoche UTC. */
export function isPastDue(dueDate: string | Date, now = new Date()): boolean {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/El_Salvador' }).format(now);
  return new Date(dueDate).toISOString().slice(0, 10) < today;
}

/** Fecha sin hora («2026-03-31» o medianoche UTC exacta): se lee en UTC para que no salga un día antes en El Salvador. */
export function dateOnlyZone(value: unknown): 'UTC' | undefined {
  if (value instanceof Date) return value.getTime() % 86_400_000 === 0 ? 'UTC' : undefined;
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(T00:00(:00(\.0+)?)?(Z|\+00:00))?$/.test(value) ? 'UTC' : undefined;
}

/** `null`/`undefined` (ej. un Audit sin startDate/endDate porque el Engagement
 *  de origen no traía fechas planeadas) devuelve '' en vez de formatear el
 *  epoch — así los call sites que ya hacen `formatDate(x) || '—'` funcionan
 *  como esperan, sin tener que tocar cada uno. */
export function formatDate(date: string | Date | null | undefined): string {
  if (!date) return '';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('es-SV', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: dateOnlyZone(date),
  }).format(d);
}

/** Para fechas-calendario puras (fiscalYearEndDate, etc.) que el backend
 *  guarda como medianoche UTC — `formatDate` usa la zona horaria local del
 *  navegador y le resta un día a cualquier viewer en huso horario negativo
 *  (UTC-06 muestra "30-12" para un 31-12 real). Fija la zona a UTC para que
 *  la fecha-calendario se lea igual sin importar dónde esté el navegador. */
export function formatDateUTC(date: string | Date | null | undefined): string {
  if (!date) return '';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('es-SV', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(d);
}

export function formatRelativeTime(date: string | Date): string {
  const rtf = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });
  const diff = (new Date(date).getTime() - Date.now()) / 1000;
  const absDiff = Math.abs(diff);

  if (absDiff < 60) return rtf.format(Math.round(diff), 'seconds');
  if (absDiff < 3600) return rtf.format(Math.round(diff / 60), 'minutes');
  if (absDiff < 86400) return rtf.format(Math.round(diff / 3600), 'hours');
  return rtf.format(Math.round(diff / 86400), 'days');
}

export function truncate(str: string, length: number): string {
  return str.length > length ? `${str.slice(0, length)}…` : str;
}

// ─── Mapeo riskType (Universo) → riskCategory (Banco de Proyectos) ────────────
// El Universo clasifica con tipos funcionales; el Banco usa categorías institucionales.
const RISK_TYPE_TO_CATEGORY: Record<string, string> = {
  FINANCIERO:   'CREDITO_FIDEICOMISO',
  OPERACIONAL:  'OPERACIONAL',
  TECNOLOGIA:   'OPERACIONAL',
  CUMPLIMIENTO: 'SEGUIMIENTO',
  FRAUDE:       'LAVADO_DINERO',
  ESTRATEGICO:  'INTEGRAL_GOBIERNO',
  LEGAL:        'SEGUIMIENTO',
  ESG:          'AMBIENTAL_SOCIAL',
};

const VALID_RISK_CATEGORIES = new Set([
  'INTEGRAL_GOBIERNO', 'CREDITO_FIDEICOMISO', 'LIQUIDEZ_MERCADO',
  'LAVADO_DINERO', 'OPERACIONAL', 'AMBIENTAL_SOCIAL', 'SEGUIMIENTO', 'OTROS',
]);

/** Convierte el riskType del Universo al riskCategory del Banco de Proyectos */
export function mapRiskTypeToCategory(riskType: string | null | undefined): string {
  if (!riskType) return '';
  if (VALID_RISK_CATEGORIES.has(riskType)) return riskType;
  return RISK_TYPE_TO_CATEGORY[riskType] ?? 'OTROS';
}
