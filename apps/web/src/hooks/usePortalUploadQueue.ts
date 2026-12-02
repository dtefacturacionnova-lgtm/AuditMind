'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { portalApi, type PortalFile, type PortalPackage } from '@/lib/portal-api';
import { localFileProblem } from '@/lib/portal/files';
import { alreadyOnServer, itemLimitProblem } from '@/lib/portal/package';
import {
  activeCount, activeOfItem, drainQueue, isDuplicateInQueue, makeEntry, queueReducer,
  type QueueAction, type QueueEntry,
} from '@/lib/portal/upload-queue';

export interface PortalUploadQueue {
  entries: QueueEntry[];
  /** Agrega archivos a un requerimiento (o a la conversación general si `itemId` es null). `serverFiles` = los que ya tiene ese requerimiento en el servidor. */
  add: (itemId: string | null, files: File[], serverFiles: PortalFile[]) => void;
  /** Quita de la lista un archivo con error o que aún no empezó. */
  remove: (key: string) => void;
  /** Reintenta uno con error (si pudo haber llegado, primero se comprueba en el servidor para no duplicarlo). */
  retry: (key: string) => Promise<void>;
  /** Reanuda la cola (tras una conexión caída). */
  resume: () => void;
  /** En curso para un requerimiento (o para todos). */
  active: (itemId?: string | null) => number;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let seq = 0;
const newKey = () => `q${Date.now().toString(36)}-${(seq++).toString(36)}`;

/**
 * Cola de subidas del portal. Vive POR ENCIMA de la parte protegida (en la puerta, junto a los borradores): si la sesión vence a mitad, la cola se
 * pausa, el auditado vuelve a verificar su correo y la cola sigue sola con los mismos archivos, sin duplicar ninguno (lib/portal/upload-queue.ts).
 * `session` es null mientras no hay sesión vigente.
 */
export function usePortalUploadQueue(
  token: string, session: string | null, callbacks: { onSessionExpired: () => void; onTerminal: (reason: 'invalid' | 'expired') => void },
): PortalUploadQueue {
  const qc = useQueryClient();
  const queueRef = useRef<QueueEntry[]>([]);
  const [entries, setEntries] = useState<QueueEntry[]>([]);
  const sessionRef = useRef<string | null>(session);
  const cbRef = useRef(callbacks);
  const runningRef = useRef(false);
  const aliveRef = useRef(true);
  cbRef.current = callbacks;
  sessionRef.current = session;

  const dispatch = useCallback((a: QueueAction) => {
    queueRef.current = queueReducer(queueRef.current, a);
    setEntries(queueRef.current);
  }, []);

  const kick = useCallback(async () => {
    if (runningRef.current) return; // un solo motor a la vez: nunca dos subidas en paralelo
    runningRef.current = true;
    try {
      await drainQueue<QueueEntry>({
        getEntries: () => queueRef.current,
        getSession: () => sessionRef.current,
        dispatch,
        upload: (e, s) => (e.itemId ? portalApi.uploadItemFile(token, s, e.itemId, e.file) : portalApi.uploadFile(token, s, e.file)),
        // Se espera a que la lista del servidor se actualice: el archivo pasa de «Revisando» a «Listo para entregar» sin parpadear.
        afterUpload: async () => { await qc.invalidateQueries({ queryKey: ['portal'] }); },
        onSessionExpired: () => cbRef.current.onSessionExpired(),
        onTerminal: (r) => cbRef.current.onTerminal(r),
        sleep, now: () => Date.now(), isAlive: () => aliveRef.current,
      });
    } finally {
      runningRef.current = false;
    }
  }, [token, qc, dispatch]);

  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  // Al volver la sesión (o al empezar), sigue con lo que haya en cola.
  useEffect(() => {
    if (session) void kick();
  }, [session, kick]);

  const add = useCallback((itemId: string | null, files: File[], serverFiles: PortalFile[]) => {
    const now = Date.now();
    const fresh: QueueEntry[] = [];
    for (const file of files) {
      if (isDuplicateInQueue([...queueRef.current, ...fresh], itemId, file)) continue;
      const problem = localFileProblem(file)
        ?? (itemId ? itemLimitProblem(serverFiles, activeOfItem([...queueRef.current, ...fresh], itemId), file) : null);
      fresh.push(makeEntry(file, itemId, newKey(), now, problem));
    }
    if (fresh.length === 0) return;
    dispatch({ type: 'ADD', entries: fresh });
    void kick();
  }, [dispatch, kick]);

  const remove = useCallback((key: string) => dispatch({ type: 'REMOVE', key }), [dispatch]);

  const retry = useCallback(async (key: string) => {
    const e = queueRef.current.find((x) => x.key === key);
    if (!e || e.local) return;
    if (e.maybeReceived) {
      // El servidor pudo haberlo guardado: se mira su lista antes de volver a subirlo.
      try { await qc.refetchQueries({ queryKey: ['portal'] }); } catch { /* si falla, se reintenta igual */ }
      const data = qc.getQueryData<PortalPackage>(['portal']);
      if (alreadyOnServer(data?.files, e)) { dispatch({ type: 'REMOVE', key }); return; }
    }
    dispatch({ type: 'REQUEUE', key, resetAttempts: true });
    void kick();
  }, [qc, dispatch, kick]);

  const resume = useCallback(() => { void kick(); }, [kick]);
  const active = useCallback((itemId?: string | null) => activeCount(entries, itemId), [entries]);

  return { entries, add, remove, retry, resume, active };
}
