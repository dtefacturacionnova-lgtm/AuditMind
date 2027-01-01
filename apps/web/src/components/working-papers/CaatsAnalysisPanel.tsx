'use client';

import { useMemo, useState } from 'react';
import {
  Play, Loader2, AlertCircle, AlertTriangle, CheckCircle2, RotateCcw,
  Upload, FileUp, X, ListChecks, Database, FileSpreadsheet, TrendingUp,
  BarChart3, Cpu, ShieldAlert, Building2, Users, Receipt,
  CalendarClock, Gavel, Clock, Package, Layers, Ghost, Globe, FileCheck2, ShieldBan, Info,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api-client';
import { useAudit } from '@/hooks/useAudits';
import { AnalysisResultView } from '@/components/caats/CaatsResultView';
import { CaatsMethodologyModal } from '@/components/caats/CaatsMethodologyModal';
import { SecondaryDatasetUpload, type SecondaryDatasetValue } from '@/components/caats/SecondaryDatasetUpload';
import { DteJsonUpload } from '@/components/caats/DteJsonUpload';
import { DteMhOption } from '@/components/caats/DteMhOption';
import { ejecutarValidacionDte } from '@/lib/dte-mh';
import { rowsNote, runCaatsAnalysis } from '@/lib/caats-run';
import {
  type AnalysisId, type ParsedFile, type CaatsAnalysisValue, FIELD_DEFS, SECONDARY_DATASET, JSON_UPLOAD_ENGINES,
  autoMatchColumn, autoDetectNumericColumns, buildCaatsRunPayload,
} from '@/lib/caats-fields';

// El shape persistido (lo que vive en PaperSection.value) vive en
// caats-fields.ts — re-exportado aquí para no romper el único importador
// externo (SectionField.tsx). El archivo subido NUNCA se persiste — solo el
// mapeo usado y el resultado calculado. Para volver a correr el análisis (ej.
// con datos actualizados) hay que resubir el archivo; el resultado guardado
// queda visible mientras tanto.
export type { CaatsAnalysisValue };

// Motores que miden contra el cierre del período: aquí la fecha se exige (el motor nunca la saca del archivo).
const CUTOFF_ENGINES: ReadonlySet<AnalysisId> = new Set(['ar_aging', 'fixed_assets', 'revenue_cutoff']);
// En el Diario Mayor la fecha es opcional: sin ella solo queda sin evaluar la prueba de asientos de fin de período.
const OPTIONAL_CUTOFF_ENGINES: ReadonlySet<AnalysisId> = new Set(['gl']);

interface Props {
  paperId:      string;
  auditId?:     string;
  sectionKey:   string;
  value:        CaatsAnalysisValue | null;
  onChange:     (value: CaatsAnalysisValue) => void;
  readOnly?:    boolean;
  // Cuando está presente, el panel arranca directo en ese motor y NO muestra
  // el selector de 18 motores — usado por papeles dedicados a un solo motor
  // (ej. PT-PLD → sanctions_screening, ver SectionField.tsx). PT-B4 y el resto
  // de usos genéricos no pasan este prop y siguen igual que siempre.
  lockedEngine?: AnalysisId;
}

const ENGINES: { id: AnalysisId; label: string; icon: typeof Database; color: string }[] = [
  { id: 'gl',      label: 'Libro Mayor',        icon: Database,        color: 'bg-blue-500' },
  { id: 'ap',      label: 'Cuentas por Pagar',  icon: FileSpreadsheet, color: 'bg-nc-accent' },
  { id: 'payroll', label: 'Nómina',             icon: TrendingUp,      color: 'bg-green-500' },
  { id: 'benford', label: 'Ley de Benford',     icon: BarChart3,       color: 'bg-nc-accent' },
  { id: 'anomaly', label: 'Anomalías (ML)',     icon: Cpu,             color: 'bg-red-500' },
  { id: 'sod',     label: 'Segregación de Funciones', icon: ShieldAlert, color: 'bg-amber-500' },
  { id: 'vendor_master', label: 'Maestro de Proveedores', icon: Building2, color: 'bg-nc-accent' },
  { id: 'related_parties', label: 'Partes Relacionadas', icon: Users, color: 'bg-rose-500' },
  { id: 'expenses', label: 'Gastos de Representación', icon: Receipt, color: 'bg-nc-accent' },
  { id: 'revenue_cutoff', label: 'Corte de Ingresos', icon: CalendarClock, color: 'bg-nc-accent' },
  { id: 'bid_rigging', label: 'Licitación Colusoria', icon: Gavel, color: 'bg-orange-500' },
  { id: 'ar_aging', label: 'Antigüedad de CxC', icon: Clock, color: 'bg-nc-accent' },
  { id: 'fixed_assets', label: 'Activo Fijo', icon: Package, color: 'bg-nc-accent' },
  { id: 'structuring', label: 'Pitufeo / Smurfing', icon: Layers, color: 'bg-nc-accent' },
  { id: 'missing_trader', label: 'Missing Trader', icon: Ghost, color: 'bg-slate-500' },
  { id: 'tax_haven', label: 'Jurisdicciones de Baja Tributación', icon: Globe, color: 'bg-emerald-500' },
  { id: 'dte_validation', label: 'Validación DTE', icon: FileCheck2, color: 'bg-blue-700' },
  { id: 'sanctions_screening', label: 'Screening de Sanciones (OFAC/ONU/RU)', icon: ShieldBan, color: 'bg-red-700' },
];

export function CaatsAnalysisPanel({ paperId, auditId, sectionKey, value, onChange, readOnly = false, lockedEngine }: Props) {
  const [engine, setEngine] = useState<AnalysisId | null>(value?.engine ?? lockedEngine ?? null);
  const [infoEngine, setInfoEngine] = useState<AnalysisId | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Record<string, unknown> | null>(value?.result ?? null);

  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [parsed, setParsed] = useState<ParsedFile | null>(null);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [showRowPicker, setShowRowPicker] = useState(false);
  const [fieldMapping, setFieldMapping] = useState<Record<string, string>>(value?.fieldMapping ?? {});
  const [benfordColumn, setBenfordColumn] = useState(value?.benfordColumn ?? '');
  const [anomalyColumns, setAnomalyColumns] = useState<string[]>(value?.anomalyColumns ?? []);
  const [secondaryData, setSecondaryData] = useState<SecondaryDatasetValue | null>(null);
  const [dteRecords, setDteRecords] = useState<Record<string, unknown>[] | null>(null);
  const [consultarMh, setConsultarMh] = useState(false);
  const [mhProgreso, setMhProgreso] = useState<{ hecho: number; total: number } | null>(null);
  // null = el auditor no la ha tocado: se propone la del último análisis o el fin del período examinado de la auditoría
  const [closingDateInput, setClosingDateInput] = useState<string | null>(null);
  const audit = useAudit(auditId ?? '');
  const savedClosingDate = (value?.result?.summary as { closing_date?: string | null } | undefined)?.closing_date;
  const closingDate = closingDateInput ?? savedClosingDate ?? audit.data?.auditPeriodEnd?.slice(0, 10) ?? '';
  const needsCutoff = !!engine && CUTOFF_ENGINES.has(engine);
  const usesCutoff = needsCutoff || (!!engine && OPTIONAL_CUTOFF_ENGINES.has(engine));

  const isJsonEngine = !!engine && JSON_UPLOAD_ENGINES.has(engine);
  const fieldDefs = engine ? FIELD_DEFS[engine] : undefined;
  const secondaryConfig = engine ? SECONDARY_DATASET[engine] : undefined;
  const missingRequired = useMemo(() => {
    if (!fieldDefs) return false;
    return fieldDefs.some(d => d.required && !fieldMapping[d.key]);
  }, [fieldDefs, fieldMapping]);
  const secondaryMissingRequired = useMemo(() => {
    if (!secondaryConfig) return false;
    if (!secondaryData) return true;
    return secondaryConfig.fieldDefs.some(d => d.required && !secondaryData.fieldMapping[d.key]);
  }, [secondaryConfig, secondaryData]);

  const canRun = !!engine && (
    isJsonEngine ? !!dteRecords && dteRecords.length > 0
      : !!parsed && (
        engine === 'benford' ? !!benfordColumn
          : engine === 'anomaly' ? anomalyColumns.length > 0
            : !missingRequired && !secondaryMissingRequired && (!needsCutoff || !!closingDate)
      )
  );

  async function parseFile(file: File, headerRow?: number) {
    setUploading(true);
    setUploadError('');
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (headerRow !== undefined) fd.append('headerRow', String(headerRow));
      const data = await apiClient.postForm<ParsedFile>('/ai/parse-file', fd);
      setParsed(data);
      setShowRowPicker(false);
      if (engine === 'benford') {
        setBenfordColumn(autoMatchColumn('amount', data.columns));
      } else if (engine === 'anomaly') {
        setAnomalyColumns(autoDetectNumericColumns(data.columns, data.rows));
      } else if (engine) {
        const defs = FIELD_DEFS[engine] ?? [];
        const mapping: Record<string, string> = {};
        defs.forEach(d => { mapping[d.key] = autoMatchColumn(d.key, data.columns); });
        setFieldMapping(mapping);
      }
    } catch (err) {
      setParsed(null);
      setUploadError(err instanceof Error ? err.message : 'No se pudo leer el archivo');
    } finally {
      setUploading(false);
    }
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadedFile(file);
    await parseFile(file);
  }

  function clearUpload() {
    setParsed(null);
    setUploadedFile(null);
    setShowRowPicker(false);
    setUploadError('');
    setFieldMapping({});
    setBenfordColumn('');
    setAnomalyColumns([]);
  }

  function selectEngine(id: AnalysisId) {
    setEngine(id);
    setResult(null);
    setError('');
    setSecondaryData(null);
    setDteRecords(null);
    if (JSON_UPLOAD_ENGINES.has(id)) return;
    if (!parsed) return;
    if (id === 'benford') {
      setBenfordColumn(autoMatchColumn('amount', parsed.columns));
    } else if (id === 'anomaly') {
      setAnomalyColumns(autoDetectNumericColumns(parsed.columns, parsed.rows));
    } else {
      const defs = FIELD_DEFS[id] ?? [];
      const mapping: Record<string, string> = {};
      defs.forEach(d => { mapping[d.key] = autoMatchColumn(d.key, parsed.columns); });
      setFieldMapping(mapping);
    }
  }

  async function runAnalysis() {
    if (!engine) return;
    if (isJsonEngine) {
      if (!dteRecords || dteRecords.length === 0) return;
    } else if (!parsed) {
      return;
    }
    if (secondaryConfig && !secondaryData) return;
    setRunning(true);
    setResult(null);
    setError('');

    try {
      let payload: unknown;
      let savedMapping: Pick<CaatsAnalysisValue, 'fieldMapping' | 'benfordColumn' | 'anomalyColumns'> = {};
      let fileNameForSave: string | undefined;

      if (isJsonEngine) {
        payload = { records: dteRecords };
        fileNameForSave = `${dteRecords!.length} documento(s) DTE`;
      } else {
        const p = parsed!;
        fileNameForSave = p.filename;
        if (secondaryConfig && secondaryData) {
          // Dataset dual (hoy solo related_parties) — fuera del alcance de
          // buildCaatsRunPayload(), que solo cubre los 15 motores de un solo
          // dataset auto-ejecutables desde el Investigador (Fase 2c).
          const mapping: Record<string, string> = {};
          Object.entries(fieldMapping).forEach(([key, col]) => { if (col) mapping[key] = col; });
          payload = {
            records: p.rows, field_mapping: mapping,
            reference_records: secondaryData.rows, reference_field_mapping: secondaryData.fieldMapping,
          };
          savedMapping = { fieldMapping: mapping };
        } else {
          const built = buildCaatsRunPayload({ engine, rows: p.rows, fieldMapping, benfordColumn, anomalyColumns });
          payload = usesCutoff && closingDate ? { ...(built.payload as Record<string, unknown>), closing_date: closingDate } : built.payload;
          savedMapping = built.savedMapping;
        }
      }

      // «Validación DTE» puede confirmar los documentos con la consulta pública de Hacienda (lib/dte-mh.ts reparte los lotes)
      const data = engine === 'dte_validation' && dteRecords
        ? await ejecutarValidacionDte(dteRecords, {
            consultarMh,
            post: (path, body) => apiClient.post<unknown>(path, body),
            onProgreso: (hecho, total) => setMhProgreso({ hecho, total }),
          })
        : await runCaatsAnalysis({
            engine, payload, benfordColumn,
            main: { data: parsed!, file: uploadedFile },
            reference: secondaryConfig && secondaryData ? { data: secondaryData, file: secondaryData.file } : null,
          });
      setResult(data);
      onChange({
        engine,
        fileName: fileNameForSave,
        result: data,
        ranAt: new Date().toISOString(),
        ...savedMapping,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error desconocido');
    } finally {
      setRunning(false);
      setMhProgreso(null);
    }
  }

  // ─── Solo lectura: muestra el último resultado guardado, sin controles ──────
  if (readOnly) {
    if (!result || !value?.engine) {
      return <p className="text-sm text-gray-400 italic">Sin análisis CAATs ejecutado en este papel.</p>;
    }
    const eng = ENGINES.find(e => e.id === value.engine);
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2 text-xs text-gray-500">
          {eng && <eng.icon className="w-3.5 h-3.5" />}
          <span className="font-semibold text-gray-700">{eng?.label ?? value.engine}</span>
          {value.fileName && <span>— {value.fileName}</span>}
          {value.ranAt && <span>— {new Date(value.ranAt).toLocaleString('es-SV')}</span>}
        </div>
        <AnalysisResultView result={result} />
      </div>
    );
  }

  return (
    <div className="space-y-4" data-section-key={sectionKey} data-paper-id={paperId}>
      {/* Selector de motor — oculto cuando el papel fija el motor (lockedEngine) */}
      {!lockedEngine && (
      <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-8 gap-2">
        {ENGINES.map(e => (
          <div key={e.id} className="relative">
            <button
              type="button"
              onClick={() => selectEngine(e.id)}
              className={cn(
                'w-full h-full flex flex-col items-center gap-1.5 p-3 rounded-xl border-2 text-center transition-all',
                engine === e.id
                  ? 'border-nc-text bg-nc-accent/5 shadow-sm'
                  : 'border-gray-200 bg-white hover:border-gray-300',
              )}
            >
              <div className={cn('w-8 h-8 rounded-lg flex items-center justify-center', e.color)}>
                <e.icon className="w-4 h-4 text-white" />
              </div>
              <p className={cn('text-[11px] font-semibold leading-tight', engine === e.id ? 'text-nc-text' : 'text-gray-600')}>
                {e.label}
              </p>
            </button>
            <button
              type="button"
              onClick={() => setInfoEngine(e.id)}
              className="absolute top-1 right-1 p-1 rounded-full text-gray-300 hover:text-nc-text hover:bg-gray-100 transition-colors"
              title={`Qué pruebas ejecuta: ${e.label}`}
              aria-label={`Ver las pruebas y análisis de ${e.label}`}
            >
              <Info className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
      )}

      {engine && isJsonEngine && (
        <div className="space-y-3">
          <DteJsonUpload onChange={setDteRecords} />
          {dteRecords && dteRecords.length > 0 && (
            <DteMhOption records={dteRecords} checked={consultarMh} onChange={setConsultarMh} disabled={running} />
          )}
          <div className="flex justify-end">
            <button
              onClick={runAnalysis}
              disabled={running || !canRun}
              title={!canRun ? 'Sube al menos un documento DTE (.json)' : undefined}
              className="flex items-center gap-2 px-4 py-2 bg-nc-accent text-white text-sm font-medium rounded-xl hover:bg-nc-accent-hover disabled:opacity-60 transition-colors"
            >
              {running ? <><Loader2 className="w-4 h-4 animate-spin" /> {mhProgreso ? `Consultando a Hacienda… ${mhProgreso.hecho}/${mhProgreso.total}` : 'Analizando…'}</> : <><Play className="w-4 h-4" /> Ejecutar análisis</>}
            </button>
          </div>
        </div>
      )}

      {engine && !isJsonEngine && (
        <div className="space-y-3">
          {!parsed ? (
            <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-gray-200 rounded-xl py-6 cursor-pointer hover:border-nc-text/40 hover:bg-gray-50 transition-colors">
              <input type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={handleFileChange} disabled={uploading} />
              {uploading ? (
                <>
                  <Loader2 className="w-5 h-5 text-gray-400 animate-spin" />
                  <span className="text-xs text-gray-500">Leyendo archivo…</span>
                </>
              ) : (
                <>
                  <FileUp className="w-5 h-5 text-gray-300" />
                  <span className="text-xs font-medium text-gray-600">Haz clic para subir CSV o Excel</span>
                </>
              )}
            </label>
          ) : (
            <div className="flex items-center justify-between gap-3 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
              <div className="flex items-center gap-2 text-xs text-emerald-700">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  <strong>{parsed.filename}</strong> — {parsed.rowCount} filas, {parsed.columns.length} columnas
                  {rowsNote(engine, { data: parsed, file: uploadedFile })}
                </span>
              </div>
              <button onClick={clearUpload} className="text-emerald-600 hover:text-emerald-800 shrink-0" title="Quitar archivo">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {parsed && (parsed.headerRowIndex > 0 || parsed.headerConfidence === 'low') && (
            <div className={cn(
              'rounded-lg px-3 py-2 text-xs space-y-2',
              parsed.headerConfidence === 'low'
                ? 'bg-amber-50 border border-amber-200 text-amber-800'
                : 'bg-blue-50 border border-blue-200 text-blue-800',
            )}>
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  {parsed.headerRowIndex > 0
                    ? `El archivo trae ${parsed.headerRowIndex} fila(s) antes de los encabezados — se usó la fila ${parsed.headerRowIndex + 1}.`
                    : 'No estamos completamente seguros de que la fila 1 sea el encabezado correcto.'}
                </span>
              </div>
              <button onClick={() => setShowRowPicker(s => !s)} className="flex items-center gap-1 font-semibold hover:underline">
                <RotateCcw className="w-3 h-3" />
                {showRowPicker ? 'Ocultar filas originales' : '¿No es correcto? Elegir la fila de encabezado'}
              </button>
              {showRowPicker && (
                <div className="overflow-x-auto bg-white border border-gray-200 rounded-lg">
                  <table className="w-full text-[11px]">
                    <tbody className="divide-y divide-gray-100">
                      {parsed.rawPreview.map((row, i) => (
                        <tr key={i} className={i === parsed.headerRowIndex ? 'bg-emerald-50' : undefined}>
                          <td className="px-2 py-1 text-gray-400 whitespace-nowrap">Fila {i + 1}</td>
                          <td className="px-2 py-1 text-gray-700 font-mono whitespace-nowrap">
                            {row.filter(Boolean).join(' | ') || <span className="text-gray-300">(vacía)</span>}
                          </td>
                          <td className="px-2 py-1 text-right">
                            <button
                              onClick={() => uploadedFile && parseFile(uploadedFile, i)}
                              disabled={uploading}
                              className="text-nc-text font-semibold hover:underline disabled:opacity-40"
                            >
                              Usar esta fila
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {uploadError && (
            <div className="flex items-start gap-2 bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-600">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              {uploadError}
            </div>
          )}

          {parsed && (
            <div className="border-t border-gray-100 pt-3">
              <p className="text-xs font-semibold text-gray-700 flex items-center gap-1.5 mb-2">
                <ListChecks className="w-3.5 h-3.5" />
                Indica qué columna corresponde a cada campo
              </p>

              {engine === 'benford' ? (
                <div className="flex items-center gap-2">
                  <label className="text-xs text-gray-600 w-40 shrink-0">Columna de montos <span className="text-red-500">*</span></label>
                  <select
                    value={benfordColumn}
                    onChange={e => setBenfordColumn(e.target.value)}
                    className="flex-1 rounded-lg border border-gray-200 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">— selecciona —</option>
                    {parsed.columns.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
              ) : engine === 'anomaly' ? (
                <div>
                  <p className="text-[11px] text-gray-400 mb-2">Columnas numéricas a evaluar (mínimo 1).</p>
                  <div className="flex flex-wrap gap-2">
                    {parsed.columns.map(c => {
                      const active = anomalyColumns.includes(c);
                      return (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setAnomalyColumns(prev => active ? prev.filter(x => x !== c) : [...prev, c])}
                          className={cn(
                            'px-2.5 py-1 rounded-[3px] text-xs font-medium border transition-colors',
                            active ? 'bg-nc-accent text-white border-nc-text' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300',
                          )}
                        >
                          {c}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="grid sm:grid-cols-2 gap-x-4 gap-y-2">
                  {(fieldDefs ?? []).map(field => (
                    <div key={field.key} className="flex items-center gap-2">
                      <label className="text-xs text-gray-600 w-40 shrink-0 truncate" title={field.label}>
                        {field.label} {field.required && <span className="text-red-500">*</span>}
                      </label>
                      <select
                        value={fieldMapping[field.key] ?? ''}
                        onChange={e => setFieldMapping(prev => ({ ...prev, [field.key]: e.target.value }))}
                        className={cn(
                          'flex-1 rounded-lg border px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500',
                          field.required && !fieldMapping[field.key] ? 'border-red-200' : 'border-gray-200',
                        )}
                      >
                        <option value="">— no usar —</option>
                        {parsed.columns.map(c => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </div>
                  ))}
                </div>
              )}
              {usesCutoff && (
                <div className="flex items-center gap-2 mt-3 flex-wrap">
                  <label className="text-xs text-gray-600 w-40 shrink-0" htmlFor={`closing-date-${sectionKey}`}>
                    Fecha de cierre del período {needsCutoff ? <span className="text-red-500">*</span> : '(opcional)'}
                  </label>
                  <input
                    id={`closing-date-${sectionKey}`}
                    type="date"
                    value={closingDate}
                    onChange={e => setClosingDateInput(e.target.value)}
                    className={cn(
                      'rounded-lg border px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500',
                      closingDate || !needsCutoff ? 'border-gray-200' : 'border-red-200',
                    )}
                  />
                  <span className="text-[11px] text-gray-400">
                    Se propone el fin del período examinado de la auditoría; cámbiela si corresponde.
                  </span>
                </div>
              )}
            </div>
          )}

          {secondaryConfig && (
            <SecondaryDatasetUpload
              label={secondaryConfig.label}
              fieldDefs={secondaryConfig.fieldDefs}
              onChange={setSecondaryData}
            />
          )}

          <div className="flex justify-end">
            <button
              onClick={runAnalysis}
              disabled={running || !canRun}
              title={!canRun ? 'Sube un archivo y completa el mapeo requerido' : undefined}
              className="flex items-center gap-2 px-4 py-2 bg-nc-accent text-white text-sm font-medium rounded-xl hover:bg-nc-accent-hover disabled:opacity-60 transition-colors"
            >
              {running ? <><Loader2 className="w-4 h-4 animate-spin" /> Analizando…</> : <><Play className="w-4 h-4" /> Ejecutar análisis</>}
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-600">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          {error}
        </div>
      )}

      {result && !running && (
        <div className="border-t border-gray-100 pt-4">
          <AnalysisResultView result={result} />
        </div>
      )}

      {!engine && (
        <p className="text-xs text-gray-400 italic">Selecciona un motor de análisis para comenzar.</p>
      )}

      {infoEngine && (
        <CaatsMethodologyModal
          analysisId={infoEngine}
          label={ENGINES.find(x => x.id === infoEngine)?.label ?? infoEngine}
          onClose={() => setInfoEngine(null)}
        />
      )}
    </div>
  );
}
