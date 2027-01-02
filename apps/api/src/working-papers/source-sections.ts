import type { Prisma } from '@prisma/client';
import { celda } from './matrix-cell';
import { communicatedFindings, followUpMatrix, overdueList, ratesByArea, responseStatus, type SourceFinding } from './findings-source';
import { PAPER_TEMPLATES } from './paper-templates';

/**
 * Secciones que dependen de otro papel o de los datos del encargo.
 *  - REFERENCE_SECTIONS: son de solo lectura y se llenan al abrir el papel (antes decían «auto-generado» y nadie las llenaba).
 *  - PULLS: las escribe el auditor; «Traer de la fuente» arma una propuesta y el auditor decide si la usa.
 */
type Row = Record<string, unknown>;
type Values = Map<string, unknown>;

export const REFERENCE_SECTIONS: Record<string, string[]> = {
  'PT-MEMO':        ['S1'],
  'PT-FIN-DICT':    ['S1'],
  'PT-FIN-D02CI':   ['S1'],
  'PT-FIN-ENCARGO': ['S24'],
  'PT-A3':          ['S0', 'S9'],
  'PT-STRAT':       ['S3'],
  'PT-PROG':        ['S4'],
};

/** Columnas que resumen mejor cada tabla de origen; sin lista se usan las cuatro primeras con dato. */
const SUMMARY_COLUMNS: Record<string, string[]> = {
  'PT-A5::S1':    ['Área/Ciclo', 'Aserción principal', 'RI', 'RC', 'RMM = RI×RC', 'RMM'],
  'PT-A5::S3':    ['Descripción', 'Fuente', 'Procedimientos específicos requeridos'],
  'PT-A5::S4':    ['Área/Ciclo', 'RMM', 'Enfoque principal', 'Extensión estimada'],
  'PT-INDEP::S3': ['Factor', 'Evaluación', 'Observaciones'],
};
const MAX_ROWS = 40;

export interface HeaderData { entity: string | null; title: string; periodStart: Date | null; periodEnd: Date | null; lead: string | null; firm: string | null }
export interface SourcePaper { paperCode: string | null; code: string; sections: { sectionKey: string; value: unknown }[] }

/** «PT-COSO::S6,S7» y «PT-ITGC::S6,PT-ITGC::S7» → lista de papel y sección. */
export function parseSourceRef(ref: string): { paper: string; section: string }[] {
  let paper = '';
  return ref.split(',').map((part) => {
    const [a, b] = part.trim().split('::');
    if (b) paper = a;
    return { paper, section: b ?? a };
  });
}

const date = (d: Date) => d.toLocaleDateString('es-SV', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' });

export function headerText(h: HeaderData): string {
  const period = h.periodStart && h.periodEnd ? `del ${date(h.periodStart)} al ${date(h.periodEnd)}` : h.periodEnd ? `al ${date(h.periodEnd)}` : null;
  return [
    h.entity && `Entidad: ${h.entity}`,
    `Encargo: ${h.title}`,
    period && `Período auditado: ${period}`,
    h.lead && `Responsable del encargo: ${h.lead}`,
    h.firm && `Organización auditora: ${h.firm}`,
  ].filter(Boolean).join('\n');
}

const isRows = (v: unknown): v is Row[] => Array.isArray(v) && v.length > 0 && v.every((r) => !!r && typeof r === 'object');
const plain = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/_/g, ' ').trim() : '');

