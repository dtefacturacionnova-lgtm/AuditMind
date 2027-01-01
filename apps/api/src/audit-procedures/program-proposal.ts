import { AuditNature, AuditTiming, TestType } from '@prisma/client';

/** Programa propuesto por la IA: se revisa en pantalla y solo se crea lo que el auditor acepte. */
export interface ProposedStep {
  description: string;
  assertions:  string[];
  testType:    TestType;
  nature:      AuditNature;
  timing:      AuditTiming;
  extent:      string | null;
  population:  string | null;
}
export interface ProposedProcedure {
  description:     string;
  assertions:      string[];
  significantRisk: boolean;
  rmmLevel:        string | null;
  steps:           ProposedStep[];
}

export const MAX_PROPOSED_PROCEDURES = 20;
export const MAX_PROPOSED_STEPS = 15;
export const MAX_DESCRIPTION = 2000;
export const RMM_LEVELS = ['BAJO', 'MODERADO', 'ALTO', 'MUY_ALTO'];
const ASSERTIONS = new Set(['EXI', 'VAL', 'COM', 'OCC', 'EXA', 'COR', 'CLA', 'PRE', 'DER']);

const text = (v: unknown, max = MAX_DESCRIPTION): string => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
const code = (v: unknown): string => text(v, 40).toUpperCase().replace(/[\s-]+/g, '_');
const oneOf = <T extends string>(values: Record<string, T>, v: unknown, fallback: T): T =>
  (Object.values(values) as string[]).includes(code(v)) ? (code(v) as T) : fallback;
const assertionsOf = (v: unknown): string[] => [...new Set((Array.isArray(v) ? v : []).map(code).filter((a) => ASSERTIONS.has(a)))];
const list = (v: unknown): Record<string, unknown>[] =>
  (Array.isArray(v) ? v : []).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x));

/** Deja solo lo utilizable de la respuesta de la IA: sin descripción no hay procedimiento, y un valor desconocido pasa al de costumbre. */
export function cleanProposal(raw: unknown): ProposedProcedure[] {
  return list((raw as { procedures?: unknown } | null)?.procedures)
    .filter((p) => text(p.description))
    .slice(0, MAX_PROPOSED_PROCEDURES)
    .map((p) => ({
      description:     text(p.description),
      assertions:      assertionsOf(p.assertions),
      significantRisk: p.significantRisk === true,
      rmmLevel:        RMM_LEVELS.includes(code(p.rmmLevel)) ? code(p.rmmLevel) : null,
      steps: list(p.steps).filter((s) => text(s.description)).slice(0, MAX_PROPOSED_STEPS).map((s) => ({
        description: text(s.description),
        assertions:  assertionsOf(s.assertions),
        testType:    oneOf(TestType, s.testType, TestType.DETAIL),
        nature:      oneOf(AuditNature, s.nature, AuditNature.INSPECTION),
        timing:      oneOf(AuditTiming, s.timing, AuditTiming.YEAR_END),
        extent:      text(s.extent) || null,
        population:  text(s.population) || null,
      })),
    }));
}

/** Número que sigue en la serie «P-01, P-02…» de la sección. */
export function nextNumber(refs: string[]): number {
  return Math.max(0, ...refs.map((r) => Number(/^P-0*(\d{1,6})$/i.exec(r.trim())?.[1] ?? 0))) + 1;
}
export const procedureRef = (n: number): string => `P-${String(n).padStart(2, '0')}`;
