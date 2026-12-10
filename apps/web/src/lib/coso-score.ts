/**
 * Cálculo del puntaje ponderado del SCI (PT-COSO) en el cliente. Es la misma
 * matemática que `apps/api/src/committee/coso-score.util.ts` (servidor, PDF y
 * Comité): si se cambia una, se cambia la otra. Aquí vive aparte del componente
 * para poder probarla sin React.
 *
 * Confianza de un Principio = Sí / (Sí + No), N-A fuera. Riesgo = 4 − confianza×3.
 * Componente = promedio de riesgos × peso (25/25/20/15/15). Total 100–400, solo
 * cuando los 5 componentes tienen al menos una pregunta Sí/No contestada.
 */

const ACCENT_MAP: Record<string, string> = { á: 'a', é: 'e', í: 'i', ó: 'o', ú: 'u', ñ: 'n', ü: 'u' };
export function normalize(s: string): string {
  return s.toLowerCase().split('').map(ch => ACCENT_MAP[ch] ?? ch).join('');
}
export function findKey(row: Record<string, unknown>, patterns: string[]): string | undefined {
  const keys = Object.keys(row);
  for (const p of patterns) {
    const found = keys.find(k => normalize(k).includes(p));
    if (found) return found;
  }
  return undefined;
}
/** "Sí" / "No" / "N-A" (o "N/A") — cualquier otra cosa cuenta como sin contestar. */
export function normAnswer(raw: unknown): 'si' | 'no' | 'na' | null {
  const n = normalize(String(raw ?? '')).replace(/[^a-z]/g, '');
  if (n === 'si') return 'si';
  if (n === 'no') return 'no';
  if (n === 'na') return 'na';
  return null;
}

export interface CosoComponentMeta { sectionKey: string; label: string; short: string; weight: number }

export const COSO_COMPONENTS: CosoComponentMeta[] = [
  { sectionKey: 'S1', label: 'Entorno de Control',           short: 'Entorno',   weight: 25 },
  { sectionKey: 'S2', label: 'Evaluación de Riesgos',         short: 'Riesgos',   weight: 25 },
  { sectionKey: 'S3', label: 'Actividades de Control',        short: 'Controles', weight: 20 },
  { sectionKey: 'S4', label: 'Información y Comunicación',    short: 'Info/Com.', weight: 15 },
  { sectionKey: 'S5', label: 'Actividades de Monitoreo',      short: 'Monitoreo', weight: 15 },
];

/**
 * Bandas por COTA SUPERIOR INCLUSIVA, sin huecos y con decimales:
 * ≤175 Efectivo · >175 y ≤250 Confiable · >250 y ≤325 Poco Confiable · >325 No Confiable.
 * `min`/`max` solo rotulan y dimensionan la barra; `pointsLabel` es el texto para el auditor.
 */
export interface CosoBandDef { min: number; max: number; upTo: number; confMin: number; confMax: number; label: string; pointsLabel: string }
export const COSO_BAND_DEFS: CosoBandDef[] = [
  { min: 100, max: 175, upTo: 175,      confMin: 75, confMax: 100, label: 'Efectivo',       pointsLabel: 'hasta 175' },
  { min: 176, max: 250, upTo: 250,      confMin: 50, confMax: 74,  label: 'Confiable',      pointsLabel: 'más de 175 hasta 250' },
  { min: 251, max: 325, upTo: 325,      confMin: 25, confMax: 49,  label: 'Poco Confiable', pointsLabel: 'más de 250 hasta 325' },
  { min: 326, max: 400, upTo: Infinity, confMin: 0,  confMax: 24,  label: 'No Confiable',   pointsLabel: 'más de 325 hasta 400' },
];

/** 1 decimal: la cifra que se muestra. Clasifique con `cosoBandFor(cosoRound1(total))` para que cifra y banda no se contradigan. */
export function cosoRound1(score: number): number {
  return Math.round(score * 10) / 10;
}
export function cosoBandFor(score: number): CosoBandDef {
  return COSO_BAND_DEFS.find(b => score <= b.upTo) ?? COSO_BAND_DEFS[COSO_BAND_DEFS.length - 1];
}

