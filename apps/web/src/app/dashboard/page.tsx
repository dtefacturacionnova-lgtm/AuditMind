'use client';
import {
  ClipboardList, AlertTriangle, Upload,
  CheckCircle2, TrendingUp, Bot, Calendar, ArrowRight,
  Users, ShieldAlert, Clock, BarChart3, FileCheck,
  Hourglass, Target,
} from 'lucide-react';
import Link from 'next/link';
import { Header } from '@/components/layout/Header';
import {
  useDashboardKpis, useDashboardTimeline,
  useRecentFindings, useUpcomingDeadlines,
  useManagerDashboard, useMyWorkload,
} from '@/hooks/useDashboard';
import { useUser } from '@/hooks/useUser';
import { LoadError } from '@/components/LoadError';
import { PendingList } from '@/components/dashboard/PendingList';
import { escalationLabel, severityLabel, teamRoleLabel } from '@/lib/labels';
import { roleLabel } from '@/lib/roles';
import { formatDate, formatRelativeTime } from '@/lib/utils';
import { RiskTag } from '@/components/brand/NcTags';
import { semToneClass } from '@/lib/brand/semaforo';
import { AUDIT_STATUS_TONE } from '@/lib/brand/status-visual';

// ─── Helpers ──────────────────────────────────────────────────────────────────
// Estado de la auditoría en el semáforo del manual de marca (lib/brand/status-visual.ts).
const STATUS_COLORS: Record<string, string> = Object.fromEntries(
  Object.entries(AUDIT_STATUS_TONE).map(([status, tone]) => [status, semToneClass(tone)]),
);

const STATUS_LABELS: Record<string, string> = {
  PLANNING: 'Planificada', IN_PROGRESS: 'En Progreso',
  REVIEW: 'En Revisión', CLOSED: 'Cerrada',
};

function KpiCard({
  title, value, subtitle, icon: Icon, variant = 'default', loading = false, href,
}: {
  /** La lista que explica la cifra. */
  href?: string;
  title: string; value: string | number; subtitle?: string;
  icon: React.ElementType; variant?: 'default' | 'danger' | 'warning' | 'success' | 'info';
  loading?: boolean;
}) {
  const variantStyles = {
    default: 'border-slate-200 bg-white',
    danger:  'border-sem-rojo bg-white',
    warning: 'border-sem-naranja bg-white',
    success: 'border-sem-verde bg-white',
    info:    'border-slate-200 bg-white',
  };
  const iconStyles = {
    default: 'bg-slate-100 text-slate-500',
    danger:  'bg-sem-rojo text-sem-ink',
    warning: 'bg-sem-naranja text-sem-ink',
    success: 'bg-sem-verde text-sem-ink',
    info:    'bg-nc-accent text-white',
  };
  const className = `block rounded-xl border p-5 shadow-sm ${variantStyles[variant]}`;
  const body = (
    <>
      <div className="flex items-start justify-between">
        <p className="text-sm font-medium text-gray-500">{title}</p>
        <span className={`flex h-9 w-9 items-center justify-center rounded-lg ${iconStyles[variant]}`}>
          <Icon className="h-4.5 w-4.5" />
        </span>
      </div>
      {loading ? (
        <div className="mt-3 h-8 w-20 animate-pulse rounded bg-gray-200" />
      ) : (
        <p className="mt-2 text-3xl font-bold tracking-tight text-gray-900">{value}</p>
      )}
      {subtitle && <p className="mt-1 text-xs text-gray-500">{subtitle}</p>}
    </>
  );
  return href
    ? <Link href={href} className={`${className} hover:bg-nc-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-nc-text`}>{body}</Link>
    : <div className={className}>{body}</div>;
}

