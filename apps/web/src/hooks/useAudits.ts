'use client';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';

export type ScaffoldStatus = 'PENDING' | 'OK' | 'FAILED';

export interface Audit {
  id: string;
  code: string;
  title: string;
  type: string;
  subtype?: string;
  status: string;
  riskLevel?: string;
  startDate: string;
  endDate: string;
  /** Período examinado (≠ fechas de ejecución): lo usa el Diario Mayor como cierre del período. */
  auditPeriodStart?: string | null;
  auditPeriodEnd?: string | null;
  estimatedHours: number;
  actualHours: number;
  scope?: string;
  objectives?: string;
  materiality?: number;
  materialityExecution?: number;
  materialityAccumulation?: number;
  materialityBase?: string;
  materialityBaseAmount?: number;
  auditRiskModel?: {
    inherentRisk: number;
    controlRisk: number;
    detectionRisk: number;
    auditRisk: number;
  };
  isInvestigationMode: boolean;
  /** Estado del armado del expediente (papeles y carpetas): PENDING = en curso, OK, FAILED = falló (ver scaffoldError). */
  scaffoldStatus?: ScaffoldStatus;
  scaffoldError?: string | null;
  scaffoldAt?: string | null;
  templateId?: string;
  template?: { id: string; name: string };
  auditableUnit?: { id: string; name: string; division?: string };
  auditEntity?: { id: string; name: string; category?: string; inherentRiskScore?: number };
  leadAuditor?: { id: string; name: string; avatarUrl?: string };
  team?: { id: string; role: string; userId: string; user: { id: string; name: string; role: string; avatarUrl?: string } }[];
  _count: {
    workingPapers: number;
    findings: number;
    pbcRequests: number;
    externalConfirmations?: number;
  };
  // Solo en useAudit(id) (findOne) — hallazgos de seguimiento de informes
  // anteriores (isRecurring), excluidos de _count.findings para no inflarlo.
  recurringFindingsCount?: number;
}

export interface AuditsResponse {
  data: Audit[];
  meta: {
    counts?: Record<string, number>;
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    hasNext: boolean;
    hasPrev: boolean;
  };
}

export function useAudits(params?: {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
  type?: string;
  subtype?: string;
  mine?: boolean;
}, enabled = true) {
  const query = new URLSearchParams();
  if (params?.page)    query.set('page',    String(params.page));
  if (params?.limit)   query.set('limit',   String(params.limit));
  if (params?.search)  query.set('search',  params.search);
  if (params?.status)  query.set('status',  params.status);
  if (params?.type)    query.set('type',    params.type);
  if (params?.subtype) query.set('subtype', params.subtype);
  if (params?.mine)    query.set('mine',    '1');

  return useQuery({
    queryKey: ['audits', params],
    queryFn: () => apiClient.get<AuditsResponse>(`/audits?${query}`),
    placeholderData: (previous) => previous, // al buscar o cambiar de página la lista no desaparece
    enabled,
  });
}

export function useAudit(id: string) {
  return useQuery({
    queryKey: ['audits', id],
    queryFn: () => apiClient.get<Audit>(`/audits/${id}`),
    enabled: !!id,
  });
}

export function useCreateAudit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: any) => apiClient.post('/audits', data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['audits'] }),
  });
}

/** Reintenta el armado del expediente (papeles + carpetas) de una auditoría cuyo armado falló. Es seguro repetirlo: no duplica papeles. */
export function useRetryScaffold() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (auditId: string) => apiClient.post<{ scaffoldStatus: ScaffoldStatus; scaffoldError: string | null }>(`/audits/${auditId}/expediente/reintentar-armado`, {}),
    onSettled: (_r, _e, auditId) => {
      qc.invalidateQueries({ queryKey: ['audits'] });
      qc.invalidateQueries({ queryKey: ['audits', auditId] });
      qc.invalidateQueries({ queryKey: ['portfolio-engagements'] });
    },
  });
}

export function useUpdateAuditStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, comment }: { id: string; status: string; comment?: string }) =>
      apiClient.patch(`/audits/${id}/status`, { status, comment }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['audits'] });
      qc.invalidateQueries({ queryKey: ['audits', vars.id] });
    },
  });
}

export function useAuditReopenings(id: string) {
  return useQuery<{ id: string; reason: string; createdAt: string; reopenedBy: string }[]>({
    queryKey: ['audits', id, 'reopenings'],
    queryFn:  () => apiClient.get(`/audits/${id}/reopenings`),
    enabled:  !!id,
    retry:    false,
  });
}

// ─── Backup / restauración (BKP-09) ──────────────────────────────────────────

