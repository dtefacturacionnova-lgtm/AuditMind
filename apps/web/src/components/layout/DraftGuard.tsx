'use client';

import { useEffect } from 'react';
import { draftKeys } from '@/lib/drafts';

/** Los borradores se pierden al cerrar la pestaña: se pregunta antes, aunque la pantalla donde se escribieron ya no esté abierta. */
export function DraftGuard() {
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (draftKeys().length === 0) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  return null;
}
