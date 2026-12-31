import { BadRequestException } from '@nestjs/common';

/**
 * Compuerta de Revisión de Calidad del Encargo (EQR, NIGC 2). UN solo criterio para todos los caminos que emiten el informe o cierran el encargo:
 * si el encargo fue marcado como que requiere EQR (`Audit.requiresEqr`), la EQR debe estar COMPLETADA antes de seguir.
 * `requiresEqr` en falso (el valor por defecto) es un no-op exacto: ningún encargo existente cambia de comportamiento.
 */
export const EQR_GATE_MESSAGE =
  'Este encargo requiere Revisión de Calidad del Encargo (EQR, NIGC 2) antes de emitir el informe final. ' +
  'Complete la EQR en QAIP y Calidad → Revisión de Calidad del Encargo antes de firmar.';

export const EQR_CLOSE_MESSAGE =
  'Este encargo requiere Revisión de Calidad del Encargo (EQR, NIGC 2) antes de cerrarse. ' +
  'Complete la EQR en QAIP y Calidad → Revisión de Calidad del Encargo antes de cerrar la auditoría.';

/** Estados del papel que cuentan como «informe emitido» para el devengo, el Comité y QAIP (mismo conjunto que usan esos módulos). */
export const TRIGGER_DONE_STATUSES: ReadonlySet<string> = new Set(['SIGNED_OFF', 'CLOSED', 'APPROVED', 'ARCHIVED']);

interface EqrDb {
  engagementQualityReview: { findUnique(args: { where: { auditId: string } }): Promise<{ completedAt: Date | null; result?: string } | null> };
}

/** Lanza 400 si el encargo requiere EQR y esta no está completada. No hace nada si `requiresEqr` es falso. */
export async function assertEqrCompleted(
  db: EqrDb,
  audit: { id: string; requiresEqr?: boolean | null },
  message: string = EQR_GATE_MESSAGE,
): Promise<void> {
  if (!audit.requiresEqr) return;
  const eqr = await db.engagementQualityReview.findUnique({ where: { auditId: audit.id } });
  if (!eqr || !eqr.completedAt || eqr.result === 'RED') throw new BadRequestException(message);
}
