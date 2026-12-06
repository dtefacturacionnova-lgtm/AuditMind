'use client';

import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { useRetryScaffold, type ScaffoldStatus } from '@/hooks/useAudits';

interface Props {
  auditId: string;
  status?: ScaffoldStatus | null;
  error?: string | null;
  /** Solo el gerente de auditoría o superior puede reintentar (el API lo exige igual). */
  canRetry: boolean;
  /** `compact`: una línea, para la tarjeta del encargo. */
  compact?: boolean;
}

/**
 * Aviso del armado del expediente (papeles y carpetas de la auditoría). Al aprobar un encargo el armado corre en segundo plano:
 * si falla, el expediente queda incompleto y antes nadie se enteraba. No muestra nada cuando el armado está OK.
 */
export function ScaffoldStatusBanner({ auditId, status, error, canRetry, compact }: Props) {
  const retry = useRetryScaffold();
  if (!status || status === 'OK') return null;

  const pending = status === 'PENDING' || retry.isPending;
  const retryError = retry.error instanceof Error ? retry.error.message : null;
  const result = retry.data;
  // Tras reintentar, el API devuelve el resultado al instante; la pantalla se refresca sola con la invalidación.
  const stillFailed = result?.scaffoldStatus === 'FAILED';
  const detail = stillFailed ? result?.scaffoldError : error;

  const button = canRetry && !pending && (
    <button
      type="button"
      onClick={() => retry.mutate(auditId)}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-amber-800 text-xs font-medium hover:bg-amber-100"
    >
      <RefreshCw className="h-3.5 w-3.5" /> Reintentar armado del expediente
    </button>
  );

  if (pending) {
    return (
      <div role="status" className="flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Armando el expediente (papeles y carpetas)… Si tarda más de unos minutos, recargue la página.
      </div>
    );
  }

  return (
    <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
      <div className={`flex ${compact ? 'items-center' : 'items-start'} gap-2 flex-wrap`}>
        <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5 text-amber-600" />
        <div className="flex-1 min-w-0">
          <p className="text-xs font-semibold">El expediente de esta auditoría no se armó completo.</p>
          {!compact && (
            <p className="text-xs mt-0.5">
              Faltan papeles de trabajo o carpetas. Reintentar es seguro: no duplica lo que ya existe.
              {detail ? <> Detalle: <span className="font-mono break-words">{detail}</span></> : null}
            </p>
          )}
          {retryError && <p className="text-xs mt-0.5 text-red-700">{retryError}</p>}
          {!canRetry && <p className="text-xs mt-0.5">Pida a un gerente de auditoría que reintente el armado.</p>}
        </div>
        {button}
      </div>
    </div>
  );
}
