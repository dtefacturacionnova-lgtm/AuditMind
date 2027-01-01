'use client';

import { useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';

// ─── Types (espejo de apps/api/.../field-evidence, ver EVD-04..09) ───────────

export type FieldEvidenceKind = 'TEXT_NOTE' | 'AUDIO_NOTE' | 'INTERVIEW_AUDIO' | 'ANNOTATED_PHOTO' | 'SHORT_VIDEO' | 'PDF_DOCUMENT';
export type FieldEvidenceStatus = 'UPLOADED' | 'TRANSCRIBING' | 'EXTRACTING' | 'READY' | 'FAILED';
export type EvidenceFindingDisposition = 'PENDING' | 'ACCEPTED' | 'DISCARDED' | 'PROMOTED';

export interface ReferenciaExpediente {
  code: string;
  section_key?: string;
  motivo: string;
}

export interface FieldEvidenceFinding {
  id: string;
  evidenceId: string;
  tipo: string;
  descripcion: string;
  citaTextual: string;
  fuenteRef: string | null;
  nivelRiesgo: string;
  justificacion: string | null;
  validadaCita: boolean;
  referenciasExpediente: ReferenciaExpediente[] | null;
  disposition: EvidenceFindingDisposition;
  reviewedById: string | null;
  reviewedAt: string | null;
  targetSectionKey: string | null;
  promotedToPaperId: string | null;
  createdAt: string;
}

export interface FieldEvidenceTranscript {
  texto: string;
  segmentos: { inicio: number; fin: number; texto: string; hablante?: string | null; no_speech_prob?: number; avg_logprob?: number }[];
  idioma: string;
  duracion_seg: number;
  modelo: string;
  processing_ms: number;
}

export interface FieldEvidenceExtraccion {
  resumen_ejecutivo: string;
  temas: string[];
  entidades_mencionadas: { nombre: string; tipo: string }[];
  // Fase 2a — presentes solo en extracciones posteriores al cambio; evidencia
  // vieja puede no tenerlos (ver useReprocessGraph).
  entidades_estructuradas?: { nombre: string; tipo: string; cita_textual: string }[];
  relaciones?: { entidad_origen: string; entidad_destino: string; tipo: string; cita_textual: string; confianza: number }[];
}

export interface FieldEvidence {
  id: string;
  auditId: string;
  paperId: string;
  sectionKey: string;
  kind: FieldEvidenceKind;
  status: FieldEvidenceStatus;
  filename: string | null;
  mimeType: string | null;
  size: number;
  sha256: string;
  textoOriginal: string | null;
  capturedById: string;
  capturedByName: string;
  capturedAt: string;
  uploadedAt: string;
  consentimiento: boolean;
  lugar: string | null;
  descripcion: string | null;
  anotaciones: AnotacionFoto[] | null;
  transcript: FieldEvidenceTranscript | null;
  extraccionRaw: FieldEvidenceExtraccion | null;
  calidadBaja: boolean;
  calidadMotivo: string | null;
  errorMsg: string | null;
  processingMs: number | null;
  modeloTranscripcion: string | null;
  modeloLlm: string | null;
  createdAt: string;
  updatedAt: string;
  findings: FieldEvidenceFinding[];
}

export interface AnotacionFoto {
  tipo: 'circulo' | 'flecha' | 'texto';
  x: number; y: number;
  x2?: number; y2?: number;
  radio?: number;
  nota?: string;
}

export interface CrearEvidenciaInput {
  kind: 'TEXT_NOTE' | 'AUDIO_NOTE' | 'INTERVIEW_AUDIO' | 'ANNOTATED_PHOTO' | 'SHORT_VIDEO' | 'PDF_DOCUMENT';
  sectionKey: string;
  capturedAt: string; // ISO
  consentimiento?: boolean; // obligatorio true para INTERVIEW_AUDIO — validado también en backend
  lugar?: string;
  descripcion?: string;
  texto?: string;         // obligatorio para TEXT_NOTE
  file?: File | Blob;     // obligatorio para AUDIO_NOTE / INTERVIEW_AUDIO / ANNOTATED_PHOTO / SHORT_VIDEO
  fileName?: string;      // nombre de archivo para el Blob grabado (MediaRecorder no trae uno)
  anotaciones?: AnotacionFoto[]; // ANNOTATED_PHOTO
}

const PROCESANDO: FieldEvidenceStatus[] = ['UPLOADED', 'TRANSCRIBING', 'EXTRACTING'];

// ─── Queries ──────────────────────────────────────────────────────────────────

export function useFieldEvidenceList(paperId: string, enabled = true) {
  const qc = useQueryClient();
  const list = useQuery<FieldEvidence[]>({
    queryKey: ['field-evidence', paperId],
    queryFn: () => apiClient.get<FieldEvidence[]>(`/working-papers/${paperId}/evidence`),
    enabled: enabled && Boolean(paperId),
  });
  // Mientras haya algo en proceso se consulta solo el estado; la lista completa se vuelve a pedir cuando alguno cambia.
  const enProceso = list.data?.some(e => PROCESANDO.includes(e.status)) ?? false;
  const estados = useQuery<Pick<FieldEvidence, 'id' | 'status'>[]>({
    queryKey: ['field-evidence-status', paperId],
    queryFn: () => apiClient.get<Pick<FieldEvidence, 'id' | 'status'>[]>(`/working-papers/${paperId}/evidence/status`),
    enabled: enabled && enProceso,
    refetchInterval: enProceso ? 3000 : false,
    gcTime: 0,
  });
  const cambio = estados.data?.some(s => list.data?.find(e => e.id === s.id)?.status !== s.status) ?? false;
  useEffect(() => {
    if (cambio) void qc.invalidateQueries({ queryKey: ['field-evidence', paperId] });
  }, [cambio, estados.dataUpdatedAt, paperId, qc]);
  return list;
}

// ─── Mutations ────────────────────────────────────────────────────────────────

export function useCreateFieldEvidence(paperId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CrearEvidenciaInput) => {
      const formData = new FormData();
      formData.append('kind', input.kind);
      formData.append('sectionKey', input.sectionKey);
      formData.append('capturedAt', input.capturedAt);
      if (input.consentimiento !== undefined) formData.append('consentimiento', String(input.consentimiento));
      if (input.anotaciones) formData.append('anotaciones', JSON.stringify(input.anotaciones));
      if (input.lugar) formData.append('lugar', input.lugar);
      if (input.descripcion) formData.append('descripcion', input.descripcion);
      if (input.texto) formData.append('texto', input.texto);
      if (input.file) formData.append('file', input.file, input.fileName ?? 'nota_voz.webm');
      return apiClient.postForm<FieldEvidence>(`/working-papers/${paperId}/evidence`, formData);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['field-evidence', paperId] });
    },
  });
}

