import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { UserRole, WorkingPaperStatus } from '@prisma/client';

/**
 * Bloqueo de papeles de trabajo firmados o cerrados.
 *
 * Un papel está bloqueado si su estado es de aprobado/cerrado (incluidos los estados antiguos equivalentes) o si tiene la firma final
 * (`signedOffAt`), aunque el estado no haya cambiado. Para volver a editarlo, un gerente o superior lo reabre indicando el motivo.
 */
const LOCKED_STATUSES: ReadonlySet<string> = new Set([
  WorkingPaperStatus.APPROVED,
  WorkingPaperStatus.SIGNED_OFF,
  WorkingPaperStatus.CLOSED,
  WorkingPaperStatus.ARCHIVED,
]);

const REOPEN_ROLES: ReadonlySet<string> = new Set([
  UserRole.AUDIT_MANAGER,
  UserRole.CAE,
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
]);

export interface LockablePaper {
  status?:         string | null;
  signedOffAt?:    Date | null;
  retentionUntil?: Date | null;
  title?:          string | null;
}

export function isLockedStatus(status: string | null | undefined): boolean {
  return !!status && LOCKED_STATUSES.has(status);
}

export function isPaperLocked(paper: LockablePaper): boolean {
  return isLockedStatus(paper.status) || !!paper.signedOffAt;
}

export function assertPaperEditable(paper: LockablePaper): void {
  if (!isPaperLocked(paper)) return;
  const name = paper.title ? ` "${paper.title}"` : '';
  throw new BadRequestException(
    `El papel${name} está firmado o cerrado y no admite cambios. Un gerente de auditoría o superior puede reabrirlo indicando el motivo.`,
  );
}

/** Firmados, cerrados o dentro del plazo de conservación: no se eliminan. */
export function assertPaperDeletable(paper: LockablePaper, now: Date = new Date()): void {
  if (paper.retentionUntil && paper.retentionUntil > now) {
    throw new BadRequestException(
      `Este papel se cerró y debe conservarse hasta el ${paper.retentionUntil.toISOString().slice(0, 10)}: no se puede eliminar.`,
    );
  }
  if (isPaperLocked(paper)) {
    throw new BadRequestException('Este papel está firmado o cerrado: no se puede eliminar.');
  }
}

/** Firmar, cerrar o archivar un papel es un acto de gerencia: después de eso ya no se edita. */
export function assertCanFinalize(next: string, role: string): void {
  const finales: string[] = [WorkingPaperStatus.SIGNED_OFF, WorkingPaperStatus.CLOSED, WorkingPaperStatus.ARCHIVED];
  if (finales.includes(next) && !REOPEN_ROLES.has(role)) {
    throw new ForbiddenException('Solo un gerente de auditoría o superior puede firmar, cerrar o archivar un papel.');
  }
}

/**
 * Una firma ya puesta no se sobrescribe. Con la firma final no se firma nada más; en un papel aprobado o cerrado solo se completa
 * lo que falte.
 */
export function assertCanSign(
  paper: LockablePaper & { preparedAt?: Date | null; reviewedAt?: Date | null; preparedById?: string | null; reviewedById?: string | null },
  level: 'prepare' | 'review' | 'signoff',
  user?: { id: string; role: string },
): void {
  // La firma de otra persona solo la sustituye un gerente o superior.
  const deOtro = level === 'prepare' ? (paper.preparedAt ? paper.preparedById : null)
    : level === 'review' ? (paper.reviewedAt ? paper.reviewedById : null) : null;
  if (user && deOtro && deOtro !== user.id && !REOPEN_ROLES.has(user.role)) {
    throw new ForbiddenException('Este nivel ya lo firmó otra persona. Solo un gerente de auditoría o superior puede sustituir la firma.');
  }
  const yaFirmado = level === 'prepare' ? paper.preparedAt : level === 'review' ? paper.reviewedAt : null;
  if (paper.signedOffAt || (isLockedStatus(paper.status) && yaFirmado)) {
    throw new BadRequestException(
      'Este papel ya está firmado. Para volver a firmarlo, un gerente de auditoría o superior debe reabrirlo indicando el motivo.',
    );
  }
}

/** Dar un papel por revisado es un acto del revisor: desde Auditor Senior. */
export function assertCanMarkReviewed(next: string, role: string): void {
  const revision: string[] = [WorkingPaperStatus.REVIEWED, WorkingPaperStatus.APPROVED];
  if (revision.includes(next) && (role === UserRole.AUDITOR || role === UserRole.AUDITEE || role === UserRole.READ_ONLY)) {
    throw new ForbiddenException('Solo un Auditor Senior o superior puede marcar un papel como revisado.');
  }
}

/**
 * ¿Este cambio de estado reabre un papel bloqueado? Si es así, exige gerente o superior y un motivo.
 * Devuelve `true` cuando es una reapertura.
 */
export function assertStatusChange(
  paper: LockablePaper,
  next: string,
  role: string,
  reason: string | null | undefined,
): boolean {
  if (!isPaperLocked(paper) || isLockedStatus(next)) return false;
  if (!REOPEN_ROLES.has(role)) {
    throw new ForbiddenException('Solo un gerente de auditoría o superior puede reabrir un papel firmado o cerrado.');
  }
  if (!reason?.trim()) {
    throw new BadRequestException('Indica el motivo para reabrir un papel firmado o cerrado.');
  }
  return true;
}
