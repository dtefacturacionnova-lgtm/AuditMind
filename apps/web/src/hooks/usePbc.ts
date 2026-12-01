'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import { portalApi } from '@/lib/portal-api';

// ─── Types ────────────────────────────────────────────────────────────────────
export type PbcStatus = 'PENDING' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED' | 'OVERDUE';

export interface PbcMessage {
  id: string;
  requestId: string;
  senderEmail: string;
  senderName: string;
  isAuditor: boolean;
  content: string;
  attachmentUrls: string[];
  createdAt: string;
}

/** Un archivo que el auditado entregó por el portal. Las huellas, el tipo y el correo solo los ve el equipo. */
export interface PbcFileInfo {
  id: string;
  originalName: string;
  sizeBytes: number;
  /** El mensaje al que se adjuntó; null mientras está pendiente de enviar. */
  messageId: string | null;
  /** Forma parte de la entrega («Enviar respuesta»). */
  submitted: boolean;
  createdAt: string;
  detectedType?: string;
  originalSha256?: string;
  safeSha256?: string;
  uploadedByEmail?: string | null;
}

export interface PbcRequest {
  id: string;
  auditId: string;
  organizationId: string;
  title: string;
  description: string;
  requestedToEmail: string;
  requestedToName?: string;
  dueDate: string;
  status: PbcStatus;
  fileUrls: string[];
  rejectionReason?: string;
  submittedAt?: string;
  acceptedAt?: string;
  createdById: string;
  createdAt: string;
  updatedAt: string;
  audit?: { id: string; title: string; startDate?: string; endDate?: string };
  messages?: PbcMessage[];
  /** Archivos reales entregados por el portal. `fileUrls` y `attachmentUrls` son solo nombres de antes de que el portal subiera archivos. */
  files?: PbcFileInfo[];
  _count?: { messages: number };
}

export interface PbcStats {
  byStatus: { status: PbcStatus; _count: { id: number } }[];
  overdue: number;
}

export interface CreatePbcData {
  auditId: string;
  title: string;
  description?: string;
  assignedToEmail: string;
  assignedToName?: string;
  dueDate: string;
  /** Enviar ahora al auditado el correo con el enlace del portal. */
  sendInvite?: boolean;
  /** El auditado recibe por correo las respuestas del equipo y los recordatorios de vencimiento (por defecto sí). */
  clientNoticesEnabled?: boolean;
}

// ─── Queries ──────────────────────────────────────────────────────────────────
/** ¿Están encendidos en el servidor los correos automáticos al auditado? Si no, la pantalla de nueva solicitud no promete recordatorios que no saldrán. */
export function usePbcNoticesStatus(enabled = true) {
  return useQuery<{ clientNoticesEnabled: boolean }>({
    queryKey: ['pbc', 'notices-status'],
    queryFn: () => apiClient.get('/pbc/notices-status'),
    staleTime: 5 * 60_000,
    enabled,
  });
}

export function usePbcRequestsForOrg(filters?: {
  status?: PbcStatus;
  page?: number;
  limit?: number;
}) {
  return useQuery<{ data: PbcRequest[]; meta: { total: number; page: number; totalPages: number } }>({
    queryKey: ['pbc', 'org', filters],
    queryFn: () => {
      const params = new URLSearchParams();
      if (filters?.status) params.set('status', filters.status);
      if (filters?.page)   params.set('page',   String(filters.page));
      if (filters?.limit)  params.set('limit',  String(filters.limit));
      const qs = params.toString();
      return apiClient.get(`/pbc/org${qs ? `?${qs}` : ''}`);
    },
    staleTime: 30_000,
  });
}

export function usePbcRequestsForAudit(auditId: string) {
  return useQuery<PbcRequest[]>({
    queryKey: ['pbc', 'audit', auditId],
    queryFn:  () => apiClient.get(`/pbc/by-audit/${auditId}`),
    enabled:  !!auditId,
    staleTime: 30_000,
  });
}

export function usePbcRequest(id: string) {
  return useQuery<PbcRequest>({
    queryKey: ['pbc', id],
    queryFn:  () => apiClient.get(`/pbc/${id}`),
    enabled:  !!id,
    staleTime: 15_000,
  });
}

export function usePbcStats(auditId: string) {
  return useQuery<PbcStats>({
    queryKey: ['pbc', 'stats', auditId],
    queryFn:  () => apiClient.get(`/pbc/stats/${auditId}`),
    enabled:  !!auditId,
    staleTime: 30_000,
  });
}

/**
 * Portal público — sin cuenta. El token del enlace (que llega en el #fragmento) viaja en la cabecera X-Portal-Token y, tras
 * verificar el código del correo, la sesión corta en X-Portal-Session. La clave de la caché NO lleva ninguno de los dos:
 * solo hay un enlace por página y no deben quedar en herramientas de depuración.
 */
