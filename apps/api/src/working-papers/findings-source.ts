import type { Finding, FindingAction, Prisma } from '@prisma/client';
import { overdueCutoff } from '../pbc/pbc-reminders.util';
import { daysLate } from '../common/utils/deadline.util';
import { APPROVED_OPEN_FINDING } from '../common/utils/finding-status.util';
import { celda, columnaEn } from './matrix-cell';

/**
 * Seguimiento de hallazgos (PT-HALL-RESP y PT-HALL-COM) armado desde el módulo de Hallazgos. Cada fila guarda el id de su hallazgo:
 * al volver a traer se actualizan los hechos (estado, fechas, respuesta) y se respeta lo que el auditor escribió.
 */
type Row = Record<string, unknown>;
export type SourceFinding = Pick<Finding, 'id' | 'title' | 'condition' | 'criteria' | 'effect' | 'recommendation' | 'severity' | 'status' | 'managementResponse' | 'dueDate'>
  & { workingPaper: { title: string } | null; actions: Pick<FindingAction, 'dueDate' | 'status'>[] };

const RISK: Record<string, string> = { CRITICAL: 'Alto', HIGH: 'Alto', MEDIUM: 'Medio', LOW: 'Bajo', INFORMATIONAL: 'Bajo' };
const RISK_ORDER = ['Alto', 'Medio', 'Bajo'];
const IN_PREPARATION = ['DRAFT', 'IN_REVIEW'];
const STATE = 'Estado actual (Cerrado ✓ / Vigente ⏳ / Vencido ⚠ / Reabierto 🔄)';
const POSITION = 'Posición área (Acepta/Rechaza/Parcial)';
const PLAN = 'Plan de acción (Sí/No/N/A)';
const ANSWER = 'Respuesta recibida (Sí/No/Fecha)';
const RISK_COLUMN = 'Riesgo (Alto/Medio/Bajo)';

const day = (d: Date) => d.toISOString().slice(0, 10).split('-').reverse().join('/');
const short = (t: string, max = 220) => { const s = t.replace(/\s+/g, ' ').trim(); return s.length > max ? `${s.slice(0, max - 1)}…` : s; };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const idOf = (r: Row) => celda(r, 'ID', 'ID Hallazgo');

/** Compromiso vigente: el vencido más antiguo; si no hay, el último pendiente. Misma regla de vencimiento que el tablero y el Comité. */
function commitment(f: SourceFinding, now: Date): { date: Date | null; late: number } {
  const dates = [...f.actions.filter((a) => a.status !== 'COMPLETED').map((a) => a.dueDate), ...(f.dueDate ? [f.dueDate] : [])].sort((a, b) => +a - +b);
  if (APPROVED_OPEN_FINDING.notIn.includes(f.status)) return { date: dates.at(-1) ?? null, late: 0 };
  const overdue = dates.find((d) => d < overdueCutoff(now));
  return overdue ? { date: overdue, late: daysLate(overdue, now) } : { date: dates.at(-1) ?? null, late: 0 };
}

/** «H-001 — Compras»: así titula la sincronización de PT-HALL. */
const titled = (f: SourceFinding) => /^(H[-\w]*\d)(?: — (.+))?$/.exec(f.title);
const area = (f: SourceFinding) => titled(f)?.[2] ?? f.workingPaper?.title ?? '';
const summary = (f: SourceFinding) => (titled(f) ? short(f.condition) : f.title);

/** El ID del hallazgo es el mismo en la carta y en la cédula: sale del título de PT-HALL o de su orden en el encargo. */
function identifiers(findings: SourceFinding[], rows: Row[]): Map<string, string> {
  const ids = new Map<string, string>();
  for (const r of rows) if (r['_findingId'] && idOf(r)) ids.set(String(r['_findingId']), idOf(r));
  const used = new Set([...rows.map(idOf), ...findings.map((f) => titled(f)?.[1] ?? '')]);
  findings.forEach((f, i) => {
    if (ids.has(f.id)) return;
    let n = i + 1;
    const code = () => `H-${String(n).padStart(3, '0')}`;
    if (!titled(f)) while (used.has(code())) n++;
    const id = titled(f)?.[1] ?? code();
    used.add(id);
    ids.set(f.id, id);
  });
  return ids;
}

