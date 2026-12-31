'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { apiClient } from '@/lib/api-client';

interface PendingData {
  total: number;
  items: { key: string; urgency: 1 | 2 | 3; title: string; detail: string; href: string }[];
  progress?: { done: number; total: number };
}

const PUNTO = { 1: 'bg-red-500', 2: 'bg-amber-500', 3: 'bg-gray-300' } as const;

/** «Me toca a mí» en el tablero y «Siguiente paso» en el encargo: el mismo motor de pendientes. Sugiere y enlaza; no impide nada. */
export function PendingList({ auditId }: { auditId?: string }) {
  const [todos, setTodos] = useState(false);
  const { data, isError, refetch } = useQuery<PendingData>({
    queryKey: ['pending', auditId ?? 'mine'],
    queryFn: () => apiClient.get(`/dashboard/pending${auditId ? `?auditId=${auditId}` : ''}`),
    staleTime: 30_000,
  });

  if (isError) {
    return (
      <p className="text-sm text-gray-500">
        No se pudieron cargar los pendientes. <button onClick={() => void refetch()} className="text-blue-600 hover:underline">Reintentar</button>
      </p>
    );
  }
  if (!data) return null;

  const visibles = todos ? data.items : data.items.slice(0, auditId ? 3 : 6);
  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-4">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold text-gray-800">{auditId ? 'Siguiente paso' : 'Me toca a mí'}</h3>
        {data.progress && data.progress.total > 0 && (
          <span className="text-xs text-gray-500">{data.progress.done} de {data.progress.total} papeles aprobados</span>
        )}
      </div>
      {data.items.length === 0 ? (
        <p className="text-sm text-gray-500">Sin pendientes detectados por estas reglas.</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {visibles.map((p) => (
            <li key={p.key}>
              <Link href={p.href} className="flex items-center gap-3 py-2 hover:bg-gray-50">
                <span className={`h-2 w-2 shrink-0 rounded-full ${PUNTO[p.urgency]}`} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-gray-800">{p.title}</span>
                  <span className="block truncate text-xs text-gray-400">{p.detail}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-gray-300" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data.items.length > visibles.length && (
        <button onClick={() => setTodos(true)} className="mt-2 text-xs font-medium text-blue-600 hover:underline">
          Ver todos ({data.total})
        </button>
      )}
    </section>
  );
}
