'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import type { TemplateItemData, TemplateItemPayload, TemplateMatch } from '@/lib/pbc/templates';

/**
 * Plantillas de requerimientos de la organización (fase F2; docs/requerimientos-f2-diseno.md §6.3). Rutas de `pbc-templates.controller.ts`.
 * Leer: Auditor. Escribir: Gerente de Auditoría o más. No hay plantillas «de sistema»: cada despacho carga las suyas.
 */

export interface PbcTemplateSummary {
  id: string;
  name: string;
  description: string | null;
  /** Vacío = sirve para cualquier tipo de auditoría. */
  auditTypes: string[];
  /** Vacío = cualquier subtipo. */
  subtypes: string[];
  active: boolean;
  createdAt: string;
  updatedAt: string;
  itemCount: number;
  /** Qué tan bien calza con el tipo y subtipo pedidos en la consulta. */
  matches: TemplateMatch;
}

export interface PbcTemplateDetail extends Omit<PbcTemplateSummary, 'matches'> {
  items: (TemplateItemData & { position: number })[];
}

export interface PbcTemplateFilters {
  auditType?: string;
  subtype?: string;
  /** Para la pantalla de administración: incluye las desactivadas. */
  includeInactive?: boolean;
}

export interface PbcTemplateMeta {
  name?: string;
  description?: string | null;
  auditTypes?: string[];
  subtypes?: string[];
  active?: boolean;
}

export function usePbcTemplates(filters: PbcTemplateFilters = {}, enabled = true) {
  const params = new URLSearchParams();
  if (filters.auditType) params.set('auditType', filters.auditType);
  if (filters.subtype) params.set('subtype', filters.subtype);
  if (filters.includeInactive) params.set('includeInactive', 'true');
  const qs = params.toString();
  return useQuery<PbcTemplateSummary[]>({
    queryKey: ['pbc-templates', 'list', filters.auditType ?? '', filters.subtype ?? '', !!filters.includeInactive],
    queryFn: () => apiClient.get(`/pbc-templates${qs ? `?${qs}` : ''}`),
    enabled,
    staleTime: 30_000,
  });
}

export function usePbcTemplate(id: string) {
  return useQuery<PbcTemplateDetail>({
    queryKey: ['pbc-templates', 'one', id],
    queryFn: () => apiClient.get(`/pbc-templates/${id}`),
    enabled: !!id,
    staleTime: 10_000,
  });
}

function useInvalidateTemplates() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['pbc-templates'] });
}

export interface CreatePbcTemplateData extends PbcTemplateMeta {
  name: string;
  items?: TemplateItemPayload[];
}

export function useCreatePbcTemplate() {
  const invalidate = useInvalidateTemplates();
  return useMutation({
    mutationFn: (data: CreatePbcTemplateData) => apiClient.post<PbcTemplateDetail>('/pbc-templates', data),
    onSuccess: () => invalidate(),
  });
}

export function useUpdatePbcTemplate(id: string) {
  const invalidate = useInvalidateTemplates();
  return useMutation({
    mutationFn: (data: PbcTemplateMeta) => apiClient.patch<PbcTemplateDetail>(`/pbc-templates/${id}`, data),
    onSuccess: () => invalidate(),
  });
}

/** Activar o desactivar desde la lista (sin abrir el editor). */
export function useTogglePbcTemplate() {
  const invalidate = useInvalidateTemplates();
  return useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) => apiClient.patch<PbcTemplateDetail>(`/pbc-templates/${id}`, { active }),
    onSuccess: () => invalidate(),
  });
}

/** Reemplaza la lista completa de ítems en una transacción: los que no vienen se borran; el orden de la lista es el orden de la plantilla. */
export function useReplacePbcTemplateItems(id: string) {
  const invalidate = useInvalidateTemplates();
  return useMutation({
    mutationFn: (items: TemplateItemPayload[]) => apiClient.put<PbcTemplateDetail>(`/pbc-templates/${id}/items`, { items }),
    onSuccess: () => invalidate(),
  });
}

export function useDuplicatePbcTemplate() {
  const invalidate = useInvalidateTemplates();
  return useMutation({
    mutationFn: (id: string) => apiClient.post<PbcTemplateDetail>(`/pbc-templates/${id}/duplicate`, {}),
    onSuccess: () => invalidate(),
  });
}

export function useDeletePbcTemplate() {
  const invalidate = useInvalidateTemplates();
  return useMutation({
    mutationFn: (id: string) => apiClient.delete<{ deleted: true }>(`/pbc-templates/${id}`),
    onSuccess: () => invalidate(),
  });
}

/** «Guardar como plantilla» los ítems de un paquete que el usuario ve. Nace sin tipos de auditoría (sirve para cualquiera). */
export function useCreatePbcTemplateFromPackage() {
  const invalidate = useInvalidateTemplates();
  return useMutation({
    mutationFn: ({ packageId, name }: { packageId: string; name: string }) =>
      apiClient.post<PbcTemplateDetail>(`/pbc-templates/from-package/${packageId}`, { name }),
    onSuccess: () => invalidate(),
  });
}

/** Descarga la plantilla en Excel (mismos encabezados que la carga, más «Plazo (días)»). */
export function downloadPbcTemplateExport(id: string, name: string): Promise<void> {
  const slug = name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'plantilla';
  return apiClient.downloadFile(`/pbc-templates/${id}/export`, `Plantilla_${slug}.xlsx`);
}
