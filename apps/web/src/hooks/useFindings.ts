'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';

// ─── Types ────────────────────────────────────────────────────────────────────
export type FindingSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFORMATIONAL';
export type FindingStatus =
  | 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'IN_PROGRESS'
  | 'CLOSED' | 'OVERDUE' | 'ACCEPTED_RISK';
export type EscalationLevel = 'NONE' | 'AUDITOR' | 'MANAGER' | 'CAE' | 'COMMITTEE';

export type ActionStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'OVERDUE';

export interface FindingAction {
  id: string;
  description: string;
  dueDate: string;
  completionDate?: string;
  status: ActionStatus;
  progressPct: number;
  comments?: string;
  responsible?: { id: string; name: string };
  createdAt: string;
}

export interface FindingComment {
  id: string;
  content: string;
  isInternal: boolean;
  createdAt: string;
  author?: { id: string; name: string; avatarUrl?: string };
}

export interface Finding {
  id: string;
  title: string;
  severity: FindingSeverity;
  status: FindingStatus;
  qualityScore: number;
  condition: string;
  criteria: string;
  cause: string;
  effect: string;
  risk?: string;
  recommendation?: string;
  managementResponse?: string;
  effectAmount?: number;
  isMaterial?: boolean;
  normativeReference?: string;
  normativeArticle?: string;
  isRecurring: boolean;
  escalationLevel: EscalationLevel;
  dueDate?: string;
  closedAt?: string;
  auditId: string;
  organizationId: string;
  createdAt: string;
  updatedAt: string;
  audit?: { id: string; title: string; type?: string; materiality?: number };
  workingPaper?: { id: string; code: string; title?: string };
  responsible?: { id: string; name: string; avatarUrl?: string; email?: string };
  actions?: FindingAction[];         // Prisma relation name
  findingActions?: FindingAction[];   // alias used in UI
  comments?: FindingComment[];
  posibleAntecedente?: { id: string; title: string; audit?: { title: string } } | null;
  _count?: { findingActions: number; comments: number };
}

export interface FindingsSummary {
  bySeverity: { severity: FindingSeverity; _count: { id: number } }[];
  byStatus: { status: FindingStatus; _count: { id: number } }[];
  materialCount: number;
  overdueCount: number;
  avgQualityScore?: number;
}

export interface CreateFindingData {
  title: string;
  severity: FindingSeverity;
  auditId: string;
  workingPaperId?: string;
  condition: string;
  criteria: string;
  cause: string;
  effect: string;
  risk?: string;
  recommendation?: string;
  effectAmount?: number;
  isMaterial?: boolean;
  normativeReference?: string;
  normativeArticle?: string;
  isRecurring?: boolean;
}

// ─── Queries ──────────────────────────────────────────────────────────────────
export function useFindingsByAudit(
  auditId: string,
  filters?: { severity?: string; status?: string },
) {
  return useQuery<Finding[]>({
    queryKey: ['findings', 'audit', auditId, filters],
    queryFn: () => {
      const params = new URLSearchParams();
      if (filters?.severity) params.set('severity', filters.severity);
      if (filters?.status) params.set('status', filters.status);
      const qs = params.toString();
      return apiClient.get<Finding[]>(`/findings/by-audit/${auditId}${qs ? `?${qs}` : ''}`);
    },
    enabled: !!auditId,
    staleTime: 30_000,
  });
}

export function useFindingsForOrg(filters?: {
  severity?: string;
  status?: string;
  page?: number;
  limit?: number;
  search?: string;
}) {
  return useQuery<{ data: Finding[]; meta: { total: number; page: number; totalPages: number; counts?: Record<string, number> } }>({
    queryKey: ['findings', 'org', filters],
    placeholderData: (previous) => previous,
    queryFn: () => {
      const params = new URLSearchParams();
      if (filters?.severity) params.set('severity', filters.severity);
      if (filters?.status) params.set('status', filters.status);
      if (filters?.page) params.set('page', String(filters.page));
      if (filters?.limit) params.set('limit', String(filters.limit));
      if (filters?.search) params.set('search', filters.search);
      const qs = params.toString();
      return apiClient.get<{ data: Finding[]; meta: { total: number; page: number; totalPages: number } }>(`/findings/org${qs ? `?${qs}` : ''}`);
    },
    staleTime: 30_000,
  });
}

