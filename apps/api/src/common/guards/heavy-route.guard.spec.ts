import { heavyKind, UsageWindow } from './heavy-route.guard';

describe('freno en rutas pesadas', () => {
  it('reconoce IA, PDF y subidas; deja libre lo demás', () => {
    expect(heavyKind('POST', '/api/v1/ai/chat', 'application/json')).toBe('ai');
    expect(heavyKind('POST', '/api/v1/working-papers/section/s1/ai-suggest', 'application/json')).toBe('ai');
    expect(heavyKind('POST', '/api/v1/pdf-tools/merge', 'multipart/form-data; boundary=x')).toBe('pdf');
    expect(heavyKind('POST', '/api/v1/audits/a1/request-documents', 'multipart/form-data; boundary=x')).toBe('upload');
    expect(heavyKind('POST', '/api/v1/ai/sampling/calculate/mus', 'application/json')).toBeNull();
    expect(heavyKind('GET', '/api/v1/ai/analyses', undefined)).toBeNull();
    expect(heavyKind('POST', '/api/v1/findings', 'application/json')).toBeNull();
  });

  it('frena al pasar el tope y vuelve a dejar pasar al cabo de un minuto, por separado para cada usuario', () => {
    const w = new UsageWindow();
    expect([1, 2, 3].map(() => w.take('ai:u1', 2, 1_000))).toEqual([true, true, false]);
    expect(w.take('ai:u2', 2, 1_000)).toBe(true);
    expect(w.take('ai:u1', 2, 62_000)).toBe(true);
  });
});