/** URL firmada de corta duración (5 min) para escuchar/ver o descargar el
 * archivo original — se pide bajo demanda (al hacer clic), nunca se cachea. */
export async function fetchFieldEvidenceMediaUrl(
  paperId: string,
  evidenceId: string,
  mode: 'view' | 'download',
): Promise<{ url: string; expiresIn: number }> {
  return apiClient.get(`/working-papers/${paperId}/evidence/${evidenceId}/media?mode=${mode}`);
}

export function useDeleteFieldEvidence(paperId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (evidenceId: string) =>
      apiClient.delete(`/working-papers/${paperId}/evidence/${evidenceId}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['field-evidence', paperId] });
    },
  });
}

export function useRetryFieldEvidence(paperId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (evidenceId: string) =>
      apiClient.post<FieldEvidence>(`/working-papers/${paperId}/evidence/${evidenceId}/retry`, {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['field-evidence', paperId] });
    },
  });
}

/** Fase 2a — reprocesa el grafo de una evidencia READY reutilizando la
 * extracción cacheada (extraccionRaw), sin volver a llamar a la IA. Distinto
 * de useRetryFieldEvidence (que reintenta TODO el pipeline desde FAILED). */
export function useReprocessGraph(paperId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (evidenceId: string) =>
      apiClient.post<{ ok: boolean; auditId: string }>(`/working-papers/${paperId}/evidence/${evidenceId}/reprocess-graph`, {}),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['field-evidence', paperId] });
      qc.invalidateQueries({ queryKey: ['audit', data.auditId, 'evidence-graph'] });
    },
  });
}

export function useAcceptFinding(paperId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ findingId, targetSectionKey }: { findingId: string; targetSectionKey?: string }) =>
      apiClient.post(`/working-papers/${paperId}/evidence/findings/${findingId}/accept`, { targetSectionKey }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['field-evidence', paperId] });
      qc.invalidateQueries({ queryKey: ['wp', paperId, 'sections'] });
    },
  });
}

export function useDiscardFinding(paperId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (findingId: string) =>
      apiClient.post(`/working-papers/${paperId}/evidence/findings/${findingId}/discard`, {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['field-evidence', paperId] });
    },
  });
}

export function usePromoteFinding(paperId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (findingId: string) =>
      apiClient.post(`/working-papers/${paperId}/evidence/findings/${findingId}/promote`, {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['field-evidence', paperId] });
    },
  });
}
