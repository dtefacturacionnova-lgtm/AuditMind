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
  /** F2: el ítem al que pertenece el mensaje; null/ausente = conversación general del paquete. */
  itemId?: string | null;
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
  /** F2: el ítem del que es el archivo; null/ausente = adjunto de la conversación general. */
  itemId?: string | null;
  /** F2: ronda de entrega del ítem (0 = primera; sube con cada «necesita ajustes»). */
  round?: number;
}

// ─── Paquetes e ítems (fase F2: docs/requerimientos-f2-diseno.md §4.3, §6.2) ─────
/** Estado de un ítem. El del paquete (`PbcStatus`) se DERIVA de los de sus ítems en el servidor. */
export type PbcItemStatus = 'PENDING' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED' | 'OVERDUE' | 'NOT_APPLICABLE';
export type PbcItemPriority = 'HIGH' | 'MEDIUM' | 'LOW';
export type PbcReviewDecision = 'ACCEPT' | 'REJECT' | 'NOT_APPLICABLE' | 'REOPEN';

/** Un requerimiento del paquete tal como lo ve el equipo (`ItemView` de la API). */
export interface PbcItemView {
  id: string;
  position: number;
  code: string | null;
  section: string | null;
  title: string;
  description: string;
  priority: PbcItemPriority;
  /** Día límite a las 00:00 UTC (se compara con el día de El Salvador). */
  dueDate: string;
  status: PbcItemStatus;
  /** MANUAL | TEMPLATE | IMPORT | LEGACY */
  origin: string;
  submittedAt: string | null;
  acceptedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: { id: string; name: string } | null;
  rejectionReason: string | null;
  rejectionCount: number;
  notApplicableReason: string | null;
  fileCount: number;
  messageCount: number;
}

/** Avance del paquete (`packageProgress` de la API). Solo lo ACEPTADO cuenta como hecho; «recibido» incluye lo entregado sin revisar. */
export interface PbcProgress {
  total: number;
  applicable: number;
  accepted: number;
  received: number;
  awaitingClient: number;
  toReview: number;
  overdue: number;
  dueThisWeek: number;
  percentAccepted: number | null;
  percentReceived: number | null;
}

/** Vista previa de una carga por Excel (`ImportPreview` de la API). No guarda nada: aplicar la carga es `POST /pbc/:id/items` con `origin: 'IMPORT'`. */
export interface PbcImportRow {
  /** Número de fila de Excel (la 1 son los encabezados). */
  rowNumber: number;
  /** null si la fila tiene errores. */
  item: PbcItemInput | null;
  errors: string[];
  warnings: string[];
}
export interface PbcImportPreview {
  sheet: string;
  /** Si no está vacío, `rows` viene vacío y no hay nada que importar. */
  fileErrors: string[];
  warnings: string[];
  rows: PbcImportRow[];
  summary: { total: number; valid: number; invalid: number; remainingCapacity: number };
}

/** Una línea de la bitácora del paquete. */
export interface PbcPackageEvent {
  id: string;
  packageId: string;
  seq: number;
  itemId: string | null;
  type: string;
  actorKind: 'TEAM' | 'CLIENT' | 'SYSTEM';
  actorUserId: string | null;
  actorEmail: string | null;
  detail: Record<string, unknown> | null;
  at: string;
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
  /** F2: avance y fecha más próxima de lo que espera al auditado (listados y detalle). */
  progress?: PbcProgress;
  nextDue?: string | null;
  /** F2: el auditado pulsó «Terminé este paquete» (se borra al rechazar, reabrir o agregar ítems). */
  clientDoneAt?: string | null;
  /** F2: 0 = creado antes de F2 (un solo ítem «heredado»); 1 = creado con paquetes e ítems. */
  formatVersion?: number;
  clientNoticesEnabled?: boolean;
  inviteSentAt?: string | null;
  messages?: PbcMessage[];
  /** Archivos reales entregados por el portal. `fileUrls` y `attachmentUrls` son solo nombres de antes de que el portal subiera archivos. */
  files?: PbcFileInfo[];
  _count?: { messages: number };
}

/** F2: `byStatus` y `overdue` son de ÍTEMS; `packages.byStatus` cuenta paquetes. */
export interface PbcStats {
  byStatus: { status: PbcStatus | PbcItemStatus; _count: { id: number } }[];
  overdue: number;
  packages?: { byStatus: { status: PbcStatus; _count: { id: number } }[] };
}

/** Un requerimiento a crear (a mano, desde Excel o al crear el paquete). */
export interface PbcItemInput {
  title: string;
  description?: string;
  section?: string;
  code?: string;
  priority?: PbcItemPriority;
  /** AAAA-MM-DD. Sin fecha = la fecha general del paquete. */
  dueDate?: string;
}

/** Detalle del paquete para el equipo (`PackageDetail` de la API). */
export interface PbcPackageDetail extends PbcRequest {
  items: PbcItemView[];
  progress: PbcProgress;
  nextDue: string | null;
  portalLock: { permanent: boolean; until: string | null } | null;
  portalTokenExpiresAt?: string | null;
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
  /** F2: ítems del paquete. Sin `items` ni `templateId` el paquete nace con UN ítem (el pedido del formulario); `[]` = paquete vacío. */
  items?: PbcItemInput[];
  /** F2: plantilla activa de la organización de la que se copian los ítems. */
  templateId?: string;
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
  search?: string;
}) {
  return useQuery<{ data: PbcRequest[]; meta: { total: number; page: number; totalPages: number; counts?: Record<string, number> } }>({
    queryKey: ['pbc', 'org', filters],
    placeholderData: (previous) => previous,
    queryFn: () => {
      const params = new URLSearchParams();
      if (filters?.status) params.set('status', filters.status);
      if (filters?.page)   params.set('page',   String(filters.page));
      if (filters?.limit)  params.set('limit',  String(filters.limit));
      if (filters?.search) params.set('search', filters.search);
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
  return useQuery<PbcPackageDetail>({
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
    mutationFn: (data: CreatePbcData) =>
      apiClient.post<PbcRequest & { items?: PbcItemView[]; inviteSent?: boolean }>('/pbc', data),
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
// Etiquetas de estado de los ÍTEMS: una sola tabla (vive en lib/pbc/items.ts para poder probarla sin React).
export { PBC_ITEM_STATUS_CONFIG } from '@/lib/pbc/items';

export const PBC_STATUS_CONFIG: Record<PbcStatus, { label: string; color: string; bg: string; dot: string }> = {
  PENDING:   { label: 'Pendiente',  color: 'text-amber-700',   bg: 'bg-amber-50 border-amber-200',    dot: 'bg-amber-400' },
  SUBMITTED: { label: 'Enviada',    color: 'text-blue-700',    bg: 'bg-blue-50 border-blue-200',      dot: 'bg-blue-500' },
  ACCEPTED:  { label: 'Aceptada',   color: 'text-emerald-700', bg: 'bg-emerald-50 border-emerald-200', dot: 'bg-emerald-500' },
  REJECTED:  { label: 'Rechazada',  color: 'text-red-700',     bg: 'bg-red-50 border-red-200',        dot: 'bg-red-500' },
  OVERDUE:   { label: 'Vencida',    color: 'text-red-700',     bg: 'bg-red-50 border-red-200',        dot: 'bg-red-600' },
};
