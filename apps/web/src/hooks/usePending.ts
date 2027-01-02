'use client';

import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import type { ReviewPaper } from '@/lib/review-queue';

export interface PendingData {
  total: number;
  items: { key: string; urgency: 1 | 2 | 3; title: string; detail: string; href: string }[];
  /** Papeles que esperan mi revisión, por encargo y código. */
  reviews: ReviewPaper[];
  progress?: { done: number; total: number };
}

/** Qué falta y a quién le toca; con `auditId`, lo de ese encargo. */
export function usePending(auditId?: string) {
  return useQuery<PendingData>({
    queryKey: ['pending', auditId ?? 'mine'],
    queryFn: () => apiClient.get(`/dashboard/pending${auditId ? `?auditId=${auditId}` : ''}`),
    staleTime: 30_000,
  });
}
