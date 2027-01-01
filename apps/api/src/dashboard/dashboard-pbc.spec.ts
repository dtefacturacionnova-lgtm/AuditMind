/* eslint-disable @typescript-eslint/no-explicit-any */
import { DashboardService } from './dashboard.service';
import { day, PbcMiniDb, seedAudit, seedItem, seedPackage } from '../common/testing/pbc-mini-prisma';

/**
 * Conteos de PBC del panel (F2, paso P10, decisión D10): «pendientes / atrasados» cuentan ÍTEMS; la lista de «vencimientos próximos» y de
 * «mis solicitudes» sigue siendo de PAQUETES. Un paquete de formato 0 sin ítems cuenta como UN ítem con el estado del paquete.
 */
const NOW = new Date('2026-12-10T15:00:00.000Z'); // 09:00 en El Salvador
const lead = { id: 'u1', role: 'AUDIT_MANAGER', organizationId: 'org1' } as any;
const cae = { id: 'u9', role: 'CAE', organizationId: 'org1' } as any;

function setup() {
  const db = new PbcMiniDb();
  const base = db.prisma;
  const prisma: any = {
    ...base,
    audit: { ...base.audit, count: async () => 0, findMany: async () => [] },
    finding: { count: async () => 0, findMany: async () => [] },
    aIInteraction: { count: async () => 0 },
    auditPlan: { findFirst: async () => null },
    workingPaper: { findMany: async () => [] },
  };
  return { db, svc: new DashboardService(prisma) };
}

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(NOW);
});
afterEach(() => jest.useRealTimers());

describe('KPI «PBC Vencidas» (overduePbcRequests): cuenta ÍTEMS atrasados', () => {
  it('cuenta lo que espera al auditado con día límite pasado; no cuenta entregado, aceptado, «no aplica» ni lo que vence hoy', async () => {
    const { db, svc } = setup();
    const a = seedAudit(db, { team: [{ userId: 'u1' }] });
    const p = seedPackage(db, a.id);
    seedItem(db, p.id, { status: 'PENDING', dueDate: day('2026-12-01') }); //     atrasado
    seedItem(db, p.id, { status: 'OVERDUE', dueDate: day('2026-11-20') }); //     atrasado
    seedItem(db, p.id, { status: 'REJECTED', dueDate: day('2026-12-05') }); //    atrasado: hay que corregirlo
    seedItem(db, p.id, { status: 'SUBMITTED', dueDate: day('2026-12-01') }); //   no: la pelota está del lado del equipo
    seedItem(db, p.id, { status: 'ACCEPTED', dueDate: day('2026-12-01') }); //    no
    seedItem(db, p.id, { status: 'NOT_APPLICABLE', dueDate: day('2026-12-01') }); // no
    seedItem(db, p.id, { status: 'PENDING', dueDate: day('2026-12-10') }); //     vence HOY: todavía a tiempo
    seedItem(db, p.id, { status: 'PENDING', dueDate: day('2026-12-20') }); //     futuro

    const kpis: any = await svc.getKpis(lead);
    expect(kpis.overduePbcRequests).toBe(3); // 3 ítems, aunque sea UN solo paquete
  });

  it('un paquete de formato 0 sin ítems cuenta como UN ítem con el estado y la fecha del paquete', async () => {
    const { db, svc } = setup();
    const a = seedAudit(db);
    seedPackage(db, a.id, { formatVersion: 0, status: 'PENDING', dueDate: day('2026-11-01') }); //   atrasado
    seedPackage(db, a.id, { formatVersion: 0, status: 'SUBMITTED', dueDate: day('2026-11-01') }); // entregado: no
    seedPackage(db, a.id, { formatVersion: 0, status: 'ACCEPTED', dueDate: day('2026-11-01') }); //  aceptado: no
    seedPackage(db, a.id, { formatVersion: 1, status: 'PENDING', dueDate: day('2026-11-01') }); //   formato 1 vacío: 0 ítems, no se inventa uno
    const withItems = seedPackage(db, a.id, { formatVersion: 0, status: 'PENDING', dueDate: day('2026-11-01') }); // ya tiene su ítem
    seedItem(db, withItems.id, { status: 'ACCEPTED', dueDate: day('2026-11-01') });

    expect(((await svc.getKpis(cae)) as any).overduePbcRequests).toBe(1);
  });

  it('respeta el modo investigación: el usuario ajeno al equipo no cuenta los ítems de esa auditoría', async () => {
    const { db, svc } = setup();
    const inv = seedAudit(db, { isInvestigationMode: true, team: [{ userId: 'otro' }] });
    const p = seedPackage(db, inv.id);
    seedItem(db, p.id, { status: 'PENDING', dueDate: day('2026-11-01') });

    expect(((await svc.getKpis(lead)) as any).overduePbcRequests).toBe(0);
    expect(((await svc.getKpis(cae)) as any).overduePbcRequests).toBe(1);
  });

  it('no mezcla organizaciones', async () => {
    const { db, svc } = setup();
    const a = seedAudit(db, { organizationId: 'otra-org' });
    const p = seedPackage(db, a.id, { organizationId: 'otra-org' });
    seedItem(db, p.id, { status: 'PENDING', dueDate: day('2026-11-01') });
    expect(((await svc.getKpis(cae)) as any).overduePbcRequests).toBe(0);
  });
});

