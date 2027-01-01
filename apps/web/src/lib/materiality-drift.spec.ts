import { materialityDrift } from './materiality-drift';

const used = { mg: 50000, me: 30000, uae: 2500 };

describe('materialidad usada contra la vigente', () => {
  it('no avisa si no cambió o aún no se conoce', () => {
    expect(materialityDrift(used, { ...used })).toBeNull();
    expect(materialityDrift(used, undefined)).toBeNull();
  });

  it('dice qué cambió', () => {
    expect(materialityDrift(used, { mg: 30000, me: 18000, uae: 2500 }))
      .toBe('Se calculó con materialidad global $50,000.00 (vigente: $30,000.00) y materialidad de ejecución $30,000.00 (vigente: $18,000.00).');
  });
});
