'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Search, Plus, ClipboardList, Lock,
  ChevronDown, Sparkles, FileText,
  AlertTriangle, Calendar, ArrowRight,
  TrendingUp, CheckCircle2, Clock, XCircle,
  FileArchive,
} from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { LoadError } from '@/components/LoadError';
import { LockableButton } from '@/components/LockableButton';
import { MineToggle } from '@/components/MineToggle';
import { useAudits } from '@/hooks/useAudits';
import { useDebounce } from '@/hooks/useDebounce';
import { useUrlFilters } from '@/hooks/useUrlFilters';
import { pageOf } from '@/lib/url-filters';
import { formatDate } from '@/lib/utils';
import {
  AUDIT_TYPES, AUDIT_SUBTYPES,
  getTypeLabel, getSubtypeLabel,
  TYPE_BADGE,
} from '@/lib/audit-types';
import { StatusTag, RiskTag } from '@/components/brand/NcTags';
import { auditStatusTone } from '@/lib/brand/status-visual';
import { AtlasAnalysisModal } from '@/components/audits/AtlasAnalysisModal';
import { RestoreBackupModal } from '@/components/audits/RestoreBackupModal';

// ─── Status config ─────────────────────────────────────────────────────────────

const STATUS_CONFIG: Record<string, {
  label: string; bg: string; text: string; border: string;
  bar: string; icon: React.ElementType;
}> = {
  PLANNING:    { label: 'Planificación', bg: 'bg-blue-50',    text: 'text-blue-700',   border: 'border-blue-200',   bar: 'bg-blue-400',    icon: Clock },
  IN_PROGRESS: { label: 'En Progreso',  bg: 'bg-gray-50',  text: 'text-gray-700', border: 'border-gray-200', bar: 'bg-nc-accent',  icon: TrendingUp },
  REVIEW:      { label: 'En Revisión',  bg: 'bg-amber-50',   text: 'text-amber-700',  border: 'border-amber-200',  bar: 'bg-amber-400',   icon: Clock },
  CLOSED:      { label: 'Cerrada',      bg: 'bg-emerald-50', text: 'text-emerald-700',border: 'border-emerald-200',bar: 'bg-emerald-500', icon: CheckCircle2 },
  CANCELLED:   { label: 'Cancelada',    bg: 'bg-red-50',     text: 'text-red-600',    border: 'border-red-200',    bar: 'bg-red-400',     icon: XCircle },
};

// ─── Risk config ───────────────────────────────────────────────────────────────

const RISK_CONFIG: Record<string, { label: string; bg: string; text: string; dot: string }> = {
  CRITICAL: { label: 'Crítico',  bg: 'bg-red-100',    text: 'text-red-700',    dot: 'bg-red-500' },
  HIGH:     { label: 'Alto',     bg: 'bg-orange-100', text: 'text-orange-700', dot: 'bg-orange-500' },
  MEDIUM:   { label: 'Medio',    bg: 'bg-yellow-100', text: 'text-yellow-700', dot: 'bg-yellow-500' },
  LOW:      { label: 'Bajo',     bg: 'bg-blue-100',   text: 'text-blue-700',   dot: 'bg-blue-400' },
  MINIMAL:  { label: 'Mínimo',   bg: 'bg-green-100',  text: 'text-green-700',  dot: 'bg-green-400' },
};

// ─── Status accent bar colors (left edge of card) ─────────────────────────────

const STATUS_ACCENT: Record<string, string> = {
  // Franja lateral con los mismos tonos que la etiqueta de estado (semáforo): neutra, amarilla en revisión y gris al cerrar o cancelar. El ocre no decora.
  PLANNING:    'bg-nc-line-strong',
  IN_PROGRESS: 'bg-nc-text',
  REVIEW:      'bg-sem-amarillo',
  CLOSED:      'bg-sem-gris',
  CANCELLED:   'bg-sem-gris',
};

// ─── Compute period progress percentage ───────────────────────────────────────