export function usePortalRequest(token: string | null, session: string | null) {
  return useQuery<PbcRequest>({
    queryKey: ['portal'],
    queryFn:  () => portalApi.request<PbcRequest>(token as string, session as string),
    enabled:  !!token && !!session,
    staleTime: 15_000,
    retry: false,
  });
}

// ─── Mutations autenticadas ───────────────────────────────────────────────────
export function useCreatePbcRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreatePbcData) => apiClient.post<PbcRequest & { inviteSent?: boolean }>('/pbc', data),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['pbc', 'org'] });
      qc.invalidateQueries({ queryKey: ['pbc', 'audit', res.auditId] });
    },
  });
}

export function useAddAuditorMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, content, attachmentUrls }: { id: string; content: string; attachmentUrls?: string[] }) =>
      apiClient.post(`/pbc/${id}/message`, { content, attachmentUrls }),
    onSuccess: (_: unknown, vars: { id: string; content: string; attachmentUrls?: string[] }) => {
      qc.invalidateQueries({ queryKey: ['pbc', vars.id] });
    },
  });
}

export function useReviewPbc() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, notes }: { id: string; status: string; notes?: string }) =>
      apiClient.patch<PbcRequest>(`/pbc/${id}/review`, { status, notes }),
    onSuccess: (res: PbcRequest) => {
      qc.invalidateQueries({ queryKey: ['pbc', res.id] });
      qc.invalidateQueries({ queryKey: ['pbc', 'org'] });
      qc.invalidateQueries({ queryKey: ['pbc', 'audit', res.auditId] });
    },
  });
}

/** Rota el enlace del portal: el anterior deja de servir. Devuelve el enlace nuevo (el token no se guarda en claro). */
export function useRegenerateToken() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.post<PortalLink>(`/pbc/${id}/regenerate-token`, {}),
    onSuccess: (_: unknown, id: string) => {
      qc.invalidateQueries({ queryKey: ['pbc', id] });
      qc.invalidateQueries({ queryKey: ['pbc', 'org'] });
    },
    // El enlace en claro no debe quedarse en la caché de mutaciones.
    gcTime: 0,
  });
}

export interface PortalLink {
  id: string;
  portalUrl: string;
  portalTokenExpiresAt: string | null;
}

/**
 * Pide el enlace vigente del portal para copiarlo o abrirlo. El listado ya no trae el token: la API lo descifra al pedirlo
 * (solo el equipo auditor de la misma organización).
 */
export function usePortalLink() {
  return useMutation({
    mutationFn: (id: string) => apiClient.get<{ url: string; expiresAt: string | null }>(`/pbc/${id}/portal-link`),
    gcTime: 0,
  });
}

// ─── Mutations públicas del portal ────────────────────────────────────────────
export function useAddPortalMessage(token: string | null, session: string | null) {
  const qc = useQueryClient();
  return useMutation({
    // `fileIds`: archivos ya subidos con `useUploadPortalFile` y aún pendientes; pasan a colgar de este mensaje.
    mutationFn: ({ content, fileIds }: { content: string; fileIds?: string[] }) =>
      portalApi.post(token as string, session as string, '/message', { content, fileIds }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['portal'] });
    },
  });
}

export function useSubmitPortal(token: string | null, session: string | null) {
  const qc = useQueryClient();
  return useMutation({
    // Los archivos pendientes forman parte de la entrega por sí solos: no se nombran aquí.
    mutationFn: ({ auditeeNotes }: { auditeeNotes?: string }) =>
      portalApi.post<PbcRequest>(token as string, session as string, '/submit', { auditeeNotes }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['portal'] });
    },
  });
}

export function useUploadPortalFile(token: string | null, session: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => portalApi.uploadFile<PbcFileInfo>(token as string, session as string, file),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['portal'] }), // se espera a que la lista se actualice: el archivo no «parpadea»
  });
}

export function useRemovePortalFile(token: string | null, session: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => portalApi.removeFile<{ removed: boolean }>(token as string, session as string, id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['portal'] }), // se espera a que la lista se actualice: el archivo no «parpadea»
  });
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
export const PBC_STATUS_CONFIG: Record<PbcStatus, { label: string; color: string; bg: string; dot: string }> = {
  PENDING:   { label: 'Pendiente',  color: 'text-amber-700',   bg: 'bg-amber-50 border-amber-200',    dot: 'bg-amber-400' },
  SUBMITTED: { label: 'Enviada',    color: 'text-blue-700',    bg: 'bg-blue-50 border-blue-200',      dot: 'bg-blue-500' },
  ACCEPTED:  { label: 'Aceptada',   color: 'text-emerald-700', bg: 'bg-emerald-50 border-emerald-200', dot: 'bg-emerald-500' },
  REJECTED:  { label: 'Rechazada',  color: 'text-red-700',     bg: 'bg-red-50 border-red-200',        dot: 'bg-red-500' },
  OVERDUE:   { label: 'Vencida',    color: 'text-red-700',     bg: 'bg-red-50 border-red-200',        dot: 'bg-red-600' },
};
