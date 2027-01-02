import { findPending } from './pending';

function fake(datos: Record<string, any[]> = {}) {
  const consultas: Record<string, any[]> = {};
  const tabla = (nombre: string) => ({
    findMany: jest.fn(async (args: any) => {
      (consultas[nombre] ??= []).push(args);
      const filas = datos[nombre] ?? [];
      return nombre === 'workingPaper' ? filas.filter((p) => [args.where.status].flat().some((s: any) => s === p.status || s?.in?.includes(p.status))) : filas;
    }),
    count: jest.fn(async () => 0),
  });
  const prisma: any = Object.fromEntries(['audit', 'workingPaper', 'finding', 'findingAction', 'pbcItem'].map((n) => [n, tabla(n)]));
  return { prisma, consultas };
}
const auditor = { id: 'u1', role: 'AUDITOR', organizationId: 'o1' } as any;
const gerente = { id: 'g1', role: 'AUDIT_MANAGER', organizationId: 'o1' } as any;
const papel = (id: string, status: string) => ({ id, status, code: 'A-1', title: 'Caja', audit: { id: 'a', title: 'Encargo' } });

describe('pendientes del auditor', () => {
  it('lo observado va antes que lo que está en curso', async () => {
    const { prisma } = fake({ workingPaper: [papel('curso', 'IN_PROGRESS'), papel('obs', 'RETURNED')] });
    const r = await findPending(prisma, auditor);
    expect(r.items.map((p) => [p.key, p.urgency])).toEqual([['wp-obs', 1], ['wp-curso', 3]]);
  });

  it('un auditor no recibe revisiones ni asignaciones de gerencia', async () => {
    const { prisma, consultas } = fake();
    await findPending(prisma, auditor);
    expect(consultas.audit).toBeUndefined();
    expect(consultas.finding).toBeUndefined();
    expect(consultas.findingAction[0].where.responsibleId).toBe('u1');
  });

  it('la lista para revisar en cadena va por encargo y código, y solo para quien revisa', async () => {
    const fila = (id: string, code: string, encargo: string) => ({ ...papel(id, 'PENDING_REVIEW'), code, audit: { id: encargo, title: encargo } });
    const datos = { workingPaper: [fila('3', 'A-10', 'Beta'), fila('2', 'A-10', 'Alfa'), fila('1', 'A-2', 'Alfa')] };
    expect((await findPending(fake(datos).prisma, gerente)).reviews.map((p) => p.id)).toEqual(['1', '2', '3']);
    expect((await findPending(fake(datos).prisma, auditor)).reviews).toEqual([]);
  });

  it('todo se filtra por organización y modo investigación', async () => {
    const { prisma, consultas } = fake();
    await findPending(prisma, gerente, 'aud1');
    const filtro = JSON.stringify(consultas);
    for (const c of Object.values(consultas).flat()) expect(JSON.stringify(c.where)).toContain('"organizationId":"o1"');
    expect(filtro).toContain('isInvestigationMode');
  });

  it('los documentos del cliente se agrupan por solicitud', async () => {
    const solicitud = { id: 's1', title: 'Bancos' };
    const { prisma } = fake({ pbcItem: [{ status: 'SUBMITTED', package: solicitud }, { status: 'SUBMITTED', package: solicitud }] });
    const r = await findPending(prisma, auditor);
    expect(r.items).toEqual([expect.objectContaining({ title: 'Documentos del cliente por revisar: 2', href: '/dashboard/pbc/s1' })]);
  });
});
