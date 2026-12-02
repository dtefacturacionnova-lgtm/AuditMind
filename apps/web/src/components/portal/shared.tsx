'use client';

import { AlarmClock, AlertTriangle, CircleCheck, CircleDot, Circle, Minus } from 'lucide-react';
import { ITEM_STATUS, type StatusTone } from '@/lib/portal/package';
import type { PortalItemStatus } from '@/lib/portal-api';

/** Piezas pequeñas compartidas por las tarjetas del portal del auditado. Solo presentación; colores SIEMPRE de los tokens `nc-*` (tema claro y oscuro). */

/** Todo campo de texto del portal: fondo y color propios del tema (sin ellos caían al gris del navegador en oscuro). */
export const PORTAL_TEXTAREA =
  'w-full border border-nc-line rounded-nc px-3 py-2.5 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-nc-accent bg-nc-panel text-nc-text placeholder:text-nc-muted';

export const TONE_TEXT: Record<StatusTone, string> = {
  muted: 'text-nc-muted', accent: 'text-nc-accent', success: 'text-nc-success', warning: 'text-nc-warning', danger: 'text-nc-danger',
};
const TONE_BORDER: Record<StatusTone, string> = {
  muted: 'border-nc-line', accent: 'border-nc-line-strong', success: 'border-nc-success', warning: 'border-nc-warning', danger: 'border-nc-danger',
};

const ICONS: Record<PortalItemStatus, typeof Circle> = {
  PENDING: Circle, SUBMITTED: CircleDot, ACCEPTED: CircleCheck, REJECTED: AlertTriangle, OVERDUE: AlarmClock, NOT_APPLICABLE: Minus,
};

/** Ícono del estado. Decorativo: el texto del estado siempre va al lado (no se depende del color ni del dibujo). */
export function StatusIcon({ status, className = 'w-5 h-5' }: { status: PortalItemStatus; className?: string }) {
  const Icon = ICONS[status];
  return <Icon className={`${className} shrink-0 ${TONE_TEXT[ITEM_STATUS[status].tone]}`} aria-hidden="true" />;
}

export function Badge({ tone, children }: { tone: StatusTone; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-[3px] border bg-nc-panel px-2 py-0.5 text-[11px] font-semibold ${TONE_BORDER[tone]} ${TONE_TEXT[tone]}`}>
      {children}
    </span>
  );
}

/** Texto libre del equipo o del auditado: SIEMPRE como texto (React lo escapa; los saltos de línea se conservan). Nunca HTML ni enlaces. */
export function PlainText({ children, className = '' }: { children: string; className?: string }) {
  return <p className={`whitespace-pre-wrap break-words ${className}`}>{children}</p>;
}
