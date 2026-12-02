import { PUBLIC_LIMITS } from '../signatures/public-throttle';
import {
  MB, PBC_DUE_THIS_WEEK_DAYS, PBC_IMPORT_LIMITS, PBC_ITEM_FILE_LIMITS, PBC_MAX_EVENTS_RETURNED, PBC_MAX_FILE_BYTES, PBC_MAX_ITEMS_PER_PACKAGE,
  PBC_MAX_ITEMS_PER_REQUEST, PBC_MAX_REVIEW_ITEMS, PBC_NOTICE_COOLDOWN_MS, PBC_PACKAGE_FILE_LIMITS, PBC_PORTAL_LIMITS, PBC_REMINDER_WINDOW,
  PBC_STALE_PENDING_FILE_TTL_MS, PBC_TEMPLATE_LIMITS, PBC_TEXT_LIMITS,
} from './pbc-limits';

describe('Topes del portal PBC (F2, §8)', () => {
  it('valores aprobados por el usuario: por ítem 20 archivos y 100 MB; por paquete 600 archivos y 500 MB; 300 ítems', () => {
    expect(PBC_ITEM_FILE_LIMITS).toEqual({ maxFiles: 20, maxTotalBytes: 100 * MB });
    expect(PBC_PACKAGE_FILE_LIMITS).toEqual({ maxFiles: 600, maxTotalBytes: 500 * MB });
    expect(PBC_MAX_ITEMS_PER_PACKAGE).toBe(300);
    expect(PBC_MAX_ITEMS_PER_REQUEST).toBe(300);
    expect(PBC_MAX_FILE_BYTES).toBe(10 * MB);
  });

  it('el tope por ítem equivale al tope por solicitud de F0 (un paquete de 1 ítem se comporta igual que hoy)', () => {
    expect(PBC_ITEM_FILE_LIMITS.maxFiles).toBe(20);
    expect(PBC_ITEM_FILE_LIMITS.maxTotalBytes).toBe(104_857_600);
  });

  it('coherencia: el paquete admite más que un ítem, y un archivo cabe en el total del ítem', () => {
    expect(PBC_PACKAGE_FILE_LIMITS.maxFiles).toBeGreaterThan(PBC_ITEM_FILE_LIMITS.maxFiles);
    expect(PBC_PACKAGE_FILE_LIMITS.maxTotalBytes).toBeGreaterThan(PBC_ITEM_FILE_LIMITS.maxTotalBytes);
    expect(PBC_ITEM_FILE_LIMITS.maxTotalBytes).toBeGreaterThanOrEqual(PBC_MAX_FILE_BYTES);
    expect(PBC_PACKAGE_FILE_LIMITS.maxTotalBytes).toBeGreaterThanOrEqual(PBC_ITEM_FILE_LIMITS.maxTotalBytes);
  });

  it('purga de archivos sin enviar: generales a las 24 h, de ítem a los 7 días', () => {
    expect(PBC_STALE_PENDING_FILE_TTL_MS.general).toBe(24 * 3600 * 1000);
    expect(PBC_STALE_PENDING_FILE_TTL_MS.item).toBe(7 * 24 * 3600 * 1000);
    expect(PBC_STALE_PENDING_FILE_TTL_MS.item).toBeGreaterThan(PBC_STALE_PENDING_FILE_TTL_MS.general);
  });

  it('portal: es una copia de los límites de la firma con una sola diferencia, 30 subidas por minuto', () => {
    expect(PBC_PORTAL_LIMITS.upload).toEqual({ default: { limit: 30, ttl: 60_000 } });
    const { upload: _a, ...portalRest } = PBC_PORTAL_LIMITS;
    const { upload: _b, ...publicRest } = PUBLIC_LIMITS;
    expect(portalRest).toEqual(publicRest);
  });

  it('portal: no se cambia PUBLIC_LIMITS (es de la firma): su upload sigue en 10 por minuto', () => {
    expect(PUBLIC_LIMITS.upload).toEqual({ default: { limit: 10, ttl: 60_000 } });
  });

  it('textos: topes del diseño (§6.1)', () => {
    expect(PBC_TEXT_LIMITS).toEqual({
      title: 300, description: 4000, section: 120, code: 20, reason: 2000, note: 2000, templateName: 150, templateDescription: 2000, itemId: 64,
    });
  });

  it('plantillas: 300 ítems, ±365 días, 16 tipos, 20 subtipos de 40 caracteres', () => {
    expect(PBC_TEMPLATE_LIMITS).toEqual({
      maxItems: 300, maxAuditTypes: 16, maxSubtypes: 20, maxSubtypeLength: 40, minDueOffsetDays: -365, maxDueOffsetDays: 365,
    });
  });

  it('importación: 2 MB, 500 filas, 20 MB descomprimidos, 15 s, Multer con parts 2, 10 vistas previas por minuto', () => {
    expect(PBC_IMPORT_LIMITS.maxFileBytes).toBe(2 * MB);
    expect(PBC_IMPORT_LIMITS.maxRows).toBe(500);
    expect(PBC_IMPORT_LIMITS.maxUncompressedBytes).toBe(20 * MB);
    expect(PBC_IMPORT_LIMITS.loadTimeoutMs).toBe(15_000);
    expect(PBC_IMPORT_LIMITS.multer).toEqual({ fileSize: 2 * MB, files: 1, fields: 0, parts: 2, fieldSize: 1024 });
    expect(PBC_IMPORT_LIMITS.multer.fileSize).toBe(PBC_IMPORT_LIMITS.maxFileBytes);
    expect(PBC_IMPORT_LIMITS.previewThrottle).toEqual({ default: { limit: 10, ttl: 60_000 } });
  });

  it('avisos y recordatorios: enfriamientos de 10 minutos y ventana de F1 (60 días atrás, 8 adelante, 1 día de antigüedad)', () => {
    expect(PBC_NOTICE_COOLDOWN_MS).toEqual({ teamEmail: 600_000, clientResponse: 600_000, clientReject: 600_000 });
    expect(PBC_REMINDER_WINDOW).toEqual({ pastDays: 60, futureDays: 8, minPackageAgeDays: 1 });
  });

  it('varios: revisión masiva de hasta 300 ítems, 500 eventos, «esta semana» = hoy más 6 días', () => {
    expect(PBC_MAX_REVIEW_ITEMS).toBe(PBC_MAX_ITEMS_PER_PACKAGE);
    expect(PBC_MAX_EVENTS_RETURNED).toBe(500);
    expect(PBC_DUE_THIS_WEEK_DAYS).toBe(6);
  });
});
