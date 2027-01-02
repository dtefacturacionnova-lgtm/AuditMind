'use client';

import { useRouter } from 'next/navigation';
import { useAudits } from '@/hooks/useAudits';
import { useState } from 'react';
import Link from 'next/link';
import {
  FileText, Search, Plus, ChevronRight, ChevronDown, Bot,
  CheckCircle2, Clock, AlertCircle, AlertTriangle, Lock,
} from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { LoadError } from '@/components/LoadError';
import { MineToggle } from '@/components/MineToggle';
import {
  useWorkingPapersForOrg, useCreateWorkingPaper,
  WP_STATUS_CONFIG, WP_TYPE_CONFIG, INDEX_SECTIONS,
  type WpStatus, type WpType, type CreateWpData,
} from '@/hooks/useWorkingPapers';
import { formatDate } from '@/lib/utils';

const WP_TYPE_OPTIONS: { value: string; label: string }[] = [
  { value: '',                      label: 'Todos los tipos' },
  { value: 'PLANNING_UNDERSTANDING',label: 'A — Planificación' },
  { value: 'CONTROL_EVALUATION',    label: 'B — Control' },
  { value: 'SUBSTANTIVE_TEST',      label: 'C — Prueba Sustantiva' },
  { value: 'SPECIALIST_WORK',       label: 'D — Especialista' },
  { value: 'CLOSING_PROCEDURES',    label: 'E — Cierre' },
  { value: 'ADMINISTRATIVE',        label: 'AD — Administrativo' },
];

const STATUS_ICONS: Partial<Record<WpStatus, React.ElementType>> = {
  // Legacy
  DRAFT:          Clock,
  IN_REVIEW:      AlertCircle,
  APPROVED:       CheckCircle2,
  ARCHIVED:       Lock,
  // New
  NOT_STARTED:    Clock,
  IN_PROGRESS:    AlertCircle,
  PENDING_REVIEW: AlertCircle,
  RETURNED:       AlertTriangle,
  REVIEWED:       CheckCircle2,
  SIGNED_OFF:     CheckCircle2,
  CLOSED:         Lock,
};

