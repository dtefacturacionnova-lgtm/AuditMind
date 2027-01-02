'use client';
import { LoadError } from '@/components/LoadError';
import { LockableButton } from '@/components/LockableButton';
import { teamRoleLabel } from '@/lib/labels';
import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft, Lock, Calendar, Clock, Users, FileText,
  AlertTriangle, Upload, BadgeCheck, Edit2, ChevronRight, ChevronDown,
  TrendingUp, Target, Shield, Sparkles, Wand2, Loader2, X,
  ClipboardCopy, Check, ListChecks, Plus, Trash2, BarChart3,
  CheckCircle2, Circle, RotateCcw, Printer, Download, ShieldAlert, DollarSign, AlertCircle,
} from 'lucide-react';
import { Header } from '@/components/layout/Header';
import {
  useAudit, useUpdateAuditStatus, useTeamMemberRateOptions, useUpdateTeamMemberRate,
  useAddTeamMember, useUpdateTeamMember, useRemoveTeamMember, TEAM_ROLE_OPTIONS,
  useAuditBudgetReport,
  type BillingRateType,
} from '@/hooks/useAudits';
import { useOrgUsersList } from '@/hooks/useCapacity';
import { useCompetenciesRoster, CompetencyRosterEntry } from '@/hooks/useQaip';
import { useUser } from '@/hooks/useUser';
import { useAuditTimeEntries, useCreateTimeEntry, useDeleteTimeEntry } from '@/hooks/usePlans';
import { useHoursCloseSettings } from '@/hooks/useHoursClose';
import { useFindingsByAudit, SEVERITY_CONFIG, STATUS_CONFIG } from '@/hooks/useFindings';
import { RiskTag, FindingStatusTag } from '@/components/brand/NcTags';
import { SEM_NEUTRAL_CLASS, semToneClass } from '@/lib/brand/semaforo';
import { AUDIT_STATUS_TONE } from '@/lib/brand/status-visual';
import { ApiError, apiClient } from '@/lib/api-client';
import { formatDate, dateOnlyZone, formatMoney } from '@/lib/utils';
import { MinervaAuditPanel } from '@/components/audits/MinervaAuditPanel';
import { ExpedienteTab } from '@/components/audits/ExpedienteTab';
import { ScaffoldStatusBanner } from '@/components/audits/ScaffoldStatusBanner';
import { PbcAuditTab, ConfirmationsAuditTab } from '@/components/audits/AuditRequestTabs';
import { RollForwardModal }          from '@/components/audits/RollForwardModal';
import { SignOffMatrix }              from '@/components/audits/SignOffMatrix';
import { TrialBalanceTab }            from '@/components/audits/TrialBalanceTab';
import { PapersGraphView }            from '@/components/working-papers/PapersGraphView';
import { EvidenceGraphView }          from '@/components/working-papers/EvidenceGraphView';
import { ControlInternoTab }          from '@/components/audits/ControlInternoTab';
import { InvestigatorTab }            from '@/components/audits/InvestigatorTab';
import { useControlInternoSummary }   from '@/hooks/useControlInterno';
import { AiTestsOrchestratorModal }   from '@/components/audits/AiTestsOrchestratorModal';
import { WorkingPaperIndexReport }    from '@/components/audits/WorkingPaperIndexReport';
import { DestructiveRestoreModal }    from '@/components/audits/DestructiveRestoreModal';
import { DeleteAuditModal }           from '@/components/audits/DeleteAuditModal';
import { ClosedAuditNotice } from '@/components/audits/ClosedAuditNotice';
import { EditAuditData } from '@/components/audits/EditAuditData';
import { PendingList } from '@/components/dashboard/PendingList';

// Estado de la auditoría en el semáforo del manual de marca: en revisión = amarillo; cerrada y cancelada = gris; planificación y en progreso, neutros.
const STATUS_STYLES: Record<string, string> = Object.fromEntries(
  Object.entries(AUDIT_STATUS_TONE).map(([status, tone]) => [status, semToneClass(tone)]),
);

const STATUS_LABELS: Record<string, string> = {
  PLANNING: 'Planificación', IN_PROGRESS: 'En Progreso',
  REVIEW: 'En Revisión', CLOSED: 'Cerrada', CANCELLED: 'Cancelada',
};

const TYPE_LABELS: Record<string, string> = {
  FINANCIAL: 'Financiera', OPERATIONAL: 'Operacional', COMPLIANCE: 'Cumplimiento',
  IT: 'TI', FORENSIC: 'Forense', INTEGRATED: 'Integrada',
  FOLLOW_UP: 'Seguimiento', SPECIAL: 'Especial', ESG: 'ESG',
};

const STATUS_TRANSITIONS: Record<string, string[]> = {
  PLANNING: ['IN_PROGRESS'],
  IN_PROGRESS: ['REVIEW', 'CANCELLED'],
  REVIEW: ['CLOSED', 'IN_PROGRESS'],
  CLOSED: ['REVIEW'],
  CANCELLED: [],
};

const TAB_KEYS = ['overview', 'expediente', 'team', 'findings', 'pbc', 'confirmations', 'progress', 'hours', 'signoff', 'trial-balance', 'graph', 'evidence-graph', 'control-interno', 'investigador'] as const;
type Tab = (typeof TAB_KEYS)[number];

