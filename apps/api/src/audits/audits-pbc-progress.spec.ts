/* eslint-disable @typescript-eslint/no-explicit-any */
process.env.SUPABASE_URL ??= 'http://localhost:54321'; // el constructor de AuditsService crea un cliente de Supabase
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'clave-de-prueba';

// eslint-disable-next-line import/first
import { AuditsService } from './audits.service';
// eslint-disable-next-line import/first
import { PbcMiniDb, seedAudit, seedItem, seedPackage } from '../common/testing/pbc-mini-prisma';

/**
 * Avance del encargo (F2, paso P10, decisión D10): `pbcStats` sigue contando PAQUETES por estado; `pbcItemStats` (nuevo, misma forma) cuenta ÍTEMS por
 * estado. Un paquete de formato 0 sin ítems cuenta como UN ítem con el estado del paquete.
 */
const user = { id: 'u1', role: 'AUDIT_MANAGER', organizationId: 'org1' } as any;

function setup() {
  const db = new PbcMiniDb();
  const audit = seedAudit(db, { team: [{ userId: 'u1' }] });
  const base = db.prisma;
  const prisma: any = {
    ...base,
    workingPaper: { groupBy: async () => [] },
    finding: { groupBy: async () => [] },
  };
  const svc = new AuditsService(prisma, {} as any, {} as any, {} as any);
  // `findOne` arma el encargo con muchas relaciones que aquí no importan: se sustituye por el encargo mínimo.
  jest.spyOn(svc, 'findOne').mockResolvedValue({ id: audit.id } as any);
  return { db, audit, svc };
}

const byStatus = (rows: any[]) => Object.fromEntries(rows.map((r) => [r.status, r._count.id]));

describe('getProgress: PBC por paquetes (pbcStats) y por ítems (pbcItemStats)', () => {
  it('pbcStats cuenta paquetes y pbcItemStats cuenta ítems, cada uno por estado', async () => {
    const { db, audit, svc } = setup();
    const a = seedPackage(db, audit.id, { status: 'REJECTED' });
    seedItem(db, a.id, { status: 'ACCEPTED' });
    seedItem(db, a.id, { status: 'ACCEPTED' });
    seedItem(db, a.id, { status: 'REJECTED' });
    seedItem(db, a.id, { status: 'NOT_APPLICABLE' });
    const b = seedPackage(db, audit.id, { status: 'PENDING' });
    seedItem(db, b.id, { status: 'PENDING' });
    const other = seedAudit(db, { team: [{ userId: 'u1' }] }); // otra auditoría: no suma
    seedItem(db, seedPackage(db, other.id).id as string, { status: 'PENDING' });

    const r: any = await svc.getProgress(audit.id, user);
    expect(byStatus(r.pbcStats)).toEqual({ REJECTED: 1, PENDING: 1 });
    expect(byStatus(r.pbcItemStats)).toEqual({ ACCEPTED: 2, REJECTED: 1, NOT_APPLICABLE: 1, PENDING: 1 });
    expect(r.audit.id).toBe(audit.id); // los campos de siempre siguen ahí
    expect(r).toHaveProperty('wpStats');
    expect(r).toHaveProperty('findingStats');
  });

  it('un paquete de formato 0 sin ítems cuenta como UN ítem con el estado del paquete (no se duplica si ya tiene ítems)', async () => {
    const { db, audit, svc } = setup();
    seedPackage(db, audit.id, { formatVersion: 0, status: 'SUBMITTED' });
    seedPackage(db, audit.id, { formatVersion: 0, status: 'ACCEPTED' });
    const curado = seedPackage(db, audit.id, { formatVersion: 0, status: 'PENDING' });
    seedItem(db, curado.id, { status: 'PENDING' });
    seedPackage(db, audit.id, { formatVersion: 1, status: 'PENDING' }); // formato 1 vacío: 0 ítems

    const r: any = await svc.getProgress(audit.id, user);
    expect(byStatus(r.pbcItemStats)).toEqual({ SUBMITTED: 1, ACCEPTED: 1, PENDING: 1 });
    expect(byStatus(r.pbcStats)).toEqual({ SUBMITTED: 1, ACCEPTED: 1, PENDING: 2 });
  });

  it('sin solicitudes PBC: listas vacías', async () => {
    const { audit, svc } = setup();
    const r: any = await svc.getProgress(audit.id, user);
    expect(r.pbcStats).toEqual([]);
    expect(r.pbcItemStats).toEqual([]);
  });
});
