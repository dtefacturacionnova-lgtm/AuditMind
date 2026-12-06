import { buildClassificationReport, ReportPerson, ReportProfile, UNASSIGNED_COST_CENTER, UNASSIGNED_JOB_POSITION } from './classification-report.util';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const e = (userId: string, hours: number, o: Record<string, unknown> = {}) =>
  ({ userId, hours, category: 'CLIENT_BILLABLE', workDate: d('2026-03-10'), closedAt: null, costRateSnapshot: null, ...o });

const base = () => ({
  year: 2026,
  costCenters: [{ id: 'cc1', code: 'AUD-EXT', name: 'Auditoría Externa' }, { id: 'cc2', code: 'ADMIN', name: 'Administración' }],
  jobPositions: [{ id: 'jp1', name: 'Gerente' }, { id: 'jp2', name: 'Consultor(a)' }],
  people: [
    { id: 'ana', jobPositionId: 'jp1', costCenterId: 'cc1' }, { id: 'beto', jobPositionId: null, costCenterId: null },
    { id: 'cami', jobPositionId: 'jp2', costCenterId: 'cc2' },
  ] as ReportPerson[],
  profiles: [
    { userId: 'ana', year: 2026, costRatePerHour: 10, jobPositionId: 'jp1', costCenterId: 'cc1' },
    { userId: 'cami', year: 2026, costRatePerHour: 0, jobPositionId: 'jp2', costCenterId: 'cc2' }, // perfil en $0: sin disponibilidad neta
  ] as ReportProfile[],
  entries: [e('ana', 10), e('ana', 5, { category: 'TRAINING' }), e('beto', 4), e('cami', 6)],
});

describe('Horas y costos por centro de costo y por cargo', () => {
  it('agrupa por centro de costo y por cargo; el costo es horas × costo/hora y «sin asignar» va al final', () => {
    const r = buildClassificationReport(base());
    const ext = r.byCostCenter.find((x) => x.id === 'cc1')!;
    expect(ext).toMatchObject({ code: 'AUD-EXT', label: 'Auditoría Externa', people: 1, hours: 15, billableHours: 10, cost: 150, uncostedHours: 0 });
    expect(r.byCostCenter[r.byCostCenter.length - 1]).toMatchObject({ id: null, label: UNASSIGNED_COST_CENTER, people: 1, hours: 4, uncostedHours: 4, cost: 0 }); // beto: sin perfil ni centro
    expect(r.byJobPosition.map((x) => x.label)).toEqual(['Gerente', 'Consultor(a)', UNASSIGNED_JOB_POSITION]);
    expect(r.totals).toMatchObject({ hours: 25, billableHours: 20, cost: 150, uncostedHours: 4, peopleWithoutCostCenter: 1, peopleWithoutJobPosition: 1 });
  });

  it('las horas de un perfil con costo/hora $0 suman $0 y se cuentan aparte (no son «sin costear»)', () => {
    const r = buildClassificationReport(base());
    expect(r.byCostCenter.find((x) => x.id === 'cc2')).toMatchObject({ hours: 6, cost: 0, uncostedHours: 0, zeroCostHours: 6 });
    expect(r.totals.zeroCostHours).toBe(6);
  });

  it('manda el perfil DEL AÑO; si el perfil no trae el dato, la asignación vigente de la persona', () => {
    const input = base();
    input.people[0] = { id: 'ana', jobPositionId: 'jp2', costCenterId: 'cc2' }; // hoy Ana es otra cosa…
    const r = buildClassificationReport(input); // …pero su perfil de 2026 dice Gerente / Auditoría Externa
    expect(r.byCostCenter.find((x) => x.id === 'cc1')!.hours).toBe(15);
    // perfil sin cargo/centro → cae a la vigente
    input.profiles[0] = { userId: 'ana', year: 2026, costRatePerHour: 10, jobPositionId: null, costCenterId: null };
    const r2 = buildClassificationReport(input);
    expect(r2.byCostCenter.find((x) => x.id === 'cc2')!.hours).toBe(21); // cami 6 + ana 15
  });

  it('un mes cerrado usa el costo congelado; sin costo congelado queda sin costear (nunca $0); otros años no cuentan', () => {
    const input = base();
    input.entries = [
      e('ana', 2, { closedAt: d('2026-04-05'), costRateSnapshot: 9 }),
      e('ana', 3, { closedAt: d('2026-04-05'), costRateSnapshot: null }),
      e('ana', 7, { workDate: d('2025-12-30') }),
    ];
    const r = buildClassificationReport(input);
    expect(r.totals).toMatchObject({ hours: 5, cost: 18, uncostedHours: 3 });
  });

  it('un cargo o centro que ya no está en el catálogo no rompe el reporte', () => {
    const input = base();
    input.costCenters = [];
    expect(buildClassificationReport(input).byCostCenter.some((x) => x.label === '(catálogo eliminado)')).toBe(true);
  });

  it('sin horas, el reporte sale vacío', () => {
    const r = buildClassificationReport({ ...base(), entries: [] });
    expect(r.byCostCenter).toEqual([]);
    expect(r.totals.hours).toBe(0);
  });
});
