'use client';

import { useState, Component, type ErrorInfo, type ReactNode } from 'react';
import { Loader2, LayoutTemplate, CheckCircle2, AlertTriangle, RefreshCw, Sparkles } from 'lucide-react';
import {
  usePaperSections,
  useMentionIndex,
  useCreateReference,
  usePropagateTrialBalance,
  usePropagateAjustes,
  usePropagateFinancialAnalysis,
  usePropagateDiferencias,
  usePropagateControlDeficiencias,
  usePropagateConfirmaciones,
  usePropagateNia530ToMrci,
  usePropagateSegregacionToMrci,
  usePropagateRiesgosToMrci,
  usePropagateEquipoToMemo,
  useRecalculateCosoComponentAnalysis,
  usePropagateHallazgosToFindings,
  useSeedSubstantiveProcedures,
  useSeedCosoQuestions,
} from '@/hooks/useWorkingPaperGraph';
import { useSectionSaves } from '@/hooks/useSectionSaves';
import { ApiError } from '@/lib/api-client';
import { InitPaperPanel } from './InitPaperPanel';
import { SectionField } from './SectionField';
import type { AiDraftConfig } from './SectionField';
import { WorkOfflinePanel } from './WorkOfflinePanel';
import { FieldEvidencePanel } from './FieldEvidencePanel';
import { TrialBalanceImporter, AccountClassifier, AccountSemaforo } from './TrialBalancePanel';
import { VisitsPanel } from './VisitsPanel';
import { useAuditVisits } from '@/hooks/useAuditVisits';
import { VISITS_TAB, effectiveTab as pickEffectiveTab, paperTabs } from '@/lib/visits/paper-tabs';

import { MaterialidadPanel } from './MaterialidadPanel';
import { SamplingExecutionPanel } from './SamplingExecutionPanel';
import { RatioTrendChart, ConcentrationChart, VariationChart, AjeImpactChart, MaterialityBridgeChart } from './AnalyticsCharts';
import { CosoScorePanel, CosoPrincipleMiniChart, COSO_COMPONENTS } from './CosoScorePanel';
import { MethodologyInfo } from './MethodologyInfo';

// ─── PT-FIN-B07 S1 — botón "Propagar desde Balance" (B-00 S2 → Horizontal) ────

function BalancePropagateBar({ paperId }: { paperId: string }) {
  const propagate = usePropagateFinancialAnalysis();
  const [msg, setMsg] = useState('');
  const [isError, setIsError] = useState(false);

  async function handleClick() {
    setMsg('');
    setIsError(false);
    try {
      const res = await propagate.mutateAsync(paperId);
      setMsg(res.message);
      setIsError(false);
    } catch (err) {
      setMsg((err as Error).message || 'Error al propagar el balance');
      setIsError(true);
    }
  }

  return (
    <div className="pt-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-[11px] text-gray-400">
          Trae los saldos de 3 períodos ya clasificados en B-00 (Clasificador de Cuentas) y calcula las variaciones.
        </p>
        <button
          type="button"
          onClick={handleClick}
          disabled={propagate.isPending}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-nc-accent text-white text-xs font-semibold rounded-lg hover:bg-nc-accent-hover disabled:opacity-50 transition-colors shrink-0"
          title="Traer saldos clasificados desde B-00 y calcular variaciones"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${propagate.isPending ? 'animate-spin' : ''}`} />
          {propagate.isPending ? 'Propagando…' : 'Propagar desde Balance'}
        </button>
      </div>
      {msg && (
        <div className={`flex items-center gap-2 rounded-lg px-3 py-2 mt-2 text-xs ${
          isError ? 'bg-red-50 border border-red-200 text-red-700' : 'bg-gray-50 border border-gray-200 text-gray-700'
        }`}>
          {isError ? <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> : <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
          {msg}
        </div>
      )}
    </div>
  );
}

// ─── PT-FIN-B08 S1 — botón "Consolidar Diferencias" (C-SUST/C-NORM → B08) ─────

function DiferenciasPropagateBar({ paperId }: { paperId: string }) {
  const propagate = usePropagateDiferencias();
  const [msg, setMsg] = useState('');
  const [isError, setIsError] = useState(false);

  async function handleClick() {
    setMsg('');
    setIsError(false);
    try {
      const res = await propagate.mutateAsync(paperId);
      setMsg(res.message);
      setIsError(false);
    } catch (err) {
      setMsg((err as Error).message || 'Error al consolidar las diferencias');
      setIsError(true);
    }
  }

  return (
    <div className="pt-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-[11px] text-gray-400">
          Trae las diferencias de S1 de cada papel de ejecución (C-01..C-14, C-13/C-15) y recalcula S2/S3 vs materialidad.
        </p>
        <button
          type="button"
          onClick={handleClick}
          disabled={propagate.isPending}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-nc-accent text-white text-xs font-semibold rounded-lg hover:bg-nc-accent-hover disabled:opacity-50 transition-colors shrink-0"
          title="Consolidar diferencias desde los papeles de ejecución"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${propagate.isPending ? 'animate-spin' : ''}`} />
          {propagate.isPending ? 'Consolidando…' : 'Consolidar Diferencias'}
        </button>
      </div>
      {msg && (
        <div className={`flex items-center gap-2 rounded-lg px-3 py-2 mt-2 text-xs ${
          isError ? 'bg-red-50 border border-red-200 text-red-700' : 'bg-gray-50 border border-gray-200 text-gray-700'
        }`}>
          {isError ? <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> : <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
          {msg}
        </div>
      )}
    </div>
  );
}

// ─── PT-FIN-C-SUST S3 — botón "Cargar Procedimientos Sugeridos" (biblioteca) ──

