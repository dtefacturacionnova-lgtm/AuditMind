'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/pbc/ConfirmDialog';

interface Removal {
  title: string;
  /** Qué se pierde y si se puede recuperar. */
  detail: string;
  confirmLabel?: string;
  run: () => Promise<unknown>;
}

/** Pregunta antes de quitar algo. Si falla, el motivo se ve en el mismo aviso. `dialog` va en el JSX de la pantalla. */
export function useConfirmRemove() {
  const [removal, setRemoval] = useState<Removal | null>(null);
  const dialog = removal && (
    <ConfirmDialog title={removal.title} confirmLabel={removal.confirmLabel ?? 'Quitar'} tone="danger" onConfirm={removal.run} onClose={() => setRemoval(null)}>
      <p>{removal.detail}</p>
    </ConfirmDialog>
  );
  return { askRemove: setRemoval, dialog };
}