export interface RestoreBackupResultado {
  audit: { id: string; title: string };
  totalFilasCreadas: number;
  totalArchivosSubidos: number;
  advertencias: { modelo: string; filaId?: string; mensaje: string }[];
}

export function useRestoreBackup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ file, titulo }: { file: File; titulo?: string }) => {
      const form = new FormData();
      form.append('file', file);
      if (titulo?.trim()) form.append('titulo', titulo.trim());
      return apiClient.postForm<RestoreBackupResultado>('/audits/restore-backup', form);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['audits'] }),
  });
}

// ─── Restauración DESTRUCTIVA (BKP-12) — sobrescribe un encargo existente ────

export interface RestoreDestructivePreview {
  auditTituloActual: string;
  backup: {
    auditTitulo: string;
    generadoEn: string;
    generadoPor: string;
    conteoPorModelo: Record<string, number>;
  };
  conteoActual: Record<string, number>;
}

export interface RestoreDestructivoResultado {
  audit: { id: string; title: string };
  totalFilasCreadas: number;
  totalArchivosSubidos: number;
  advertencias: { modelo: string; filaId?: string; mensaje: string }[];
}

export function usePreviewRestoreDestructivo(auditId: string) {
  return useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return apiClient.postForm<RestoreDestructivePreview>(`/audits/${auditId}/backup/restore-preview`, form);
    },
  });
}

export function useRestoreDestructivo(auditId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ file, confirmarTitulo }: { file: File; confirmarTitulo: string }) => {
      const form = new FormData();
      form.append('file', file);
      form.append('confirmarTitulo', confirmarTitulo);
      return apiClient.postForm<RestoreDestructivoResultado>(`/audits/${auditId}/backup/restore-destructive`, form);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['audits'] });
      qc.invalidateQueries({ queryKey: ['audits', auditId] });
    },
  });
}

// ─── Borrado COMPLETO de un encargo (2026-08-20) ─────────────────────────────
// A diferencia de la restauración destructiva (BKP-12, sobrescribe pero
// conserva el Audit), esto lo borra por completo — filas y archivos. Mismo
// patrón de previsualización + confirmación escrita del título.

export interface DeleteAuditPreview {
  auditId: string;
  auditTitulo: string;
  totalFilas: number;
  conteoPorModelo: Record<string, number>;
  engagementVinculado: number;
  /** Nombres reales de los papeles del encargo — para mostrar "Borrando: {título}" rotando en el loader. */
  paperTitles: string[];
}

export interface DeleteAuditResultado {
  auditId: string;
  auditTitulo: string;
  totalFilasBorradas: number;
  conteoPorModelo: Record<string, number>;
  archivosBorrados: number;
  archivosConError: number;
  engagementesDesvinculados: number;
  advertencias: { modelo: string; filaId?: string; mensaje: string }[];
}

export function useDeleteAuditPreview(auditId: string) {
  return useMutation({
    mutationFn: () => apiClient.get<DeleteAuditPreview>(`/audits/${auditId}/delete-preview`),
  });
}

export function useDeleteAudit(auditId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (confirmarTitulo: string) =>
      apiClient.post<DeleteAuditResultado>(`/audits/${auditId}/delete`, { confirmarTitulo }),
    // "Fire and forget" — NO retornar la promesa de invalidateQueries. A
    // diferencia de crear/restaurar (donde el recurso invalidado sigue
    // existiendo y su refetch siempre resuelve OK), aquí el encargo YA no
    // existe: el refetch de useAudit(auditId) que dispara la invalidación
    // SIEMPRE falla con 404. TanStack Query espera la promesa que retorna
    // onSuccess antes de asentar la mutación — si esa promesa se rechaza (o
    // tarda) por culpa de ese refetch fallido, mutateAsync() nunca resuelve
    // para quien llama, dejando el modal pegado en "isPending" para siempre
    // aunque el borrado ya haya terminado (bug real, encontrado en pruebas
    // reales contra producción — verificado con fetch instrumentado que la
    // llamada real SÍ completaba, solo la promesa de la mutación no).
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['audits'] }).catch(() => {}); },
  });
}

// ─── Papeles disponibles desde plantilla ─────────────────────────────────────

export interface AvailableTemplatePaper {
  code: string;
  indexSection: string;
  title: string;
  type: string;
  wpKind: string;
  paperCode?: string;
}

export function useAvailableTemplatePapers(auditId: string | undefined) {
  return useQuery<AvailableTemplatePaper[]>({
    queryKey: ['available-template-papers', auditId],
    queryFn: () => apiClient.get<AvailableTemplatePaper[]>(`/audits/${auditId}/available-template-papers`),
    enabled: !!auditId,
    staleTime: 30_000,
  });
}

