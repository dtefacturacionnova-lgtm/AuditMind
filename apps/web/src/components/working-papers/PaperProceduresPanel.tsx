'use client';

import { useState } from 'react';
import {
  ListChecks, Trash2, Loader2, Plus, Sparkles, Wand2, Save, X, Pencil, ChevronDown, ChevronRight,
  Paperclip, Link2, ExternalLink, FileText, BookmarkPlus,
} from 'lucide-react';
import Link from 'next/link';
import { useRef } from 'react';
import {
  useRemoveProcedure, useAppendProcedure, useUpdateProcedure,
  useImproveText, useDraftProcedure,
  useAttachToProcedure, useRemoveAttachment, useAddCrossRef, useRemoveCrossRef,
} from '@/hooks/useWorkingPaperGraph';
import { useWorkingPapersForAudit } from '@/hooks/useWorkingPapers';
import { useConfirmRemove } from '@/hooks/useConfirmRemove';
import { useUser } from '@/hooks/useUser';
import { useCreateLibraryItem } from '@/hooks/usePaperLibrary';
import { PaperLibraryItemForm, errorText } from './PaperLibraryItemForm';
import { OriginalLink } from './OriginalLink';

export interface ProcedureAttachment {
  id: string; filename: string; url: string; mimeType: string; size: number; uploadedAt: string;
}
export interface ProcedureCrossRef {
  paperId: string; code: string; title: string;
}
export interface AppliedProcedure {
  id:          string;
  title?:      string;
  statement?:  string;
  development?: string;
  procedure?:  string;   // legacy
  area:        string;
  niaRef?:     string;
  addedAt:     string;
  attachments?: ProcedureAttachment[];
  crossRefs?:   ProcedureCrossRef[];
}

interface PaperProceduresPanelProps {
  paperId:    string;
  auditId?:   string;
  paperTitle?: string;
  paperType?: string;
  paperCode?: string | null;
  procedures: AppliedProcedure[];
  readonly?:  boolean;
}

// ─── AI-enhanced textarea ─────────────────────────────────────────────────────

