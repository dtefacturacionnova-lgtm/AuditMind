// Una sola definición de en qué punto está un papel (estados nuevos y antiguos).
import { WorkingPaperStatus as E } from '@prisma/client';

export const PAPELES_ABIERTOS: E[] = [E.NOT_STARTED, E.DRAFT, E.IN_PROGRESS, E.RETURNED];
export const PAPELES_EN_REVISION: E[] = [E.PENDING_REVIEW, E.IN_REVIEW, E.REVIEWED];
export const PAPELES_TERMINADOS: E[] = [E.SIGNED_OFF, E.CLOSED, E.APPROVED, E.ARCHIVED];

/** «A,B» → lista de estados válidos (los desconocidos se ignoran). */
export function estadosDeFiltro(filtro: string | undefined): E[] {
  const validos = new Set<string>(Object.values(E));
  return (filtro ?? '').split(',').map(s => s.trim()).filter(s => validos.has(s)) as E[];
}
