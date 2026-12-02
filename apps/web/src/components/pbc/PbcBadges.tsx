'use client';

import { cn } from '@/lib/utils';
import {
  PBC_STATUS_CONFIG, type PbcItemPriority, type PbcItemStatus, type PbcProgress, type PbcStatus,
} from '@/hooks/usePbc';
import {
  PBC_ITEM_STATUS_CONFIG, PBC_PRIORITY_CONFIG, listProgressLabel, progressBarPercent,
} from '@/lib/pbc/items';

const BADGE = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-[3px] border px-2 py-0.5 text-xs font-semibold';

/** Estado del PAQUETE (se deriva de sus ítems). El texto sale siempre de `PBC_STATUS_CONFIG`. */
export function PackageStatusBadge({ status }: { status: PbcStatus }) {
  const st = PBC_STATUS_CONFIG[status];
  return (
    <span className={cn(BADGE, st.bg, st.color)}>
      <span className={cn('h-1.5 w-1.5 rounded-full', st.dot)} aria-hidden="true" />
      {st.label}
    </span>
  );
}

/** Estado de un ÍTEM. El texto sale siempre de `PBC_ITEM_STATUS_CONFIG` (el color nunca va solo). */
export function ItemStatusBadge({ status }: { status: PbcItemStatus }) {
  const st = PBC_ITEM_STATUS_CONFIG[status];
  return (
    <span className={cn(BADGE, st.bg, st.color)}>
      <span className={cn('h-1.5 w-1.5 rounded-full', st.dot)} aria-hidden="true" />
      {st.label}
    </span>
  );
}

export function PriorityLabel({ priority }: { priority: PbcItemPriority }) {
  const p = PBC_PRIORITY_CONFIG[priority];
  return <span className={cn('text-xs font-medium', p.color)}>{p.label}</span>;
}

/** Barra de avance: solo lo aceptado llena la barra. */
export function ProgressBar({ progress, className }: { progress: PbcProgress | undefined; className?: string }) {
  const pct = progressBarPercent(progress);
  return (
    <div
      role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Avance aceptado"
      className={cn('h-2 w-full overflow-hidden rounded-full bg-gray-100', className)}
    >
      <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
    </div>
  );
}

/** «12/38» con su barra pequeña y, si los hay, «3 atrasados». Para las filas de los listados. */
export function ProgressMini({ progress }: { progress: PbcProgress | undefined }) {
  const label = listProgressLabel(progress);
  if (!progress || !label) return null;
  return (
    <div className="mt-1.5 space-y-1" title="Requerimientos aceptados de los que aplican">
      <div className="flex items-center gap-2">
        <ProgressBar progress={progress} className="h-1.5 max-w-[90px]" />
        <span className="font-mono text-[11px] text-gray-600">{label}</span>
      </div>
      {progress.overdue > 0 && (
        <p className="text-[11px] font-semibold text-red-600">
          {progress.overdue} {progress.overdue === 1 ? 'atrasado' : 'atrasados'}
        </p>
      )}
    </div>
  );
}
