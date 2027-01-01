'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Mic, Square, FileText, ChevronDown, ChevronUp, Loader2, CheckCircle2,
  XCircle, AlertTriangle, Trash2, ArrowUpCircle, Sparkles, ShieldAlert, Users, Camera,
  Volume2, ImageIcon, Download, Quote, RotateCcw, Video, FileUp, Network,
} from 'lucide-react';
import { formatDate } from '@/lib/utils';
import { useUser, useMyProfile } from '@/hooks/useUser';
import type { PaperSection } from '@/hooks/useWorkingPaperGraph';
import { PhotoAnnotator } from './PhotoAnnotator';
import {
  useFieldEvidenceList, useCreateFieldEvidence, useDeleteFieldEvidence,
  useAcceptFinding, useDiscardFinding, usePromoteFinding, useRetryFieldEvidence, useReprocessGraph,
  fetchFieldEvidenceMediaUrl,
  type FieldEvidence, type FieldEvidenceFinding, type FieldEvidenceStatus, type AnotacionFoto,
} from '@/hooks/useFieldEvidence';
import { SEMAFORO } from '@/lib/brand/semaforo';

// Roles que pueden descargar el archivo original de una evidencia que no capturaron
// ellos mismos — debe coincidir con ROLES_DESCARGA en field-evidence.service.ts.
// Escuchar/ver en pantalla, en cambio, no rompe custodia y queda abierto a
// cualquiera con acceso al papel (misma población que ya lee la cita literal).
const ROLES_DESCARGA = ['SENIOR_AUDITOR', 'AUDIT_MANAGER', 'CAE', 'ADMIN', 'SUPER_ADMIN'];

/** Overlay de solo lectura — dibuja las marcas guardadas sobre la foto original,
 * sin herramientas de edición (esas viven en PhotoAnnotator, usado al capturar). */
