'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown, ChevronRight, Plus, Trash2, Save, X,
  CheckCircle2, Clock, AlertCircle, MinusCircle, Loader2,
  ShieldAlert, FileText, Sparkles, Paperclip, Upload,
  Link2, Target, UserCheck,
} from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { ExceptionTransfer } from './ExceptionTransfer';
import { isProgramDone } from '@/lib/section-complete';
import { ProgramProposalReview, type ProgramProposal, type ProposedProcedure } from './ProgramProposalReview';
import { useUser, useMyProfile } from '@/hooks/useUser';
import { semToneClass } from '@/lib/brand/semaforo';
import { formatDate } from '@/lib/utils';

// ─── Types ────────────────────────────────────────────────────────────────────

type ProcStatus   = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'NA';
type StepStatus   = 'DRAFT' | 'IN_PROGRESS' | 'SUBMITTED' | 'REVIEWED' | 'CLEARED' | 'APPROVED';
type StepConclusion = 'PENDING' | 'NO_EXCEPTION' | 'EXCEPTION' | 'NA';
type TestType     = 'DETAIL' | 'ANALYTICAL' | 'CONTROL';
type AuditNature  = 'INSPECTION' | 'OBSERVATION' | 'INQUIRY' | 'CONFIRMATION' | 'RECALCULATION' | 'REPERFORMANCE' | 'ANALYTICAL';
type AuditTiming  = 'INTERIM' | 'YEAR_END' | 'ROLLFORWARD';

interface StepEvidence {
  id: string; fileName: string; storageKey: string; wpRef?: string;
  mimeType: string; size: number; uploadedAt: string;
}

interface AuditStep {
  id:               string;
  refNumber:        string;
  description:      string;
  assertions:       string[];
  testType:         TestType;
  nature:           AuditNature;
  timing:           AuditTiming;
  extent?:          string;
  population?:      string;
  performedByName?: string;
  performedByInitials?: string;
  performedById?:   string;
  datePerformed?:   string;
  reviewedByName?:  string;
  reviewedByInitials?: string;
  reviewedById?:    string;
  dateReviewed?:    string;
  wpRef?:           string;
  resultDescription?: string;
  conclusion:       StepConclusion;
  exceptionText?:   string;
  exceptionAmount?: number | string | null;
  difRef?:          string;
  hoursPlanned?:    number;
  hoursActual?:     number;
  status:           StepStatus;
  sortOrder:        number;
  evidences:        StepEvidence[];
}

interface AuditProcedure {
  id:             string;
  refNumber:      string;
  description:    string;
  assertions:     string[];
  significantRisk: boolean;
  rmmLevel?:      string;
  rmmRiskRef?:    string[];
  wpRef?:         string;
  conclusionText?: string;
  status:         ProcStatus;
  sortOrder:      number;
  steps:          AuditStep[];
}

// Picker data — fetched once per section, shared by the procedure and every step form.
interface AuditPaperRef { id: string; code: string; paperCode: string | null; title: string }
interface AuditRiskRef  { ref: string; label: string }

// ─── Labels & colors ─────────────────────────────────────────────────────────

const PROC_STATUS_LABEL: Record<ProcStatus, string> = {
  PENDING: 'Pendiente', IN_PROGRESS: 'En curso', COMPLETED: 'Completado', NA: 'N/A',
};
const STEP_STATUS_LABEL: Record<StepStatus, string> = {
  DRAFT: 'Borrador', IN_PROGRESS: 'En curso', SUBMITTED: 'En revisión',
  REVIEWED: 'Revisado', CLEARED: 'Notas limpias', APPROVED: 'Aprobado',
};
const CONCLUSION_LABEL: Record<StepConclusion, string> = {
  PENDING: 'Pendiente', NO_EXCEPTION: 'Sin excepción', EXCEPTION: 'Con excepción', NA: 'N/A',
};
const TEST_TYPE_LABEL: Record<TestType, string> = {
  DETAIL: 'Detalle', ANALYTICAL: 'Analítico', CONTROL: 'Controles',
};
const NATURE_LABEL: Record<AuditNature, string> = {
  INSPECTION: 'Inspección', OBSERVATION: 'Observación', INQUIRY: 'Indagación',
  CONFIRMATION: 'Confirmación', RECALCULATION: 'Recálculo',
  REPERFORMANCE: 'Rejecución', ANALYTICAL: 'Analítico',
};
const TIMING_LABEL: Record<AuditTiming, string> = {
  INTERIM: 'Interino', YEAR_END: 'Cierre', ROLLFORWARD: 'Actualización al cierre',
};

const RMM_COLOR: Record<string, string> = {
  BAJO: 'bg-sem-verde text-sem-ink',
  MODERADO: 'bg-sem-amarillo text-sem-ink',
  ALTO: 'bg-sem-naranja text-sem-ink',
  MUY_ALTO: 'bg-sem-rojo text-sem-ink',
};

// ─── Referenciar papel de trabajo (referencia cruzada) ─────────────────────────
// Un solo papel por procedimiento/actividad — reemplaza el campo de texto libre
// "W/P Reference" por un selector de los papeles ya creados en el mismo encargo.

