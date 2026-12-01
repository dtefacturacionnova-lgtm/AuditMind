'use client';

import { useState, useRef, useEffect, useReducer, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Send, Paperclip, X, CheckCircle2, Clock, AlertTriangle,
  FileText, Upload, ShieldCheck, Link as LinkIcon,
} from 'lucide-react';
import {
  usePortalRequest, useAddPortalMessage, useSubmitPortal, useUploadPortalFile, useRemovePortalFile, PBC_STATUS_CONFIG, type PbcFileInfo,
} from '@/hooks/usePbc';
import { captureFragmentToken, type FragmentToken } from '@/lib/fragment-token';
import { PortalApiError, portalApi } from '@/lib/portal-api';
import { classifyApiError, reducer as stageReducer, type PortalStage } from '@/lib/portal/flow';
import { PORTAL_FILE_ACCEPT, PORTAL_FILE_RULE, deliveredWithoutMessage, filesOfMessage, localFileProblem, pendingFiles } from '@/lib/portal/files';
import { formatBytes } from '@/lib/signature/helpers';
import { PortalCodeStep } from '@/components/portal/PortalCodeStep';
import { formatDate, formatRelativeTime } from '@/lib/utils';

// ─── Message bubble ───────────────────────────────────────────────────────────
/** Archivos entregados que cuelgan de un mensaje: nombre y tamaño. El auditado no necesita descargarlos (ya los tiene); el equipo sí, desde su panel. */
function BubbleFiles({ files, tone }: { files: PbcFileInfo[]; tone: 'panel' | 'accent' }) {
  if (files.length === 0) return null;
  const text = tone === 'accent' ? 'text-nc-on-accent' : 'text-nc-muted';
  return (
    <div className={`mt-2 space-y-1 border-t pt-2 ${tone === 'accent' ? 'border-nc-accent' : 'border-nc-line'}`}>
      {files.map((f) => (
        <div key={f.id} className={`flex items-center gap-1.5 text-xs ${text}`}>
          <Paperclip className="w-3 h-3 shrink-0" />
          <span className="truncate">{f.originalName}</span>
          <span className="shrink-0 opacity-80">· {formatBytes(f.sizeBytes)}</span>
        </div>
      ))}
    </div>
  );
}

