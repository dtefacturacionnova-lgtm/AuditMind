/**
 * Borradores de lo que aún no se ha guardado, para recuperarlo si se sale de la pantalla o falla el guardado.
 * Viven en `sessionStorage`: solo en esta pestaña y hasta cerrarla, para no dejar textos del cliente en el equipo.
 */
const PREFIX = 'na-borrador:';

function storage(): Storage | null {
  try { return typeof window === 'undefined' ? null : window.sessionStorage; } catch { return null; }
}

export function readDraft<T>(key: string): T | null {
  try {
    const raw = storage()?.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch { return null; }
}

export function writeDraft(key: string, value: unknown): void {
  try { storage()?.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* sin espacio: queda el aviso al cerrar */ }
}

export function clearDraft(key: string): void {
  try { storage()?.removeItem(PREFIX + key); } catch { /* nada que borrar */ }
}

/** Claves de los borradores que empiezan con `start` (sin el prefijo interno). */
export function draftKeys(start = ''): string[] {
  const s = storage();
  if (!s) return [];
  const keys: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const key = s.key(i);
    if (key?.startsWith(PREFIX + start)) keys.push(key.slice(PREFIX.length));
  }
  return keys.sort();
}

export function clearAllDrafts(): void {
  draftKeys().forEach(clearDraft);
}