describe('«Vencimientos próximos» (pbcDue): una fila por PAQUETE con la fecha de su ítem más próximo', () => {
  it('un paquete con muchos ítems ocupa UN lugar; lo cerrado o entregado no cuenta; sale en orden de fecha', async () => {
    const { db, svc } = setup();
    const a = seedAudit(db);
    const big = seedPackage(db, a.id, { title: 'Paquete grande' });
    for (let i = 0; i < 8; i++) seedItem(db, big.id, { title: `Ítem ${i}`, position: i, status: 'PENDING', dueDate: day('2026-12-15') });
    seedItem(db, big.id, { title: 'Más cercano', position: 9, status: 'REJECTED', dueDate: day('2026-12-12') });
    seedItem(db, big.id, { title: 'Ya entregado', status: 'SUBMITTED', dueDate: day('2026-12-11') }); // no es del auditado
    const other = seedPackage(db, a.id, { title: 'Otro paquete' });
    seedItem(db, other.id, { status: 'PENDING', dueDate: day('2026-12-10') }); // hoy: sí entra
    const done = seedPackage(db, a.id, { title: 'Aceptado' });
    seedItem(db, done.id, { status: 'ACCEPTED', dueDate: day('2026-12-11') });
    const far = seedPackage(db, a.id, { title: 'Lejano' });
    seedItem(db, far.id, { status: 'PENDING', dueDate: day('2027-03-01') });

    const { pbcDue } = await svc.getUpcomingDeadlines(cae);
    expect(pbcDue.map((r: any) => r.title)).toEqual(['Otro paquete', 'Paquete grande']);
    const grande: any = pbcDue[1];
    expect(grande.id).toBe(big.id); //                               el id es el del paquete, como siempre
    expect(grande.dueDate).toEqual(day('2026-12-12')); //            la fecha es la del ítem más próximo
    expect(grande.nextItemTitle).toBe('Más cercano');
    expect(grande.requestedToName).toBe('Cliente');
    expect(grande.audit).toEqual({ title: 'Auditoría' });
  });

  it('un paquete de formato 0 sin ítems entra con su propia fecha mientras no esté aceptado', async () => {
    const { db, svc } = setup();
    const a = seedAudit(db);
    const legacy = seedPackage(db, a.id, { title: 'Anterior a F2', formatVersion: 0, status: 'PENDING', dueDate: day('2026-12-14') });
    seedPackage(db, a.id, { title: 'Anterior aceptado', formatVersion: 0, status: 'ACCEPTED', dueDate: day('2026-12-14') });
    const { pbcDue } = await svc.getUpcomingDeadlines(cae);
    expect(pbcDue.map((r: any) => r.id)).toEqual([legacy.id]);
    expect((pbcDue[0] as any).nextItemTitle).toBeNull();
  });

  it('trae a lo sumo 5 solicitudes', async () => {
    const { db, svc } = setup();
    const a = seedAudit(db);
    for (let i = 0; i < 7; i++) {
      const p = seedPackage(db, a.id, { title: `P${i}` });
      seedItem(db, p.id, { status: 'PENDING', dueDate: day(`2026-12-${11 + i}`) });
    }
    const { pbcDue } = await svc.getUpcomingDeadlines(cae);
    expect(pbcDue.map((r: any) => r.title)).toEqual(['P0', 'P1', 'P2', 'P3', 'P4']);
  });
});

