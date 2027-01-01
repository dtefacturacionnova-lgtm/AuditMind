'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { ApiError } from '@/lib/api-client';

const AUTO_HIDE_MS = 12_000;

/**
 * Aviso común de «no se pudo». Una acción cuyo error nadie atendió (`mutateAsync` sin `catch`) llega aquí como promesa rechazada; si la
 * pantalla ya lo muestra por su cuenta, no llega y no hay aviso doble. Los bloqueos del plan los muestra BillingNoticeHost.
 */
export function ErrorNoticeHost() {
  const [shown, setShown] = useState<ApiError | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const onRejection = (e: PromiseRejectionEvent) => {
      if (!(e.reason instanceof ApiError)) return;
      e.preventDefault();
      if (e.reason.code) return;
      setShown(e.reason);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setShown(null), AUTO_HIDE_MS);
    };
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('unhandledrejection', onRejection);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  if (!shown) return null;
  return (
    <div role="alert" className="fixed bottom-4 right-4 z-[70] w-[min(26rem,calc(100vw-2rem))] rounded-xl border border-red-300 bg-red-50 p-4 text-red-950 shadow-lg">
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-semibold">No se pudo completar la acción</p>
          <p className="mt-1 leading-relaxed break-words">{shown.message}</p>
          {shown.status === 401 && <Link href="/login" className="mt-2 inline-block font-semibold underline underline-offset-2">Iniciar sesión</Link>}
        </div>
        <button type="button" onClick={() => setShown(null)} aria-label="Cerrar aviso" className="rounded p-1 hover:bg-black/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-current">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
