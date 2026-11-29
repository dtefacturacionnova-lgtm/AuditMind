import type { ElementType, ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Eye, Lock, Pencil, ShieldCheck, TrendingUp, XCircle } from 'lucide-react';
import { IconName, findingStatusVisual, riskLevelOf } from '@/lib/brand/status-visual';
import { RISK_BAR_PATHS, RISK_LEVELS, RiskLevel, SemTone, semToneClass } from '@/lib/brand/semaforo';

/**
 * Etiquetas del semáforo (manual de marca 1.0, p. 11): relleno del color, ícono y texto en tinta oscura, esquinas de 3 px, sin píldora.
 * El color nunca va solo. Solo presentación. Ver lib/brand/semaforo.ts y lib/brand/status-visual.ts.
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

const TAG = 'inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2 text-xs font-medium';

/** Etiqueta de estado: relleno del semáforo o neutra, con un ícono opcional en la misma tinta que el texto. */
export function StatusTag({ tone = 'neutral', icon: Icon, children, className = '' }: {
  tone?: SemTone; icon?: ElementType; children: ReactNode; className?: string;
}) {
  return (
    <span className={`${TAG} ${semToneClass(tone)} ${className}`}>
      {Icon && <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
      {children}
    </span>
  );
}

/** Estado de un hallazgo: etiqueta con el ícono y el color que corresponden. */
export function FindingStatusTag({ status, label, className = '' }: { status: string; label: string; className?: string }) {
  const v = findingStatusVisual(status);
  return <StatusTag tone={v.tone} icon={ICONS[v.icon]} className={className}>{label}</StatusTag>;
}

/** Cuatro barras (de 0 a 4 encendidas) en la tinta del texto; las apagadas, a un cuarto de opacidad. */
export function RiskBars({ level, className = '' }: { level: string | RiskLevel; className?: string }) {
  const bars = RISK_LEVELS[(level in RISK_LEVELS ? level : riskLevelOf(level)) as RiskLevel].bars;
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true" className={`shrink-0 ${className}`}>
      {RISK_BAR_PATHS.map((d, i) => (
        <path key={d} d={d} strokeOpacity={i < bars ? 1 : 0.25} />
      ))}
    </svg>
  );
}

/** Riesgo o severidad: relleno del color del nivel + barras (1 a 4) + texto. Sin texto propio, usa el del nivel (Crítico, Alto, Medio, Bajo, Sin evaluar). */
export function RiskTag({ level, children, className = '' }: { level: string | RiskLevel; children?: ReactNode; className?: string }) {
  const key = (level in RISK_LEVELS ? level : riskLevelOf(level)) as RiskLevel;
  const info = RISK_LEVELS[key];
  return (
    <span className={`${TAG} ${semToneClass(info.color)} ${className}`}>
      <RiskBars level={key} />
      {children ?? info.label}
    </span>
  );
}