function AnnotatedPhotoView({ imageUrl, anotaciones }: { imageUrl: string; anotaciones: AnotacionFoto[] }) {
  return (
    <div className="relative rounded-lg overflow-hidden border border-gray-200">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={imageUrl} alt="Foto original" className="w-full h-auto block" />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 w-full h-full">
        <defs>
          <marker id="flecha-punta-view" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto">
            <path d="M0,0 L8,4 L0,8 Z" fill={SEMAFORO.rojo} />
          </marker>
        </defs>
        {anotaciones.map((a, i) => (
          <g key={i}>
            {a.tipo === 'circulo' && (
              <circle cx={a.x * 100} cy={a.y * 100} r={(a.radio ?? 0.05) * 100} fill="none" stroke={SEMAFORO.rojo} strokeWidth={1.2} vectorEffect="non-scaling-stroke" />
            )}
            {a.tipo === 'flecha' && (
              <line x1={a.x * 100} y1={a.y * 100} x2={(a.x2 ?? a.x) * 100} y2={(a.y2 ?? a.y) * 100} stroke={SEMAFORO.rojo} strokeWidth={1.2} vectorEffect="non-scaling-stroke" markerEnd="url(#flecha-punta-view)" />
            )}
            {a.tipo === 'texto' && (
              <circle cx={a.x * 100} cy={a.y * 100} r={1.6} fill={SEMAFORO.rojo} />
            )}
            <text x={a.x * 100 + 2} y={a.y * 100 - 2} fontSize={4} fill={SEMAFORO.rojo} fontWeight="bold" stroke="white" strokeWidth={0.6} paintOrder="stroke">{i + 1}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}

/** Reproductor/visor del archivo original (EVD-17) — botones "Escuchar"/"Ver foto"
 * (URL firmada de 5 min, disponible para cualquiera con acceso al papel) y
 * "Descargar" (mismo mecanismo pero restringido a quien la capturó o roles de
 * supervisión — ver justificación en field-evidence.service.ts). */
function MediaOriginal({ evidencia, paperId, puedeDescargar }: {
  evidencia: FieldEvidence; paperId: string; puedeDescargar: boolean;
}) {
  const [abierto, setAbierto] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [descargando, setDescargando] = useState(false);
  const [error, setError] = useState('');

  const esAudio = evidencia.kind === 'AUDIO_NOTE' || evidencia.kind === 'INTERVIEW_AUDIO';
  const esFoto = evidencia.kind === 'ANNOTATED_PHOTO';
  const esVideo = evidencia.kind === 'SHORT_VIDEO';
  if (!esAudio && !esFoto && !esVideo) return null;

  async function alternar() {
    if (abierto) { setAbierto(false); return; }
    setError('');
    setAbierto(true);
    if (!url) {
      setCargando(true);
      try {
        const media = await fetchFieldEvidenceMediaUrl(paperId, evidencia.id, 'view');
        setUrl(media.url);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'No se pudo cargar el archivo original.');
      } finally {
        setCargando(false);
      }
    }
  }

  async function descargar() {
    setError('');
    setDescargando(true);
    try {
      const media = await fetchFieldEvidenceMediaUrl(paperId, evidencia.id, 'download');
      window.open(media.url, '_blank');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo descargar el archivo original.');
    } finally {
      setDescargando(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={alternar}
          className="flex items-center gap-1.5 text-[11px] font-medium text-gray-600 hover:text-gray-900 border border-gray-200 rounded-lg px-2.5 py-1.5"
        >
          {esAudio ? <Volume2 className="w-3.5 h-3.5" /> : esVideo ? <Video className="w-3.5 h-3.5" /> : <ImageIcon className="w-3.5 h-3.5" />}
          {abierto ? 'Ocultar' : esAudio ? 'Escuchar grabación original' : esVideo ? 'Ver video original' : 'Ver foto original'}
        </button>
        {puedeDescargar && (
          <button
            type="button"
            onClick={descargar}
            disabled={descargando}
            className="flex items-center gap-1.5 text-[11px] font-medium text-gray-600 hover:text-gray-900 border border-gray-200 rounded-lg px-2.5 py-1.5 disabled:opacity-50"
          >
            {descargando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            Descargar
          </button>
        )}
      </div>

      {error && <p className="text-[11px] text-red-600">{error}</p>}

      {abierto && cargando && (
        <p className="text-[11px] text-gray-400 flex items-center gap-1.5"><Loader2 className="w-3 h-3 animate-spin" /> Generando enlace…</p>
      )}
      {abierto && url && esAudio && (
        <audio controls src={url} className="w-full h-9" />
      )}
      {abierto && url && esFoto && (
        <AnnotatedPhotoView imageUrl={url} anotaciones={evidencia.anotaciones ?? []} />
      )}
      {abierto && url && esVideo && (
        <video controls src={url} className="w-full rounded-lg border border-gray-200 max-h-80" />
      )}
    </div>
  );
}

/**
 * Panel de Evidencia de Campo (EVD-09) — capacidad general de captura rápida
 * (nota de texto o nota de voz) + revisión humana de hallazgos sugeridos por
 * IA ("la IA sugiere, el auditor aprueba", mismo principio que
 * seedSubstantiveProcedures y el resto del sistema). NO es un FieldType
 * nuevo — se monta una vez por papel (mismo patrón que WorkOfflinePanel),
 * colapsado por defecto, disponible en cualquier papel inteligente.
 */

interface Props {
  paperId: string;
  sectionKey: string; // sección "activa" del papel — destino sugerido por defecto al capturar
  sections: PaperSection[]; // secciones del papel — para elegir dónde materializar un hallazgo aceptado
  readOnly?: boolean;
}

const ESTADO_LABEL: Record<FieldEvidenceStatus, string> = {
  UPLOADED: 'En cola',
  TRANSCRIBING: 'Transcribiendo audio…',
  EXTRACTING: 'Analizando con IA…',
  READY: 'Listo',
  FAILED: 'Falló',
};

const NIVEL_RIESGO_CLASS: Record<string, string> = {
  alto: 'bg-red-100 text-red-700 border-red-200',
  medio: 'bg-amber-100 text-amber-700 border-amber-200',
  bajo: 'bg-gray-100 text-gray-600 border-gray-200',
};

const TIPO_LABEL: Record<string, string> = {
  contradiccion: 'Contradicción',
  evasiva: 'Evasiva',
  anomalia_visual: 'Anomalía visual',
  riesgo_mencionado: 'Riesgo mencionado',
  inconsistencia_con_expediente: 'Inconsistencia con el expediente',
  incumplimiento_mencionado: 'Incumplimiento mencionado',
};

function EstadoBadge({ status }: { status: FieldEvidenceStatus }) {
  if (status === 'READY') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-[3px] px-2 py-0.5">
        <CheckCircle2 className="w-3 h-3" /> Listo
      </span>
    );
  }
  if (status === 'FAILED') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 rounded-[3px] px-2 py-0.5">
        <XCircle className="w-3 h-3" /> Falló
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-[3px] px-2 py-0.5">
      <Loader2 className="w-3 h-3 animate-spin" /> {ESTADO_LABEL[status]}
    </span>
  );
}

function HallazgoCard({
  finding, paperId, puedePromover, seccionesDestino, defaultSectionKey,
}: {
  finding: FieldEvidenceFinding; paperId: string; puedePromover: boolean;
  seccionesDestino: PaperSection[]; defaultSectionKey: string;
}) {
  const aceptar = useAcceptFinding(paperId);
  const descartar = useDiscardFinding(paperId);
  const promover = usePromoteFinding(paperId);
  const [error, setError] = useState('');

  // Solo secciones MATRIX pueden recibir la fila materializada — el resto de
  // fieldTypes no tienen una forma de fila donde encajar el hallazgo.
  const opcionesDestino = seccionesDestino.filter(s => s.fieldType === 'MATRIX');
  const destinoInicial = opcionesDestino.some(s => s.sectionKey === defaultSectionKey)
    ? defaultSectionKey
    : (opcionesDestino[0]?.sectionKey ?? defaultSectionKey);
  const [targetSectionKey, setTargetSectionKey] = useState(destinoInicial);

  const riesgoClass = NIVEL_RIESGO_CLASS[finding.nivelRiesgo] ?? NIVEL_RIESGO_CLASS.bajo;
  const busy = aceptar.isPending || descartar.isPending || promover.isPending;

  async function handle(fn: () => Promise<unknown>) {
    setError('');
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'Error'); }
  }

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3 space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[11px] font-semibold text-gray-700 bg-gray-100 rounded-[3px] px-2 py-0.5">
            {TIPO_LABEL[finding.tipo] ?? finding.tipo}
          </span>
          <span className={`text-[11px] font-medium rounded-[3px] px-2 py-0.5 border ${riesgoClass}`}>
            Riesgo {finding.nivelRiesgo}
          </span>
        </div>
        {finding.disposition === 'ACCEPTED' && (
          <span className="text-[11px] font-medium text-emerald-700 flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> Aceptado</span>
        )}
        {finding.disposition === 'DISCARDED' && (
          <span className="text-[11px] font-medium text-gray-400 flex items-center gap-1"><XCircle className="w-3 h-3" /> Descartado</span>
        )}
        {finding.disposition === 'PROMOTED' && (
          <span className="text-[11px] font-medium text-gray-700 flex items-center gap-1"><ArrowUpCircle className="w-3 h-3" /> Promovido a hallazgo</span>
        )}
      </div>

      <p className="text-xs text-gray-700">{finding.descripcion}</p>
      <blockquote className="text-xs text-gray-500 italic border-l-2 border-gray-200 pl-2">
        "{finding.citaTextual}"
        {finding.fuenteRef && <span className="not-italic text-gray-400"> — {finding.fuenteRef}</span>}
      </blockquote>
      {finding.justificacion && (
        <p className="text-[11px] text-gray-400">{finding.justificacion}</p>
      )}

      {error && <p className="text-[11px] text-red-600">{error}</p>}

      {finding.disposition === 'PENDING' && (
        <div className="space-y-1.5 pt-1">
          {opcionesDestino.length > 0 && (
            <label className="flex items-center gap-1.5 text-[11px] text-gray-500">
              Agregar fila en
              <select
                value={targetSectionKey}
                onChange={e => setTargetSectionKey(e.target.value)}
                disabled={busy}
                className="text-[11px] border border-gray-200 rounded-md px-1.5 py-0.5 outline-none focus:border-gray-400"
              >
                {opcionesDestino.map(s => (
                  <option key={s.sectionKey} value={s.sectionKey}>{s.label}</option>
                ))}
              </select>
            </label>
          )}
          <div className="flex items-center gap-2">
            <button
              disabled={busy}
              onClick={() => handle(() => aceptar.mutateAsync({ findingId: finding.id, targetSectionKey }))}
              className="text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg px-3 py-1.5"
            >
              Aceptar
            </button>
            <button
              disabled={busy}
              onClick={() => handle(() => descartar.mutateAsync(finding.id))}
              className="text-xs font-medium text-gray-600 hover:text-gray-800 disabled:opacity-50 rounded-lg px-3 py-1.5 border border-gray-200"
            >
              Descartar
            </button>
          </div>
        </div>
      )}

      {finding.disposition === 'ACCEPTED' && puedePromover && (
        <div className="pt-1">
          <button
            disabled={busy}
            onClick={() => handle(() => promover.mutateAsync(finding.id))}
            className="flex items-center gap-1.5 text-xs font-medium text-gray-700 hover:text-gray-900 disabled:opacity-50 rounded-lg px-3 py-1.5 border border-gray-200 bg-gray-50"
          >
            <ArrowUpCircle className="w-3.5 h-3.5" /> Promover a Hallazgo formal (PT-HALL)
          </button>
        </div>
      )}
    </div>
  );
}

