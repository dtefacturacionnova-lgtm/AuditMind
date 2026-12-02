'use client';

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import { exportFileName } from '@/lib/pbc/items';
import type {
  PbcImportPreview, PbcItemInput, PbcItemView, PbcMessage, PbcPackageDetail, PbcPackageEvent, PbcReviewDecision,
} from './usePbc';

/**
 * Paquetes e ítems del portal PBC para el equipo (fase F2; docs/requerimientos-f2-diseno.md §6.2). Las rutas son las de `apps/api/src/pbc/pbc.controller.ts`.
 * Toda escritura invalida lo del paquete (detalle, bitácora), los listados y las estadísticas: el estado del paquete lo DERIVA el servidor de sus ítems,
 * así que nunca se calcula ni se «adivina» aquí.
 */

/** Refresca todo lo que depende de un paquete: su detalle y bitácora, los listados y las estadísticas. */
export function invalidatePackage(qc: QueryClient, packageId: string): void {
  void qc.invalidateQueries({ queryKey: ['pbc', packageId] });
  void qc.invalidateQueries({ queryKey: ['pbc', 'org'] });
  void qc.invalidateQueries({ queryKey: ['pbc', 'audit'] });
  void qc.invalidateQueries({ queryKey: ['pbc', 'stats'] });
}

// ─── Consultas ────────────────────────────────────────────────────────────────
/** Bitácora del paquete (más reciente primero, máximo 500). `itemId` la limita a un ítem. */
export function usePbcEvents(packageId: string, itemId?: string, enabled = true) {
  return useQuery<PbcPackageEvent[]>({
    queryKey: ['pbc', packageId, 'events', itemId ?? 'all'],
    queryFn: () => apiClient.get(`/pbc/${packageId}/events${itemId ? `?itemId=${encodeURIComponent(itemId)}` : ''}`),
    enabled: enabled && !!packageId,
    staleTime: 10_000,
  });
}

// ─── Paquete ──────────────────────────────────────────────────────────────────
export interface UpdatePackageData {
  title?: string;
  description?: string;
  /** AAAA-MM-DD */
  dueDate?: string;
  /** Qué ítems reciben la fecha nueva: solo el paquete, los que tenían la fecha vieja (por omisión) o todos los no cerrados. */
  dueDateScope?: 'PACKAGE_ONLY' | 'ITEMS_WITH_OLD_DATE' | 'ALL_OPEN_ITEMS';
}

export function useUpdatePbcPackage(packageId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: UpdatePackageData) => apiClient.patch<PbcPackageDetail>(`/pbc/${packageId}`, data),
    onSuccess: (res) => { qc.setQueryData(['pbc', packageId], res); invalidatePackage(qc, packageId); },
  });
}

/** «Avisar al cliente»: reenvía el correo con el enlace. `sent: false` = no salió (apagado en el servidor o tope diario). */
export function useNotifyPbcClient(packageId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.post<{ sent: boolean }>(`/pbc/${packageId}/notify-client`, {}),
    onSuccess: () => invalidatePackage(qc, packageId),
  });
}

// ─── Ítems ────────────────────────────────────────────────────────────────────
export function useAddPbcItems(packageId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ items, origin }: { items: PbcItemInput[]; origin?: 'MANUAL' | 'IMPORT' }) =>
      apiClient.post<{ created: number; items: PbcItemView[] }>(`/pbc/${packageId}/items`, { items, origin }),
    onSuccess: () => invalidatePackage(qc, packageId),
  });
}

export function useApplyPbcTemplate(packageId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (templateId: string) => apiClient.post<{ created: number }>(`/pbc/${packageId}/apply-template`, { templateId }),
    onSuccess: () => invalidatePackage(qc, packageId),
  });
}

export function useUpdatePbcItem(packageId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, data }: { itemId: string; data: Partial<PbcItemInput> }) =>
      apiClient.patch<PbcItemView>(`/pbc/${packageId}/items/${itemId}`, data),
    onSuccess: () => invalidatePackage(qc, packageId),
  });
}

export function useDeletePbcItem(packageId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (itemId: string) => apiClient.delete<{ deleted: true }>(`/pbc/${packageId}/items/${itemId}`),
    onSuccess: () => invalidatePackage(qc, packageId),
  });
}

/** La lista trae TODOS los ids del paquete en el orden nuevo (el servidor rechaza una lista incompleta). */
export function useReorderPbcItems(packageId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (itemIds: string[]) => apiClient.put<{ ok: true }>(`/pbc/${packageId}/items/order`, { itemIds }),
    onSuccess: () => invalidatePackage(qc, packageId),
  });
}

export interface ReviewItemsData {
  itemIds: string[];
  decision: PbcReviewDecision;
  /** Obligatorio salvo al aceptar. */
  reason?: string;
  /** AAAA-MM-DD; solo al pedir ajustes. */
  newDueDate?: string;
}

/**
 * Aceptar, pedir ajustes, «no aplica» o reabrir uno o varios ítems. Todo o nada: si alguno no admite la decisión el servidor responde 409 con la lista
 * y nada cambia. Devuelve el detalle del paquete ya actualizado.
 */
export function useReviewPbcItems(packageId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: ReviewItemsData) => apiClient.post<PbcPackageDetail>(`/pbc/${packageId}/items/review`, data),
    onSuccess: (res) => { qc.setQueryData(['pbc', packageId], res); invalidatePackage(qc, packageId); },
    // Un 409 (otro revisó antes, el cliente entregó mientras tanto…) deja la pantalla vieja: se vuelve a leer para que el equipo vea lo real.
    onError: () => invalidatePackage(qc, packageId),
  });
}

/** Mensaje del equipo en el hilo de UN ítem (sin adjuntos). */
export function useAddPbcItemMessage(packageId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, content }: { itemId: string; content: string }) =>
      apiClient.post<PbcMessage>(`/pbc/${packageId}/items/${itemId}/messages`, { content }),
    onSuccess: () => invalidatePackage(qc, packageId),
  });
}

// ─── Excel ────────────────────────────────────────────────────────────────────
/** Vista previa de una carga por Excel: valida todo y NO guarda nada. Aplicarla es `useAddPbcItems` con `origin: 'IMPORT'` (el servidor valida de nuevo). */
export function usePreviewPbcImport(packageId: string) {
  return useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return apiClient.postForm<PbcImportPreview>(`/pbc/${packageId}/items/import/preview`, form);
    },
    gcTime: 0,
  });
}

/** Descarga los ítems del paquete en Excel. */
export function downloadPbcExport(packageId: string, title: string, now: Date = new Date()): Promise<void> {
  return apiClient.downloadFile(`/pbc/${packageId}/export`, exportFileName(title, now));
}

/** Descarga el formato vacío (encabezados e instrucciones) para llenar la lista y subirla. */
export function downloadPbcImportTemplate(): Promise<void> {
  return apiClient.downloadFile('/pbc/import-template', 'Formato_requerimientos.xlsx');
}
