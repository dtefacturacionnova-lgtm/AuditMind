/** Misma regla que el API (apps/api/src/common/utils/paper-lock.util.ts), que es quien la hace cumplir. */
const LOCKED_STATUSES = new Set(['APPROVED', 'SIGNED_OFF', 'CLOSED', 'ARCHIVED']);
const REOPEN_ROLES = new Set(['AUDIT_MANAGER', 'CAE', 'ADMIN', 'SUPER_ADMIN']);

export function isLockedStatus(status: string): boolean {
  return LOCKED_STATUSES.has(status);
}

export function isPaperLocked(paper: { status: string; signedOffAt?: string | null; audit?: { status?: string } | null }): boolean {
  return LOCKED_STATUSES.has(paper.status) || !!paper.signedOffAt || paper.audit?.status === 'CLOSED';
}

export function canReopenPaper(role: string | undefined): boolean {
  return !!role && REOPEN_ROLES.has(role);
}
