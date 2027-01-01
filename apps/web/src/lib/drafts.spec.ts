import { clearAllDrafts, clearDraft, draftKeys, readDraft, writeDraft } from './drafts';

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v); },
    removeItem: (k: string) => { data.delete(k); },
    clear: () => data.clear(),
  };
}

const g = global as unknown as { window?: { sessionStorage: Storage } };
afterEach(() => { delete g.window; });

describe('borradores', () => {
  it('guarda, lista, recupera y borra sin tocar lo que no es un borrador', () => {
    g.window = { sessionStorage: memoryStorage() };
    g.window.sessionStorage.setItem('otra-cosa', '1');
    writeDraft('horas:2026-12-28', { a: { '2026-12-29': '4' } });
    writeDraft('horas:2026-12-21', { a: {} });
    writeDraft('carta:1', 'texto');
    expect(draftKeys('horas:')).toEqual(['horas:2026-12-21', 'horas:2026-12-28']);
    expect(readDraft('horas:2026-12-28')).toEqual({ a: { '2026-12-29': '4' } });
    clearDraft('horas:2026-12-28');
    expect(readDraft('horas:2026-12-28')).toBeNull();
    clearAllDrafts();
    expect(draftKeys()).toEqual([]);
    expect(g.window.sessionStorage.getItem('otra-cosa')).toBe('1');
  });

  it('sin almacenamiento, lleno o con datos dañados no rompe la pantalla', () => {
    expect(readDraft('x')).toBeNull();
    expect(draftKeys()).toEqual([]);
    const s = memoryStorage();
    s.setItem('na-borrador:x', '{mal');
    s.setItem = () => { throw new Error('QuotaExceededError'); };
    g.window = { sessionStorage: s };
    expect(() => writeDraft('y', 'z')).not.toThrow();
    expect(readDraft('x')).toBeNull();
  });
});
