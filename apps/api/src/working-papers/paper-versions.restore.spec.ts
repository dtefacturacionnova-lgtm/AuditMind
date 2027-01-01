/* eslint-disable @typescript-eslint/no-explicit-any */
import { PaperVersionsService } from './paper-versions.service';

const user: any = { id: 'u1', organizationId: 'o1' };
const paper = { id: 'wp1', version: 3, content: { text: 'actual' }, narrative: 'Narrativa actual' };

function setup(target: any) {
  const update = jest.fn();
  const prisma: any = {
    workingPaperVersion: { findUnique: jest.fn().mockResolvedValue({ paperId: 'wp1', version: 2, ...target }), create: jest.fn() },
    paperSection: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
    workingPaper: { update, findUnique: jest.fn().mockResolvedValue({ version: 4 }) },
  };
  const svc = new PaperVersionsService(prisma);
  jest.spyOn(svc as any, 'assertPaperAccess').mockResolvedValue(paper);
  return { svc, update };
}

describe('restaurar una versión de un papel', () => {
  it('una versión de guardado devuelve el contenido y no borra la narrativa', async () => {
    const { svc, update } = setup({ content: { text: 'anterior' }, narrative: null, sectionsSnapshot: null });
    await svc.restoreVersion('wp1', 'v2', undefined, user);
    const data = update.mock.calls[0][0].data;
    expect(data.content).toEqual({ text: 'anterior' });
    expect(data).not.toHaveProperty('narrative');
  });

  it('una versión sin nada que restaurar lo dice en vez de responder que restauró', async () => {
    const { svc, update } = setup({ content: {}, narrative: null, sectionsSnapshot: null });
    await expect(svc.restoreVersion('wp1', 'v2', undefined, user)).rejects.toThrow('no guardó contenido');
    expect(update).not.toHaveBeenCalled();
  });
});