export function useFinding(id: string) {
  return useQuery<Finding>({
    queryKey: ['finding', id],
    queryFn: () => apiClient.get<Finding>(`/findings/${id}`),
    enabled: !!id,
    staleTime: 15_000,
  });
}

export function useFindingsSummary(auditId: string) {
  return useQuery<FindingsSummary>({
    queryKey: ['findings', 'summary', auditId],
    queryFn: () => apiClient.get<FindingsSummary>(`/findings/summary/${auditId}`),
    enabled: !!auditId,
    staleTime: 30_000,
  });
}

export function useOverdueFindings() {
  return useQuery<Finding[]>({
    queryKey: ['findings', 'overdue'],
    queryFn: () => apiClient.get<Finding[]>('/findings/overdue'),
    staleTime: 60_000,
  });
}

// ─── Mutations ────────────────────────────────────────────────────────────────
export function useCreateFinding() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateFindingData) => apiClient.post<Finding>('/findings', data),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['findings', 'audit', vars.auditId] });
      qc.invalidateQueries({ queryKey: ['findings', 'org'] });
      qc.invalidateQueries({ queryKey: ['findings', 'summary', vars.auditId] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

export function useUpdateFinding(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Partial<CreateFindingData> & { managementResponse?: string; aiDraftUsed?: boolean }) =>
      apiClient.patch<Finding & { materialityNotice?: string | null }>(`/findings/${id}`, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['finding', id] });
      qc.invalidateQueries({ queryKey: ['findings'] });
    },
  });
}

export function useSubmitFinding() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.patch<Finding>(`/findings/${id}/submit`, {}),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['finding', data.id] });
      qc.invalidateQueries({ queryKey: ['findings'] });
    },
  });
}

export function useApproveFinding() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.patch<Finding>(`/findings/${id}/approve`, {}),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['finding', data.id] });
      qc.invalidateQueries({ queryKey: ['findings'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

export function useRejectFinding() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      apiClient.patch<Finding>(`/findings/${id}/reject`, { reason }),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['finding', data.id] });
      qc.invalidateQueries({ queryKey: ['findings'] });
    },
  });
}

export function useAssignFindingResponsible() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id, responsibleId, dueDate, actionDescription,
    }: {
      id: string; responsibleId: string; dueDate: string; actionDescription?: string;
    }) =>
      apiClient.patch<Finding>(`/findings/${id}/assign`, { responsibleId, dueDate, actionDescription }),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['finding', data.id] });
      qc.invalidateQueries({ queryKey: ['findings'] });
    },
  });
}

export function useCloseFinding() {
  return useFindingStep('close');
}

export function useAcceptFindingRisk() {
  return useFindingStep('accept-risk');
}

export function useReopenFinding() {
  return useFindingStep('reopen');
}

/** Pasos del seguimiento que exigen un motivo. */
function useFindingStep(step: 'close' | 'accept-risk' | 'reopen') {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => apiClient.patch<Finding>(`/findings/${id}/${step}`, { reason }),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['finding'] }), qc.invalidateQueries({ queryKey: ['findings'] })]),
  });
}

export function useManagementResponse(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (response: string) => apiClient.patch<Finding>(`/findings/${id}/management-response`, { response }),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['finding'] }), qc.invalidateQueries({ queryKey: ['findings'] })]),
  });
}

export function useFindingRecurrence(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (previousFindingId: string | null) => apiClient.patch<Finding>(`/findings/${id}/recurrence`, { previousFindingId }),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['finding'] }), qc.invalidateQueries({ queryKey: ['findings'] })]),
  });
}

export function useAddFindingComment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, content, isInternal }: { id: string; content: string; isInternal?: boolean }) =>
      apiClient.post(`/findings/${id}/comments`, { content, isInternal: isInternal ?? false }),
    onSuccess: (_: unknown, vars: { id: string; content: string; isInternal?: boolean }) => {
      qc.invalidateQueries({ queryKey: ['finding', vars.id] });
    },
  });
}

