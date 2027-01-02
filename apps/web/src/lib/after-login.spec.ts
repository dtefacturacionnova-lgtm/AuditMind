import { consumeAfterLogin, loginPath, rememberAfterLogin } from './after-login';

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

describe('volver al lugar después de iniciar sesión', () => {
  it('lleva la pantalla pedida, con sus filtros', () => {
    expect(loginPath('/dashboard/findings/f1?tab=actions')).toBe('/login?next=%2Fdashboard%2Ffindings%2Ff1%3Ftab%3Dactions');
  });
  it('al tablero no hace falta decirle a dónde volver', () => {
    expect(loginPath('/dashboard')).toBe('/login');
    expect(loginPath(null)).toBe('/login');
  });
  it('nunca manda a otro sitio', () => {
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/dashboard//evil.example']) expect(loginPath(bad)).toBe('/login');
  });
  it('el enlace mágico recuerda el destino una sola vez', () => {
    const s = memory();
    rememberAfterLogin('/dashboard/audits/1', s, 1000);
    expect(consumeAfterLogin(s, 2000)).toBe('/dashboard/audits/1');
    expect(consumeAfterLogin(s, 2000)).toBe('/dashboard');
  });
  it('vence a la hora, y un destino manipulado no sale del panel', () => {
    const s = memory();
    rememberAfterLogin('/dashboard/audits/1', s, 0);
    expect(consumeAfterLogin(s, 60 * 60 * 1000 + 1)).toBe('/dashboard');
    s.setItem('auditmind_after_login', JSON.stringify({ next: 'https://evil.example', at: 0 }));
    expect(consumeAfterLogin(s, 1)).toBe('/dashboard');
  });
  it('pedir un enlace sin destino borra el anterior', () => {
    const s = memory();
    rememberAfterLogin('/dashboard/audits/1', s, 0);
    rememberAfterLogin(null, s, 1);
    expect(consumeAfterLogin(s, 2)).toBe('/dashboard');
  });
});
