/** Jerarquía y nombres de los puestos: los mismos que `roles.guard.ts` en la API, que es quien decide de verdad. */
export const ROLE_RANK: Record<string, number> = {
  SUPER_ADMIN: 100, ADMIN: 90, CAE: 80, AUDIT_MANAGER: 70, SENIOR_AUDITOR: 60, AUDITOR: 50, AUDITEE: 20, READ_ONLY: 10,
};

export const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN:    'Administrador general',
  ADMIN:          'Administrador',
  CAE:            'Director de Auditoría (CAE)',
  AUDIT_MANAGER:  'Gerente de Auditoría',
  SENIOR_AUDITOR: 'Auditor Sénior',
  AUDITOR:        'Auditor',
  AUDITEE:        'Auditado (portal)',
  READ_ONLY:      'Solo lectura',
};

export const roleLabel = (role: string | null | undefined): string => (role ? ROLE_LABELS[role] ?? role : '');

export const atLeast = (role: string | null | undefined, needed: string): boolean => (ROLE_RANK[role ?? ''] ?? 0) >= (ROLE_RANK[needed] ?? 0);
