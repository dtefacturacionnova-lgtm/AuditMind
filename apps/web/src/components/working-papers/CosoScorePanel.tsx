'use client';

import { useState } from 'react';
import {
  RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar,
  BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LabelList, ReferenceLine,
} from 'recharts';
import { ShieldCheck, ChevronDown, ChevronRight, HelpCircle } from 'lucide-react';
import type { PaperSection } from '@/hooks/useWorkingPaperGraph';
import { SEMAFORO } from '@/lib/brand/semaforo';
import {
  COSO_BAND_DEFS, COSO_COMPONENTS, computeCosoComponent, computeCosoTotals,
  type CosoComponentMeta, type CosoComponentResult,
} from '@/lib/coso-score';

// ─── Modelo de ponderación ──────────────────────────────────────────────────
// Cada Principio se responde pregunta por pregunta (Sí/No/N-A, N-A excluido del
// denominador). confidencePct = %Sí entre las respondidas. Esa confianza se
// traduce a un "riesgo" continuo 1-4 (100%→1, 0%→4) para reutilizar exactamente
// la misma matemática ponderada 25/25/20/15/15 que el instrumento original del
// usuario (Excel real revisado) — total resultante 100-400, mismas bandas.
// El cálculo vive en `@/lib/coso-score` (mismo que el servidor: coso-score.util.ts).
// Un componente sin ninguna pregunta Sí/No contestada queda «sin evaluar»: no aporta
// puntaje y, mientras falte alguno, no hay puntaje total ni banda.


// Semáforo del manual de marca: relleno + tinta oscura (el amarillo nunca es texto); las cifras sueltas van en texto normal.
const BAND_STYLE: Record<string, { cls: string; text: string; bg: string; border: string; dot: string }> = {
  'Efectivo':       { cls: 'bg-sem-verde',    text: 'text-sem-ink', bg: 'bg-sem-verde',    border: 'border-transparent', dot: 'bg-sem-verde' },
  'Confiable':      { cls: 'bg-sem-amarillo', text: 'text-sem-ink', bg: 'bg-sem-amarillo', border: 'border-transparent', dot: 'bg-sem-amarillo' },
  'Poco Confiable': { cls: 'bg-sem-naranja',  text: 'text-sem-ink', bg: 'bg-sem-naranja',  border: 'border-transparent', dot: 'bg-sem-naranja' },
  'No Confiable':   { cls: 'bg-sem-rojo',     text: 'text-sem-ink', bg: 'bg-sem-rojo',     border: 'border-transparent', dot: 'bg-sem-rojo' },
};
const BANDS = COSO_BAND_DEFS.map(b => ({ ...b, ...BAND_STYLE[b.label] }));

function riskColor(confidencePct: number): string {
  if (confidencePct >= 75) return SEMAFORO.verde;
  if (confidencePct >= 50) return SEMAFORO.amarillo;
  if (confidencePct >= 25) return SEMAFORO.naranja;
  return SEMAFORO.rojo;
}

function computeComponent(section: PaperSection | undefined, meta: CosoComponentMeta): CosoComponentResult {
  return computeCosoComponent(section?.value, meta);
}

// ─── Matriz de bandas — siempre visible, para transparencia del método ───────

