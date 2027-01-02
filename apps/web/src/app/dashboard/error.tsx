'use client';

import Link from 'next/link';
import { ERROR_ACTION_CLASS } from '@/components/brand/ErrorScreen';

/** Error en una pantalla del panel: el menú sigue en su sitio, así que se puede ir a otra parte. No muestra el detalle del error. */
export default function DashboardError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 px-4 py-24 text-center">
      <h1 className="font-nc-display text-2xl font-semibold leading-tight text-nc-text">Esta pantalla no se pudo mostrar</h1>
      <p className="max-w-md text-sm text-nc-muted">
        El resto del sistema sigue funcionando. Vuelve a intentarlo; si sigue igual, recarga la página o avisa a tu administrador.
      </p>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-4">
        <button type="button" onClick={reset} className={ERROR_ACTION_CLASS}>Reintentar</button>
        <button type="button" onClick={() => window.location.reload()} className="text-sm font-medium text-nc-text underline underline-offset-2">Recargar la página</button>
        <Link href="/dashboard" className="text-sm font-medium text-nc-text underline underline-offset-2">Ir al tablero</Link>
      </div>
    </div>
  );
}
