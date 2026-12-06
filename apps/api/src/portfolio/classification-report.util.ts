import { resolveCostRate } from '../timesheet/frozen-rates';

/**
 * Horas y costos de un año CLASIFICADOS por centro de costo y por cargo (el centro de costo es lo que permite clasificar los reportes).
 * Función pura: no toca la base. Reglas:
 *  · la clasificación de una persona en un año es la de SU PERFIL DE COSTEO de ese año; si el perfil no trae el dato, la VIGENTE de la persona; si tampoco, «sin asignar»
 *    (así el reporte de 2026 no cambia cuando en 2027 la persona cambia de cargo);
 *  · el costo es el de siempre: hora × costo/hora (el congelado al cerrar el mes, o el del perfil); sin costo = «sin costear», nunca $0; costo/hora $0 se cuenta
 *    aparte como `zeroCostHours` (suma $0, igual que en rentabilidad);
 *  · se cuentan TODAS las horas del año (de cliente y de la firma); `billableHours` son las de cliente facturables.
 */
export interface ReportEntry {
  userId: string; hours: number; category: string; workDate: Date;
  closedAt: Date | null; costRateSnapshot: unknown;
}
export interface ReportProfile { userId: string; year: number; costRatePerHour: unknown; jobPositionId: string | null; costCenterId: string | null }
export interface ReportPerson { id: string; jobPositionId: string | null; costCenterId: string | null }
export interface CatalogItem { id: string; name: string; code?: string }

export interface ClassificationRow {
  /** null = personas sin asignar. */
  id: string | null;
  code: string | null;
  label: string;
  people: number;
  hours: number;
  billableHours: number;
  cost: number;
  uncostedHours: number;
  zeroCostHours: number;
}

export interface ClassificationReport {
  year: number;
  byCostCenter: ClassificationRow[];
  byJobPosition: ClassificationRow[];
  totals: { hours: number; billableHours: number; cost: number; uncostedHours: number; zeroCostHours: number; peopleWithoutCostCenter: number; peopleWithoutJobPosition: number };
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const toNum = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

export const UNASSIGNED_COST_CENTER = 'Sin centro de costo';
export const UNASSIGNED_JOB_POSITION = 'Sin cargo';

export function buildClassificationReport(input: {
  year: number;
  entries: ReportEntry[];
  profiles: ReportProfile[];
  people: ReportPerson[];
  costCenters: CatalogItem[];
  jobPositions: CatalogItem[];
}): ClassificationReport {
  const person = new Map(input.people.map((p) => [p.id, p]));
  const profileOf = new Map(input.profiles.filter((p) => p.year === input.year).map((p) => [p.userId, p]));
  const yearOf = (d: Date) => d.getUTCFullYear();

  type Acc = { people: Set<string>; hours: number; billable: number; cost: number; uncosted: number; zero: number };
  const fresh = (): Acc => ({ people: new Set(), hours: 0, billable: 0, cost: 0, uncosted: 0, zero: 0 });
  const centers = new Map<string | null, Acc>();
  const positions = new Map<string | null, Acc>();
  const peopleNoCenter = new Set<string>();
  const peopleNoPosition = new Set<string>();
  const totals = { hours: 0, billable: 0, cost: 0, uncosted: 0, zero: 0 };

  for (const e of input.entries) {
    if (yearOf(e.workDate) !== input.year) continue;
    const prof = profileOf.get(e.userId);
    const p = person.get(e.userId);
    const centerId = prof?.costCenterId ?? p?.costCenterId ?? null;
    const positionId = prof?.jobPositionId ?? p?.jobPositionId ?? null;
    const { rate } = resolveCostRate({ closedAt: e.closedAt, costRateSnapshot: e.costRateSnapshot } as never, toNum(prof?.costRatePerHour));
    const billable = e.category === 'CLIENT_BILLABLE' ? e.hours : 0;
    if (centerId === null) peopleNoCenter.add(e.userId);
    if (positionId === null) peopleNoPosition.add(e.userId);
    for (const [map, key] of [[centers, centerId], [positions, positionId]] as const) {
      const a = map.get(key) ?? map.set(key, fresh()).get(key)!;
      a.people.add(e.userId); a.hours += e.hours; a.billable += billable;
      if (rate === null) a.uncosted += e.hours; else { a.cost += e.hours * rate; if (rate === 0) a.zero += e.hours; }
    }
    totals.hours += e.hours; totals.billable += billable;
    if (rate === null) totals.uncosted += e.hours; else { totals.cost += e.hours * rate; if (rate === 0) totals.zero += e.hours; }
  }

  const rows = (map: Map<string | null, Acc>, catalog: CatalogItem[], unassignedLabel: string): ClassificationRow[] => {
    const byId = new Map(catalog.map((c) => [c.id, c]));
    const out: ClassificationRow[] = [...map.entries()].map(([id, a]) => ({
      id, code: id ? byId.get(id)?.code ?? null : null, label: id ? byId.get(id)?.name ?? '(catálogo eliminado)' : unassignedLabel,
      people: a.people.size, hours: round2(a.hours), billableHours: round2(a.billable), cost: round2(a.cost), uncostedHours: round2(a.uncosted), zeroCostHours: round2(a.zero),
    }));
    // Con más horas primero; «sin asignar» siempre al final para que no tape a los demás.
    return out.sort((x, y) => (x.id === null ? 1 : 0) - (y.id === null ? 1 : 0) || y.hours - x.hours || x.label.localeCompare(y.label));
  };

  return {
    year: input.year,
    byCostCenter: rows(centers, input.costCenters, UNASSIGNED_COST_CENTER),
    byJobPosition: rows(positions, input.jobPositions, UNASSIGNED_JOB_POSITION),
    totals: {
      hours: round2(totals.hours), billableHours: round2(totals.billable), cost: round2(totals.cost), uncostedHours: round2(totals.uncosted), zeroCostHours: round2(totals.zero),
      peopleWithoutCostCenter: peopleNoCenter.size, peopleWithoutJobPosition: peopleNoPosition.size,
    },
  };
}