/** Filas nuevas al final y, en las que ya estaban, solo los hechos del módulo; lo demás se llena únicamente si está vacío. */
function merge(current: Row[], findings: SourceFinding[], facts: (f: SourceFinding) => Row, first: (f: SourceFinding) => Row) {
  const byId = new Map(findings.map((f) => [f.id, f]));
  const known = new Set(current.map((r) => r['_findingId']));
  let updated = 0;
  const kept = current.map((r) => {
    const f = byId.get(String(r['_findingId'] ?? ''));
    if (!f) return r;
    const out = { ...r };
    for (const [k, v] of Object.entries(first(f))) if (!celda(r, k)) out[columnaEn(r, k)] = v;
    for (const [k, v] of Object.entries(facts(f))) out[columnaEn(r, k)] = v;
    if (Object.entries(out).some(([k, v]) => String(v ?? '') !== String(r[k] ?? ''))) updated++;
    return out;
  });
  const fresh = findings.filter((f) => !known.has(f.id));
  const model = current[0] ?? {};
  const added = fresh.map((f) => {
    const row: Row = { _findingId: f.id };
    for (const [k, v] of Object.entries({ ...first(f), ...facts(f) })) row[columnaEn(model, k)] = v;
    return row;
  });
  return { value: [...kept, ...added], added: added.length, updated };
}

const report = (added: number, updated: number, findings: SourceFinding[]) => {
  const drafts = findings.filter((f) => IN_PREPARATION.includes(f.status)).length;
  return [
    `Se agregan ${plural(added, 'fila', 'filas')} y se ${updated === 1 ? 'actualiza' : 'actualizan'} ${updated}. Lo escrito a mano se conserva.`,
    ...(drafts ? [`${plural(drafts, 'hallazgo en borrador o revisión no se trae', 'hallazgos en borrador o revisión no se traen')}: apruébelos primero en Hallazgos.`] : []),
  ];
};
const approved = (findings: SourceFinding[]) => findings.filter((f) => !IN_PREPARATION.includes(f.status));
const result = (m: ReturnType<typeof merge>, findings: SourceFinding[], extra: string[] = []) =>
  (m.added + m.updated ? { value: m.value, notes: [...report(m.added, m.updated, findings), ...extra] } : null);

export function followUpMatrix(current: Row[], findings: SourceFinding[], now: Date) {
  const ids = identifiers(findings, current);
  const facts = (f: SourceFinding): Row => {
    const { date, late } = commitment(f, now);
    return {
      [PLAN]: f.actions.length ? 'Sí' : 'No',
      'Fecha compromiso': date ? day(date) : '',
      [STATE]: f.status === 'CLOSED' ? 'Cerrado ✓' : f.status === 'ACCEPTED_RISK' ? 'Riesgo aceptado' : late ? 'Vencido ⚠' : 'Vigente ⏳',
      'Días vencido (si aplica)': late ? String(late) : '',
      ...(f.managementResponse?.trim() ? { [ANSWER]: 'Sí' } : {}),
    };
  };
  const first = (f: SourceFinding): Row => ({
    'ID (H-001…)': ids.get(f.id), 'Área / Ciclo': area(f), 'Descripción resumida (máx. 1 línea)': summary(f), [RISK_COLUMN]: RISK[f.severity], [ANSWER]: 'No',
  });
  return result(merge(current, approved(findings), facts, first), findings,
    ['Complete lo que el módulo no registra: fecha de comunicación, plazo de respuesta y posición del área.']);
}

const state = (r: Row) => celda(r, STATE);
const yes = (v: string) => !!v && !/^(no|n\/a)$/i.test(v);

/** Conteos por área, calculados con la matriz de S1 del mismo papel. */
export function ratesByArea(matrix: Row[]) {
  const rows = matrix.filter(idOf);
  if (!rows.length) return null;
  const line = (label: string, group: Row[]): Row => {
    const n = (test: (r: Row) => boolean) => String(group.filter(test).length);
    const closed = group.filter((r) => /^cerrado/i.test(state(r))).length;
    return {
      'Área / Proceso': label,
      '# Total hallazgos': String(group.length),
      '# Alto riesgo': n((r) => celda(r, RISK_COLUMN) === 'Alto'),
      '# Respondidos': n((r) => yes(celda(r, ANSWER))),
      '# Aceptados': n((r) => /^acepta/i.test(celda(r, POSITION))),
      '# Rechazados': n((r) => /^rechaza/i.test(celda(r, POSITION))),
      '# Con plan de acción': n((r) => yes(celda(r, PLAN))),
      '# Cerrados': String(closed),
      '# Vigentes': n((r) => /^(vigente|reabierto)/i.test(state(r))),
      '# Vencidos': n((r) => /^vencido/i.test(state(r))),
      '% Completado (= Cerrados/Total)': `${Math.round((closed / group.length) * 100)}%`,
    };
  };
  const areas = new Map<string, Row[]>();
  for (const r of rows) { const a = celda(r, 'Área / Ciclo') || 'Sin área'; areas.set(a, [...(areas.get(a) ?? []), r]); }
  const risk = rows.filter((r) => /^riesgo aceptado/i.test(state(r))).length;
  const blank = rows.filter((r) => !state(r)).length;
  return {
    value: [...[...areas].map(([a, g]) => line(a, g)), line('Total', rows)],
    notes: [
      'Se calcula con la matriz de S1 y reemplaza esta tabla completa.',
      ...(risk ? [`${plural(risk, 'hallazgo con riesgo aceptado no cuenta', 'hallazgos con riesgo aceptado no cuentan')} como cerrado ni como vigente.`] : []),
      ...(blank ? [`${plural(blank, 'hallazgo no tiene', 'hallazgos no tienen')} estado en S1.`] : []),
    ],
  };
}

