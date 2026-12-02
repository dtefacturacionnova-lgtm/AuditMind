'use client';

import { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Info } from 'lucide-react';
import type { PortalFile, PortalItem, PortalMessage, PortalPackageStatus } from '@/lib/portal-api';
import {
  ITEM_STATUS, MESSAGE_MAX, NOTE_MAX, PRIORITY_LABEL, daysLeft, deliverProblem, dueSentence, filesOfItem, isFinal, isLate, messagesOfItem, pendingFilesOfItem, plural,
} from '@/lib/portal/package';
import type { QueueEntry } from '@/lib/portal/upload-queue';
import { formatDateUTC } from '@/lib/utils';
import { Alert, primaryButton } from '@/components/signature/ui';
import { ItemFiles, PortalDropZone } from './PortalFiles';
import { PortalDialog } from './PortalDialog';
import { Composer, EmptyThread, MessageList } from './PortalThread';
import { Badge, PORTAL_TEXTAREA, PlainText, StatusIcon } from './shared';

export interface PortalItemCardProps {
  item: PortalItem;
  now: Date;
  packageStatus: PortalPackageStatus;
  files: PortalFile[];
  messages: PortalMessage[];
  /** Archivos de este requerimiento que están en la cola de subidas (en curso o con error). */
  entries: QueueEntry[];
  open: boolean;
  onToggle: () => void;
  note: string;
  onNote: (v: string) => void;
  msg: string;
  onMsg: (v: string) => void;
  error: string | null;
  onAddFiles: (files: File[]) => void;
  onRemoveFile: (id: string) => void;
  onRemoveEntry: (key: string) => void;
  onRetryEntry: (key: string) => void;
  /** Entrega; devuelve un mensaje de error o null si salió bien. */
  onDeliver: (note: string) => Promise<string | null>;
  onSendMessage: (content: string) => Promise<void>;
  sendingMessage: boolean;
}

