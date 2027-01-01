'use client';

import { useState } from 'react';
import { Check, Copy, ExternalLink, RefreshCw } from 'lucide-react';
import { useRegenerateToken, usePortalLink } from '@/hooks/usePbc';
import { errorText } from '@/lib/pbc/items';
import { formatDate } from '@/lib/utils';
import { ConfirmDialog } from './ConfirmDialog';

/**
 * Enlace del portal del auditado: copiar, abrir y regenerar. El enlace ya no viaja en el detalle (en la base solo existe su huella): al pedirlo, la API
 * descifra el enlace vigente. El token va en el #fragmento, que no llega a los registros del servidor. Regenerar pide confirmación dentro de la página.
 */
export function PortalLinkCard({ packageId, canWrite, expiresAt }: { packageId: string; canWrite: boolean; expiresAt?: string | null }) {
  const expired = !!expiresAt && new Date(expiresAt).getTime() < Date.now();
  const regenerate = useRegenerateToken();
  const portalLink = usePortalLink();
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  // Si el navegador no deja copiar solo (sin HTTPS o sin permiso), el enlace se muestra para copiarlo a mano.
  const [manualUrl, setManualUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const copy = async () => {
    setNote(null);
    setManualUrl(null);
    let url: string;
    try {
      ({ url } = await portalLink.mutateAsync(packageId));
    } catch (e) {
      setNote({ tone: 'error', text: errorText(e, 'No se pudo obtener el enlace.') });
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setManualUrl(url);
      setNote({ tone: 'error', text: 'No pudimos copiarlo automáticamente: selecciónalo y cópialo con Ctrl+C.' });
    }
  };

  const open = async () => {
    // Se abre la pestaña de inmediato (dentro del clic) y luego se le asigna el enlace: así el navegador no la bloquea.
    const tab = window.open('about:blank', '_blank');
    setNote(null);
    try {
      const { url } = await portalLink.mutateAsync(packageId);
      if (tab) { tab.opener = null; tab.location.href = url; }
    } catch (e) {
      tab?.close();
      setNote({ tone: 'error', text: errorText(e, 'No se pudo abrir el portal.') });
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-gray-700">Enlace del portal</p>
      <p className="text-xs leading-relaxed text-gray-500">Comparte este enlace con el auditado. No requiere contraseña: le pediremos un código que llega a su correo.</p>
      {expiresAt && (expired
        ? <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">El enlace venció el {formatDate(expiresAt)}: el cliente ya no puede entrar. Regenéralo y vuelve a enviárselo.</p>
        : <p className="text-xs text-gray-600">Enlace vigente hasta el {formatDate(expiresAt)}</p>)}
      <div className="flex gap-2">
        <button
          type="button" onClick={() => void copy()} disabled={portalLink.isPending}
          className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-100"
        >
          {copied ? <><Check className="h-3.5 w-3.5" aria-hidden="true" /> Copiado</> : <><Copy className="h-3.5 w-3.5" aria-hidden="true" /> Copiar enlace</>}
        </button>
        <button
          type="button" onClick={() => void open()} disabled={portalLink.isPending}
          className="rounded-lg border border-gray-200 p-2 text-gray-500 transition-colors hover:border-blue-200 hover:text-blue-600 disabled:opacity-50"
          title="Abrir portal" aria-label="Abrir portal"
        >
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      {note && (
        <p role={note.tone === 'error' ? 'alert' : 'status'} className={`rounded-lg px-3 py-2 text-xs ${note.tone === 'error' ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-700'}`}>
          {note.text}
        </p>
      )}
      {manualUrl && (
        <input
          readOnly value={manualUrl} aria-label="Enlace del portal" onFocus={(e) => e.currentTarget.select()}
          className="w-full rounded-lg border border-gray-200 px-2 py-1.5 font-mono text-[11px] text-gray-600"
        />
      )}
      {canWrite && (
        <button
          type="button" onClick={() => setConfirming(true)} disabled={regenerate.isPending}
          className="flex w-full items-center justify-center gap-1.5 py-1 text-xs text-gray-500 transition-colors hover:text-red-600"
        >
          <RefreshCw className="h-3 w-3" aria-hidden="true" /> Regenerar enlace
        </button>
      )}

      {confirming && (
        <ConfirmDialog
          title="Regenerar el enlace del portal" tone="danger" confirmLabel="Regenerar enlace" onClose={() => setConfirming(false)}
          onConfirm={async () => {
            setManualUrl(null);
            await regenerate.mutateAsync(packageId);
            setNote({ tone: 'ok', text: 'Enlace regenerado. Usa «Copiar enlace» para obtener el nuevo.' });
          }}
        >
          <p>El enlace anterior dejará de funcionar al instante y se cerrarán las sesiones abiertas del cliente.</p>
          <p>Tendrás que volver a enviarle el enlace nuevo.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
