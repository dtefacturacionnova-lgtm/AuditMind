import Link from 'next/link';
import type { ReactNode } from 'react';
import { Header } from './Header';

/** Opción del menú que todavía no tiene pantalla propia: se dice, y se ofrece lo que sí se puede hacer hoy. */
export function InPreparation({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-h-full">
      <Header title={title} />
      <div className="mx-auto max-w-xl px-6 py-20 text-center">
        <h2 className="font-nc-display text-2xl font-semibold text-nc-text">En preparación</h2>
        <p className="mt-3 text-sm leading-relaxed text-nc-muted">{children}</p>
        <Link href="/dashboard/audits" className="mt-6 inline-block text-sm font-semibold text-nc-text underline underline-offset-2">Ir a Proyectos de Auditoría</Link>
      </div>
    </div>
  );
}