function PaperRefPicker({
  value, papers, onChange, readOnly,
}: {
  value?: string; papers: AuditPaperRef[]; onChange: (code: string | undefined) => void; readOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selected = papers.find(p => p.code === value || p.paperCode === value);

  if (readOnly) {
    return value ? (
      <span className="inline-flex items-center gap-1 text-[10px] font-mono bg-gray-100 px-1.5 py-0.5 rounded text-gray-700">
        <Link2 className="w-2.5 h-2.5" /> {selected ? `${selected.code} — ${selected.title}` : value}
      </span>
    ) : null;
  }

  return (
    <div className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-lg border border-dashed border-gray-300 text-gray-500 hover:border-gray-400 hover:text-gray-600 transition-colors"
      >
        <Link2 className="w-3.5 h-3.5" />
        {selected ? `${selected.code} — ${selected.title}`.slice(0, 40) : value || 'Referenciar papel'}
      </button>
      {value && (
        <button
          type="button"
          onClick={() => onChange(undefined)}
          className="ml-1 text-gray-300 hover:text-red-500"
          title="Quitar referencia"
        >
          <X className="w-3 h-3 inline" />
        </button>
      )}
      {open && (
        <div className="absolute z-20 left-0 top-full mt-1 w-72 max-h-64 overflow-y-auto bg-white rounded-lg border border-gray-200 shadow-lg p-1">
          {papers.length === 0 && (
            <p className="text-xs text-gray-400 px-2 py-2">No hay otros papeles en este encargo.</p>
          )}
          {papers.map(p => (
            <button
              key={p.id}
              type="button"
              onClick={() => { onChange(p.code); setOpen(false); }}
              className="w-full text-left px-2 py-1.5 rounded-md hover:bg-gray-50 transition-colors"
            >
              <span className="text-xs font-mono font-semibold text-gray-700">{p.code}</span>
              <span className="text-xs text-gray-600 ml-1.5">{p.title}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Vincular riesgo(s) (PT-A2 S5) ──────────────────────────────────────────────
// Guarda la referencia a la fila de riesgo, nunca su descripción — si el auditor
// edita el texto del riesgo después, el vínculo sigue apuntando a la fila correcta.

function RiskRefPicker({
  value, risks, onChange, readOnly,
}: {
  value: string[]; risks: AuditRiskRef[]; onChange: (refs: string[]) => void; readOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selectedLabels = value.map(ref => risks.find(r => r.ref === ref)?.label ?? ref);

  if (readOnly) {
    return value.length > 0 ? (
      <div className="flex flex-wrap gap-1">
        {selectedLabels.map((label, i) => (
          <span key={i} className="inline-flex items-center gap-1 text-[10px] bg-red-50 text-red-700 border border-red-200 px-1.5 py-0.5 rounded">
            <Target className="w-2.5 h-2.5" /> {label}
          </span>
        ))}
      </div>
    ) : null;
  }

  function toggle(ref: string) {
    onChange(value.includes(ref) ? value.filter(r => r !== ref) : [...value, ref]);
  }

  return (
    <div className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-lg border border-dashed border-gray-300 text-gray-500 hover:border-red-400 hover:text-red-600 transition-colors"
      >
        <Target className="w-3.5 h-3.5" />
        {value.length > 0 ? `${value.length} riesgo(s) vinculado(s)` : 'Vincular riesgo'}
      </button>
      {open && (
        <div className="absolute z-20 left-0 top-full mt-1 w-80 max-h-64 overflow-y-auto bg-white rounded-lg border border-gray-200 shadow-lg p-1">
          {risks.length === 0 && (
            <p className="text-xs text-gray-400 px-2 py-2">
              No hay riesgos registrados en PT-A2 (Evaluación y Respuesta a Riesgos) para este encargo.
            </p>
          )}
          {risks.map(r => (
            <label
              key={r.ref}
              className="flex items-start gap-2 px-2 py-1.5 rounded-md hover:bg-red-50 cursor-pointer transition-colors"
            >
              <input
                type="checkbox"
                className="mt-0.5 w-3.5 h-3.5 text-red-600 rounded"
                checked={value.includes(r.ref)}
                onChange={() => toggle(r.ref)}
              />
              <span className="text-xs text-gray-700">{r.label}</span>
            </label>
          ))}
          <div className="border-t border-gray-100 mt-1 pt-1 px-2 pb-1">
            <button type="button" onClick={() => setOpen(false)} className="text-[11px] text-gray-600 hover:underline">
              Cerrar
            </button>
          </div>
        </div>
      )}
      {selectedLabels.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-1">
          {selectedLabels.map((label, i) => (
            <span key={i} className="inline-flex items-center gap-1 text-[10px] bg-red-50 text-red-700 border border-red-200 px-1.5 py-0.5 rounded">
              {label}
              <button type="button" onClick={() => toggle(value[i])} className="hover:text-red-900">
                <X className="w-2.5 h-2.5" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Asignarme (Realizado por / Revisado por) ──────────────────────────────────
// Los campos de responsable no se escriben a mano — el botón toma el usuario que
// tiene la sesión abierta y la fecha de hoy, evitando que alguien firme por otro.

function AssignMeButton({ onAssign, label }: { onAssign: (name: string, id: string, date: string, initials?: string) => void; label: string }) {
  const { user } = useUser();
  const { data: profile } = useMyProfile();
  if (!user) return null;
  return (
    <button
      type="button"
      onClick={() => onAssign(user.name, profile?.id ?? user.id, new Date().toISOString().slice(0, 10), profile?.initials)}
      className="flex items-center gap-1 text-[10px] text-gray-600 hover:text-gray-800 px-1.5 py-0.5 rounded hover:bg-gray-50 transition-colors"
      title={`Asignarme como ${label.toLowerCase()} con la fecha de hoy`}
    >
      <UserCheck className="w-3 h-3" /> Asignarme
    </button>
  );
}

function ProcStatusBadge({ status }: { status: ProcStatus }) {
  const base = 'inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-xs font-medium';
  const styles: Record<ProcStatus, string> = {
    PENDING:     semToneClass('neutral'),
    IN_PROGRESS: semToneClass('neutral'),
    COMPLETED:   semToneClass('verde'),
    NA:          semToneClass('gris'),
  };
  const icons: Record<ProcStatus, React.ReactElement> = {
    PENDING:     <Clock className="w-3 h-3" />,
    IN_PROGRESS: <Loader2 className="w-3 h-3 animate-spin" />,
    COMPLETED:   <CheckCircle2 className="w-3 h-3" />,
    NA:          <MinusCircle className="w-3 h-3" />,
  };
  return (
    <span className={`${base} ${styles[status]}`}>
      {icons[status]}
      {PROC_STATUS_LABEL[status]}
    </span>
  );
}

function ConclusionBadge({ conclusion }: { conclusion: StepConclusion }) {
  const base = 'inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[3px] text-xs font-medium';
  const styles: Record<StepConclusion, string> = {
    PENDING:      semToneClass('neutral'),
    NO_EXCEPTION: semToneClass('verde'),
    EXCEPTION:    semToneClass('rojo'),
    NA:           semToneClass('gris'),
  };
  return <span className={`${base} ${styles[conclusion]}`}>{CONCLUSION_LABEL[conclusion]}</span>;
}

// ─── Step Form ───────────────────────────────────────────────────────────────

const ASSERTIONS_LIST = ['EXI', 'VAL', 'COM', 'OCC', 'EXA', 'COR', 'CLA', 'PRE', 'DER'];

interface StepFormProps {
  initial?: Partial<AuditStep>;
  procedureRef: string;
  papers: AuditPaperRef[];
  onSave: (data: Partial<AuditStep>) => void;
  onCancel: () => void;
  saving: boolean;
}

function StepForm({ initial, procedureRef, papers, onSave, onCancel, saving }: StepFormProps) {
  const [form, setForm] = useState<Partial<AuditStep>>({
    refNumber:    initial?.refNumber    ?? `${procedureRef}-A`,
    description:  initial?.description  ?? '',
    assertions:   initial?.assertions   ?? [],
    testType:     initial?.testType     ?? 'DETAIL',
    nature:       initial?.nature       ?? 'INSPECTION',
    timing:       initial?.timing       ?? 'YEAR_END',
    extent:       initial?.extent       ?? '',
    population:   initial?.population   ?? '',
    performedByName: initial?.performedByName ?? '',
    performedByInitials: initial?.performedByInitials ?? '',
    performedById:   initial?.performedById   ?? '',
    datePerformed:   initial?.datePerformed   ?? '',
    reviewedByName:  initial?.reviewedByName  ?? '',
    reviewedByInitials: initial?.reviewedByInitials ?? '',
    reviewedById:    initial?.reviewedById    ?? '',
    dateReviewed:    initial?.dateReviewed    ?? '',
    wpRef:           initial?.wpRef           ?? '',
    resultDescription: initial?.resultDescription ?? '',
    conclusion:    initial?.conclusion    ?? 'PENDING',
    exceptionText: initial?.exceptionText ?? '',
    exceptionAmount: initial?.exceptionAmount ?? null,
    difRef:        initial?.difRef ?? '',
    hoursPlanned:  initial?.hoursPlanned  ?? undefined,
    hoursActual:   initial?.hoursActual   ?? undefined,
    status:        initial?.status        ?? 'DRAFT',
  });

  const set = (k: keyof AuditStep, v: unknown) =>
    setForm(prev => ({ ...prev, [k]: v }));

  const toggleAssertion = (a: string) =>
    setForm(prev => ({
      ...prev,
      assertions: (prev.assertions ?? []).includes(a)
        ? (prev.assertions ?? []).filter(x => x !== a)
        : [...(prev.assertions ?? []), a],
    }));

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-3 shadow-sm">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Referencia *</label>
          <input
            className="mt-1 w-full text-sm border border-gray-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-gray-400"
            value={form.refNumber ?? ''}
            onChange={e => set('refNumber', e.target.value)}
            placeholder="B-AR-01-A"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Estado</label>
          <select
            className="mt-1 w-full text-sm border border-gray-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-gray-400"
            value={form.status}
            onChange={e => set('status', e.target.value)}
          >
            {(Object.keys(STEP_STATUS_LABEL) as StepStatus[]).map(k => (
              <option key={k} value={k}>{STEP_STATUS_LABEL[k]}</option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Descripción de la actividad *</label>
        <textarea
          rows={2}
          className="mt-1 w-full text-sm border border-gray-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-gray-400 resize-none"
          value={form.description ?? ''}
          onChange={e => set('description', e.target.value)}
          placeholder="Descripción detallada del paso de auditoría..."
        />
      </div>

      {/* Aserciones */}
      <div>
        <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Aserciones (NIA 315)</label>
        <div className="mt-1 flex flex-wrap gap-1">
          {ASSERTIONS_LIST.map(a => (
            <button
              key={a}
              type="button"
              onClick={() => toggleAssertion(a)}
              className={`px-2 py-0.5 rounded text-xs font-medium border transition-colors ${
                (form.assertions ?? []).includes(a)
                  ? 'bg-nc-accent text-white border-gray-600'
                  : 'bg-white text-gray-600 border-gray-300 hover:border-gray-400'
              }`}
            >
              {a}
            </button>
          ))}
        </div>
      </div>

      {/* Tipo / Naturaleza / Timing */}
      <div className="grid grid-cols-3 gap-2">
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Tipo prueba</label>
          <select
            className="mt-1 w-full text-xs border border-gray-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-gray-400"
            value={form.testType}
            onChange={e => set('testType', e.target.value)}
          >
            {(Object.keys(TEST_TYPE_LABEL) as TestType[]).map(k => (
              <option key={k} value={k}>{TEST_TYPE_LABEL[k]}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Naturaleza</label>
          <select
            className="mt-1 w-full text-xs border border-gray-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-gray-400"
            value={form.nature}
            onChange={e => set('nature', e.target.value)}
          >
            {(Object.keys(NATURE_LABEL) as AuditNature[]).map(k => (
              <option key={k} value={k}>{NATURE_LABEL[k]}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Timing</label>
          <select
            className="mt-1 w-full text-xs border border-gray-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-gray-400"
            value={form.timing}
            onChange={e => set('timing', e.target.value)}
          >
            {(Object.keys(TIMING_LABEL) as AuditTiming[]).map(k => (
              <option key={k} value={k}>{TIMING_LABEL[k]}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Extensión / Población */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Extensión / Muestra</label>
          <input
            className="mt-1 w-full text-sm border border-gray-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-gray-400"
            value={form.extent ?? ''}
            onChange={e => set('extent', e.target.value)}
            placeholder="45 ítems MUS, 100% saldo"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Población / Fuente</label>
          <input
            className="mt-1 w-full text-sm border border-gray-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-gray-400"
            value={form.population ?? ''}
            onChange={e => set('population', e.target.value)}
            placeholder="Mayor de CxC al 31/12/2025"
          />
        </div>
      </div>

      {/* Realizado por / Revisado por — no se escriben a mano: el botón "Asignarme"
          toma el usuario de la sesión y la fecha de hoy; el campo queda atenuado. */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Realizado por (ISA 230)</label>
            <AssignMeButton
              label="realizado por"
              onAssign={(name, id, date, initials) => setForm(prev => ({ ...prev, performedByName: name, performedById: id, datePerformed: date, performedByInitials: initials }))}
            />
          </div>
          <input
            disabled
            className="mt-1 w-full text-sm border border-gray-200 rounded-lg px-3 py-1.5 bg-gray-50 text-gray-500"
            value={form.performedByName ?? ''}
            placeholder="Sin asignar"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Fecha realizado</label>
          <input
            disabled
            type="date"
            className="mt-1 w-full text-sm border border-gray-200 rounded-lg px-3 py-1.5 bg-gray-50 text-gray-500"
            value={form.datePerformed ? form.datePerformed.split('T')[0] : ''}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Revisado por</label>
            <AssignMeButton
              label="revisado por"
              onAssign={(name, id, date, initials) => setForm(prev => ({ ...prev, reviewedByName: name, reviewedById: id, dateReviewed: date, reviewedByInitials: initials }))}
            />
          </div>
          <input
            disabled
            className="mt-1 w-full text-sm border border-gray-200 rounded-lg px-3 py-1.5 bg-gray-50 text-gray-500"
            value={form.reviewedByName ?? ''}
            placeholder="Sin asignar"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Fecha revisión</label>
          <input
            disabled
            type="date"
            className="mt-1 w-full text-sm border border-gray-200 rounded-lg px-3 py-1.5 bg-gray-50 text-gray-500"
            value={form.dateReviewed ? form.dateReviewed.split('T')[0] : ''}
          />
        </div>
      </div>

      {/* W/P Ref / Conclusión */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Referencia cruzada (ISA 230)</label>
          <div className="mt-1">
            <PaperRefPicker
              value={form.wpRef}
              papers={papers}
              onChange={code => set('wpRef', code ?? '')}
            />
          </div>
        </div>
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Conclusión (ISA 330 §28d)</label>
          <select
            className="mt-1 w-full text-sm border border-gray-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-gray-400"
            value={form.conclusion}
            onChange={e => set('conclusion', e.target.value)}
          >
            {(Object.keys(CONCLUSION_LABEL) as StepConclusion[]).map(k => (
              <option key={k} value={k}>{CONCLUSION_LABEL[k]}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Resultado */}
      <div>
        <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Descripción del resultado</label>
        <textarea
          rows={2}
          className="mt-1 w-full text-sm border border-gray-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-gray-400 resize-none"
          value={form.resultDescription ?? ''}
          onChange={e => set('resultDescription', e.target.value)}
          placeholder="Resultado de la prueba, observaciones relevantes..."
        />
      </div>

      {/* Excepción condicional */}
      {form.conclusion === 'EXCEPTION' && (
        <div className="space-y-2 border border-red-200 rounded-xl p-3 bg-red-50">
          <p className="text-xs font-semibold text-red-700 flex items-center gap-1">
            <AlertCircle className="w-3.5 h-3.5" /> Excepción identificada
          </p>
          <div>
            <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Descripción de excepción</label>
            <textarea
              rows={2}
              className="mt-1 w-full text-sm border border-red-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-red-400 bg-white resize-none"
              value={form.exceptionText ?? ''}
              onChange={e => set('exceptionText', e.target.value)}
              placeholder="Descripción de la diferencia encontrada..."
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Monto de la excepción ($)</label>
            <input
              type="number"
              step={0.01}
              className="mt-1 w-full text-sm border border-red-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-red-400 bg-white"
              value={form.exceptionAmount ?? ''}
              onChange={e => set('exceptionAmount', e.target.value ? Number(e.target.value) : null)}
              placeholder="Deje vacío si no tiene efecto monetario"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Dónde quedó registrada</label>
            <input
              className="mt-1 w-full text-sm border border-red-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-red-400 bg-white"
              value={form.difRef ?? ''}
              onChange={e => set('difRef', e.target.value)}
              placeholder="Diferencia, hallazgo o «Sin efecto monetario»"
            />
          </div>
        </div>
      )}

      {/* Horas */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Horas planificadas</label>
          <input
            type="number"
            min={0}
            step={0.5}
            className="mt-1 w-full text-sm border border-gray-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-gray-400"
            value={form.hoursPlanned ?? ''}
            onChange={e => set('hoursPlanned', e.target.value ? Number(e.target.value) : undefined)}
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Horas utilizadas</label>
          <input
            type="number"
            min={0}
            step={0.5}
            className="mt-1 w-full text-sm border border-gray-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-gray-400"
            value={form.hoursActual ?? ''}
            onChange={e => set('hoursActual', e.target.value ? Number(e.target.value) : undefined)}
          />
        </div>
      </div>

      {/* Actions */}
      <div className="flex justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="flex items-center gap-1 px-3 py-1.5 text-sm text-gray-600 border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors"
        >
          <X className="w-4 h-4" /> Cancelar
        </button>
        <button
          type="button"
          onClick={() => onSave(form)}
          disabled={saving || !form.refNumber || !form.description}
          className="flex items-center gap-1 px-4 py-1.5 text-sm bg-nc-accent text-white rounded-lg hover:bg-nc-accent-hover disabled:opacity-50 transition-colors"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          Guardar
        </button>
      </div>
    </div>
  );
}

// ─── Procedure Form ───────────────────────────────────────────────────────────

interface ProcFormProps {
  initial?: Partial<AuditProcedure>;
  papers: AuditPaperRef[];
  risks: AuditRiskRef[];
  onSave: (data: Partial<AuditProcedure>) => void;
  onCancel: () => void;
  saving: boolean;
}

function ProcForm({ initial, papers, risks, onSave, onCancel, saving }: ProcFormProps) {
  const [form, setForm] = useState<Partial<AuditProcedure>>({
    refNumber:    initial?.refNumber    ?? '',
    description:  initial?.description  ?? '',
    assertions:   initial?.assertions   ?? [],
    significantRisk: initial?.significantRisk ?? false,
    rmmLevel:     initial?.rmmLevel     ?? '',
    rmmRiskRef:   initial?.rmmRiskRef   ?? [],
    wpRef:        initial?.wpRef        ?? '',
    status:       initial?.status       ?? 'PENDING',
  });

  const set = (k: keyof AuditProcedure, v: unknown) =>
    setForm(prev => ({ ...prev, [k]: v }));

  const toggleAssertion = (a: string) =>
    setForm(prev => ({
      ...prev,
      assertions: (prev.assertions ?? []).includes(a)
        ? (prev.assertions ?? []).filter(x => x !== a)
        : [...(prev.assertions ?? []), a],
    }));

  return (
    <div className="bg-gray-50 border border-gray-200 rounded-xl p-4 space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Referencia *</label>
          <input
            className="mt-1 w-full text-sm border border-gray-200 rounded-lg px-3 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-gray-400"
            value={form.refNumber ?? ''}
            onChange={e => set('refNumber', e.target.value)}
            placeholder="B-AR-01"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Nivel RMM</label>
          <select
            className="mt-1 w-full text-sm border border-gray-200 rounded-lg px-3 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-gray-400"
            value={form.rmmLevel ?? ''}
            onChange={e => set('rmmLevel', e.target.value)}
          >
            <option value="">— Sin especificar —</option>
            {['BAJO', 'MODERADO', 'ALTO', 'MUY_ALTO'].map(r => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Descripción del procedimiento *</label>
        <textarea
          rows={2}
          className="mt-1 w-full text-sm border border-gray-200 rounded-lg px-3 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-gray-400 resize-none"
          value={form.description ?? ''}
          onChange={e => set('description', e.target.value)}
          placeholder="Descripción del área/ciclo y objetivo del procedimiento..."
        />
      </div>

      <div>
        <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Aserciones relevantes</label>
        <div className="mt-1 flex flex-wrap gap-1">
          {ASSERTIONS_LIST.map(a => (
            <button
              key={a}
              type="button"
              onClick={() => toggleAssertion(a)}
              className={`px-2 py-0.5 rounded text-xs font-medium border transition-colors ${
                (form.assertions ?? []).includes(a)
                  ? 'bg-nc-accent text-white border-gray-600'
                  : 'bg-white text-gray-600 border-gray-300 hover:border-gray-400'
              }`}
            >
              {a}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-3">
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            className="w-4 h-4 text-red-600 rounded"
            checked={form.significantRisk ?? false}
            onChange={e => set('significantRisk', e.target.checked)}
          />
          <span className="text-sm text-gray-700 flex items-center gap-1">
            <ShieldAlert className="w-4 h-4 text-red-500" />
            Riesgo Significativo (NIA 330 §18)
          </span>
        </label>
      </div>

      {/* Referencia cruzada + riesgos vinculados */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Referencia cruzada</label>
          <div className="mt-1">
            <PaperRefPicker value={form.wpRef} papers={papers} onChange={code => set('wpRef', code ?? '')} />
          </div>
        </div>
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Riesgos relacionados (ISA 330 §28c)</label>
          <div className="mt-1">
            <RiskRefPicker value={form.rmmRiskRef ?? []} risks={risks} onChange={refs => set('rmmRiskRef', refs)} />
          </div>
        </div>
      </div>

      <div className="flex justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="flex items-center gap-1 px-3 py-1.5 text-sm text-gray-600 border border-gray-200 rounded-lg hover:bg-gray-50 bg-white transition-colors"
        >
          <X className="w-4 h-4" /> Cancelar
        </button>
        <button
          type="button"
          onClick={() => onSave(form)}
          disabled={saving || !form.refNumber || !form.description}
          className="flex items-center gap-1 px-4 py-1.5 text-sm bg-nc-accent text-white rounded-lg hover:bg-nc-accent-hover disabled:opacity-50 transition-colors"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          Guardar
        </button>
      </div>
    </div>
  );
}

// ─── Step Row ─────────────────────────────────────────────────────────────────

interface StepRowProps {
  step: AuditStep;
  papers: AuditPaperRef[];
  onUpdate: (stepId: string, data: Partial<AuditStep>) => Promise<void>;
  onDelete: (stepId: string) => Promise<void>;
  onAddEvidence: (stepId: string, file: File) => Promise<StepEvidence>;
  onDeleteEvidence: (stepId: string, evidenceId: string) => Promise<void>;
  readOnly: boolean;
}

function StepRow({ step, papers, onUpdate, onDelete, onAddEvidence, onDeleteEvidence, readOnly }: StepRowProps) {
  const [editing,       setEditing]    = useState(false);
  const [saving,        setSaving]     = useState(false);
  const [uploading,     setUploading]  = useState(false);
  const [showEvidence,  setShowEvid]   = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleSave = async (data: Partial<AuditStep>) => {
    setSaving(true);
    try {
      await onUpdate(step.id, data);
      setEditing(false);
    } finally { setSaving(false); }
  };

  const handleDelete = async () => {
    if (!confirm('¿Eliminar esta actividad?')) return;
    setDeleting(true);
    try { await onDelete(step.id); }
    finally { setDeleting(false); }
  };

  const handleEvidenceUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      await onAddEvidence(step.id, file);
      setShowEvid(true);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Error al subir archivo');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  if (editing) {
    return (
      <div className="mt-2">
        <StepForm
          initial={step}
          procedureRef={step.refNumber.split('-').slice(0, -1).join('-')}
          papers={papers}
          onSave={handleSave}
          onCancel={() => setEditing(false)}
          saving={saving}
        />
      </div>
    );
  }

  return (
    <div className="py-2.5 px-3 rounded-lg hover:bg-gray-50 transition-colors group">
      {/* Main row: ref | description | actions */}
      <div className="flex items-start gap-3">
        {/* Left: ref */}
        <div className="flex-shrink-0 min-w-[80px]">
          <span className="text-xs font-mono font-semibold text-gray-600">{step.refNumber}</span>
        </div>

        {/* Center: description + metadata */}
        <div className="flex-1 min-w-0">
          <p className="text-sm text-gray-800 leading-snug">{step.description}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {step.assertions.length > 0 && (
              <span className="text-[10px] text-gray-500">
                {step.assertions.join(' · ')}
              </span>
            )}
            <span className="text-[10px] text-gray-400">•</span>
            <span className="text-[10px] text-gray-500">{TEST_TYPE_LABEL[step.testType]}</span>
            <span className="text-[10px] text-gray-400">•</span>
            <span className="text-[10px] text-gray-500">{NATURE_LABEL[step.nature]}</span>
            <span className="text-[10px] text-gray-400">•</span>
            <span className="text-[10px] text-gray-500">{TIMING_LABEL[step.timing]}</span>
            {step.extent && (
              <>
                <span className="text-[10px] text-gray-400">•</span>
                <span className="text-[10px] text-gray-500">{step.extent}</span>
              </>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {step.performedByName && (
              <span className="text-[10px] text-gray-600" title={step.performedByName}>
                ✍ {step.performedByInitials || step.performedByName}
                {step.datePerformed && ` · ${formatDate(step.datePerformed)}`}
              </span>
            )}
            {step.reviewedByName && (
              <span className="text-[10px] text-gray-600" title={step.reviewedByName}>
                ✔ {step.reviewedByInitials || step.reviewedByName}
                {step.dateReviewed && ` · ${formatDate(step.dateReviewed)}`}
              </span>
            )}
            {step.wpRef && (
              <span className="text-[10px] font-mono bg-gray-100 px-1 py-0.5 rounded text-gray-700">
                📎 {step.wpRef}
              </span>
            )}
            <ConclusionBadge conclusion={step.conclusion} />
            {step.conclusion === 'EXCEPTION' && step.exceptionText && (
              <span className="text-[10px] text-red-700 bg-red-50 px-1.5 py-0.5 rounded">
                ⚠ {step.exceptionText.slice(0, 60)}{step.exceptionText.length > 60 ? '…' : ''}
              </span>
            )}
          </div>
          {step.conclusion === 'EXCEPTION' && <ExceptionTransfer step={step} readOnly={readOnly} onRegistered={onUpdate} />}
        </div>

        {/* Right: actions */}
        <div className="flex-shrink-0 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
          <button
            onClick={() => setShowEvid(v => !v)}
            className={`flex items-center p-1 rounded transition-colors ${step.evidences.length > 0 ? 'text-amber-600 hover:bg-amber-100' : 'text-gray-400 hover:bg-gray-100'}`}
            title={`${step.evidences.length} archivo(s) de evidencia`}
          >
            <Paperclip className="w-3.5 h-3.5" />
            {step.evidences.length > 0 && (
              <span className="ml-0.5 text-[9px] font-bold">{step.evidences.length}</span>
            )}
          </button>
          {!readOnly && (
            <>
              <button
                onClick={() => setEditing(true)}
                className="p-1 rounded hover:bg-gray-100 text-gray-600 transition-colors"
                title="Editar actividad"
              >
                <FileText className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={handleDelete}
                disabled={deleting}
                className="p-1 rounded hover:bg-red-100 text-red-500 transition-colors"
                title="Eliminar actividad"
              >
                {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Evidence panel (below, full-width) */}
      {showEvidence && (
        <div className="ml-[92px] mt-2 space-y-1.5">
          {step.evidences.map(ev => (
            <div key={ev.id} className="flex items-center gap-2 text-xs bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5">
              <Paperclip className="w-3 h-3 text-amber-600 flex-shrink-0" />
              <span className="flex-1 truncate text-gray-700">{ev.fileName}</span>
              <span className="text-gray-400 text-[10px]">{(ev.size / 1024).toFixed(0)} KB</span>
              {!readOnly && (
                <button
                  onClick={() => onDeleteEvidence(step.id, ev.id)}
                  className="text-red-400 hover:text-red-600"
                  title="Eliminar evidencia"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          ))}
          {!readOnly && (
            <label className="flex items-center gap-1.5 cursor-pointer text-xs text-gray-600 hover:text-gray-800">
              {uploading
                ? <Loader2 className="w-3 h-3 animate-spin" />
                : <Upload className="w-3 h-3" />}
              <span>{uploading ? 'Subiendo…' : 'Adjuntar archivo (máx 25 MB)'}</span>
              <input
                type="file"
                className="hidden"
                onChange={handleEvidenceUpload}
                disabled={uploading}
              />
            </label>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Procedure Card ───────────────────────────────────────────────────────────

interface ProcCardProps {
  proc: AuditProcedure;
  papers: AuditPaperRef[];
  risks: AuditRiskRef[];
  onUpdateProc:    (id: string, data: Partial<AuditProcedure>) => Promise<void>;
  onDeleteProc:    (id: string) => Promise<void>;
  onCreateStep:    (procedureId: string, data: Partial<AuditStep>) => Promise<void>;
  onUpdateStep:    (stepId: string, data: Partial<AuditStep>) => Promise<void>;
  onDeleteStep:    (stepId: string) => Promise<void>;
  onAddEvidence:   (stepId: string, file: File) => Promise<StepEvidence>;
  onDeleteEvidence:(stepId: string, evidenceId: string) => Promise<void>;
  readOnly: boolean;
}

function ProcCard({
  proc, papers, risks, onUpdateProc, onDeleteProc, onCreateStep, onUpdateStep, onDeleteStep,
  onAddEvidence, onDeleteEvidence, readOnly,
}: ProcCardProps) {
  const [open,       setOpen]      = useState(false);
  const [editingProc, setEditProc] = useState(false);
  const [addingStep,  setAddStep]  = useState(false);
  const [saving,     setSaving]    = useState(false);
  const [deleting,   setDeleting]  = useState(false);

  const completedSteps = proc.steps.filter(s => s.status === 'APPROVED' || s.status === 'CLEARED').length;
  const totalSteps = proc.steps.length;

  const handleUpdateProc = async (data: Partial<AuditProcedure>) => {
    setSaving(true);
    try {
      await onUpdateProc(proc.id, data);
      setEditProc(false);
    } finally { setSaving(false); }
  };

  const handleDeleteProc = async () => {
    if (!confirm(`¿Eliminar el procedimiento "${proc.refNumber}" y todas sus actividades?`)) return;
    setDeleting(true);
    try { await onDeleteProc(proc.id); }
    finally { setDeleting(false); }
  };

  const handleAddStep = async (data: Partial<AuditStep>) => {
    setSaving(true);
    try {
      await onCreateStep(proc.id, data);
      setAddStep(false);
    } finally { setSaving(false); }
  };

  if (editingProc) {
    return (
      <div className="border border-gray-300 rounded-xl overflow-hidden">
        <ProcForm
          initial={proc}
          papers={papers}
          risks={risks}
          onSave={handleUpdateProc}
          onCancel={() => setEditProc(false)}
          saving={saving}
        />
      </div>
    );
  }

  return (
    <div className="border border-gray-200 rounded-xl overflow-hidden hover:border-gray-200 transition-colors">
      {/* Procedure header */}
      <div
        className="flex items-start gap-3 p-3 cursor-pointer select-none bg-white hover:bg-gray-50 transition-colors"
        onClick={() => setOpen(o => !o)}
      >
        <div className="flex-shrink-0 mt-0.5 text-gray-400">
          {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </div>

        {/* Ref + sig risk */}
        <div className="flex-shrink-0 min-w-[80px]">
          <span className="text-sm font-mono font-bold text-gray-700">{proc.refNumber}</span>
          {proc.significantRisk && (
            <span className="ml-1.5 inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-[9px] font-bold bg-red-100 text-red-700">
              <ShieldAlert className="w-2.5 h-2.5" /> SIG
            </span>
          )}
        </div>

        {/* Description + meta */}
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-gray-900 leading-snug">{proc.description}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {proc.assertions.length > 0 && (
              <span className="text-xs text-gray-500">{proc.assertions.join(' · ')}</span>
            )}
            {proc.rmmLevel && (
              <span className={`px-1.5 py-0.5 rounded-[3px] text-[10px] font-semibold ${RMM_COLOR[proc.rmmLevel] ?? 'bg-sem-gris text-sem-ink'}`}>
                RMM {proc.rmmLevel}
              </span>
            )}
            <ProcStatusBadge status={proc.status} />
            {totalSteps > 0 && (
              <span className="text-[10px] text-gray-500">
                {completedSteps}/{totalSteps} actividades completadas
              </span>
            )}
          </div>
        </div>

        {/* Actions */}
        {!readOnly && (
          <div className="flex-shrink-0 flex items-center gap-1" onClick={e => e.stopPropagation()}>
            <button
              onClick={() => setEditProc(true)}
              className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-600 transition-colors"
              title="Editar procedimiento"
            >
              <FileText className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={handleDeleteProc}
              disabled={deleting}
              className="p-1.5 rounded-lg hover:bg-red-100 text-red-500 transition-colors"
              title="Eliminar procedimiento"
            >
              {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        )}
      </div>

      {/* Steps panel — sangrado respecto al procedimiento padre, para que se lea
          visualmente como hijo de éste (una actividad siempre cuelga de un
          procedimiento, nunca existe por sí sola). */}
      {open && (
        <div className="border-t border-gray-100 bg-gray-50 px-3 py-3 pl-8 border-l-2 border-l-gray-100 ml-3">
          {proc.steps.length === 0 && !addingStep ? (
            <p className="text-xs text-gray-400 italic py-2 text-center">
              Sin actividades. Haz clic en "+ Actividad" para agregar.
            </p>
          ) : (
            <div className="space-y-0.5">
              {proc.steps.map(step => (
                <StepRow
                  key={step.id}
                  step={step}
                  papers={papers}
                  onUpdate={onUpdateStep}
                  onDelete={onDeleteStep}
                  onAddEvidence={onAddEvidence}
                  onDeleteEvidence={onDeleteEvidence}
                  readOnly={readOnly}
                />
              ))}
            </div>
          )}

          {addingStep ? (
            <div className="mt-2">
              <StepForm
                procedureRef={proc.refNumber}
                papers={papers}
                onSave={handleAddStep}
                onCancel={() => setAddStep(false)}
                saving={saving}
              />
            </div>
          ) : !readOnly ? (
            <button
              onClick={() => setAddStep(true)}
              className="mt-2 w-full flex items-center justify-center gap-1 py-1.5 text-xs text-gray-600 border border-dashed border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" /> Actividad
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}

// ─── Main Panel ───────────────────────────────────────────────────────────────

interface ProcedureGridPanelProps {
  sectionId: string;
  readOnly?:  boolean;
}

export function ProcedureGridPanel({ sectionId, readOnly = false }: ProcedureGridPanelProps) {
  const [procedures, setProcedures] = useState<AuditProcedure[]>([]);
  const [papers,     setPapers]     = useState<AuditPaperRef[]>([]);
  const [risks,      setRisks]      = useState<AuditRiskRef[]>([]);
  const [loading,    setLoading]    = useState(true);
  const [error,      setError]      = useState<string | null>(null);
  const [addingProc, setAddProc]    = useState(false);
  const [saving,     setSaving]     = useState(false);
  const [aiLoading,  setAiLoading]  = useState(false);
  const [proposal, setProposal] = useState<ProgramProposal | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await apiClient.get<AuditProcedure[]>(`/audit-procedures/section/${sectionId}`);
      setProcedures(data);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Error al cargar procedimientos');
    } finally {
      setLoading(false);
    }
  }, [sectionId]);

  useEffect(() => { load(); }, [load]);

  // El avance del papel cuenta este cuadro: se vuelve a leer cuando pasa de pendiente a terminado o al revés.
  const qc = useQueryClient();
  const done = isProgramDone(procedures);
  const lastDone = useRef<boolean | null>(null);
  useEffect(() => {
    if (loading) return;
    if (lastDone.current !== null && lastDone.current !== done) void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'wp' && q.queryKey[2] === 'sections' });
    lastDone.current = done;
  }, [done, loading, qc]);

  // Picker data (referencia cruzada + riesgos vinculables) — solo para lectura/edición,
  // no bloquea la carga de procedimientos si fallan.
  useEffect(() => {
    apiClient.get<AuditPaperRef[]>(`/audit-procedures/section/${sectionId}/audit-papers`)
      .then(setPapers).catch(() => setPapers([]));
    apiClient.get<AuditRiskRef[]>(`/audit-procedures/section/${sectionId}/audit-risks`)
      .then(setRisks).catch(() => setRisks([]));
  }, [sectionId]);

  // ─── Procedure ops

  const handleCreateProc = async (data: Partial<AuditProcedure>) => {
    setSaving(true);
    try {
      // status isn't accepted by the create DTO — new procedures always start
      // PENDING server-side; ProcForm's local state includes it only because the
      // same form component is reused for editing (where status IS updatable).
      const { status: _status, ...payload } = data;
      const created = await apiClient.post<AuditProcedure>(`/audit-procedures/section/${sectionId}`, payload);
      setProcedures(prev => [...prev, created]);
      setAddProc(false);
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : 'Error al crear procedimiento');
    } finally { setSaving(false); }
  };

  const handleUpdateProc = async (id: string, data: Partial<AuditProcedure>) => {
    const updated = await apiClient.patch<AuditProcedure>(`/audit-procedures/${id}`, data);
    setProcedures(prev => prev.map(p => p.id === id ? updated : p));
  };

  const handleDeleteProc = async (id: string) => {
    await apiClient.delete(`/audit-procedures/${id}`);
    setProcedures(prev => prev.filter(p => p.id !== id));
  };

  // ─── Step ops

  const handleCreateStep = async (procedureId: string, data: Partial<AuditStep>) => {
    const created = await apiClient.post<AuditStep>(`/audit-procedures/${procedureId}/steps`, data);
    setProcedures(prev => prev.map(p =>
      p.id === procedureId ? { ...p, steps: [...p.steps, created] } : p,
    ));
  };

  const handleUpdateStep = async (stepId: string, data: Partial<AuditStep>) => {
    const updated = await apiClient.patch<AuditStep>(`/audit-procedures/steps/${stepId}`, data);
    setProcedures(prev => prev.map(p => ({
      ...p,
      steps: p.steps.map(s => s.id === stepId ? updated : s),
    })));
  };

  const handleDeleteStep = async (stepId: string) => {
    await apiClient.delete(`/audit-procedures/steps/${stepId}`);
    setProcedures(prev => prev.map(p => ({
      ...p,
      steps: p.steps.filter(s => s.id !== stepId),
    })));
  };

  // ─── Evidence ops

  const handleAddEvidence = async (stepId: string, file: File): Promise<StepEvidence> => {
    const form = new FormData();
    form.append('file', file);
    const evidence = await apiClient.postForm<StepEvidence>(`/audit-procedures/steps/${stepId}/evidences`, form);
    setProcedures(prev => prev.map(p => ({
      ...p,
      steps: p.steps.map(s =>
        s.id === stepId ? { ...s, evidences: [...s.evidences, evidence] } : s,
      ),
    })));
    return evidence;
  };

  const handleDeleteEvidence = async (stepId: string, evidenceId: string) => {
    await apiClient.delete(`/audit-procedures/steps/${stepId}/evidences/${evidenceId}`);
    setProcedures(prev => prev.map(p => ({
      ...p,
      steps: p.steps.map(s =>
        s.id === stepId ? { ...s, evidences: s.evidences.filter(e => e.id !== evidenceId) } : s,
      ),
    })));
  };

  // ─── AI suggest

  const handleAiSuggest = async () => {
    setAiLoading(true);
    try {
      setProposal(await apiClient.post<ProgramProposal>(`/audit-procedures/section/${sectionId}/ai-suggest`, {}));
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : 'Error al generar procedimientos con IA');
    } finally {
      setAiLoading(false);
    }
  };

  const handleAcceptProgram = async (accepted: ProposedProcedure[]) => {
    const created = await apiClient.post<AuditProcedure[]>(`/audit-procedures/section/${sectionId}/program`, { procedures: accepted });
    setProcedures(prev => [...prev, ...created]);
    setProposal(null);
  };

  // ─── Stats

  const totalSteps     = procedures.reduce((n, p) => n + p.steps.length, 0);
  const completedSteps = procedures.reduce((n, p) =>
    n + p.steps.filter(s => s.status === 'APPROVED' || s.status === 'CLEARED').length, 0);
  const completedPct   = totalSteps > 0 ? Math.round((completedSteps / totalSteps) * 100) : 0;

  // ─── Render

  if (loading) {
    return (
      <div className="flex items-center justify-center py-10 text-gray-400">
        <Loader2 className="w-5 h-5 animate-spin mr-2" />
        <span className="text-sm">Cargando procedimientos…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center gap-2 py-4 text-red-600 text-sm">
        <AlertCircle className="w-4 h-4" />
        {error}
        <button onClick={load} className="ml-2 text-xs underline">Reintentar</button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Stats bar */}
      {procedures.length > 0 && (
        <div className="flex items-center gap-4 px-1 py-1.5 bg-gray-50 rounded-xl text-xs text-gray-600">
          <span>
            <strong className="text-gray-700">{procedures.length}</strong> procedimientos
          </span>
          <span>
            <strong className="text-gray-700">{totalSteps}</strong> actividades
          </span>
          <span>
            <strong className={completedPct === 100 ? 'text-emerald-600' : 'text-gray-700'}>
              {completedPct}%
            </strong> completado
          </span>
          {procedures.some(p => p.significantRisk) && (
            <span className="flex items-center gap-1 text-red-600">
              <ShieldAlert className="w-3 h-3" />
              {procedures.filter(p => p.significantRisk).length} riesgo(s) significativo(s)
            </span>
          )}
        </div>
      )}

      {/* Procedure list */}
      <div className="space-y-2">
        {procedures.map(proc => (
          <ProcCard
            key={proc.id}
            proc={proc}
            papers={papers}
            risks={risks}
            onUpdateProc={handleUpdateProc}
            onDeleteProc={handleDeleteProc}
            onCreateStep={handleCreateStep}
            onUpdateStep={handleUpdateStep}
            onDeleteStep={handleDeleteStep}
            onAddEvidence={handleAddEvidence}
            onDeleteEvidence={handleDeleteEvidence}
            readOnly={readOnly}
          />
        ))}
      </div>

      {/* Add procedure form or buttons */}
      {proposal && !readOnly ? (
        <ProgramProposalReview proposal={proposal} onAccept={handleAcceptProgram} onDiscard={() => setProposal(null)} />
      ) : addingProc ? (
        <ProcForm
          papers={papers}
          risks={risks}
          onSave={handleCreateProc}
          onCancel={() => setAddProc(false)}
          saving={saving}
        />
      ) : !readOnly ? (
        <div className="flex gap-2">
          <button
            onClick={() => setAddProc(true)}
            className="flex-1 flex items-center justify-center gap-2 py-3 text-sm text-gray-600 border-2 border-dashed border-gray-200 rounded-xl hover:bg-gray-50 hover:border-gray-400 transition-colors"
          >
            <Plus className="w-4 h-4" />
            Agregar procedimiento
          </button>
          <button
            onClick={handleAiSuggest}
            disabled={aiLoading}
            className="flex items-center justify-center gap-2 px-4 py-3 text-sm text-gray-700 bg-gray-50 border-2 border-dashed border-gray-300 rounded-xl hover:bg-gray-100 hover:border-gray-500 disabled:opacity-60 transition-colors"
            title="La IA propone procedimientos según los riesgos del encargo; usted elige cuáles agregar"
          >
            {aiLoading
              ? <Loader2 className="w-4 h-4 animate-spin" />
              : <Sparkles className="w-4 h-4" />}
            {aiLoading ? 'Generando…' : 'Proponer programa con IA'}
          </button>
        </div>
      ) : procedures.length === 0 ? (
        <p className="text-sm text-gray-400 italic text-center py-6">
          Sin procedimientos definidos.
        </p>
      ) : null}
    </div>
  );
}
