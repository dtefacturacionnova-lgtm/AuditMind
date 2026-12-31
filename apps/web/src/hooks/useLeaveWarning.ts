'use client';

import { useEffect } from 'react';

/** El navegador pide confirmación antes de cerrar o recargar mientras haya cambios sin guardar. */
export function useLeaveWarning(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const avisar = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', avisar);
    return () => window.removeEventListener('beforeunload', avisar);
  }, [active]);
}
