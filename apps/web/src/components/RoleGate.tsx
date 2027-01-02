'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { useUser } from '@/hooks/useUser';
import { missingRoleForPath, whoCan } from '@/lib/permissions';
import { roleLabel } from '@/lib/roles';

/** En vez de una pantalla llena de errores, dice de quién es y a quién pedirla. La barrera real es la API. */
export function RoleGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { user } = useUser();
  const needed = missingRoleForPath(user?.role, pathname);
  if (!needed) return <>{children}</>;
  return (
    <div className="min-h-full">
      <Header title="Pantalla reservada" />
      <div className="mx-auto max-w-xl px-6 py-20 text-center">
        <Lock className="mx-auto h-6 w-6 text-nc-muted" aria-hidden="true" />
        <h2 className="mt-3 font-nc-display text-2xl font-semibold text-nc-text">Esta pantalla la usa: {whoCan(needed)}</h2>
        <p className="mt-3 text-sm leading-relaxed text-nc-muted">
          Tu puesto es {roleLabel(user?.role)}. Si necesitas algo de aquí, pídeselo a tu gerente; si crees que deberías tener acceso, pide el cambio a tu administrador.
        </p>
        <Link href="/dashboard" className="mt-6 inline-block text-sm font-semibold text-nc-text underline underline-offset-2">Ir al tablero</Link>
      </div>
    </div>
  );
}
