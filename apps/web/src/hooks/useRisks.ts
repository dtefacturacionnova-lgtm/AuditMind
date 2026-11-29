import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { RISK_LEVELS, RiskLevel, SEM_FILL_CLASS, riskLevelFromScore } from '@/lib/brand/semaforo';
import { apiClient } from '@/lib/api-client';

// ─── Types ────────────────────────────────────────────────────────────────────

export type RiskTrend    = 'INCREASING' | 'STABLE' | 'DECREASING';
export type RiskCategory = 'estratégico' | 'operacional' | 'financiero' | 'TI' | 'compliance' | 'reputacional' | 'ESG';

export interface RiskRegister {
  id:             string;
  organizationId: string;
  auditEntityId?: string;
  title:          string;
  description:    string;
  category:       RiskCategory;
  probability:    number;  // 1-5
  impact:         number;  // 1-5
  inherentScore:  number;  // probability * impact (1-25)
  controlsScore:  number;  // 0-100 effectiveness
  residualScore:  number;  // inherent * (1 - controls/100)
  kris:           string[];
  trend:          RiskTrend;
  lastUpdated:    string;
  createdAt:      string;
  auditEntity?:   { id: string; name: string } | null;
}

export interface RiskStats {
  total:      number;
  critical:   number;  // residual >= 20
  high:       number;  // 15-19
  medium:     number;  // 8-14
  low:        number;  // < 8
  increasing: number;
}

export interface CreateRiskData {
  title:          string;
  description:    string;
  category:       RiskCategory;
  probability:    number;
  impact:         number;
  controlsScore:  number;
  auditEntityId?: string;
  trend?:         RiskTrend;
  kris?:          string[];
}

export interface UpdateRiskData extends Partial<CreateRiskData> {}

// ─── Color helpers ────────────────────────────────────────────────────────────

/** Color de un puntaje de riesgo: el semáforo del manual de marca (relleno + tinta oscura). Cortes en lib/brand/semaforo.ts: Bajo 1–4, Medio 5–9, Alto 10–19, Crítico 20 o más. */
export function getRiskColor(score: number): {
  bg: string; text: string; border: string; label: string; level: RiskLevel;
} {
  const level = riskLevelFromScore(score);
  const info = RISK_LEVELS[level];
  return { bg: SEM_FILL_CLASS[info.color].split(' ')[0], text: 'text-sem-ink', border: 'border-transparent', label: info.label, level };
}

export const RISK_CATEGORIES: RiskCategory[] = [
  'estratégico', 'operacional', 'financiero', 'TI', 'compliance', 'reputacional', 'ESG',
];

/** Las categorías se distinguen por su nombre: los colores del semáforo son solo para riesgo y estado, no para decorar (manual de marca, p. 8). */
const CATEGORY_TAG = 'border border-nc-line bg-nc-panel text-nc-text';
export const CATEGORY_COLORS: Record<RiskCategory, string> = {
  'estratégico': CATEGORY_TAG,
  'operacional': CATEGORY_TAG,
  'financiero': CATEGORY_TAG,
  'TI': CATEGORY_TAG,
  'compliance': CATEGORY_TAG,
  'reputacional': CATEGORY_TAG,
  'ESG': CATEGORY_TAG,
};

export const TREND_CONFIG: Record<RiskTrend, { icon: string; color: string; label: string }> = {
  INCREASING:  { icon: '↑', color: 'text-red-600',   label: 'Aumentando' },
  STABLE:      { icon: '→', color: 'text-amber-600',  label: 'Estable' },
  DECREASING:  { icon: '↓', color: 'text-green-600',  label: 'Disminuyendo' },
};

// ─── Hooks ────────────────────────────────────────────────────────────────────

export function useRisks(auditEntityId?: string) {
  return useQuery<RiskRegister[]>({
    queryKey: ['risks', auditEntityId ?? 'all'],
    queryFn:  () => apiClient.get(`/risks${auditEntityId ? `?auditEntityId=${auditEntityId}` : ''}`),
    staleTime: 30_000,
  });
}

export function useRisk(id: string) {
  return useQuery<RiskRegister>({
    queryKey: ['risks', id],
    queryFn:  () => apiClient.get(`/risks/${id}`),
    enabled:  !!id,
  });
}

export function useRiskStats() {
  return useQuery<RiskStats>({
    queryKey: ['risks', 'stats'],
    queryFn:  () => apiClient.get('/risks/stats'),
    staleTime: 30_000,
  });
}

export function useCreateRisk() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateRiskData) => apiClient.post<RiskRegister>('/risks', data),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['risks'] }); },
  });
}

export function useUpdateRisk(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: UpdateRiskData) => apiClient.patch<RiskRegister>(`/risks/${id}`, data),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['risks'] }); },
  });
}

export function useDeleteRisk() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.delete(`/risks/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['risks'] }); },
  });
}
