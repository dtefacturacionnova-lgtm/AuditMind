'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { usePending } from '@/hooks/usePending';
import { reviewStep } from '@/lib/review-queue';

/** Para quien revisa: cuántos papeles le faltan y el paso directo al siguiente, sin volver a la lista. */
export function ReviewChain({ paperId, auditId }: { paperId: string; auditId?: string }) {
  const { data } = usePending();
  const { position, total, next } = reviewStep(data?.reviews ?? [], paperId, auditId);
  if (total === 0 || (position === null && !next)) return null;
  return (
    <nav aria-label="Papeles por revisar" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-sm text-gray-700">
      <span>{position !== null ? `Papel ${position} de ${total} por revisar` : total === 1 ? 'Te queda 1 papel por revisar' : `Te quedan ${total} papeles por revisar`}</span>
      {next ? (
        <Link href={`/dashboard/working-papers/${next.id}`} title={next.auditTitle} className="flex min-w-0 items-center gap-1.5 font-medium text-blue-600 hover:underline">
          <span className="truncate">Siguiente por revisar: {next.code} {next.title}</span>
          <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
        </Link>
      ) : <span className="text-gray-500">Es el último</span>}
    </nav>
  );
}
