import { atLeast, roleLabel } from './roles';

/**
 * Quién puede abrir cada pantalla y hacer cada acción: una sola tabla para el menú, las páginas y los botones. Solo orienta; la API vuelve a comprobarlo.
 * Una opción que el puesto no alcanza se muestra con candado y dice quién puede; no se quita del menú.
 */
export type NeededRole = 'AUDITOR' | 'AUDIT_MANAGER' | 'CAE' | 'ADMIN' | 'SUPER_ADMIN';

/** Pantallas cuya consulta principal exige más que Auditor (rol del `@Roles` de la API). Gana el prefijo más largo. */
const ROUTE_ROLES: ReadonlyArray<readonly [string, NeededRole]> = [
  ['/dashboard/audits/new', 'AUDIT_MANAGER'],
  ['/dashboard/portfolio', 'AUDIT_MANAGER'],
  ['/dashboard/portfolio/profitability', 'CAE'],
  ['/dashboard/collections', 'AUDIT_MANAGER'],
  ['/dashboard/timesheet/close', 'AUDIT_MANAGER'],
  ['/dashboard/timesheet/attendance', 'AUDIT_MANAGER'],
  ['/dashboard/firm-hours', 'CAE'],
  ['/dashboard/committee', 'AUDIT_MANAGER'],
  ['/dashboard/admin/firm-calendar', 'AUDIT_MANAGER'],
  ['/dashboard/admin/cost-profiles', 'CAE'],
  ['/dashboard/admin/organization', 'CAE'],
  ['/dashboard/admin/organizations', 'SUPER_ADMIN'],
  ['/dashboard/admin/users', 'AUDIT_MANAGER'],
  ['/dashboard/admin/watchlists', 'ADMIN'],
  ['/dashboard/admin/billing', 'SUPER_ADMIN'],
];

export const ACTION_ROLES = {
  createAudit: 'AUDIT_MANAGER',
  changeAuditStatus: 'AUDIT_MANAGER',
  rollForward: 'AUDIT_MANAGER',
  downloadBackup: 'CAE',
  restoreBackup: 'CAE',
  replaceOrDeleteAudit: 'ADMIN',
  decideFinding: 'AUDIT_MANAGER',
  assignFinding: 'AUDIT_MANAGER',
} as const satisfies Record<string, NeededRole>;
export type Action = keyof typeof ACTION_ROLES;

export function roleForPath(pathname: string | null | undefined): NeededRole | null {
  const clean = (pathname ?? '').split(/[?#]/)[0].replace(/\/+$/, '');
  let best: readonly [string, NeededRole] | null = null;
  for (const entry of ROUTE_ROLES) {
    if ((clean === entry[0] || clean.startsWith(entry[0] + '/')) && (!best || entry[0].length > best[0].length)) best = entry;
  }
  return best ? best[1] : null;
}

/** El puesto que falta para abrir la pantalla, o null si puede (o si todavía no se sabe quién es: no se parpadea un candado). */
export function missingRoleForPath(role: string | null | undefined, pathname: string | null | undefined): NeededRole | null {
  const needed = roleForPath(pathname);
  return needed && role && !atLeast(role, needed) ? needed : null;
}

export function missingRoleFor(role: string | null | undefined, action: Action): NeededRole | null {
  const needed = ACTION_ROLES[action];
  return role && !atLeast(role, needed) ? needed : null;
}

/** «Gerente de Auditoría o un puesto superior». */
export const whoCan = (needed: NeededRole): string => (needed === 'SUPER_ADMIN' ? roleLabel(needed) : `${roleLabel(needed)} o un puesto superior`);
