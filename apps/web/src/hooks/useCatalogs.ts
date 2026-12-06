'use client';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';

export interface EntityTypeConfig {
  id: string;
  value: string;
  label: string;
  icon: string;
  color: string;
  sortOrder: number;
  active: boolean;
}

export interface ProcessCategoryConfig {
  id: string;
  code: string;
  name: string;
  type: string;
  sortOrder: number;
  active: boolean;
}

// ─── Entity Types ─────────────────────────────────────────────────────────────

export function useEntityTypeConfigs() {
  return useQuery<EntityTypeConfig[]>({
    queryKey: ['catalog-entity-types'],
    queryFn: () => apiClient.get('/catalogs/entity-types'),
  });
}

export function useCreateEntityType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { value: string; label: string; icon?: string; color?: string; sortOrder?: number }) =>
      apiClient.post('/catalogs/entity-types', data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['catalog-entity-types'] }),
  });
}

export function useUpdateEntityType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<EntityTypeConfig> }) =>
      apiClient.patch(`/catalogs/entity-types/${id}`, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['catalog-entity-types'] }),
  });
}

export function useDeleteEntityType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.delete(`/catalogs/entity-types/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['catalog-entity-types'] }),
  });
}

// ─── Process Categories ───────────────────────────────────────────────────────

export function useProcessCategoryConfigs() {
  return useQuery<ProcessCategoryConfig[]>({
    queryKey: ['catalog-process-categories'],
    queryFn: () => apiClient.get('/catalogs/process-categories'),
  });
}

export function useCreateProcessCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { code: string; name: string; type?: string; sortOrder?: number }) =>
      apiClient.post('/catalogs/process-categories', data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['catalog-process-categories'] }),
  });
}

export function useUpdateProcessCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<ProcessCategoryConfig> }) =>
      apiClient.patch(`/catalogs/process-categories/${id}`, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['catalog-process-categories'] }),
  });
}

export function useDeleteProcessCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.delete(`/catalogs/process-categories/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['catalog-process-categories'] }),
  });
}

// ─── Cargos y centros de costo ────────────────────────────────────────────────
// Etiquetas y agrupación: el cargo y el centro de costo NO cambian ninguna fórmula de costeo. Se asignan a la persona (vigente) y a
// cada perfil de costeo anual, y los reportes de horas y costos se pueden agrupar por ellos.

export interface JobPositionConfig {
  id: string;
  name: string;
  sortOrder: number;
  active: boolean;
  /** Personas que lo tienen asignado hoy. */
  _count?: { users: number };
}

export interface CostCenterConfig {
  id: string;
  code: string;
  name: string;
  sortOrder: number;
  active: boolean;
  _count?: { users: number };
}

/** `all` trae también los desactivados (pantalla de catálogos); sin `all` solo los activos (selectores). */
export function useJobPositions(all = false) {
  return useQuery<JobPositionConfig[]>({
    queryKey: ['catalog-job-positions', all],
    queryFn: () => apiClient.get(`/catalogs/job-positions${all ? '?all=true' : ''}`),
    staleTime: 30_000,
  });
}

export function useCostCenters(all = false) {
  return useQuery<CostCenterConfig[]>({
    queryKey: ['catalog-cost-centers', all],
    queryFn: () => apiClient.get(`/catalogs/cost-centers${all ? '?all=true' : ''}`),
    staleTime: 30_000,
  });
}

function useInvalidateStaffCatalogs() {
  const qc = useQueryClient();
  return (kind: 'job-positions' | 'cost-centers') => {
    qc.invalidateQueries({ queryKey: [`catalog-${kind}`] });
    // Los listados de personas y perfiles muestran el nombre del cargo/centro: se refrescan junto con el catálogo.
    qc.invalidateQueries({ queryKey: ['users'] });
    qc.invalidateQueries({ queryKey: ['org-users-list'] });
  };
}

export function useCreateJobPosition() {
  const done = useInvalidateStaffCatalogs();
  return useMutation({
    mutationFn: (data: { name: string; sortOrder?: number }) => apiClient.post('/catalogs/job-positions', data),
    onSuccess: () => done('job-positions'),
  });
}

export function useUpdateJobPosition() {
  const done = useInvalidateStaffCatalogs();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<Pick<JobPositionConfig, 'name' | 'sortOrder' | 'active'>> }) =>
      apiClient.patch(`/catalogs/job-positions/${id}`, data),
    onSuccess: () => done('job-positions'),
  });
}

export function useDeleteJobPosition() {
  const done = useInvalidateStaffCatalogs();
  return useMutation({
    mutationFn: (id: string) => apiClient.delete(`/catalogs/job-positions/${id}`),
    onSuccess: () => done('job-positions'),
  });
}

export function useCreateCostCenter() {
  const done = useInvalidateStaffCatalogs();
  return useMutation({
    mutationFn: (data: { code: string; name: string; sortOrder?: number }) => apiClient.post('/catalogs/cost-centers', data),
    onSuccess: () => done('cost-centers'),
  });
}

export function useUpdateCostCenter() {
  const done = useInvalidateStaffCatalogs();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<Pick<CostCenterConfig, 'code' | 'name' | 'sortOrder' | 'active'>> }) =>
      apiClient.patch(`/catalogs/cost-centers/${id}`, data),
    onSuccess: () => done('cost-centers'),
  });
}

export function useDeleteCostCenter() {
  const done = useInvalidateStaffCatalogs();
  return useMutation({
    mutationFn: (id: string) => apiClient.delete(`/catalogs/cost-centers/${id}`),
    onSuccess: () => done('cost-centers'),
  });
}

/** Cargo y centro de costo VIGENTES de una persona. `null` los quita; omitir un campo lo deja como está. */
export function useUpdateUserAssignment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string; jobPositionId?: string | null; costCenterId?: string | null }) =>
      apiClient.patch(`/users/${id}/assignment`, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['org-users-list'] });
      qc.invalidateQueries({ queryKey: ['catalog-job-positions'] });
      qc.invalidateQueries({ queryKey: ['catalog-cost-centers'] });
    },
  });
}
