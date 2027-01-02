'use client';

import { LoadError } from '@/components/LoadError';
import { LockableButton, RoleNote } from '@/components/LockableButton';
import { useUser } from '@/hooks/useUser';
import { missingRoleFor } from '@/lib/permissions';
import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useMutation } from '@tanstack/react-query';
import {
  ArrowLeft, AlertTriangle, CheckCircle2, Clock, Send,
  ThumbsUp, ThumbsDown, UserPlus, MessageSquare, Shield,
  TrendingUp, FileText, ChevronRight, Lock, RefreshCw,
  Star, Edit3, X, Check, Sparkles, ChevronDown, ChevronUp, Loader2, Plus,
} from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { ApiError, apiClient } from '@/lib/api-client';
import {
  useFinding,
  useUpdateFinding,
  useSubmitFinding,
  useApproveFinding,
  useRejectFinding,
  useAssignFindingResponsible,
  useCloseFinding,
  useAcceptFindingRisk,
  useReopenFinding,
  useManagementResponse,
  useFindingRecurrence,
  useAddFindingComment,
  useCreateFindingAction,
  useUpdateFindingAction,
  SEVERITY_CONFIG,
  STATUS_CONFIG,
  ACTION_STATUS_CONFIG,
  qualityScoreColor,
  qualityScoreBg,
  type FindingStatus,
  type FindingAction,
  type ActionStatus,
  type Finding,
} from '@/hooks/useFindings';
import { useAssignableUsers, useOrgUsersList } from '@/hooks/useCapacity';
import { formatDate, cn, dateOnlyZone, isPastDue } from '@/lib/utils';
import { SEMAFORO } from '@/lib/brand/semaforo';
import { RiskTag, FindingStatusTag } from '@/components/brand/NcTags';

// ─── AI Improve Modal ─────────────────────────────────────────────────────────

interface ImprovedFinding {
  title?: string;
  condition?: string;
  criteria?: string;
  cause?: string;
  effect?: string;
  risk?: string;
  recommendation?: string;
  improvements_summary?: string[];
}

