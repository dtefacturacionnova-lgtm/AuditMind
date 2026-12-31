'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useUpdateSection } from './useWorkingPaperGraph';
import { useLeaveWarning } from './useLeaveWarning';
import { createSaveQueue } from '@/lib/save-queue';

/** Guardado de las secciones de un papel: ver `lib/save-queue.ts`. */
export function useSectionSaves(paperId: string) {
  const update = useUpdateSection();
  const mutate = useRef(update.mutateAsync);
  mutate.current = update.mutateAsync;
  const [, setVuelta] = useState(0);

  const cola = useMemo(() => createSaveQueue({
    save: (sectionKey, value) => mutate.current({ paperId, sectionKey, value }),
    onChange: () => setVuelta(v => v + 1),
  }), [paperId]);

  useEffect(() => () => { cola.flush(); cola.retry(); }, [cola]); // al salir del papel se envía lo pendiente

  const pendientes = cola.all();
  useLeaveWarning(pendientes.length > 0);

  return { cola, pendientes };
}
