'use client';

import { useRef, useState } from 'react';
import { AlertTriangle, Clock, FileText, Paperclip, RotateCw, UploadCloud, X } from 'lucide-react';
import type { PortalFile, PortalItem } from '@/lib/portal-api';
import { PORTAL_FILE_ACCEPT, PORTAL_FILE_RULE } from '@/lib/portal/files';
import { deliveryRounds, fileStateLabel, pendingFilesOfItem } from '@/lib/portal/package';
import type { QueueEntry } from '@/lib/portal/upload-queue';
import { formatBytes } from '@/lib/signature/helpers';
import { formatDate } from '@/lib/utils';
import { secondaryButton } from '@/components/signature/ui';

// ─── Zona para arrastrar y soltar (o elegir) varios archivos ──────────────────
export function PortalDropZone({ onFiles, disabled, inputId, buttonLabel = 'Subir archivo' }: {
  onFiles: (files: File[]) => void; disabled?: boolean; inputId: string; buttonLabel?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const pick = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (files.length > 0) onFiles(files);
  };

  return (
    <div
      onDragOver={(e) => { if (disabled) return; e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (!disabled) pick(e.dataTransfer.files); }}
      className={`rounded-nc border-2 border-dashed p-4 text-center transition-colors ${over ? 'border-nc-accent bg-nc-hover' : 'border-nc-line'} ${disabled ? 'opacity-60' : ''}`}
    >
      <UploadCloud className="mx-auto mb-2 h-6 w-6 text-nc-muted" aria-hidden="true" />
      <p className="text-xs text-nc-muted">Arrastra aquí tus archivos o</p>
      <button type="button" disabled={disabled} onClick={() => ref.current?.click()} className={`${secondaryButton} mt-2 !px-4 !py-2`}>
        <Paperclip className="h-4 w-4" aria-hidden="true" /> {buttonLabel}
      </button>
      <input
        ref={ref} id={inputId} type="file" multiple accept={PORTAL_FILE_ACCEPT} className="hidden" aria-label={buttonLabel}
        onChange={(e) => { pick(e.target.files); e.target.value = ''; }}
      />
      <p className="mt-2 text-[11px] text-nc-muted">{PORTAL_FILE_RULE}</p>
    </div>
  );
}

// ─── Una fila de archivo ──────────────────────────────────────────────────────
export function FileRow({ name, size, state, tone = 'muted', spinner, onRemove, onRetry }: {
  name: string; size?: number; state: string; tone?: 'muted' | 'danger' | 'success' | 'accent'; spinner?: boolean; onRemove?: () => void; onRetry?: () => void;
}) {
  const color = tone === 'danger' ? 'text-nc-danger' : tone === 'success' ? 'text-nc-success' : tone === 'accent' ? 'text-nc-accent' : 'text-nc-muted';
  return (
    <li className="flex items-start gap-2 rounded-nc border border-nc-line bg-nc-panel px-3 py-2 text-xs">
      <span className="mt-0.5 shrink-0" aria-hidden="true">
        {spinner ? <span className="block h-3.5 w-3.5 animate-spin rounded-full border-2 border-nc-accent border-t-transparent" />
          : tone === 'danger' ? <AlertTriangle className="h-3.5 w-3.5 text-nc-danger" /> : <FileText className="h-3.5 w-3.5 text-nc-muted" />}
      </span>
      <div className="min-w-0 flex-1">
        {/* El nombre es del auditado: se pinta como texto, nunca como enlace. */}
        <p className="break-all font-medium text-nc-text">{name}{size !== undefined && <span className="ml-1.5 font-normal text-nc-muted">· {formatBytes(size)}</span>}</p>
        <p className={`mt-0.5 ${color}`} role={tone === 'danger' ? 'alert' : undefined}>{state}</p>
      </div>
      {onRetry && (
        <button type="button" onClick={onRetry} className="flex shrink-0 items-center gap-1 text-nc-accent hover:underline">
          <RotateCw className="h-3 w-3" aria-hidden="true" /> Reintentar
        </button>
      )}
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`Quitar ${name}`} className="shrink-0 text-nc-muted transition-colors hover:text-nc-danger">
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </li>
  );
}

/** Texto del estado de un archivo que está en la cola de subidas. */
function queueState(e: QueueEntry): { text: string; tone: 'muted' | 'danger' | 'accent'; spinner?: boolean } {
  switch (e.status) {
    case 'queued': return { text: 'En cola…', tone: 'muted' };
    case 'uploading': return { text: 'Revisando seguridad…', tone: 'accent', spinner: true };
    case 'waiting': return { text: 'El servidor pidió esperar un momento; se reintenta solo…', tone: 'muted' };
    case 'error': return { text: `Error: ${e.error ?? 'No se pudo subir el archivo.'}`, tone: 'danger' };
  }
}

/** Lo que se está subiendo o falló, de un requerimiento (o de la conversación general). */
export function QueueRows({ entries, onRemove, onRetry }: { entries: QueueEntry[]; onRemove: (key: string) => void; onRetry: (key: string) => void }) {
  return (
    <>
      {entries.map((e) => {
        const s = queueState(e);
        return (
          <FileRow
            key={e.key} name={e.name} size={e.size} state={s.text} tone={s.tone} spinner={s.spinner}
            onRemove={e.status === 'error' || e.status === 'queued' ? () => onRemove(e.key) : undefined}
            onRetry={e.status === 'error' && !e.local ? () => onRetry(e.key) : undefined}
          />
        );
      })}
    </>
  );
}

/** Archivos de un requerimiento: lo pendiente de entregar (con quitar), lo que se está subiendo y lo ya entregado por rondas. */
export function ItemFiles({ item, files, entries, readOnly, onRemoveFile, onRemoveEntry, onRetryEntry }: {
  item: PortalItem; files: PortalFile[]; entries: QueueEntry[]; readOnly: boolean;
  onRemoveFile: (id: string) => void; onRemoveEntry: (key: string) => void; onRetryEntry: (key: string) => void;
}) {
  const pending = pendingFilesOfItem(files, item.id);
  const rounds = deliveryRounds(files, item.id);
  if (pending.length === 0 && entries.length === 0 && rounds.length === 0) return null;
  return (
    <div className="space-y-3">
      {(pending.length > 0 || entries.length > 0) && (
        <div>
          <p className="mb-1.5 text-xs font-medium text-nc-muted">Por entregar</p>
          <ul className="space-y-1.5">
            {pending.map((f) => (
              <FileRow key={f.id} name={f.originalName} size={f.sizeBytes} state={fileStateLabel(f, item)} tone="success" onRemove={readOnly ? undefined : () => onRemoveFile(f.id)} />
            ))}
            <QueueRows entries={entries} onRemove={onRemoveEntry} onRetry={onRetryEntry} />
          </ul>
        </div>
      )}
      {rounds.map((r) => (
        <div key={r.round}>
          <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-nc-muted"><Clock className="h-3 w-3" aria-hidden="true" /> {r.label}</p>
          <ul className="space-y-1.5">
            {r.files.map((f) => (
              <FileRow key={f.id} name={f.originalName} size={f.sizeBytes} state={`${fileStateLabel(f, item)} · ${formatDate(f.createdAt)}`} tone={item.status === 'ACCEPTED' && f.round >= item.rejectionCount ? 'success' : 'muted'} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
