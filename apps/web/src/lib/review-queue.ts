export interface ReviewPaper { id: string; code: string; title: string; auditId: string; auditTitle: string }

/**
 * Dónde va el revisor en su lista de papeles por revisar y cuál sigue. Se avanza en el orden de la lista y al final se vuelve al principio.
 * Si el papel abierto ya no está (se acaba de aprobar o devolver), sigue el primero de su mismo encargo, o el primero de la lista.
 */
export function reviewStep(queue: ReviewPaper[], currentId: string, auditId?: string): { position: number | null; total: number; next: ReviewPaper | null } {
  const at = queue.findIndex((p) => p.id === currentId);
  const others = queue.filter((p) => p.id !== currentId);
  if (at < 0) return { position: null, total: queue.length, next: others.find((p) => p.auditId === auditId) ?? others[0] ?? null };
  return { position: at + 1, total: queue.length, next: queue[at + 1] ?? others[0] ?? null };
}