function BandMatrix() {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[11px]">
        <thead>
          <tr className="text-gray-400 border-b border-gray-100">
            <th className="text-left font-medium py-1.5 pr-2">Semáforo</th>
            <th className="text-left font-medium py-1.5 pr-2">Puntos (100 a 400)</th>
            <th className="text-left font-medium py-1.5 pr-2">Confianza</th>
            <th className="text-left font-medium py-1.5 pr-2">Resultado</th>
            <th className="text-left font-medium py-1.5">Implica para el enfoque de auditoría</th>
          </tr>
        </thead>
        <tbody>
          {BANDS.map(b => (
            <tr key={b.label} className="border-b border-gray-50 last:border-0">
              <td className="py-1.5 pr-2"><span className={`inline-block w-2.5 h-2.5 rounded-full ${b.dot}`} /></td>
              <td className="py-1.5 pr-2 tabular-nums text-gray-600">{b.pointsLabel}</td>
              <td className="py-1.5 pr-2 tabular-nums text-gray-600">{b.confMin}%–{b.confMax}%</td>
              <td className="py-1.5 pr-2 font-semibold text-nc-text">{b.label}</td>
              <td className="py-1.5 text-gray-500">
                {b.label === 'Efectivo' && 'Enfoque de controles — pruebas sustantivas reducidas'}
                {b.label === 'Confiable' && 'Enfoque mixto — validar las áreas débiles'}
                {b.label === 'Poco Confiable' && 'Enfoque sustantivo ampliado'}
                {b.label === 'No Confiable' && 'Enfoque sustantivo máximo — reportar como debilidad material'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─── Guía de evaluación — plegable, siempre disponible ───────────────────────

function CosoGuidePanel() {
  const [open, setOpen] = useState(false);
  return (
    <div className="bg-white border border-gray-200 rounded-2xl shadow-sm mb-3">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center gap-2 px-4 py-3 text-left"
      >
        <HelpCircle className="w-4 h-4 text-gray-500 shrink-0" />
        <span className="text-xs font-bold text-gray-600 flex-1">¿Cómo se evalúa este Sistema de Control Interno?</span>
        {open ? <ChevronDown className="w-4 h-4 text-gray-400" /> : <ChevronRight className="w-4 h-4 text-gray-400" />}
      </button>
      {open && (
        <div className="px-4 pb-4 space-y-3 text-[11px] text-gray-600 border-t border-gray-100 pt-3">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            {[
              { n: '1', t: 'Pregunta', d: 'Cada Principio se descompone en preguntas objetivas (Points of Focus). Responda Sí / No / N-A con evidencia.' },
              { n: '2', t: 'Principio', d: 'El % de "Sí" entre las preguntas respondidas de un Principio determina su nivel de confianza.' },
              { n: '3', t: 'Componente', d: 'El componente promedia sus Principios y se pondera 25/25/20/15/15 — total 100-400 puntos.' },
              { n: '4', t: 'Juicio del auditor', d: 'El campo "Evaluación" de cada componente (EFECTIVO/DEBILIDAD…) sigue siendo su conclusión final — el sistema solo aporta el insumo objetivo.' },
            ].map(s => (
              <div key={s.n} className="bg-gray-50 rounded-xl p-2.5">
                <p className="text-[10px] font-bold text-gray-600 mb-0.5">{s.n}. {s.t}</p>
                <p className="text-gray-500 leading-snug">{s.d}</p>
              </div>
            ))}
          </div>
          <div>
            <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1">Matriz de bandas</p>
            <BandMatrix />
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Panel principal — pestaña Resultados y Conclusión ───────────────────────

interface Props {
  sections: PaperSection[];
}

export function CosoScorePanel({ sections }: Props) {
  const byKey = new Map(sections.map(s => [s.sectionKey, s]));
  const {
    componentData, totalAnswered, totalPrinciples, anyData, complete, componentsEvaluated, componentsTotal,
    totalScore, totalConfidencePct, band,
  } = computeCosoTotals(key => byKey.get(key)?.value);
  const allComplete = componentData.every(c => c.totalPrinciples > 0 && c.answeredPrinciples === c.totalPrinciples);

  if (!anyData) {
    return (
      <div className="mb-3 space-y-3">
        <CosoGuidePanel />
        <div className="bg-gray-50 border border-dashed border-gray-200 rounded-xl p-4 text-center">
          <p className="text-xs text-gray-400">
            El Puntaje Ponderado del SCI se calculará automáticamente cuando responda las preguntas (Sí/No/N-A) en las pestañas de los 5 componentes.
          </p>
        </div>
      </div>
    );
  }

  // Mientras falte algún componente: sin puntaje total, sin banda y sin línea de «resultado global».
  const showTotal = complete && totalScore !== null && band !== null && totalConfidencePct !== null;
  const pct = totalScore !== null ? Math.min(100, Math.max(0, ((totalScore - 100) / 300) * 100)) : 0;
  const bandStyle = band ? BAND_STYLE[band.label] : null;

  const componentBarData = componentData.map(c => ({
    label: `${c.short} (${c.weight}%)`, confidencePct: c.confidencePct ?? 0, hasData: c.confidencePct !== null,
  }));
  const radarData = componentData.map(c => ({ component: c.short, riesgo: c.avg ?? 0, fullMark: 4 }));

  const allPrinciplesData = componentData.flatMap(c =>
    c.principles
      .filter(p => p.confidencePct !== null)
      .map(p => ({ short: p.short, name: p.principio, confidencePct: p.confidencePct as number, componentShort: c.short })),
  );

  return (
    <div className="mb-4 space-y-3">
      <CosoGuidePanel />

      <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm">
        <div className="flex items-center gap-2 mb-3">
          <ShieldCheck className="w-4 h-4 text-gray-500" />
          <p className="text-xs font-bold text-gray-600 uppercase tracking-wide">Puntaje Ponderado del SCI</p>
          {!allComplete && (
            <span className="text-[10px] text-amber-600 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-[3px]">
              {totalAnswered}/{totalPrinciples} principios calificados
            </span>
          )}
        </div>

        {showTotal && band && bandStyle ? (
          <div className="flex items-end gap-4 mb-4">
            <div>
              <p className="text-3xl font-bold tabular-nums text-nc-text">{totalScore!.toFixed(1)}</p>
              <p className="text-[10px] text-gray-400">de 100 a 400</p>
            </div>
            <div>
              <p className="text-3xl font-bold tabular-nums text-nc-text">{totalConfidencePct!.toFixed(0)}%</p>
              <p className="text-[10px] text-gray-400">confianza global</p>
            </div>
            <span className={`inline-flex items-center px-3 py-1 rounded-[3px] text-xs font-semibold ${bandStyle.bg} ${bandStyle.text} border ${bandStyle.border} mb-1`}>
              {band.label}
            </span>
          </div>
        ) : (
          <div className="mb-4 rounded-xl border border-dashed border-gray-300 bg-gray-50 p-3" data-testid="coso-evaluacion-incompleta">
            <p className="text-sm font-bold text-nc-text">
              Evaluación incompleta: faltan {componentsTotal - componentsEvaluated} de {componentsTotal} componentes
            </p>
            <p className="text-[11px] text-gray-500 mt-0.5">
              El puntaje total y la banda aparecen cuando los {componentsTotal} componentes tienen al menos una pregunta contestada (Sí/No). Mientras tanto, abajo ve el avance de cada componente.
            </p>
          </div>
        )}
        <div className="relative h-3 rounded-full overflow-hidden flex mb-1">
          {BANDS.map(b => (
            <div key={b.label} className={`${b.cls} opacity-25`} style={{ width: `${((b.max - b.min + (b.min === 100 ? 1 : 0)) / 300) * 100}%` }} />
          ))}
          {showTotal && (
            <div
              className="absolute top-0 h-3 w-1.5 bg-gray-800 rounded-full shadow"
              style={{ left: `calc(${pct}% - 3px)` }}
              title={`Puntaje: ${totalScore!.toFixed(1)}`}
            />
          )}
        </div>
        <div className="flex justify-between text-[9px] text-gray-400 mb-4">
          <span>100 · Efectivo</span><span>175</span><span>250</span><span>325</span><span>400 · No Confiable</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1">Forma del SCI — riesgo promedio por componente (1-4)</p>
            <ResponsiveContainer width="100%" height={220}>
              <RadarChart data={radarData} outerRadius="75%">
                <PolarGrid stroke="var(--nc-line)" />
                <PolarAngleAxis dataKey="component" tick={{ fontSize: 10 }} />
                <PolarRadiusAxis domain={[0, 4]} tick={{ fontSize: 9 }} tickCount={5} />
                <Radar dataKey="riesgo" stroke="var(--nc-accent)" fill="var(--nc-accent)" fillOpacity={0.25} />
                <Tooltip contentStyle={{ fontSize: 11, borderRadius: 8 }} formatter={(v: number) => v.toFixed(2)} />
              </RadarChart>
            </ResponsiveContainer>
          </div>
          <div>
            <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1">Contribución al puntaje por componente</p>
            <table className="w-full text-[11px]">
              <thead>
                <tr className="text-gray-400 border-b border-gray-100">
                  <th className="text-left font-medium py-1">Componente</th>
                  <th className="text-right font-medium py-1">Confianza</th>
                  <th className="text-right font-medium py-1">Peso</th>
                  <th className="text-right font-medium py-1">Puntaje</th>
                </tr>
              </thead>
              <tbody>
                {componentData.map(c => (
                  <tr key={c.sectionKey} className="border-b border-gray-50 last:border-0">
                    <td className="py-1.5 text-gray-700">{c.label}</td>
                    <td className="py-1.5 text-right tabular-nums text-gray-600">{c.evaluated && c.confidencePct !== null ? `${c.confidencePct.toFixed(0)}%` : <span className="text-gray-400">sin evaluar</span>}</td>
                    <td className="py-1.5 text-right tabular-nums text-gray-400">{c.weight}%</td>
                    <td className="py-1.5 text-right tabular-nums font-semibold text-gray-800">{c.evaluated && c.puntaje !== null ? c.puntaje.toFixed(1) : '—'}</td>
                  </tr>
                ))}
                <tr className="font-bold">
                  <td className="py-1.5 text-gray-700" colSpan={3}>Total</td>
                  <td className="py-1.5 text-right tabular-nums text-nc-text">{totalScore !== null ? totalScore.toFixed(1) : '—'}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm">
        <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-2">Nivel componente — confianza (%), línea punteada = resultado global (cuando están los 5 componentes)</p>
        <ResponsiveContainer width="100%" height={Math.max(140, componentBarData.length * 40)}>
          <BarChart data={componentBarData} layout="vertical" margin={{ top: 4, right: 32, bottom: 4, left: 4 }}>
            <CartesianGrid strokeDasharray="3 3" horizontal={false} />
            <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 9 }} unit="%" />
            <YAxis type="category" dataKey="label" width={140} tick={{ fontSize: 10 }} />
            <Tooltip contentStyle={{ fontSize: 11, borderRadius: 8 }} formatter={(v: number) => `${v.toFixed(0)}%`} />
            {showTotal && <ReferenceLine x={totalConfidencePct!} stroke="var(--nc-muted)" strokeDasharray="4 4" label={{ value: `${totalConfidencePct!.toFixed(0)}% global`, fontSize: 9, fill: 'var(--nc-muted)', position: 'top' }} />}
            <Bar dataKey="confidencePct" radius={[0, 4, 4, 0]}>
              {componentBarData.map((d, i) => <Cell key={i} fill={d.hasData ? riskColor(d.confidencePct) : 'var(--nc-line)'} />)}
              <LabelList dataKey="confidencePct" position="right" formatter={(v: number) => `${v.toFixed(0)}%`} style={{ fontSize: 9, fill: 'var(--nc-muted)' }} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      {allPrinciplesData.length > 0 && (
        <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm">
          <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-2">Confianza por principio (%) — verde ≥75% · ámbar ≥50% · naranja ≥25% · rojo &lt;25%</p>
          <ResponsiveContainer width="100%" height={Math.max(180, allPrinciplesData.length * 22)}>
            <BarChart data={allPrinciplesData} layout="vertical" margin={{ top: 4, right: 28, bottom: 4, left: 4 }}>
              <CartesianGrid strokeDasharray="3 3" horizontal={false} />
              <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 9 }} unit="%" />
              <YAxis type="category" dataKey="short" width={36} tick={{ fontSize: 10 }} />
              <Tooltip
                contentStyle={{ fontSize: 11, borderRadius: 8, maxWidth: 280 }}
                formatter={(v: number) => `${v.toFixed(0)}%`}
                labelFormatter={(_label, payload) => (payload?.[0]?.payload as { name?: string } | undefined)?.name ?? _label}
              />
              <Bar dataKey="confidencePct" radius={[0, 4, 4, 0]}>
                {allPrinciplesData.map((d, i) => <Cell key={i} fill={riskColor(d.confidencePct)} />)}
                <LabelList dataKey="confidencePct" position="right" formatter={(v: number) => `${v.toFixed(0)}%`} style={{ fontSize: 9, fill: 'var(--nc-muted)' }} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

// ─── Mini gráfico por pestaña de componente (S1-S5) ──────────────────────────
// Desglose de los Principios de ESE componente, embebido en su propia pestaña —
// para que el auditor vea de inmediato qué principio arrastra el resultado
// mientras llena la grilla, sin saltar a Resultados y Conclusión.

export function CosoPrincipleMiniChart({ section, componentMeta }: {
  section: PaperSection | undefined;
  componentMeta: CosoComponentMeta;
}) {
  const result = computeComponent(section, componentMeta);
  const data = result.principles.filter(p => p.confidencePct !== null);
  if (data.length === 0) return null;

  return (
    <div className="mb-3 bg-white border border-gray-200 rounded-2xl p-3 shadow-sm">
      <div className="flex items-center justify-between mb-1.5">
        <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide">Confianza por principio en este componente</p>
        {result.confidencePct !== null && (
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-[3px]" style={{ color: riskColor(result.confidencePct), backgroundColor: `${riskColor(result.confidencePct)}1a` }}>
            {result.confidencePct.toFixed(0)}% confianza del componente
          </span>
        )}
      </div>
      <ResponsiveContainer width="100%" height={Math.max(90, data.length * 26)}>
        <BarChart data={data} layout="vertical" margin={{ top: 2, right: 28, bottom: 2, left: 4 }}>
          <CartesianGrid strokeDasharray="3 3" horizontal={false} />
          <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 9 }} unit="%" />
          <YAxis type="category" dataKey="short" width={32} tick={{ fontSize: 10 }} />
          <Tooltip
            contentStyle={{ fontSize: 11, borderRadius: 8, maxWidth: 260 }}
            formatter={(v: number) => `${v.toFixed(0)}%`}
            labelFormatter={(_label, payload) => (payload?.[0]?.payload as { principio?: string } | undefined)?.principio ?? _label}
          />
          <Bar dataKey="confidencePct" radius={[0, 4, 4, 0]}>
            {data.map((d, i) => <Cell key={i} fill={riskColor(d.confidencePct as number)} />)}
            <LabelList dataKey="confidencePct" position="right" formatter={(v: number) => `${v.toFixed(0)}%`} style={{ fontSize: 9, fill: 'var(--nc-muted)' }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export { COSO_COMPONENTS };