function MessageBubble({ msg, files }: {
  msg: {
    id: string;
    senderName: string;
    isAuditor: boolean;
    content: string;
    attachmentUrls: string[];
    createdAt: string;
  };
  files: PbcFileInfo[];
}) {
  if (msg.isAuditor) {
    return (
      <div className="flex justify-start gap-3">
        <div className="w-7 h-7 rounded-full bg-nc-accent flex items-center justify-center text-nc-on-accent text-xs font-bold shrink-0 mt-0.5">
          A
        </div>
        <div className="max-w-[78%]">
          <p className="text-[10px] text-nc-muted mb-1">Equipo auditor</p>
          <div className="bg-nc-panel border border-nc-line rounded-nc rounded-tl-sm px-4 py-2.5">
            <p className="text-sm text-nc-text leading-relaxed">{msg.content}</p>
            <BubbleFiles files={files} tone="panel" />
            {Array.isArray(msg.attachmentUrls) && msg.attachmentUrls.length > 0 && (
              <div className="mt-2 space-y-1 border-t border-nc-line pt-2">
                {(msg.attachmentUrls as string[]).map((url, i) => (
                  <div key={i} className="flex items-center gap-1.5 text-nc-muted text-xs">
                    <Paperclip className="w-3 h-3" />
                    <span>{url}</span>
                  </div>
                ))}
              </div>
            )}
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
          <p className="text-sm leading-relaxed">{msg.content}</p>
          <BubbleFiles files={files} tone="accent" />
          {Array.isArray(msg.attachmentUrls) && msg.attachmentUrls.length > 0 && (
            <div className="mt-2 space-y-1 border-t border-nc-accent pt-2">
              {(msg.attachmentUrls as string[]).map((url, i) => (
                <div key={i} className="flex items-center gap-1.5 text-nc-on-accent text-xs">
                  <Paperclip className="w-3 h-3" />
                  <span>{url}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <p className="text-[10px] text-nc-muted mt-1 text-right">{formatRelativeTime(msg.createdAt)}</p>
      </div>
      <div className="w-7 h-7 rounded-full bg-nc-line flex items-center justify-center text-nc-muted text-xs font-bold shrink-0 mt-0.5">
        U
      </div>
    </div>
  );
}

// ─── File tag ─────────────────────────────────────────────────────────────────
/** Un archivo del borrador: recibido (se puede quitar), subiéndose o con error. */
function FileTag({ name, detail, state, onRemove }: { name: string; detail?: string; state: 'ready' | 'uploading' | 'error'; onRemove?: () => void }) {
  const tone = state === 'error' ? 'border-nc-danger text-nc-danger' : 'border-nc-line-strong text-nc-accent';
  return (
    <div className={`flex items-center gap-1.5 bg-nc-hover border text-xs rounded-[3px] px-2.5 py-1 ${tone}`} title={detail}>
      {state === 'uploading' ? <span className="w-3 h-3 shrink-0 border-2 border-nc-accent border-t-transparent rounded-full animate-spin" aria-hidden /> : state === 'error' ? <AlertTriangle className="w-3 h-3 shrink-0" /> : <Paperclip className="w-3 h-3 shrink-0" />}
      <span className="max-w-[180px] truncate">{name}</span>
      {state === 'uploading' && <span className="text-nc-muted">Revisando…</span>}
      {state === 'ready' && detail && <span className="text-nc-muted">{detail}</span>}
      {onRemove && state !== 'uploading' && (
        <button type="button" onClick={onRemove} aria-label={`Quitar ${name}`} className="hover:text-nc-danger transition-colors">
          <X className="w-3 h-3" />
        </button>
      )}
    </div>
  );
}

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
interface PortalDrafts { msgText: string; showSubmit: boolean; submitNotes: string }
const EMPTY_DRAFTS: PortalDrafts = { msgText: '', showSubmit: false, submitNotes: '' };

// ─── Puerta: el enlace solo abre la portada; el contenido exige el código que llega al correo registrado ─────────────
/**
 * Tener el enlace NO basta (el historial del navegador de un equipo compartido guarda la URL con el token): hace falta el
 * código de 6 dígitos del correo y la sesión de 30 minutos que abre (docs/portal-pbc-codigo-por-correo.md). La sesión vive
 * solo en memoria; al vencer se vuelve a pedir el código y lo escrito se conserva.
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
    qc.removeQueries({ queryKey: ['portal'] }); // la solicitud no se queda en la caché de la página
    setResendAt(null);
    dispatch({ type: 'SESSION_EXPIRED' });
  }, [qc]);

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
    case 'code':
      return (
        <PortalCodeStep
          orgName={stage.cover.orgName} maskedEmail={stage.cover.maskedEmail} sent={stage.sent} error={stage.error} notice={stage.notice}
          locked={stage.locked} permanent={stage.permanent} busy={busy} resendAt={resendAt} onSend={() => void sendCode()} onVerify={(c) => void verifyCode(c)}
        />
      );
    case 'portal':
      return (
        <PortalContent
          token={token} session={stage.sessionToken} onSessionExpired={expireSession}
          drafts={drafts} setDrafts={(patch) => setDrafts((d) => ({ ...d, ...patch }))}
        />
      );
  }
}

function PortalContent({ token, session, onSessionExpired, drafts, setDrafts }: {
  token: string; session: string; onSessionExpired: () => void; drafts: PortalDrafts; setDrafts: (patch: Partial<PortalDrafts>) => void;
}) {
  const { data: request, isLoading, error, refetch } = usePortalRequest(token, session);
  const addMessage = useAddPortalMessage(token, session);
  const submit     = useSubmitPortal(token, session);
  const uploadFile = useUploadPortalFile(token, session);
  const removeFile = useRemovePortalFile(token, session);
  const [sendError, setSendError] = useState<string | null>(null);
  // Subidas en curso o fallidas (las ya recibidas vienen del servidor en `request.files`, así sobreviven a recargar la sesión).
  const [uploads, setUploads] = useState<Array<{ key: string; name: string; error?: string }>>([]);
  const [terminal, setTerminal] = useState<'invalid' | 'expired' | null>(null);

  // Lo escrito vive en la puerta (por encima de esta parte): si la sesión vence no se pierde.
  const { msgText, showSubmit, submitNotes } = drafts;
  const setMsgText    = (v: string) => setDrafts({ msgText: v });
  const setShowSubmit = (v: boolean) => setDrafts({ showSubmit: v });
  const setSubmitNotes = (v: string) => setDrafts({ submitNotes: v });
  const fileRef = useRef<HTMLInputElement>(null);

  /** Una respuesta de error de la API: 401 → volver a pedir el código; 404/410 → pantalla terminal; lo demás, mensaje en línea. */
  const handleApiError = (e: unknown, fallback: string): string | null => {
    const a = classifyApiError(e, 'session');
    if (a.action === 'session-expired') { onSessionExpired(); return null; }
    if (a.action === 'terminal') { setTerminal(a.stage.kind === 'expired' ? 'expired' : 'invalid'); return null; }
    return a.action === 'inline' || a.action === 'locked' || a.action === 'wait' ? (a.message || fallback) : fallback;
  };

  // Sesión vencida o revocada mientras se leía la solicitud: se vuelve al paso del código (sin pantalla de error).
  const sessionGone = error instanceof PortalApiError && error.status === 401;
  useEffect(() => { if (sessionGone) onSessionExpired(); }, [sessionGone, onSessionExpired]);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [request?.messages?.length]);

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

  if (error || !request) {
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

  const st       = PBC_STATUS_CONFIG[request.status];
  const messages = request.messages ?? [];
  // Solo la solicitud ACEPTADA queda cerrada: una rechazada se reabre para que el auditado corrija y vuelva a enviar.
  const isLocked = request.status === 'ACCEPTED';
  const isOverdue = !isLocked && new Date(request.dueDate) < new Date();

  const pending = pendingFiles(request.files);
  const uploading = uploads.some((u) => !u.error);

  const handleSendMessage = async () => {
    if (!msgText.trim() || addMessage.isPending || uploading) return;
    setSendError(null);
    try {
      await addMessage.mutateAsync({ content: msgText.trim(), fileIds: pending.length ? pending.map((f) => f.id) : undefined });
      setMsgText('');
    } catch (e) {
      setSendError(handleApiError(e, 'No se pudo enviar el mensaje.'));
    }
  };

  /** Sube los archivos elegidos de uno en uno (el servidor limita las subidas por minuto) y los deja pendientes hasta enviarlos. */
  const handleLocalFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(e.target.files ?? []);
    e.target.value = '';
    setSendError(null);
    for (const file of chosen) {
      const key = `${file.name}-${file.size}-${Date.now()}-${Math.random()}`;
      const problem = localFileProblem(file);
      if (problem) { setUploads((u) => [...u, { key, name: file.name, error: problem }]); continue; }
      setUploads((u) => [...u, { key, name: file.name }]);
      try {
        await uploadFile.mutateAsync(file);
        setUploads((u) => u.filter((x) => x.key !== key));
      } catch (err) {
        const message = handleApiError(err, 'No se pudo subir el archivo.');
        if (message === null) return; // sesión vencida o enlace terminal: la pantalla ya cambió
        setUploads((u) => u.map((x) => (x.key === key ? { ...x, error: message } : x)));
      }
    }
  };

  const handleRemovePending = async (id: string) => {
    setSendError(null);
    try {
      await removeFile.mutateAsync(id);
    } catch (err) {
      setSendError(handleApiError(err, 'No se pudo quitar el archivo.'));
    }
  };

  const handleSubmit = async () => {
    if (submit.isPending || uploading) return;
    setSendError(null);
    try {
      await submit.mutateAsync({ auditeeNotes: submitNotes || undefined });
      setShowSubmit(false);
      setSubmitNotes('');
    } catch (e) {
      setSendError(handleApiError(e, 'No se pudo enviar la respuesta.'));
    }
  };

  /** Etiquetas de lo pendiente y de lo que se está subiendo (o falló): se muestran igual en el mensaje y en la entrega. */
  const draftFiles = (
    <>
      {pending.map((f) => <FileTag key={f.id} state="ready" name={f.originalName} detail={formatBytes(f.sizeBytes)} onRemove={() => void handleRemovePending(f.id)} />)}
      {uploads.map((u) => (
        <FileTag key={u.key} state={u.error ? 'error' : 'uploading'} name={u.name} detail={u.error} onRemove={u.error ? () => setUploads((x) => x.filter((y) => y.key !== u.key)) : undefined} />
      ))}
    </>
  );
  const hasDraftFiles = pending.length > 0 || uploads.length > 0;

  return (
    <div className="space-y-6">

      {/* ── Header card ── */}
      <div className="bg-nc-panel rounded-nc border border-nc-line p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1">
            <p className="text-xs text-nc-muted font-medium uppercase tracking-wide mb-1">
              {request.audit?.title ?? 'Auditoría'}
            </p>
            <h1 className="text-xl font-bold text-nc-text leading-tight">{request.title}</h1>
            {request.description && (
              <p className="text-sm text-nc-muted mt-2 leading-relaxed">{request.description}</p>
            )}
          </div>
          {/* nc-bridge solo aquí: PBC_STATUS_CONFIG usa nombres de Tailwind (amber-50…) y el puente los lleva al tema; el resto del portal ya usa tokens */}
          <span className={`nc-bridge flex items-center gap-1.5 px-3 py-1.5 rounded-[3px] text-xs font-semibold border whitespace-nowrap ${st.bg} ${st.color}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
            {st.label}
          </span>
        </div>

        <div className="mt-4 flex flex-wrap gap-4 text-xs text-nc-muted">
          <div className="flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" />
            <span>
              Fecha límite:{' '}
              <span className={isOverdue ? 'text-nc-danger font-semibold' : 'text-nc-text font-medium'}>
                {formatDate(request.dueDate)}
                {isOverdue && ' (vencida)'}
              </span>
            </span>
          </div>
          {request.submittedAt && (
            <div className="flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-nc-success" />
              <span>Enviada el <span className="text-nc-text font-medium">{formatDate(request.submittedAt)}</span></span>
            </div>
          )}
        </div>
      </div>

      {/* ── Accepted / Rejected banners ── */}
      {request.status === 'ACCEPTED' && (
        <div className="bg-nc-panel border border-nc-success rounded-nc p-5 flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-nc-success shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-nc-success">¡Solicitud aceptada!</p>
            <p className="text-xs text-nc-success mt-0.5">
              El equipo auditor ha revisado y aceptado tu respuesta el {formatDate(request.acceptedAt!)}. No se requieren acciones adicionales.
            </p>
          </div>
        </div>
      )}

      {request.status === 'REJECTED' && (
        <div className="bg-nc-panel border border-nc-danger rounded-nc p-5 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-nc-danger shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-nc-danger">Tu respuesta no fue aceptada — se requiere corrección</p>
            {request.rejectionReason && (
              <p className="text-xs text-nc-danger mt-0.5">{request.rejectionReason}</p>
            )}
            <p className="text-xs text-nc-danger mt-1">Corrige lo indicado, adjunta lo que falte y vuelve a enviar tu respuesta formal más abajo. Si tienes dudas, escríbele al equipo en la conversación.</p>
          </div>
        </div>
      )}

      {/* ── Chat thread ── */}
      <div className="bg-nc-panel rounded-nc border border-nc-line overflow-hidden">
        <div className="px-5 py-3.5 border-b border-nc-line flex items-center justify-between">
          <p className="text-sm font-semibold text-nc-text">Conversación</p>
          <span className="text-xs text-nc-muted">{messages.length} mensaje{messages.length !== 1 ? 's' : ''}</span>
        </div>

        {/* Messages */}
        <div className="p-5 space-y-4 overflow-y-auto" style={{ maxHeight: 480 }}>
          {messages.length === 0 ? (
            <div className="py-12 text-center">
              <FileText className="w-10 h-10 text-nc-line-strong mx-auto mb-3" />
              <p className="text-sm text-nc-muted">No hay mensajes aún</p>
              <p className="text-xs text-nc-muted mt-1">El equipo auditor te enviará instrucciones aquí</p>
            </div>
          ) : (
            messages.map(msg => <MessageBubble key={msg.id} msg={msg} files={filesOfMessage(request.files, msg.id)} />)
          )}
          {deliveredWithoutMessage(request.files).length > 0 && (
            <div className="text-xs text-nc-muted border border-nc-line rounded-nc px-3 py-2">
              <p className="mb-1 font-medium text-nc-text">Archivos entregados con tu respuesta</p>
              <BubbleFiles files={deliveredWithoutMessage(request.files)} tone="panel" />
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Input area */}
        {!isLocked && (
          <div className="border-t border-nc-line p-4 space-y-3">
            {/* Files attached */}
            {hasDraftFiles && <div className="flex flex-wrap gap-2">{draftFiles}</div>}

            {sendError && <p role="alert" className="text-xs text-nc-danger bg-nc-panel rounded-nc px-3 py-2">{sendError}</p>}

            {/* Message row */}
            <div className="flex gap-2 items-end">
              <div className="flex-1 border border-nc-line rounded-nc overflow-hidden focus-within:ring-2 focus-within:ring-nc-accent">
                <textarea
                  rows={2}
                  value={msgText}
                  onChange={e => setMsgText(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSendMessage();
                    }
                  }}
                  placeholder="Escribe tu mensaje... (Enter para enviar, Shift+Enter nueva línea)"
                  className="w-full px-3 py-2.5 text-sm resize-none focus:outline-none bg-nc-panel text-nc-text placeholder:text-nc-muted"
                />
                {/* File actions bar */}
                <div className="flex items-center gap-1 px-3 py-1.5 border-t border-nc-line bg-nc-bg">
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    title="Adjuntar archivo"
                    className="p-1 text-nc-muted hover:text-nc-accent transition-colors"
                  >
                    <Paperclip className="w-4 h-4" />
                  </button>
                  <input ref={fileRef} type="file" multiple accept={PORTAL_FILE_ACCEPT} className="hidden" onChange={(e) => void handleLocalFile(e)} />
                  <span className="flex-1 text-xs text-nc-muted">{PORTAL_FILE_RULE}</span>
                </div>
              </div>
              <button
                onClick={handleSendMessage}
                disabled={!msgText.trim() || addMessage.isPending || uploading}
                className="p-3 bg-nc-accent text-nc-on-accent rounded-nc hover:bg-nc-accent-hover disabled:opacity-40 transition-colors shrink-0"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── Submit response ── */}
      {!isLocked && request.status !== 'SUBMITTED' && (
        <div className="bg-nc-panel rounded-nc border border-nc-line p-5">
          <div className="flex items-start gap-3 mb-4">
            <Upload className="w-5 h-5 text-nc-accent shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-nc-text">Enviar respuesta formal</p>
              <p className="text-xs text-nc-muted mt-0.5">
                Una vez enviada, el equipo auditor recibirá una notificación para revisar tu respuesta.
              </p>
            </div>
          </div>

          {!showSubmit ? (
            <button
              onClick={() => setShowSubmit(true)}
              className="w-full py-2.5 bg-nc-accent text-nc-on-accent text-sm font-semibold rounded-nc hover:bg-nc-accent-hover transition-colors"
            >
              Preparar envío
            </button>
          ) : (
            <div className="space-y-3">
              {/* Additional files */}
              <div>
                <p className="text-xs font-medium text-nc-muted mb-2">Archivos adjuntos</p>
                <div
                  onClick={() => fileRef.current?.click()}
                  className="border-2 border-dashed border-nc-line rounded-nc p-6 text-center cursor-pointer hover:border-nc-accent hover:bg-nc-hover transition-colors"
                >
                  <Paperclip className="w-6 h-6 text-nc-line-strong mx-auto mb-2" />
                  <p className="text-xs text-nc-muted">Haz clic para adjuntar archivos</p>
                  <p className="text-[10px] text-nc-muted mt-1">{PORTAL_FILE_RULE}</p>
                </div>
                {hasDraftFiles && <div className="mt-2 flex flex-wrap gap-2">{draftFiles}</div>}
              </div>

              {/* Notes */}
              <div>
                <p className="text-xs font-medium text-nc-muted mb-1">Notas de envío (opcional)</p>
                <textarea
                  rows={3}
                  value={submitNotes}
                  onChange={e => setSubmitNotes(e.target.value)}
                  placeholder="Agrega comentarios adicionales sobre tu respuesta…"
                  className="w-full border border-nc-line rounded-nc px-3 py-2.5 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-nc-accent bg-nc-panel text-nc-text placeholder:text-nc-muted"
                />
              </div>

              {sendError && <p role="alert" className="text-xs text-nc-danger bg-nc-panel rounded-nc px-3 py-2">{sendError}</p>}

              <div className="flex gap-2">
                <button
                  onClick={() => setShowSubmit(false)}
                  className="flex-1 py-2.5 border border-nc-line text-nc-muted text-sm rounded-nc hover:bg-nc-hover"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleSubmit}
                  disabled={submit.isPending || uploading}
                  className="flex-1 py-2.5 bg-nc-accent text-nc-on-accent text-sm font-semibold rounded-nc hover:bg-nc-accent-hover disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {submit.isPending ? 'Enviando…' : 'Enviar respuesta'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Already submitted ── */}
      {request.status === 'SUBMITTED' && (
        <div className="bg-nc-hover border border-nc-line-strong rounded-nc p-5 flex items-start gap-3">
          <CheckCircle2 className="w-5 h-5 text-nc-accent shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-nc-accent">Respuesta enviada</p>
            <p className="text-xs text-nc-accent mt-0.5">
              Tu respuesta fue enviada el {request.submittedAt ? formatDate(request.submittedAt) : '—'}. El equipo auditor la está revisando.
              Puedes seguir enviando mensajes si necesitas agregar información.
            </p>
          </div>
        </div>
      )}

    </div>
  );
}
