'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, ExternalLink, Eye, Loader2, X } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import {
  PREVIEW_ERROR_TITLE, canRetryPreview, hasOfficeConsent, isMicrosoftViewerUrl, previewErrorKind, rememberOfficeConsent,
  type OfficeViewerOptions,
} from '@/lib/office-viewer';

/**
 * Vista previa de un Word, Excel o PowerPoint de un papel de trabajo. Dos formas:
 *  - «Vista previa (convertida en el servidor)»: siempre disponible. El servidor convierte el archivo a PDF, lo entrega y lo descarta.
 *  - «Ver con Microsoft»: SOLO si el servidor lo enciende (OFFICE_ONLINE_VIEWER_ENABLED, apagado por defecto). Antes de abrirlo se muestra
 *    qué sucede y la persona elige entre abrir con Microsoft o descargar. El enlace que recibe Microsoft lo arma el servidor y dura pocos minutos.
 * Con el visor de Microsoft apagado esta pantalla no contiene ninguna dirección de Microsoft ni hace ninguna petición hacia allá.
 */
export function OfficeFilePreview({ paperId, typeLabel, downloadUrl }: { paperId: string; typeLabel: string; downloadUrl: string }) {
  const { data: opts } = useQuery<OfficeViewerOptions>({
    queryKey: ['wp-file-viewer', paperId],
    queryFn: () => apiClient.get(`/working-papers/${paperId}/file-viewer`),
    enabled: !!paperId,
    staleTime: 60_000,
  });

  // ── Vista previa convertida en el servidor ────────────────────────────────────
  const [local, setLocal] = useState<{ phase: 'idle' | 'loading' | 'ready' | 'error'; url?: string; error?: string; status?: number }>({ phase: 'idle' });
  const localUrl = useRef<string | null>(null);
  const closeLocal = useCallback(() => {
    if (localUrl.current) { URL.revokeObjectURL(localUrl.current); localUrl.current = null; }
    setLocal({ phase: 'idle' });
  }, []);
  const openLocal = useCallback(async () => {
    setLocal({ phase: 'loading' });
    try {
      const blob = await apiClient.getBlob(`/working-papers/${paperId}/preview-pdf`);
      const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
      if (localUrl.current) URL.revokeObjectURL(localUrl.current);
      localUrl.current = url;
      setLocal({ phase: 'ready', url });
    } catch (e) {
      setLocal({ phase: 'error', error: (e as Error).message || 'No se pudo generar la vista previa.', status: (e as { status?: number }).status });
    }
  }, [paperId]);
  useEffect(() => () => { if (localUrl.current) URL.revokeObjectURL(localUrl.current); }, []);

  // ── Visor de Microsoft (opcional) ─────────────────────────────────────────────
  const [ms, setMs] = useState<{ phase: 'idle' | 'asking' | 'loading' | 'ready' | 'error'; url?: string; error?: string; status?: number }>({ phase: 'idle' });
  const [remember, setRemember] = useState(false);
  const openMicrosoft = useCallback(async () => {
    setMs({ phase: 'loading' });
    try {
      // El enlace se pide AHORA, ya confirmado, y vale pocos minutos: nada se entrega a Microsoft antes de este paso.
      const r = await apiClient.post<{ viewerUrl: string }>(`/working-papers/${paperId}/office-viewer-url`, {});
      if (!isMicrosoftViewerUrl(r.viewerUrl)) throw new Error('El servidor devolvió una dirección inesperada para el visor.');
      setMs({ phase: 'ready', url: r.viewerUrl });
    } catch (e) {
      setMs({ phase: 'error', error: (e as Error).message || 'No se pudo abrir el visor de Microsoft.', status: (e as { status?: number }).status });
    }
  }, [paperId]);
  const askMicrosoft = () => {
    if (ms.phase === 'ready') { setMs({ phase: 'idle' }); return; }
    if (hasOfficeConsent()) { void openMicrosoft(); return; }
    setMs((s) => (s.phase === 'asking' ? { phase: 'idle' } : { phase: 'asking' }));
  };
  const confirmMicrosoft = () => {
    if (remember) rememberOfficeConsent();
    void openMicrosoft();
  };

  const msEnabled = opts?.officeViewerEnabled === true;
  const localAvailable = opts ? opts.localPreview.available && !opts.localPreview.tooLarge : true;
  const ttl = opts?.officeViewerTtlMinutes ?? 15;

  return (
    <section aria-label="Vista previa del documento" className="space-y-3">
      <div className="rounded-xl border border-orange-100 bg-orange-50 px-5 py-4">
        <p className="text-sm font-medium text-orange-800">Documento {typeLabel}</p>
        <p className="mt-0.5 text-xs text-orange-700">
          Para verlo en tu equipo usa <strong>Descargar</strong> (arriba). También puedes ver una vista previa aquí mismo.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!localAvailable || local.phase === 'loading'}
            onClick={() => (local.phase === 'ready' ? closeLocal() : void openLocal())}
            className="flex items-center gap-2 rounded-lg border border-orange-300 bg-white px-4 py-2 text-sm font-medium text-orange-700 hover:bg-orange-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {local.phase === 'loading' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
            {local.phase === 'ready' ? 'Ocultar vista previa' : local.phase === 'loading' ? 'Convirtiendo…' : 'Vista previa (convertida en el servidor)'}
          </button>
          {msEnabled && (
            <button
              type="button"
              disabled={ms.phase === 'loading'}
              onClick={askMicrosoft}
              className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              {ms.phase === 'loading' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ExternalLink className="h-4 w-4" aria-hidden="true" />}
              {ms.phase === 'ready' ? 'Ocultar Microsoft' : 'Ver con Microsoft'}
            </button>
          )}
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-orange-700">
          {opts?.localPreview.tooLarge
            ? `El archivo pesa más de ${opts.localPreview.maxMb} MB: no se puede convertir. Descárgalo para verlo en tu equipo.`
            : `La vista previa convertida se genera en el servidor de Nova-AudiTech y no se guarda. Puede verse distinta del original (hasta ${opts?.localPreview.maxMb ?? 25} MB).`}
        </p>
      </div>

      {local.phase === 'error' && (
        <PreviewAlert
          kind={previewErrorKind(local.status)}
          message={local.error}
          downloadUrl={downloadUrl}
          onRetry={() => void openLocal()}
          onClose={closeLocal}
        />
      )}
      {local.phase === 'ready' && local.url && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Vista previa convertida a PDF</p>
          <iframe src={local.url} title="Vista previa convertida del documento" className="h-[750px] w-full rounded-xl border border-slate-100" />
        </div>
      )}

      {msEnabled && ms.phase === 'asking' && (
        <div role="alertdialog" aria-labelledby="office-consent-title" aria-describedby="office-consent-desc" className="rounded-xl border border-amber-300 bg-amber-50 px-5 py-4">
          <p id="office-consent-title" className="text-sm font-semibold text-amber-900">Esta vista previa la procesa Microsoft</p>
          <p id="office-consent-desc" className="mt-1 text-xs leading-relaxed text-amber-800">
            Para mostrar este archivo se enviará una copia temporal a Microsoft: Nova-AudiTech le entrega un enlace de descarga que vale {ttl} minutos y Microsoft
            descarga el documento completo para dibujarlo. Si el documento contiene información confidencial del cliente, descárgalo y ábrelo en tu equipo
            (el archivo pasa del almacenamiento de Nova-AudiTech a tu equipo), o usa la vista previa convertida en el servidor, que no se envía a Microsoft.
          </p>
          <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-amber-900">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-4 w-4 accent-orange-600" />
            No volver a preguntar mientras esta pestaña esté abierta
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={confirmMicrosoft} className="rounded-lg bg-orange-600 px-4 py-2 text-sm font-medium text-white hover:bg-orange-700">
              Abrir con Microsoft
            </button>
            <a href={downloadUrl} className="flex items-center gap-2 rounded-lg border border-amber-300 bg-white px-4 py-2 text-sm font-medium text-amber-900 hover:bg-amber-100">
              <Download className="h-4 w-4" aria-hidden="true" /> Descargar
            </a>
            <button type="button" onClick={() => setMs({ phase: 'idle' })} className="rounded-lg px-3 py-2 text-sm font-medium text-amber-900 hover:bg-amber-100">
              Cancelar
            </button>
          </div>
        </div>
      )}
      {ms.phase === 'error' && (
        <PreviewAlert
          kind={previewErrorKind(ms.status)}
          message={ms.error}
          downloadUrl={downloadUrl}
          onClose={() => setMs({ phase: 'idle' })}
        />
      )}
      {msEnabled && ms.phase === 'ready' && isMicrosoftViewerUrl(ms.url) && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Vista previa — Microsoft Office Online</p>
            <p className="text-[10px] text-slate-400">El enlace vence a los {ttl} minutos; si deja de cargar, ocúltala y ábrela de nuevo.</p>
          </div>
          <iframe src={ms.url} title="Vista previa del documento en Microsoft Office Online" className="h-[750px] w-full rounded-xl border border-slate-100" />
        </div>
      )}
    </section>
  );
}

/** Aviso de error de una vista previa: dice qué pasó, y SIEMPRE ofrece «Descargar»; «Reintentar» solo cuando el servidor estaba ocupado. */
function PreviewAlert({ kind, message, downloadUrl, onRetry, onClose }: {
  kind: ReturnType<typeof previewErrorKind>; message?: string; downloadUrl: string; onRetry?: () => void; onClose: () => void;
}) {
  return (
    <div role="alert" data-kind={kind} className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-semibold">{PREVIEW_ERROR_TITLE[kind]}</p>
          {message && <p className="mt-0.5 text-xs leading-relaxed">{message}</p>}
        </div>
        <button type="button" onClick={onClose} aria-label="Cerrar aviso" className="shrink-0 text-red-700 hover:text-red-900"><X className="h-4 w-4" /></button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {onRetry && canRetryPreview(kind) && (
          <button type="button" onClick={onRetry} className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-100">
            Reintentar
          </button>
        )}
        <a href={downloadUrl} className="flex items-center gap-1.5 rounded-lg bg-red-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-800">
          <Download className="h-3.5 w-3.5" aria-hidden="true" /> Descargar
        </a>
      </div>
    </div>
  );
}
