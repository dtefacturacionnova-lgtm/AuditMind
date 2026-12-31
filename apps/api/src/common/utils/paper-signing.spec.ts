import { ForbiddenException } from '@nestjs/common';
import { assertCanMarkReviewed, assertCanSign } from './paper-lock.util';

const auditor = { id: 'u1', role: 'AUDITOR' };

describe('reglas de firma y revisión', () => {
  it('un auditor no marca un papel como revisado', () => {
    expect(() => assertCanMarkReviewed('REVIEWED', 'AUDITOR')).toThrow(ForbiddenException);
    expect(() => assertCanMarkReviewed('PENDING_REVIEW', 'AUDITOR')).not.toThrow();
    expect(() => assertCanMarkReviewed('REVIEWED', 'SENIOR_AUDITOR')).not.toThrow();
  });

  it('la firma de otra persona solo la sustituye un gerente', () => {
    const papel = { status: 'IN_PROGRESS', preparedAt: new Date(), preparedById: 'u2' };
    expect(() => assertCanSign(papel, 'prepare', auditor)).toThrow(/otra persona/);
    expect(() => assertCanSign(papel, 'prepare', { id: 'u3', role: 'AUDIT_MANAGER' })).not.toThrow();
    expect(() => assertCanSign({ ...papel, preparedById: 'u1' }, 'prepare', auditor)).not.toThrow();
  });

  it('un preparador asignado que aún no firmó no impide firmar', () => {
    expect(() => assertCanSign({ status: 'IN_PROGRESS', preparedById: 'u2', preparedAt: null }, 'prepare', auditor)).not.toThrow();
  });
});
