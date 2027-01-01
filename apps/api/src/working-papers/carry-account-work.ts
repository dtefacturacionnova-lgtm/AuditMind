/**
 * Reconsolidar cédulas sumarias sin perder lo que el auditor anotó por cuenta, aunque la cuenta cambie de cédula.
 *
 * La fila con trabajo que sale de una cédula se queda marcada, con saldos y ajustes en cero (para no contarlos dos veces); los
 * ajustes se guardan aparte hasta que la cédula de destino los recoja. Así el orden en que se reconsolidan no importa.
 */
type Row = Record<string, unknown>;
type Transfer = { ajuste_debito?: unknown; ajuste_credito?: unknown; fecha?: string };
export interface PriorRow { paperId: string; row: Row }

const COPIED = ['id', 'nota_auditor', 'ajuste_debito', 'ajuste_credito', 'attachments'] as const;

const account = (r: Row) => (typeof r.cuenta === 'string' ? r.cuenta : '');
const isMoved = (r: Row) => !!r.reclasificada_a;

export function hasAuditorWork(row: Row, evidence: Record<string, unknown>): boolean {
  const transfer = (row.traslado ?? {}) as Transfer;
  const linked = evidence[String(row.id ?? '')] as { attachments?: unknown[] } | undefined;
  return !!String(row.nota_auditor ?? '').trim()
    || [row.ajuste_debito, row.ajuste_credito, transfer.ajuste_debito, transfer.ajuste_credito].some((v) => Number(v) > 0 || Number(v) < 0)
    || (Array.isArray(row.attachments) && row.attachments.length > 0)
    || !!linked?.attachments?.length;
}

/** Los datos del auditor de una fila, esté en su cédula o ya trasladada. */
function workOf(row: Row): Row {
  if (!isMoved(row)) return row;
  const transfer = (row.traslado ?? {}) as Transfer;
  return { ...row, ajuste_debito: transfer.ajuste_debito, ajuste_credito: transfer.ajuste_credito };
}

export function carryAccountWork(input: {
  paperId: string;
  keys: string[];
  fresh: Record<string, unknown>;
  /** Filas guardadas hoy en esta cédula, por sección. */
  own: Map<string, Row[]>;
  /** Filas guardadas en las demás cédulas sumarias del encargo. */
  others: PriorRow[];
  /** cuenta → sub-sumaria según la clasificación vigente de B-00. */
  classification: Map<string, string>;
  /** Adjuntos por fila de cada cédula (`content.accountScheduleEvidence`). */
  evidence: Map<string, Record<string, unknown>>;
  now: string;
}): { sections: Record<string, unknown>; evidence: Record<string, unknown> } {
  const { paperId, keys, fresh, own, others, classification, evidence, now } = input;
  const ownEvidence = evidence.get(paperId) ?? {};
  const all: PriorRow[] = [...[...own.values()].flat().map((row) => ({ paperId, row })), ...others];
  const workIn = (p: PriorRow) => hasAuditorWork(p.row, evidence.get(p.paperId) ?? {});
  const rank = (p: PriorRow) => [
    workIn(p) ? 1 : 0, isMoved(p.row) ? 0 : 1, p.paperId === paperId ? 1 : 0, String((p.row.traslado as Transfer | undefined)?.fecha ?? ''),
  ] as const;
  const better = (a: PriorRow, b: PriorRow) => {
    const [x, y] = [rank(a), rank(b)];
    const i = x.findIndex((v, n) => v !== y[n]);
    return i === -1 ? 0 : x[i] > y[i] ? -1 : 1;
  };

  const carriedEvidence: Record<string, unknown> = {};
  const present = new Set<string>();
  const sections: Record<string, unknown> = { ...fresh };

  for (const key of keys) {
    const rows = fresh[key];
    if (!Array.isArray(rows)) continue;
    sections[key] = (rows as Row[]).map((row) => {
      present.add(account(row));
      const prior = all.filter((p) => account(p.row) === account(row)).sort(better)[0];
      if (!prior) return row;
      const work = workOf(prior.row);
      const out: Row = { ...row };
      for (const f of COPIED) if (work[f] !== undefined) out[f] = work[f];
      const id = String(work.id ?? '');
      const linked = evidence.get(prior.paperId)?.[id];
      if (prior.paperId !== paperId && id && linked && !ownEvidence[id]) carriedEvidence[id] = linked;
      return out;
    });
  }

  for (const key of keys) {
    const kept: Row[] = [];
    for (const row of own.get(key) ?? []) {
      const code = account(row);
      if (!code || present.has(code) || !hasAuditorWork(row, ownEvidence)) continue;
      const target = classification.get(code);
      const rewritten = ((sections[key] as Row[] | undefined) ?? []).some((r) => account(r) === code);
      if (rewritten) continue;
      // Fuera de la balanza clasificada: se trata como fila escrita a mano y no se toca.
      if (!target) { kept.push(row); continue; }
      const work = workOf(row);
      const description = String(row.descripcion ?? '').replace(/^Pasó a \S+ — /, '');
      kept.push({
        ...row,
        descripcion: `Pasó a ${target} — ${description}`,
        saldo_actual: 0, saldo_anterior: 0, var_abs: 0, var_pct: 0, ajuste_debito: 0, ajuste_credito: 0,
        reclasificada_a: target,
        traslado: {
          ajuste_debito: work.ajuste_debito, ajuste_credito: work.ajuste_credito,
          fecha: (row.traslado as Transfer | undefined)?.fecha ?? now,
        },
      });
    }
    if (kept.length) sections[key] = [...((sections[key] as Row[] | undefined) ?? []), ...kept];
  }

  return { sections, evidence: carriedEvidence };
}
