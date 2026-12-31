import { ForbiddenException } from '@nestjs/common';
import { AuditProceduresService } from './audit-procedures.service';
import { AuthUser } from '../auth/jwt.strategy';

const yo = { id: 'u1', name: 'Ana Pérez', role: 'AUDITOR', organizationId: 'org1' } as AuthUser;

function armar(existente: Record<string, unknown> = {}) {
  const paso = {
    performedById: null, performedByName: null, reviewedById: null, reviewedByName: null, datePerformed: null, ...existente,
    procedure: { section: { paper: { status: 'IN_PROGRESS', audit: { organizationId: 'org1', isInvestigationMode: false, team: [] } } } },
  };
  const guardado: any[] = [];
  const prisma: any = {
    auditProcedure: { update: jest.fn() },
    user: { findUnique: jest.fn(async () => ({ initials: 'AP' })) },
    auditStep: {
      findUnique: jest.fn(async () => paso),
      findMany: jest.fn(async () => []),
      update: jest.fn(async ({ data }: any) => { guardado.push(data); return { ...data, evidences: [] }; }),
    },
  };
  process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'http://localhost:54321';
  process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-key';
  return { svc: new AuditProceduresService(prisma, {} as any), guardado };
}

describe('firma de actividades', () => {
  it('toma el nombre y las iniciales del usuario, no del texto enviado', async () => {
    const { svc, guardado } = armar();
    await svc.updateStep('s1', { performedById: 'u1', performedByName: 'Otra Persona' } as any, yo);
    expect(guardado[0]).toMatchObject({ performedById: 'u1', performedByName: 'Ana Pérez', performedByInitials: 'AP' });
  });

  it('no deja escribir el nombre de otra persona como revisor', async () => {
    const { svc } = armar();
    await expect(svc.updateStep('s1', { reviewedByName: 'Gerente López' } as any, yo)).rejects.toThrow(ForbiddenException);
  });

  it('conserva la firma ajena al volver a guardar el formulario', async () => {
    const { svc, guardado } = armar({ performedById: 'u9', performedByName: 'Luis' });
    await svc.updateStep('s1', { performedById: 'u9', performedByName: 'Luis', description: 'x' } as any, yo);
    expect(guardado[0]).not.toHaveProperty('performedByName');
  });

  it('un auditor no revisa lo que él mismo ejecutó', async () => {
    const { svc } = armar({ performedById: 'u1', performedByName: 'Ana Pérez' });
    await expect(svc.updateStep('s1', { reviewedById: 'u1' } as any, yo)).rejects.toThrow(ForbiddenException);
  });
});
