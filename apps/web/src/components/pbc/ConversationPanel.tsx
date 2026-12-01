'use client';

import { useEffect, useRef, useState } from 'react';
import { Paperclip, Send, User } from 'lucide-react';
import { formatRelativeTime } from '@/lib/utils';
import { errorText } from '@/lib/pbc/items';
import { filesOfMessage } from '@/lib/portal/files';
import type { PbcFileInfo, PbcMessage } from '@/hooks/usePbc';
import { ReceivedFile } from './ReceivedFile';

/**
 * Un mensaje del hilo. TODO lo que escribe el cliente (texto, nombres de archivo) se pinta como texto: nunca HTML ni enlaces clicables.
 * `attachmentUrls` son solo nombres de envíos anteriores al portal con archivos reales.
 */
export function MessageBubble({ msg, files }: { msg: PbcMessage; files: PbcFileInfo[] }) {
  const mine = msg.isAuditor;
  return (
    <div className={mine ? 'flex justify-end' : 'flex justify-start'}>
      <div className="max-w-[85%]">
        <div className={mine
          ? 'rounded-2xl rounded-br-sm bg-blue-600 px-4 py-2.5 text-white shadow-sm'
          : 'rounded-2xl rounded-bl-sm border border-gray-200 bg-white px-4 py-2.5 text-gray-800 shadow-sm'}
        >
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{msg.content}</p>
          {files.length > 0 && <div className="mt-2 space-y-1">{files.map((f) => <ReceivedFile key={f.id} file={f} light={mine} />)}</div>}
          {Array.isArray(msg.attachmentUrls) && msg.attachmentUrls.length > 0 && (
            <div className="mt-2 space-y-1">
              {msg.attachmentUrls.map((url, i) => (
                <div key={i} className={mine ? 'flex items-center gap-1.5 text-xs text-nc-on-accent/80' : 'flex items-center gap-1.5 text-xs text-gray-500'}>
                  <Paperclip className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="break-all">{url}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <p className={mine ? 'mt-1 text-right text-[10px] text-gray-500' : 'mt-1 text-[10px] text-gray-500'}>
          {msg.senderName} · {formatRelativeTime(msg.createdAt)}
        </p>
      </div>
    </div>
  );
}

/**
 * Hilo de mensajes con su caja de escritura: sirve para la conversación general del paquete y para la de cada ítem.
 * `onSend` devuelve una promesa; si falla, el mensaje del servidor se muestra y el texto escrito NO se pierde.
 */
export function ConversationPanel({
  title, messages, files, onSend, canWrite, readOnlyNote, placeholder, emptyHint, maxHeight = 360,
}: {
  title?: string;
  messages: PbcMessage[];
  /** Archivos del paquete: se cuelgan de su mensaje (`messageId`). */
  files: PbcFileInfo[];
  onSend: (content: string) => Promise<unknown>;
  canWrite: boolean;
  /** Texto cuando no se puede escribir (paquete aceptado, rol de solo lectura). */
  readOnlyNote?: string;
  placeholder: string;
  emptyHint: string;
  maxHeight?: number;
}) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length]);

  const send = async () => {
    const content = text.trim();
    if (!content || sending) return;
    setSending(true);
    setError(null);
    try {
      await onSend(content);
      setText('');
    } catch (e) {
      setError(errorText(e, 'No se pudo enviar el mensaje.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col rounded-xl border border-gray-200 bg-white">
      <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
        <p className="text-sm font-medium text-gray-700">{title ?? 'Conversación'}</p>
        <span className="text-xs text-gray-500">{messages.length} mensaje{messages.length !== 1 ? 's' : ''}</span>
      </div>

      <div className="space-y-4 overflow-y-auto p-4" style={{ maxHeight }}>
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-center">
            <User className="mb-2 h-8 w-8 text-gray-300" aria-hidden="true" />
            <p className="text-sm text-gray-500">No hay mensajes aún</p>
            <p className="mt-1 text-xs text-gray-400">{emptyHint}</p>
          </div>
        ) : (
          messages.map((m) => <MessageBubble key={m.id} msg={m} files={filesOfMessage(files, m.id)} />)
        )}
        <div ref={endRef} />
      </div>

      {canWrite ? (
        <div className="border-t border-gray-100 p-3">
          <div className="flex gap-2">
            <textarea
              rows={2}
              value={text}
              maxLength={5000}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              aria-label={placeholder}
              placeholder={placeholder}
              className="flex-1 resize-none rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <button
              type="button"
              onClick={() => void send()}
              disabled={!text.trim() || sending}
              aria-label="Enviar mensaje"
              className="rounded-lg bg-blue-600 px-3 py-2 text-white transition-colors hover:bg-blue-700 disabled:opacity-40"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          {error && <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
        </div>
      ) : readOnlyNote ? (
        <p className="border-t border-gray-100 px-4 py-3 text-xs text-gray-500">{readOnlyNote}</p>
      ) : null}
    </div>
  );
}
