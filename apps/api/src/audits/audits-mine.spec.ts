/* eslint-disable @typescript-eslint/no-explicit-any */
process.env.SUPABASE_URL ??= 'http://localhost:54321'; // el constructor de AuditsService crea un cliente de Supabase
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'clave-de-prueba';

// eslint-disable-next-line import/first
import { AuditsService } from './audits.service';

/** «Solo las mías»: las que dirijo o en cuyo equipo estoy, siempre dentro de mi organización. */
async function whereOf(mine: boolean, search?: string) {
  const findMany = jest.fn(async (_args: any) => []);
  const svc = new AuditsService({ audit: { findMany, count: async () => 0, groupBy: async () => [] } } as any, {} as any, {} as any, {} as any);
  await svc.findAll({ id: 'u1', role: 'AUDITOR', organizationId: 'org1' } as any, 1, 20, search, undefined, undefined, undefined, mine);
  return findMany.mock.calls[0][0].where;
}
const MINE = { OR: [{ leadAuditorId: 'u1' }, { team: { some: { userId: 'u1' } } }] };

describe('lista de auditorías: solo las mías', () => {
  it('suma la condición a la búsqueda sin reemplazarla ni salir de la organización', async () => {
    const where = await whereOf(true, 'caja');
    expect(JSON.stringify(where)).toContain('"organizationId":"org1"');
    expect(where.AND).toContainEqual(MINE);
    expect(JSON.stringify(where.AND)).toContain('caja');
  });
  it('sin pedirlo, no filtra por persona', async () => {
    expect((await whereOf(false)).AND).not.toContainEqual(MINE);
  });
});
