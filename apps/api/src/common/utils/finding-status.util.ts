import { FindingStatus, Prisma } from '@prisma/client';
import { overdueCutoff } from '../../pbc/pbc-reminders.util';

/** Hallazgos que se presentan al Comité como abiertos: aprobados y sin cerrar ni aceptar el riesgo. Los borradores no cuentan. */
export const APPROVED_OPEN_FINDING = { notIn: ['DRAFT', 'IN_REVIEW', 'CLOSED', 'ACCEPTED_RISK'] };

/** Acción de seguimiento vencida: una sola condición para Comité, tablero, QAIP y pendientes. */
export function overdueActionWhere(organizationId: string, audit: Prisma.AuditWhereInput, now: Date): Prisma.FindingActionWhereInput {
  return {
    organizationId,
    finding: { audit, status: { notIn: [FindingStatus.CLOSED, FindingStatus.ACCEPTED_RISK] } },
    status: { not: 'COMPLETED' },
    dueDate: { lt: overdueCutoff(now) },
  };
}

/** ¿El hallazgo está en una etapa que admite acciones de seguimiento? */
export const acceptsActions = (status: FindingStatus): boolean => !APPROVED_OPEN_FINDING.notIn.includes(status);

/**
 * Si es material después de cambiar el monto. `null` = no hay con qué decidir. Lo que el auditor marcó como material sin que el monto
 * lo justificara (por su naturaleza) se conserva.
 */
export function materialAfterAmount(f: { before: number; after: number; materiality: number; isMaterial: boolean | null }): boolean | null {
  if (!(f.materiality > 0)) return f.isMaterial;
  if (f.after >= f.materiality) return true;
  return f.isMaterial && f.before >= f.materiality ? false : f.isMaterial;
}