export interface CosoPrincipleResult {
  principio: string; short: string; confidencePct: number | null; risk: number | null; answered: number; total: number;
}
export interface CosoComponentResult extends CosoComponentMeta {
  principles: CosoPrincipleResult[];
  avg: number | null;
  puntaje: number | null;
  confidencePct: number | null;
  answeredPrinciples: number;
  totalPrinciples: number;
  /** Al menos una pregunta Sí/No contestada. Sin evaluar ⇒ no aporta puntaje ni banda. */
  evaluated: boolean;
}

/** `value` = el valor crudo (arreglo de filas) de la sección MATRIX S1..S5. */
export function computeCosoComponent(value: unknown, meta: CosoComponentMeta): CosoComponentResult {
  const rows = Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
  const principioKey = rows.length > 0 ? findKey(rows[0], ['principio']) : undefined;
  const respuestaKey = rows.length > 0 ? findKey(rows[0], ['respuesta']) : undefined;

  const order: string[] = [];
  const byPrincipio = new Map<string, { si: number; no: number; total: number }>();
  for (const r of rows) {
    const principio = principioKey ? String(r[principioKey] ?? '').trim() : '';
    if (!principio) continue;
    if (!byPrincipio.has(principio)) { byPrincipio.set(principio, { si: 0, no: 0, total: 0 }); order.push(principio); }
    const stat = byPrincipio.get(principio)!;
    stat.total += 1;
    const ans = respuestaKey ? normAnswer(r[respuestaKey]) : null;
    if (ans === 'si') stat.si += 1;
    if (ans === 'no') stat.no += 1;
  }

  const principles: CosoPrincipleResult[] = order.map(principio => {
    const stat = byPrincipio.get(principio)!;
    const answered = stat.si + stat.no;
    const confidencePct = answered > 0 ? (stat.si / answered) * 100 : null;
    const risk = confidencePct !== null ? 4 - (confidencePct / 100) * 3 : null;
    const m = principio.match(/^(P\d+)/);
    return { principio, short: m ? m[1] : principio, confidencePct, risk, answered, total: stat.total };
  });

  const scored = principles.filter((p): p is CosoPrincipleResult & { risk: number } => p.risk !== null);
  const avg = scored.length > 0 ? scored.reduce((s, p) => s + p.risk, 0) / scored.length : null;
  const puntaje = avg !== null ? avg * meta.weight : null;
  const confidencePct = avg !== null ? ((4 - avg) / 3) * 100 : null;

  return {
    ...meta, principles, avg, puntaje, confidencePct,
    answeredPrinciples: scored.length, totalPrinciples: principles.length, evaluated: scored.length > 0,
  };
}

export interface CosoTotals {
  componentData: CosoComponentResult[];
  componentsEvaluated: number;
  componentsTotal: number;
  /** Los 5 componentes evaluados: solo entonces existen puntaje total, confianza y banda. */
  complete: boolean;
  totalAnswered: number;
  totalPrinciples: number;
  anyData: boolean;
  totalScore: number | null;
  totalConfidencePct: number | null;
  band: CosoBandDef | null;
}

/** `valueOf(sectionKey)` devuelve el valor crudo de esa sección (o undefined). */
export function computeCosoTotals(valueOf: (sectionKey: string) => unknown): CosoTotals {
  const componentData = COSO_COMPONENTS.map(c => computeCosoComponent(valueOf(c.sectionKey), c));
  const componentsEvaluated = componentData.filter(c => c.evaluated).length;
  const complete = componentsEvaluated === componentData.length;
  const raw = complete ? componentData.reduce((s, c) => s + (c.puntaje ?? 0), 0) : null;
  const totalScore = raw !== null ? cosoRound1(raw) : null;
  return {
    componentData, componentsEvaluated, componentsTotal: componentData.length, complete,
    totalAnswered: componentData.reduce((s, c) => s + c.answeredPrinciples, 0),
    totalPrinciples: componentData.reduce((s, c) => s + c.totalPrinciples, 0),
    anyData: componentData.some(c => c.answeredPrinciples > 0),
    totalScore,
    totalConfidencePct: raw !== null ? Math.min(100, Math.max(0, ((400 - raw) / 300) * 100)) : null,
    band: totalScore !== null ? cosoBandFor(totalScore) : null,
  };
}
