'use client';

import { useState } from 'react';
import { Flag } from 'lucide-react';
import type { PortalItem } from '@/lib/portal-api';
import { NOTE_MAX, doneProblem, plural } from '@/lib/portal/package';
import { secondaryButton } from '@/components/signature/ui';
import { PortalDialog } from './PortalDialog';
import { PORTAL_TEXTAREA } from './shared';

/**
 * «Terminé este paquete» (decisión D2): se puede pulsar aunque queden requerimientos, pero entonces hay que explicar qué falta y por qué.
 * Avisa al equipo y pausa los recordatorios hasta que el equipo rechace, reabra o agregue algo.
 */
export function PortalDoneButton({ awaiting, unsent, note, onNote, onConfirm }: {
  awaiting: PortalItem[];
  /** Requerimientos con archivos subidos que todavía no se entregan. */
  unsent: PortalItem[]; note: string; onNote: (v: string) => void;
  /** Devuelve un mensaje de error o null si salió bien. */
  onConfirm: (note: string) => Promise<string | null>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = doneProblem(awaiting.length, note);
  const SHOWN = 8;

  const finish = async () => {
    setBusy(true);
    setError(null);
    const err = await onConfirm(note.trim());
    setBusy(false);
    if (err) setError(err); else setOpen(false);
  };

  return (
    <div className="rounded-nc border border-nc-line bg-nc-panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-nc-text">¿Ya no tienes más que entregar?</p>
          <p className="mt-0.5 text-xs text-nc-muted">Avísale al equipo auditor que terminaste. Si algo falta, explícalo en una nota.</p>
        </div>
        <button type="button" onClick={() => { setError(null); setOpen(true); }} className={secondaryButton}>
          <Flag className="h-4 w-4" aria-hidden="true" /> Terminé este paquete
        </button>
      </div>

      {open && (
        <PortalDialog
          title="Terminé este paquete" confirmLabel="Sí, terminé" busyLabel="Enviando…" busy={busy} confirmDisabled={!!problem || unsent.length > 0}
          error={error} onConfirm={() => void finish()} onCancel={() => setOpen(false)}
        >
          {unsent.length > 0 && (
            <p className="text-nc-danger">
              Hay archivos subidos sin entregar en: {unsent.map((i) => i.code || i.title).join(', ')}. Pulsa «Entregar» en cada uno (o quítalos) antes de avisar: lo
              que no se entrega se elimina a los pocos días.
            </p>
          )}
          {awaiting.length > 0 ? (
            <>
              <p>Todavía {awaiting.length === 1 ? 'queda' : 'quedan'} <strong>{plural(awaiting.length, 'requerimiento', 'requerimientos')}</strong> sin entregar:</p>
              <ul className="max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5 text-xs text-nc-muted">
                {awaiting.slice(0, SHOWN).map((i) => <li key={i.id} className="break-words">{i.code ? `${i.code} · ` : ''}{i.title}</li>)}
                {awaiting.length > SHOWN && <li>y {awaiting.length - SHOWN} más</li>}
              </ul>
              <div>
                <label htmlFor="portal-done-note" className="mb-1 block text-xs font-medium text-nc-muted">Explica qué falta y por qué (obligatorio)</label>
                <textarea
                  id="portal-done-note" rows={3} value={note} maxLength={NOTE_MAX} onChange={(e) => onNote(e.target.value)}
                  placeholder="Escribe qué falta, por qué y, si lo sabes, cuándo lo entregarás." className={PORTAL_TEXTAREA}
                />
                {problem && note.trim().length > 0 && <p className="mt-1 text-xs text-nc-danger">{problem}</p>}
              </div>
            </>
          ) : (
            <p>Vas a avisar al equipo auditor que ya entregaste todo lo que se pidió.</p>
          )}
          <p className="text-xs text-nc-muted">El equipo recibirá un aviso para revisar. Si necesita algo más, te lo indicará aquí mismo.</p>
        </PortalDialog>
      )}
    </div>
  );
}
