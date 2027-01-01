import { createHash } from 'crypto';

/**
 * Reconsolidar PT-MEMO y PT-PROG sin pisar lo escrito por el auditor. De cada sección se recuerda la huella de lo último que redactó la
 * IA: si el texto actual es ese mismo, nadie lo tocó y se actualiza; si no, se conserva y lo nuevo queda como propuesta para comparar.
 * Vive en `content` del papel (no necesita columnas nuevas).
 */
export const CONSOLIDATION_KEY = 'consolidacionIA';
/** Fuentes que no cupieron completas en lo que se envió a la IA; se dice en pantalla. */
export const COVERAGE_KEY = 'consolidacionCobertura';
export const PROPOSAL_REASON = 'La consolidación redactó una versión nueva. Su texto se conservó: compárelos y elija.';

interface SectionRecord { hash: string; proposal?: string }
export type ConsolidationRecord = Record<string, SectionRecord>;

const clean = (value: unknown): string => (typeof value === 'string' ? value.trim() : value == null ? '' : JSON.stringify(value));
const hashOf = (value: unknown): string => createHash('sha256').update(clean(value)).digest('hex').slice(0, 32);

export function readRecord(content: unknown): ConsolidationRecord {
  const record = (content as Record<string, unknown> | null)?.[CONSOLIDATION_KEY];
  return record && typeof record === 'object' && !Array.isArray(record) ? (record as ConsolidationRecord) : {};
}

export function planConsolidation(
  existing: Map<string, unknown>,
  fresh:    Record<string, unknown>,
  previous: ConsolidationRecord,
): { write: Record<string, unknown>; proposed: string[]; record: ConsolidationRecord } {
  const write: Record<string, unknown> = {};
  const proposed: string[] = [];
  const record: ConsolidationRecord = { ...previous };
  for (const [key, value] of Object.entries(fresh)) {
    if (!existing.has(key) || !clean(value)) continue;
    const current = existing.get(key);
    const hash = hashOf(value);
    if (!clean(current) || clean(current) === clean(value) || hashOf(current) === previous[key]?.hash) {
      write[key] = value;
      record[key] = { hash };
    } else {
      proposed.push(key);
      record[key] = { hash, proposal: clean(value) };
    }
  }
  return { write, proposed, record };
}

/** Propuesta pendiente de una sección: solo mientras su aviso siga siendo el de la consolidación. */
export function pendingProposal(
  section: { sectionKey: string; isStale: boolean; staleReason: string | null },
  record:  ConsolidationRecord,
): string | null {
  return section.isStale && section.staleReason === PROPOSAL_REASON ? record[section.sectionKey]?.proposal ?? null : null;
}