// ─── Panel CAE / Manager ──────────────────────────────────────────────────────
function ManagerPanel() {
  const { data, isLoading, error, refetch } = useManagerDashboard();
  const k = data?.kpis;

  if (error && !data) return <LoadError error={error} onRetry={() => void refetch()} />;

  if (isLoading) return (
    <div className="space-y-4">
      {[1, 2, 3].map(i => <div key={i} className="h-32 animate-pulse rounded-xl bg-gray-100" />)}
    </div>
  );

  return (
    <div className="space-y-6">
      {/* KPIs gerenciales */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <KpiCard title="Cerradas este año"  value={k?.auditsClosedThisYear ?? 0} icon={FileCheck} variant="success" href="/dashboard/audits?status=CLOSED" />
        <KpiCard title="Resolución hallazgos" value={`${k?.findingResolutionRate ?? 0}%`} icon={Target} variant="info"
          subtitle={`${k?.findingsClosedThisYear ?? 0} de ${k?.findingsThisYear ?? 0} cerrados`} href="/dashboard/findings" />
        <KpiCard title="Pendientes aprobación" value={k?.pendingApprovalCount ?? 0} icon={CheckCircle2}
          variant={k?.pendingApprovalCount ? 'warning' : 'default'} href="/dashboard/findings?status=IN_REVIEW" />
        <KpiCard title="Hallazgos escalados" value={k?.escalatedCount ?? 0} icon={ShieldAlert}
          variant={k?.escalatedCount ? 'danger' : 'default'} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Carga del equipo */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-3 flex items-center gap-2">
            <Users className="h-4 w-4 text-gray-400" />
            <h3 className="text-sm font-semibold text-gray-700">Carga del equipo</h3>
          </div>
          {!data?.teamWorkload?.length ? (
            <p className="text-sm text-gray-400 text-center py-6">Sin asignaciones activas</p>
          ) : (
            <div className="space-y-2">
              {data.teamWorkload.slice(0, 6).map((m: any) => (
                <div key={m.id} className="flex items-center gap-3">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-nc-accent text-[10px] font-bold text-white">
                    {m.name?.charAt(0)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-gray-800 truncate">{m.name}</p>
                    <p className="text-[10px] text-gray-400">{roleLabel(m.role)}</p>
                  </div>
                  <span className={`text-xs font-bold px-2 py-0.5 rounded-[3px] ${
                    m.activeAudits >= 3 ? 'bg-sem-rojo text-sem-ink' :
                    m.activeAudits >= 2 ? 'bg-sem-amarillo text-sem-ink' :
                    'bg-sem-verde text-sem-ink'
                  }`}>
                    {m.activeAudits} aud.
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Hallazgos pendientes de aprobación */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-gray-400" />
              <h3 className="text-sm font-semibold text-gray-700">Por aprobar</h3>
            </div>
            <Link href="/dashboard/findings?status=IN_REVIEW" className="text-xs text-blue-600 hover:text-blue-800">
              Ver todos
            </Link>
          </div>
          {!data?.pendingApproval?.length ? (
            <p className="text-sm text-gray-400 text-center py-6">Sin pendientes</p>
          ) : (
            <div className="space-y-2">
              {data.pendingApproval.slice(0, 5).map((f: any) => (
                <Link key={f.id} href={`/dashboard/findings/${f.id}`}
                  className="flex items-center gap-2 rounded-lg border border-gray-100 px-3 py-2 hover:bg-blue-50 transition-colors">
                  <RiskTag level={f.severity} className="shrink-0 uppercase">{severityLabel(f.severity)}</RiskTag>
                  <p className="flex-1 min-w-0 truncate text-xs font-medium text-gray-800">{f.title}</p>
                  <span className="shrink-0 text-[10px] text-gray-400">{f.qualityScore}</span>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Escalados */}
      {(data?.escalated?.length ?? 0) > 0 && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-5 shadow-sm">
          <div className="mb-3 flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-red-500" />
            <h3 className="text-sm font-semibold text-red-700">Hallazgos escalados</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {data.escalated.map((f: any) => (
              <Link key={f.id} href={`/dashboard/findings/${f.id}`}
                className="flex items-start gap-2 rounded-lg bg-white border border-red-100 px-3 py-2 hover:border-red-300 transition-colors">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-red-500 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-gray-800">{f.title}</p>
                  <p className="text-[10px] text-gray-500">{f.audit?.title} · escalado a {escalationLabel(f.escalationLevel)}</p>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Panel Auditor ─────────────────────────────────────────────────────────────
function AuditorPanel() {
  const { data, isLoading, error, refetch } = useMyWorkload();
  const k = data?.kpis;

  if (error && !data) return <LoadError error={error} onRetry={() => void refetch()} />;

  if (isLoading) return (
    <div className="space-y-4">
      {[1, 2].map(i => <div key={i} className="h-32 animate-pulse rounded-xl bg-gray-100" />)}
    </div>
  );

  return (
    <div className="space-y-6">
      {/* KPIs personales */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <KpiCard title="Mis auditorías"      value={k?.activeAudits ?? 0}    icon={ClipboardList} variant="info" href="/dashboard/audits?mine=1" />
        <KpiCard title="Hallazgos asignados" value={k?.openFindings ?? 0}    icon={AlertTriangle}
          variant={k?.overdueFindings ? 'danger' : 'warning'}
          subtitle={k?.overdueFindings ? `${k.overdueFindings} vencidos` : undefined} href="/dashboard/findings" />
        <KpiCard title="Papeles pendientes"  value={k?.pendingPapers ?? 0}  icon={FileCheck} variant="default" href="/dashboard/working-papers?mine=1" />
        <KpiCard title="PBC pendientes"      value={k?.pendingPbc ?? 0}     icon={Upload}
          variant={k?.pendingPbc ? 'warning' : 'default'} href="/dashboard/pbc" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Mis auditorías */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ClipboardList className="h-4 w-4 text-gray-400" />
              <h3 className="text-sm font-semibold text-gray-700">Mis auditorías</h3>
            </div>
            <Link href="/dashboard/audits" className="text-xs text-blue-600 hover:text-blue-800">Ver todas</Link>
          </div>
          {!data?.myAudits?.length ? (
            <p className="text-sm text-gray-400 text-center py-6">Sin auditorías asignadas</p>
          ) : (
            <div className="space-y-2">
              {data.myAudits.slice(0, 5).map((a: any) => (
                <Link key={a.id} href={`/dashboard/audits/${a.id}`}
                  className="flex items-start gap-2 rounded-lg border border-gray-100 px-3 py-2 hover:bg-blue-50 transition-colors">
                  <div className="flex-1 min-w-0">
                    <p className="truncate text-xs font-medium text-gray-800">{a.title}</p>
                    <p className="text-[10px] text-gray-400">{[a.auditEntity?.name, teamRoleLabel(a.myRole)].filter(Boolean).join(' · ')}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded-[3px] ${STATUS_COLORS[a.status] ?? semToneClass('neutral')}`}>
                      {STATUS_LABELS[a.status] ?? a.status}
                    </span>
                    {a.endDate && (
                      <p className="text-[10px] text-gray-400 mt-0.5">{formatDate(a.endDate)}</p>
                    )}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>

        {/* Mis hallazgos asignados */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-gray-400" />
              <h3 className="text-sm font-semibold text-gray-700">Mis hallazgos</h3>
            </div>
            <Link href="/dashboard/findings" className="text-xs text-blue-600 hover:text-blue-800">Ver todos</Link>
          </div>
          {!data?.myFindings?.length ? (
            <p className="text-sm text-gray-400 text-center py-6">Sin hallazgos asignados</p>
          ) : (
            <div className="space-y-2">
              {data.myFindings.slice(0, 6).map((f: any) => {
                const isOverdue = f.dueDate && new Date(f.dueDate) < new Date();
                return (
                  <Link key={f.id} href={`/dashboard/findings/${f.id}`}
                    className={`flex items-center gap-2 rounded-lg border px-3 py-2 hover:bg-blue-50 transition-colors ${isOverdue ? 'border-red-200 bg-red-50/50' : 'border-gray-100'}`}>
                    <RiskTag level={f.severity} className="shrink-0 uppercase">{severityLabel(f.severity)}</RiskTag>
                    <p className="flex-1 min-w-0 truncate text-xs font-medium text-gray-800">{f.title}</p>
                    {f.dueDate && (
                      <span className={`shrink-0 text-[10px] ${isOverdue ? 'text-red-600 font-semibold' : 'text-gray-400'}`}>
                        {formatDate(f.dueDate)}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Horas */}
      {(k?.hoursPlanned ?? 0) > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-3 flex items-center gap-2">
            <Hourglass className="h-4 w-4 text-gray-400" />
            <h3 className="text-sm font-semibold text-gray-700">Horas acumuladas</h3>
          </div>
          <div className="flex items-center gap-4">
            <div>
              <p className="text-2xl font-bold text-gray-900">{k.hoursActual.toLocaleString('es-SV')}</p>
              <p className="text-xs text-gray-500">horas consumidas</p>
            </div>
            <div className="text-gray-300 text-xl">/</div>
            <div>
              <p className="text-2xl font-bold text-gray-400">{k.hoursPlanned.toLocaleString('es-SV')}</p>
              <p className="text-xs text-gray-400">planificadas</p>
            </div>
            <div className="ml-auto text-lg font-bold text-nc-text">
              {k.hoursVariancePct > 0 ? '+' : ''}{k.hoursVariancePct}%
            </div>
          </div>
          <div className="mt-3 h-2 bg-gray-100 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full ${k.hoursVariancePct > 20 ? 'bg-sem-rojo' : 'bg-sem-verde'}`}
              style={{ width: `${Math.min((k.hoursActual / k.hoursPlanned) * 100, 100)}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────
export default function DashboardPage() {
  const { user } = useUser();
  const kpisQuery = useDashboardKpis();
  const timelineQuery = useDashboardTimeline();
  const findingsQuery = useRecentFindings();
  const deadlinesQuery = useUpcomingDeadlines();
  const { data: kpis, isLoading: kpisLoading } = kpisQuery;
  const { data: timeline, isLoading: timelineLoading } = timelineQuery;
  const { data: findings, isLoading: findingsLoading } = findingsQuery;
  const { data: deadlines } = deadlinesQuery;
  // Un cero o un «no hay» tras una carga fallida se lee como dato real
  const failed = [kpisQuery, timelineQuery, findingsQuery, deadlinesQuery].filter(q => q.error && !q.data);

  const greetingHour = new Date().getHours();
  const greeting = greetingHour < 12 ? 'Buenos días' : greetingHour < 18 ? 'Buenas tardes' : 'Buenas noches';

  // El Administrador de un despacho pequeño revisa y además trabaja los encargos: ve los dos paneles.
  const role = user?.role ?? '';
  const isManager = ['AUDIT_MANAGER', 'CAE', 'ADMIN', 'SUPER_ADMIN'].includes(role);
  const isAuditor = ['AUDITOR', 'SENIOR_AUDITOR', 'ADMIN'].includes(role);

  return (
    <div className="min-h-full">
      <Header title="Dashboard" />

      <div className="p-6 space-y-6">
        {/* Welcome */}
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-xl font-semibold text-gray-800">
              {greeting}, {user?.name?.split(' ')[0] ?? 'Auditor'} 👋
            </h2>
            <p className="text-sm text-gray-500 mt-0.5">
              {new Intl.DateTimeFormat('es-SV', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date())}
            </p>
          </div>
          <Link
            href="/dashboard/ai"
            className="flex items-center gap-2 rounded-xl bg-nc-accent px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-nc-accent-hover transition-colors"
          >
            <Bot className="h-4 w-4" />
            Consultar a Minerva IA
          </Link>
        </div>

        <PendingList />

        {failed.length > 0 && <LoadError error={failed[0].error} onRetry={() => failed.forEach(q => void q.refetch())} />}

        {/* KPI Grid — universal */}
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          <KpiCard
            title="Auditorías en Progreso"
            value={kpis?.auditsInProgress ?? '—'}
            icon={ClipboardList}
            variant="info"
            href="/dashboard/audits?status=IN_PROGRESS"
            loading={kpisLoading}
          />
          <KpiCard
            title="Hallazgos Abiertos"
            value={kpis?.openFindings ?? '—'}
            subtitle={kpis?.criticalFindings ? `${kpis.criticalFindings} críticos` : undefined}
            icon={AlertTriangle}
            variant={kpis?.criticalFindings ? 'danger' : 'warning'}
            href="/dashboard/findings"
            loading={kpisLoading}
          />
          <KpiCard
            title="PBC Vencidas"
            value={kpis?.overduePbcRequests ?? '—'}
            icon={Upload}
            variant={kpis?.overduePbcRequests ? 'danger' : 'default'}
            href="/dashboard/pbc?status=OVERDUE"
            loading={kpisLoading}
          />
          <KpiCard
            title="Cumplimiento del Plan"
            value={!kpis ? '—' : kpis.planComplianceRate === null ? 'Sin plan' : `${kpis.planComplianceRate}%`}
            subtitle={!kpis ? undefined : kpis.planTotal ? `${kpis.planDone} de ${kpis.planTotal} del plan del año con informe firmado` : 'No hay un plan aprobado para este año'}
            icon={TrendingUp}
            variant="success"
            href={kpis?.planTotal ? '/dashboard/plans' : undefined}
            loading={kpisLoading}
          />
        </div>

        {/* Panel por rol */}
        {isManager && (
          <div>
            <div className="flex items-center gap-2 mb-4">
              <BarChart3 className="h-4 w-4 text-nc-text" />
              <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">Vista gerencial</h2>
            </div>
            <ManagerPanel />
          </div>
        )}

        {isAuditor && (
          <div>
            <div className="flex items-center gap-2 mb-4">
              <Target className="h-4 w-4 text-nc-text" />
              <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">Mi trabajo</h2>
            </div>
            <AuditorPanel />
          </div>
        )}

        {/* Sección universal: timeline + deadlines + findings */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {/* AI Stats */}
          <div className="rounded-xl border border-nc-text bg-nc-text p-5 text-white shadow-sm">
            <div className="flex items-center gap-2 mb-3">
              <Bot className="h-5 w-5 text-white/90" />
              <span className="text-sm font-medium text-white/80">Motor IA — Este mes</span>
            </div>
            <p className="text-4xl font-bold">{kpis?.aiInteractionsThisMonth ?? 0}</p>
            <p className="text-sm text-white/80 mt-1">interacciones con agentes</p>
            <div className="mt-4 flex gap-2 text-xs text-white">
              <span className="rounded-[3px] bg-white/15 px-2 py-0.5">Minerva</span>
              <span className="rounded-[3px] bg-white/15 px-2 py-0.5">Scriptorium</span>
              <span className="rounded-[3px] bg-white/15 px-2 py-0.5">+12 agentes</span>
            </div>
          </div>

          {/* Upcoming deadlines */}
          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-gray-700">Vencimientos Próximos (14 días)</h3>
              <Calendar className="h-4 w-4 text-gray-400" />
            </div>
            <div className="space-y-2">
              {deadlines?.pbcDue?.slice(0, 3).map((item: any) => (
                <Link key={item.id} href={`/dashboard/pbc/${item.id}`} className="flex items-center gap-3 rounded-lg border border-nc-line bg-nc-panel px-3 py-2 hover:bg-nc-hover">
                  <Upload className="h-3.5 w-3.5 shrink-0 text-nc-muted" />
                  <div className="flex-1 min-w-0">
                    <p className="truncate text-xs font-medium text-gray-800">{item.title}</p>
                  </div>
                  <span className="shrink-0 text-[11px] font-medium text-nc-text">
                    {formatDate(item.dueDate)}
                  </span>
                </Link>
              ))}
              {deadlines?.auditsEnding?.slice(0, 2).map((item: any) => (
                <Link key={item.id} href={`/dashboard/audits/${item.id}`} className="flex items-center gap-3 rounded-lg border border-nc-line bg-nc-panel px-3 py-2 hover:bg-nc-hover">
                  <ClipboardList className="h-3.5 w-3.5 shrink-0 text-nc-muted" />
                  <div className="flex-1 min-w-0">
                    <p className="truncate text-xs font-medium text-gray-800">{item.title}</p>
                  </div>
                  <span className="shrink-0 text-[11px] font-medium text-nc-text">
                    {formatDate(item.endDate)}
                  </span>
                </Link>
              ))}
              {deadlines && !deadlines.pbcDue?.length && !deadlines.auditsEnding?.length && (
                <p className="text-sm text-gray-400 text-center py-4">Sin vencimientos próximos</p>
              )}
            </div>
          </div>
        </div>

        {/* Bottom: Timeline + Recent Findings */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Active Audits Timeline */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-gray-700">Auditorías Activas</h3>
              <Link href="/dashboard/audits" className="flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800">
                Ver todas <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
            {timelineLoading ? (
              <div className="space-y-3">
                {[1, 2, 3].map(i => <div key={i} className="h-16 animate-pulse rounded-lg bg-gray-100" />)}
              </div>
            ) : !timeline ? null : timeline.length === 0 ? (
              <p className="py-8 text-center text-sm text-gray-400">No hay auditorías activas</p>
            ) : (
              <div className="space-y-3">
                {timeline.slice(0, 5).map((audit: any) => (
                  <Link key={audit.id} href={`/dashboard/audits/${audit.id}`}
                    className="flex items-start gap-3 rounded-lg border border-gray-100 px-3 py-2.5 hover:border-blue-200 hover:bg-blue-50/50 transition-colors">
                    <div className="flex-1 min-w-0">
                      <p className="mt-0.5 text-xs font-medium text-gray-800 truncate">{audit.title}</p>
                      <p className="text-[10px] text-gray-400 mt-0.5">{audit.auditEntity?.name}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <span className={`inline-block rounded-[3px] px-2 py-0.5 text-[10px] font-medium ${STATUS_COLORS[audit.status] ?? semToneClass('neutral')}`}>
                        {STATUS_LABELS[audit.status] ?? audit.status}
                      </span>
                      <p className="mt-1 text-[10px] text-gray-400">hasta {formatDate(audit.endDate)}</p>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>

          {/* Recent Findings */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-gray-700">Hallazgos Recientes</h3>
              <Link href="/dashboard/findings" className="flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800">
                Ver todos <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
            {findingsLoading ? (
              <div className="space-y-3">
                {[1, 2, 3].map(i => <div key={i} className="h-14 animate-pulse rounded-lg bg-gray-100" />)}
              </div>
            ) : !findings ? null : findings.length === 0 ? (
              <p className="py-8 text-center text-sm text-gray-400">Sin hallazgos abiertos</p>
            ) : (
              <div className="space-y-2">
                {findings.slice(0, 6).map((finding: any) => (
                  <Link key={finding.id} href={`/dashboard/findings/${finding.id}`}
                    className="flex items-center gap-3 rounded-lg border border-gray-100 px-3 py-2 hover:border-blue-200 hover:bg-blue-50/50 transition-colors">
                    <RiskTag level={finding.severity} className="shrink-0 uppercase">{finding.severity}</RiskTag>
                    <div className="flex-1 min-w-0">
                      <p className="truncate text-xs font-medium text-gray-800">{finding.title}</p>
                      <p className="text-[10px] text-gray-400">{finding.audit?.title}</p>
                    </div>
                    {finding.isMaterial && (
                      <span className="shrink-0 text-[9px] font-bold text-gray-600 bg-gray-50 px-1.5 py-0.5 rounded">
                        MATERIAL
                      </span>
                    )}
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
