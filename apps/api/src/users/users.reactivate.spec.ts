/* eslint-disable @typescript-eslint/no-explicit-any */
import { UsersService } from './users.service';

const admin: any = { id: 'a1', organizationId: 'o1', role: 'ADMIN' };
const person = { id: 'u1', organizationId: 'o1', role: 'SENIOR_AUDITOR', active: false };

function setup(target: any = person, limit?: jest.Mock) {
  const prisma: any = { user: { findUnique: jest.fn().mockResolvedValue(target), update: jest.fn().mockResolvedValue({ id: 'u1', active: true }) } };
  const entitlements: any = { assertCanAddBillableUser: limit ?? jest.fn() };
  return { prisma, entitlements, svc: new UsersService(prisma, {} as any, entitlements) };
}

describe('reactivar un usuario', () => {
  it('lo vuelve a activar comprobando la plaza del plan', async () => {
    const { svc, prisma, entitlements } = setup();
    await svc.reactivate('u1', admin);
    expect(entitlements.assertCanAddBillableUser).toHaveBeenCalledWith('o1', 'SENIOR_AUDITOR', 'u1');
    expect(prisma.user.update.mock.calls[0][0].data).toEqual({ active: true });
  });

  it('no reactiva si no queda plaza, ni a alguien de otra organización', async () => {
    const sinPlaza = setup(person, jest.fn().mockRejectedValue(new Error('Sin plazas')));
    await expect(sinPlaza.svc.reactivate('u1', admin)).rejects.toThrow('Sin plazas');
    expect(sinPlaza.prisma.user.update).not.toHaveBeenCalled();

    const ajeno = setup({ ...person, organizationId: 'o2' });
    await expect(ajeno.svc.reactivate('u1', admin)).rejects.toThrow();
    expect(ajeno.prisma.user.update).not.toHaveBeenCalled();
  });
});
