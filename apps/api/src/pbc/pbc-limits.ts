/**
 * Topes y plazos de la fase F2 «Paquetes e ítems» del portal PBC (docs/requerimientos-f2-diseno.md, §5.5, §6, §8).
 * Solo constantes: ningún valor se calcula ni se lee del entorno. Cambiar un tope es cambiar el número aquí (decisión D3 / D11 del diseño).
 *
 * Los topes de archivos se comprueban DOS veces (antes de escanear, que es barato, y bajo el candado del paquete al registrar), siempre con estas
 * mismas constantes. `PBC_FILE_LIMITS` de `pbc-files.service.ts` (F0, 20 archivos y 100 MB por solicitud) sigue existiendo hasta que el paso P6 lo
 * reemplace: los valores por ítem de aquí son los mismos, así un paquete de 1 ítem se comporta igual que hoy.
 */
import { PUBLIC_LIMITS } from '../signatures/public-throttle';

export const KB = 1024;
export const MB = 1024 * KB;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 3600 * 1000;

// ── Archivos (§8) ────────────────────────────────────────────────────────────────────────────────────────────────
/** Por archivo: 10 MB (el mismo límite duro de Multer y de los adjuntos de la firma, `ATTACHMENT_LIMITS.maxBytes`). */
export const PBC_MAX_FILE_BYTES = 10 * MB;

/** Por ítem, sumando todas las rondas de entrega. */
export const PBC_ITEM_FILE_LIMITS = {
  maxFiles: 20,
  maxTotalBytes: 100 * MB,
} as const;

/** Por paquete: incluye los adjuntos de la conversación general. */
export const PBC_PACKAGE_FILE_LIMITS = {
  maxFiles: 600,
  maxTotalBytes: 500 * MB,
} as const;

/** Ítems por paquete (alta manual, plantilla e importación cuentan igual) y por petición de alta. */
export const PBC_MAX_ITEMS_PER_PACKAGE = 300;
export const PBC_MAX_ITEMS_PER_REQUEST = 300;

/** Un archivo subido que nadie envió (ni a un mensaje ni a una entrega) se descarta: los generales a las 24 h, los de un ítem a los 7 días (D11). */
export const PBC_STALE_PENDING_FILE_TTL_MS = {
  general: DAY_MS,
  item: 7 * DAY_MS,
} as const;

// ── Portal público (§6.4) ────────────────────────────────────────────────────────────────────────────────────────
/**
 * Límites por IP y por ruta del portal. Es una copia de `PUBLIC_LIMITS` (firma) con una sola diferencia: `upload` sube de 10 a 30 por minuto, porque
 * un auditado con 60 archivos tardaría 6 minutos como mínimo con 10/min. NO se cambia `PUBLIC_LIMITS`: es de la firma.
 */
export const PBC_PORTAL_LIMITS = {
  ...PUBLIC_LIMITS,
  upload: { default: { limit: 30, ttl: MINUTE_MS } },
} as const;

// ── Textos (§6.1; los valida `cleanText` y los DTOs) ─────────────────────────────────────────────────────────────
export const PBC_TEXT_LIMITS = {
  title: 300,
  description: 4000,
  section: 120,
  code: 20,
  reason: 2000,
  note: 2000,
  templateName: 150,
  templateDescription: 2000,
  itemId: 64,
} as const;

// ── Plantillas (§6.1, §6.3) ──────────────────────────────────────────────────────────────────────────────────────
export const PBC_TEMPLATE_LIMITS = {
  maxItems: 300,
  maxAuditTypes: 16,
  maxSubtypes: 20,
  maxSubtypeLength: 40,
  /** `dueOffsetDays` entero entre -365 y 365 (el CHECK de la base dice lo mismo). */
  minDueOffsetDays: -365,
  maxDueOffsetDays: 365,
} as const;

// ── Importación de Excel (§6.5) ──────────────────────────────────────────────────────────────────────────────────
export const PBC_IMPORT_LIMITS = {
  /** Tamaño del .xlsx que se sube. */
  maxFileBytes: 2 * MB,
  /** Filas con datos (las vacías se saltan). */
  maxRows: 500,
  /** Suma de tamaños descomprimidos del ZIP: más estricto que el 200 MB general de `OFFICE_LIMITS`, que no se toca. */
  maxUncompressedBytes: 20 * MB,
  /** Tiempo máximo de `workbook.xlsx.load` (no detiene la CPU: solo deja de esperar). */
  loadTimeoutMs: 15_000,
  /** Opciones de Multer (lección #52: `parts: 2`, no 1). */
  multer: { fileSize: 2 * MB, files: 1, fields: 0, parts: 2, fieldSize: 1024 },
  /** Vistas previas por IP y por minuto (rutas de importación del equipo; el usuario ya está autenticado). */
  previewThrottle: { default: { limit: 10, ttl: MINUTE_MS } },
} as const;

// ── Revisión, avisos y recordatorios (§5.4, §5.5, §6.2) ──────────────────────────────────────────────────────────
/** Revisión masiva: ids por petición. */
export const PBC_MAX_REVIEW_ITEMS = 300;

/** Máximo un correo por ventana y por paquete: entregas al equipo, respuestas al auditado y «necesita ajustes» (su propia columna `lastRejectNoticeAt`). */
export const PBC_NOTICE_COOLDOWN_MS = {
  teamEmail: 10 * MINUTE_MS,
  clientResponse: 10 * MINUTE_MS,
  clientReject: 10 * MINUTE_MS,
} as const;

/** Ventana de la consulta de recordatorios sobre `reminderAnchor`, y antigüedad mínima del paquete. */
export const PBC_REMINDER_WINDOW = {
  pastDays: 60,
  futureDays: 8,
  minPackageAgeDays: 1,
} as const;

/** Bitácora del paquete: eventos que devuelve `GET /pbc/:id/events`. */
export const PBC_MAX_EVENTS_RETURNED = 500;

/** Un ítem con fecha en los próximos días cuenta como «vence esta semana»: hoy (0) hasta 6 días después. */
export const PBC_DUE_THIS_WEEK_DAYS = 6;