export function useAddTemplatePaper(auditId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (code: string) =>
      apiClient.post(`/audits/${auditId}/add-template-paper`, { code }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['available-template-papers', auditId] });
      qc.invalidateQueries({ queryKey: ['audits', auditId] });
      qc.invalidateQueries({ queryKey: ['expediente', auditId] });
    },
  });
}

// ─── Equipo del encargo — alta, baja y cambio de rol ──────────────────────────

export const TEAM_ROLE_OPTIONS: { value: string; label: string }[] = [
  { value: 'LEAD',       label: 'Auditor Líder' },
  { value: 'SUPERVISOR', label: 'Supervisor' },
  { value: 'AUDITOR',    label: 'Auditor' },
  { value: 'OBSERVER',   label: 'Observador' },
  { value: 'EXPERT',     label: 'Experto' },
];

export function useAddTeamMember(auditId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, role }: { userId: string; role?: string }) =>
      apiClient.post(`/audits/${auditId}/team`, { userId, role }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['audits', auditId] }),
  });
}

export function useUpdateTeamMember(auditId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ memberId, role, budgetedHours }: { memberId: string; role?: string; budgetedHours?: number }) =>
      apiClient.patch(`/audits/${auditId}/team/${memberId}`, { role, budgetedHours }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['audits', auditId] });
      qc.invalidateQueries({ queryKey: ['audit-budget-report', auditId] });
    },
  });
}

export function useRemoveTeamMember(auditId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (memberId: string) => apiClient.delete(`/audits/${auditId}/team/${memberId}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['audits', auditId] });
      qc.invalidateQueries({ queryKey: ['audit-budget-report', auditId] });
    },
  });
}

// ─── Presupuesto vs. Real ──────────────────────────────────────────────────────

export interface BudgetReportPerson {
  memberId:            string | null;
  userId:              string;
  userName:            string;
  role:                string | null;
  horasPresupuestadas: number | null;
  horasReales:         number;
  /** null = sin UserCostProfile para ningún año trabajado — nunca se asume $0. Solo viene para CAE o superior (undefined para el resto). */
  costoReal?:          number | null;
  horasSinCostear?:    number;
  /** Horas costeadas a exactamente $0 (perfil con costo/hora 0, p. ej. sin disponibilidad neta): el costo real las deja en $0. */
  horasCostoCero?:     number;
  enEquipo:            boolean;
}

export interface AuditBudgetReport {
  totalPresupuestado: number | null;
  totalReal:          number;
  variacionHoras:     number | null;
  variacionPct:       number | null;
  sinPresupuesto:     number;
  /** Costo real en $ — base del criterio "costo vs. presupuesto" para Auditoría Interna. Solo viene para CAE o superior. */
  costoTotal?:         number | null;
  porPersona:         BudgetReportPerson[];
}

export function useAuditBudgetReport(auditId: string) {
  return useQuery<AuditBudgetReport>({
    queryKey: ['audit-budget-report', auditId],
    queryFn:  () => apiClient.get(`/audits/${auditId}/budget-report`),
    enabled:  !!auditId,
    staleTime: 15_000,
  });
}

// ─── Equipo del encargo — tarifa pactada con el cliente ──────────────────────

export type BillingRateType = 'COST' | 'TIER1' | 'TIER2' | 'TIER3';

export interface TeamMemberRateOption {
  type:   BillingRateType;
  label:  string;
  /** null = ese nivel no está configurado en el perfil de costeo de esta persona para el año. */
  amount: number | null;
}

export interface TeamMemberRateOptions {
  year:           number;
  hasCostProfile: boolean;
  options:        TeamMemberRateOption[];
}

/** Las 4 tarifas seleccionables (Costo/Venta 1/2/3) para un miembro del equipo,
 *  con su monto en $ resuelto del perfil de costeo del año en curso. Rol CAE+. */
export function useTeamMemberRateOptions(auditId: string, memberId: string, enabled = true) {
  return useQuery<TeamMemberRateOptions>({
    queryKey: ['audit-team-rate-options', auditId, memberId],
    queryFn:  () => apiClient.get(`/audits/${auditId}/team/${memberId}/rate-options`),
    enabled:  enabled && !!auditId && !!memberId,
    retry:    false,
    staleTime: 15_000,
  });
}

export function useUpdateTeamMemberRate(auditId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ memberId, billingRateType }: { memberId: string; billingRateType: BillingRateType }) =>
      apiClient.patch(`/audits/${auditId}/team/${memberId}/rate`, { billingRateType }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['audits', auditId] });
      qc.invalidateQueries({ queryKey: ['audit-team-rate-options', auditId] });
    },
  });
}
