'use client';

import { useState, useRef, useEffect, useReducer, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Link as LinkIcon } from 'lucide-react';
import {
  PORTAL_KEY, usePortalPackage, usePortalDeliver, usePortalDone, usePortalItemMessage, usePortalMessage, usePortalRemoveFile,
} from '@/hooks/usePortalPackage';
import { usePortalUploadQueue } from '@/hooks/usePortalUploadQueue';
import { captureFragmentToken, type FragmentToken } from '@/lib/fragment-token';
import { PortalApiError, portalApi, type PortalItem } from '@/lib/portal-api';
import { classifyApiError, reducer as stageReducer, type PortalStage } from '@/lib/portal/flow';
import { PORTAL_FILE_ACCEPT, PORTAL_FILE_RULE } from '@/lib/portal/files';
import { pendingFilesOfItem,
  awaitingItems, canShowDone, classifyOperationError, defaultTab, generalFiles, generalMessages, pendingGeneralFiles,
  type PortalTab,
} from '@/lib/portal/package';
import { PortalCodeStep } from '@/components/portal/PortalCodeStep';
import { PortalDoneButton } from '@/components/portal/PortalDoneButton';
import { FileRow, QueueRows } from '@/components/portal/PortalFiles';
import { PortalItemCard } from '@/components/portal/PortalItemCard';
import { PortalItemList } from '@/components/portal/PortalItemList';
import { PortalBanners, PortalPackageHeader } from '@/components/portal/PortalPackageHeader';
import { BubbleFiles, Composer, EmptyThread, MessageList } from '@/components/portal/PortalThread';
import { Alert } from '@/components/signature/ui';

// ─── Pantalla de problema con el enlace ───────────────────────────────────────
function LinkProblem({ icon, title, children, onRetry }: { icon: React.ReactNode; title: string; children: React.ReactNode; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center py-24 gap-4 text-center" role="alert">
      {icon}
      <h2 className="text-lg font-semibold text-nc-text">{title}</h2>
      <p className="text-nc-muted text-sm max-w-sm">{children}</p>
      {onRetry && (
        <button onClick={onRetry} className="px-4 py-2 text-sm bg-nc-accent text-nc-on-accent rounded-nc hover:bg-nc-accent-hover">Reintentar</button>
      )}
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────
/**
 * El token del enlace llega en el FRAGMENTO de la URL (`/portal#<token>`): no viaja al servidor ni a los logs. Se lee una
 * vez, se borra de la barra de direcciones y vive solo en memoria (recargar la página lo pierde: hay que abrir de nuevo
 * el enlace que te enviaron).
 */
export default function PortalPage() {
  const [captured, setCaptured] = useState<FragmentToken | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return; // React StrictMode ejecuta el efecto dos veces en desarrollo
    started.current = true;
    setCaptured(captureFragmentToken());
  }, []);

  if (!captured) return null;
  if (captured.kind === 'missing') {
    return (
      <LinkProblem icon={<LinkIcon className="w-12 h-12 text-nc-warning" />} title="Abre el enlace completo que te enviaron">
        Esta página necesita el enlace completo. Si recargaste la página o copiaste solo una parte de la dirección, vuelve a abrir el enlace original o pide uno nuevo al equipo auditor.
      </LinkProblem>
    );
  }
  if (captured.kind === 'malformed') {
    return (
      <LinkProblem icon={<AlertTriangle className="w-12 h-12 text-nc-danger" />} title="Enlace inválido">
        Este enlace no es válido. Pide uno nuevo al equipo auditor.
      </LinkProblem>
    );
  }
  return <PortalGate token={captured.token} />;
}