function periodProgress(startDate?: string | null, endDate?: string | null): number | null {
  if (!startDate || !endDate) return null;
  const start = new Date(startDate).getTime();
  const end   = new Date(endDate).getTime();
  const now   = Date.now();
  if (end <= start) return null;
  return Math.min(100, Math.max(0, Math.round(((now - start) / (end - start)) * 100)));
}

const STATUS_FILTERS = [
  { label: 'Todos los estados', value: '' },
  { label: 'Planificación',     value: 'PLANNING' },
  { label: 'En Progreso',       value: 'IN_PROGRESS' },
  { label: 'En Revisión',       value: 'REVIEW' },
  { label: 'Cerradas',          value: 'CLOSED' },
  { label: 'Canceladas',        value: 'CANCELLED' },
];

// ─── Page ──────────────────────────────────────────────────────────────────────

const NO_FILTERS = { q: '', status: '', type: '', subtype: '', mine: '', page: '1' };

export default function AuditsPage() {
  const { filters, setFilter, clear, ready, active } = useUrlFilters(NO_FILTERS);
  const { status, type, subtype } = filters;
  const page = pageOf(filters.page);
  const search = useDebounce(filters.q.trim(), 300);
  const router = useRouter();
  const [showAtlas, setShowAtlas] = useState(false);
  const [showRestore, setShowRestore] = useState(false);

  const { data, isLoading: loading, error, refetch } = useAudits({ search, status, type, subtype, page, mine: filters.mine === '1' }, ready);
  const isLoading = loading || !ready;

  // ── KPI counts ──────────────────────────────────────────────────────────────
  const allAudits  = data?.data ?? [];
  // Del servidor: todas las auditorías que cumplen los demás filtros, no solo la página.
  const counts     = data?.meta.counts ?? {};
  const kpiCounts  = {
    active:   counts.IN_PROGRESS ?? 0,
    planning: counts.PLANNING ?? 0,
    review:   counts.REVIEW ?? 0,
    closed:   counts.CLOSED ?? 0,
  };

  return (
    <div className="min-h-full bg-nc-bg">
      <Header
        breadcrumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Auditorías' },
        ]}
      />

      <div className="max-w-7xl mx-auto px-6 py-6 space-y-5">

        {/* ── Page title + CTA ──────────────────────────────────────────────── */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Auditorías</h1>
            {data && (
              <p className="text-sm text-gray-400 mt-0.5">
                {data.meta.total} {active ? 'que coinciden con los filtros' : 'auditorías en tu organización'}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowAtlas(true)}
              className="flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 shadow-sm transition-colors"
            >
              <Sparkles className="h-4 w-4" />
              Análisis Multi-Año
            </button>
            {/* BKP-09 — restaurar un backup (siempre como encargo nuevo) */}
            <LockableButton
              action="restoreBackup"
              onClick={() => setShowRestore(true)}
              className="flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-white px-4 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-50 shadow-sm transition-colors"
              title="Recuperar un respaldo como encargo nuevo"
            >
              <FileArchive className="h-4 w-4" />
              Restaurar respaldo
            </LockableButton>
            <LockableButton
              action="createAudit"
              onClick={() => router.push('/dashboard/audits/new')}
              className="flex items-center gap-1.5 rounded-xl bg-nc-accent px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-nc-accent-hover transition-colors"
            >
              <Plus className="h-4 w-4" />
              Nueva Auditoría
            </LockableButton>
          </div>
        </div>

        {/* ── KPI chips ─────────────────────────────────────────────────────── */}
        {data && (
          <div className="flex items-center gap-3 flex-wrap">
            <button
              onClick={() => setFilter({ status: '' })}
              className={`flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-medium transition-colors ${
                status === ''
                  ? 'bg-nc-accent text-white border-nc-text shadow-sm'
                  : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
              }`}
            >
              <span className="font-bold">{data.meta.total}</span>
              <span className="opacity-80">Total</span>
            </button>
            {[
              { key: 'IN_PROGRESS', count: kpiCounts.active,   label: 'En Progreso',  color: 'indigo' },
              { key: 'PLANNING',    count: kpiCounts.planning, label: 'Planificación', color: 'blue' },
              { key: 'REVIEW',      count: kpiCounts.review,   label: 'En Revisión',  color: 'amber' },
              { key: 'CLOSED',      count: kpiCounts.closed,   label: 'Cerradas',     color: 'emerald' },
            ].map(kpi => {
              // Chips neutros; solo el filtro activo lleva el acento (el ocre no decora: máximo dos usos por pantalla, aquí el botón principal y el filtro activo).
              const colorMap: Record<string, string> = {
                indigo:  'bg-white text-gray-600 border-gray-200 hover:border-gray-300',
                blue:    'bg-white text-gray-600 border-gray-200 hover:border-gray-300',
                amber:   'bg-white text-gray-600 border-gray-200 hover:border-gray-300',
                emerald: 'bg-white text-gray-600 border-gray-200 hover:border-gray-300',
              };
              const activeMap: Record<string, string> = {
                indigo:  'bg-nc-accent text-white border-nc-accent',
                blue:    'bg-nc-accent text-white border-nc-accent',
                amber:   'bg-nc-accent text-white border-nc-accent',
                emerald: 'bg-nc-accent text-white border-nc-accent',
              };
              const isActive = status === kpi.key;
              return (
                <button
                  key={kpi.key}
                  onClick={() => setFilter({ status: isActive ? '' : kpi.key })}
                  className={`flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-medium transition-colors shadow-sm ${
                    isActive ? activeMap[kpi.color] : colorMap[kpi.color]
                  }`}
                >
                  <span className="font-bold">{kpi.count}</span>
                  <span className="opacity-80">{kpi.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* ── Filters bar ───────────────────────────────────────────────────── */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <input
              type="text"
              placeholder="Buscar por título..."
              value={filters.q}
              aria-label="Buscar auditorías por título"
              onChange={(e) => setFilter({ q: e.target.value })}
              className="w-full rounded-xl border border-gray-200 bg-white pl-9 pr-3 py-2.5 text-sm placeholder:text-gray-400 focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100 shadow-sm"
            />
          </div>

          <div className="relative">
            <select
              value={type}
              onChange={(e) => setFilter({ type: e.target.value, subtype: '' })}
              aria-label="Tipo de auditoría"
              className="appearance-none rounded-xl border border-gray-200 bg-white pl-3 pr-8 py-2.5 text-sm text-gray-700 focus:border-blue-400 focus:outline-none shadow-sm"
            >
              <option value="">Todos los tipos</option>
              {AUDIT_TYPES.map(t => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
          </div>

          {type && AUDIT_SUBTYPES[type]?.length > 0 && (
            <div className="relative">
              <select
                value={subtype}
                onChange={(e) => setFilter({ subtype: e.target.value })}
                aria-label="Sub-tipo de auditoría"
                className="appearance-none rounded-xl border border-blue-200 bg-blue-50 pl-3 pr-8 py-2.5 text-sm text-blue-700 focus:border-blue-400 focus:outline-none shadow-sm"
              >
                <option value="">Todos los sub-tipos</option>
                {AUDIT_SUBTYPES[type].map(s => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-blue-400" />
            </div>
          )}
          <MineToggle on={filters.mine === '1'} onChange={(on) => setFilter({ mine: on ? '1' : '' })} />
          {active && <button type="button" onClick={clear} className="text-sm font-medium text-gray-600 underline">Quitar filtros</button>}
        </div>

        {/* ── Audit cards list ──────────────────────────────────────────────── */}
        <div className="space-y-3">
          {isLoading ? (
            [...Array(4)].map((_, i) => (
              <div key={i} className="h-24 rounded-2xl bg-white border border-gray-200 animate-pulse shadow-sm" />
            ))
          ) : error ? (
            <LoadError error={error} onRetry={() => void refetch()} />
          ) : allAudits.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-24 bg-white rounded-2xl border border-gray-200 shadow-sm text-center">
              <div className="w-16 h-16 rounded-2xl bg-gray-50 border border-gray-200 flex items-center justify-center mb-4">
                <ClipboardList className="h-8 w-8 text-gray-300" />
              </div>
              {active ? (
                <>
                  <p className="text-base font-semibold text-gray-500">Ninguna auditoría coincide</p>
                  <p className="text-sm text-gray-400 mt-1 mb-5">Hay filtros puestos: quítalos para ver todas.</p>
                  <button type="button" onClick={clear} className="rounded-xl border border-gray-300 px-5 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-50">Quitar filtros</button>
                </>
              ) : (
                <>
                  <p className="text-base font-semibold text-gray-500">No hay auditorías</p>
                  <p className="text-sm text-gray-400 mt-1 mb-5">Crea la primera auditoría de tu organización</p>
                  <LockableButton
                    action="createAudit"
                    onClick={() => router.push('/dashboard/audits/new')}
                    className="flex items-center gap-2 rounded-xl bg-nc-accent px-5 py-2.5 text-sm font-semibold text-white hover:bg-nc-accent-hover"
                  >
                    <Plus className="h-4 w-4" /> Nueva Auditoría
                  </LockableButton>
                </>
              )}
            </div>
          ) : (
            allAudits.map((audit) => {
              const st      = STATUS_CONFIG[audit.status] ?? STATUS_CONFIG.PLANNING;
              const accent  = STATUS_ACCENT[audit.status] ?? 'bg-gray-300';
              const risk    = audit.riskLevel ? (RISK_CONFIG[audit.riskLevel] ?? null) : null;
              const pct     = periodProgress(audit.startDate, audit.endDate);
              const StatusIcon = st.icon;
              const findings   = audit._count?.findings ?? 0;
              const papers     = audit._count?.workingPapers ?? 0;

              return (
                <Link
                  key={audit.id}
                  href={`/dashboard/audits/${audit.id}`}
                  className="group block bg-white rounded-2xl border border-gray-200 shadow-sm hover:shadow-md hover:border-nc-text/20 transition-all overflow-hidden"
                >
                  <div className="flex items-stretch">
                    {/* Left accent bar */}
                    <div className={`w-1 flex-shrink-0 ${accent}`} />

                    <div className="flex-1 px-5 py-4 min-w-0">
                      {/* Top row: code + title + investigation badge */}
                      <div className="flex items-start gap-3 mb-2">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                            <span className="font-mono text-xs font-bold text-nc-text/60 bg-gray-50 border border-gray-200 px-2 py-0.5 rounded-lg">
                              {audit.code}
                            </span>
                            {audit.isInvestigationMode && (
                              <span className="flex items-center gap-1 text-[10px] font-semibold text-red-600 bg-red-50 border border-red-200 px-2 py-0.5 rounded-[3px]">
                                <Lock className="h-2.5 w-2.5" /> Investigación
                              </span>
                            )}
                          </div>
                          <h3 className="text-base font-bold text-gray-900 truncate group-hover:text-nc-text">
                            {audit.title}
                          </h3>
                          {audit.auditableUnit?.name && (
                            <p className="text-xs text-gray-400 mt-0.5 truncate">{audit.auditableUnit.name}</p>
                          )}
                        </div>

                        {/* Right: arrow */}
                        <div className="flex-shrink-0 w-8 h-8 rounded-xl bg-gray-50 border border-gray-100 flex items-center justify-center group-hover:bg-nc-accent group-hover:border-nc-text transition-colors mt-0.5">
                          <ArrowRight className="h-3.5 w-3.5 text-gray-400 group-hover:text-white transition-colors" />
                        </div>
                      </div>

                      {/* Middle row: badges */}
                      <div className="flex items-center gap-2 flex-wrap mb-3">
                        {/* Status */}
                        <StatusTag tone={auditStatusTone(audit.status)} icon={StatusIcon}>
                          {st.label}
                        </StatusTag>

                        {/* Type */}
                        <span className={`inline-flex items-center text-[11px] font-semibold px-2.5 py-1 rounded-[3px] ${TYPE_BADGE[audit.type] ?? 'bg-gray-100 text-gray-600'}`}>
                          {getTypeLabel(audit.type)}
                        </span>

                        {/* Subtype */}
                        {audit.subtype && (
                          <span className="text-[11px] text-gray-400 bg-gray-50 border border-gray-200 px-2 py-0.5 rounded-[3px]">
                            {getSubtypeLabel(audit.type, audit.subtype)}
                          </span>
                        )}

                        {/* Risk */}
                        {risk && (
                          <RiskTag level={audit.riskLevel as string}>
                            {risk.label}
                          </RiskTag>
                        )}

                        {/* Period */}
                        {(audit.startDate || audit.endDate) && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-gray-400">
                            <Calendar className="h-3 w-3" />
                            {formatDate(audit.startDate)} – {formatDate(audit.endDate)}
                          </span>
                        )}
                      </div>

                      {/* Bottom row: progress bar + stats */}
                      <div className="flex items-center gap-4">
                        {/* Period progress bar */}
                        {pct !== null && audit.status !== 'CLOSED' && audit.status !== 'CANCELLED' && (
                          <div className="flex-1 flex items-center gap-2 min-w-0 max-w-xs">
                            <div className="flex-1 h-1.5 bg-gray-100 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${
                                  pct >= 90 ? 'bg-red-400' : pct >= 70 ? 'bg-amber-400' : 'bg-blue-400'
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="text-[10px] text-gray-400 font-medium flex-shrink-0">{pct}%</span>
                          </div>
                        )}

                        {/* Stats pills */}
                        <div className="flex items-center gap-2 ml-auto">
                          <div className="flex items-center gap-1 text-xs text-gray-500 bg-gray-50 border border-gray-100 rounded-lg px-2.5 py-1">
                            <FileText className="h-3 w-3 text-blue-400" />
                            <span className="font-semibold text-gray-700">{papers}</span>
                            <span className="text-gray-400">PT</span>
                          </div>
                          <div className={`flex items-center gap-1 text-xs rounded-lg px-2.5 py-1 border ${
                            findings > 0
                              ? 'bg-amber-50 border-amber-100 text-amber-700'
                              : 'bg-gray-50 border-gray-100 text-gray-400'
                          }`}>
                            <AlertTriangle className="h-3 w-3" />
                            <span className="font-semibold">{findings}</span>
                            <span className={findings > 0 ? 'text-amber-500' : ''}>Hall.</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </Link>
              );
            })
          )}
        </div>

        {/* ── Pagination ────────────────────────────────────────────────────── */}
        {data && data.meta.totalPages > 1 && (
          <div className="flex items-center justify-between">
            <p className="text-xs text-gray-500">
              Página {data.meta.page} de {data.meta.totalPages} · {data.meta.total} resultados
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setFilter({ page: String(page - 1) })}
                disabled={!data.meta.hasPrev}
                className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-medium text-gray-600 disabled:opacity-40 hover:bg-gray-50 transition-colors shadow-sm"
              >
                ← Anterior
              </button>
              <button
                onClick={() => setFilter({ page: String(page + 1) })}
                disabled={!data.meta.hasNext}
                className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-medium text-gray-600 disabled:opacity-40 hover:bg-gray-50 transition-colors shadow-sm"
              >
                Siguiente →
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ATLAS modal */}
      {showAtlas && (
        <AtlasAnalysisModal
          audits={(data?.data ?? []).map(a => ({
            id:            a.id,
            title:         a.title,
            status:        a.status,
            startDate:     a.startDate ?? undefined,
            endDate:       a.endDate   ?? undefined,
            type:          a.type      ?? undefined,
            riskLevel:     a.riskLevel ?? undefined,
            findingsCount: a._count?.findings ?? 0,
          }))}
          onClose={() => setShowAtlas(false)}
        />
      )}

      {showRestore && (
        <RestoreBackupModal onClose={() => setShowRestore(false)} />
      )}
    </div>
  );
}
