import { SessionExpiredLink } from '@/components/SessionExpiredLink';

/** Falló la carga: se dice, en vez de girar para siempre o decir «no hay nada» (y que alguien lo vuelva a crear). */
export function LoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-6 text-center">
      <p className="text-sm font-medium text-red-700">No se pudo cargar. Tus datos no se han borrado.</p>
      <p className="mt-1 text-xs text-red-600">{(error as Error)?.message}</p>
      {(error as { status?: number })?.status === 401 && <SessionExpiredLink className="mt-2 text-xs text-red-700" />}
      <button type="button" onClick={onRetry} className="mt-3 rounded-lg border border-red-200 bg-white px-4 py-1.5 text-sm text-red-700 hover:bg-red-100">
        Reintentar
      </button>
    </div>
  );
}
