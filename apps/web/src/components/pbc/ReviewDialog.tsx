'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal, Field, INPUT_CLS, BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY } from '@/components/billing/ui';
import { usePbcNoticesStatus, type PbcItemView, type PbcReviewDecision } from '@/hooks/usePbc';
import { errorText, reasonRequired, salvadorDay } from '@/lib/pbc/items';

const COPY: Record<PbcReviewDecision, { title: (n: number) => string; help: string; reasonLabel: string; reasonHelp: string; button: string }> = {
  ACCEPT: {
    title: (n) => (n === 1 ? 'Aceptar este requerimiento' : `Aceptar ${n} requerimientos`),
    help: 'Quedan aceptados y cuentan como hechos en el avance. No se le manda correo al cliente. Podrás reabrirlos con un motivo si hace falta.',
    reasonLabel: '', reasonHelp: '', button: 'Aceptar',
  },
  REJECT: {
    title: (n) => (n === 1 ? 'Pedir ajustes en este requerimiento' : `Pedir ajustes en ${n} requerimientos`),
    help: 'El cliente vuelve a ver cada uno como «Necesita ajustes» con tu motivo, y recibe UN correo que lo invita a entrar al portal (sin el contenido).',
    reasonLabel: 'Qué debe corregir el cliente *',
    reasonHelp: 'El mismo motivo se guarda en la conversación de cada requerimiento seleccionado.',
    button: 'Pedir ajustes',
  },
  NOT_APPLICABLE: {
    title: (n) => (n === 1 ? 'Marcar como «no aplica»' : `Marcar ${n} requerimientos como «no aplica»`),
    help: 'Salen del avance (no cuentan ni a favor ni en contra) y el cliente ya no tiene que entregarlos. No se manda correo.',
    reasonLabel: 'Por qué no aplica *',
    reasonHelp: 'Queda registrado en la conversación del requerimiento y en la bitácora.',
    button: 'Marcar como no aplica',
  },
  REOPEN: {
    title: (n) => (n === 1 ? 'Reabrir este requerimiento' : `Reabrir ${n} requerimientos`),
    help: 'Lo aceptado vuelve a «Necesita ajustes» y el cliente recibe un correo; lo marcado «no aplica» vuelve a pendiente, sin correo (usa «Avisar al cliente» si quieres avisarle).',
    reasonLabel: 'Por qué se reabre *',
    reasonHelp: 'Queda registrado en la conversación del requerimiento y en la bitácora.',
    button: 'Reabrir',
  },
};

/**
 * Diálogo de revisión del equipo sobre uno o varios ítems (todo o nada, lo decide el servidor). Pide el motivo cuando corresponde y, al pedir ajustes, una
 * nueva fecha opcional. El error del servidor (por ejemplo, «Algún requerimiento cambió mientras lo revisabas») se muestra aquí mismo sin cerrar.
 */
export function ReviewDialog({
  decision, items, onSubmit, onClose,
}: {
  decision: PbcReviewDecision;
  items: PbcItemView[];
  onSubmit: (data: { reason?: string; newDueDate?: string }) => Promise<unknown>;
  onClose: () => void;
}) {
  const copy = COPY[decision];
  const sinCorreo = usePbcNoticesStatus(true).data?.clientNoticesEnabled === false
    && (decision === 'REJECT' || decision === 'REOPEN');
  const [reason, setReason] = useState('');
  const [newDueDate, setNewDueDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsReason = reasonRequired(decision);
  const today = salvadorDay(new Date());
  const dateOk = !newDueDate || newDueDate >= today;
  const canSubmit = !busy && dateOk && (!needsReason || reason.trim().length > 0);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit({
        ...(needsReason ? { reason: reason.trim() } : {}),
        ...(decision === 'REJECT' && newDueDate ? { newDueDate } : {}),
      });
      onClose();
    } catch (err) {
      setError(errorText(err, 'No se pudo completar la acción.'));
      setBusy(false);
    }
  };

  return (
    <Modal title={copy.title(items.length)} subtitle={copy.help} onClose={busy ? () => undefined : onClose}>
    {sinCorreo && <p className="text-sm text-amber-700">Los avisos por correo están apagados: el cliente NO recibirá ninguno. Avísale tú.</p>}
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        {items.length <= 6 ? (
          <ul className="space-y-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-700">
            {items.map((i) => <li key={i.id} className="truncate">{i.code ? `${i.code} · ` : ''}{i.title}</li>)}
          </ul>
        ) : (
          <p className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-700">{items.length} requerimientos seleccionados.</p>
        )}

        {needsReason && (
          <Field label={copy.reasonLabel} htmlFor="review-reason" help={copy.reasonHelp}>
            <textarea
              id="review-reason" rows={3} required maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)}
              className={`${INPUT_CLS} resize-none`}
            />
          </Field>
        )}

        {decision === 'REJECT' && (
          <Field
            label="Nueva fecha límite (opcional)" htmlFor="review-date"
            help="Si la indicas, todos los requerimientos con ajustes pasan a esa fecha."
            error={dateOk ? undefined : 'La nueva fecha no puede ser anterior a hoy.'}
          >
            <input id="review-date" type="date" min={today} value={newDueDate} onChange={(e) => setNewDueDate(e.target.value)} className={INPUT_CLS} />
          </Field>
        )}

        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} disabled={busy} className={BTN_SECONDARY}>Cancelar</button>
          <button type="submit" disabled={!canSubmit} className={decision === 'REJECT' ? BTN_DANGER : BTN_PRIMARY}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {copy.button}
          </button>
        </div>
      </form>
    </Modal>
  );
}