function StatCard({ icon: Icon, label, value, color, sub }: {
  icon: React.ElementType;
  label: string;
  value: number | string;
  color: string;
  sub?: string;
}) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4 flex items-center gap-3">
      <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${color}`}>
        <Icon className="h-5 w-5" />
      </div>
      <div>
        <p className="text-xs text-gray-500">{label}</p>
        <p className="text-xl font-bold text-gray-800">{value}</p>
        {sub && <p className="text-[10px] text-gray-400">{sub}</p>}
      </div>
    </div>
  );
}

export default function AuditDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<Tab>('overview');

  // Leer ?tab= de la URL al montar (ej. "Volver al Índice" → tab=expediente)
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t && (TAB_KEYS as readonly string[]).includes(t)) setActiveTab(t as Tab);
  }, []);
  const [showStatusModal,    setShowStatusModal]    = useState(false);
  const [statusComment,      setStatusComment]      = useState('');
  const [elegido,            setElegido]            = useState('');
  const [showRollForward,    setShowRollForward]    = useState(false);
  const [showIndexReport,    setShowIndexReport]    = useState(false);
  const [showAiTests,        setShowAiTests]        = useState(false);
  const [showDangerZone,     setShowDangerZone]     = useState(false);
  const [showDestructiveRestore, setShowDestructiveRestore] = useState(false);
  const [showDeleteAudit, setShowDeleteAudit] = useState(false);
  const [descargandoBackup,  setDescargandoBackup]  = useState(false);

  const { data: audit, isLoading, error: auditError, refetch: refetchAudit } = useAudit(id);
  const { hasRole: hasAuditRole } = useUser();
  const updateStatus = useUpdateAuditStatus();
  // Se consulta aquí (no solo dentro de ControlInternoTab) para decidir si la
  // pestaña se muestra — se auto-oculta si el encargo no tiene sembrado
  // ningún papel de la cadena de Control Interno. Mismo queryKey → sin fetch duplicado.
  const { data: controlInternoSummary } = useControlInternoSummary(id);
  const showControlInterno = (controlInternoSummary?.stages ?? []).some(s => s.available);

  if (isLoading) {
    return (
      <div className="flex flex-col h-screen bg-nc-bg">
        <Header />
        <div className="flex-1 flex items-center justify-center">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-nc-text" />
        </div>
      </div>
    );
  }

  if (!audit) {
    const gone = !auditError || (auditError instanceof ApiError && auditError.status === 404);
    if (!gone) {
      return (
        <div className="flex flex-col h-screen bg-nc-bg">
          <Header />
          <div className="p-6"><LoadError error={auditError} onRetry={() => void refetchAudit()} /></div>
        </div>
      );
    }
    return (
      <div className="flex flex-col h-screen bg-nc-bg">
        <Header />
        <div className="flex-1 flex items-center justify-center flex-col gap-3">
          <AlertTriangle className="h-12 w-12 text-gray-400" />
          <p className="text-gray-600">Auditoría no encontrada</p>
          <Link href="/dashboard/audits" className="text-nc-text font-medium hover:underline">
            Volver al listado
          </Link>
        </div>
      </div>
    );
  }

  const cerrada = audit.status === 'CLOSED';
  // Cambiar el estado (y reabrir) es de gerente o superior: el botón queda con candado para los demás.
  const nextStatuses = STATUS_TRANSITIONS[audit.status] ?? [];
  const faltaMotivo = cerrada && statusComment.trim().length < 10;
  const progressPct = audit.estimatedHours > 0
    ? Math.min(100, Math.round((audit.actualHours / audit.estimatedHours) * 100))
    : 0;

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: 'overview',      label: 'Resumen' },
    { key: 'progress',      label: '📊 Progreso' },
    { key: 'expediente',    label: '📁 Expediente' },
    { key: 'team',          label: 'Equipo',          count: audit.team?.length ?? 0 },
    { key: 'findings',      label: 'Hallazgos',        count: audit._count?.findings ?? 0 },
    { key: 'hours',         label: '⏱ Horas' },
    { key: 'pbc',           label: 'PBC',              count: audit._count?.pbcRequests ?? 0 },
    { key: 'confirmations', label: 'Confirmaciones',   count: audit._count?.externalConfirmations ?? 0 },
    { key: 'signoff',         label: '✍ Matriz de Firmas' },
    { key: 'trial-balance',  label: '📊 Balance' },
    { key: 'graph',          label: '🕸️ Mapa de papeles' },
    { key: 'evidence-graph', label: '🔎 Mapa de evidencia' },
    ...(showControlInterno ? [{ key: 'control-interno' as Tab, label: '🛡️ Control Interno' }] : []),
    ...(audit.isInvestigationMode ? [{ key: 'investigador' as Tab, label: '🕵️ Investigador' }] : []),
  ];

  async function handleStatusChange(newStatus: string) {
    try {
      await updateStatus.mutateAsync({ id, status: newStatus, comment: statusComment });
    } catch (err) {
      alert((err as Error).message || 'No se pudo cambiar el estado');
      return;
    }
    setShowStatusModal(false);
    setStatusComment('');
    setElegido('');
  }

  async function handleDescargarBackup() {
    if (!window.confirm('Este respaldo NO incluye las solicitudes de firma ni sus PDF firmados, la revisión de calidad del encargo, el informe de investigación ni las corridas automáticas de análisis. ¿Descargar?')) return;
    setDescargandoBackup(true);
    try {
      await apiClient.downloadFile(
        `/audits/${id}/backup`,
        `NovaAudiTech_Backup_${id.slice(0, 8)}.zip`,
      );
    } catch (err) {
      alert((err as Error).message || 'No se pudo descargar el respaldo');
    } finally {
      setDescargandoBackup(false);
    }
  }

  return (
    <div className="flex flex-col h-screen bg-nc-bg">
      <Header />

      <div className="flex-1 overflow-auto">
        {/* Breadcrumb + header */}
        <div className="bg-white border-b border-gray-200 px-6 py-4">
          <div className="max-w-7xl mx-auto">
            <nav className="flex items-center gap-2 text-sm text-gray-500 mb-3">
              <Link href="/dashboard" className="hover:text-gray-800">Dashboard</Link>
              <ChevronRight className="h-4 w-4" />
              <Link href="/dashboard/audits" className="hover:text-gray-800">Auditorías</Link>
              <ChevronRight className="h-4 w-4" />
              <span className="text-gray-800 font-medium truncate max-w-[240px]">{audit.title}</span>
            </nav>
            <ClosedAuditNotice auditId={id} closed={cerrada} />

            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <button
                  onClick={() => router.back()}
                  className="mt-1 p-1.5 rounded-lg hover:bg-gray-100 text-gray-500 flex-shrink-0"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h1 className="text-2xl font-bold text-gray-900 truncate">{audit.title}</h1>
                    {audit.isInvestigationMode && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] bg-red-100 text-red-700 text-xs font-medium border border-red-200">
                        <Lock className="h-3 w-3" />
                        Modo Investigación
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 mt-1 flex-wrap">
                    <span className="font-mono text-sm text-gray-500">{audit.code}</span>
                    <span className="text-gray-300">·</span>
                    <span className="text-sm text-gray-500">{TYPE_LABELS[audit.type] ?? audit.type}</span>
                    {audit.auditEntity && (
                      <>
                        <span className="text-gray-300">·</span>
                        <span className="text-sm text-gray-500">{audit.auditEntity.name}</span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-shrink-0">
                <span className={`px-3 py-1 rounded-[3px] text-sm font-medium ${STATUS_STYLES[audit.status] ?? SEM_NEUTRAL_CLASS}`}>
                  {STATUS_LABELS[audit.status] ?? audit.status}
                </span>
                {/* PDF Index */}
                <button
                  onClick={() => setShowIndexReport(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 text-sm font-medium hover:bg-slate-100 transition-colors"
                  title="Generar índice profesional de papeles de trabajo en PDF"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Índice PDF
                </button>
                {/* F6.1 Roll-forward */}
                <LockableButton
                  action="rollForward"
                  onClick={() => setShowRollForward(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 bg-gray-50 text-gray-700 text-sm font-medium hover:bg-gray-100 transition-colors"
                  title="Crear nueva auditoría copiando la estructura de esta"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Copiar al año siguiente
                </LockableButton>
                {/* BKP-06 — Backup completo del encargo (rol CAE o superior) */}
                <LockableButton
                  action="downloadBackup"
                  onClick={handleDescargarBackup}
                  disabled={descargandoBackup}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 text-sm font-medium hover:bg-emerald-100 disabled:opacity-50 transition-colors"
                  title="Descargar un respaldo del encargo — datos, archivos y referencias"
                >
                  {descargandoBackup ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  {descargandoBackup ? 'Generando…' : 'Respaldo'}
                </LockableButton>
                {/* PI.7d — Orquestador de pruebas IA */}
                <button
                  onClick={() => setShowAiTests(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 bg-gray-50 text-gray-700 text-sm font-medium hover:bg-gray-100 transition-colors"
                  title="Ejecutar todas las pruebas IA disponibles (Benford + COSO)"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Pruebas IA
                </button>
                {nextStatuses.length > 0 && (
                  <LockableButton
                    action="changeAuditStatus"
                    onClick={() => setShowStatusModal(true)}
                    className="px-3 py-1.5 bg-nc-accent text-white rounded-lg text-sm font-medium hover:bg-nc-accent-hover flex items-center gap-1.5"
                  >
                    <Edit2 className="h-3.5 w-3.5" />
                    Cambiar Estado
                  </LockableButton>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="max-w-7xl mx-auto px-6 py-6 space-y-6">
          {/* Armado del expediente: si falló (o sigue en curso) se avisa aquí; con el armado OK no se muestra nada. */}
          <ScaffoldStatusBanner auditId={audit.id} status={audit.scaffoldStatus} error={audit.scaffoldError} canRetry={hasAuditRole(['AUDIT_MANAGER'])} />
          <PendingList auditId={audit.id} />
          {/* KPI cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <StatCard icon={FileText} label="Papeles de Trabajo" value={audit._count?.workingPapers ?? 0} color="bg-blue-50 text-blue-600" />
            <StatCard
              icon={AlertTriangle}
              label="Hallazgos"
              value={audit._count?.findings ?? 0}
              color="border border-nc-line bg-nc-panel text-nc-muted"
              sub={(audit.recurringFindingsCount ?? 0) > 0 ? `+ ${audit.recurringFindingsCount} de seguimiento` : undefined}
            />
            <StatCard icon={Upload} label="Solicitudes PBC" value={audit._count?.pbcRequests ?? 0} color="border border-nc-line bg-nc-panel text-nc-muted" />
            <StatCard icon={BadgeCheck} label="Confirmaciones" value={audit._count?.externalConfirmations ?? 0} color="border border-nc-line bg-nc-panel text-nc-muted" />
          </div>

          {/* Tabs */}
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <div className="flex border-b border-gray-200 overflow-x-auto">
              {tabs.map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => {
                    setActiveTab(tab.key);
                    // La pestaña queda en la dirección: al recargar o volver se abre la misma.
                    window.history.replaceState(window.history.state, '', `?tab=${tab.key}`);
                  }}
                  className={`px-5 py-3 text-sm font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                    activeTab === tab.key
                      ? 'text-nc-text border-b-2 border-nc-text bg-blue-50/30'
                      : 'text-gray-500 hover:text-gray-800 hover:bg-gray-50'
                  }`}
                >
                  {tab.label}
                  {tab.count !== undefined && (
                    <span className={`px-1.5 py-0.5 rounded-[3px] text-xs ${
                      activeTab === tab.key ? 'bg-nc-accent text-white' : 'bg-gray-200 text-gray-600'
                    }`}>
                      {tab.count}
                    </span>
                  )}
                </button>
              ))}
            </div>

            <div className="p-6">
              {activeTab === 'overview' && (
                <>
                  {!cerrada && hasAuditRole(['AUDIT_MANAGER']) && <EditAuditData audit={audit} />}
                  <OverviewTab audit={audit} progressPct={progressPct} />
                </>
              )}
              {activeTab === 'progress' && (
                <AuditProgressTab audit={audit} progressPct={progressPct} />
              )}
              {activeTab === 'hours' && (
                <TimesheetTab auditId={id} />
              )}
              {activeTab === 'expediente' && (
                <ExpedienteTab
                  auditId={id}
                  auditTitle={audit.title}
                  templateId={audit.templateId}
                  onCreatePaper={(folderId) => {
                    router.push(`/dashboard/working-papers/new?auditId=${id}&folderId=${folderId}`);
                  }}
                />
              )}
              {activeTab === 'team' && (
                <TeamTab auditId={id} team={audit.team ?? []} />
              )}
              {activeTab === 'findings' && (
                <FindingsTab auditId={id} />
              )}
              {activeTab === 'pbc' && <PbcAuditTab auditId={id} />}
              {activeTab === 'confirmations' && <ConfirmationsAuditTab auditId={id} />}
              {/* F6.2 Sign-off matrix */}
              {activeTab === 'signoff' && (
                <SignOffMatrix auditId={id} />
              )}
              {/* F6.7 Trial Balance */}
              {activeTab === 'trial-balance' && (
                <TrialBalanceTab auditId={id} />
              )}
              {/* PI.4 — Mapa visual del grafo de conocimiento */}
              {activeTab === 'graph' && (
                <PapersGraphView auditId={id} />
              )}
              {/* Grafo de Evidencia — Fase 1 (Investigador Forense Multi-Modal) */}
              {activeTab === 'evidence-graph' && (
                <EvidenceGraphView auditId={id} />
              )}
              {/* Fase 6b Control Interno — cockpit (stepper + Ficha de Riesgo) */}
              {activeTab === 'control-interno' && (
                <ControlInternoTab auditId={id} />
              )}
              {/* Investigador Forense SHERLOCK — Fase 2b (núcleo mínimo) */}
              {activeTab === 'investigador' && (
                <InvestigatorTab auditId={id} />
              )}
            </div>
          </div>

          {/* BKP-12 — Zona de riesgo: restaurar backup SOBRE este encargo (destructivo, rol ADMIN+) */}
          <div className="rounded-xl border border-red-100 bg-red-50/40 overflow-hidden">
            <button
              onClick={() => setShowDangerZone(v => !v)}
              className="w-full flex items-center justify-between px-4 py-2.5 text-xs font-medium text-red-700 hover:bg-red-50 transition-colors"
            >
              <span className="flex items-center gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5" />
                Zona de riesgo
              </span>
              {showDangerZone ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
            {showDangerZone && (
              <div className="px-4 pb-4 pt-1">
                <p className="text-xs text-red-600/80 mb-3">
                  Restaurar un respaldo SOBRE este encargo sobrescribe todo su contenido actual — para
                  recuperarlo de un borrado o daño accidental, no para mover datos entre encargos.
                </p>
                <LockableButton
                  action="replaceOrDeleteAudit"
                  onClick={() => setShowDestructiveRestore(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-300 bg-white text-red-700 text-sm font-medium hover:bg-red-50 transition-colors"
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Restaurar respaldo sobre este encargo
                </LockableButton>

                <div className="mt-3 pt-3 border-t border-red-100">
                  <p className="text-xs text-red-600/80 mb-2">
                    Borrar este encargo por completo — papeles, hallazgos, horas, adjuntos, todo.
                    No queda nada que restaurar. No se puede deshacer.
                  </p>
                  <LockableButton
                    action="replaceOrDeleteAudit"
                    onClick={() => setShowDeleteAudit(true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-300 bg-white text-red-700 text-sm font-medium hover:bg-red-50 transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Borrar encargo por completo
                  </LockableButton>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Status change modal */}
      {showStatusModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6">
            <h3 className="text-lg font-bold text-gray-900 mb-1">{cerrada ? 'Reabrir auditoría' : 'Cambiar Estado'}</h3>
            <p className="text-sm text-gray-500 mb-4">
              {cerrada ? 'Escribe el motivo de la reapertura; quedará registrado con tu nombre.' : 'Selecciona el nuevo estado para esta auditoría.'}
            </p>

            <div className="space-y-2 mb-4">
              {nextStatuses.map((s) => (
                <button
                  key={s}
                  onClick={() => setElegido(s)}
                  aria-pressed={elegido === s}
                  className={`w-full flex items-center justify-between px-4 py-3 rounded-xl border-2 hover:border-nc-text hover:bg-blue-50/30 transition-colors text-left ${elegido === s ? 'border-nc-text bg-blue-50/30' : 'border-gray-200'}`}
                >
                  <span className="font-medium text-gray-800">{STATUS_LABELS[s] ?? s}</span>
                  <span className={`px-2 py-0.5 rounded-[3px] text-xs font-medium ${STATUS_STYLES[s] ?? SEM_NEUTRAL_CLASS}`}>
                    {STATUS_LABELS[s]}
                  </span>
                </button>
              ))}
            </div>

            {cerrada && (
              <textarea
                value={statusComment}
                onChange={(e) => setStatusComment(e.target.value)}
                placeholder="Motivo de la reapertura (al menos 10 caracteres)..."
                rows={3}
                className="w-full border border-gray-200 rounded-xl p-3 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-nc-text/30 mb-4"
              />
            )}
            {elegido === 'CANCELLED' && (
              <p role="alert" className="mb-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">
                Cancelar no se puede deshacer: la auditoría ya no podrá cambiar de estado, y su encargo de Cartera y las
                cuotas por cobrar pendientes también se cancelan.
              </p>
            )}
            {elegido === 'CLOSED' && (
              <p className="mb-4 text-sm text-amber-700">
                Al cerrar se bloquean los papeles, hallazgos y evidencias. Solo un gerente puede reabrir, dejando el motivo.
              </p>
            )}

            <button
              onClick={() => handleStatusChange(elegido)}
              disabled={!elegido || updateStatus.isPending || faltaMotivo}
              className="w-full mb-2 py-2 rounded-xl bg-nc-accent text-white text-sm font-medium hover:bg-nc-accent-hover disabled:opacity-50"
            >
              {updateStatus.isPending ? 'Guardando…' : elegido === 'CANCELLED' ? 'Sí, cancelar la auditoría' : 'Confirmar'}
            </button>
            <button
              onClick={() => { setShowStatusModal(false); setElegido(''); }}
              className="w-full py-2 rounded-xl border border-gray-200 text-gray-600 hover:bg-gray-50 text-sm font-medium"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* F6.1 Roll-forward modal */}
      {showRollForward && (
        <RollForwardModal
          auditId={id}
          sourceTitle={audit.title}
          sourceStartDate={audit.startDate}
          sourceEndDate={audit.endDate}
          onClose={() => setShowRollForward(false)}
        />
      )}

      {/* BKP-12 — Restauración destructiva */}
      {showDestructiveRestore && (
        <DestructiveRestoreModal
          auditId={id}
          auditTitle={audit.title}
          onClose={() => setShowDestructiveRestore(false)}
        />
      )}

      {/* Borrado completo de encargo (2026-08-20) */}
      {showDeleteAudit && (
        <DeleteAuditModal
          auditId={id}
          auditTitle={audit.title}
          onClose={() => setShowDeleteAudit(false)}
        />
      )}

      {/* PI.7d — AI Tests Orchestrator */}
      {showAiTests && (
        <AiTestsOrchestratorModal
          auditId={id}
          onClose={() => setShowAiTests(false)}
        />
      )}

      {/* Working Paper Index PDF Report */}
      {showIndexReport && (
        <WorkingPaperIndexReport
          auditId={id}
          onClose={() => setShowIndexReport(false)}
        />
      )}
    </div>
  );
}

// ─── Audit Program Modal ─────────────────────────────────────────────────────
interface AuditProcedure {
  ref?: string;
  id?: string;
  description: string;
  technique?: string;
  sample?: string;
  niaRef?: string;
  nia_reference?: string;   // alternate key
  tickMark?: string;
  time_estimate?: string;
  phase?: string;           // flat-array format
}

interface AuditProgramStep {
  section: string;
  procedures: AuditProcedure[];
}

interface AuditProgram {
  title?: string;
  objective?: string;         // singular (actual LLM output)
  objectives?: string[];      // plural (alternate)
  steps?: AuditProgramStep[]; // sectioned format (actual LLM output)
  procedures?: AuditProcedure[]; // flat format (fallback)
  totalProcedures?: number;
  total_procedures?: number;
  estimatedHours?: number;
  riskFocus?: string[];
  risk_areas?: string[];
  notes?: string;
}

interface GenerateProgramResponse {
  program: AuditProgram;
  model: string;
  tokens_used?: number;
}

function AuditProgramModal({
  audit,
  onClose,
}: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  audit: any;
  onClose: () => void;
}) {
  const [isGenerating, setIsGenerating] = useState(false);
  const [program, setProgram]           = useState<AuditProgram | null>(null);
  const [error, setError]               = useState('');
  const [aiModel, setAiModel]           = useState('');
  const [copied, setCopied]             = useState(false);

  async function generate() {
    setError('');
    setIsGenerating(true);
    try {
      const result = await apiClient.post<GenerateProgramResponse>(
        '/ai/scriptorium/audit-program',
        {
          auditTitle:        audit.title,
          auditType:         audit.type ?? 'OPERATIONAL',
          scope:             audit.scope,
          objectives:        audit.objectives,
          riskLevel:         audit.riskLevel,
          entityDescription: audit.auditEntity?.name,
        },
      );
      setProgram(result.program);
      setAiModel(result.model ?? '');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error al generar el programa.');
    } finally {
      setIsGenerating(false);
    }
  }

  async function copyToClipboard() {
    if (!program) return;
    const text = formatProgramAsText(program);
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  // Support both `steps` (sectioned) and flat `procedures` format
  const steps: AuditProgramStep[] = program?.steps
    ?? (program?.procedures ? [{ section: 'Procedimientos', procedures: program.procedures }] : []);
  const totalCount = program?.totalProcedures ?? program?.total_procedures
    ?? steps.reduce((s, st) => s + st.procedures.length, 0);
  const riskItems = program?.riskFocus ?? program?.risk_areas ?? [];
  const objectiveText = program?.objective
    ?? (program?.objectives ? program.objectives.join(' ') : '');

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-nc-accent flex items-center justify-center">
              <ListChecks className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 className="text-base font-bold text-gray-900">Programa de Auditoría</h2>
              <p className="text-xs text-gray-500">Generado por Scriptorium IA</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-gray-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-auto px-6 py-5">
          {!program && !isGenerating && (
            <div className="flex flex-col items-center justify-center py-12 gap-4 text-center">
              <div className="w-16 h-16 rounded-2xl bg-gray-50 border border-gray-200 flex items-center justify-center">
                <Wand2 className="w-8 h-8 text-gray-500" />
              </div>
              <div>
                <h3 className="font-semibold text-gray-800 mb-1">Generar programa de auditoría</h3>
                <p className="text-sm text-gray-500 max-w-sm">
                  Scriptorium analizará el contexto de esta auditoría y generará procedimientos
                  NIA organizados por fases, con estimados de tiempo y referencias normativas.
                </p>
              </div>
              {error && (
                <div className="flex items-center gap-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                  {error}
                </div>
              )}
              <button
                onClick={generate}
                className="flex items-center gap-2 px-6 py-2.5 bg-nc-accent text-white rounded-xl text-sm font-semibold hover:bg-nc-accent-hover transition-all shadow-sm"
              >
                <Sparkles className="w-4 h-4" />
                ✨ Generar con Scriptorium
              </button>
            </div>
          )}

          {isGenerating && (
            <div className="flex flex-col items-center justify-center py-16 gap-4">
              <div className="flex gap-1.5">
                {[0, 1, 2, 3, 4].map(i => (
                  <div key={i} className="w-2.5 h-2.5 rounded-full bg-gray-400 animate-bounce"
                    style={{ animationDelay: `${i * 100}ms` }} />
                ))}
              </div>
              <p className="text-sm text-gray-600 font-medium">Generando programa de auditoría…</p>
              <p className="text-xs text-gray-400">Scriptorium está analizando el contexto y redactando procedimientos NIA</p>
            </div>
          )}

          {program && !isGenerating && (
            <div className="space-y-5">
              {/* Program header */}
              {program.title && (
                <div className="bg-gray-50 border border-gray-200 rounded-xl p-4">
                  <h3 className="font-semibold text-gray-900 text-base">{program.title}</h3>
                  {aiModel && (
                    <p className="text-xs text-gray-500 mt-1">Generado con {aiModel}</p>
                  )}
                </div>
              )}

              {/* Objective */}
              {objectiveText && (
                <div>
                  <h4 className="text-sm font-semibold text-gray-700 uppercase tracking-wide mb-2">Objetivo</h4>
                  <p className="text-sm text-gray-600 leading-relaxed bg-gray-50 rounded-xl p-3">{objectiveText}</p>
                </div>
              )}

              {/* Stats row */}
              {(totalCount > 0 || program.estimatedHours) && (
                <div className="flex gap-3 flex-wrap">
                  {totalCount > 0 && (
                    <div className="bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 text-center">
                      <p className="text-lg font-bold text-gray-700">{totalCount}</p>
                      <p className="text-xs text-gray-500">Procedimientos</p>
                    </div>
                  )}
                  {program.estimatedHours && (
                    <div className="bg-blue-50 border border-blue-200 rounded-lg px-3 py-2 text-center">
                      <p className="text-lg font-bold text-blue-700">{program.estimatedHours}h</p>
                      <p className="text-xs text-blue-500">Horas estimadas</p>
                    </div>
                  )}
                </div>
              )}

              {/* Risk Focus */}
              {riskItems.length > 0 && (
                <div>
                  <h4 className="text-sm font-semibold text-gray-700 uppercase tracking-wide mb-2">Focos de Riesgo</h4>
                  <div className="flex flex-wrap gap-2">
                    {riskItems.map((area, i) => (
                      <span key={i} className="px-2.5 py-1 rounded-[3px] bg-orange-50 border border-orange-200 text-xs text-orange-700 font-medium">
                        {area}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Steps / Procedures */}
              {steps.length > 0 && (
                <div>
                  <h4 className="text-sm font-semibold text-gray-700 uppercase tracking-wide mb-3">
                    Programa de Trabajo
                  </h4>
                  <div className="space-y-4">
                    {steps.map((step, si) => (
                      <div key={si}>
                        <div className="flex items-center gap-2 mb-2">
                          <span className="w-2 h-2 rounded-full bg-nc-accent flex-shrink-0" />
                          <h5 className="text-sm font-semibold text-gray-800">{step.section}</h5>
                          <span className="text-xs text-gray-400">({step.procedures.length})</span>
                        </div>
                        <div className="ml-4 space-y-2">
                          {step.procedures.map((proc, i) => (
                            <div key={i} className="bg-gray-50 rounded-xl p-3 space-y-1.5">
                              <div className="flex items-start gap-2">
                                <span className="text-xs font-mono text-gray-400 flex-shrink-0 mt-0.5 min-w-[36px]">
                                  {proc.ref ?? proc.id ?? `${si + 1}.${i + 1}`}
                                </span>
                                <p className="text-sm text-gray-700 leading-relaxed">{proc.description}</p>
                              </div>
                              <div className="flex flex-wrap gap-1.5 ml-10">
                                {(proc.niaRef ?? proc.nia_reference) && (
                                  <span className="text-[11px] text-blue-600 bg-blue-50 border border-blue-100 px-2 py-0.5 rounded">
                                    {proc.niaRef ?? proc.nia_reference}
                                  </span>
                                )}
                                {proc.technique && (
                                  <span className="text-[11px] text-gray-600 bg-gray-50 border border-gray-100 px-2 py-0.5 rounded">
                                    {proc.technique}
                                  </span>
                                )}
                                {proc.sample && (
                                  <span className="text-[11px] text-gray-500 bg-gray-100 px-2 py-0.5 rounded">
                                    {proc.sample}
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Notes */}
              {program.notes && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-amber-700 uppercase tracking-wide mb-1">Notas</p>
                  <p className="text-sm text-amber-800">{program.notes}</p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-200 flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-2">
            {program && (
              <button
                onClick={generate}
                disabled={isGenerating}
                className="flex items-center gap-1.5 px-3 py-1.5 border border-gray-200 rounded-lg text-xs font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Regenerar
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {program && (
              <button
                onClick={copyToClipboard}
                className="flex items-center gap-1.5 px-3 py-1.5 border border-gray-200 rounded-lg text-xs font-medium text-gray-600 hover:bg-gray-50 transition-colors"
              >
                {copied ? (
                  <><Check className="w-3.5 h-3.5 text-emerald-500" /> Copiado</>
                ) : (
                  <><ClipboardCopy className="w-3.5 h-3.5" /> Copiar programa</>
                )}
              </button>
            )}
            <button
              onClick={onClose}
              className="px-4 py-1.5 bg-gray-100 hover:bg-gray-200 rounded-lg text-xs font-medium text-gray-700 transition-colors"
            >
              Cerrar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function formatProgramAsText(program: AuditProgram): string {
  const lines: string[] = [];
  if (program.title) lines.push(`# ${program.title}`, '');
  if (program.objective) lines.push('## Objetivo', program.objective, '');
  if (program.steps?.length) {
    lines.push('## Procedimientos');
    program.steps.forEach((step) => {
      lines.push(`\n### ${step.section}`);
      step.procedures.forEach((p, i) => {
        const ref = p.ref ?? p.id ?? String(i + 1);
        lines.push(`${ref}. ${p.description}`);
        if (p.niaRef ?? p.nia_reference) lines.push(`   Referencia: ${p.niaRef ?? p.nia_reference}`);
        if (p.technique) lines.push(`   Técnica: ${p.technique}`);
        if (p.sample) lines.push(`   Muestra: ${p.sample}`);
      });
    });
  } else if (program.procedures?.length) {
    lines.push('## Procedimientos');
    program.procedures.forEach((p, i) => {
      lines.push(`${i + 1}. ${p.description}`);
      if (p.niaRef ?? p.nia_reference) lines.push(`   Referencia: ${p.niaRef ?? p.nia_reference}`);
    });
  }
  if (program.riskFocus?.length) {
    lines.push('', '## Focos de Riesgo');
    program.riskFocus.forEach(r => lines.push(`- ${r}`));
  }
  if (program.notes) lines.push('', '## Notas', program.notes);
  return lines.join('\n');
}