// ─── Borradores: viven POR ENCIMA de la parte protegida, para no perderse si la sesión vence ───────────────────────
interface PortalDrafts {
  /** Mensaje de la conversación general. */
  msgText: string;
  /** Nota de entrega y mensaje de cada requerimiento, por id. */
  itemNotes: Record<string, string>;
  itemMsgs: Record<string, string>;
  /** Nota de «Terminé este paquete». */
  doneNote: string;
  /** Pestaña elegida (null = la de por defecto) y requerimientos abiertos (null = por defecto: abierto si solo hay uno). */
  tab: PortalTab | null;
  open: string[] | null;
}
const EMPTY_DRAFTS: PortalDrafts = { msgText: '', itemNotes: {}, itemMsgs: {}, doneNote: '', tab: null, open: null };

// ─── Puerta: el enlace solo abre la portada; el contenido exige el código que llega al correo registrado ─────────────
/**
 * Tener el enlace NO basta (el historial del navegador de un equipo compartido guarda la URL con el token): hace falta el
 * código de 6 dígitos del correo y la sesión de 30 minutos que abre (docs/portal-pbc-codigo-por-correo.md). La sesión vive
 * solo en memoria; al vencer se vuelve a pedir el código y lo escrito se conserva. También se conserva la COLA DE SUBIDAS:
 * vive aquí, por encima de la parte protegida, y sigue sola con los mismos archivos cuando vuelve la sesión.
 */
function PortalGate({ token }: { token: string }) {
  const [stage, dispatch] = useReducer(stageReducer, { kind: 'loading' } as PortalStage);
  const [busy, setBusy] = useState(false);
  const [resendAt, setResendAt] = useState<number | null>(null);
  const [drafts, setDrafts] = useState<PortalDrafts>(EMPTY_DRAFTS);
  const qc = useQueryClient();

  const loadCover = useCallback(async () => {
    try {
      dispatch({ type: 'COVER_LOADED', cover: await portalApi.cover(token) });
    } catch (e) {
      const a = classifyApiError(e, 'load');
      dispatch({ type: 'TERMINAL', stage: a.action === 'terminal' ? a.stage : { kind: 'unavailable', message: (e as Error).message } });
    }
  }, [token]);

  useEffect(() => { void loadCover(); }, [loadCover]);

  const expireSession = useCallback(() => {
    qc.removeQueries({ queryKey: PORTAL_KEY }); // la solicitud no se queda en la caché de la página
    setResendAt(null);
    dispatch({ type: 'SESSION_EXPIRED' });
  }, [qc]);

  const onTerminal = useCallback((reason: 'invalid' | 'expired') => dispatch({ type: 'TERMINAL', stage: { kind: reason } }), []);

  const sessionToken = stage.kind === 'portal' ? stage.sessionToken : null;
  const queue = usePortalUploadQueue(token, sessionToken, { onSessionExpired: expireSession, onTerminal });

  // La sesión vence a los 30 min SIN extenderse: un temporizador devuelve la página al paso del código.
  const sessionExpiresAt = stage.kind === 'portal' ? stage.sessionExpiresAt : null;
  useEffect(() => {
    if (!sessionExpiresAt) return;
    const id = setTimeout(expireSession, Math.max(0, new Date(sessionExpiresAt).getTime() - Date.now()));
    return () => clearTimeout(id);
  }, [sessionExpiresAt, expireSession]);

  const handleCodeError = (e: unknown) => {
    const a = classifyApiError(e, 'code');
    if (a.action === 'terminal') dispatch({ type: 'TERMINAL', stage: a.stage });
    else if (a.action === 'locked') dispatch({ type: 'CODE_ERROR', message: a.message, locked: true, permanent: a.permanent });
    else if (a.action === 'wait') { setResendAt(Date.now() + a.seconds * 1000); dispatch({ type: 'CODE_ERROR', message: a.message }); }
    else if (a.action === 'inline') dispatch({ type: 'CODE_ERROR', message: a.message });
  };

  const sendCode = async () => {
    setBusy(true);
    try {
      const r = await portalApi.sendOtp(token);
      dispatch({ type: 'OTP_SENT', maskedEmail: r.maskedEmail });
      setResendAt(Date.now() + r.resendInSeconds * 1000);
    } catch (e) { handleCodeError(e); } finally { setBusy(false); }
  };

  const verifyCode = async (code: string) => {
    setBusy(true);
    try {
      const v = await portalApi.verifyOtp(token, code);
      dispatch({ type: 'VERIFIED', sessionToken: v.sessionToken, sessionExpiresAt: v.sessionExpiresAt });
    } catch (e) { handleCodeError(e); } finally { setBusy(false); }
  };

  switch (stage.kind) {
    case 'loading':
      return (
        <div className="flex flex-col items-center justify-center py-24 gap-4">
          <div className="w-10 h-10 border-2 border-nc-accent border-t-transparent rounded-full animate-spin" />
          <p className="text-nc-muted text-sm">Abriendo el enlace…</p>
        </div>
      );
    case 'invalid':
      return (
        <LinkProblem icon={<AlertTriangle className="w-12 h-12 text-nc-danger" />} title="Enlace inválido o reemplazado">
          Este enlace no es válido o fue reemplazado por uno más reciente. Revisa el último mensaje que recibiste o contacta al equipo auditor.
        </LinkProblem>
      );
    case 'expired':
      return (
        <LinkProblem icon={<AlertTriangle className="w-12 h-12 text-nc-danger" />} title="Este enlace venció">
          El plazo de este enlace terminó. Contacta al equipo auditor para obtener uno nuevo.
        </LinkProblem>
      );
    case 'unavailable':
      return (
        <LinkProblem icon={<AlertTriangle className="w-12 h-12 text-nc-warning" />} title="No pudimos abrir la solicitud"
          onRetry={() => { dispatch({ type: 'RESTART' }); void loadCover(); }}>
          {stage.message || 'Inténtalo de nuevo en un momento.'}
        </LinkProblem>
      );
    case 'code': {
      // Si había archivos subiéndose cuando venció la sesión, se dice que seguirán solos.
      const keepsUploading = queue.entries.some((e) => e.status !== 'error');
      const notice = stage.notice && keepsUploading ? `${stage.notice} Los archivos que faltaban por subir seguirán solos al verificar.` : stage.notice;
      return (
        <PortalCodeStep
          orgName={stage.cover.orgName} maskedEmail={stage.cover.maskedEmail} sent={stage.sent} error={stage.error} notice={notice}
          locked={stage.locked} permanent={stage.permanent} busy={busy} resendAt={resendAt} onSend={() => void sendCode()} onVerify={(c) => void verifyCode(c)}
        />
      );
    }
    case 'portal':
      return (
        <PortalContent
          token={token} session={stage.sessionToken} onSessionExpired={expireSession}
          drafts={drafts} update={(fn) => setDrafts(fn)} queue={queue}
        />
      );
  }
}