/** Vencidos de la matriz de S1; los contactos y el escalamiento los escribe el auditor. */
export function overdueList(current: Row[], matrix: Row[]) {
  const overdue = matrix.filter((r) => idOf(r) && /^vencido/i.test(state(r)));
  const known = new Map(current.map((r) => [idOf(r), r]));
  const live = new Map(overdue.map((r) => [idOf(r), r]));
  let updated = 0;
  const kept = current.map((r) => {
    const source = live.get(idOf(r));
    const late = source ? celda(source, 'Días vencido') : '';
    if (!late || late === celda(r, 'Días vencido')) return r;
    updated++;
    return { ...r, [columnaEn(r, 'Días vencido')]: late };
  });
  const added = overdue.filter((r) => !known.has(idOf(r))).map((r): Row => ({
    'ID': idOf(r), 'Descripción': celda(r, 'Descripción resumida'), 'Fecha límite original': celda(r, 'Fecha compromiso') || celda(r, 'Fecha límite respuesta'),
    'Días vencido': celda(r, 'Días vencido'), [RISK_COLUMN]: celda(r, RISK_COLUMN), 'Área responsable': celda(r, 'Área / Ciclo'),
  }));
  if (!added.length && !updated) return null;
  const settled = current.filter((r) => idOf(r) && !live.has(idOf(r))).map(idOf);
  return {
    value: [...kept, ...added],
    notes: [
      `Sale de los hallazgos vencidos en S1: ${plural(added.length, 'fila nueva', 'filas nuevas')}, ${updated} con días actualizados.`,
      ...(settled.length ? [`Ya no figuran vencidos en S1: ${settled.join(', ')}. Sus filas se conservan.`] : []),
    ],
  };
}

export function communicatedFindings(current: Row[], findings: SourceFinding[]) {
  const ids = identifiers(findings, current);
  const sorted = [...approved(findings)].sort((a, b) => RISK_ORDER.indexOf(RISK[a.severity]) - RISK_ORDER.indexOf(RISK[b.severity]));
  const first = (f: SourceFinding): Row => ({
    'ID (H-001…)': ids.get(f.id), 'Área / Proceso': area(f), 'Descripción resumida de la condición (max 2 líneas)': short(f.condition),
    'Criterio aplicable (cita breve)': short(f.criteria), 'Efecto principal': short(f.effect),
    'Calificación de riesgo (Alto / Medio / Bajo)': RISK[f.severity], 'Recomendación resumida (acción clave)': short(f.recommendation),
  });
  return result(merge(current, sorted, () => ({}), first), findings, ['Los textos largos se recortan: revise la redacción antes de enviar la carta.']);
}

/** Solo de los hallazgos que la carta comunica (S2). */
export function responseStatus(current: Row[], letter: Row[], findings: SourceFinding[], now: Date) {
  const ids = identifiers(findings, letter);
  const listed = new Set(letter.map((r) => r['_findingId']));
  const facts = (f: SourceFinding): Row => {
    const { date } = commitment(f, now);
    return {
      ...(f.managementResponse?.trim() ? { 'Respuesta recibida (Sí / No / Parcial)': 'Sí' } : {}),
      'Plan de acción presentado (Sí / No)': f.actions.length ? 'Sí' : 'No',
      ...(date ? { 'Fecha de Implementación': day(date) } : {}),
    };
  };
  const first = (f: SourceFinding): Row => ({ 'ID Hallazgo': ids.get(f.id), 'Respuesta recibida (Sí / No / Parcial)': 'No' });
  return result(merge(current, findings.filter((f) => listed.has(f.id)), facts, first), [],
    ['La posición del área, la adecuación del plan y la acción del auditor las completa usted.']);
}

export const loadFindings = (db: Pick<Prisma.TransactionClient, 'finding'>, auditId: string): Promise<SourceFinding[]> =>
  db.finding.findMany({
    where:   { auditId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select:  {
      id: true, title: true, condition: true, criteria: true, effect: true, recommendation: true, severity: true, status: true,
      managementResponse: true, dueDate: true, workingPaper: { select: { title: true } }, actions: { select: { dueDate: true, status: true } },
    },
  });
