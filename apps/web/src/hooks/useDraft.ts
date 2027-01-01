'use client';

import { useEffect, useRef } from 'react';
import { clearDraft, writeDraft } from '@/lib/drafts';

/**
 * Mientras haya cambios sin guardar deja una copia en `lib/drafts`, y la borra cuando se guardan o se deshacen.
 * Recuperarla (`readDraft`) le toca a la pantalla, antes de marcarse con cambios: aquí nunca se borra un borrador que no se haya mostrado.
 */
export function useDraft(key: string | null, dirty: boolean, value: unknown) {
  const written = useRef<string | null>(null);
  useEffect(() => {
    if (!key) return;
    if (dirty) {
      writeDraft(key, value);
      written.current = key;
    } else if (written.current === key) {
      clearDraft(key);
      written.current = null;
    }
  }, [key, dirty, value]);
}