function rowLine(row: Row, columns?: string[]): string {
  if (columns) {
    const cells = [...new Set(columns.map((c) => celda(row, c)).filter(Boolean))];
    if (cells.length) return cells.join(' · ');
  }
  return Object.entries(row).filter(([k, v]) => !/^(_|#|N°|id$)/.test(k) && plain(v)).slice(0, 4).map(([k, v]) => `${k.split('(')[0].trim()}: ${plain(v)}`).join(' · ');
}

export function summarize(value: unknown, source = ''): string {
  if (!isRows(value)) return plain(value);
  const lines = value.map((r) => rowLine(r, SUMMARY_COLUMNS[source])).filter(Boolean);
  const extra = lines.length - MAX_ROWS;
  return [...lines.slice(0, MAX_ROWS).map((l) => `• ${l}`), ...(extra > 0 ? [`… y ${extra} ${extra === 1 ? 'fila' : 'filas'} más en el papel de origen.`] : [])].join('\n');
}

const valuesOf = (p: SourcePaper): Values => new Map(p.sections.map((s) => [s.sectionKey, s.value]));
const written = (v: unknown) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0);

/** El papel de esa plantilla con más secciones escritas de las pedidas (puede haber más de uno en el encargo). */
function pick(papers: SourcePaper[], code: string, keys: string[]): SourcePaper | undefined {
  const score = (p: SourcePaper) => { const v = valuesOf(p); return keys.filter((k) => written(v.get(k))).length; };
  return papers.filter((p) => p.paperCode === code).sort((a, b) => score(b) - score(a))[0];
}

/** Texto de una sección de referencia, o null si la fuente todavía no tiene datos. */
export function referenceText(ref: string, header: HeaderData, papers: SourcePaper[]): string | null {
  if (ref === 'audit::header') return headerText(header);
  const wanted = parseSourceRef(ref);
  const out: string[] = [];
  for (const { paper, section } of wanted) {
    const src = pick(papers, paper, wanted.filter((w) => w.paper === paper).map((w) => w.section));
    const text = src ? summarize(valuesOf(src).get(section), `${paper}::${section}`) : '';
    if (!text) continue;
    const label = PAPER_TEMPLATES[paper]?.find((s) => s.sectionKey === section)?.label ?? section;
    out.push(`${src!.code} — ${label}:${text.includes('\n') || text.startsWith('•') ? '\n' : ' '}${text}`);
  }
  return out.length ? out.join('\n\n') : null;
}

// ─── «Traer de la fuente» ─────────────────────────────────────────────────────

export interface Pulled { value: unknown; notes?: string[] }
interface Pull {
  from: string | null;
  /** Necesita los hallazgos del encargo (módulo de Hallazgos). */
  findings?: true;
  /** Nombre de la fuente cuando no es otro papel. */
  source?: string;
  build: (src: Values, own: Values, header: HeaderData, findings: SourceFinding[], now: Date) => Pulled | null;
}

const amount = (v: string): number => {
  const n = parseFloat(v.replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? (/^\s*\(.*\)\s*$/.test(v) ? -Math.abs(n) : n) : 0;
};
const rowsOf = (v: unknown): Row[] => (isRows(v) ? v : []);
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

interface Adjustment { ref: string; description: string; amount: number; decision: string }
/** Asientos de la Cédula de Diferencias (S4), uno por número aunque ocupe varias filas, con la decisión del cliente (S5). */
function adjustments(b08: Values): Adjustment[] {
  const groups = new Map<string, Row[]>();
  for (const r of rowsOf(b08.get('S4'))) {
    const ref = celda(r, '# AJE');
    if (ref) groups.set(ref, [...(groups.get(ref) ?? []), r]);
  }
  const sum = (rows: Row[], column: string) => rows.reduce((s, r) => s + Math.abs(amount(celda(r, column))), 0);
  return [...groups].map(([ref, rows]) => ({
    ref,
    description: rows.map((r) => celda(r, 'Descripción Técnica')).find(Boolean) ?? '',
    amount: Math.round(Math.max(sum(rows, 'Monto Debe'), sum(rows, 'Monto Haber')) * 100) / 100,
    decision: celda(rowsOf(b08.get('S5')).find((r) => celda(r, '# AJE') === ref) ?? {}, 'Decisión'),
  }));
}

export const PULLS: Record<string, Pull> = {
  // Tipo de opinión propuesto en la Cédula de Diferencias. Las dos listas no escriben igual «abstención».
  'PT-FIN-DICT::S6': {
    from: 'PT-FIN-B08',
    build: (src) => {
      const v = plain(src.get('S8')).replace(/ /g, '_');
      const map: Record<string, string> = { OPINION_SIN_MODIFICAR: 'SIN_MODIFICAR', 'ABSTENCIÓN_DE_OPINION': 'ABSTENCIÓN_DE_OPINIÓN' };
      return v ? { value: map[v] ?? v } : null;
    },
  },
  'PT-NIA260::S4': {
    from: 'PT-NIA265',
    build: (src) => {
      const rows = rowsOf(src.get('S1')).filter((r) => celda(r, 'Descripción de la deficiencia'));
      if (!rows.length) return null;
      const minor = rows.filter((r) => /menor/i.test(celda(r, 'Severidad')));
      const major = rows.filter((r) => !minor.includes(r));
      const lines = major.map((r, i) => {
        const severity = plain(celda(r, 'Severidad')).toLowerCase() || 'sin clasificar';
        const area = celda(r, 'Proceso/Área afectada');
        return `${i + 1}. ${celda(r, 'Descripción de la deficiencia')} (${[severity, area].filter(Boolean).join('; ')})`;
      });
      const unrated = major.filter((r) => !celda(r, 'Severidad')).length;
      return {
        value: [
          lines.length ? 'Deficiencias de control interno registradas en la carta de debilidades:' : 'La carta de debilidades no registra deficiencias significativas ni materiales.',
          ...lines,
          ...(minor.length ? [`Además, ${count(minor.length, 'deficiencia menor', 'deficiencias menores')}.`] : []),
        ].join('\n'),
        notes: unrated ? [`${count(unrated, 'deficiencia no tiene', 'deficiencias no tienen')} severidad en la carta: clasifíquela antes de comunicar.`] : [],
      };
    },
  },
  'PT-NIA260::S6': {
    from: 'PT-FIN-B08',
    build: (src, own) => {
      const current = rowsOf(own.get('S6'));
      const known = new Set(current.map((r) => celda(r, 'AJE / Referencia')).filter(Boolean));
      const fresh = adjustments(src).filter((a) => !known.has(a.ref)).map((a) => ({
        'AJE / Referencia': a.ref, 'Descripción': a.description, 'Monto': a.amount.toFixed(2), 'Estado': a.decision || 'Pendiente',
      }));
      if (!fresh.length) return null;
      return { value: [...current, ...fresh], notes: [`Se agregan ${count(fresh.length, 'ajuste', 'ajustes')}; las filas que ya estaban no cambian. La columna Estado es la decisión del cliente en la Cédula de Diferencias.`] };
    },
  },
  // Del mismo papel: asientos de S4 que en S5 figuran rechazados, pendientes o sin respuesta.
  'PT-FIN-B08::S6': {
    from: null,
    build: (_src, own) => {
      const all = adjustments(own);
      if (!all.length) return null;
      const partial = all.filter((a) => /parcial/i.test(a.decision)).map((a) => a.ref);
      const open = all.filter((a) => !/^acept/i.test(a.decision));
      const total = open.reduce((s, a) => s + a.amount, 0);
      return {
        value: Math.round(total * 100) / 100,
        notes: [
          `Suma ${count(open.length, 'ajuste rechazado, pendiente o sin respuesta', 'ajustes rechazados, pendientes o sin respuesta')}.`,
          ...(partial.length ? [`No incluye lo aceptado parcialmente (${partial.join(', ')}): agregue la parte que el cliente no registró.`] : []),
        ],
      };
    },
  },
  'PT-HALL-RESP::S1': { from: null, findings: true, source: 'el módulo de Hallazgos', build: (_s, own, _h, f, now) => followUpMatrix(rowsOf(own.get('S1')), f, now) },
  'PT-HALL-RESP::S2': { from: null, source: 'la matriz de S1', build: (_s, own) => ratesByArea(rowsOf(own.get('S1'))) },
  'PT-HALL-RESP::S3': { from: null, source: 'la matriz de S1', build: (_s, own) => overdueList(rowsOf(own.get('S3')), rowsOf(own.get('S1'))) },
  'PT-HALL-COM::S2':  { from: null, findings: true, source: 'el módulo de Hallazgos', build: (_s, own, _h, f) => communicatedFindings(rowsOf(own.get('S2')), f) },
  'PT-HALL-COM::S5':  {
    from: null, findings: true, source: 'el módulo de Hallazgos',
    build: (_s, own, _h, f, now) => responseStatus(rowsOf(own.get('S5')), rowsOf(own.get('S2')), f, now),
  },
  'PT-REP580::S1': { from: null, build: (_s, _o, h) => ({ value: headerText(h), notes: ['Agregue el destinatario, los firmantes y la fecha de la carta.'] }) },
  'PT-FISC-RISK::S2': {
    from: 'PT-A3',
    build: (src) => { const v = plain(src.get('S7')); return v ? { value: v } : null; },
  },
  'PT-FISC-DICT::S5': {
    from: 'PT-FISC-INDEP',
    build: (src) => {
      const parts = [plain(src.get('S5')) && `Conclusión sobre la independencia: ${plain(src.get('S5'))}.`, plain(src.get('S6'))].filter(Boolean);
      return parts.length ? { value: parts.join('\n') } : null;
    },
  },
};

// ─── Lectura ──────────────────────────────────────────────────────────────────

type Db = Pick<Prisma.TransactionClient, 'audit' | 'user' | 'workingPaper'>;

export async function loadSources(db: Db, auditId: string, paperCodes: string[]): Promise<{ header: HeaderData; papers: SourcePaper[] }> {
  const audit = await db.audit.findUniqueOrThrow({
    where:  { id: auditId },
    select: { title: true, auditPeriodStart: true, auditPeriodEnd: true, leadAuditorId: true, auditEntity: { select: { name: true } }, organization: { select: { name: true } } },
  });
  const lead = audit.leadAuditorId ? await db.user.findUnique({ where: { id: audit.leadAuditorId }, select: { name: true } }) : null;
  const papers = paperCodes.length
    ? await db.workingPaper.findMany({ where: { auditId, paperCode: { in: paperCodes } }, orderBy: { updatedAt: 'desc' }, select: { paperCode: true, code: true, sections: { select: { sectionKey: true, value: true } } } })
    : [];
  return {
    header: { entity: audit.auditEntity?.name ?? null, title: audit.title, periodStart: audit.auditPeriodStart, periodEnd: audit.auditPeriodEnd, lead: lead?.name ?? null, firm: audit.organization?.name ?? null },
    papers,
  };
}
