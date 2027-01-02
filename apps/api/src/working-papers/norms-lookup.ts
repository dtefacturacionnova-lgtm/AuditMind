/**
 * Normativa consultada por los botones de IA. El auditor debe saber en qué se apoya la respuesta: qué fuentes se usaron, o que no se usó ninguna y por qué.
 */
import type { AiService } from '../ai/ai.service';
import { ragBaseFor } from './paper-ai-context';

export interface NormsHit { content: string; sectionTitle: string | null; docTitle?: string | null }
export interface NormsNote {
  /** USED: con normativa · EMPTY: se buscó y no hubo nada aplicable · FAILED: la búsqueda falló · NONE: el tipo de encargo no tiene base. */
  status: 'USED' | 'EMPTY' | 'FAILED' | 'NONE';
  /** Lo que lee el auditor. */
  text: string;
}

/** Para el prompt cuando no hubo normativa que citar. */
export const NO_NORMS_RULE = '- No se consultó normativa para esta respuesta: no cites números de artículo, norma o sección que no estén en el contexto.';

const CHECK = 'Si el texto cita una norma, verifícala en la fuente.';

export function normsNote(status: NormsNote['status'], hits: NormsHit[] = []): NormsNote {
  if (status === 'USED') {
    const sources = [...new Set(hits.map((h) => (h.docTitle || h.sectionTitle || '').trim()).filter(Boolean))].slice(0, 3);
    return { status, text: `Normativa consultada: ${sources.join('; ') || 'base de conocimiento de la firma'}.` };
  }
  const why = {
    EMPTY: 'Sin base normativa: se buscó y no se encontró nada aplicable.',
    FAILED: 'Sin base normativa: la consulta falló en este momento.',
    NONE: 'Sin base normativa: no hay normas cargadas para este tipo de auditoría.',
  }[status];
  return { status, text: `${why} ${CHECK}` };
}

/** Busca en la base del tipo de encargo. Nunca lanza: sin normativa la IA puede seguir, pero la respuesta lo dice. */
export async function lookupNorms(
  ai: Pick<AiService, 'searchRag'> | undefined, auditType: string | null | undefined, query: string, limit: number,
): Promise<{ hits: NormsHit[]; norms: NormsNote }> {
  const base = ragBaseFor(auditType);
  if (!base) return { hits: [], norms: normsNote('NONE') };
  const hits = ai ? await ai.searchRag(query, [base], limit) : null;
  if (!hits) return { hits: [], norms: normsNote('FAILED') };
  return { hits, norms: normsNote(hits.length ? 'USED' : 'EMPTY', hits) };
}
