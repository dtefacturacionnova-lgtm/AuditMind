import type { ElementType, ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Eye, Lock, Pencil, ShieldCheck, TrendingUp, XCircle } from 'lucide-react';
import {
  IconName, NcTone, RISK_BAR_PATHS, TONE_STROKE_CLASS, TONE_TEXT_CLASS, findingStatusVisual, riskVisual,
} from '@/lib/brand/status-visual';

/**
 * Etiquetas del diseño «Cuaderno contable» (láminas S3, P2 y P4). Solo presentación. Ver lib/brand/status-visual.ts.
 */

const ICONS: Record<IconName, ElementType> = {
  clock: Clock,
  'trending-up': TrendingUp,
  'check-circle': CheckCircle2,
  'x-circle': XCircle,
  pencil: Pencil,
  eye: Eye,
  lock: Lock,
  'alert-triangle': AlertTriangle,
  'shield-check': ShieldCheck,
};

const TAG = 'inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-nc border border-nc-line px-[7px] text-xs text-nc-text';

/** Etiqueta neutra (borde de línea, esquinas de 2 px) con un ícono opcional del color del estado. */
export function StatusTag({ tone = 'neutral', icon: Icon, children, className = '' }: {
  tone?: NcTone; icon?: ElementType; children: ReactNode; className?: string;
}) {
  return (
    <span className={`${TAG} ${className}`}>
      {Icon && <Icon className={`h-3.5 w-3.5 shrink-0 ${TONE_TEXT_CLASS[tone]}`} aria-hidden="true" />}
      {children}
    </span>
  );
}

/** Estado de un hallazgo: etiqueta con el ícono y el color que corresponden. */
export function FindingStatusTag({ status, label, className = '' }: { status: string; label: string; className?: string }) {
  const v = findingStatusVisual(status);
  return <StatusTag tone={v.tone} icon={ICONS[v.icon]} className={className}>{label}</StatusTag>;
}

/** Tres barras (1 a 3 encendidas) que refuerzan el nivel de riesgo; las apagadas van en el color de línea. */
export function RiskBars({ level, className = '' }: { level: string; className?: string }) {
  const v = riskVisual(level);
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" strokeWidth="2.5" aria-hidden="true" className={`shrink-0 ${className}`}>
      {RISK_BAR_PATHS.map((d, i) => (
        <path key={d} d={d} className={i < v.bars ? TONE_STROKE_CLASS[v.tone] : 'stroke-nc-line'} />
      ))}
    </svg>
  );
}

/** Riesgo o severidad: barras + texto, en una etiqueta neutra. */
export function RiskTag({ level, children, className = '' }: { level: string; children: ReactNode; className?: string }) {
  return (
    <span className={`${TAG} ${className}`}>
      <RiskBars level={level} />
      {children}
    </span>
  );
}