function SeedProceduresBar({ paperId }: { paperId: string }) {
  const seed = useSeedSubstantiveProcedures();
  const [msg, setMsg] = useState('');
  const [isError, setIsError] = useState(false);

  async function handleClick() {
    setMsg('');
    setIsError(false);
    try {
      const res = await seed.mutateAsync(paperId);
      setMsg(res.message);
      setIsError(false);
    } catch (err) {
      setMsg((err as Error).message || 'Error al cargar los procedimientos');
      setIsError(true);
    }
  }

  return (
    <div className="pt-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-[11px] text-gray-400">
          Trae los procedimientos de la biblioteca sustantiva para esta área — nunca borra ni pisa filas ya llenadas.
        </p>
        <button
          type="button"
          onClick={handleClick}
          disabled={seed.isPending}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-nc-accent text-white text-xs font-semibold rounded-lg hover:bg-nc-accent-hover disabled:opacity-50 transition-colors shrink-0"
          title="Cargar procedimientos sugeridos de la biblioteca sustantiva"
        >
          <Sparkles className={`w-3.5 h-3.5 ${seed.isPending ? 'animate-pulse' : ''}`} />
          {seed.isPending ? 'Cargando…' : 'Cargar Procedimientos Sugeridos'}
        </button>
      </div>
      {msg && (
        <div className={`flex items-center gap-2 rounded-lg px-3 py-2 mt-2 text-xs ${
          isError ? 'bg-red-50 border border-red-200 text-red-700' : 'bg-gray-50 border border-gray-200 text-gray-700'
        }`}>
          {isError ? <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> : <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
          {msg}
        </div>
      )}
    </div>
  );
}

// ─── PT-COSO S1-S5 — botón "Cargar Preguntas Sugeridas" (biblioteca COSO) ─────

function SeedCosoQuestionsBar({ paperId, sectionKey }: { paperId: string; sectionKey: string }) {
  const seed = useSeedCosoQuestions();
  const [msg, setMsg] = useState('');
  const [isError, setIsError] = useState(false);

  async function handleClick() {
    setMsg('');
    setIsError(false);
    try {
      const res = await seed.mutateAsync({ paperId, sectionKey });
      setMsg(res.message);
      setIsError(false);
    } catch (err) {
      setMsg((err as Error).message || 'Error al cargar las preguntas');
      setIsError(true);
    }
  }

  return (
    <div className="pt-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-[11px] text-gray-400">
          Trae las preguntas de evaluación de la biblioteca COSO para este componente — nunca borra ni pisa filas ya llenadas.
        </p>
        <button
          type="button"
          onClick={handleClick}
          disabled={seed.isPending}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-nc-accent text-white text-xs font-semibold rounded-lg hover:bg-nc-accent-hover disabled:opacity-50 transition-colors shrink-0"
          title="Cargar preguntas sugeridas de la biblioteca de evaluación COSO"
        >
          <Sparkles className={`w-3.5 h-3.5 ${seed.isPending ? 'animate-pulse' : ''}`} />
          {seed.isPending ? 'Cargando…' : 'Cargar Preguntas Sugeridas'}
        </button>
      </div>
      {msg && (
        <div className={`flex items-center gap-2 rounded-lg px-3 py-2 mt-2 text-xs ${
          isError ? 'bg-red-50 border border-red-200 text-red-700' : 'bg-gray-50 border border-gray-200 text-gray-700'
        }`}>
          {isError ? <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> : <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
          {msg}
        </div>
      )}
    </div>
  );
}

// ─── PT-NIA265 S1 — botón "Consolidar Deficiencias" desde PT-A3 y PT-ITGC ─────

function DeficienciasCIPropagateBar({ paperId }: { paperId: string }) {
  const propagate = usePropagateControlDeficiencias();
  const [msg, setMsg] = useState('');
  const [isError, setIsError] = useState(false);

  async function handleClick() {
    setMsg('');
    setIsError(false);
    try {
      const res = await propagate.mutateAsync(paperId);
      setMsg(res.message);
      setIsError(false);
    } catch (err) {
      setMsg((err as Error).message || 'Error al consolidar las deficiencias');
      setIsError(true);
    }
  }

  return (
    <div className="pt-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-[11px] text-gray-400">
          Trae las excepciones de PT-A3 (controles de proceso) y PT-ITGC (controles generales de TI) — distinto de los Hallazgos generales.
        </p>
        <button
          type="button"
          onClick={handleClick}
          disabled={propagate.isPending}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-nc-accent text-white text-xs font-semibold rounded-lg hover:bg-nc-accent-hover disabled:opacity-50 transition-colors shrink-0"
          title="Consolidar deficiencias desde PT-A3 y PT-ITGC"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${propagate.isPending ? 'animate-spin' : ''}`} />
          {propagate.isPending ? 'Consolidando…' : 'Consolidar Deficiencias'}
        </button>
      </div>
      {msg && (
        <div className={`flex items-center gap-2 rounded-lg px-3 py-2 mt-2 text-xs ${
          isError ? 'bg-red-50 border border-red-200 text-red-700' : 'bg-gray-50 border border-gray-200 text-gray-700'
        }`}>
          {isError ? <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> : <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
          {msg}
        </div>
      )}
    </div>
  );
}

// ─── PT-FIN-C-SUST S1 — botón "Consolidar Confirmaciones" (NIA 505) ──────────

function ConfirmacionesPropagateBar({ paperId }: { paperId: string }) {
  const propagate = usePropagateConfirmaciones();
  const [msg, setMsg] = useState('');
  const [isError, setIsError] = useState(false);

  async function handleClick() {
    setMsg('');
    setIsError(false);
    try {
      const res = await propagate.mutateAsync(paperId);
      setMsg(res.message);
      setIsError(false);
    } catch (err) {
      setMsg((err as Error).message || 'Error al consolidar las confirmaciones');
      setIsError(true);
    }
  }

  return (
    <div className="pt-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-[11px] text-gray-400">
          Solo si esta área tiene confirmaciones externas (Bancos, CxC, CxP…): trae las conciliadas con diferencia y las sin respuesta desde el módulo de Confirmaciones (NIA 505).
        </p>
        <button
          type="button"
          onClick={handleClick}
          disabled={propagate.isPending}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-nc-accent text-white text-xs font-semibold rounded-lg hover:bg-nc-accent-hover disabled:opacity-50 transition-colors shrink-0"
          title="Consolidar Confirmaciones Externas (NIA 505)"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${propagate.isPending ? 'animate-spin' : ''}`} />
          {propagate.isPending ? 'Consolidando…' : 'Consolidar Confirmaciones'}
        </button>
      </div>
      {msg && (
        <div className={`flex items-center gap-2 rounded-lg px-3 py-2 mt-2 text-xs ${
          isError ? 'bg-red-50 border border-red-200 text-red-700' : 'bg-gray-50 border border-gray-200 text-gray-700'
        }`}>
          {isError ? <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> : <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
          {msg}
        </div>
      )}
    </div>
  );
}

// ─── PT-MRCI S1 — botón "Propagar desde NIA 530" (CONTROL_NO_EFECTIVO) ────────

function Nia530PropagateBar({ paperId }: { paperId: string }) {
  const propagate = usePropagateNia530ToMrci();
  const [msg, setMsg] = useState('');
  const [isError, setIsError] = useState(false);

  async function handleClick() {
    setMsg('');
    setIsError(false);
    try {
      const res = await propagate.mutateAsync(paperId);
      setMsg(res.message);
      setIsError(false);
    } catch (err) {
      setMsg((err as Error).message || 'Error al propagar desde PT-NIA530');
      setIsError(true);
    }
  }

  return (
    <div className="pt-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-[11px] text-gray-400">
          Trae de PT-NIA530 (Atributos) las áreas con CONTROL_NO_EFECTIVO y marca "Operando Efectivamente = No" + escala el Riesgo Residual en las filas coincidentes — nunca revierte una fila ya marcada.
        </p>
        <button
          type="button"
          onClick={handleClick}
          disabled={propagate.isPending}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-nc-accent text-white text-xs font-semibold rounded-lg hover:bg-nc-accent-hover disabled:opacity-50 transition-colors shrink-0"
          title="Propagar CONTROL_NO_EFECTIVO desde PT-NIA530"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${propagate.isPending ? 'animate-spin' : ''}`} />
          {propagate.isPending ? 'Propagando…' : 'Propagar desde NIA 530'}
        </button>
      </div>
      {msg && (
        <div className={`flex items-center gap-2 rounded-lg px-3 py-2 mt-2 text-xs ${
          isError ? 'bg-red-50 border border-red-200 text-red-700' : 'bg-gray-50 border border-gray-200 text-gray-700'
        }`}>
          {isError ? <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> : <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
          {msg}
        </div>
      )}
    </div>
  );
}

// ─── PT-MRCI S1 — botón "Propagar Segregación de Funciones" (PT-A3 S10) ───────

function SegregacionPropagateBar({ paperId }: { paperId: string }) {
  const propagate = usePropagateSegregacionToMrci();
  const [msg, setMsg] = useState('');
  const [isError, setIsError] = useState(false);

  async function handleClick() {
    setMsg('');
    setIsError(false);
    try {
      const res = await propagate.mutateAsync(paperId);
      setMsg(res.message);
      setIsError(false);
    } catch (err) {
      setMsg((err as Error).message || 'Error al propagar la segregación de funciones');
      setIsError(true);
    }
  }

  return (
    <div className="pt-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-[11px] text-gray-400">
          Trae de PT-A3 S10 (Segregación de Funciones) las incompatibilidades sin control compensatorio y las agrega como riesgos nuevos — reemplaza las filas propagadas antes, nunca toca las que agregó a mano.
        </p>
        <button
          type="button"
          onClick={handleClick}
          disabled={propagate.isPending}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-nc-accent text-white text-xs font-semibold rounded-lg hover:bg-nc-accent-hover disabled:opacity-50 transition-colors shrink-0"
          title="Propagar Segregación de Funciones desde PT-A3 S10"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${propagate.isPending ? 'animate-spin' : ''}`} />
          {propagate.isPending ? 'Propagando…' : 'Propagar Segregación de Funciones'}
        </button>
      </div>
      {msg && (
        <div className={`flex items-center gap-2 rounded-lg px-3 py-2 mt-2 text-xs ${
          isError ? 'bg-red-50 border border-red-200 text-red-700' : 'bg-gray-50 border border-gray-200 text-gray-700'
        }`}>
          {isError ? <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> : <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
          {msg}
        </div>
      )}
    </div>
  );
}

// ─── PT-MRCI S1 — botón "Propagar Riesgos" (PT-A2 S5/S6 + PT-A5 S1) ───────────

function RiesgosPropagateBar({ paperId }: { paperId: string }) {
  const propagate = usePropagateRiesgosToMrci();
  const [msg, setMsg] = useState('');
  const [isError, setIsError] = useState(false);

  async function handleClick() {
    setMsg('');
    setIsError(false);
    try {
      const res = await propagate.mutateAsync(paperId);
      setMsg(res.message);
      setIsError(false);
    } catch (err) {
      setMsg((err as Error).message || 'Error al propagar riesgos desde PT-A2/PT-A5');
      setIsError(true);
    }
  }

  return (
    <div className="pt-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-[11px] text-gray-400">
          Trae los riesgos de PT-A2 S5/S6 como filas — con Objetivo y Riesgo Inherente heredados, y Cuenta/Aserción si el encargo tiene PT-A5 (Financiera Externa) — y completa esas columnas en las filas que ya existan sin sobrescribir nada.
        </p>
        <button
          type="button"
          onClick={handleClick}
          disabled={propagate.isPending}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-nc-accent text-white text-xs font-semibold rounded-lg hover:bg-nc-accent-hover disabled:opacity-50 transition-colors shrink-0"
          title="Propagar riesgos desde PT-A2/PT-A5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${propagate.isPending ? 'animate-spin' : ''}`} />
          {propagate.isPending ? 'Propagando…' : 'Propagar Riesgos desde PT-A2/PT-A5'}
        </button>
      </div>
      {msg && (
        <div className={`flex items-center gap-2 rounded-lg px-3 py-2 mt-2 text-xs ${
          isError ? 'bg-red-50 border border-red-200 text-red-700' : 'bg-gray-50 border border-gray-200 text-gray-700'
        }`}>
          {isError ? <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> : <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
          {msg}
        </div>
      )}
    </div>
  );
}

// ─── PT-MEMO S6 — botón "Propagar Equipo Asignado" (AuditTeam) ────────────────

function EquipoPropagateBar({ paperId }: { paperId: string }) {
  const propagate = usePropagateEquipoToMemo();
  const [msg, setMsg] = useState('');
  const [isError, setIsError] = useState(false);

  async function handleClick() {
    setMsg('');
    setIsError(false);
    try {
      const res = await propagate.mutateAsync(paperId);
      setMsg(res.message);
      setIsError(false);
    } catch (err) {
      setMsg((err as Error).message || 'Error al propagar el equipo asignado');
      setIsError(true);
    }
  }

  return (
    <div className="pt-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-[11px] text-gray-400">
          Trae los miembros realmente asignados al encargo (Equipo del Encargo) como filas nuevas — el Rol y el Nombre quedan pre-llenados; complete las horas estimadas por fase.
        </p>
        <button
          type="button"
          onClick={handleClick}
          disabled={propagate.isPending}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-nc-accent text-white text-xs font-semibold rounded-lg hover:bg-nc-accent-hover disabled:opacity-50 transition-colors shrink-0"
          title="Propagar equipo asignado al encargo"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${propagate.isPending ? 'animate-spin' : ''}`} />
          {propagate.isPending ? 'Propagando…' : 'Propagar Equipo Asignado'}
        </button>
      </div>
      {msg && (
        <div className={`flex items-center gap-2 rounded-lg px-3 py-2 mt-2 text-xs ${
          isError ? 'bg-red-50 border border-red-200 text-red-700' : 'bg-gray-50 border border-gray-200 text-gray-700'
        }`}>
          {isError ? <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> : <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
          {msg}
        </div>
      )}
    </div>
  );
}

// ─── PT-NIA265 S2 — botón "Recalcular Análisis COSO" a partir de S1 ───────────

function CosoComponentAnalysisBar({ paperId }: { paperId: string }) {
  const recalculate = useRecalculateCosoComponentAnalysis();
  const [msg, setMsg] = useState('');
  const [isError, setIsError] = useState(false);

  async function handleClick() {
    setMsg('');
    setIsError(false);
    try {
      const res = await recalculate.mutateAsync(paperId);
      setMsg(res.message);
      setIsError(false);
    } catch (err) {
      setMsg((err as Error).message || 'Error al recalcular el análisis por componente');
      setIsError(true);
    }
  }

  return (
    <div className="pt-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-[11px] text-gray-400">
          Cuenta las deficiencias de S1 por componente COSO y severidad — la Evaluación e Impacto que ya hayas escrito no se pierden.
        </p>
        <button
          type="button"
          onClick={handleClick}
          disabled={recalculate.isPending}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-nc-accent text-white text-xs font-semibold rounded-lg hover:bg-nc-accent-hover disabled:opacity-50 transition-colors shrink-0"
          title="Recalcular conteos por componente COSO desde S1"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${recalculate.isPending ? 'animate-spin' : ''}`} />
          {recalculate.isPending ? 'Recalculando…' : 'Recalcular Análisis COSO'}
        </button>
      </div>
      {msg && (
        <div className={`flex items-center gap-2 rounded-lg px-3 py-2 mt-2 text-xs ${
          isError ? 'bg-red-50 border border-red-200 text-red-700' : 'bg-gray-50 border border-gray-200 text-gray-700'
        }`}>
          {isError ? <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> : <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
          {msg}
        </div>
      )}
    </div>
  );
}

// ─── PT-HALL S1 — botón "Sincronizar con Hallazgos del Dashboard" ─────────────

function HallazgosSyncBar({ paperId }: { paperId: string }) {
  const propagate = usePropagateHallazgosToFindings();
  const [msg, setMsg] = useState('');
  const [isError, setIsError] = useState(false);

  async function handleClick() {
    setMsg('');
    setIsError(false);
    try {
      const res = await propagate.mutateAsync(paperId);
      setMsg(res.message);
      setIsError(false);
    } catch (err) {
      setMsg((err as Error).message || 'Error al sincronizar los hallazgos');
      setIsError(true);
    }
  }

  return (
    <div className="pt-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-[11px] text-gray-400">
          Crea el hallazgo en el módulo de Hallazgos o actualiza el que siga en borrador. El seguimiento de informes anteriores no se cuenta aquí.
        </p>
        <button
          type="button"
          onClick={handleClick}
          disabled={propagate.isPending}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-nc-accent text-white text-xs font-semibold rounded-lg hover:bg-nc-accent-hover disabled:opacity-50 transition-colors shrink-0"
          title="Sincronizar con el contador de Hallazgos del dashboard"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${propagate.isPending ? 'animate-spin' : ''}`} />
          {propagate.isPending ? 'Sincronizando…' : 'Sincronizar con Hallazgos del Dashboard'}
        </button>
      </div>
      {msg && (
        <div className={`flex items-center gap-2 rounded-lg px-3 py-2 mt-2 text-xs ${
          isError ? 'bg-red-50 border border-red-200 text-red-700' : 'bg-gray-50 border border-gray-200 text-gray-700'
        }`}>
          {isError ? <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> : <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
          {msg}
        </div>
      )}
    </div>
  );
}

// ─── PT-FIN-B09 S1 — botón "Propagar Ajustes" desde B-08 y PT-ADJ-RECLASIF ────

function AjePropagateBar({ paperId }: { paperId: string }) {
  const propagate = usePropagateAjustes();
  const [msg, setMsg] = useState('');
  const [isError, setIsError] = useState(false);

  async function handleClick() {
    setMsg('');
    setIsError(false);
    try {
      const res = await propagate.mutateAsync(paperId);
      setMsg(res.message);
      setIsError(false);
    } catch (err) {
      setMsg((err as Error).message || 'Error al propagar los ajustes');
      setIsError(true);
    }
  }

  return (
    <div className="pt-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-[11px] text-gray-400">
          Trae los AJEs aceptados de B-08 (Diferencias) y PT-ADJ-RECLASIF sin perder filas ni notas ya editadas aquí.
        </p>
        <button
          type="button"
          onClick={handleClick}
          disabled={propagate.isPending}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-nc-accent text-white text-xs font-semibold rounded-lg hover:bg-nc-accent-hover disabled:opacity-50 transition-colors shrink-0"
          title="Traer AJEs aceptados desde B-08 y PT-ADJ-RECLASIF"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${propagate.isPending ? 'animate-spin' : ''}`} />
          {propagate.isPending ? 'Propagando…' : 'Propagar Ajustes'}
        </button>
      </div>
      {msg && (
        <div className={`flex items-center gap-2 rounded-lg px-3 py-2 mt-2 text-xs ${
          isError ? 'bg-red-50 border border-red-200 text-red-700' : 'bg-gray-50 border border-gray-200 text-gray-700'
        }`}>
          {isError ? <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> : <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
          {msg}
        </div>
      )}
    </div>
  );
}

// ─── Error boundary ───────────────────────────────────────────────────────────

class SectionErrorBoundary extends Component<
  { children: ReactNode; label?: string },
  { caught: Error | null }
> {
  state: { caught: Error | null } = { caught: null };
  static getDerivedStateFromError(e: Error) { return { caught: e }; }
  componentDidCatch(e: Error, info: ErrorInfo) {
    console.error('[SmartPaperSections] render error', e, info);
  }
  render() {
    if (this.state.caught) {
      return (
        <div className="py-4 border-b border-gray-100">
          <div className="flex items-start gap-2 bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-700">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold mb-0.5">{this.props.label ?? 'Esta sección'} no pudo renderizarse</p>
              <p className="text-red-500">{this.state.caught.message}</p>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// ─── Progress bar ─────────────────────────────────────────────────────────────

function SectionProgressBar({ filled, total }: { filled: number; total: number }) {
  const pct = total === 0 ? 0 : Math.round((filled / total) * 100);
  const color = pct === 100 ? 'bg-emerald-500' : pct >= 60 ? 'bg-blue-500' : 'bg-amber-400';

  return (
    <div className="flex items-center gap-3">
      <div className="flex-1 h-2 bg-gray-100 rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-500 ${color}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="text-xs text-gray-500 shrink-0 font-medium">
        {filled}/{total} secciones completas
      </span>
      {pct === 100 && (
        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
      )}
    </div>
  );
}

function mensajeDeGuardado(error: unknown): string {
  if (error instanceof ApiError && error.status === 401) return 'Tu sesión venció: inicia sesión en otra pestaña y pulsa Reintentar.';
  if (error instanceof ApiError) return error.message;
  return 'No hay conexión con el servidor.';
}

// ─── SmartPaperSections ───────────────────────────────────────────────────────

interface SmartPaperSectionsProps {
  paperId:        string;
  auditId:        string;
  paperCode?:     string | null;
  readonly?:      boolean;
  aiDraftConfig?: AiDraftConfig;
  auditType?:     string;
}

export function SmartPaperSections({
  paperId,
  auditId,
  paperCode,
  readonly = false,
  aiDraftConfig,
  auditType,
}: SmartPaperSectionsProps) {
  const { data: sections, isLoading, error } = usePaperSections(paperId);
  const { cola, pendientes } = useSectionSaves(paperId);
  const createReference     = useCreateReference();
  const propagateTrialBal   = usePropagateTrialBalance();
  const { data: mentionItems = [] } = useMentionIndex(auditId);
  // Tab selection for papers with many sections grouped via section.tab (e.g. PT-FIN-B00).
  // Declared before the early returns below to respect the Rules of Hooks.
  const [activeTab, setActiveTab] = useState<string | null>(null);
  // B-00 de una auditoría financiera externa: ¿tiene el encargo la pestaña «Visitas»? (solo se pregunta en B-00).
  const { data: visitsInfo } = useAuditVisits(auditId, paperCode === 'PT-FIN-B00');

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-7 h-7 animate-spin text-blue-500" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="py-12 text-center">
        <p className="text-sm text-red-600">Error al cargar secciones: {(error as Error).message}</p>
      </div>
    );
  }

  if (!sections || sections.length === 0) {
    return (
      <InitPaperPanel paperId={paperId} paperCode={paperCode ?? undefined} auditType={auditType} />
    );
  }

  // Lo que aún no está guardado manda sobre lo leído del servidor: la respuesta de un guardado anterior no pisa lo escrito.
  const sorted = [...sections]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map(s => { const p = cola.get(s.sectionKey); return p ? { ...s, value: p.value as typeof s.value } : s; });
  const tituloDe = (key: string) => sections.find(s => s.sectionKey === key)?.label ?? key;
  const fallidos = pendientes.filter(([, p]) => p.estado === 'error');
  const guardando = pendientes.filter(([, p]) => p.estado === 'guardando');
  const required = sorted.filter(s => s.isRequired);
  const filled = required.filter(s => s.value !== null && s.value !== undefined && s.value !== '');

  // Lookup helpers for PT-FIN-B00 specialized rendering
  const s1Section = sorted.find(s => s.sectionKey === 'S1');
  const s2Section = sorted.find(s => s.sectionKey === 'S2');

  // Group into tabs when the paper's sections declare one (order = first appearance
  // by sortOrder). Papers without tabs render exactly as before — flat, no tab bar.
  const sectionTabs = Array.from(new Set(sorted.map(s => s.tab).filter((t): t is string => !!t)));
  // La pestaña «Visitas» no es una sección del papel: se agrega al final solo en B-00 cuando el tipo de encargo admite visitas.
  const tabs = paperTabs({ paperCode, sectionTabs, visitsSupported: visitsInfo?.supported });
  const effectiveTab = pickEffectiveTab(tabs, activeTab);
  const visibleSections = effectiveTab ? sorted.filter(s => s.tab === effectiveTab) : sorted;
  const tabRequiredCount = (t: string) => {
    const inTab = sorted.filter(s => s.tab === t && s.isRequired);
    const done  = inTab.filter(s => s.value !== null && s.value !== undefined && s.value !== '');
    return { done: done.length, total: inTab.length };
  };

  function handleSave(sectionKey: string, value: unknown) {
    return cola.push(sectionKey, value);
  }

  return (
    <div className="space-y-4" onBlur={() => cola.flush()}>
      {/* Progress */}
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4">
        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
          Completitud de secciones requeridas
        </p>
        <SectionProgressBar filled={filled.length} total={required.length} />
      </div>

      {/* Trabajar fuera de línea (EXC-24..27) — plantilla Excel genérica */}
      <WorkOfflinePanel paperId={paperId} sections={sorted} readonly={readonly} />

      {/* Evidencia de Campo (EVD-09) — capacidad general, no un FieldType nuevo;
          disponible en cualquier papel inteligente, colapsada por defecto. */}
      <FieldEvidencePanel paperId={paperId} sectionKey={sorted[0]?.sectionKey ?? 'S1'} sections={sorted} readOnly={readonly} />

      {/* Saving indicator */}
      {fallidos.length > 0 && (
        <div role="alert" className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 w-[min(92vw,36rem)] text-xs text-red-700 bg-red-50 border border-red-300 rounded-xl shadow-lg px-4 py-3 space-y-1">
          <p className="font-semibold">No se guardó: {fallidos.map(([k]) => tituloDe(k)).join(', ')}</p>
          <p>{mensajeDeGuardado(fallidos[0][1].error)} Lo que escribiste sigue en pantalla; no cierres esta página.</p>
          <button type="button" onClick={() => cola.retry()} className="font-semibold underline">Reintentar</button>
        </div>
      )}
      {guardando.length > 0 && (
        <div className="flex items-center gap-2 text-xs text-blue-600 bg-blue-50 border border-blue-200 rounded-xl px-4 py-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          Guardando &ldquo;{tituloDe(guardando[0][0])}&rdquo;...
        </div>
      )}

      {/* PT-A4 — Panel de materialidad: auto-calcula MG/ME/UAE desde S1b × S2 */}
      {paperCode === 'PT-A4' && (
        <MaterialidadPanel
          sections={sorted}
          readonly={readonly}
          onSave={handleSave}
        />
      )}

      {/* PT-A4 — Panel de ejecución de muestreo NIA 530 (MUS + Atributos) */}
      {paperCode === 'PT-A4' && (
        <SamplingExecutionPanel
          sections={sorted}
          readonly={readonly}
          onSave={handleSave}
        />
      )}

      {/* Tab bar — only rendered when the paper's sections declare more than one tab */}
      {tabs.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto bg-white rounded-2xl border border-gray-200 shadow-sm p-1.5">
          {tabs.map(t => {
            const { done, total } = tabRequiredCount(t);
            const active = t === effectiveTab;
            return (
              <button
                key={t}
                type="button"
                onClick={() => setActiveTab(t)}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-gray-500 hover:bg-gray-50 hover:text-gray-700'
                }`}
              >
                {t}
                {total > 0 && (
                  <span className={`text-[10px] tabular-nums px-1.5 py-0.5 rounded-[3px] ${
                    active ? 'bg-white/20' : done === total ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500'
                  }`}>
                    {done}/{total}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Pestaña «Visitas» de B-00: reemplaza a las secciones mientras está activa */}
      {effectiveTab === VISITS_TAB && (
        <SectionErrorBoundary key="visits" label="Visitas del encargo">
          <VisitsPanel
            auditId={auditId}
            s1Section={s1Section}
            s2Section={s2Section}
            readonly={readonly}
            onSaveSection={handleSave}
          />
        </SectionErrorBoundary>
      )}

      {/* Sections */}
      {effectiveTab !== VISITS_TAB && (
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm px-5 divide-y divide-gray-100">
        {visibleSections.map(section => {
          // PT-FIN-B00: S1 → importador de balance, S2 → clasificador de cuentas
          if (paperCode === 'PT-FIN-B00') {
            if (section.sectionKey === 'S1') {
              return (
                <SectionErrorBoundary key="S1" label="S1 · Balance de Comprobación">
                  <TrialBalanceImporter
                    section={section}
                    readonly={readonly}
                    onSave={handleSave}
                  />
                </SectionErrorBoundary>
              );
            }
            if (section.sectionKey === 'S2' && s1Section) {
              return (
                <SectionErrorBoundary key={`classifier-${Array.isArray(s1Section.value) ? (s1Section.value as unknown[]).length : 0}`} label="S2 · Clasificador de Cuentas">
                  <AccountClassifier
                    s1Section={s1Section}
                    s2Section={section}
                    readonly={readonly}
                    onSave={handleSave}
                    onPropagate={
                      !readonly
                        ? () => propagateTrialBal.mutateAsync(paperId)
                        : undefined
                    }
                  />
                </SectionErrorBoundary>
              );
            }
            if (section.sectionKey === 'S6' && s1Section) {
              return (
                <SectionErrorBoundary key="S6" label="S6 · Semáforo de Cuentas">
                  <AccountSemaforo
                    s1Section={s1Section}
                    s2Section={s2Section}
                    s6Section={section}
                    auditId={auditId}
                    readonly={readonly}
                    onSave={handleSave}
                  />
                </SectionErrorBoundary>
              );
            }
            // S10/S11 — grid editable de siempre + gráfico de solo-lectura arriba,
            // derivado de las mismas filas (no reemplaza la tabla, la complementa).
            if (section.sectionKey === 'S10' || section.sectionKey === 'S11') {
              const rows = Array.isArray(section.value) ? section.value as Record<string, unknown>[] : [];
              return (
                <SectionErrorBoundary key={section.sectionKey} label={section.label}>
                  <div>
                    {section.sectionKey === 'S10' && <RatioTrendChart rows={rows} />}
                    {section.sectionKey === 'S11' && <ConcentrationChart rows={rows} />}
                    <SectionField
                      section={section}
                      allSections={sorted}
                      readonly={readonly}
                      onSave={handleSave}
                      paperId={paperId}
                      paperCode={paperCode}
                      auditId={auditId}
                      mentionItems={mentionItems}
                      aiDraftConfig={aiDraftConfig}
                      onMentionSelect={(sectionKey, targetPaperId, targetSectionKey) => {
                        void createReference.mutateAsync({
                          paperId,
                          sourceSectionKey: sectionKey,
                          targetPaperId,
                          targetSectionKey,
                        });
                      }}
                    />
                  </div>
                </SectionErrorBoundary>
              );
            }
          }

          // PT-FIN-B07: gráfico de solo-lectura arriba (S1 mayores variaciones, S3 ratios
          // actual vs anterior) + botón "Cómo se calcula" junto al título de cada análisis.
          if (paperCode === 'PT-FIN-B07' && ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'].includes(section.sectionKey)) {
            const rows = Array.isArray(section.value) ? section.value as Record<string, unknown>[] : [];
            return (
              <SectionErrorBoundary key={section.sectionKey} label={section.label}>
                <div>
                  <div className="flex justify-end pt-3">
                    <MethodologyInfo paperCode={paperCode} sectionKey={section.sectionKey} />
                  </div>
                  {section.sectionKey === 'S1' && !readonly && paperId && <BalancePropagateBar paperId={paperId} />}
                  {section.sectionKey === 'S1' && <VariationChart rows={rows} />}
                  {section.sectionKey === 'S3' && <RatioTrendChart rows={rows} />}
                  <SectionField
                    section={section}
                    allSections={sorted}
                    readonly={readonly}
                    onSave={handleSave}
                    paperId={paperId}
                    paperCode={paperCode}
                    auditId={auditId}
                    mentionItems={mentionItems}
                    aiDraftConfig={aiDraftConfig}
                    onMentionSelect={(sectionKey, targetPaperId, targetSectionKey) => {
                      void createReference.mutateAsync({
                        paperId,
                        sourceSectionKey: sectionKey,
                        targetPaperId,
                        targetSectionKey,
                      });
                    }}
                  />
                </div>
              </SectionErrorBoundary>
            );
          }

          // PT-FIN-C-SUST S3: botón "Cargar Procedimientos Sugeridos" (biblioteca por área).
          if (paperCode === 'PT-FIN-C-SUST' && section.sectionKey === 'S3') {
            return (
              <SectionErrorBoundary key="S3" label={section.label}>
                <div>
                  {!readonly && paperId && <SeedProceduresBar paperId={paperId} />}
                  <SectionField
                    section={section}
                    allSections={sorted}
                    readonly={readonly}
                    onSave={handleSave}
                    paperId={paperId}
                    paperCode={paperCode}
                    auditId={auditId}
                    mentionItems={mentionItems}
                    aiDraftConfig={aiDraftConfig}
                    onMentionSelect={(sectionKey, targetPaperId, targetSectionKey) => {
                      void createReference.mutateAsync({
                        paperId,
                        sourceSectionKey: sectionKey,
                        targetPaperId,
                        targetSectionKey,
                      });
                    }}
                  />
                </div>
              </SectionErrorBoundary>
            );
          }

          // PT-MRCI S1: botón "Propagar desde NIA 530" (CONTROL_NO_EFECTIVO → Operando Efectivamente + Residual).
          if (paperCode === 'PT-MRCI' && section.sectionKey === 'S1') {
            return (
              <SectionErrorBoundary key="S1" label={section.label}>
                <div>
                  {!readonly && paperId && <RiesgosPropagateBar paperId={paperId} />}
                  {!readonly && paperId && <Nia530PropagateBar paperId={paperId} />}
                  {!readonly && paperId && <SegregacionPropagateBar paperId={paperId} />}
                  <SectionField
                    section={section}
                    allSections={sorted}
                    readonly={readonly}
                    onSave={handleSave}
                    paperId={paperId}
                    paperCode={paperCode}
                    auditId={auditId}
                    mentionItems={mentionItems}
                    aiDraftConfig={aiDraftConfig}
                    onMentionSelect={(sectionKey, targetPaperId, targetSectionKey) => {
                      void createReference.mutateAsync({
                        paperId,
                        sourceSectionKey: sectionKey,
                        targetPaperId,
                        targetSectionKey,
                      });
                    }}
                  />
                </div>
              </SectionErrorBoundary>
            );
          }

          // PT-MEMO S6: botón "Propagar Equipo Asignado" (trae AuditTeam del encargo).
          if (paperCode === 'PT-MEMO' && section.sectionKey === 'S6') {
            return (
              <SectionErrorBoundary key="S6" label={section.label}>
                <div>
                  {!readonly && paperId && <EquipoPropagateBar paperId={paperId} />}
                  <SectionField
                    section={section}
                    allSections={sorted}
                    readonly={readonly}
                    onSave={handleSave}
                    paperId={paperId}
                    paperCode={paperCode}
                    auditId={auditId}
                    mentionItems={mentionItems}
                    aiDraftConfig={aiDraftConfig}
                    onMentionSelect={(sectionKey, targetPaperId, targetSectionKey) => {
                      void createReference.mutateAsync({
                        paperId,
                        sourceSectionKey: sectionKey,
                        targetPaperId,
                        targetSectionKey,
                      });
                    }}
                  />
                </div>
              </SectionErrorBoundary>
            );
          }

          // PT-FIN-C-SUST S1: botón "Consolidar Confirmaciones" (trae ExternalConfirmation del encargo, NIA 505).
          if (paperCode === 'PT-FIN-C-SUST' && section.sectionKey === 'S1') {
            return (
              <SectionErrorBoundary key="S1" label={section.label}>
                <div>
                  {!readonly && paperId && <ConfirmacionesPropagateBar paperId={paperId} />}
                  <SectionField
                    section={section}
                    allSections={sorted}
                    readonly={readonly}
                    onSave={handleSave}
                    paperId={paperId}
                    paperCode={paperCode}
                    auditId={auditId}
                    mentionItems={mentionItems}
                    aiDraftConfig={aiDraftConfig}
                    onMentionSelect={(sectionKey, targetPaperId, targetSectionKey) => {
                      void createReference.mutateAsync({
                        paperId,
                        sourceSectionKey: sectionKey,
                        targetPaperId,
                        targetSectionKey,
                      });
                    }}
                  />
                </div>
              </SectionErrorBoundary>
            );
          }

          // PT-COSO S6: Puntaje Ponderado del SCI (radar + medidor + barra de 17 principios), antes de la conclusión global.
          if (paperCode === 'PT-COSO' && section.sectionKey === 'S6') {
            return (
              <SectionErrorBoundary key="S6" label={section.label}>
                <div>
                  <CosoScorePanel sections={sorted} />
                  <SectionField
                    section={section}
                    allSections={sorted}
                    readonly={readonly}
                    onSave={handleSave}
                    paperId={paperId}
                    paperCode={paperCode}
                    auditId={auditId}
                    mentionItems={mentionItems}
                    aiDraftConfig={aiDraftConfig}
                    onMentionSelect={(sectionKey, targetPaperId, targetSectionKey) => {
                      void createReference.mutateAsync({
                        paperId,
                        sourceSectionKey: sectionKey,
                        targetPaperId,
                        targetSectionKey,
                      });
                    }}
                  />
                </div>
              </SectionErrorBoundary>
            );
          }

          // PT-COSO S1-S5: botón "Cargar Preguntas Sugeridas" (biblioteca de evaluación COSO por componente).
          if (paperCode === 'PT-COSO' && ['S1', 'S2', 'S3', 'S4', 'S5'].includes(section.sectionKey)) {
            return (
              <SectionErrorBoundary key={section.sectionKey} label={section.label}>
                <div>
                  {!readonly && paperId && <SeedCosoQuestionsBar paperId={paperId} sectionKey={section.sectionKey} />}
                  {(() => {
                    const componentMeta = COSO_COMPONENTS.find(c => c.sectionKey === section.sectionKey);
                    return componentMeta ? <CosoPrincipleMiniChart section={section} componentMeta={componentMeta} /> : null;
                  })()}
                  <SectionField
                    section={section}
                    allSections={sorted}
                    readonly={readonly}
                    onSave={handleSave}
                    paperId={paperId}
                    paperCode={paperCode}
                    auditId={auditId}
                    mentionItems={mentionItems}
                    aiDraftConfig={aiDraftConfig}
                    onMentionSelect={(sectionKey, targetPaperId, targetSectionKey) => {
                      void createReference.mutateAsync({
                        paperId,
                        sourceSectionKey: sectionKey,
                        targetPaperId,
                        targetSectionKey,
                      });
                    }}
                  />
                </div>
              </SectionErrorBoundary>
            );
          }

          // PT-NIA265 S1: botón "Consolidar Deficiencias" (trae PT-A3 S4 + PT-ITGC).
          if (paperCode === 'PT-NIA265' && section.sectionKey === 'S1') {
            return (
              <SectionErrorBoundary key="S1" label={section.label}>
                <div>
                  {!readonly && paperId && <DeficienciasCIPropagateBar paperId={paperId} />}
                  <SectionField
                    section={section}
                    allSections={sorted}
                    readonly={readonly}
                    onSave={handleSave}
                    paperId={paperId}
                    paperCode={paperCode}
                    auditId={auditId}
                    mentionItems={mentionItems}
                    aiDraftConfig={aiDraftConfig}
                    onMentionSelect={(sectionKey, targetPaperId, targetSectionKey) => {
                      void createReference.mutateAsync({
                        paperId,
                        sourceSectionKey: sectionKey,
                        targetPaperId,
                        targetSectionKey,
                      });
                    }}
                  />
                </div>
              </SectionErrorBoundary>
            );
          }

          // PT-NIA265 S2: botón "Recalcular Análisis COSO" (cuenta S1 por componente).
          if (paperCode === 'PT-NIA265' && section.sectionKey === 'S2') {
            return (
              <SectionErrorBoundary key="S2" label={section.label}>
                <div>
                  {!readonly && paperId && <CosoComponentAnalysisBar paperId={paperId} />}
                  <SectionField
                    section={section}
                    allSections={sorted}
                    readonly={readonly}
                    onSave={handleSave}
                    paperId={paperId}
                    paperCode={paperCode}
                    auditId={auditId}
                    mentionItems={mentionItems}
                    aiDraftConfig={aiDraftConfig}
                    onMentionSelect={(sectionKey, targetPaperId, targetSectionKey) => {
                      void createReference.mutateAsync({
                        paperId,
                        sourceSectionKey: sectionKey,
                        targetPaperId,
                        targetSectionKey,
                      });
                    }}
                  />
                </div>
              </SectionErrorBoundary>
            );
          }

          // PT-HALL S1: botón "Sincronizar con Hallazgos del Dashboard".
          if ((paperCode === 'PT-HALL' || paperCode === 'PT-GOV-HAL') && section.sectionKey === 'S1') {
            return (
              <SectionErrorBoundary key="S1" label={section.label}>
                <div>
                  {!readonly && paperId && <HallazgosSyncBar paperId={paperId} />}
                  <SectionField
                    section={section}
                    allSections={sorted}
                    readonly={readonly}
                    onSave={handleSave}
                    paperId={paperId}
                    paperCode={paperCode}
                    auditId={auditId}
                    mentionItems={mentionItems}
                    aiDraftConfig={aiDraftConfig}
                    onMentionSelect={(sectionKey, targetPaperId, targetSectionKey) => {
                      void createReference.mutateAsync({
                        paperId,
                        sourceSectionKey: sectionKey,
                        targetPaperId,
                        targetSectionKey,
                      });
                    }}
                  />
                </div>
              </SectionErrorBoundary>
            );
          }

          // PT-FIN-B08 S1/S2: botón "Consolidar Diferencias" en S1 (trae C-SUST/C-NORM
          // y recalcula S2/S3) + gráfico puente de materialidad sobre S2.
          if (paperCode === 'PT-FIN-B08' && ['S1', 'S2', 'S3'].includes(section.sectionKey)) {
            const rows = Array.isArray(section.value) ? section.value as Record<string, unknown>[] : [];
            return (
              <SectionErrorBoundary key={section.sectionKey} label={section.label}>
                <div>
                  <div className="flex justify-end pt-3">
                    <MethodologyInfo paperCode={paperCode} sectionKey={section.sectionKey} />
                  </div>
                  {section.sectionKey === 'S1' && !readonly && paperId && <DiferenciasPropagateBar paperId={paperId} />}
                  {section.sectionKey === 'S2' && <MaterialityBridgeChart rows={rows} />}
                  <SectionField
                    section={section}
                    allSections={sorted}
                    readonly={readonly}
                    onSave={handleSave}
                    paperId={paperId}
                    paperCode={paperCode}
                    auditId={auditId}
                    mentionItems={mentionItems}
                    aiDraftConfig={aiDraftConfig}
                    onMentionSelect={(sectionKey, targetPaperId, targetSectionKey) => {
                      void createReference.mutateAsync({
                        paperId,
                        sourceSectionKey: sectionKey,
                        targetPaperId,
                        targetSectionKey,
                      });
                    }}
                  />
                </div>
              </SectionErrorBoundary>
            );
          }

          // PT-FIN-B09 S1: botón "Propagar Ajustes" (B-08 + PT-ADJ-RECLASIF) + gráfico
          // de impacto neto por cuenta, ambos arriba del grid editable de siempre.
          if (paperCode === 'PT-FIN-B09' && section.sectionKey === 'S1') {
            const rows = Array.isArray(section.value) ? section.value as Record<string, unknown>[] : [];
            return (
              <SectionErrorBoundary key="S1" label={section.label}>
                <div>
                  {!readonly && paperId && <AjePropagateBar paperId={paperId} />}
                  <AjeImpactChart rows={rows} />
                  <SectionField
                    section={section}
                    allSections={sorted}
                    readonly={readonly}
                    onSave={handleSave}
                    paperId={paperId}
                    paperCode={paperCode}
                    auditId={auditId}
                    mentionItems={mentionItems}
                    aiDraftConfig={aiDraftConfig}
                    onMentionSelect={(sectionKey, targetPaperId, targetSectionKey) => {
                      void createReference.mutateAsync({
                        paperId,
                        sourceSectionKey: sectionKey,
                        targetPaperId,
                        targetSectionKey,
                      });
                    }}
                  />
                </div>
              </SectionErrorBoundary>
            );
          }

          // PT-A4: S1..S5 renderizados por MaterialidadPanel; S_EJE por SamplingExecutionPanel
          if (paperCode === 'PT-A4' && ['S1', 'S1b', 'S2', 'S3', 'S4', 'S5', 'S_EJE'].includes(section.sectionKey)) {
            return null;
          }

          return (
            <SectionErrorBoundary key={section.sectionKey} label={section.label}>
              <SectionField
                section={section}
                allSections={sorted}
                readonly={readonly}
                onSave={handleSave}
                paperId={paperId}
                paperCode={paperCode}
                auditId={auditId}
                mentionItems={mentionItems}
                aiDraftConfig={aiDraftConfig}
                onMentionSelect={(sectionKey, targetPaperId, targetSectionKey) => {
                  void createReference.mutateAsync({
                    paperId,
                    sourceSectionKey: sectionKey,
                    targetPaperId,
                    targetSectionKey,
                  });
                }}
              />
            </SectionErrorBoundary>
          );
        })}
      </div>
      )}
    </div>
  );
}
