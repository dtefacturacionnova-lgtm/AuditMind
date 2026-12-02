import { OTP_MAX_LOCKS } from '../signatures/otp-limits';

/**
 * Campos que NUNCA salen de la API: el token del portal no se guarda en claro (sha256 para buscarlo + copia cifrada
 * para que el equipo pueda volver a copiar el enlace), ni el estado del código por correo (huella del código vigente,
 * intentos, ventanas y bloqueos). El detalle de la solicitud solo expone el resumen `portalLock`.
 * F2: `eventSeq` (contador de la bitácora) tampoco sale: no es secreto, pero no le sirve a nadie fuera del servidor.
 * Vive aquí (y no en `pbc.service.ts`) para que `PbcItemsService` lo use sin importar al servicio principal (ciclo de importación).
 */
export const PORTAL_SECRET_FIELDS = [
  'portalTokenHash', 'portalTokenEncrypted',
  'portalOtpHash', 'portalOtpExpiresAt', 'portalOtpAttempts', 'portalOtpFailuresHour', 'portalOtpWindowStart',
  'portalOtpSentCount', 'portalOtpLastSentAt', 'portalLockedUntil', 'portalLockCount',
  'eventSeq',
] as const;
export type PortalSecretField = (typeof PORTAL_SECRET_FIELDS)[number];

export function withoutPortalSecrets<T extends object>(row: T): Omit<T, PortalSecretField> {
  const rest: Record<string, unknown> = { ...(row as Record<string, unknown>) };
  for (const f of PORTAL_SECRET_FIELDS) delete rest[f];
  return rest as Omit<T, PortalSecretField>;
}

/** Resumen del bloqueo del portal para el equipo: `null` si no hay; `permanent` cuando el enlace quedó inservible. */
export function portalLockOf(
  r: { portalLockCount: number; portalLockedUntil: Date | null }, now = new Date(),
): { permanent: boolean; until: string | null } | null {
  if (r.portalLockCount >= OTP_MAX_LOCKS) return { permanent: true, until: null };
  if (r.portalLockedUntil && r.portalLockedUntil.getTime() > now.getTime()) return { permanent: false, until: r.portalLockedUntil.toISOString() };
  return null;
}
