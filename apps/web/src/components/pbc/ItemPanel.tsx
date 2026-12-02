'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Clock, Pencil, RotateCcw, Trash2, X, XCircle, Ban, Loader2 } from 'lucide-react';
import { formatDateUTC, formatRelativeTime } from '@/lib/utils';
import { BTN_PRIMARY, BTN_SECONDARY, BTN_SMALL, Field, INPUT_CLS } from '@/components/billing/ui';
import { useAddPbcItemMessage, usePbcEvents, useUpdatePbcItem } from '@/hooks/usePbcItems';
import type { PbcItemInput, PbcItemPriority, PbcItemView, PbcPackageDetail, PbcReviewDecision } from '@/hooks/usePbc';
import {
  ALLOWED_FROM, PBC_PRIORITY_CONFIG, PRIORITIES, canDeleteItem, canEditContent, canEditSchedule, daysLeft, dueSentence, dueTone, errorText,
  filesOfItem, groupFilesByRound, isUnsentFile, messagesOfItem,
} from '@/lib/pbc/items';
import { ConversationPanel } from './ConversationPanel';
import { EventsList } from './EventsList';
import { ItemStatusBadge, PriorityLabel } from './PbcBadges';
import { ReceivedFile } from './ReceivedFile';

/** Lo que cambió en el formulario de edición, o `null` si no cambió nada. Solo se mandan los campos modificados. */
function changesOf(item: PbcItemView, f: { title: string; description: string; section: string; code: string; priority: PbcItemPriority; dueDate: string }): Partial<PbcItemInput> | null {
  const out: Partial<PbcItemInput> = {};
  if (f.title.trim() !== item.title) out.title = f.title.trim();
  if (f.description !== item.description) out.description = f.description;
  if (f.section.trim() !== (item.section ?? '')) out.section = f.section.trim();
  if (f.code.trim() !== (item.code ?? '')) out.code = f.code.trim();
  if (f.priority !== item.priority) out.priority = f.priority;
  if (f.dueDate && f.dueDate !== item.dueDate.slice(0, 10)) out.dueDate = f.dueDate;
  return Object.keys(out).length > 0 ? out : null;
}

function EditForm({ pkg, item, onDone }: { pkg: PbcPackageDetail; item: PbcItemView; onDone: () => void }) {
  const update = useUpdatePbcItem(pkg.id);
  const content = canEditContent(item.status);
  const schedule = canEditSchedule(item.status);
  const [f, setF] = useState({
    title: item.title, description: item.description, section: item.section ?? '', code: item.code ?? '',
    priority: item.priority, dueDate: item.dueDate.slice(0, 10),
  });
  const [error, setError] = useState<string | null>(null);
  const changes = changesOf(item, f);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!changes) return;
    setError(null);
    try {
      await update.mutateAsync({ itemId: item.id, data: changes });
      onDone();
    } catch (err) {
      setError(errorText(err, 'No se pudo guardar el cambio.'));
    }
  };

  return (
    <form onSubmit={(e) => void save(e)} className="space-y-3 rounded-xl border border-gray-200 bg-gray-50 p-3">
      {!content && (
        <p className="text-xs text-gray-600">
          Este requerimiento ya fue entregado: el título, la descripción, la sección y el código no se cambian. La fecha y la prioridad sí.
        </p>
      )}
      <Field label="Título *" htmlFor="ie-title">
        <input id="ie-title" required maxLength={300} disabled={!content} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} className={INPUT_CLS} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Código" htmlFor="ie-code">
          <input id="ie-code" maxLength={20} disabled={!content} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} className={INPUT_CLS} />
        </Field>
        <Field label="Sección" htmlFor="ie-section">
          <input id="ie-section" maxLength={120} disabled={!content} value={f.section} onChange={(e) => setF({ ...f, section: e.target.value })} className={INPUT_CLS} />
        </Field>
      </div>
      <Field label="Descripción" htmlFor="ie-desc">
        <textarea id="ie-desc" rows={3} maxLength={4000} disabled={!content} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} className={`${INPUT_CLS} resize-none`} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Prioridad" htmlFor="ie-prio">
          <select id="ie-prio" disabled={!schedule} value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as PbcItemPriority })} className={INPUT_CLS}>
            {PRIORITIES.map((p) => <option key={p} value={p}>{PBC_PRIORITY_CONFIG[p].label}</option>)}
          </select>
        </Field>
        <Field label="Fecha límite" htmlFor="ie-date">
          <input id="ie-date" type="date" required disabled={!schedule} value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} className={INPUT_CLS} />
        </Field>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} disabled={update.isPending} className={BTN_SECONDARY}>Cancelar</button>
        <button type="submit" disabled={!changes || update.isPending} className={BTN_PRIMARY}>
          {update.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Guardar cambios
        </button>
      </div>
    </form>
  );
}

