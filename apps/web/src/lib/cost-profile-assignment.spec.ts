import { changedAssignment } from './cost-profile-assignment';

describe('changedAssignment (cargo y centro del perfil de costeo)', () => {
  const vacio = { jobPositionId: '', costCenterId: '' };

  it('formulario sin tocar: no manda nada (ni siquiera null)', () => {
    expect(changedAssignment(vacio, vacio)).toEqual({});
    expect(changedAssignment({ jobPositionId: 'j1', costCenterId: 'c1' }, { jobPositionId: 'j1', costCenterId: 'c1' })).toEqual({});
  });

  it('elegir un valor lo manda', () => {
    expect(changedAssignment({ jobPositionId: 'j1', costCenterId: '' }, vacio)).toEqual({ jobPositionId: 'j1' });
  });

  it('quitar un valor que había manda null; el otro campo sin tocar no se manda', () => {
    expect(changedAssignment({ jobPositionId: '', costCenterId: 'c1' }, { jobPositionId: 'j1', costCenterId: 'c1' })).toEqual({ jobPositionId: null });
  });

  it('cambiar uno por otro manda el nuevo', () => {
    expect(changedAssignment({ jobPositionId: 'j2', costCenterId: 'c2' }, { jobPositionId: 'j1', costCenterId: 'c1' })).toEqual({ jobPositionId: 'j2', costCenterId: 'c2' });
  });
});