// ─── OverviewTab ──────────────────────────────────────────────────────────────
function OverviewTab({ audit, progressPct }: { audit: any; progressPct: number }) {
  const [showProgramModal, setShowProgramModal] = useState(false);
  return (
    <div className="space-y-6">
      {/* MINERVA Coordinadora */}
      <MinervaAuditPanel
        audit={{
          id:             audit.id,
          title:          audit.title,
          type:           audit.type,
          status:         audit.status,
          riskLevel:      audit.riskLevel,
          scope:          audit.scope,
          objectives:     audit.objectives,
          estimatedHours: audit.estimatedHours ?? 0,
          actualHours:    audit.actualHours ?? 0,
          workingPapers:  audit._count?.workingPapers ?? 0,
          findings:       audit._count?.findings ?? 0,
          pbcRequests:    audit._count?.pbcRequests ?? 0,
          materialityGlobal: audit.materiality,
          riskModel:      audit.auditRiskModel,
        }}
      />

      {/* AI Audit Program Banner */}
      <div className="flex items-center justify-between bg-gray-50 border border-gray-200 rounded-xl px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-nc-accent flex items-center justify-center flex-shrink-0">
            <ListChecks className="w-5 h-5 text-white" />
          </div>
          <div>
            <p className="text-sm font-semibold text-gray-900">Programa de Auditoría con IA</p>
            <p className="text-xs text-gray-500">Genera procedimientos NIA organizados por fases en segundos</p>
          </div>
        </div>
        <button
          onClick={() => setShowProgramModal(true)}
          className="flex items-center gap-2 px-4 py-2 bg-nc-accent text-white rounded-xl text-sm font-semibold hover:bg-nc-accent-hover transition-all shadow-sm flex-shrink-0"
        >
          <Sparkles className="w-4 h-4" />
          ✨ Generar Programa
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Dates & Hours */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">Cronograma</h3>
        <div className="grid grid-cols-2 gap-3">
          <div className="bg-gray-50 rounded-xl p-3">
            <div className="flex items-center gap-1.5 text-xs text-gray-500 mb-1">
              <Calendar className="h-3.5 w-3.5" />
              Inicio
            </div>
            <p className="font-medium text-gray-800">{formatDate(audit.startDate) || '—'}</p>
          </div>
          <div className="bg-gray-50 rounded-xl p-3">
            <div className="flex items-center gap-1.5 text-xs text-gray-500 mb-1">
              <Calendar className="h-3.5 w-3.5" />
              Fin Estimado
            </div>
            <p className="font-medium text-gray-800">{formatDate(audit.endDate) || '—'}</p>
          </div>
        </div>

        {/* Hours progress */}
        <div className="bg-gray-50 rounded-xl p-4">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5 text-sm text-gray-600">
              <Clock className="h-4 w-4" />
              Horas de Trabajo
            </div>
            <span className="text-sm font-semibold text-gray-800">
              {audit.actualHours ?? 0} / {audit.estimatedHours ?? 0} h
            </span>
          </div>
          <div className="h-2 bg-gray-200 rounded-full overflow-hidden">
            <div
              className="h-full bg-nc-accent rounded-full transition-all"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <p className="text-xs text-gray-400 mt-1">{progressPct}% de las horas estimadas (no mide el trabajo terminado)</p>
        </div>

        {/* Scope */}
        {audit.scope && (
          <div>
            <h3 className="text-sm font-semibold text-gray-700 uppercase tracking-wide mb-2">Alcance</h3>
            <p className="text-sm text-gray-600 leading-relaxed bg-gray-50 rounded-xl p-3">{audit.scope}</p>
          </div>
        )}

        {/* Objectives */}
        {audit.objectives && (
          <div>
            <h3 className="text-sm font-semibold text-gray-700 uppercase tracking-wide mb-2">Objetivos</h3>
            <p className="text-sm text-gray-600 leading-relaxed bg-gray-50 rounded-xl p-3">{audit.objectives}</p>
          </div>
        )}
      </div>

      {/* Materiality & Risk */}
      <div className="space-y-4">
        {audit.materiality && (
          <div>
            <h3 className="text-sm font-semibold text-gray-700 uppercase tracking-wide mb-3 flex items-center gap-1.5">
              <Target className="h-4 w-4 text-gray-600" />
              Materialidad (NIA 320)
            </h3>
            <div className="space-y-2">
              {[
                { label: 'Materialidad Global (MG)', value: audit.materiality, color: 'border border-nc-line bg-nc-panel text-nc-text' },
                { label: 'Materialidad de Ejecución (ME)', value: audit.materialityExecution, color: 'border border-nc-line bg-nc-panel text-nc-text' },
                { label: 'Umbral de Acumulación (UAE)', value: audit.materialityAccumulation, color: 'border border-nc-line bg-nc-panel text-nc-text' },
              ].map((item) => (
                <div key={item.label} className="flex items-center justify-between bg-gray-50 rounded-xl p-3">
                  <span className="text-sm text-gray-600">{item.label}</span>
                  <span className={`px-2.5 py-0.5 rounded-[3px] text-xs font-bold font-mono ${item.color}`}>
                    {item.value ? formatMoney(item.value) : '—'}
                  </span>
                </div>
              ))}
              {audit.materialityBase && (
                <p className="text-xs text-gray-400 pl-1">Base: {audit.materialityBase}</p>
              )}
            </div>
          </div>
        )}

        {audit.auditRiskModel && (
          <div>
            <h3 className="text-sm font-semibold text-gray-700 uppercase tracking-wide mb-3 flex items-center gap-1.5">
              <Shield className="h-4 w-4 text-orange-600" />
              Modelo de Riesgo (NIA 200)
            </h3>
            <div className="space-y-2">
              {[
                { label: 'Riesgo Inherente (RI)', value: audit.auditRiskModel.inherentRisk },
                { label: 'Riesgo de Control (RC)', value: audit.auditRiskModel.controlRisk },
                { label: 'Riesgo de Detección (RD)', value: audit.auditRiskModel.detectionRisk },
                { label: 'Riesgo de Auditoría', value: audit.auditRiskModel.auditRisk },
              ].map((item) => (
                <div key={item.label} className="flex items-center justify-between bg-gray-50 rounded-xl p-3">
                  <span className="text-sm text-gray-600">{item.label}</span>
                  <span className="font-mono text-sm font-medium text-gray-800">
                    {item.value !== undefined ? `${(item.value * 100).toFixed(1)}%` : '—'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {audit.auditEntity && (
          <div>
            <h3 className="text-sm font-semibold text-gray-700 uppercase tracking-wide mb-3 flex items-center gap-1.5">
              <TrendingUp className="h-4 w-4 text-emerald-600" />
              Unidad Auditada
            </h3>
            <div className="bg-gray-50 rounded-xl p-4 space-y-2">
              <p className="font-medium text-gray-800">{audit.auditEntity.name}</p>
              {audit.auditEntity.category && (
                <p className="text-sm text-gray-500">{audit.auditEntity.category}</p>
              )}
              {audit.auditEntity.inherentRiskScore !== undefined && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-gray-400">Riesgo Inherente:</span>
                  <span className="text-xs font-bold text-orange-600">{audit.auditEntity.inherentRiskScore}/100</span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      </div>{/* end grid */}

      {/* Audit Program Modal */}
      {showProgramModal && (
        <AuditProgramModal audit={audit} onClose={() => setShowProgramModal(false)} />
      )}
    </div>
  );
}

function FindingsTab({ auditId }: { auditId: string }) {
  const { data: findings, isLoading, error, refetch } = useFindingsByAudit(auditId);

  const newHref = `/dashboard/findings/new?auditId=${auditId}`;

  const NewButton = () => (
    <Link
      href={newHref}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-nc-accent text-white rounded-lg text-sm font-medium hover:bg-nc-accent-hover transition-colors"
    >
      <Plus className="h-4 w-4" />
      Nuevo Hallazgo
    </Link>
  );

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">Hallazgos</h3>
        <NewButton />
      </div>

      {/* Loading skeleton */}
      {isLoading && (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-16 bg-gray-100 rounded-xl animate-pulse" />
          ))}
        </div>
      )}

      {/* Empty state */}
      {error && !findings && <LoadError error={error} onRetry={() => void refetch()} />}

      {findings?.length === 0 && (
        <div className="text-center py-12">
          <div className="w-14 h-14 rounded-2xl bg-gray-100 flex items-center justify-center mx-auto mb-4">
            <AlertTriangle className="h-7 w-7 text-gray-400" />
          </div>
          <p className="text-sm text-gray-500 mb-4">No hay hallazgos en esta auditoría</p>
          <NewButton />
        </div>
      )}

      {/* Findings list */}
      {!isLoading && findings && findings.length > 0 && (
        <div className="space-y-2">
          {findings.map((finding) => {
            const sev = SEVERITY_CONFIG[finding.severity];
            const sta = STATUS_CONFIG[finding.status];
            const score = finding.qualityScore ?? 0;
            const scoreBarColor = score >= 80 ? 'bg-sem-verde' : score >= 60 ? 'bg-sem-amarillo' : 'bg-sem-rojo';
            const isOverdue = finding.dueDate
              ? new Date(finding.dueDate) < new Date()
              : false;

            return (
              <Link
                key={finding.id}
                href={`/dashboard/findings/${finding.id}`}
                className="flex items-center gap-3 bg-gray-50 hover:bg-blue-50/40 border border-gray-200 hover:border-nc-text/20 rounded-xl px-4 py-3 transition-colors group"
              >
                {/* Severity badge */}
                <RiskTag level={finding.severity} className="flex-shrink-0">{sev.label}</RiskTag>

                {/* Title */}
                <span className="flex-1 text-sm font-medium text-gray-800 truncate min-w-0">
                  {finding.title}
                </span>

                {/* Status badge */}
                <FindingStatusTag status={finding.status} label={sta.label} className="flex-shrink-0" />

                {/* Quality score bar */}
                <div className="flex items-center gap-1.5 flex-shrink-0 w-20">
                  <div className="flex-1 h-1.5 bg-gray-200 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${scoreBarColor}`}
                      style={{ width: `${score}%` }}
                    />
                  </div>
                  <span className="text-xs text-gray-500 w-6 text-right">{score}</span>
                </div>

                {/* Due date */}
                {finding.dueDate && (
                  <span className={`text-xs flex-shrink-0 ${isOverdue ? 'text-red-600 font-medium' : 'text-gray-400'}`}>
                    {formatDate(finding.dueDate)}
                  </span>
                )}

                {/* Arrow */}
                <ChevronRight className="h-4 w-4 text-gray-400 flex-shrink-0 group-hover:text-nc-text transition-colors" />
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

const RATE_TYPE_LABELS: Record<BillingRateType, string> = {
  COST: 'Tarifa base (sugerida)', TIER1: 'Venta 1', TIER2: 'Venta 2', TIER3: 'Venta 3',
};

/** Selector inline de tarifa pactada — solo se monta (y solo dispara la
 *  consulta CAE-gated con los montos en $) cuando el usuario abre el editor,
 *  para no exponer el desglose de costeo a nadie que no lo esté editando. */
function TeamMemberRateEditor({ auditId, memberId, onClose }: { auditId: string; memberId: string; onClose: () => void }) {
  const { data, isLoading, isError } = useTeamMemberRateOptions(auditId, memberId);
  const update = useUpdateTeamMemberRate(auditId);

  async function choose(type: BillingRateType) {
    try {
      await update.mutateAsync({ memberId, billingRateType: type });
      onClose();
    } catch {
      // el error se refleja abajo vía update.isError
    }
  }

  return (
    <div className="mt-2 rounded-lg border border-gray-200 bg-white p-2.5 space-y-1.5">
      {isLoading && (
        <div className="flex items-center gap-2 text-xs text-gray-400 py-1">
          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Cargando tarifas…
        </div>
      )}
      {isError && (
        <p className="text-[11px] text-red-600">No se pudo cargar el perfil de costeo de este usuario.</p>
      )}
      {data && !data.hasCostProfile && (
        <p className="text-[11px] text-amber-600">
          Este usuario no tiene perfil de costeo para {data.year} — configúralo en Costeo y Tarifas primero.
        </p>
      )}
      {data?.hasCostProfile && data.year < new Date().getUTCFullYear() && (
        <p className="text-[11px] text-amber-600">Tarifas del perfil {data.year}: todavía no hay perfil del año en curso.</p>
      )}
      {data?.options.map((opt) => (
        <button
          key={opt.type}
          disabled={opt.amount === null || update.isPending}
          onClick={() => choose(opt.type)}
          className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs hover:bg-gray-50 disabled:opacity-40 disabled:hover:bg-transparent transition-colors"
        >
          <span className="text-gray-700">{opt.label}</span>
          <span className="font-mono font-semibold text-gray-800">
            {opt.amount !== null ? `${formatMoneyRate(opt.amount)}/hr` : '— no configurada —'}
          </span>
        </button>
      ))}
      {update.isError && (
        <p className="text-[11px] text-red-600 pt-1">{(update.error as Error)?.message ?? 'Error al asignar la tarifa'}</p>
      )}
      <button onClick={onClose} className="w-full text-[11px] text-gray-400 hover:text-gray-600 pt-1">
        Cancelar
      </button>
    </div>
  );
}

function formatMoneyRate(n: number): string {
  return new Intl.NumberFormat('es-SV', { style: 'currency', currency: 'USD' }).format(n);
}

/** Formulario para agregar un miembro nuevo — solo lista usuarios de la
 *  organización que todavía NO están en el equipo de este encargo. */
function competencyLabel(entry?: CompetencyRosterEntry): string {
  if (!entry) return '';
  const parts: string[] = [];
  if (entry.certifications.length > 0) parts.push(entry.certifications.map(c => c.type).join('/'));
  parts.push(`${entry.cpe.hours}h CPE${entry.cpe.compliant ? ' ✓' : ''}`);
  return ` — ${parts.join(' · ')}`;
}

function AddTeamMemberForm({
  auditId, existingUserIds, competencyByUserId,
}: {
  auditId: string;
  existingUserIds: Set<string>;
  competencyByUserId: Map<string, CompetencyRosterEntry>;
}) {
  const { data: orgUsers = [] } = useOrgUsersList();
  const addMember = useAddTeamMember(auditId);
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState('AUDITOR');
  const [error, setError] = useState('');

  const available = orgUsers.filter(u => !existingUserIds.has(u.id));

  async function handleAdd() {
    if (!userId) return;
    setError('');
    try {
      await addMember.mutateAsync({ userId, role });
      setUserId('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al agregar el miembro');
    }
  }

  return (
    <div className="bg-white rounded-xl border border-dashed border-gray-300 p-4">
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Agregar miembro</p>
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={userId}
          onChange={e => setUserId(e.target.value)}
          className="flex-1 min-w-[180px] border rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-nc-text/20 focus:border-nc-text"
        >
          <option value="">Seleccionar persona…</option>
          {available.map(u => (
            <option key={u.id} value={u.id}>
              {u.name} ({u.email}){competencyLabel(competencyByUserId.get(u.id))}
            </option>
          ))}
        </select>
        <select
          value={role}
          onChange={e => setRole(e.target.value)}
          className="border rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-nc-text/20 focus:border-nc-text"
        >
          {TEAM_ROLE_OPTIONS.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
        <button
          onClick={handleAdd}
          disabled={!userId || addMember.isPending}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-nc-accent text-white text-xs font-semibold rounded-lg hover:bg-nc-accent-hover disabled:opacity-50 transition-colors"
        >
          {addMember.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
          Agregar
        </button>
      </div>
      {available.length === 0 && (
        <p className="text-[11px] text-gray-400 mt-2">Todas las personas de la organización ya están en el equipo.</p>
      )}
      {error && <p className="text-[11px] text-red-600 mt-2">{error}</p>}
    </div>
  );
}

function TeamTab({ auditId, team }: { auditId: string; team: any[] }) {
  const { hasRole } = useUser();
  const canManageRates = hasRole(['CAE', 'ADMIN', 'SUPER_ADMIN']);
  const canManageTeam = hasRole(['AUDIT_MANAGER']);
  const [editingId, setEditingId] = useState<string | null>(null);

  const updateMember = useUpdateTeamMember(auditId);
  const removeMember = useRemoveTeamMember(auditId);
  const [removeError, setRemoveError] = useState('');

  // Competencia/CPE real por persona — mismo permiso que gestionar el equipo
  // (AUDIT_MANAGER+), para ayudar a elegir/evaluar al asignar (NIGC 1 Art. 32).
  const { data: roster } = useCompetenciesRoster(canManageTeam);
  const competencyByUserId = new Map((roster ?? []).map(r => [r.id, r]));

  async function handleRemove(memberId: string, memberName: string) {
    if (!window.confirm(`¿Quitar a "${memberName}" del equipo de este encargo?`)) return;
    setRemoveError('');
    try {
      await removeMember.mutateAsync(memberId);
    } catch (err) {
      setRemoveError(err instanceof Error ? err.message : 'Error al quitar al miembro');
    }
  }

  return (
    <div className="space-y-4">
      {canManageTeam && (
        <AddTeamMemberForm
          auditId={auditId}
          existingUserIds={new Set(team.map(m => m.userId))}
          competencyByUserId={competencyByUserId}
        />
      )}
      {removeError && (
        <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{removeError}</p>
      )}

      {!team.length ? (
        <div className="text-center py-12 text-gray-400">
          <Users className="h-10 w-10 mx-auto mb-2 opacity-50" />
          <p>No hay miembros en el equipo</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {team.map((member) => (
            <div key={member.id} className="bg-gray-50 rounded-xl p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-nc-accent flex items-center justify-center text-white font-semibold text-sm flex-shrink-0">
                  {member.user?.name?.charAt(0)?.toUpperCase() ?? '?'}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-gray-800 truncate">{member.user?.name ?? '—'}</p>
                  {canManageTeam ? (
                    <select
                      value={member.role}
                      disabled={updateMember.isPending}
                      onChange={e => updateMember.mutateAsync({ memberId: member.id, role: e.target.value })}
                      className="mt-0.5 text-xs text-gray-600 border border-gray-200 rounded px-1 py-0.5 -ml-1 focus:outline-none focus:ring-2 focus:ring-nc-text/20 focus:border-nc-text"
                    >
                      {TEAM_ROLE_OPTIONS.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                    </select>
                  ) : (
                    <p className="text-xs text-gray-500">{teamRoleLabel(member.role)}</p>
                  )}
                </div>
                {member.role === 'LEAD' && (
                  <span className="px-2 py-0.5 rounded-[3px] bg-nc-accent text-white text-xs flex-shrink-0">
                    Líder
                  </span>
                )}
                {canManageTeam && (
                  <button
                    onClick={() => handleRemove(member.id, member.user?.name ?? 'este miembro')}
                    disabled={removeMember.isPending}
                    title="Quitar del equipo"
                    className="text-gray-300 hover:text-red-600 transition-colors disabled:opacity-50 flex-shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>

              {canManageTeam && competencyByUserId.has(member.userId) && (
                <p className="mt-2 text-[11px] text-gray-400 truncate" title="Competencia/CPE registrada — ver tab Competencias y CPE en QAIP">
                  {competencyLabel(competencyByUserId.get(member.userId)).replace(/^ — /, '')}
                </p>
              )}

              <div className="mt-3 pt-3 border-t border-gray-200 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs text-gray-500">
                  <Clock className="w-3.5 h-3.5" />
                  Horas presupuestadas
                </span>
                {canManageTeam ? (
                  <input
                    type="number" min={0} step={0.5}
                    defaultValue={member.budgetedHours ?? ''}
                    placeholder="Sin definir"
                    disabled={updateMember.isPending}
                    onBlur={e => {
                      const v = e.target.value.trim();
                      if (v === '') return;
                      const n = Number(v);
                      if (member.budgetedHours === n) return;
                      updateMember.mutateAsync({ memberId: member.id, budgetedHours: n });
                    }}
                    className="w-20 text-right text-xs border border-gray-200 rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-nc-text/20 focus:border-nc-text"
                  />
                ) : (
                  <span className="text-xs font-mono text-gray-700">{member.budgetedHours ?? '—'}</span>
                )}
              </div>

              <div className="mt-2 pt-2 border-t border-gray-100 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs text-gray-500">
                  <DollarSign className="w-3.5 h-3.5" />
                  {RATE_TYPE_LABELS[(member.billingRateType as BillingRateType) ?? 'COST']}
                </span>
                {canManageRates && editingId !== member.id && (
                  <button
                    onClick={() => setEditingId(member.id)}
                    className="text-[11px] font-medium text-nc-text hover:underline"
                  >
                    Cambiar tarifa
                  </button>
                )}
              </div>

              {canManageRates && editingId === member.id && (
                <TeamMemberRateEditor auditId={auditId} memberId={member.id} onClose={() => setEditingId(null)} />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── L2.9: Audit Progress Dashboard ──────────────────────────────────────────
const STATUS_ORDER = ['PLANNING', 'IN_PROGRESS', 'REVIEW', 'CLOSED'];

function AuditProgressTab({ audit, progressPct }: { audit: any; progressPct: number }) {
  const startDate  = audit.startDate ? new Date(audit.startDate) : new Date(audit.createdAt);
  const activeDays = Math.floor((Date.now() - startDate.getTime()) / (1000 * 60 * 60 * 24));

  const currentIdx = STATUS_ORDER.indexOf(audit.status);

  return (
    <div className="space-y-5">
      {/* Status stepper */}
      <div className="bg-white rounded-xl border border-gray-200 p-5">
        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-4">Flujo de la auditoría</p>
        <div className="flex items-center gap-0">
          {STATUS_ORDER.map((s, i) => {
            const done    = i < currentIdx;
            const current = i === currentIdx;
            const future  = i > currentIdx;
            const labels: Record<string, string> = {
              PLANNING: 'Planificación', IN_PROGRESS: 'En Progreso',
              REVIEW: 'En Revisión', CLOSED: 'Cerrada',
            };
            return (
              <div key={s} className="flex items-center flex-1 min-w-0">
                <div className="flex flex-col items-center flex-shrink-0">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center border-2 transition-all ${
                    done    ? 'bg-sem-verde border-sem-verde text-sem-ink' :
                    current ? 'bg-blue-600 border-blue-600 text-white' :
                              'bg-white border-gray-200 text-gray-400'
                  }`}>
                    {done ? <CheckCircle2 className="w-4 h-4" /> : <Circle className="w-4 h-4" />}
                  </div>
                  <span className={`text-[10px] mt-1 font-medium text-center leading-tight max-w-[64px] ${
                    done ? 'text-nc-text' : current ? 'text-blue-700' : 'text-gray-400'
                  }`}>{labels[s]}</span>
                </div>
                {i < STATUS_ORDER.length - 1 && (
                  <div className={`flex-1 h-0.5 mx-1 ${i < currentIdx ? 'bg-sem-verde' : 'bg-gray-200'}`} />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          {
            label: '% Avance de horas',
            value: `${progressPct}%`,
            sub:   `${audit.actualHours ?? 0}h de ${audit.estimatedHours ?? 0}h`,
            color: progressPct >= 80 ? 'border-transparent bg-sem-rojo' : progressPct >= 50 ? 'border-transparent bg-sem-amarillo' : 'border-nc-line bg-nc-panel',
            textColor: progressPct >= 50 ? 'text-sem-ink' : 'text-nc-text',
            subColor: progressPct >= 50 ? 'text-sem-ink' : 'text-nc-muted',
            icon: <Clock className="w-5 h-5 opacity-60" />,
          },
          {
            label: 'Hallazgos',
            value: audit._count?.findings ?? 0,
            sub:   'Identificados en la auditoría',
            color: 'border-nc-line bg-nc-panel',
            textColor: 'text-nc-text',
            subColor: 'text-nc-muted',
            icon: <AlertTriangle className="w-5 h-5 opacity-60" />,
          },
          {
            label: 'Días activos',
            value: activeDays,
            sub:   `Desde ${startDate.toLocaleDateString('es-SV', { day: '2-digit', month: 'short', timeZone: dateOnlyZone(startDate) })}`,
            color: 'border-slate-200 bg-slate-50',
            textColor: 'text-slate-700',
            subColor: 'text-gray-400',
            icon: <Calendar className="w-5 h-5 opacity-60" />,
          },
          {
            label: 'Papeles de trabajo',
            value: audit._count?.workingPapers ?? 0,
            sub:   'En el expediente',
            color: 'border-nc-line bg-nc-panel',
            textColor: 'text-nc-text',
            subColor: 'text-nc-muted',
            icon: <FileText className="w-5 h-5 opacity-60" />,
          },
        ].map(card => (
          <div key={card.label} className={`rounded-xl border p-4 ${card.color}`}>
            <div className="flex items-start justify-between">
              <div>
                <p className={`text-xs mb-1 ${card.subColor}`}>{card.label}</p>
                <p className={`text-2xl font-black ${card.textColor}`}>{card.value}</p>
                <p className={`text-[11px] mt-1 ${card.subColor}`}>{card.sub}</p>
              </div>
              <span className={card.textColor}>{card.icon}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Hours progress bar */}
      {(audit.estimatedHours ?? 0) > 0 && (
        <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-2">
          <div className="flex justify-between text-sm">
            <span className="text-gray-600">Horas ejecutadas vs. planificadas</span>
            <span className="font-bold text-nc-text">
              {progressPct}%
            </span>
          </div>
          <div className="h-3 bg-gray-100 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${progressPct >= 90 ? 'bg-sem-rojo' : progressPct >= 60 ? 'bg-sem-amarillo' : 'bg-nc-accent'}`}
              style={{ width: `${Math.min(progressPct, 100)}%` }}
            />
          </div>
          <div className="flex justify-between text-xs text-gray-400">
            <span>{audit.actualHours ?? 0} h reales</span>
            <span>{audit.estimatedHours ?? 0} h planificadas</span>
          </div>
        </div>
      )}

      {/* Risk & dates */}
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Nivel de riesgo</p>
          {audit.riskLevel ? (
            <RiskTag level={audit.riskLevel} className="h-auto px-3 py-1 text-sm font-semibold">{audit.riskLevel}</RiskTag>
          ) : (
            <span className="text-sm text-gray-400">No definido</span>
          )}
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Fechas</p>
          <div className="space-y-1 text-xs text-gray-600">
            <div className="flex justify-between">
              <span className="text-gray-400">Inicio:</span>
              <span>{formatDate(audit.startDate) || '—'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-400">Fin planificado:</span>
              <span>{formatDate(audit.endDate) || '—'}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── L2.8: Timesheet ─────────────────────────────────────────────────────────
/** Cruza AuditTeam.budgetedHours (editable en la pestaña Equipo) contra las
 *  horas reales de TimeEntry, por persona — reemplaza el card anterior que
 *  leía Audit.estimatedHours, un total suelto sin desglose. */
function BudgetVsActualPanel({ auditId }: { auditId: string }) {
  const { hasRole } = useUser();
  const canSeeCost = hasRole(['CAE', 'ADMIN', 'SUPER_ADMIN']);
  const { data, isLoading } = useAuditBudgetReport(auditId);

  if (isLoading || !data) {
    return (
      <div className="bg-white rounded-xl border border-gray-200 p-4 flex items-center justify-center text-gray-300">
        <Loader2 className="w-4 h-4 animate-spin" />
      </div>
    );
  }

  const { totalPresupuestado, totalReal, variacionPct, sinPresupuesto, costoTotal, porPersona } = data;
  const pct = totalPresupuestado && totalPresupuestado > 0
    ? Math.round((totalReal / totalPresupuestado) * 100) : null;
  const tone = 'text-nc-text'; // el color del semáforo lo lleva la barra; el amarillo nunca es texto
  const barTone = pct === null ? 'bg-nc-accent' : pct >= 100 ? 'bg-sem-rojo' : pct >= 80 ? 'bg-sem-amarillo' : 'bg-nc-accent';
  // Horas que el costo real NO refleja: sin perfil de costeo (sin costear) o con perfil de costo/hora $0 (p. ej. sin horas netas de disponibilidad).
  const horasSinCostear = canSeeCost ? porPersona.reduce((s, p) => s + (p.horasSinCostear ?? 0), 0) : 0;
  const horasCostoCero  = canSeeCost ? porPersona.reduce((s, p) => s + (p.horasCostoCero ?? 0), 0) : 0;

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-xs font-semibold text-gray-700">Presupuesto vs. Real</p>
        {sinPresupuesto > 0 && (
          <span className="text-[11px] text-amber-600">
            {sinPresupuesto} persona(s) sin presupuesto asignado — defínelo en la pestaña Equipo
          </span>
        )}
      </div>

      {totalPresupuestado !== null ? (
        <>
          <div className="flex justify-between text-sm">
            <span className="text-gray-600 font-medium">Horas reales vs. presupuestadas</span>
            <span className={`font-bold ${tone}`}>
              {totalReal.toFixed(1)}h / {totalPresupuestado.toFixed(1)}h {pct !== null && `(${pct}%)`}
            </span>
          </div>
          <div className="h-2.5 bg-gray-100 rounded-full overflow-hidden">
            <div className={`h-full rounded-full ${barTone}`} style={{ width: `${Math.min(pct ?? 0, 100)}%` }} />
          </div>
          {variacionPct !== null && (
            <p className="text-[11px] text-gray-400">
              Variación: {variacionPct > 0 ? '+' : ''}{variacionPct}% {variacionPct > 0 ? 'sobre presupuesto' : 'bajo presupuesto'}
            </p>
          )}
          {canSeeCost && (
            <p className="text-xs text-gray-500 pt-1 border-t border-gray-50">
              Costo real acumulado:{' '}
              <span className="font-semibold text-gray-800">
                {costoTotal != null ? formatMoneyRate(costoTotal) : '— sin costeo configurado —'}
              </span>
            </p>
          )}
        </>
      ) : (
        <p className="text-xs text-gray-400">
          Nadie del equipo tiene horas presupuestadas todavía — defínelas en la pestaña Equipo para ver el avance aquí.
        </p>
      )}

      {(horasSinCostear > 0 || horasCostoCero > 0) && (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 space-y-0.5">
          <p className="font-semibold">El costo real está incompleto.</p>
          {horasSinCostear > 0 && (
            <p>{horasSinCostear.toFixed(1)}h sin costear: la persona no tiene perfil de costeo del año en que registró las horas (Administración → Perfiles de costeo).</p>
          )}
          {horasCostoCero > 0 && (
            <p>{horasCostoCero.toFixed(1)}h costeadas a $0: el perfil de costeo tiene costo por hora en $0 (suele faltar la disponibilidad neta). Esas horas no suman costo hasta corregir el perfil.</p>
          )}
        </div>
      )}

      {porPersona.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-gray-100 mt-1">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-100">
                <th className="text-left px-3 py-2 font-semibold text-gray-500">Persona</th>
                <th className="text-right px-3 py-2 font-semibold text-gray-500">Presupuestadas</th>
                <th className="text-right px-3 py-2 font-semibold text-gray-500">Reales</th>
                {canSeeCost && <th className="text-right px-3 py-2 font-semibold text-gray-500">Costo real</th>}
              </tr>
            </thead>
            <tbody>
              {porPersona.map(p => (
                <tr key={p.userId} className="border-b border-gray-50 last:border-0">
                  <td className="px-3 py-2 text-gray-700">
                    {p.userName}
                    {!p.enEquipo && <span className="ml-1.5 text-[10px] text-amber-600">(fuera del equipo)</span>}
                  </td>
                  <td className="px-3 py-2 text-right text-gray-600">
                    {p.horasPresupuestadas !== null ? `${p.horasPresupuestadas.toFixed(1)}h` : <span className="text-gray-300">—</span>}
                  </td>
                  <td className="px-3 py-2 text-right font-medium text-gray-800">{p.horasReales.toFixed(1)}h</td>
                  {canSeeCost && (
                    <td className="px-3 py-2 text-right text-gray-600">
                      {p.costoReal != null ? formatMoneyRate(p.costoReal) : <span className="text-gray-300" title="Sin perfil de costeo para el año en que se registraron las horas">—</span>}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function TimesheetTab({ auditId }: { auditId: string }) {
  const { data: entries = [], isLoading } = useAuditTimeEntries(auditId);
  const createEntry = useCreateTimeEntry();
  const deleteEntry = useDeleteTimeEntry();
  const { data: closeSettings } = useHoursCloseSettings();
  const requireDesc = !!closeSettings?.enabled; // con el cierre de horas activo, las horas de cliente piden descripción
  // Hoy en la fecha LOCAL (toISOString() usa UTC: después de las 18:00 en El Salvador proponía mañana).
  const [date, setDate]   = useState(() => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  });
  const [hours, setHours] = useState('');
  const [desc, setDesc]   = useState('');
  const [error, setError] = useState<string | null>(null);
  const totalHours = entries.reduce((s, e) => s + e.hours, 0);

  const handleAdd = async () => {
    if (!hours || +hours <= 0) return;
    if (requireDesc && desc.trim().length < 5) {
      setError('Escribe una descripción de al menos 5 caracteres: el cierre de horas la exige como respaldo.');
      return;
    }
    setError(null);
    try {
      await createEntry.mutateAsync({ auditId, workDate: date, hours: +hours, description: desc.trim() || undefined });
      setHours('');
      setDesc('');
    } catch (e) {
      setError((e as Error).message); // p. ej. «El mes 2026-09 de estas horas está cerrado…»
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    try { await deleteEntry.mutateAsync(id); } catch (e) { setError((e as Error).message); }
  };

  return (
    <div className="space-y-4">
      {/* Add entry form */}
      <div className="bg-slate-50 rounded-xl border border-slate-200 p-4">
        <p className="text-xs font-semibold text-slate-700 mb-3">Registrar horas trabajadas</p>
        <div className="flex gap-2 flex-wrap">
          <input type="date" value={date} onChange={e => setDate(e.target.value)}
            className="rounded-lg border border-gray-200 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500" />
          <input type="number" min="0.5" max="24" step="0.5" placeholder="Horas (ej. 8)"
            value={hours} onChange={e => setHours(e.target.value)}
            className="w-32 rounded-lg border border-gray-200 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500" />
          <input type="text" placeholder={requireDesc ? 'Descripción del trabajo (obligatoria)…' : 'Descripción del trabajo…'}
            value={desc} onChange={e => setDesc(e.target.value)}
            className="flex-1 min-w-[180px] rounded-lg border border-gray-200 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
            onKeyDown={e => e.key === 'Enter' && handleAdd()} />
          <button onClick={handleAdd} disabled={!hours || createEntry.isPending}
            className="px-4 py-2 bg-blue-600 text-white text-xs font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5" />
            {createEntry.isPending ? 'Guardando…' : 'Registrar'}
          </button>
        </div>
        {error && (
          <p className="mt-2 flex items-start gap-1.5 text-xs font-medium text-red-600">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-px" /> {error}
          </p>
        )}
      </div>

      {/* Presupuesto vs. Real — reemplaza el card anterior que leía Audit.estimatedHours */}
      <BudgetVsActualPanel auditId={auditId} />

      {/* Entries list */}
      {isLoading ? (
        <div className="flex justify-center py-8">
          <div className="w-6 h-6 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : entries.length === 0 ? (
        <div className="text-center py-10 text-gray-400">
          <Clock className="w-10 h-10 mx-auto mb-2 opacity-25" />
          <p className="text-sm font-medium">Sin horas registradas</p>
          <p className="text-xs mt-1">Registra el tiempo dedicado a esta auditoría.</p>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200">
                <th className="text-left px-4 py-2.5 font-semibold text-gray-600">Fecha</th>
                <th className="text-right px-4 py-2.5 font-semibold text-gray-600">Horas</th>
                <th className="text-left px-4 py-2.5 font-semibold text-gray-600">Descripción</th>
                <th className="px-3 py-2.5"></th>
              </tr>
            </thead>
            <tbody>
              {entries.map(e => (
                <tr key={e.id} className="border-b border-gray-50 last:border-0 hover:bg-gray-50/50">
                  <td className="px-4 py-2.5 text-gray-600 whitespace-nowrap">
                    {new Date(e.workDate).toLocaleDateString('es-SV', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })}
                  </td>
                  <td className="px-4 py-2.5 text-right font-bold text-gray-800">{e.hours}h</td>
                  <td className="px-4 py-2.5 text-gray-600">{e.description ?? <span className="text-gray-300">—</span>}</td>
                  <td className="px-3 py-2.5 text-right">
                    <button onClick={() => handleDelete(e.id)}
                      disabled={deleteEntry.isPending}
                      className="text-gray-300 hover:text-red-500 transition-colors">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
              <tr className="bg-gray-50 border-t border-gray-200">
                <td className="px-4 py-2.5 font-semibold text-gray-700">Total</td>
                <td className="px-4 py-2.5 text-right font-black text-gray-900">{totalHours.toFixed(1)}h</td>
                <td colSpan={2} />
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
