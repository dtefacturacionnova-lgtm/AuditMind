'use client';

import { useState, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal, BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY } from '@/components/billing/ui';
import { errorText } from '@/lib/pbc/items';

/**
 * Confirmación DENTRO de la página (nunca `window.confirm`): para lo destructivo, lo masivo y lo que manda un correo.
 * `onConfirm` es asíncrona: mientras corre, el botón queda ocupado y, si falla, el mensaje del servidor se muestra aquí mismo sin cerrar.
 */
export function ConfirmDialog({
  title, children, confirmLabel, tone = 'primary', onConfirm, onClose,
}: {
  title: ReactNode;
  children: ReactNode;
  confirmLabel: string;
  tone?: 'primary' | 'danger';
  onConfirm: () => Promise<unknown> | unknown;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (e) {
      setError(errorText(e, 'No se pudo completar la acción.'));
      setBusy(false);
    }
  };

  return (
    <Modal title={title} onClose={busy ? () => undefined : onClose}>
      <div className="mt-2 space-y-3 text-sm leading-relaxed text-gray-700">{children}</div>
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={onClose} disabled={busy} className={BTN_SECONDARY}>Cancelar</button>
        <button type="button" onClick={() => void run()} disabled={busy} className={tone === 'danger' ? BTN_DANGER : BTN_PRIMARY}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
