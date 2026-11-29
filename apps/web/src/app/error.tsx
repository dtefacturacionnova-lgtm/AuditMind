'use client';

import { ERROR_ACTION_CLASS, ErrorScreen } from '@/components/brand/ErrorScreen';

/** Error inesperado de cualquier pantalla que no tenga su propio `error.tsx`. No muestra el detalle del error. */
export default function RootError({ reset }: { error: Error; reset: () => void }) {
  return (
    <ErrorScreen
      title="Algo salió mal"
      action={<button type="button" onClick={reset} className={ERROR_ACTION_CLASS}>Reintentar</button>}
    >
      Vuelve a intentarlo. Si el problema sigue, recarga la página o avisa a tu administrador.
    </ErrorScreen>
  );
}
