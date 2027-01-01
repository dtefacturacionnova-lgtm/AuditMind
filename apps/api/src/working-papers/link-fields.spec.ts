import { linkSections } from './link-fields';

describe('secciones de un vínculo entre papeles', () => {
  it('reconoce listas y campos, y no confunde S1 con S10', () => {
    expect(linkSections('S2,S4')).toEqual(['S2', 'S4']);
    expect(linkSections('S1.a')).toEqual(['S1']);
    expect(linkSections('S10')).not.toContain('S1');
  });
});
