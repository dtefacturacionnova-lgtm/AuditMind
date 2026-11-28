'use client';

import { AlertTriangle } from 'lucide-react';

/**
 * Pantalla de error de las páginas públicas (`error.tsx` de /firmar, /verificar y /portal): un fallo inesperado del
 * navegador no debe dejar al tercero ante «Application error». No muestra el detalle del error ni ningún dato del enlace.
 */
export function PublicError({ reset }: { reset: () => void }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-nc-bg px-4 text-center" role="alert">
      <AlertTriangle className="h-12 w-12 text-nc-warning" aria-hidden="true" />
      <h1 className="font-nc-display text-lg font-semibold text-nc-text">Algo salió mal al mostrar esta página</h1>
      <p className="max-w-sm text-sm text-nc-muted">
        Vuelve a intentarlo. Si el problema sigue, abre de nuevo el enlace completo que te enviaron.
      </p>
      <button type="button" onClick={reset} className="rounded-nc border border-nc-accent bg-nc-accent px-4 py-2 text-sm font-semibold text-nc-on-accent hover:border-nc-accent-hover hover:bg-nc-accent-hover focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-nc-text">
        Reintentar
      </button>
    </div>
  );
}