describe('«Mi carga» (getMyWorkload): pendingPbc cuenta ÍTEMS abiertos; myPbc sigue siendo la lista de paquetes', () => {
  it('pendingPbc = ítems abiertos (incluye entregados sin revisar y rechazados), pendingPbcPackages = paquetes; ya no se topa en 10', async () => {
    const { db, svc } = setup();
    const mine = seedAudit(db, { team: [{ userId: 'u1' }] });
    const notMine = seedAudit(db, { team: [{ userId: 'otro' }] });
    const pkg = seedPackage(db, mine.id, { title: 'Mío', dueDate: day('2026-12-20') });
    for (let i = 0; i < 12; i++) seedItem(db, pkg.id, { status: 'PENDING' }); // 12 abiertos: antes el KPI se quedaba en la longitud de la lista
    seedItem(db, pkg.id, { status: 'SUBMITTED' });
    seedItem(db, pkg.id, { status: 'REJECTED' });
    seedItem(db, pkg.id, { status: 'ACCEPTED' });
    seedItem(db, pkg.id, { status: 'NOT_APPLICABLE' });
    const closed = seedPackage(db, mine.id, { title: 'Cerrado', status: 'ACCEPTED' });
    seedItem(db, closed.id, { status: 'ACCEPTED' });
    seedItem(db, closed.id, { status: 'NOT_APPLICABLE' });
    const foreign = seedPackage(db, notMine.id);
    seedItem(db, foreign.id, { status: 'PENDING' });

    const r: any = await svc.getMyWorkload(lead);
    expect(r.kpis.pendingPbc).toBe(14);
    expect(r.kpis.pendingPbcPackages).toBe(1);
    expect(r.myPbc).toHaveLength(1);
    expect(r.myPbc[0]).toMatchObject({ id: pkg.id, title: 'Mío', status: 'PENDING', requestedToName: 'Cliente', audit: { id: mine.id, title: 'Auditoría' }, pendingItems: 14 });
    expect(r.myPbc[0]).not.toHaveProperty('_count');
    expect(r.myPbc[0]).not.toHaveProperty('formatVersion');
  });

  it('un paquete de formato 0 sin ítems cuenta como un ítem abierto; uno aceptado no', async () => {
    const { db, svc } = setup();
    const mine = seedAudit(db, { team: [{ userId: 'u1' }] });
    const legacy = seedPackage(db, mine.id, { formatVersion: 0, status: 'SUBMITTED' });
    seedPackage(db, mine.id, { formatVersion: 0, status: 'ACCEPTED' });

    const r: any = await svc.getMyWorkload(lead);
    expect(r.kpis.pendingPbc).toBe(1);
    expect(r.kpis.pendingPbcPackages).toBe(1);
    expect(r.myPbc.map((p: any) => [p.id, p.pendingItems])).toEqual([[legacy.id, 1]]);
  });

  it('conserva todos los campos que ya tenía el KPI', async () => {
    const { svc } = setup();
    const r: any = await svc.getMyWorkload(lead);
    expect(Object.keys(r.kpis)).toEqual(expect.arrayContaining([
      'activeAudits', 'openFindings', 'overdueFindings', 'pendingPapers', 'pendingPbc', 'hoursPlanned', 'hoursActual', 'hoursVariancePct',
    ]));
    expect(r.myPbc).toEqual([]);
  });
});
