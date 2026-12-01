'use client';
import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_PAPER, PAPER_CHANGE_EVENT, PAPER_STORAGE_KEY, parsePaperChoice, readPaper, storePaper, type PaperChoice } from '@/lib/paper';

/**
 * Tamaño de papel elegido (Carta u Oficio). Empieza en carta y lee lo guardado al montar (así el HTML del servidor y el del navegador coinciden); reacciona a
 * cambios en esta pestaña y en otras.
 */
export function usePaper(): { paper: PaperChoice; setPaper: (next: PaperChoice) => void } {
  const [paper, setPaperState] = useState<PaperChoice>(DEFAULT_PAPER);

  useEffect(() => {
    setPaperState(readPaper());
    const onChange = () => setPaperState(readPaper());
    const onStorage = (e: StorageEvent) => { if (e.key === PAPER_STORAGE_KEY) setPaperState(parsePaperChoice(e.newValue)); };
    window.addEventListener(PAPER_CHANGE_EVENT, onChange);
    window.addEventListener('storage', onStorage);
    return () => { window.removeEventListener(PAPER_CHANGE_EVENT, onChange); window.removeEventListener('storage', onStorage); };
  }, []);

  const setPaper = useCallback((next: PaperChoice) => {
    storePaper(next);
    setPaperState(next);
    window.dispatchEvent(new Event(PAPER_CHANGE_EVENT));
  }, []);

  return { paper, setPaper };
}
