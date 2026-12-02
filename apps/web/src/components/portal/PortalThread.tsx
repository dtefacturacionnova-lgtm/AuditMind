'use client';

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Paperclip, Send, FileText } from 'lucide-react';
import type { PortalFile, PortalMessage } from '@/lib/portal-api';
import { MESSAGE_MAX, filesOfMsg } from '@/lib/portal/package';
import { formatBytes } from '@/lib/signature/helpers';
import { formatRelativeTime } from '@/lib/utils';
import { PORTAL_TEXTAREA, PlainText } from './shared';

/** Archivos entregados que cuelgan de un mensaje: nombre y tamaño, como texto. El auditado no necesita descargarlos (ya los tiene); el equipo sí, desde su panel. */
export function BubbleFiles({ files, tone }: { files: Pick<PortalFile, 'id' | 'originalName' | 'sizeBytes'>[]; tone: 'panel' | 'accent' }) {
  if (files.length === 0) return null;
  const text = tone === 'accent' ? 'text-nc-on-accent' : 'text-nc-muted';
  return (
    <div className={`mt-2 space-y-1 border-t pt-2 ${tone === 'accent' ? 'border-nc-accent' : 'border-nc-line'}`}>
      {files.map((f) => (
        <div key={f.id} className={`flex items-center gap-1.5 text-xs ${text}`}>
          <Paperclip className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span className="truncate">{f.originalName}</span>
          <span className="shrink-0 opacity-80">· {formatBytes(f.sizeBytes)}</span>
        </div>
      ))}
    </div>
  );
}

/** Nombres escritos a mano antes de que el portal subiera archivos de verdad: solo texto, jamás enlaces. */
function LegacyNames({ names, tone }: { names: string[] | undefined; tone: 'panel' | 'accent' }) {
  if (!Array.isArray(names) || names.length === 0) return null;
  return (
    <div className={`mt-2 space-y-1 border-t pt-2 ${tone === 'accent' ? 'border-nc-accent text-nc-on-accent' : 'border-nc-line text-nc-muted'}`}>
      {names.map((n, i) => (
        <div key={i} className="flex items-center gap-1.5 text-xs">
          <Paperclip className="w-3 h-3" aria-hidden="true" />
          <span className="break-all">{String(n)}</span>
        </div>
      ))}
    </div>
  );
}

export function MessageBubble({ msg, files }: { msg: PortalMessage; files: PortalFile[] }) {
  if (msg.isAuditor) {
    return (
      <div className="flex justify-start gap-3">
        <div className="w-7 h-7 rounded-full bg-nc-accent flex items-center justify-center text-nc-on-accent text-xs font-bold shrink-0 mt-0.5" aria-hidden="true">A</div>
        <div className="max-w-[78%]">
          <p className="text-[10px] text-nc-muted mb-1">Equipo auditor</p>
          <div className="bg-nc-panel border border-nc-line rounded-nc rounded-tl-sm px-4 py-2.5">
            <PlainText className="text-sm text-nc-text leading-relaxed">{msg.content}</PlainText>
            <BubbleFiles files={files} tone="panel" />
            <LegacyNames names={msg.attachmentUrls} tone="panel" />
          </div>
          <p className="text-[10px] text-nc-muted mt-1">{formatRelativeTime(msg.createdAt)}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex justify-end gap-3">
      <div className="max-w-[78%]">
        <p className="text-[10px] text-nc-muted mb-1 text-right">Tú</p>
        <div className="bg-nc-accent text-nc-on-accent rounded-nc rounded-tr-sm px-4 py-2.5">
          <PlainText className="text-sm leading-relaxed">{msg.content}</PlainText>
          <BubbleFiles files={files} tone="accent" />
          <LegacyNames names={msg.attachmentUrls} tone="accent" />
        </div>
        <p className="text-[10px] text-nc-muted mt-1 text-right">{formatRelativeTime(msg.createdAt)}</p>
      </div>
      <div className="w-7 h-7 rounded-full bg-nc-line flex items-center justify-center text-nc-muted text-xs font-bold shrink-0 mt-0.5" aria-hidden="true">U</div>
    </div>
  );
}

/** Lista de mensajes. `scroll` baja al último SOLO cuando llega uno nuevo (no al abrir la página: no debe mover la pantalla). */
export function MessageList({ messages, files, scroll, maxHeight = 480, children }: {
  messages: PortalMessage[]; files: PortalFile[]; scroll?: boolean; maxHeight?: number; children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const seen = useRef<number | null>(null);
  useEffect(() => {
    if (scroll && box.current && seen.current !== null && messages.length > seen.current) box.current.scrollTop = box.current.scrollHeight;
    seen.current = messages.length;
  }, [scroll, messages.length]);
  return (
    <div ref={box} className="space-y-4 overflow-y-auto" style={{ maxHeight }}>
      {messages.map((m) => <MessageBubble key={m.id} msg={m} files={filesOfMsg(files, m.id)} />)}
      {children}
    </div>
  );
}

export function EmptyThread({ hint }: { hint: string }) {
  return (
    <div className="py-8 text-center">
      <FileText className="w-8 h-8 text-nc-line-strong mx-auto mb-2" aria-hidden="true" />
      <p className="text-sm text-nc-muted">No hay mensajes aún</p>
      <p className="text-xs text-nc-muted mt-1">{hint}</p>
    </div>
  );
}

/** Caja para escribir y enviar. `onAttach` (solo en la conversación general) agrega el clip. Enter envía; Shift+Enter, nueva línea. */
export function Composer({ value, onChange, onSend, disabled, sending, placeholder, label, rows = 2, attach }: {
  value: string; onChange: (v: string) => void; onSend: () => void; disabled?: boolean; sending?: boolean; placeholder: string; label: string; rows?: number;
  attach?: { onClick: () => void; hint: string };
}) {
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onSend(); }
  };
  return (
    <div className="flex gap-2 items-end">
      <div className="flex-1 border border-nc-line rounded-nc overflow-hidden focus-within:ring-2 focus-within:ring-nc-accent">
        <textarea
          rows={rows} value={value} maxLength={MESSAGE_MAX} aria-label={label} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown}
          placeholder={placeholder} className={`${PORTAL_TEXTAREA} !border-0 !ring-0 focus:!ring-0`}
        />
        {attach && (
          <div className="flex items-center gap-1 px-3 py-1.5 border-t border-nc-line bg-nc-bg">
            <button type="button" onClick={attach.onClick} title="Adjuntar archivo" aria-label="Adjuntar archivo" className="p-1 text-nc-muted hover:text-nc-accent transition-colors">
              <Paperclip className="w-4 h-4" aria-hidden="true" />
            </button>
            <span className="flex-1 text-xs text-nc-muted">{attach.hint}</span>
          </div>
        )}
      </div>
      <button
        type="button" onClick={onSend} disabled={disabled || sending || !value.trim()} aria-label="Enviar mensaje"
        className="p-3 bg-nc-accent text-nc-on-accent rounded-nc hover:bg-nc-accent-hover disabled:opacity-40 transition-colors shrink-0"
      >
        <Send className="w-4 h-4" aria-hidden="true" />
      </button>
    </div>
  );
}