function EvidenciaCard({
  evidencia, paperId, puedeEliminar, puedePromover, seccionesDestino,
}: {
  evidencia: FieldEvidence; paperId: string; puedeEliminar: boolean; puedePromover: boolean;
  seccionesDestino: PaperSection[];
}) {
  const eliminar = useDeleteFieldEvidence(paperId);
  const reintentar = useRetryFieldEvidence(paperId);
  const reprocesarGrafo = useReprocessGraph(paperId);
  const { user } = useUser();
  const { data: me } = useMyProfile();
  const [verNoVerificables, setVerNoVerificables] = useState(false);

  const validados = evidencia.findings.filter(f => f.validadaCita);
  const noVerificables = evidencia.findings.filter(f => !f.validadaCita);
  const Icon = evidencia.kind === 'INTERVIEW_AUDIO' ? Users
    : evidencia.kind === 'ANNOTATED_PHOTO' ? Camera
    : evidencia.kind === 'SHORT_VIDEO' ? Video
    : evidencia.kind === 'PDF_DOCUMENT' ? FileUp
    : evidencia.kind === 'AUDIO_NOTE' ? Mic : FileText;
  const hayHablantes = evidencia.transcript?.segmentos?.some(s => s.hablante) ?? false;
  const puedeDescargar = Boolean(
    user && (me?.id === evidencia.capturedById || ROLES_DESCARGA.includes(user.role)),
  );

  return (
    <div className="rounded-2xl border border-gray-200 bg-gray-50/50 p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="p-1.5 rounded-lg bg-white border border-gray-200 shrink-0">
            <Icon className="w-3.5 h-3.5 text-gray-500" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-medium text-gray-800">{formatDate(evidencia.capturedAt)}</span>
              <span className="text-xs text-gray-400">· {evidencia.capturedByName}</span>
              <EstadoBadge status={evidencia.status} />
              {evidencia.kind === 'INTERVIEW_AUDIO' && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-gray-700 bg-gray-50 border border-gray-200 rounded-[3px] px-2 py-0.5">
                  <Users className="w-3 h-3" /> Entrevista formal{hayHablantes ? ' · hablantes separados' : ''}
                </span>
              )}
              {evidencia.kind === 'ANNOTATED_PHOTO' && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-[3px] px-2 py-0.5">
                  <Camera className="w-3 h-3" /> Foto anotada
                </span>
              )}
              {evidencia.kind === 'SHORT_VIDEO' && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-gray-700 bg-gray-50 border border-gray-200 rounded-[3px] px-2 py-0.5">
                  <Video className="w-3 h-3" /> Video corto
                </span>
              )}
            </div>
            {(evidencia.lugar || evidencia.descripcion) && (
              <p className="text-xs text-gray-500 mt-0.5 truncate">
                {[evidencia.lugar, evidencia.descripcion].filter(Boolean).join(' — ')}
              </p>
            )}
          </div>
        </div>
        {puedeEliminar && (
          <button
            onClick={() => {
              if (!confirm('¿Eliminar esta evidencia de campo y sus archivos? No se puede deshacer.')) return;
              eliminar.mutate(evidencia.id, { onError: err => alert(`No se pudo eliminar: ${(err as Error).message}`) });
            }}
            disabled={eliminar.isPending}
            title="Eliminar evidencia"
            className="text-gray-300 hover:text-red-600 shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {evidencia.kind === 'TEXT_NOTE' && evidencia.textoOriginal && (
        <blockquote className="flex items-start gap-1.5 text-xs text-gray-600 bg-white border border-gray-200 rounded-lg px-2.5 py-2">
          <Quote className="w-3.5 h-3.5 shrink-0 mt-0.5 text-gray-300" />
          <span className="whitespace-pre-wrap">{evidencia.textoOriginal}</span>
        </blockquote>
      )}

      <MediaOriginal evidencia={evidencia} paperId={paperId} puedeDescargar={puedeDescargar} />

      {evidencia.calidadBaja && evidencia.calidadMotivo && (
        <div className="flex items-start gap-1.5 text-xs text-orange-700 bg-orange-50 border border-orange-200 rounded-lg px-2.5 py-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span><strong>Fuente de calidad baja:</strong> {evidencia.calidadMotivo}</span>
        </div>
      )}

      {evidencia.status === 'FAILED' && evidencia.errorMsg && (
        <div className="space-y-1.5">
          <div className="flex items-start gap-1.5 text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" /> {evidencia.errorMsg}
          </div>
          <button
            type="button"
            onClick={() => reintentar.mutateAsync(evidencia.id)}
            disabled={reintentar.isPending}
            className="flex items-center gap-1.5 text-[11px] font-medium text-gray-600 hover:text-gray-900 border border-gray-200 rounded-lg px-2.5 py-1.5 disabled:opacity-50"
          >
            {reintentar.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
            Reintentar análisis
          </button>
        </div>
      )}

      {evidencia.status === 'READY' && evidencia.extraccionRaw && (
        <div className="space-y-2.5">
          <div className="flex items-start gap-1.5 text-xs text-gray-600 bg-white border border-gray-200 rounded-lg px-2.5 py-2">
            <Sparkles className="w-3.5 h-3.5 shrink-0 mt-0.5 text-gray-400" />
            <div>
              <p>{evidencia.extraccionRaw.resumen_ejecutivo}</p>
              {evidencia.extraccionRaw.temas.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {evidencia.extraccionRaw.temas.map(t => (
                    <span key={t} className="text-[10px] text-gray-500 bg-gray-100 rounded-[3px] px-1.5 py-0.5">{t}</span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Fase 2a — recupera solo el paso del grafo si falló tras READY, sin
              volver a llamar a la IA (ver InvestigationGraphService.reprocessFromCache). */}
          <button
            type="button"
            onClick={() => reprocesarGrafo.mutate(evidencia.id)}
            disabled={reprocesarGrafo.isPending}
            title="Vuelve a registrar las entidades/relaciones de esta evidencia en el Grafo de Evidencia, sin volver a llamar a la IA"
            className="flex items-center gap-1.5 text-[11px] font-medium text-gray-500 hover:text-gray-800 disabled:opacity-50"
          >
            {reprocesarGrafo.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Network className="w-3 h-3" />}
            Reprocesar grafo
          </button>
          {reprocesarGrafo.isError && (
            <p className="text-[11px] text-red-600">{(reprocesarGrafo.error as Error).message}</p>
          )}

          {validados.length > 0 ? (
            <div className="space-y-2">
              {validados.map(f => (
                <HallazgoCard
                  key={f.id} finding={f} paperId={paperId} puedePromover={puedePromover}
                  seccionesDestino={seccionesDestino} defaultSectionKey={evidencia.sectionKey}
                />
              ))}
            </div>
          ) : (
            <p className="text-xs text-gray-400 italic">Sin hallazgos sugeridos para esta evidencia.</p>
          )}

          {noVerificables.length > 0 && (
            <div>
              <button
                onClick={() => setVerNoVerificables(v => !v)}
                className="flex items-center gap-1.5 text-[11px] text-amber-700 hover:text-amber-900"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                {noVerificables.length} hallazgo(s) descartado(s) por cita no verificable
                {verNoVerificables ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </button>
              {verNoVerificables && (
                <div className="mt-2 space-y-2 opacity-70">
                  {noVerificables.map(f => (
                    <div key={f.id} className="rounded-xl border border-amber-200 bg-amber-50/40 p-3 text-xs text-gray-600">
                      <p className="font-medium text-amber-800 mb-1">
                        {TIPO_LABEL[f.tipo] ?? f.tipo} — cita no encontrada literal en la fuente
                      </p>
                      <p>{f.descripcion}</p>
                      <blockquote className="italic text-gray-500 border-l-2 border-amber-200 pl-2 mt-1">"{f.citaTextual}"</blockquote>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function CapturaForm({ paperId, sectionKey }: { paperId: string; sectionKey: string }) {
  const crear = useCreateFieldEvidence(paperId);
  const [modo, setModo] = useState<'texto' | 'audio' | 'entrevista' | 'foto' | 'video' | 'pdf'>('texto');
  const [texto, setTexto] = useState('');
  const [lugar, setLugar] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [error, setError] = useState('');

  // Entrevista formal (EVD-12, Fase 2) — el consentimiento explícito del entrevistado
  // es obligatorio antes de subir la grabación; el backend lo revalida igual (§6.5).
  const [consentimientoConfirmado, setConsentimientoConfirmado] = useState(false);

  // Foto anotada (EVD-14, Fase 3) — la imagen se sube tal cual (custodia); las
  // marcas viajan como metadata separada, nunca se pintan sobre los pixeles.
  const [fotoFile, setFotoFile] = useState<File | null>(null);
  const [fotoUrl, setFotoUrl] = useState<string | null>(null);
  const [anotaciones, setAnotaciones] = useState<AnotacionFoto[]>([]);

  function handleFotoSeleccionada(file: File) {
    setError('');
    if (fotoUrl) URL.revokeObjectURL(fotoUrl);
    setFotoFile(file);
    setFotoUrl(URL.createObjectURL(file));
    setAnotaciones([]);
  }

  function quitarFoto() {
    if (fotoUrl) URL.revokeObjectURL(fotoUrl);
    setFotoFile(null);
    setFotoUrl(null);
    setAnotaciones([]);
  }

  // Video corto (EVD-15, Fase 4) — límites validados en cliente antes de subir
  // (180s / 50 MB) para no hacer esperar al usuario un rechazo del servidor.
  // La duración se lee con un <video> oculto: se le asigna un Object URL
  // temporal, se espera a "loadedmetadata" para leer .duration, y se revoca
  // el URL — el archivo nunca se sube solo para medirlo.
  const LIMITE_VIDEO_SEG = 180;
  const LIMITE_VIDEO_BYTES = 50 * 1024 * 1024;
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [validandoVideo, setValidandoVideo] = useState(false);
  const videoValidatorRef = useRef<HTMLVideoElement | null>(null);

  function leerDuracionVideo(file: File): Promise<number> {
    return new Promise((resolve, reject) => {
      const el = videoValidatorRef.current;
      if (!el) { reject(new Error('No se pudo validar el video.')); return; }
      const tempUrl = URL.createObjectURL(file);
      let resuelto = false;
      const cleanup = () => {
        el.removeEventListener('loadedmetadata', onLoaded);
        el.removeEventListener('durationchange', onDurationChange);
        el.removeEventListener('error', onError);
        URL.revokeObjectURL(tempUrl);
        el.removeAttribute('src');
        el.load();
      };
      const finalizar = (d: number) => { if (resuelto) return; resuelto = true; cleanup(); resolve(d); };
      const onDurationChange = () => { if (Number.isFinite(el.duration)) finalizar(el.duration); };
      const onLoaded = () => {
        if (Number.isFinite(el.duration)) {
          finalizar(el.duration);
          return;
        }
        // Bug conocido de Chromium: algunos contenedores (p.ej. webm sin la
        // duración escrita en el header) reportan Infinity/NaN hasta que se
        // fuerza un seek — se pide y se espera "durationchange"; si en 1s no
        // hay valor finito, se resuelve con lo que haya para no bloquear al
        // usuario indefinidamente (el backend igual revalida el límite).
        el.addEventListener('durationchange', onDurationChange);
        try { el.currentTime = 1e101; } catch { /* algunos navegadores lanzan aquí, se ignora */ }
        setTimeout(() => finalizar(el.duration), 1000);
      };
      const onError = () => { cleanup(); reject(new Error('No se pudo leer el video seleccionado — puede estar dañado o en un formato no soportado.')); };
      el.addEventListener('loadedmetadata', onLoaded);
      el.addEventListener('error', onError);
      el.src = tempUrl;
    });
  }

  async function handleVideoSeleccionado(file: File) {
    setError('');
    if (file.size > LIMITE_VIDEO_BYTES) {
      setError('El video supera el límite de 50 MB.');
      return;
    }
    setValidandoVideo(true);
    try {
      const duracion = await leerDuracionVideo(file);
      if (!Number.isFinite(duracion)) {
        setError('No se pudo determinar la duración del video — pruebe con otro archivo.');
        return;
      }
      if (duracion > LIMITE_VIDEO_SEG) {
        setError(`El video dura ${Math.round(duracion)}s — el límite es ${LIMITE_VIDEO_SEG} segundos (3 minutos).`);
        return;
      }
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      setVideoFile(file);
      setVideoUrl(URL.createObjectURL(file));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo validar el video.');
    } finally {
      setValidandoVideo(false);
    }
  }

  function quitarVideo() {
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoFile(null);
    setVideoUrl(null);
  }

  // PDF (Fase 2a Investigador Forense) — el más simple de todos los modos: solo
  // un archivo, sin grabación ni preview. OCR automático corre en el backend.
  const [pdfFile, setPdfFile] = useState<File | null>(null);

  function handlePdfSeleccionado(file: File) {
    setError('');
    if (file.type !== 'application/pdf') {
      setError('El archivo debe ser un PDF.');
      return;
    }
    setPdfFile(file);
  }

  function quitarPdf() {
    setPdfFile(null);
  }

  // Grabación de audio — MediaRecorder nativo del navegador, sin librerías.
  const [grabando, setGrabando] = useState(false);
  const [segundos, setSegundos] = useState(0);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioNombre, setAudioNombre] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => { if (timerRef.current) clearInterval(timerRef.current); }, []);

  async function iniciarGrabacion() {
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = e => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      recorder.onstop = () => {
        setAudioBlob(new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' }));
        stream.getTracks().forEach(t => t.stop());
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setAudioBlob(null);
      setSegundos(0);
      setGrabando(true);
      timerRef.current = setInterval(() => setSegundos(s => s + 1), 1000);
    } catch {
      setError('No se pudo acceder al micrófono — revise los permisos del navegador.');
    }
  }

  function detenerGrabacion() {
    mediaRecorderRef.current?.stop();
    setGrabando(false);
    if (timerRef.current) clearInterval(timerRef.current);
  }

  function handleArchivoSeleccionado(file: File) {
    setError('');
    setAudioBlob(file);
    setAudioNombre(file.name);
  }

  async function handleSubmit() {
    setError('');
    try {
      if (modo === 'texto') {
        if (!texto.trim()) { setError('Escriba una nota antes de guardar.'); return; }
        await crear.mutateAsync({
          kind: 'TEXT_NOTE', sectionKey, capturedAt: new Date().toISOString(),
          texto: texto.trim(), lugar: lugar.trim() || undefined, descripcion: descripcion.trim() || undefined,
        });
        setTexto('');
      } else if (modo === 'audio') {
        if (!audioBlob) { setError('Grabe una nota de voz antes de guardar.'); return; }
        await crear.mutateAsync({
          kind: 'AUDIO_NOTE', sectionKey, capturedAt: new Date().toISOString(),
          file: audioBlob, fileName: audioNombre ?? 'nota_voz.webm',
          lugar: lugar.trim() || undefined, descripcion: descripcion.trim() || undefined,
        });
        setAudioBlob(null);
        setAudioNombre(null);
      } else if (modo === 'entrevista') {
        if (!audioBlob) { setError('Grabe o suba la grabación de la entrevista antes de guardar.'); return; }
        if (!consentimientoConfirmado) {
          setError('Debe confirmar que el entrevistado dio su consentimiento explícito para la grabación.');
          return;
        }
        await crear.mutateAsync({
          kind: 'INTERVIEW_AUDIO', sectionKey, capturedAt: new Date().toISOString(),
          consentimiento: true,
          file: audioBlob, fileName: audioNombre ?? 'entrevista.webm',
          lugar: lugar.trim() || undefined, descripcion: descripcion.trim() || undefined,
        });
        setAudioBlob(null);
        setAudioNombre(null);
        setConsentimientoConfirmado(false);
      } else if (modo === 'foto') {
        if (!fotoFile) { setError('Suba o tome una foto antes de guardar.'); return; }
        await crear.mutateAsync({
          kind: 'ANNOTATED_PHOTO', sectionKey, capturedAt: new Date().toISOString(),
          file: fotoFile, fileName: fotoFile.name,
          anotaciones: anotaciones.length > 0 ? anotaciones : undefined,
          lugar: lugar.trim() || undefined, descripcion: descripcion.trim() || undefined,
        });
        quitarFoto();
      } else if (modo === 'video') {
        if (!videoFile) { setError('Suba o grabe un video antes de guardar.'); return; }
        await crear.mutateAsync({
          kind: 'SHORT_VIDEO', sectionKey, capturedAt: new Date().toISOString(),
          file: videoFile, fileName: videoFile.name,
          lugar: lugar.trim() || undefined, descripcion: descripcion.trim() || undefined,
        });
        quitarVideo();
      } else {
        if (!pdfFile) { setError('Suba un PDF antes de guardar.'); return; }
        await crear.mutateAsync({
          kind: 'PDF_DOCUMENT', sectionKey, capturedAt: new Date().toISOString(),
          file: pdfFile, fileName: pdfFile.name,
          lugar: lugar.trim() || undefined, descripcion: descripcion.trim() || undefined,
        });
        quitarPdf();
      }
      setLugar('');
      setDescripcion('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al guardar la evidencia');
    }
  }

  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 space-y-3">
      <div className="flex items-center gap-1.5">
        <button
          onClick={() => setModo('texto')}
          className={`flex items-center gap-1.5 text-xs font-medium rounded-lg px-3 py-1.5 ${modo === 'texto' ? 'bg-gray-900 text-white' : 'text-gray-500 border border-gray-200'}`}
        >
          <FileText className="w-3.5 h-3.5" /> Nota de texto
        </button>
        <button
          onClick={() => setModo('audio')}
          className={`flex items-center gap-1.5 text-xs font-medium rounded-lg px-3 py-1.5 ${modo === 'audio' ? 'bg-gray-900 text-white' : 'text-gray-500 border border-gray-200'}`}
        >
          <Mic className="w-3.5 h-3.5" /> Nota de voz
        </button>
        <button
          onClick={() => setModo('entrevista')}
          className={`flex items-center gap-1.5 text-xs font-medium rounded-lg px-3 py-1.5 ${modo === 'entrevista' ? 'bg-gray-900 text-white' : 'text-gray-500 border border-gray-200'}`}
        >
          <Users className="w-3.5 h-3.5" /> Entrevista formal
        </button>
        <button
          onClick={() => setModo('foto')}
          className={`flex items-center gap-1.5 text-xs font-medium rounded-lg px-3 py-1.5 ${modo === 'foto' ? 'bg-gray-900 text-white' : 'text-gray-500 border border-gray-200'}`}
        >
          <Camera className="w-3.5 h-3.5" /> Foto anotada
        </button>
        <button
          onClick={() => setModo('video')}
          className={`flex items-center gap-1.5 text-xs font-medium rounded-lg px-3 py-1.5 ${modo === 'video' ? 'bg-gray-900 text-white' : 'text-gray-500 border border-gray-200'}`}
        >
          <Video className="w-3.5 h-3.5" /> Video corto
        </button>
        <button
          onClick={() => setModo('pdf')}
          className={`flex items-center gap-1.5 text-xs font-medium rounded-lg px-3 py-1.5 ${modo === 'pdf' ? 'bg-gray-900 text-white' : 'text-gray-500 border border-gray-200'}`}
        >
          <FileUp className="w-3.5 h-3.5" /> Documento PDF
        </button>
      </div>

      {/* <video> oculto, solo para leer la duración del archivo seleccionado
          antes de subirlo — nunca se muestra ni se reproduce. */}
      <video ref={videoValidatorRef} className="hidden" preload="metadata" muted />

      {modo === 'texto' ? (
        <textarea
          value={texto}
          onChange={e => setTexto(e.target.value)}
          rows={3}
          placeholder="Escriba lo observado — una cita textual exacta permite que la IA la use como evidencia verificable…"
          className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 outline-none focus:border-gray-400 resize-none"
        />
      ) : modo === 'foto' ? (
        <div className="space-y-2">
          {!fotoFile ? (
            <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-gray-200 rounded-lg py-8 cursor-pointer hover:border-gray-300 text-gray-500 text-xs">
              <Camera className="w-6 h-6" />
              Tomar o subir una foto
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={e => { const f = e.target.files?.[0]; if (f) handleFotoSeleccionada(f); e.target.value = ''; }}
              />
            </label>
          ) : (
            <>
              <PhotoAnnotator imageUrl={fotoUrl!} anotaciones={anotaciones} onChange={setAnotaciones} />
              <button type="button" onClick={quitarFoto} className="text-xs text-gray-500 hover:text-gray-700 underline">
                Quitar foto
              </button>
            </>
          )}
        </div>
      ) : modo === 'video' ? (
        <div className="space-y-2">
          <div className="flex items-start gap-2 text-xs text-gray-900 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
            <Video className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <p>
              Grabación corta en video (máximo 3 minutos, 50 MB). Si el video no
              tiene audio, complete el campo de contexto de abajo — sin eso, el
              sistema no podrá generar hallazgos verificables.
            </p>
          </div>

          {!videoFile ? (
            <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-gray-200 rounded-lg py-8 cursor-pointer hover:border-gray-300 text-gray-500 text-xs">
              <Video className="w-6 h-6" />
              Tomar o subir un video corto (máx. 3 min, 50 MB)
              <input
                type="file"
                accept="video/*"
                capture="environment"
                className="hidden"
                onChange={e => { const f = e.target.files?.[0]; if (f) handleVideoSeleccionado(f); e.target.value = ''; }}
              />
            </label>
          ) : (
            <>
              {videoUrl && (
                <video controls src={videoUrl} className="w-full rounded-lg border border-gray-200 max-h-64" />
              )}
              <button type="button" onClick={quitarVideo} className="text-xs text-gray-500 hover:text-gray-700 underline">
                Quitar video
              </button>
            </>
          )}
          {validandoVideo && (
            <p className="text-[11px] text-gray-400 flex items-center gap-1.5"><Loader2 className="w-3 h-3 animate-spin" /> Validando duración y tamaño del video…</p>
          )}
        </div>
      ) : modo === 'pdf' ? (
        <div className="space-y-2">
          <div className="flex items-start gap-2 text-xs text-gray-700 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
            <FileUp className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <p>
              Si el PDF es un escaneo sin texto, se aplica OCR automáticamente. Si sale
              ilegible incluso después del OCR, la evidencia se marca de calidad baja
              (o falla, si no se pudo extraer nada).
            </p>
          </div>

          {!pdfFile ? (
            <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-gray-200 rounded-lg py-8 cursor-pointer hover:border-gray-300 text-gray-500 text-xs">
              <FileUp className="w-6 h-6" />
              Subir un documento PDF
              <input
                type="file"
                accept="application/pdf"
                className="hidden"
                onChange={e => { const f = e.target.files?.[0]; if (f) handlePdfSeleccionado(f); e.target.value = ''; }}
              />
            </label>
          ) : (
            <div className="flex items-center gap-2 text-xs text-gray-700 bg-white border border-gray-200 rounded-lg px-3 py-2">
              <FileText className="w-3.5 h-3.5 shrink-0 text-gray-400" />
              <span className="flex-1 truncate">{pdfFile.name}</span>
              <button type="button" onClick={quitarPdf} className="text-gray-500 hover:text-gray-700 underline shrink-0">
                Quitar
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {modo === 'entrevista' && (
            <div className="flex items-start gap-2 text-xs text-gray-900 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
              <Users className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <p>
                Separa automáticamente a los hablantes (diarización) y exige confirmar el
                consentimiento del entrevistado antes de subir la grabación. Puede grabar
                en vivo o subir un archivo ya grabado (hasta 50 MB — una entrevista de
                45 min cabe cómoda).
              </p>
            </div>
          )}

          <div className="flex items-center gap-3 py-2">
            {!grabando && !audioBlob && (
              <button
                onClick={iniciarGrabacion}
                className="flex items-center gap-2 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg px-4 py-2"
              >
                <Mic className="w-4 h-4" /> Grabar
              </button>
            )}
            {grabando && (
              <button
                onClick={detenerGrabacion}
                className="flex items-center gap-2 text-sm font-medium text-white bg-gray-900 rounded-lg px-4 py-2 animate-pulse"
              >
                <Square className="w-4 h-4" /> Detener ({segundos}s)
              </button>
            )}
            {!grabando && audioBlob && (
              <div className="flex items-center gap-3">
                <audio controls src={URL.createObjectURL(audioBlob)} className="h-9" />
                <button
                  onClick={() => { setAudioBlob(null); setAudioNombre(null); }}
                  className="text-xs text-gray-500 hover:text-gray-700 underline"
                >
                  Quitar
                </button>
              </div>
            )}
            {(modo === 'entrevista' || modo === 'audio') && !grabando && (
              <label className="text-xs text-gray-500 hover:text-gray-700 underline cursor-pointer">
                {audioBlob ? 'Regrabar' : 'o subir un archivo…'}
                <input
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={e => { const f = e.target.files?.[0]; if (f) handleArchivoSeleccionado(f); e.target.value = ''; }}
                />
              </label>
            )}
          </div>

          {modo === 'entrevista' && (
            <label className="flex items-start gap-2 text-xs text-gray-700">
              <input
                type="checkbox"
                checked={consentimientoConfirmado}
                onChange={e => setConsentimientoConfirmado(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Confirmo que el entrevistado dio su <strong>consentimiento explícito</strong> para
                grabar esta entrevista y procesarla con IA.
              </span>
            </label>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <input
          value={lugar}
          onChange={e => setLugar(e.target.value)}
          placeholder="Lugar (opcional)"
          className="text-xs border border-gray-200 rounded-lg px-2.5 py-1.5 outline-none focus:border-gray-400"
        />
        {modo !== 'video' && (
          <input
            value={descripcion}
            onChange={e => setDescripcion(e.target.value)}
            placeholder="Contexto (opcional)"
            className="text-xs border border-gray-200 rounded-lg px-2.5 py-1.5 outline-none focus:border-gray-400"
          />
        )}
      </div>

      {modo === 'video' && (
        <div>
          <label className="text-[11px] font-medium text-gray-600">Contexto del video (recomendado)</label>
          <textarea
            value={descripcion}
            onChange={e => setDescripcion(e.target.value)}
            rows={2}
            placeholder="Describe brevemente qué muestra el video — es especialmente importante si el video no tiene audio, ya que sin esto el sistema no podrá generar hallazgos verificables."
            className="w-full mt-1 text-xs border border-gray-200 rounded-lg px-2.5 py-1.5 outline-none focus:border-gray-400 resize-none"
          />
        </div>
      )}

      {error && <p className="text-xs text-red-600">{error}</p>}

      <div className="flex justify-end">
        <button
          onClick={handleSubmit}
          disabled={crear.isPending}
          className="flex items-center gap-2 text-xs font-medium text-white bg-nc-accent hover:bg-nc-accent-hover disabled:opacity-50 rounded-lg px-4 py-2"
        >
          {crear.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
          Guardar y analizar con IA
        </button>
      </div>
    </div>
  );
}

export function FieldEvidencePanel({ paperId, sectionKey, sections, readOnly }: Props) {
  const [abierto, setAbierto] = useState(false);
  const { data: evidencias, isLoading } = useFieldEvidenceList(paperId, abierto);
  const { hasRole } = useUser();

  const puedeEliminar = hasRole(['SENIOR_AUDITOR']);
  const puedePromover = hasRole(['SENIOR_AUDITOR']);
  const pendientes = (evidencias ?? []).reduce(
    (n, e) => n + e.findings.filter(f => f.disposition === 'PENDING' && f.validadaCita).length, 0,
  );

  return (
    <div className="rounded-2xl border border-gray-200 overflow-hidden">
      <button
        onClick={() => setAbierto(o => !o)}
        className="w-full flex items-center justify-between gap-3 px-4 py-3 bg-white hover:bg-gray-50"
      >
        <div className="flex items-center gap-2">
          <Mic className="w-4 h-4 text-gray-500" />
          <span className="text-sm font-semibold text-gray-800">Evidencia de Campo</span>
          {pendientes > 0 && (
            <span className="text-[11px] font-semibold text-white bg-nc-accent rounded-[3px] px-2 py-0.5">
              {pendientes} por revisar
            </span>
          )}
        </div>
        {abierto ? <ChevronUp className="w-4 h-4 text-gray-400" /> : <ChevronDown className="w-4 h-4 text-gray-400" />}
      </button>

      {abierto && (
        <div className="border-t border-gray-200 bg-gray-50/30 p-4 space-y-4">
          {!readOnly && <CapturaForm paperId={paperId} sectionKey={sectionKey} />}

          {isLoading ? (
            <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin text-gray-400" /></div>
          ) : evidencias && evidencias.length > 0 ? (
            <div className="space-y-3">
              {evidencias.map(ev => (
                <EvidenciaCard
                  key={ev.id} evidencia={ev} paperId={paperId}
                  puedeEliminar={puedeEliminar} puedePromover={puedePromover}
                  seccionesDestino={sections}
                />
              ))}
            </div>
          ) : (
            <p className="text-xs text-gray-400 text-center py-4">Sin evidencia de campo capturada todavía.</p>
          )}
        </div>
      )}
    </div>
  );
}
