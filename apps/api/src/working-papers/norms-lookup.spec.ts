import { lookupNorms } from './norms-lookup';
import { ragBaseFor } from './paper-ai-context';

const ai = (result: unknown) => ({ searchRag: jest.fn(async () => result as never) });

describe('normativa consultada', () => {
  it('la auditoría externa usa las guías del CVPCPA con cualquiera de sus tres tipos', () => {
    expect(['EXTERNAL', 'FINANCIAL', 'EXTERNAL_FINANCIAL'].map(ragBaseFor)).toEqual(['CVPCPA_SV', 'CVPCPA_SV', 'CVPCPA_SV']);
  });
  it('dice qué fuentes se usaron, sin repetirlas', async () => {
    const hit = { content: 'x', sectionTitle: 'Art. 65', docTitle: 'Ley de IVA', similarity: 0.8 };
    const r = await lookupNorms(ai([hit, hit]), 'FISCAL', 'débito fiscal', 3);
    expect(r.norms).toEqual({ status: 'USED', text: 'Normativa consultada: Ley de IVA.' });
    expect(r.hits).toHaveLength(2);
  });
  it('distingue «no hubo nada» de «falló» y de «no hay base»', async () => {
    expect((await lookupNorms(ai([]), 'FISCAL', 'x', 3)).norms.status).toBe('EMPTY');
    expect((await lookupNorms(ai(null), 'FISCAL', 'x', 3)).norms.status).toBe('FAILED');
    const none = ai([]);
    const r = await lookupNorms(none, 'IT_SECURITY', 'x', 3);
    expect(r.norms.status).toBe('NONE');
    expect(r.norms.text).toContain('verifícala');
    expect(none.searchRag).not.toHaveBeenCalled();
  });
});