// ─── Create modal ─────────────────────────────────────────────────────────────
function CreateWpModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const { data, isLoading } = useAudits({ limit: 100 });
  const [auditId, setAuditId] = useState('');
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl p-6 mx-4 space-y-4">
        <h2 className="text-base font-semibold text-gray-800">Nuevo papel de trabajo</h2>
        <label className="block text-xs font-medium text-gray-600">
          ¿En qué encargo?
          <select value={auditId} onChange={e => setAuditId(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm bg-white">
            <option value="">{isLoading ? 'Cargando…' : 'Selecciona un encargo…'}</option>
            {(data?.data ?? []).filter(a => a.status !== 'CLOSED').map(a => <option key={a.id} value={a.id}>{a.title}</option>)}
          </select>
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm rounded-lg border border-gray-200 hover:bg-gray-50">Cancelar</button>
          <button type="button" disabled={!auditId} onClick={() => router.push(`/dashboard/working-papers/new?auditId=${auditId}`)}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60">
            Continuar
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Section group row ────────────────────────────────────────────────────────
function SectionGroup({ sectionKey, papers }: { sectionKey: string; papers: WorkingPaper[] }) {
  const [open, setOpen] = useState(true);
  const sec = INDEX_SECTIONS.find(s => s.key === sectionKey);

  return (
    <div className="border border-gray-200 rounded-xl overflow-hidden">
      <button
        onClick={() => setOpen(!open)}
        className="w-full flex items-center gap-3 px-4 py-3 bg-gray-50 hover:bg-gray-100 transition-colors"
      >
        {open ? <ChevronDown className="w-4 h-4 text-gray-400" /> : <ChevronRight className="w-4 h-4 text-gray-400" />}
        <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-blue-600 text-white text-xs font-bold">
          {sectionKey}
        </span>
        <div className="flex-1 text-left">
          <span className="text-sm font-semibold text-gray-800">
            {sec?.label ?? `Sección ${sectionKey}`}
          </span>
          <span className="ml-2 text-xs text-gray-400">{papers.length} papel{papers.length !== 1 ? 'es' : ''}</span>
        </div>
        <div className="flex gap-1.5">
          {papers.some(p => PAPELES_TERMINADOS.includes(p.status)) && (
            <span className="text-xs text-emerald-600 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-[3px]">
              {papers.filter(p => PAPELES_TERMINADOS.includes(p.status)).length} aprobados
            </span>
          )}
        </div>
      </button>

      {open && (
        <div className="divide-y divide-gray-100">
          {papers.map(wp => {
            const st      = WP_STATUS_CONFIG[wp.status];
            const typeConf = WP_TYPE_CONFIG[wp.type];
            const StatusIcon = STATUS_ICONS[wp.status] ?? FileText;
            return (
              <Link
                key={wp.id}
                href={`/dashboard/working-papers/${wp.id}`}
                className="flex items-center gap-4 px-4 py-3.5 hover:bg-gray-50 transition-colors group"
              >
                {/* Code */}
                <span className="w-14 shrink-0 text-sm font-mono font-bold text-blue-700">{wp.code}</span>

                {/* Title */}
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-gray-800 truncate group-hover:text-blue-600 transition-colors">
                    {wp.title}
                  </p>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className={`text-xs ${typeConf.color}`}>{typeConf.label}</span>
                    {wp.audit && <span className="text-xs text-gray-400">· {wp.audit.title}</span>}
                  </div>
                </div>

                {/* AI badge */}
                {wp.aiAssisted && (
                  <span className="flex items-center gap-1 text-[10px] text-gray-600 bg-gray-50 border border-gray-200 px-2 py-0.5 rounded-[3px]">
                    <Bot className="w-2.5 h-2.5" /> IA
                  </span>
                )}

                {/* Counts */}
                {wp._count && (
                  <div className="hidden sm:flex items-center gap-3 text-xs text-gray-400">
                    {wp._count.tickEntries > 0 && <span>✓ {wp._count.tickEntries}</span>}
                    {wp._count.findings    > 0 && <span className="text-orange-500">⚑ {wp._count.findings}</span>}
                    {wp._count.comments    > 0 && <span>💬 {wp._count.comments}</span>}
                  </div>
                )}

                {/* Prepared by */}
                {wp.preparedBy && (
                  <span className="hidden lg:block text-xs text-gray-500 max-w-[100px] truncate">
                    {wp.preparedBy.name}
                  </span>
                )}

                {/* Status */}
                <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[3px] text-xs font-medium ${st.bg} ${st.color}`}>
                  <StatusIcon className="w-3 h-3" />
                  {st.label}
                </span>

                <ChevronRight className="w-4 h-4 text-gray-300 group-hover:text-gray-500 transition-colors shrink-0" />
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────
// Forward WorkingPaper type from hook
import { useDebounce } from '@/hooks/useDebounce';
import { useUrlFilters } from '@/hooks/useUrlFilters';
import { pageOf } from '@/lib/url-filters';
import type { WorkingPaper } from '@/hooks/useWorkingPapers';
import { PAPELES_ABIERTOS, PAPELES_EN_REVISION, PAPELES_TERMINADOS } from '@/lib/paper-status';

const NO_FILTERS = { q: '', status: '', auditId: '', mine: '', page: '1' };

export default function WorkingPapersPage() {
  const { filters, setFilter, clear, ready, active } = useUrlFilters(NO_FILTERS);
  const page = pageOf(filters.page);
  const [showCreate, setCreate]   = useState(false);
  const { data: audits } = useAudits({ limit: 100 });

  const debouncedSearch = useDebounce(filters.q.trim(), 300);

  const { data, isLoading: loading, error, refetch } = useWorkingPapersForOrg({
    status: filters.status || undefined,
    auditId: filters.auditId || undefined,
    mine: filters.mine === '1',
    page,
    limit: 50,
    search: debouncedSearch || undefined,
  }, ready);
  const isLoading = loading || !ready;

  const papers = data?.data ?? [];
  const meta   = data?.meta;

  const filtered = papers;

  // Group by indexSection
  const grouped = filtered.reduce<Record<string, WorkingPaper[]>>((acc, wp) => {
    acc[wp.indexSection] = acc[wp.indexSection] ?? [];
    acc[wp.indexSection].push(wp);
    return acc;
  }, {});

  const orderedKeys = ['A', 'B', 'C', 'D', 'E', 'AD', 'I', 'CF', 'N', ...Object.keys(grouped).filter(k => !['A','B','C','D','E','AD','I','CF','N'].includes(k))];
  const presentKeys = orderedKeys.filter(k => grouped[k]);

  // KPIs
  // Del total que cumple la búsqueda, no de la página que se ve (la API los cuenta)
  const countOf = (statuses: string[]) => meta ? statuses.reduce((n, s) => n + (meta.byStatus?.[s] ?? 0), 0) : '—';
  const draftCount    = countOf(PAPELES_ABIERTOS);
  const reviewCount   = countOf(PAPELES_EN_REVISION);
  const approvedCount = countOf(PAPELES_TERMINADOS);

  return (
    <div className="flex flex-col h-full">
      <Header title="Papeles de Trabajo" />

      <div className="flex-1 overflow-auto p-6 space-y-6">

        {/* KPI row */}
        <div className="grid grid-cols-3 gap-4">
          {[
            { label: 'Abiertos',     value: draftCount,    icon: Clock,       color: 'text-gray-500',    bg: 'bg-gray-50' },
            { label: 'En revisión',  value: reviewCount,   icon: AlertCircle, color: 'text-amber-500',   bg: 'bg-amber-50' },
            { label: 'Aprobados',    value: approvedCount, icon: CheckCircle2,color: 'text-emerald-500', bg: 'bg-emerald-50' },
          ].map(({ label, value, icon: Icon, color, bg }) => (
            <div key={label} className="bg-white rounded-xl border border-gray-200 p-4 flex items-center gap-3">
              <div className={`w-9 h-9 rounded-lg ${bg} flex items-center justify-center`}>
                <Icon className={`w-5 h-5 ${color}`} />
              </div>
              <div>
                <p className="text-xs text-gray-500">{label}</p>
                <p className="text-2xl font-bold text-gray-800">{value}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Filters + New button */}
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[220px] flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input
                value={filters.q}
                aria-label="Buscar papeles"
                onChange={e => setFilter({ q: e.target.value })}
                placeholder="Buscar por código, título o auditoría..."
                className="w-full pl-9 pr-4 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <select
              value={filters.auditId}
              aria-label="Encargo"
              onChange={e => setFilter({ auditId: e.target.value })}
              className="max-w-[240px] px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
            >
              <option value="">Todos los encargos</option>
              {filters.auditId && !audits?.data.some(a => a.id === filters.auditId) && <option value={filters.auditId}>Encargo elegido</option>}
              {(audits?.data ?? []).map(a => <option key={a.id} value={a.id}>{a.title}</option>)}
            </select>
            <select
              value={filters.status}
              aria-label="Estado"
              onChange={e => setFilter({ status: e.target.value })}
              className="px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
            >
              <option value="">Todos los estados</option>
              <option value={PAPELES_ABIERTOS.join(',')}>Abiertos</option>
              <option value={PAPELES_EN_REVISION.join(',')}>En revisión</option>
              <option value={PAPELES_TERMINADOS.join(',')}>Aprobados o cerrados</option>
              <option value="RETURNED">Observados (devueltos)</option>
            </select>
            <MineToggle on={filters.mine === '1'} onChange={on => setFilter({ mine: on ? '1' : '' })} />
            {active && <button type="button" onClick={clear} className="text-sm font-medium text-gray-600 underline">Quitar filtros</button>}
            <button
              onClick={() => setCreate(true)}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Nuevo papel
            </button>
          </div>
        </div>

        {/* Index tree */}
        {isLoading ? (
          <div className="space-y-3">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="h-14 bg-white border border-gray-200 rounded-xl animate-pulse" />
            ))}
          </div>
        ) : error ? (
          <LoadError error={error} onRetry={() => void refetch()} />
        ) : presentKeys.length === 0 ? (
          <div className="py-20 text-center bg-white rounded-xl border border-gray-200">
            <FileText className="w-12 h-12 text-gray-200 mx-auto mb-4" />
            <p className="text-gray-500 font-medium">{active ? 'Ningún papel coincide' : 'No hay papeles de trabajo'}</p>
            <p className="text-gray-400 text-sm mt-1 mb-4">
              {active ? 'Hay filtros puestos: cámbialos o quítalos para ver los demás' : 'Crea el primer papel de trabajo'}
            </p>
            {!active && (
              <button
                onClick={() => setCreate(true)}
                className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700"
              >
                <Plus className="w-4 h-4" /> Nuevo papel
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {presentKeys.map(key => (
              <SectionGroup key={key} sectionKey={key} papers={grouped[key]} />
            ))}
          </div>
        )}

        {/* Pagination */}
        {meta && meta.totalPages > 1 && (
          <div className="flex items-center justify-between">
            <p className="text-xs text-gray-500">{meta.total} papeles en total</p>
            <div className="flex gap-1">
              <button onClick={() => setFilter({ page: String(page - 1) })} disabled={page <= 1}
                className="px-3 py-1 text-xs border border-gray-200 rounded-lg disabled:opacity-40 hover:bg-gray-50">
                Anterior
              </button>
              <span className="px-3 py-1 text-xs text-gray-500">{page} / {meta.totalPages}</span>
              <button onClick={() => setFilter({ page: String(page + 1) })} disabled={page >= meta.totalPages}
                className="px-3 py-1 text-xs border border-gray-200 rounded-lg disabled:opacity-40 hover:bg-gray-50">
                Siguiente
              </button>
            </div>
          </div>
        )}

      </div>

      <CreateWpModal open={showCreate} onClose={() => setCreate(false)} />
    </div>
  );
}