export function useCreateFindingAction(findingId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { description: string; dueDate: string; responsibleId?: string; progressPct?: number }) =>
      apiClient.post<FindingAction>(`/findings/${findingId}/actions`, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['finding', findingId] }),
  });
}

export function useUpdateFindingAction(findingId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ actionId, ...data }: {
      actionId: string;
      status?: string;
      progressPct?: number;
      completionDate?: string;
      comments?: string;
      verification?: string;
      description?: string;
    }) => apiClient.patch<FindingAction>(`/findings/actions/${actionId}`, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['finding', findingId] }),
  });
}

// Colores del semáforo del manual de marca (lib/brand/semaforo.ts): relleno + tinta oscura; lo que no es riesgo ni estado de semáforo va neutro.
const NEUTRAL_TAG = { color: 'text-nc-text', bg: 'border border-nc-line bg-nc-panel' } as const;

export const ACTION_STATUS_CONFIG: Record<ActionStatus, { label: string; color: string; bg: string; dot: string }> = {
  PENDING:     { label: 'Pendiente',  ...NEUTRAL_TAG, dot: 'bg-sem-gris' },
  IN_PROGRESS: { label: 'En curso',   ...NEUTRAL_TAG, dot: 'bg-nc-muted' },
  COMPLETED:   { label: 'Completada', color: 'text-sem-ink', bg: 'bg-sem-verde', dot: 'bg-sem-ink' },
  OVERDUE:     { label: 'Vencida',    color: 'text-sem-ink', bg: 'bg-sem-rojo',  dot: 'bg-sem-ink' },
};

// ─── Helpers ──────────────────────────────────────────────────────────────────
// Severidad en cuatro niveles (Informativo = Bajo). `dot` es el punto suelto; sobre el relleno de la etiqueta el punto va en tinta oscura.
export const SEVERITY_CONFIG: Record<FindingSeverity, { label: string; color: string; bg: string; dot: string }> = {
  CRITICAL: { label: 'Crítico',      color: 'text-sem-ink', bg: 'bg-sem-rojo border-transparent',     dot: 'bg-sem-rojo' },
  HIGH:     { label: 'Alto',         color: 'text-sem-ink', bg: 'bg-sem-naranja border-transparent',  dot: 'bg-sem-naranja' },
  MEDIUM:   { label: 'Medio',        color: 'text-sem-ink', bg: 'bg-sem-amarillo border-transparent', dot: 'bg-sem-amarillo' },
  LOW:      { label: 'Bajo',         color: 'text-sem-ink', bg: 'bg-sem-verde border-transparent',    dot: 'bg-sem-verde' },
  INFORMATIONAL: { label: 'Informativo', color: 'text-sem-ink', bg: 'bg-sem-verde border-transparent', dot: 'bg-sem-verde' },
};

// Estados del hallazgo: mismos tonos que FINDING_STATUS_VISUAL (lib/brand/status-visual.ts).
export const STATUS_CONFIG: Record<FindingStatus, { label: string; color: string; bg: string }> = {
  DRAFT:        { label: 'Borrador',     ...NEUTRAL_TAG },
  IN_REVIEW:    { label: 'En Revisión',  color: 'text-sem-ink', bg: 'bg-sem-amarillo' },
  APPROVED:     { label: 'Aprobado',     color: 'text-sem-ink', bg: 'bg-sem-verde' },
  IN_PROGRESS:  { label: 'En Progreso',  ...NEUTRAL_TAG },
  CLOSED:       { label: 'Cerrado',      color: 'text-sem-ink', bg: 'bg-sem-gris' },
  OVERDUE:      { label: 'Vencido',      color: 'text-sem-ink', bg: 'bg-sem-rojo' },
  ACCEPTED_RISK:{ label: 'Riesgo Aceptado', color: 'text-sem-ink', bg: 'bg-sem-naranja' },
};

/** Calidad del hallazgo (0–100): la cifra va en texto normal; el color del semáforo lo llevan el anillo y las barras (el amarillo nunca es texto). */
export function qualityScoreColor(_score: number): string {
  return 'text-nc-text';
}

export function qualityScoreBg(_score: number): string {
  return 'border-nc-line bg-nc-panel';
}
