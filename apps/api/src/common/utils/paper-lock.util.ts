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
