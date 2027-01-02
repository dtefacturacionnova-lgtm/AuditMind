/** Nombres en español de los códigos que guarda la base. Un solo lugar: si falta uno, se ve el código y no un espacio en blanco. */
const label = (names: Record<string, string>) => (key: string | null | undefined): string => (key ? names[key] ?? key : '');

export const severityLabel = label({ CRITICAL: 'Crítico', HIGH: 'Alto', MEDIUM: 'Medio', LOW: 'Bajo', INFORMATIONAL: 'Informativo' });

/** A quién se escaló un hallazgo. */
export const escalationLabel = label({ NONE: 'Sin escalar', MANAGER: 'la Gerencia de Auditoría', CAE: 'la Dirección de Auditoría', COMMITTEE: 'el Comité de Auditoría' });

/** Función dentro del equipo del encargo. */
export const teamRoleLabel = label({ LEAD: 'Auditor líder', AUDITOR: 'Auditor', SUPERVISOR: 'Supervisor', EXPERT: 'Experto', OBSERVER: 'Observador' });
