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
/** La fila ya recogió el trabajo que venía de otra cédula: desde entonces manda, aunque el auditor lo borre. */
const received = (r: Row) => String(r.traslado_recibido) === 'true';
/** Las filas que salen de la balanza traen variación; las escritas a mano, no. */
const fromBalance = (r: Row) => r.var_abs !== undefined;
/** Aviso que se agrega a la fila trasladada cuando la cédula de destino está firmada. */
export const lockedNote = (paperCode: string) => ` (${paperCode} está firmado: reábralo y reconsolídelo para recoger lo trasladado)`;
const SUFFIX = / \(\S+ está firmado: reábralo[^)]*\)$/;
const PREFIX = /^(Pasó a \S+|Sin cédula en B-00)( \(ajuste trasladado:[^)]*\))? — /;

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

/**
 * «Sobrescribir todo» borra el trabajo de esta cédula, pero no las marcas de traslado: sin ellas, lo que ya se recogió volvería a
 * entrar en la próxima reconsolidación, y lo enviado a otra cédula que todavía no lo recoge se perdería.
 */
export function keepTransferMarks(keys: string[], fresh: Record<string, unknown>, own: Map<string, Row[]>): Record<string, unknown> {
  const before = [...own.values()].flat();
  const taken = new Set(before.filter((r) => !isMoved(r) && received(r)).map(account));
  const rowsIn = (key: string) => (Array.isArray(fresh[key]) ? (fresh[key] as Row[]) : []);
  const present = new Set(keys.flatMap(rowsIn).map(account));
  const out = { ...fresh };
  for (const key of keys) {
    const sent = (own.get(key) ?? []).filter((r) => isMoved(r) && !present.has(account(r)));
    if (!sent.length && !rowsIn(key).some((r) => taken.has(account(r)))) continue;
    out[key] = [...rowsIn(key).map((r) => (taken.has(account(r)) ? { ...r, traslado_recibido: true } : r)), ...sent];
  }
  return out;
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
}): {
  sections: Record<string, unknown>;
  evidence: Record<string, unknown>;
  /** Cédulas que todavía muestran una cuenta que ahora está aquí (`paperId`) y cuentas que esta cédula envió (`sub-sumaria`). */
  pending: { papers: Map<string, string[]>; targets: Set<string> };
} {
  const { paperId, keys, fresh, own, others, classification, evidence, now } = input;
  const ownEvidence = evidence.get(paperId) ?? {};
  const all: PriorRow[] = [...[...own.values()].flat().map((row) => ({ paperId, row })), ...others];
  const workIn = (p: PriorRow) => hasAuditorWork(p.row, evidence.get(p.paperId) ?? {});
  const fecha = (p: PriorRow) => String((p.row.traslado as Transfer | undefined)?.fecha ?? '');
  /** De quién se toma el trabajo de una cuenta. */
  const priorOf = (code: string): PriorRow | undefined => {
    const candidates = all.filter((p) => account(p.row) === code);
    const mine = candidates.find((p) => p.paperId === paperId && !isMoved(p.row));
    if (mine && (workIn(mine) || received(mine.row))) return mine;
    const live = candidates.find((p) => p !== mine && !isMoved(p.row) && workIn(p));
    const moved = candidates.filter((p) => isMoved(p.row) && workIn(p)).sort((x, y) => fecha(y).localeCompare(fecha(x)))[0];
    return live ?? moved ?? mine ?? candidates[0];
  };

  const carriedEvidence: Record<string, unknown> = {};
  const present = new Set<string>();
  const pending = { papers: new Map<string, string[]>(), targets: new Set<string>() };
  const sections: Record<string, unknown> = { ...fresh };

  for (const key of keys) {
    const rows = fresh[key];
    if (!Array.isArray(rows)) continue;
    sections[key] = (rows as Row[]).map((row) => {
      present.add(account(row));
      for (const other of others) {
        if (account(other.row) === account(row) && !isMoved(other.row)) {
          pending.papers.set(other.paperId, [...(pending.papers.get(other.paperId) ?? []), account(row)]);
        }
      }
      const prior = priorOf(account(row));
      if (!prior) return row;
      const work = workOf(prior.row);
      const out: Row = { ...row };
      for (const f of COPIED) if (work[f] !== undefined) out[f] = work[f];
      if (prior.paperId !== paperId || received(prior.row)) out.traslado_recibido = true;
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
      // Escrita a mano (nunca vino de la balanza): no se toca.
      if (!target && !fromBalance(row)) { kept.push(row); continue; }
      const work = workOf(row);
      const description = String(row.descripcion ?? '').replace(PREFIX, '').replace(SUFFIX, '');
      const amounts = [['débito', work.ajuste_debito], ['crédito', work.ajuste_credito]]
        .filter(([, v]) => Number(v)).map(([k, v]) => `${k} ${v}`).join(', ');
      const where = target ? `Pasó a ${target}` : 'Sin cédula en B-00';
      if (target && !others.some((o) => account(o.row) === code && !isMoved(o.row))) pending.targets.add(target);
      kept.push({
        ...row,
        descripcion: `${where}${amounts ? ` (ajuste trasladado: ${amounts})` : ''} — ${description}`,
        saldo_actual: 0, saldo_anterior: 0, var_abs: 0, var_pct: 0, ajuste_debito: 0, ajuste_credito: 0,
        reclasificada_a: target ?? 'sin cédula',
        traslado: {
          ajuste_debito: work.ajuste_debito, ajuste_credito: work.ajuste_credito,
          fecha: (row.traslado as Transfer | undefined)?.fecha ?? now,
        },
      });
    }
    if (kept.length) sections[key] = [...((sections[key] as Row[] | undefined) ?? []), ...kept];
  }

  return { sections, evidence: carriedEvidence, pending };
}
