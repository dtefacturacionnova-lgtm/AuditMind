'use client';

import { loginPathFromHere } from '@/lib/after-login';

/** Sesión vencida: se entra en otra pestaña, así lo que se estaba escribiendo en esta no se pierde. */
export function SessionExpiredLink({ className = '' }: { className?: string }) {
  return (
    <p className={className}>
      <a href={loginPathFromHere()} target="_blank" rel="noopener" className="font-semibold underline underline-offset-2">Iniciar sesión en otra pestaña</a>
      {' '}y vuelve aquí: lo que escribiste en esta pantalla sigue en su sitio.
    </p>
  );
}
