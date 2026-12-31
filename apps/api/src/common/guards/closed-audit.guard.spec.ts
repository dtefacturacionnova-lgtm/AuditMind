import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import { AuditsController } from '../../audits/audits.controller';
import { FindingsController } from '../../findings/findings.controller';
import { WorkingPapersController } from '../../working-papers/working-papers.controller';
import { CAMINO_A_LA_AUDITORIA, ClosedAuditGuard } from './closed-audit.guard';

function probar(controlador: any, metodo: string, params: object, estados: Record<string, string>, body: object = {}) {
  const consulta = (modelo: string, relaciones: readonly string[]) => jest.fn(async ({ where }: any) => {
    const status = estados[where.id];
    if (!status) return null;
    return [...relaciones].reverse().reduce<object>((hijo, r) => ({ [r]: hijo }), { status });
  });
  const prisma: any = {};
  for (const [modelo, relaciones] of Object.values(CAMINO_A_LA_AUDITORIA)) prisma[modelo] = { findFirst: consulta(modelo, relaciones) };
  const contexto: any = {
    getHandler: () => controlador.prototype[metodo],
    getClass: () => controlador,
    switchToHttp: () => ({ getRequest: () => ({ method: 'PATCH', params, body, user: { organizationId: 'o1' } }) }),
  };
  return new ClosedAuditGuard(new Reflector(), prisma).canActivate(contexto);
}

describe('auditoría cerrada', () => {
  it('cada camino usa modelos y relaciones que existen en el esquema', () => {
    const modelos = Prisma.dmmf.datamodel.models;
    for (const [modelo, relaciones] of Object.values(CAMINO_A_LA_AUDITORIA)) {
      let actual = modelos.find(m => m.name.charAt(0).toLowerCase() + m.name.slice(1) === modelo);
      expect([modelo, !!actual]).toEqual([modelo, true]);
      for (const relacion of relaciones as readonly string[]) {
        const campo = actual!.fields.find(f => f.name === relacion);
        expect([modelo, relacion, !!campo]).toEqual([modelo, relacion, true]);
        actual = modelos.find(m => m.name === campo!.type);
      }
      expect(actual!.fields.some(f => f.name === 'organizationId')).toBe(true);
    }
  });

  it('bloquea papeles y altas de una auditoría cerrada, y deja pasar las abiertas', async () => {
    await expect(probar(WorkingPapersController, 'update', { id: 'p1' }, { p1: 'CLOSED' })).rejects.toThrow(ForbiddenException);
    await expect(probar(WorkingPapersController, 'update', { id: 'p1' }, { p1: 'REVIEW' })).resolves.toBe(true);
    await expect(probar(FindingsController, 'create', {}, { a1: 'CLOSED' }, { auditId: 'a1' })).rejects.toThrow(ForbiddenException);
    await expect(probar(FindingsController, 'update', { id: 'h1' }, { h1: 'CLOSED' })).rejects.toThrow(ForbiddenException);
  });

  it('el seguimiento de recomendaciones y la reapertura siguen disponibles', async () => {
    for (const metodo of ['assignResponsible', 'close', 'createAction', 'addComment']) {
      await expect(probar(FindingsController, metodo, { id: 'h1' }, { h1: 'CLOSED' })).resolves.toBe(true);
    }
    await expect(probar(AuditsController, 'updateStatus', { id: 'a1' }, { a1: 'CLOSED' })).resolves.toBe(true);
    await expect(probar(AuditsController, 'rollForward', { id: 'a1' }, { a1: 'CLOSED' })).resolves.toBe(true);
    await expect(probar(AuditsController, 'update', { id: 'a1' }, { a1: 'CLOSED' })).rejects.toThrow(ForbiddenException);
  });
});
