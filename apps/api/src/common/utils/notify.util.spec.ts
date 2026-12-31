import { notifyUsers } from './notify.util';

const aviso = { organizationId: 'o1', actorId: 'yo', type: 'T', title: 't', body: 'b', entityType: 'audit' as const, entityId: 'a1' };

describe('avisos de la campana', () => {
  it('no avisa a quien hizo la acción ni repite destinatarios', async () => {
    const createMany = jest.fn(async (_: any) => ({ count: 1 }));
    await notifyUsers({ notification: { createMany } } as any, { ...aviso, userIds: ['yo', 'ana', 'ana', null] });
    expect(createMany.mock.calls[0][0].data).toEqual([expect.objectContaining({ userId: 'ana', entityId: 'a1' })]);
  });

  it('si falla la campana la operación sigue', async () => {
    const prisma = { notification: { createMany: async () => { throw new Error('caída'); } } } as any;
    await expect(notifyUsers(prisma, { ...aviso, userIds: ['ana'] })).resolves.toBeUndefined();
  });
});