function ImproveWithAIModal({
  finding,
  onClose,
  onApply,
}: {
  finding: Finding;
  onClose: () => void;
  onApply: (improved: ImprovedFinding) => void;
}) {
  const [result, setResult] = useState<{ improved: ImprovedFinding; model: string; tokens_used: number } | null>(null);
  const [expandedField, setExpandedField] = useState<string | null>(null);
  const [omitidos, setOmitidos] = useState<string[]>([]);

  const improveMutation = useMutation({
    mutationFn: () =>
      apiClient.post<{ improved: ImprovedFinding; model: string; tokens_used: number }>(
        '/ai/scriptorium/improve-finding',
        {
          finding: {
            title:          finding.title,
            condition:      finding.condition,
            criteria:       finding.criteria,
            cause:          finding.cause,
            effect:         finding.effect,
            risk:           finding.risk,
            recommendation: finding.recommendation,
            severity:       finding.severity,
            auditTitle:     finding.audit?.title,
            auditType:      finding.audit?.type,
          },
        },
      ),
    onSuccess: (data) => setResult(data),
  });

  const FIELDS: { key: keyof ImprovedFinding; label: string }[] = [
    { key: 'title',          label: 'Título' },
    { key: 'condition',      label: 'Condición' },
    { key: 'criteria',       label: 'Criterio' },
    { key: 'cause',          label: 'Causa' },
    { key: 'effect',         label: 'Efecto' },
    { key: 'risk',           label: 'Riesgo' },
    { key: 'recommendation', label: 'Recomendación' },
  ];

  const original: Record<string, string | undefined> = {
    title:          finding.title,
    condition:      finding.condition,
    criteria:       finding.criteria,
    cause:          finding.cause,
    effect:         finding.effect,
    risk:           finding.risk,
    recommendation: finding.recommendation,
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-2">
            <div className="p-1.5 bg-gray-100 rounded-lg">
              <Sparkles className="h-4 w-4 text-gray-600" />
            </div>
            <div>
              <h2 className="text-base font-bold text-gray-900">Mejorar con IA — Scriptorium</h2>
              <p className="text-xs text-gray-400">Redacción profesional manteniendo todos los hechos</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {!result && !improveMutation.isPending && (
            <div className="space-y-4">
              <div className="p-4 bg-gray-50 rounded-xl border border-gray-100">
                <p className="text-sm text-gray-800 font-medium mb-1">¿Qué mejora Scriptorium?</p>
                <ul className="text-sm text-gray-700 space-y-1 list-disc list-inside">
                  <li>Precisión técnica del lenguaje de auditoría</li>
                  <li>Citas normativas específicas en el Criterio</li>
                  <li>Cuantificación del impacto en el Efecto</li>
                  <li>Recomendaciones específicas y accionables con plazos</li>
                  <li>Estructura lógica C-C-C-E-R-R</li>
                </ul>
              </div>
              <p className="text-xs text-gray-400 text-center">
                Scriptorium (Gemini 2.5 Flash) · Los hechos del auditor se mantienen intactos
              </p>
            </div>
          )}

          {improveMutation.isPending && (
            <div className="flex flex-col items-center justify-center py-12 gap-3">
              <div className="relative">
                <div className="w-12 h-12 rounded-full border-4 border-gray-100 border-t-gray-600 animate-spin" />
                <Sparkles className="absolute inset-0 m-auto h-5 w-5 text-gray-600" />
              </div>
              <p className="text-sm font-medium text-gray-600">Scriptorium está mejorando el hallazgo…</p>
              <p className="text-xs text-gray-400">Esto toma 10-20 segundos</p>
            </div>
          )}

          {improveMutation.isError && (
            <div className="p-4 bg-red-50 rounded-xl border border-red-200 text-sm text-red-700">
              Error al procesar. Verifica que el AI Service está activo en puerto 3003.
            </div>
          )}

          {result && (
            <div className="space-y-3">
              {/* Improvements summary */}
              {result.improved.improvements_summary && result.improved.improvements_summary.length > 0 && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl">
                  <p className="text-xs font-semibold text-emerald-800 mb-1.5">Mejoras aplicadas:</p>
                  <ul className="space-y-0.5">
                    {result.improved.improvements_summary.map((s, i) => (
                      <li key={i} className="flex items-start gap-1.5 text-xs text-emerald-700">
                        <Check className="h-3.5 w-3.5 flex-shrink-0 mt-0.5" />
                        {s}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Field diffs */}
              {FIELDS.map(({ key, label }) => {
                const orig = original[key as string];
                const improved = result.improved[key];
                if (!improved || Array.isArray(improved)) return null;
                const changed = orig?.trim() !== improved.trim();
                const isExpanded = expandedField === key;

                return (
                  <div key={key} className={`rounded-xl border overflow-hidden ${changed ? 'border-gray-200' : 'border-gray-100'}`}>
                    <button
                      onClick={() => setExpandedField(isExpanded ? null : key)}
                      className="w-full flex items-center justify-between px-4 py-2.5 bg-gray-50 hover:bg-gray-100 transition-colors"
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-gray-700">{label}</span>
                        {changed && (
                          <span className="px-1.5 py-0.5 rounded-[3px] text-[10px] font-medium bg-gray-100 text-gray-700">
                            Mejorado
                          </span>
                        )}
                        {!changed && (
                          <span className="px-1.5 py-0.5 rounded-[3px] text-[10px] font-medium bg-gray-200 text-gray-500">
                            Sin cambios
                          </span>
                        )}
                      </div>
                      {isExpanded ? <ChevronUp className="h-3.5 w-3.5 text-gray-400" /> : <ChevronDown className="h-3.5 w-3.5 text-gray-400" />}
                    </button>

                    {changed && (
                      <label className="flex items-center gap-2 px-4 py-1.5 text-xs text-gray-600 border-t border-gray-100">
                        <input
                          type="checkbox"
                          checked={!omitidos.includes(key)}
                          onChange={() => setOmitidos(o => (o.includes(key) ? o.filter(k => k !== key) : [...o, key]))}
                        />
                        Usar el texto mejorado
                      </label>
                    )}
                    {isExpanded && (
                      <div className="p-4 space-y-3">
                        {orig && (
                          <div>
                            <p className="text-[10px] font-semibold text-gray-400 mb-1 uppercase">Original</p>
                            <p className="text-xs text-gray-500 leading-relaxed bg-gray-50 p-2 rounded-lg">{orig}</p>
                          </div>
                        )}
                        <div>
                          <p className="text-[10px] font-semibold text-gray-600 mb-1 uppercase">Mejorado</p>
                          <p className="text-xs text-gray-700 leading-relaxed bg-gray-50 p-2 rounded-lg border border-gray-100">{improved}</p>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

              <p className="text-center text-xs text-gray-400">
                Modelo: {result.model} · {result.tokens_used.toLocaleString()} tokens
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-100 flex items-center justify-between flex-shrink-0">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">
            {result ? 'Cerrar sin aplicar' : 'Cancelar'}
          </button>
          <div className="flex gap-2">
            {!result ? (
              <button
                onClick={() => improveMutation.mutate()}
                disabled={improveMutation.isPending}
                className="flex items-center gap-2 px-5 py-2 bg-nc-accent text-white rounded-xl text-sm font-medium hover:bg-nc-accent-hover disabled:opacity-50 transition-colors"
              >
                {improveMutation.isPending
                  ? <Loader2 className="h-4 w-4 animate-spin" />
                  : <Sparkles className="h-4 w-4" />
                }
                {improveMutation.isPending ? 'Procesando…' : 'Mejorar con Scriptorium'}
              </button>
            ) : (
              <button
                onClick={() => {
                  onApply(Object.fromEntries(Object.entries(result.improved).filter(([k]) => !omitidos.includes(k))) as ImprovedFinding);
                  onClose();
                }}
                className="flex items-center gap-2 px-5 py-2 bg-emerald-600 text-white rounded-xl text-sm font-medium hover:bg-emerald-700 transition-colors"
              >
                <Check className="h-4 w-4" />
                Aplicar lo seleccionado
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Quality Score Ring ───────────────────────────────────────────────────────
function QualityRing({ score }: { score: number }) {
  const r = 26;
  const circ = 2 * Math.PI * r;
  const fill = (score / 100) * circ;
  const color = score >= 80 ? SEMAFORO.verde : score >= 60 ? SEMAFORO.amarillo : SEMAFORO.rojo;
  return (
    <div className="relative w-16 h-16">
      <svg viewBox="0 0 60 60" className="w-full h-full -rotate-90">
        <circle cx="30" cy="30" r={r} fill="none" stroke="var(--nc-line)" strokeWidth="5" />
        <circle
          cx="30" cy="30" r={r} fill="none"
          stroke={color} strokeWidth="5"
          strokeDasharray={`${fill} ${circ}`}
          strokeLinecap="round"
          style={{ transition: 'stroke-dasharray 0.6s ease' }}
        />
      </svg>
      <span className={`absolute inset-0 flex items-center justify-center text-sm font-bold ${qualityScoreColor(score)}`}>
        {score}
      </span>
    </div>
  );
}

// ─── Section block ────────────────────────────────────────────────────────────
function Section({ label, value, editable, onSave }: {
  label: string;
  value: string;
  editable?: boolean;
  onSave?: (val: string) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // El editor se cierra solo si el servidor guardó: si falla, el texto sigue en pantalla.
  async function save() {
    setSaving(true);
    setError('');
    try {
      await onSave?.(draft);
      setEditing(false);
    } catch (e) {
      setError((e as Error).message || 'No se pudo guardar');
    } finally {
      setSaving(false);
    }
  }

  if (!value && !editable) return null;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{label}</p>
        {editable && !editing && (
          <button onClick={() => { setDraft(value); setEditing(true); }}
            className="text-xs text-blue-500 hover:text-blue-700">
            <Edit3 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      {editing ? (
        <div className="space-y-2">
          <textarea
            value={draft}
            onChange={e => setDraft(e.target.value)}
            rows={4}
            className="w-full px-3 py-2 text-sm border border-blue-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
          />
          {error && <p role="alert" className="text-xs text-red-600">No se pudo guardar: {error}. Su texto sigue aquí.</p>}
          <div className="flex gap-2 justify-end">
            <button onClick={() => { setError(''); setEditing(false); }} className="px-3 py-1 text-xs border border-gray-200 rounded-lg hover:bg-gray-50">
              Cancelar
            </button>
            <button
              onClick={save}
              disabled={saving}
              className="px-3 py-1 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? 'Guardando…' : 'Guardar'}
            </button>
          </div>
        </div>
      ) : (
        <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-wrap">
          {value || (
            <button onClick={() => { setDraft(''); setEditing(true); }} className="text-blue-600 hover:underline">Agregar</button>
          )}
        </p>
      )}
    </div>
  );
}

/** En borrador: norma y monto, que antes solo se podían escribir al crear (la norma, en ninguna pantalla). */
function DatosDelHallazgo({ referencia, monto, onSave }: {
  referencia: string;
  monto: string;
  onSave: (data: { normativeReference?: string; effectAmount?: number }) => void;
}) {
  const [ref, setRef] = useState(referencia);
  const [usd, setUsd] = useState(monto);
  const cls = 'w-full px-2 py-1 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500';
  return (
    <div className="space-y-2">
      <label className="block text-xs text-gray-400">
        Norma o política incumplida
        <input value={ref} onChange={e => setRef(e.target.value)} className={cls} placeholder="NIA 500, política interna…"
          onBlur={() => { if (ref !== referencia) onSave({ normativeReference: ref }); }} />
      </label>
      <label className="block text-xs text-gray-400">
        Efecto económico (USD)
        <input type="number" min="0" step="0.01" value={usd} onChange={e => setUsd(e.target.value)} className={cls}
          onBlur={() => { if (usd !== monto && usd !== '') onSave({ effectAmount: Number(usd) }); }} />
      </label>
    </div>
  );
}

// ─── Workflow button group ────────────────────────────────────────────────────
function WorkflowActions({ status, id, qualityScore, openActions }: {
  openActions: number;
  status: FindingStatus;
  id: string;
  qualityScore: number;
}) {
  const submit = useSubmitFinding();
  const approve = useApproveFinding();
  const [showReject, setShowReject] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const reject = useRejectFinding();
  const { user } = useUser();
  const cannotDecide = missingRoleFor(user?.role, 'decideFinding');

  // Enviar a revisión es de cualquier auditor; aprobar, rechazar, cerrar y reabrir, del gerente.
  if (cannotDecide && status !== 'DRAFT') {
    const what = status === 'IN_REVIEW' ? 'Está en revisión: falta aprobarlo o devolverlo.'
      : status === 'CLOSED' || status === 'ACCEPTED_RISK' ? 'Está cerrado: reabrirlo necesita un motivo.'
      : 'Está aprobado: falta cerrarlo cuando se cumpla lo acordado.';
    return <RoleNote action="decideFinding">{what}</RoleNote>;
  }

  if (status === 'CLOSED' || status === 'ACCEPTED_RISK') {
    return <ReasonStep id={id} label="Reabrir hallazgo" hook={useReopenFinding} />;
  }

  return (
    <div className="space-y-3">
      {status === 'DRAFT' && (
        <div className="space-y-2">
          <button
            onClick={() => submit.mutate(id, { onError: err => alert((err as Error).message) })}
            disabled={submit.isPending}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 disabled:opacity-60 transition-colors"
          >
            <Send className="w-4 h-4" />
            {submit.isPending ? 'Enviando…' : 'Enviar a revisión'}
          </button>
          {qualityScore < 60 && (
            <p className="text-xs text-amber-600 text-center">
              Calidad de la redacción: {qualityScore} de 100. Se necesitan 60 para enviarlo.
            </p>
          )}
        </div>
      )}

      {status === 'IN_REVIEW' && (
        <div className="space-y-2">
          <button
            onClick={() => approve.mutate(id, { onError: err => alert((err as Error).message) })}
            disabled={approve.isPending}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 text-white text-sm font-medium rounded-lg hover:bg-emerald-700 disabled:opacity-60 transition-colors"
          >
            <ThumbsUp className="w-4 h-4" />
            {approve.isPending ? 'Aprobando…' : 'Aprobar hallazgo'}
          </button>
          {!showReject ? (
            <button
              onClick={() => setShowReject(true)}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 border border-red-200 text-red-600 text-sm font-medium rounded-lg hover:bg-red-50 transition-colors"
            >
              <ThumbsDown className="w-4 h-4" />
              Rechazar con observaciones
            </button>
          ) : (
            <div className="space-y-2 p-3 bg-red-50 border border-red-200 rounded-lg">
              <p className="text-xs font-medium text-red-700">Observaciones de rechazo:</p>
              <textarea
                value={rejectReason}
                onChange={e => setRejectReason(e.target.value)}
                placeholder="Describe qué debe mejorar el auditor..."
                rows={3}
                className="w-full px-2 py-1.5 text-sm border border-red-200 rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-red-400"
              />
              <div className="flex gap-2">
                <button onClick={() => setShowReject(false)} className="flex-1 px-3 py-1.5 text-xs border border-gray-200 rounded-lg hover:bg-white">
                  Cancelar
                </button>
                <button
                  onClick={() => {
                    if (rejectReason.trim()) {
                      reject.mutate({ id, reason: rejectReason }, { onError: err => alert((err as Error).message) });
                      setShowReject(false);
                    }
                  }}
                  className="flex-1 px-3 py-1.5 text-xs bg-red-600 text-white rounded-lg hover:bg-red-700"
                >
                  Confirmar rechazo
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {(status === 'APPROVED' || status === 'IN_PROGRESS' || status === 'OVERDUE') && (
        <div className="space-y-2">
          <ReasonStep
            id={id}
            label="Marcar como cerrado"
            hook={useCloseFinding}
            aviso={openActions > 0 ? `Quedan ${openActions} acciones sin completar.` : undefined}
          />
          <ReasonStep id={id} label="Aceptar el riesgo" hook={useAcceptFindingRisk} />
        </div>
      )}
    </div>
  );
}

/** Botón que pide por escrito el motivo antes de cambiar el hallazgo. */
function ReasonStep({ id, label, hook, aviso }: { id: string; label: string; hook: typeof useCloseFinding; aviso?: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const step = hook();

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="w-full flex items-center justify-center gap-2 px-4 py-2.5 border border-gray-200 text-gray-700 text-sm font-medium rounded-lg hover:bg-gray-50"
      >
        <CheckCircle2 className="w-4 h-4" />
        {label}
      </button>
    );
  }
  return (
    <div className="space-y-2 p-3 bg-gray-50 border border-gray-200 rounded-lg">
      {aviso && <p className="text-xs text-amber-700">{aviso}</p>}
      <textarea
        value={reason}
        onChange={e => setReason(e.target.value)}
        placeholder="Motivo y evidencia revisada (al menos 10 caracteres)..."
        rows={3}
        className="w-full px-2 py-1.5 text-sm border border-gray-200 rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
      />
      <div className="flex gap-2">
        <button onClick={() => setOpen(false)} className="flex-1 px-3 py-1.5 text-xs border border-gray-200 rounded-lg hover:bg-white">
          Cancelar
        </button>
        <button
          disabled={reason.trim().length < 10 || step.isPending}
          onClick={() =>
            step.mutate({ id, reason }, {
              onSuccess: () => setOpen(false),
              onError: err => alert((err as Error).message),
            })
          }
          className="flex-1 px-3 py-1.5 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
        >
          {label}
        </button>
      </div>
    </div>
  );
}

/** Respuesta de la gerencia: se puede registrar con el hallazgo ya aprobado. */
function ManagementResponse({ id, value, editable }: { id: string; value: string; editable: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const save = useManagementResponse(id);

  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Respuesta de la gerencia</p>
      {text === null ? (
        <>
          <p className="text-sm text-gray-700 whitespace-pre-wrap">{value || 'No se ha recibido respuesta.'}</p>
          {editable && (
            <button onClick={() => setText(value)} className="text-xs text-blue-600 hover:underline">
              {value ? 'Actualizar respuesta' : 'Registrar respuesta'}
            </button>
          )}
        </>
      ) : (
        <>
          <textarea
            value={text}
            onChange={e => setText(e.target.value)}
            rows={4}
            className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <div className="flex gap-2 justify-end">
            <button onClick={() => setText(null)} className="px-3 py-1.5 text-xs border border-gray-200 rounded-lg">Cancelar</button>
            <button
              disabled={text.trim().length < 3 || save.isPending}
              onClick={() => save.mutate(text, { onSuccess: () => setText(null), onError: err => alert((err as Error).message) })}
              className="px-3 py-1.5 text-xs bg-blue-600 text-white rounded-lg disabled:opacity-50"
            >
              Guardar
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** Motivo del último rechazo y sugerencia de hallazgo recurrente. */
function FindingNotices({ finding }: { finding: Finding }) {
  const recurrence = useFindingRecurrence(finding.id);
  const rechazo = finding.status === 'DRAFT'
    ? [...(finding.comments ?? [])].reverse().find(c => c.content.startsWith('[RECHAZO]'))
    : undefined;
  const previo = finding.posibleAntecedente;

  return (
    <>
      {rechazo && (
        <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <strong>Rechazado{rechazo.author?.name ? ` por ${rechazo.author.name}` : ''}:</strong> {rechazo.content.replace('[RECHAZO]', '').trim()}
        </div>
      )}
      {previo && (
        <div className="mb-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700">
          ¿Es el mismo que «{previo.title}»{previo.audit ? ` (${previo.audit.title})` : ''}?{' '}
          <button onClick={() => recurrence.mutateAsync(previo.id)} className="text-blue-600 hover:underline">
            Marcar como recurrente
          </button>
        </div>
      )}
      {finding.isRecurring && finding.status === 'DRAFT' && (
        <button onClick={() => recurrence.mutateAsync(null)} className="mb-3 text-xs text-gray-500 hover:underline">
          No es recurrente: quitar la marca
        </button>
      )}
    </>
  );
}

// ─── Assign modal ─────────────────────────────────────────────────────────────
function AssignModal({ findingId, onClose }: { findingId: string; onClose: () => void }) {
  const [responsibleId, setResponsibleId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [desc, setDesc] = useState('');
  const assign = useAssignFindingResponsible();
  const { data: personas = [] } = useOrgUsersList();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-gray-800">Asignar responsable</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Responsable</label>
            <select
              value={responsibleId}
              onChange={e => setResponsibleId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
            >
              <option value="">Seleccionar…</option>
              {personas.map(p => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Fecha límite</label>
            <input
              type="date"
              value={dueDate}
              onChange={e => setDueDate(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Descripción del plan de acción</label>
            <textarea
              value={desc}
              onChange={e => setDesc(e.target.value)}
              rows={3}
              placeholder="Describe las acciones a tomar..."
              className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
            />
          </div>
        </div>
        {assign.isError && <p role="alert" className="text-xs text-red-600">No se pudo asignar: {(assign.error as Error).message}</p>}
        <div className="flex gap-2 pt-2">
          <button onClick={onClose} className="flex-1 px-4 py-2 text-sm border border-gray-200 rounded-lg hover:bg-gray-50">
            Cancelar
          </button>
          <button
            onClick={() => {
              if (!responsibleId || !dueDate) return;
              // Se cierra solo si quedó asignado; si no, se muestra el motivo.
              assign.mutate({ id: findingId, responsibleId, dueDate, actionDescription: desc }, { onSuccess: onClose });
            }}
            disabled={!responsibleId || !dueDate || assign.isPending}
            className="flex-1 px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
          >
            {assign.isPending ? 'Asignando…' : 'Asignar'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Add Action Modal ─────────────────────────────────────────────────────────
function AddActionModal({ findingId, onClose }: { findingId: string; onClose: () => void }) {
  const [description, setDescription] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [responsibleId, setResponsibleId] = useState('');
  const create = useCreateFindingAction(findingId);
  const { data: personas = [], isError: sinPersonas } = useAssignableUsers();

  const cls = 'w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-gray-800 text-sm">Nueva acción de seguimiento</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-4 h-4" /></button>
        </div>
        <div className="space-y-3">
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-gray-600">Descripción *</label>
            <textarea
              value={description}
              onChange={e => setDescription(e.target.value)}
              rows={3}
              placeholder="¿Qué acción se debe tomar?"
              className={`${cls} resize-none`}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-gray-600">Fecha límite *</label>
            <input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} className={cls} />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-gray-600">Responsable (opcional)</label>
            <select value={responsibleId} onChange={e => setResponsibleId(e.target.value)} className={`${cls} bg-white`}>
              <option value="">Sin asignar</option>
              {personas.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {sinPersonas && <p className="text-xs text-red-600">No se pudo cargar la lista de personas: cierre y vuelva a intentarlo.</p>}
          </div>
        </div>
        {create.isError && (
          <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">
            {(create.error as Error)?.message ?? 'Error al crear acción'}
          </p>
        )}
        <div className="flex gap-2 pt-1">
          <button onClick={onClose} className="flex-1 py-2 border border-gray-200 text-sm rounded-xl text-gray-600 hover:bg-gray-50">
            Cancelar
          </button>
          <button
            disabled={!description.trim() || !dueDate || create.isPending}
            onClick={async () => {
              await create.mutateAsync({
                description: description.trim(),
                dueDate,
                ...(responsibleId && { responsibleId }),
              });
              onClose();
            }}
            className="flex-1 py-2 bg-blue-600 text-white text-sm rounded-xl hover:bg-blue-700 disabled:opacity-50"
          >
            {create.isPending ? 'Creando…' : 'Agregar acción'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Action Card ──────────────────────────────────────────────────────────────
function ActionCard({ action, findingId }: { action: FindingAction; findingId: string }) {
  const [editing, setEditing] = useState(false);
  const [draftStatus, setDraftStatus] = useState<ActionStatus>(action.status);
  const [draftPct, setDraftPct] = useState(action.progressPct);
  const [draftComments, setDraftComments] = useState(action.comments ?? '');
  const [verification, setVerification] = useState('');
  const update = useUpdateFindingAction(findingId);
  const completing = draftStatus === 'COMPLETED' && action.status !== 'COMPLETED';

  const cfg = ACTION_STATUS_CONFIG[action.status] ?? ACTION_STATUS_CONFIG['PENDING'];
  const isOverdue = action.status !== 'COMPLETED' && isPastDue(action.dueDate);

  const handleSave = async () => {
    try {
      await update.mutateAsync({
        actionId: action.id,
        status: draftStatus,
        progressPct: draftPct,
        comments: draftComments,
        ...(completing && { verification: verification.trim() }),
      });
      setEditing(false);
    } catch (e) {
      alert(`No se pudo guardar el avance: ${(e as Error).message}`);
    }
  };

  return (
    <div className={`rounded-xl border p-4 space-y-3 ${isOverdue && action.status !== 'COMPLETED' ? 'border-red-200 bg-red-50/40' : 'border-gray-100 bg-white'}`}>
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-sm text-gray-800 leading-snug">{action.description}</p>
        </div>
        <span className={`flex-shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-xs font-semibold ${cfg.bg} ${cfg.color}`}>
          <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
          {cfg.label}
        </span>
      </div>

      {/* Meta row */}
      <div className="flex flex-wrap items-center gap-3 text-xs text-gray-500">
        <span className={`flex items-center gap-1 ${isOverdue && action.status !== 'COMPLETED' ? 'text-red-600 font-medium' : ''}`}>
          <Clock className="w-3.5 h-3.5" />
          {isOverdue && action.status !== 'COMPLETED' ? 'Vencida: ' : 'Vence: '}
          {new Date(action.dueDate).toLocaleDateString('es-SV', { year: 'numeric', month: 'short', day: 'numeric', timeZone: dateOnlyZone(action.dueDate) })}
        </span>
        {action.responsible && (
          <span className="flex items-center gap-1">
            <UserPlus className="w-3.5 h-3.5" />
            {action.responsible.name}
          </span>
        )}
        {action.completionDate && (
          <span className="flex items-center gap-1 text-emerald-600">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Completada: {new Date(action.completionDate).toLocaleDateString('es-SV', { month: 'short', day: 'numeric', year: 'numeric', timeZone: dateOnlyZone(action.completionDate) })}
          </span>
        )}
      </div>

      {/* Progress bar */}
      <div className="space-y-1">
        <div className="flex justify-between text-xs text-gray-500">
          <span>Avance</span>
          <span className="font-semibold">{action.progressPct}%</span>
        </div>
        <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
          <div
            className={`h-full rounded-full transition-all ${
              action.progressPct === 100 ? 'bg-sem-verde' : 'bg-nc-accent'
            }`}
            style={{ width: `${action.progressPct}%` }}
          />
        </div>
      </div>

      {/* Comments */}
      {action.comments && !editing && (
        <p className="text-xs text-gray-500 italic border-l-2 border-gray-200 pl-2">{action.comments}</p>
      )}

      {/* Edit form */}
      {editing ? (
        <div className="space-y-3 pt-1 border-t border-gray-100">
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-gray-500">Estado</label>
            <select
              value={draftStatus}
              onChange={e => setDraftStatus(e.target.value as ActionStatus)}
              className="w-full rounded-lg border border-gray-200 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {(Object.keys(ACTION_STATUS_CONFIG) as ActionStatus[]).map(s => (
                <option key={s} value={s}>{ACTION_STATUS_CONFIG[s].label}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-gray-500">Avance: {draftPct}%</label>
            <input
              type="range" min={0} max={100} step={5}
              value={draftPct}
              onChange={e => setDraftPct(+e.target.value)}
              className="w-full accent-blue-600"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-gray-500">Comentarios</label>
            <textarea
              value={draftComments}
              onChange={e => setDraftComments(e.target.value)}
              rows={2}
              placeholder="Nota sobre el avance..."
              className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
            />
          </div>
          {completing && (
            <label className="flex flex-col gap-1 text-xs font-medium text-gray-500">
              ¿Qué se verificó para darla por completada? *
              <textarea
                value={verification}
                onChange={e => setVerification(e.target.value)}
                rows={2}
                maxLength={2000}
                placeholder="Documento revisado, prueba hecha, fecha…"
                className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm font-normal text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
              />
              <span className="font-normal">Queda como nota del hallazgo, con su nombre y la fecha.</span>
            </label>
          )}
          <div className="flex gap-2 justify-end">
            <button onClick={() => setEditing(false)} className="px-3 py-1.5 text-xs border border-gray-200 rounded-lg hover:bg-gray-50">
              Cancelar
            </button>
            <button
              onClick={handleSave}
              disabled={update.isPending || (completing && verification.trim().length < 10)}
              className="px-3 py-1.5 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
            >
              {update.isPending ? 'Guardando…' : 'Guardar'}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex justify-end pt-1">
          <button
            onClick={() => { setDraftStatus(action.status); setDraftPct(action.progressPct); setDraftComments(action.comments ?? ''); setVerification(''); setEditing(true); }}
            className="flex items-center gap-1 text-xs text-gray-400 hover:text-blue-600 transition-colors"
          >
            <Edit3 className="w-3.5 h-3.5" />
            Actualizar
          </button>
        </div>
      )}
    </div>
  );
}

// ─── Seguimiento Tab ──────────────────────────────────────────────────────────
function TrackingTab({ finding, onAddAction }: { finding: Finding; onAddAction: () => void }) {
  const acceptsActions = !['DRAFT', 'IN_REVIEW', 'CLOSED', 'ACCEPTED_RISK'].includes(finding.status);
  const actions = finding.actions ?? [];
  const total = actions.length;
  const completed = actions.filter(a => a.status === 'COMPLETED').length;
  const overdue = actions.filter(a => a.status !== 'COMPLETED' && isPastDue(a.dueDate)).length;
  const inProgress = actions.filter(a => a.status === 'IN_PROGRESS').length;

  return (
    <div className="space-y-4">
      {/* Summary KPIs */}
      {total > 0 && (
        <div className="grid grid-cols-4 gap-2">
          {[
            { label: 'Total', value: total, color: 'text-gray-700', bg: 'bg-gray-50' },
            { label: 'En curso', value: inProgress, color: 'text-blue-700', bg: 'bg-blue-50' },
            { label: 'Completadas', value: completed, color: 'text-emerald-700', bg: 'bg-emerald-50' },
            { label: 'Vencidas', value: overdue, color: 'text-red-700', bg: 'bg-red-50' },
          ].map(({ label, value, color, bg }) => (
            <div key={label} className={`${bg} rounded-xl p-3 text-center`}>
              <p className={`text-xl font-bold ${color}`}>{value}</p>
              <p className="text-[11px] text-gray-500 mt-0.5">{label}</p>
            </div>
          ))}
        </div>
      )}

      {/* Actions list */}
      {total === 0 ? (
        <div className="py-8 text-center">
          <CheckCircle2 className="w-8 h-8 text-gray-200 mx-auto mb-2" />
          <p className="text-sm text-gray-400">Sin acciones de seguimiento</p>
          <p className="text-xs text-gray-300 mt-1">Agrega una acción para rastrear la remediación</p>
        </div>
      ) : (
        <div className="space-y-3">
          {actions.map(a => (
            <ActionCard key={a.id} action={a} findingId={finding.id} />
          ))}
        </div>
      )}

      {/* Add action button */}
      <button
        onClick={onAddAction}
        disabled={!acceptsActions}
        className="w-full flex items-center justify-center gap-2 py-2.5 border border-dashed border-blue-300 rounded-xl text-sm text-blue-600 hover:bg-blue-50 transition-colors disabled:opacity-50 disabled:hover:bg-transparent"
      >
        <Plus className="w-4 h-4" />
        Agregar acción
      </button>
      {!acceptsActions && (
        <p className="text-xs text-gray-500 text-center">
          {finding.status === 'DRAFT' || finding.status === 'IN_REVIEW'
            ? 'Las acciones se agregan cuando el hallazgo está aprobado.'
            : 'El hallazgo está cerrado: reábralo para agregar acciones.'}
        </p>
      )}
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────
export default function FindingDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data: finding, isLoading, error, refetch } = useFinding(id);
  const updateFinding = useUpdateFinding(id);
  const addComment = useAddFindingComment();
  const [commentText, setCommentText] = useState('');
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [showImproveModal, setShowImproveModal] = useState(false);
  const [showAddAction, setShowAddAction] = useState(false);
  const [materialityNotice, setMaterialityNotice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'detail' | 'actions' | 'comments'>('detail');

  if (isLoading) {
    return (
      <div className="flex flex-col h-full">
        <Header title="Cargando hallazgo…" />
        <div className="flex-1 p-6 space-y-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="bg-white rounded-xl border border-gray-200 p-6 animate-pulse space-y-3">
              <div className="h-4 bg-gray-100 rounded w-1/3" />
              <div className="h-3 bg-gray-100 rounded w-full" />
              <div className="h-3 bg-gray-100 rounded w-4/5" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (!finding && error && !(error instanceof ApiError && error.status === 404)) {
    return (
      <div className="flex flex-col h-full">
        <Header title="Hallazgo" />
        <div className="p-6"><LoadError error={error} onRetry={() => void refetch()} /></div>
      </div>
    );
  }

  if (!finding) {
    return (
      <div className="flex flex-col h-full">
        <Header title="Hallazgo no encontrado" />
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center">
            <AlertTriangle className="w-10 h-10 text-gray-300 mx-auto mb-3" />
            <p className="text-gray-500">No se pudo cargar el hallazgo</p>
            <button onClick={() => router.back()} className="mt-4 text-sm text-blue-600 hover:underline">
              Volver
            </button>
          </div>
        </div>
      </div>
    );
  }

  const sev = SEVERITY_CONFIG[finding.severity];
  const st = STATUS_CONFIG[finding.status];
  const isEditable = finding.status === 'DRAFT';

  const handleFieldSave = (field: string) => (value: string) => updateFinding.mutateAsync({ [field]: value });

  const handleApplyImproved = (improved: ImprovedFinding) => {
    const patch: Record<string, string | boolean> = {};
    if (improved.title)          patch.title          = improved.title;
    if (improved.condition)      patch.condition      = improved.condition;
    if (improved.criteria)       patch.criteria       = improved.criteria;
    if (improved.cause)          patch.cause          = improved.cause;
    if (improved.effect)         patch.effect         = improved.effect;
    if (improved.risk)           patch.risk           = improved.risk;
    if (improved.recommendation) patch.recommendation = improved.recommendation;
    if (Object.keys(patch).length > 0) updateFinding.mutate({ ...patch, aiDraftUsed: true }, { onError: err => alert((err as Error).message) });
  };

  return (
    <div className="flex flex-col h-full">
      <Header
        title={finding.title}
        breadcrumbs={[
          { label: 'Hallazgos', href: '/dashboard/findings' },
          { label: finding.audit?.title ?? 'Auditoría', href: finding.audit ? `/dashboard/audits/${finding.audit.id}` : undefined },
          { label: finding.title },
        ]}
      />

      <div className="flex-1 overflow-auto">
        <div className="p-6 max-w-7xl mx-auto">

          {/* Breadcrumb */}
          <div className="flex items-center gap-2 text-xs text-gray-400 mb-4">
            <Link href="/dashboard/findings" className="hover:text-blue-600">Hallazgos</Link>
            <ChevronRight className="w-3.5 h-3.5" />
            {finding.audit && (
              <>
                <Link href={`/dashboard/audits/${finding.audit.id}`} className="hover:text-blue-600">
                  {finding.audit.title}
                </Link>
                <ChevronRight className="w-3.5 h-3.5" />
              </>
            )}
            <span className="text-gray-600 font-medium truncate max-w-xs">{finding.title}</span>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">

            {/* Main content */}
            <div className="xl:col-span-2 space-y-4">

              {/* Title card */}
              <div className="bg-white rounded-xl border border-gray-200 p-5">
                <div className="flex items-start justify-between gap-4 mb-4">
                  <div className="flex-1">
                    <div className="flex flex-wrap items-center gap-2 mb-2">
                      <RiskTag level={finding.severity} className="font-semibold">{sev.label}</RiskTag>
                      <FindingStatusTag status={finding.status} label={st.label} />
                      {finding.isMaterial && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-xs font-medium bg-red-50 text-red-700 border border-red-200">
                          <AlertTriangle className="w-3 h-3" /> Material
                        </span>
                      )}
                      {finding.isRecurring && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-xs font-medium border border-nc-line bg-nc-panel text-nc-text">
                          <RefreshCw className="w-3 h-3" /> Recurrente
                        </span>
                      )}
                    </div>
                    <h1 className="text-lg font-semibold text-gray-800">{finding.title}</h1>
                  </div>
                  <QualityRing score={finding.qualityScore} />
                </div>

                <FindingNotices finding={finding} />

                {/* Tabs */}
                <div className="flex items-center gap-1 border-b border-gray-100 -mx-5 px-5">
                  {(['detail', 'actions', 'comments'] as const).map(tab => (
                    <button
                      key={tab}
                      onClick={() => setActiveTab(tab)}
                      className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                        activeTab === tab
                          ? 'border-blue-500 text-blue-600'
                          : 'border-transparent text-gray-500 hover:text-gray-700'
                      }`}
                    >
                      {tab === 'detail' ? 'Contenido' : tab === 'actions' ? `Seguimiento (${finding.actions?.length ?? 0})` : `Notas (${finding.comments?.length ?? 0})`}
                    </button>
                  ))}
                  {/* La propuesta de IA solo se aplica a un borrador */}
                  {isEditable && <button
                    onClick={() => setShowImproveModal(true)}
                    className="ml-auto flex items-center gap-1.5 px-3 py-1.5 mb-1 rounded-lg text-xs font-medium bg-nc-accent text-white hover:bg-nc-accent-hover transition-colors"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Mejorar con IA
                  </button>}
                </div>

                <div className="pt-5 space-y-6">
                  {activeTab === 'detail' && (
                    <>
                      <Section label="Condición" value={finding.condition} editable={isEditable} onSave={handleFieldSave('condition')} />
                      <Section label="Criterio (norma / política aplicable)" value={finding.criteria} editable={isEditable} onSave={handleFieldSave('criteria')} />
                      <Section label="Causa" value={finding.cause} editable={isEditable} onSave={handleFieldSave('cause')} />
                      <Section label="Efecto / Consecuencia" value={finding.effect} editable={isEditable} onSave={handleFieldSave('effect')} />
                      <Section label="Riesgo" value={finding.risk ?? ''} editable={isEditable} onSave={handleFieldSave('risk')} />
                      <Section label="Recomendación" value={finding.recommendation ?? ''} editable={isEditable} onSave={handleFieldSave('recommendation')} />
                      <ManagementResponse
                        key={finding.id}
                        id={id}
                        value={finding.managementResponse ?? ''}
                        editable={['IN_REVIEW', 'APPROVED', 'IN_PROGRESS', 'OVERDUE'].includes(finding.status)}
                      />
                    </>
                  )}

                  {activeTab === 'actions' && (
                    <TrackingTab finding={finding} onAddAction={() => setShowAddAction(true)} />
                  )}

                  {activeTab === 'comments' && (
                    <div className="space-y-4">
                      {finding.comments && finding.comments.length > 0 ? (
                        <div className="space-y-3">
                          {finding.comments.map(c => (
                            <div key={c.id} className={`p-3 rounded-lg ${c.isInternal ? 'bg-amber-50 border border-amber-100' : 'bg-gray-50 border border-gray-100'}`}>
                              <div className="flex items-center justify-between mb-1.5">
                                <span className="text-xs font-medium text-gray-700">{c.author?.name ?? 'Usuario'}</span>
                                <span className="text-xs text-gray-400">{formatDate(c.createdAt)}</span>
                              </div>
                              <p className="text-sm text-gray-700">{c.content}</p>
                              {c.isInternal && <p className="text-xs text-amber-600 mt-1">• Nota interna</p>}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-sm text-gray-400 text-center py-4">Sin comentarios</p>
                      )}
                      {/* Add comment */}
                      <div className="pt-2 border-t border-gray-100 space-y-2">
                        <textarea
                          value={commentText}
                          onChange={e => setCommentText(e.target.value)}
                          placeholder="Agregar nota o comentario..."
                          rows={3}
                          className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                        />
                        <div className="flex justify-end">
                          <button
                            onClick={() => {
                              if (commentText.trim()) {
                                addComment.mutate({ id, content: commentText, isInternal: false }, {
                                  onSuccess: () => setCommentText(''),
                                  onError: err => alert(`No se pudo comentar: ${(err as Error).message}`),
                                });
                              }
                            }}
                            disabled={!commentText.trim() || addComment.isPending}
                            className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
                          >
                            <MessageSquare className="w-4 h-4" />
                            Comentar
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Right sidebar */}
            <div className="space-y-4">

              {/* Quality score breakdown */}
              <div className={`rounded-xl border p-4 ${qualityScoreBg(finding.qualityScore)}`}>
                <div className="flex items-center justify-between mb-3">
                  <p className="text-xs font-semibold text-gray-600 uppercase tracking-wide">
                    Calidad de la redacción
                  </p>
                  <span className={`text-lg font-bold ${qualityScoreColor(finding.qualityScore)}`}>
                    {finding.qualityScore}/100
                  </span>
                </div>
                <div className="w-full h-2 bg-white/60 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      finding.qualityScore >= 80 ? 'bg-sem-verde' :
                      finding.qualityScore >= 60 ? 'bg-sem-amarillo' : 'bg-sem-rojo'
                    }`}
                    style={{ width: `${finding.qualityScore}%` }}
                  />
                </div>
                <p className="text-xs text-gray-500 mt-2">
                  {finding.qualityScore >= 80 ? '✓ Calidad óptima para informe' :
                   finding.qualityScore >= 60 ? '⚠ Suficiente para revisión' :
                   '✗ Requiere mejoras antes de enviar'}
                </p>
              </div>

              {/* Metadata */}
              <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
                <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Información</p>
                <div className="space-y-2 text-sm">
                  {isEditable && (
                    <DatosDelHallazgo
                      key={finding.id}
                      referencia={finding.normativeReference ?? ''}
                      monto={finding.effectAmount ? String(finding.effectAmount) : ''}
                      onSave={data => updateFinding.mutate(data, {
                        onSuccess: r => { if (data.effectAmount !== undefined) setMaterialityNotice(r.materialityNotice ?? null); },
                        onError: err => alert((err as Error).message),
                      })}
                    />
                  )}
                  {materialityNotice && (
                    <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">{materialityNotice}</p>
                  )}
                  {!isEditable && finding.normativeReference && (
                    <div className="flex gap-2">
                      <Shield className="w-4 h-4 text-gray-400 flex-shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs text-gray-400">Norma</p>
                        <p className="text-gray-700 font-medium">{finding.normativeReference}</p>
                        {finding.normativeArticle && (
                          <p className="text-xs text-gray-500">{finding.normativeArticle}</p>
                        )}
                      </div>
                    </div>
                  )}
                  {!isEditable && !!finding.effectAmount && (
                    <div className="flex gap-2">
                      <TrendingUp className="w-4 h-4 text-gray-400 flex-shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs text-gray-400">Efecto económico</p>
                        <p className="text-gray-700 font-medium">
                          {Number(finding.effectAmount).toLocaleString('es-SV', { style: 'currency', currency: 'USD' })}
                        </p>
                      </div>
                    </div>
                  )}
                  {finding.responsible && (
                    <div className="flex gap-2">
                      <UserPlus className="w-4 h-4 text-gray-400 flex-shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs text-gray-400">Responsable</p>
                        <p className="text-gray-700 font-medium">{finding.responsible.name}</p>
                      </div>
                    </div>
                  )}
                  {finding.dueDate && (
                    <div className="flex gap-2">
                      <Clock className="w-4 h-4 text-gray-400 flex-shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs text-gray-400">Fecha límite</p>
                        <p className={`font-medium ${new Date(finding.dueDate) < new Date() ? 'text-red-600' : 'text-gray-700'}`}>
                          {formatDate(finding.dueDate)}
                        </p>
                      </div>
                    </div>
                  )}
                  <div className="flex gap-2">
                    <FileText className="w-4 h-4 text-gray-400 flex-shrink-0 mt-0.5" />
                    <div>
                      <p className="text-xs text-gray-400">Creado</p>
                      <p className="text-gray-700">{formatDate(finding.createdAt)}</p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Workflow actions */}
              <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
                <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Acciones</p>
                <WorkflowActions status={finding.status} id={id} qualityScore={finding.qualityScore} openActions={(finding.actions ?? []).filter(a => a.status !== 'COMPLETED').length} />
                {finding.status === 'APPROVED' && !finding.responsible && (
                  <LockableButton
                    action="assignFinding"
                    onClick={() => setShowAssignModal(true)}
                    className="w-full flex items-center justify-center gap-2 px-4 py-2.5 border border-blue-200 text-blue-600 text-sm font-medium rounded-lg hover:bg-blue-50 transition-colors"
                  >
                    <UserPlus className="w-4 h-4" />
                    Asignar responsable
                  </LockableButton>
                )}
              </div>

              {/* Link to audit */}
              {finding.audit && (
                <Link
                  href={`/dashboard/audits/${finding.audit.id}`}
                  className="flex items-center justify-between p-4 bg-white rounded-xl border border-gray-200 hover:border-blue-300 hover:bg-blue-50 transition-colors group"
                >
                  <div>
                    <p className="text-xs text-gray-400 mb-0.5">Auditoría</p>
                    <p className="text-sm font-medium text-gray-700 group-hover:text-blue-600">{finding.audit.title}</p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-gray-300 group-hover:text-blue-400" />
                </Link>
              )}
            </div>
          </div>
        </div>
      </div>

      {showAssignModal && (
        <AssignModal findingId={id} onClose={() => setShowAssignModal(false)} />
      )}

      {showAddAction && (
        <AddActionModal findingId={id} onClose={() => setShowAddAction(false)} />
      )}

      {showImproveModal && (
        <ImproveWithAIModal
          finding={finding}
          onClose={() => setShowImproveModal(false)}
          onApply={handleApplyImproved}
        />
      )}
    </div>
  );
}