/** Un requerimiento del paquete. Cerrado se ve el estado y la fecha; abierto, todo lo necesario para cumplirlo sin salir de la tarjeta. */
export function PortalItemCard(p: PortalItemCardProps) {
  const { item, now } = p;
  const [confirming, setConfirming] = useState(false);
  const [delivering, setDelivering] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const st = ITEM_STATUS[item.status];
  const left = daysLeft(item.dueDate, now);
  const late = isLate(item, now);
  const locked = p.packageStatus === 'ACCEPTED';
  const closed = isFinal(item.status);
  const readOnly = locked || closed;

  const pending = pendingFilesOfItem(p.files, item.id);
  const uploading = p.entries.filter((e) => e.status !== 'error').length;
  const problem = deliverProblem({ packageStatus: p.packageStatus, item, pendingCount: pending.length, uploadingCount: uploading, note: p.note });
  const thread = messagesOfItem(p.messages, item.id);
  const delivered = filesOfItem(p.files, item.id).filter((f) => f.submitted).length;
  const bodyId = `portal-item-${item.id}`;

  const confirmDeliver = async () => {
    setDelivering(true);
    setDialogError(null);
    const err = await p.onDeliver(p.note);
    setDelivering(false);
    if (err) { setDialogError(err); return; }
    setConfirming(false);
  };

  return (
    <li className="rounded-nc border border-nc-line bg-nc-panel">
      <button
        type="button" onClick={p.onToggle} aria-expanded={p.open} aria-controls={bodyId}
        className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-nc-hover transition-colors"
      >
        <StatusIcon status={item.status} className="mt-0.5 h-5 w-5" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold leading-snug text-nc-text break-words">
            {item.code && <span className="mr-2 font-nc-mono text-xs font-medium text-nc-muted">{item.code}</span>}
            {item.title}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-nc-muted">
            <span className={late ? 'font-semibold text-nc-danger' : ''}>
              {closed ? `Fecha límite: ${formatDateUTC(item.dueDate)}` : `${dueSentence(left)} · ${formatDateUTC(item.dueDate)}`}
            </span>
            <span>{PRIORITY_LABEL[item.priority]}</span>
            {delivered > 0 && <span>{plural(delivered, 'archivo entregado', 'archivos entregados')}</span>}
            {thread.length > 0 && <span>{plural(thread.length, 'mensaje', 'mensajes')}</span>}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <Badge tone={st.tone}>{st.label}</Badge>
          {late && item.status !== 'OVERDUE' && <Badge tone="danger">Vencido</Badge>}
        </span>
        {p.open ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-nc-muted" aria-hidden="true" /> : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-nc-muted" aria-hidden="true" />}
      </button>

      {p.open && (
        <div id={bodyId} className="space-y-4 border-t border-nc-line px-4 py-4">
          {p.error && <Alert tone="red">{p.error}</Alert>}

          {item.description && <PlainText className="text-sm leading-relaxed text-nc-muted">{item.description}</PlainText>}

          {item.status === 'REJECTED' && (
            <Alert tone="red">
              <p className="font-semibold">El equipo pidió ajustes en este requerimiento</p>
              {item.rejectionReason && <PlainText className="mt-1 text-sm">{item.rejectionReason}</PlainText>}
              <p className="mt-1 text-xs text-nc-muted">Corrige lo indicado, sube lo que falte y vuelve a entregarlo. Lo que ya entregaste se conserva.</p>
            </Alert>
          )}
          {item.status === 'NOT_APPLICABLE' && (
            <Alert tone="gray">
              <p className="font-semibold">El equipo indicó que este requerimiento no aplica</p>
              {item.notApplicableReason && <PlainText className="mt-1 text-sm">{item.notApplicableReason}</PlainText>}
            </Alert>
          )}
          {item.status === 'ACCEPTED' && (
            <p className="flex items-center gap-1.5 text-xs text-nc-success"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Aceptado por el equipo auditor. No se requieren acciones adicionales.</p>
          )}
          {item.status === 'SUBMITTED' && !locked && (
            <p className="flex items-center gap-1.5 text-xs text-nc-muted"><Info className="h-3.5 w-3.5" aria-hidden="true" /> Entregado; el equipo auditor lo está revisando. Si olvidaste algo, puedes agregar archivos y volver a entregar.</p>
          )}

          {!readOnly && (
            <PortalDropZone inputId={`${bodyId}-file`} onFiles={p.onAddFiles} />
          )}

          <ItemFiles
            item={item} files={p.files} entries={p.entries} readOnly={readOnly}
            onRemoveFile={p.onRemoveFile} onRemoveEntry={p.onRemoveEntry} onRetryEntry={p.onRetryEntry}
          />

          {!readOnly && (
            <div className="space-y-2">
              <label htmlFor={`${bodyId}-note`} className="block text-xs font-medium text-nc-muted">
                Nota para el equipo (opcional si subes archivos; obligatoria si no)
              </label>
              <textarea
                id={`${bodyId}-note`} rows={2} value={p.note} maxLength={NOTE_MAX} onChange={(e) => p.onNote(e.target.value)}
                placeholder="Agrega comentarios sobre lo que entregas…" className={PORTAL_TEXTAREA}
              />
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={() => { setDialogError(null); setConfirming(true); }} disabled={!!problem} className={primaryButton}>
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {item.status === 'SUBMITTED' ? 'Agregar a la entrega' : 'Entregar este requerimiento'}
                </button>
                {problem && <p className="text-xs text-nc-muted">{problem}</p>}
              </div>
            </div>
          )}

          {(thread.length > 0 || !readOnly) && (
            <div className="rounded-nc border border-nc-line">
              <p className="border-b border-nc-line px-3 py-2 text-xs font-semibold text-nc-text">Conversación de este requerimiento</p>
              <div className="space-y-3 p-3">
                {thread.length === 0
                  ? <EmptyThread hint="Si tienes dudas sobre este requerimiento, escríbelas aquí." />
                  : <MessageList messages={thread} files={p.files} maxHeight={320} />}
                {!readOnly && (
                  <Composer
                    value={p.msg} onChange={p.onMsg} sending={p.sendingMessage} label={`Mensaje sobre «${item.title}»`}
                    placeholder={`Escribe tu mensaje… (hasta ${MESSAGE_MAX} caracteres)`} onSend={() => void p.onSendMessage(p.msg.trim())}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {confirming && (
        <PortalDialog
          title="¿Entregar este requerimiento?" confirmLabel="Sí, entregar" busyLabel="Entregando…" busy={delivering}
          error={dialogError} onConfirm={() => void confirmDeliver()} onCancel={() => setConfirming(false)}
        >
          <p className="break-words font-medium">{item.title}</p>
          <p className="text-nc-muted">
            Vas a entregar {pending.length > 0 ? plural(pending.length, 'archivo', 'archivos') : 'solo una nota'}. El equipo auditor recibirá un aviso para revisarlo.
            Los archivos entregados no se pueden quitar; si necesitas corregir algo, podrás agregar más archivos o escribirle al equipo.
          </p>
        </PortalDialog>
      )}
    </li>
  );
}