function PortalContent({ token, session, onSessionExpired, drafts, update, queue }: {
  token: string; session: string; onSessionExpired: () => void; drafts: PortalDrafts; update: (fn: (d: PortalDrafts) => PortalDrafts) => void;
  queue: ReturnType<typeof usePortalUploadQueue>;
}) {
  const { data: pkg, isLoading, error, refetch } = usePortalPackage(token, session);
  const sendMessage = usePortalMessage(token, session);
  const sendItemMessage = usePortalItemMessage(token, session);
  const deliver = usePortalDeliver(token, session);
  const done = usePortalDone(token, session);
  const removeFile = usePortalRemoveFile(token, session);
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sendingItem, setSendingItem] = useState<string | null>(null);
  const [terminal, setTerminal] = useState<'invalid' | 'expired' | null>(null);
  const generalFileRef = useRef<HTMLInputElement>(null);

  const setItemError = (id: string, message: string | null) => setItemErrors((m) => {
    const next = { ...m };
    if (message) next[id] = message; else delete next[id];
    return next;
  });

  /** Una respuesta de error de la API: 401 → volver a pedir el código; 404/410 → pantalla terminal; lo demás, mensaje claro en línea (y la lista se actualiza si hace falta). */
  const handleApiError = (e: unknown, fallback: string): string | null => {
    const a = classifyOperationError(e, fallback);
    if (a.action === 'session-expired') { onSessionExpired(); return null; }
    if (a.action === 'terminal') { setTerminal(a.stage.kind === 'expired' ? 'expired' : 'invalid'); return null; }
    if ('refresh' in a && a.refresh) void refetch();
    return a.action === 'inline' || a.action === 'locked' || a.action === 'wait' ? (a.message || fallback) : fallback;
  };

  // Sesión vencida o revocada mientras se leía la solicitud: se vuelve al paso del código (sin pantalla de error).
  const sessionGone = error instanceof PortalApiError && error.status === 401;
  useEffect(() => { if (sessionGone) onSessionExpired(); }, [sessionGone, onSessionExpired]);

  if (terminal) {
    return (
      <LinkProblem icon={<AlertTriangle className="w-12 h-12 text-nc-danger" />} title={terminal === 'expired' ? 'Este enlace venció' : 'Enlace inválido o reemplazado'}>
        {terminal === 'expired'
          ? 'El plazo de este enlace terminó. Contacta al equipo auditor para obtener uno nuevo.'
          : 'Este enlace ya no es válido: el equipo auditor pudo haber generado uno nuevo. Revisa el último mensaje que recibiste.'}
      </LinkProblem>
    );
  }

  if (isLoading || sessionGone) {
    return (
      <div className="flex flex-col items-center justify-center py-24 gap-4">
        <div className="w-10 h-10 border-2 border-nc-accent border-t-transparent rounded-full animate-spin" />
        <p className="text-nc-muted text-sm">Cargando solicitud…</p>
      </div>
    );
  }

  if (error || !pkg) {
    const status = error instanceof PortalApiError ? error.status : 404;
    if (status === 0 || status >= 500 || status === 429) {
      return (
        <LinkProblem icon={<AlertTriangle className="w-12 h-12 text-nc-warning" />} title="No pudimos abrir la solicitud" onRetry={() => void refetch()}>
          {error instanceof PortalApiError ? error.message : 'Inténtalo de nuevo en un momento.'}
        </LinkProblem>
      );
    }
    return (
      <LinkProblem icon={<AlertTriangle className="w-12 h-12 text-nc-danger" />} title={status === 410 ? 'Este enlace venció' : 'Enlace inválido o reemplazado'}>
        {status === 410
          ? 'El plazo de este enlace terminó. Contacta al equipo auditor para obtener uno nuevo.'
          : 'Este enlace no es válido o fue reemplazado por uno más reciente. Revisa el último mensaje que recibiste o contacta al equipo auditor.'}
      </LinkProblem>
    );
  }

  const now = new Date();
  const items = pkg.items ?? [];
  const files = pkg.files ?? [];
  const messages = pkg.messages ?? [];
  // Solo el paquete ACEPTADO queda cerrado: uno con ajustes pedidos se reabre para que el auditado corrija y vuelva a entregar.
  const isLocked = pkg.status === 'ACCEPTED';

  const tab = drafts.tab ?? defaultTab(items);
  const openIds = drafts.open ?? (items.length === 1 ? [items[0].id] : []);
  const toggleOpen = (id: string) => update((d) => {
    const cur = d.open ?? (items.length === 1 ? [items[0].id] : []);
    return { ...d, open: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] };
  });
  const setNote = (id: string, v: string) => update((d) => ({ ...d, itemNotes: { ...d.itemNotes, [id]: v } }));
  const setItemMsg = (id: string, v: string) => update((d) => ({ ...d, itemMsgs: { ...d.itemMsgs, [id]: v } }));

  // ── Archivos ──
  const addFiles = (itemId: string | null, chosen: File[]) => {
    setNotice(null);
    if (itemId) setItemError(itemId, null); else setGeneralError(null);
    queue.add(itemId, chosen, itemId ? files.filter((f) => f.itemId === itemId) : []);
  };

  const removePending = async (id: string, itemId: string | null) => {
    if (itemId) setItemError(itemId, null); else setGeneralError(null);
    try {
      await removeFile.mutateAsync(id);
    } catch (err) {
      const m = handleApiError(err, 'No se pudo quitar el archivo.');
      if (m) { if (itemId) setItemError(itemId, m); else setGeneralError(m); }
    }
  };

  // ── Entregar un requerimiento ──
  /** Devuelve un mensaje de error, o null si salió bien (o si la sesión venció: la pantalla ya cambió). */
  const deliverItem = async (item: PortalItem, note: string): Promise<string | null> => {
    try {
      await deliver.mutateAsync({ itemId: item.id, note: note.trim() || undefined });
    } catch (err) {
      return handleApiError(err, 'No se pudo entregar el requerimiento.');
    }
    setNote(item.id, '');
    setItemError(item.id, null);
    update((d) => ({ ...d, open: (d.open ?? (items.length === 1 ? [items[0].id] : [])).filter((x) => x !== item.id) }));
    setNotice(`«${item.title}» quedó entregado. El equipo auditor lo revisará; lo encuentras en «Entregados».`);
    return null;
  };

  const sendItemText = async (item: PortalItem, content: string) => {
    if (!content || sendingItem) return;
    setItemError(item.id, null);
    setSendingItem(item.id);
    try {
      await sendItemMessage.mutateAsync({ itemId: item.id, content });
      setItemMsg(item.id, '');
    } catch (err) {
      const m = handleApiError(err, 'No se pudo enviar el mensaje.');
      if (m) setItemError(item.id, m);
    } finally { setSendingItem(null); }
  };

  // ── Terminé este paquete ──
  const finish = async (note: string): Promise<string | null> => {
    try {
      await done.mutateAsync({ note: note || undefined });
    } catch (err) {
      return handleApiError(err, 'No se pudo avisar al equipo.');
    }
    update((d) => ({ ...d, doneNote: '' }));
    setNotice(null);
    return null;
  };

  // ── Conversación general ──
  const generalMsgs = generalMessages(messages);
  const generalPending = pendingGeneralFiles(files);
  /** Entregados en la conversación general y sin mensaje de notas (entregas de antes de los requerimientos). */
  const generalDelivered = generalFiles(files).filter((f) => f.submitted && !f.messageId);
  const generalQueue = queue.entries.filter((e) => e.itemId === null);
  const generalBusy = queue.active(null) > 0;
  const sendGeneral = async () => {
    const text = drafts.msgText.trim();
    if (!text || sendMessage.isPending || generalBusy) return;
    setGeneralError(null);
    try {
      await sendMessage.mutateAsync({ content: text, fileIds: generalPending.length ? generalPending.map((f) => f.id) : undefined });
      update((d) => ({ ...d, msgText: '' }));
    } catch (e) {
      setGeneralError(handleApiError(e, 'No se pudo enviar el mensaje.'));
    }
  };

  const awaiting = awaitingItems(items);
  // Archivos en cola que se quedaron esperando (p. ej. se cortó la conexión): se ofrece reanudarlos.
  const stalled = queue.entries.some((e) => e.status === 'queued') && !queue.entries.some((e) => e.status === 'uploading' || e.status === 'waiting');

  return (
    <div className="space-y-6">
      <PortalPackageHeader pkg={pkg} items={items} now={now} />
      <PortalBanners pkg={pkg} items={items} now={now} />

      {notice && <Alert tone="green">{notice}</Alert>}
      {stalled && (
        <Alert tone="amber">
          <p>Hay archivos esperando para subirse.</p>
          <button type="button" onClick={queue.resume} className="mt-1 text-xs font-semibold text-nc-accent underline">Continuar con las subidas</button>
        </Alert>
      )}

      <PortalItemList
        items={items} tab={tab}
        onTab={(t) => { setNotice(null); update((d) => ({ ...d, tab: t })); }}
        renderItem={(item) => (
          <PortalItemCard
            key={item.id} item={item} now={now} packageStatus={pkg.status} files={files} messages={messages}
            entries={queue.entries.filter((e) => e.itemId === item.id)}
            open={openIds.includes(item.id)} onToggle={() => toggleOpen(item.id)}
            note={drafts.itemNotes[item.id] ?? ''} onNote={(v) => setNote(item.id, v)}
            msg={drafts.itemMsgs[item.id] ?? ''} onMsg={(v) => setItemMsg(item.id, v)}
            error={itemErrors[item.id] ?? null}
            onAddFiles={(chosen) => addFiles(item.id, chosen)}
            onRemoveFile={(id) => void removePending(id, item.id)}
            onRemoveEntry={queue.remove} onRetryEntry={(k) => void queue.retry(k)}
            onDeliver={(note) => deliverItem(item, note)}
            onSendMessage={(content) => sendItemText(item, content)}
            sendingMessage={sendingItem === item.id}
          />
        )}
      />

      {canShowDone(pkg, items) && (
        <PortalDoneButton awaiting={awaiting} unsent={awaiting.filter((i) => pendingFilesOfItem(files, i.id).length > 0)} note={drafts.doneNote} onNote={(v) => update((d) => ({ ...d, doneNote: v }))} onConfirm={finish} />
      )}

      {/* ── Conversación general ── */}
      <div className="bg-nc-panel rounded-nc border border-nc-line overflow-hidden">
        <div className="px-5 py-3.5 border-b border-nc-line flex items-center justify-between">
          <p className="text-sm font-semibold text-nc-text">{items.length > 1 ? 'Conversación general' : 'Conversación'}</p>
          <span className="text-xs text-nc-muted">{generalMsgs.length} mensaje{generalMsgs.length !== 1 ? 's' : ''}</span>
        </div>

        <div className="p-5">
          {generalMsgs.length === 0 && generalDelivered.length === 0 ? (
            <EmptyThread hint="El equipo auditor te enviará instrucciones aquí" />
          ) : (
            <MessageList messages={generalMsgs} files={files} scroll>
              {generalDelivered.length > 0 && (
                <div className="text-xs text-nc-muted border border-nc-line rounded-nc px-3 py-2">
                  <p className="mb-1 font-medium text-nc-text">Archivos entregados con tu respuesta</p>
                  <BubbleFiles files={generalDelivered} tone="panel" />
                </div>
              )}
            </MessageList>
          )}
        </div>

        {!isLocked && (
          <div className="border-t border-nc-line p-4 space-y-3">
            {(generalPending.length > 0 || generalQueue.length > 0) && (
              <ul className="space-y-1.5">
                {generalPending.map((f) => (
                  <FileRow key={f.id} name={f.originalName} size={f.sizeBytes} state="Listo para enviar con tu mensaje" tone="success" onRemove={() => void removePending(f.id, null)} />
                ))}
                <QueueRows entries={generalQueue} onRemove={queue.remove} onRetry={(k) => void queue.retry(k)} />
              </ul>
            )}
            {generalError && <p role="alert" className="text-xs text-nc-danger bg-nc-panel rounded-nc px-3 py-2">{generalError}</p>}
            <input
              ref={generalFileRef} type="file" multiple accept={PORTAL_FILE_ACCEPT} className="hidden" aria-label="Adjuntar archivos al mensaje"
              onChange={(e) => { addFiles(null, Array.from(e.target.files ?? [])); e.target.value = ''; }}
            />
            <Composer
              value={drafts.msgText} onChange={(v) => update((d) => ({ ...d, msgText: v }))} onSend={() => void sendGeneral()}
              sending={sendMessage.isPending || generalBusy} label="Mensaje al equipo auditor"
              placeholder="Escribe tu mensaje... (Enter para enviar, Shift+Enter nueva línea)"
              attach={{ onClick: () => generalFileRef.current?.click(), hint: PORTAL_FILE_RULE }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