/**
 * Panel lateral de un requerimiento: qué se pidió, qué entregó el cliente (por ronda, con descarga), su conversación, las acciones del equipo según su
 * estado y su historial. Aceptar, pedir ajustes, «no aplica», reabrir y eliminar los atiende la página (con su diálogo): aquí solo se piden.
 */
export function ItemPanel({
  pkg, item, canWrite, busy, now, onClose, onDecision, onDelete,
}: {
  pkg: PbcPackageDetail;
  item: PbcItemView;
  canWrite: boolean;
  /** Hay una revisión o un borrado en curso: se deshabilitan las acciones (un doble clic no manda dos peticiones). */
  busy: boolean;
  now: Date;
  onClose: () => void;
  onDecision: (decision: PbcReviewDecision, items: PbcItemView[]) => void;
  onDelete: (item: PbcItemView) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const addMessage = useAddPbcItemMessage(pkg.id);
  const events = usePbcEvents(pkg.id, item.id, showHistory);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const panelRef = useRef<HTMLDivElement>(null);

  // Foco al abrir, Escape para cerrar (salvo que haya un diálogo encima: ese se cierra primero) y foco de vuelta al cerrar.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"][aria-modal="true"]')) closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus?.(); };
  }, []);

  // Otro ítem abierto: el formulario y el historial del anterior no se arrastran.
  useEffect(() => { setEditing(false); setShowHistory(false); }, [item.id]);

  const files = filesOfItem(pkg.files, item.id);
  const rounds = groupFilesByRound(files);
  const unsent = files.filter(isUnsentFile);
  const thread = messagesOfItem(pkg.messages, item.id);
  const tone = dueTone(item, now);
  const left = daysLeft(item.dueDate, now);
  const closed = pkg.status === 'ACCEPTED';
  const can = (d: PbcReviewDecision) => canWrite && ALLOWED_FROM[d].includes(item.status);

  return (
    <>
      <div className="fixed inset-0 z-30 bg-black/30" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef} role="dialog" aria-label={`Requerimiento: ${item.title}`} tabIndex={-1}
        className="fixed inset-y-0 right-0 z-40 flex w-full max-w-xl flex-col overflow-y-auto border-l border-gray-200 bg-white shadow-xl focus:outline-none"
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-gray-100 bg-white px-5 py-4">
          <div className="min-w-0">
            <p className="text-xs text-gray-500">
              {item.code ? `${item.code} · ` : ''}{item.section ?? 'Sin sección'}
            </p>
            <h2 className="mt-0.5 break-words text-base font-semibold text-gray-900">{item.title}</h2>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <ItemStatusBadge status={item.status} />
              <PriorityLabel priority={item.priority} />
              <span className="text-xs text-gray-400" aria-hidden="true">·</span>
              <span className={tone === 'overdue' ? 'text-xs font-semibold text-red-600' : tone === 'soon' ? 'text-xs font-semibold text-amber-700' : 'text-xs text-gray-600'}>
                {formatDateUTC(item.dueDate)}{tone === 'closed' ? '' : ` · ${dueSentence(left)}`}
              </span>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar panel" className="rounded p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-800">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-5 px-5 py-4">
          {item.status === 'REJECTED' && item.rejectionReason && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3">
              <p className="text-xs font-semibold text-red-700">Ajustes pedidos al cliente (ronda {item.rejectionCount})</p>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-red-700">{item.rejectionReason}</p>
            </div>
          )}
          {item.status === 'NOT_APPLICABLE' && (
            <div className="rounded-xl border border-gray-200 bg-gray-50 px-4 py-3">
              <p className="text-xs font-semibold text-gray-700">Marcado como «no aplica»</p>
              {item.notApplicableReason && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-gray-700">{item.notApplicableReason}</p>}
            </div>
          )}
          {item.status === 'SUBMITTED' && (
            <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
              El cliente entregó este requerimiento{item.submittedAt ? ` ${formatRelativeTime(item.submittedAt)}` : ''}. Revísalo y acéptalo o pide ajustes.
            </div>
          )}

          {canWrite && (
            <div className="flex flex-wrap gap-2">
              {can('ACCEPT') && (
                <button type="button" onClick={() => onDecision('ACCEPT', [item])} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-emerald-700">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Aceptar
                </button>
              )}
              {can('REJECT') && (
                <button type="button" onClick={() => onDecision('REJECT', [item])} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-sm font-semibold text-red-600 hover:bg-red-50">
                  <XCircle className="h-4 w-4" aria-hidden="true" /> Pedir ajustes
                </button>
              )}
              {can('NOT_APPLICABLE') && (
                <button type="button" onClick={() => onDecision('NOT_APPLICABLE', [item])} disabled={busy} className={BTN_SECONDARY}>
                  <Ban className="h-4 w-4" aria-hidden="true" /> No aplica
                </button>
              )}
              {can('REOPEN') && (
                <button type="button" onClick={() => onDecision('REOPEN', [item])} disabled={busy} className={BTN_SECONDARY}>
                  <RotateCcw className="h-4 w-4" aria-hidden="true" /> Reabrir
                </button>
              )}
              {canEditSchedule(item.status) || canEditContent(item.status) ? (
                <button type="button" onClick={() => setEditing((v) => !v)} className={BTN_SECONDARY} aria-pressed={editing}>
                  <Pencil className="h-4 w-4" aria-hidden="true" /> Editar
                </button>
              ) : null}
              {canDeleteItem(item) && (
                <button type="button" onClick={() => onDelete(item)} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-sm font-semibold text-gray-600 hover:border-red-200 hover:bg-red-50 hover:text-red-600">
                  <Trash2 className="h-4 w-4" aria-hidden="true" /> Eliminar
                </button>
              )}
            </div>
          )}

          {editing && <EditForm pkg={pkg} item={item} onDone={() => setEditing(false)} />}

          {item.description && (
            <section>
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-700">Qué se pidió</h3>
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-700">{item.description}</p>
            </section>
          )}

          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-700">Archivos entregados</h3>
            {rounds.length === 0 ? (
              <p className="text-sm text-gray-500">El cliente todavía no ha entregado archivos de este requerimiento.</p>
            ) : (
              <div className="space-y-3">
                {rounds.map((r) => (
                  <div key={r.round}>
                    <p className="mb-1 text-xs font-medium text-gray-600">{r.label}</p>
                    <ul className="space-y-2 rounded-lg border border-gray-100 bg-gray-50 px-3 py-2">
                      {r.files.map((f) => (
                        <li key={f.id}>
                          <ReceivedFile file={f} />
                          <p className="ml-4 mt-0.5 text-[10px] text-gray-500" title={`Huella SHA-256 del original: ${f.originalSha256 ?? ''}`}>
                            {formatRelativeTime(f.createdAt)}{f.originalSha256 ? ` · huella ${f.originalSha256.slice(0, 12)}…` : ''}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
            {unsent.length > 0 && (
              <p className="mt-2 flex items-start gap-1.5 text-xs text-gray-500">
                <Clock className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                El cliente subió {unsent.length} {unsent.length === 1 ? 'archivo' : 'archivos'} que todavía no entrega; no se muestran hasta que lo haga.
              </p>
            )}
          </section>

          <section>
            <ConversationPanel
              title="Conversación de este requerimiento"
              messages={thread}
              files={pkg.files ?? []}
              canWrite={canWrite && !closed}
              readOnlyNote={closed ? 'El paquete está aceptado: la conversación quedó cerrada.' : 'Tu rol solo permite leer.'}
              placeholder="Escribe un mensaje al cliente sobre este requerimiento… (Enter para enviar)"
              emptyHint="Los motivos de ajustes y de «no aplica» también quedan aquí."
              maxHeight={280}
              onSend={(content) => addMessage.mutateAsync({ itemId: item.id, content })}
            />
          </section>

          <section>
            <button
              type="button" onClick={() => setShowHistory((v) => !v)} aria-expanded={showHistory}
              className={`${BTN_SMALL} mb-2`}
            >
              {showHistory ? 'Ocultar historial' : 'Ver historial'}
            </button>
            {showHistory && (
              <EventsList events={events.data} loading={events.isLoading} error={events.error} onRetry={() => void events.refetch()} />
            )}
          </section>
        </div>
      </div>
    </>
  );
}