function AiTextarea({
  value, onChange, placeholder, rows = 2, fieldType, paperId, paperTitle, paperType, disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  rows?: number;
  fieldType: 'title' | 'statement' | 'development';
  paperId?: string;
  paperTitle?: string;
  paperType?: string;
  disabled?: boolean;
}) {
  const improve = useImproveText();
  const [aviso, setAviso] = useState('');

  async function handleImprove() {
    if (!value.trim()) return;
    setAviso('');
    try {
      // Con paperId el servidor arma el contexto del papel y del encargo: la redacción se alinea con ESTE papel.
      const res = await improve.mutateAsync({ paperId, text: value, fieldType, paperTitle, paperType });
      if (res.improved) onChange(res.improved);
    } catch (e) {
      setAviso(e instanceof Error && e.message ? e.message : 'No se pudo mejorar el texto. Intenta de nuevo.');
    }
  }

  return (
    <div className="relative">
      {fieldType === 'title' ? (
        <input
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder={placeholder}
          disabled={disabled}
          className="w-full text-sm font-semibold border border-gray-200 rounded-lg px-3 py-2 pr-9 focus:outline-none focus:ring-2 focus:ring-gray-400"
        />
      ) : (
        <textarea
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder={placeholder}
          rows={rows}
          disabled={disabled}
          className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 pr-9 focus:outline-none focus:ring-2 focus:ring-gray-400 resize-y"
        />
      )}
      <button
        type="button"
        onClick={handleImprove}
        disabled={disabled || improve.isPending || !value.trim()}
        title="Mejorar redacción con IA"
        className="absolute top-2 right-2 p-1 rounded-md text-gray-400 hover:text-gray-600 hover:bg-gray-50 disabled:opacity-40 transition-colors"
      >
        {improve.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
      </button>
      {aviso && <p role="status" className="mt-1 text-[11px] text-amber-700">{aviso}</p>}
    </div>
  );
}

// ─── Procedure card (view + edit) ────────────────────────────────────────────

// ─── Attachments + cross-refs sub-panel ──────────────────────────────────────

function AttachmentsAndRefs({
  paperId, proc, auditId, readonly,
}: {
  paperId: string;
  proc: AppliedProcedure;
  auditId?: string;
  readonly: boolean;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const attach    = useAttachToProcedure();
  const rmAttach  = useRemoveAttachment();
  const addRef    = useAddCrossRef();
  const rmRef     = useRemoveCrossRef();
  const { data: papers = [] } = useWorkingPapersForAudit(auditId ?? '');

  const attachments = proc.attachments ?? [];
  const crossRefs   = proc.crossRefs ?? [];
  // Solo papeles reales de la auditoría (excluye el actual, los ya vinculados
  // y los papeles tipo FILE que son solo adjuntos sin contenido de trabajo)
  const refOptions  = papers.filter(p =>
    p.id !== paperId &&
    (p as { wpKind?: string }).wpKind !== 'FILE' &&
    !crossRefs.some(r => r.paperId === p.id),
  );

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    await attach.mutateAsync({ paperId, procedureId: proc.id, file });
    if (fileInput.current) fileInput.current.value = '';
  }

  return (
    <div className="mt-2 pl-5 space-y-2.5 pt-2 border-t border-dashed border-gray-100">
      {/* Attachments — siempre visible */}
      <div>
        <div className="flex items-center gap-2 mb-1">
          <Paperclip className="w-3 h-3 text-gray-400" />
          <span className="text-[10px] font-semibold text-gray-500 uppercase">Soportes</span>
          {!readonly && (
            <>
              <input ref={fileInput} type="file" className="hidden" onChange={onFile} />
              <button
                onClick={() => fileInput.current?.click()}
                disabled={attach.isPending}
                className="text-[10px] text-gray-600 hover:text-gray-700 disabled:opacity-50 flex items-center gap-0.5"
              >
                {attach.isPending ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : <Plus className="w-2.5 h-2.5" />}
                Adjuntar
              </button>
            </>
          )}
        </div>
        <div className="space-y-1">
          {attachments.map(a => (
            <div key={a.id} className="flex items-center gap-2 text-xs bg-gray-50 rounded-lg px-2 py-1">
              <FileText className="w-3 h-3 text-gray-400 shrink-0" />
              <a href={a.url} target="_blank" rel="noopener noreferrer"
                className="text-gray-700 hover:text-gray-600 truncate flex-1">{a.filename}</a>
              <OriginalLink att={a} />
              <span className="text-[10px] text-gray-400">{(a.size / 1024).toFixed(0)} KB</span>
              {!readonly && (
                <button onClick={() => rmAttach.mutateAsync({ paperId, procedureId: proc.id, attachmentId: a.id })}
                  className="text-gray-300 hover:text-red-500"><X className="w-3 h-3" /></button>
              )}
            </div>
          ))}
          {attachments.length === 0 && <p className="text-[10px] text-gray-400 italic">Sin documentos adjuntos.</p>}
        </div>
      </div>

      {/* Cross references — siempre visible */}
      <div>
        <div className="flex items-center gap-2 mb-1">
          <Link2 className="w-3 h-3 text-gray-400" />
          <span className="text-[10px] font-semibold text-gray-500 uppercase">Referencias cruzadas</span>
        </div>
        <div className="flex flex-wrap gap-1.5 items-center">
          {crossRefs.map(r => (
            <span key={r.paperId} className="inline-flex items-center gap-1 text-[10px] bg-blue-50 border border-blue-200 text-blue-700 px-2 py-0.5 rounded-[3px]">
              <Link href={`/dashboard/working-papers/${r.paperId}`} className="hover:underline flex items-center gap-0.5">
                {r.code} <ExternalLink className="w-2.5 h-2.5" />
              </Link>
              {!readonly && (
                <button onClick={() => rmRef.mutateAsync({ paperId, procedureId: proc.id, targetPaperId: r.paperId })}
                  className="text-blue-300 hover:text-red-500"><X className="w-2.5 h-2.5" /></button>
              )}
            </span>
          ))}
          {!readonly && auditId && refOptions.length > 0 && (
            <select
              value=""
              onChange={e => { if (e.target.value) addRef.mutateAsync({ paperId, procedureId: proc.id, targetPaperId: e.target.value }); }}
              className="text-[10px] border border-gray-200 rounded-lg px-1.5 py-0.5 bg-white"
            >
              <option value="">+ Vincular papel…</option>
              {refOptions.map(p => (
                <option key={p.id} value={p.id}>{(p.paperCode ?? p.code)} — {p.title.slice(0, 40)}</option>
              ))}
            </select>
          )}
          {crossRefs.length === 0 && refOptions.length === 0 && (
            <p className="text-[10px] text-gray-400 italic">Sin papeles para referenciar.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function ProcedureCard({
  paperId, proc, index, auditId, paperTitle, paperType, paperCode, readonly,
}: {
  paperId: string;
  proc: AppliedProcedure;
  index: number;
  auditId?: string;
  paperTitle?: string;
  paperType?: string;
  paperCode?: string | null;
  readonly: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [open, setOpen]       = useState(true);
  const [title, setTitle]     = useState(proc.title ?? proc.area ?? '');
  const [statement, setStatement] = useState(proc.statement ?? proc.procedure ?? '');
  const [development, setDevelopment] = useState(proc.development ?? '');

  const update  = useUpdateProcedure();
  const remove  = useRemoveProcedure();
  const { askRemove, dialog } = useConfirmRemove();
  const draft   = useDraftProcedure();
  const [aiNotice, setAiNotice] = useState('');
  // Guardar este procedimiento en la biblioteca del papel (solo Gerente o superior, igual que el servidor).
  const { hasRole } = useUser();
  const canSaveToLibrary = Boolean(paperCode) && hasRole(['AUDIT_MANAGER']);
  const [savingToLibrary, setSavingToLibrary] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [librarySaved, setLibrarySaved] = useState(false);
  const saveToLibrary = useCreateLibraryItem();

  async function handleSave() {
    await update.mutateAsync({ paperId, procedureId: proc.id, title, statement, development });
    setEditing(false);
  }

  async function handleDraftDevelopment() {
    setAiNotice('');
    try {
      const res = await draft.mutateAsync({ paperId, title, statement, paperTitle, paperType, paperCode: paperCode ?? undefined });
      if (res.insufficientContext) setAiNotice(res.message ?? 'La IA no tiene contexto suficiente de este papel.');
      else if (res.development) { setDevelopment(res.development); setAiNotice(res.norms?.text ?? ''); }
    } catch (e) {
      setAiNotice(e instanceof Error && e.message ? e.message : 'No se pudo generar el borrador. Intenta de nuevo.');
    }
  }

  const displayTitle = proc.title ?? proc.area ?? 'Procedimiento';
  const displayStatement = proc.statement ?? proc.procedure ?? '';

  return (
    <div className="border border-gray-200 rounded-xl overflow-hidden bg-white">
      {/* Header */}
      <div className="flex items-start gap-3 p-3">
        <span className="shrink-0 w-6 h-6 rounded-lg bg-emerald-100 text-emerald-700 text-xs font-bold flex items-center justify-center mt-0.5">
          {index + 1}
        </span>

        {editing ? (
          <div className="flex-1 space-y-2">
            <div>
              <label className="text-[10px] font-semibold text-gray-500 uppercase">Título</label>
              <AiTextarea value={title} onChange={setTitle} fieldType="title"
                placeholder="Título corto del procedimiento" paperId={paperId} paperTitle={paperTitle} paperType={paperType} />
            </div>
            <div>
              <label className="text-[10px] font-semibold text-gray-500 uppercase">Enunciado (qué se hace)</label>
              <AiTextarea value={statement} onChange={setStatement} fieldType="statement" rows={2}
                placeholder="Describe el procedimiento a ejecutar" paperId={paperId} paperTitle={paperTitle} paperType={paperType} />
            </div>
            <div>
              <div className="flex items-center justify-between">
                <label className="text-[10px] font-semibold text-gray-500 uppercase">Desarrollo (ejecución)</label>
                <button
                  type="button"
                  onClick={handleDraftDevelopment}
                  disabled={draft.isPending || (!title && !statement)}
                  className="flex items-center gap-1 text-[10px] font-medium text-gray-600 hover:text-gray-700 disabled:opacity-40"
                >
                  {draft.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                  Borrador IA
                </button>
              </div>
              <AiTextarea value={development} onChange={setDevelopment} fieldType="development" rows={4}
                placeholder="Cómo se ejecutó y qué se obtuvo" paperId={paperId} paperTitle={paperTitle} paperType={paperType} />
              {aiNotice && <p role="status" className="mt-1 text-[11px] text-amber-700">{aiNotice}</p>}
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button onClick={handleSave} disabled={update.isPending}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 text-white text-xs font-semibold rounded-lg hover:bg-emerald-700 disabled:opacity-50">
                {update.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                Guardar
              </button>
              <button onClick={() => setEditing(false)}
                className="px-3 py-1.5 text-xs text-gray-500 hover:text-gray-700">Cancelar</button>
            </div>
          </div>
        ) : (
          <div className="flex-1 min-w-0">
            <button onClick={() => setOpen(o => !o)} className="flex items-center gap-1.5 text-left w-full">
              {open ? <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 text-gray-400 shrink-0" />}
              <span className="text-sm font-bold text-gray-900">{displayTitle}</span>
              {proc.niaRef && (
                <span className="text-[10px] font-mono text-blue-600 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded">
                  {proc.niaRef}
                </span>
              )}
            </button>
            {open && (
              <>
                <div className="mt-1.5 pl-5 space-y-2">
                  <p className="text-sm text-gray-700 leading-relaxed">{displayStatement}</p>
                  {proc.development ? (
                    <div className="bg-gray-50 border border-gray-100 rounded-lg p-2.5">
                      <p className="text-[10px] font-semibold text-gray-400 uppercase mb-1">Desarrollo</p>
                      <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-wrap">{proc.development}</p>
                    </div>
                  ) : (
                    <p className="text-xs text-gray-400 italic">Sin desarrollo aún — edita para documentar la ejecución.</p>
                  )}
                </div>
                <AttachmentsAndRefs paperId={paperId} proc={proc} auditId={auditId} readonly={readonly} />
              </>
            )}
          </div>
        )}

        {/* Actions */}
        {!readonly && !editing && (
          <div className="flex items-center gap-1 shrink-0">
            {canSaveToLibrary && (
              <button onClick={() => setSavingToLibrary(s => !s)}
                className="p-1.5 rounded-lg text-gray-300 hover:text-emerald-600 hover:bg-emerald-50 transition-colors"
                title="Guardar en la biblioteca de este papel (para sugerirlo en otros encargos)">
                <BookmarkPlus className="w-3.5 h-3.5" />
              </button>
            )}
            <button onClick={() => setEditing(true)}
              className="p-1.5 rounded-lg text-gray-300 hover:text-gray-600 hover:bg-gray-50 transition-colors" title="Editar">
              <Pencil className="w-3.5 h-3.5" />
            </button>
            <button onClick={() => askRemove({
                title: `¿Quitar el procedimiento «${proc.title ?? proc.area ?? 'sin título'}»?`,
                detail: 'Se va con lo que tenga escrito, sus referencias y sus adjuntos. No se puede deshacer desde aquí.',
                run: () => remove.mutateAsync({ paperId, procedureId: proc.id }),
              })} disabled={remove.isPending} aria-label="Quitar procedimiento"
              className="p-1.5 rounded-lg text-gray-300 hover:text-red-500 hover:bg-red-50 transition-colors disabled:opacity-50" title="Quitar">
              {remove.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            </button>
            {dialog}
          </div>
        )}
      </div>

      {savingToLibrary && canSaveToLibrary && paperCode && (
        <div className="border-t border-emerald-100 bg-emerald-50/40 p-3">
          <p className="mb-2 text-xs font-semibold text-emerald-800">Guardar en la biblioteca del papel {paperCode}</p>
          <PaperLibraryItemForm
            initial={{
              title: displayTitle, statement: displayStatement, development: proc.development ?? '',
              ref: proc.niaRef && proc.niaRef.length <= 60 ? proc.niaRef : undefined,
            }}
            submitLabel="Guardar en la biblioteca"
            saving={saveToLibrary.isPending}
            error={libraryError}
            showAuditTypes={false}
            hint="Se sugerirá en los papeles de este tipo de tu organización. Quita las cifras y resultados de este encargo y deja [completar: …] donde cada auditor documenta lo suyo."
            onSubmit={(data) => {
              setLibraryError(null);
              saveToLibrary.mutate({ paperCode, data }, {
                onSuccess: () => { setSavingToLibrary(false); setLibrarySaved(true); },
                onError: (e) => setLibraryError(errorText(e)),
              });
            }}
            onCancel={() => { setSavingToLibrary(false); setLibraryError(null); }}
          />
        </div>
      )}
      {librarySaved && (
        <p role="status" className="border-t border-emerald-100 bg-emerald-50/40 px-3 py-1.5 text-[11px] text-emerald-700">
          Guardado en la biblioteca de este papel. Aparecerá en «Generar sugerencias» como procedimiento de tu organización.
        </p>
      )}
    </div>
  );
}

// ─── Add free procedure form ──────────────────────────────────────────────────

function AddProcedureForm({
  paperId, paperTitle, paperType, paperCode, onDone,
}: {
  paperId: string; paperTitle?: string; paperType?: string; paperCode?: string | null; onDone: () => void;
}) {
  const [title, setTitle]         = useState('');
  const [statement, setStatement] = useState('');
  const [development, setDevelopment] = useState('');
  const append = useAppendProcedure();
  const draft  = useDraftProcedure();
  const [aiNotice, setAiNotice] = useState('');

  async function handleAdd() {
    if (!statement.trim() && !title.trim()) return;
    await append.mutateAsync({ paperId, title, statement, development, area: title || 'General' });
    onDone();
  }

  async function handleDraft() {
    setAiNotice('');
    try {
      const res = await draft.mutateAsync({ paperId, title, statement, paperTitle, paperType, paperCode: paperCode ?? undefined });
      if (res.insufficientContext) setAiNotice(res.message ?? 'La IA no tiene contexto suficiente de este papel.');
      else if (res.development) { setDevelopment(res.development); setAiNotice(res.norms?.text ?? ''); }
    } catch (e) {
      setAiNotice(e instanceof Error && e.message ? e.message : 'No se pudo generar el borrador. Intenta de nuevo.');
    }
  }

  return (
    <div className="border-2 border-dashed border-gray-200 rounded-xl p-3 space-y-2 bg-gray-50/30">
      <div>
        <label className="text-[10px] font-semibold text-gray-500 uppercase">Título</label>
        <AiTextarea value={title} onChange={setTitle} fieldType="title"
          placeholder="Ej. Revisión de conciliaciones bancarias" paperId={paperId} paperTitle={paperTitle} paperType={paperType} />
      </div>
      <div>
        <label className="text-[10px] font-semibold text-gray-500 uppercase">Enunciado</label>
        <AiTextarea value={statement} onChange={setStatement} fieldType="statement" rows={2}
          placeholder="Qué se va a ejecutar..." paperId={paperId} paperTitle={paperTitle} paperType={paperType} />
      </div>
      <div>
        <div className="flex items-center justify-between">
          <label className="text-[10px] font-semibold text-gray-500 uppercase">Desarrollo (opcional)</label>
          <button type="button" onClick={handleDraft} disabled={draft.isPending || (!title && !statement)}
            className="flex items-center gap-1 text-[10px] font-medium text-gray-600 hover:text-gray-700 disabled:opacity-40">
            {draft.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
            Borrador IA
          </button>
        </div>
        <AiTextarea value={development} onChange={setDevelopment} fieldType="development" rows={3}
          placeholder="Cómo se ejecutó (puedes generarlo con IA)" paperId={paperId} paperTitle={paperTitle} paperType={paperType} />
        {aiNotice && <p role="status" className="mt-1 text-[11px] text-amber-700">{aiNotice}</p>}
      </div>
      <div className="flex items-center gap-2">
        <button onClick={handleAdd} disabled={append.isPending || (!statement.trim() && !title.trim())}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-nc-accent text-white text-xs font-semibold rounded-lg hover:bg-nc-accent-hover disabled:opacity-50">
          {append.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
          Agregar procedimiento
        </button>
        <button onClick={onDone} className="px-3 py-1.5 text-xs text-gray-500 hover:text-gray-700">Cancelar</button>
      </div>
    </div>
  );
}

// ─── Main panel ──────────────────────────────────────────────────────────────

export function PaperProceduresPanel({
  paperId, auditId, paperTitle, paperType, paperCode, procedures, readonly = false,
}: PaperProceduresPanelProps) {
  const [adding, setAdding] = useState(false);

  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm">
      <div className="flex items-center justify-between p-4 border-b border-gray-100">
        <div className="flex items-center gap-2">
          <ListChecks className="w-4 h-4 text-emerald-600" />
          <p className="text-sm font-semibold text-gray-800">
            Procedimientos del Papel
            <span className="ml-2 text-xs font-normal text-gray-400">({procedures.length})</span>
          </p>
        </div>
        {!readonly && !adding && (
          <button onClick={() => setAdding(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-gray-700 bg-gray-50 border border-gray-200 rounded-lg hover:bg-gray-100 transition-colors">
            <Plus className="w-3.5 h-3.5" /> Agregar procedimiento
          </button>
        )}
      </div>

      <div className="p-4 space-y-2">
        {adding && (
          <AddProcedureForm
            paperId={paperId} paperTitle={paperTitle} paperType={paperType} paperCode={paperCode}
            onDone={() => setAdding(false)}
          />
        )}

        {procedures.length === 0 && !adding && (
          <p className="text-xs text-gray-400 text-center py-4">
            Sin procedimientos aún. Agrega uno libremente o aplica una sugerencia IA.
          </p>
        )}

        {procedures.map((p, i) => (
          <ProcedureCard
            key={p.id}
            paperId={paperId}
            proc={p}
            index={i}
            auditId={auditId}
            paperTitle={paperTitle}
            paperType={paperType}
            paperCode={paperCode}
            readonly={readonly}
          />
        ))}
      </div>
    </div>
  );
}
