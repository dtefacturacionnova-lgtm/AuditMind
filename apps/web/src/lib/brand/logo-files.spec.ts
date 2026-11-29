import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { LOGO_ASPECT, LOGO_INKS, LOGO_MIN, LOGO_SHAPES, logoSrc, resolveLogo } from './logo-files';

const SRC = join(__dirname, '..', '..');
const PUBLIC = join(SRC, '..', 'public');

function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|css)$/.test(f)) out.push(p);
  }
  return out;
}

describe('archivos del logo oficial (public/brand, tal como se entregaron)', () => {
  const all = LOGO_SHAPES.flatMap((shape) => LOGO_INKS.map((ink) => ({ shape, ink })));

  it.each(all)('existe $shape-$ink.svg y su proporción coincide con la de LOGO_ASPECT', ({ shape, ink }) => {
    const file = join(PUBLIC, logoSrc(shape, ink));
    expect(existsSync(file)).toBe(true);
    const svg = readFileSync(file, 'utf-8');
    const vb = /viewBox="([\d.\-]+) ([\d.\-]+) ([\d.]+) ([\d.]+)"/.exec(svg);
    expect(vb).not.toBeNull();
    expect(Number(vb![3]) / Number(vb![4])).toBeCloseTo(LOGO_ASPECT[shape], 3);
  });

  it('solo la versión «color» lleva degradado (es la única permitida con degradado)', () => {
    for (const { shape, ink } of all) {
      const svg = readFileSync(join(PUBLIC, logoSrc(shape, ink)), 'utf-8');
      if (ink === 'color' && shape !== 'chevron') expect(svg).toMatch(/Gradient/);
      if (ink !== 'color') expect(svg).not.toMatch(/Gradient/);
    }
  });

  it('el logo anterior (^ sobre doble raya) ya no está en el proyecto', () => {
    expect(existsSync(join(PUBLIC, 'brand', 'anterior-caret-doble-raya'))).toBe(false);
    expect(existsSync(join(SRC, 'lib', 'brand', 'logo-geometry.ts'))).toBe(false);
  });
});

describe('qué pieza se usa según el tamaño (manual, páginas 4 y 6)', () => {
  it('el lockup completo sirve desde 320 px de ancho; por debajo baja al símbolo completo', () => {
    expect(resolveLogo('lockup', { width: LOGO_MIN.lockupWidth }).shape).toBe('lockup');
    expect(resolveLogo('lockup', { width: 319 }).shape).toBe('simbolo');
  });

  it('el símbolo completo sirve desde 56 px de alto; por debajo queda solo el ^', () => {
    expect(resolveLogo('simbolo', { height: 56 }).shape).toBe('simbolo');
    expect(resolveLogo('simbolo', { height: 55 }).shape).toBe('chevron');
  });

  it('un lockup muy chico baja en cadena hasta el ^ solo, no se reduce', () => {
    expect(resolveLogo('lockup', { width: 30 }).shape).toBe('chevron');
  });

  it('el horizontal sirve desde 120 px de ancho; por debajo, el ^ solo', () => {
    expect(resolveLogo('horizontal', { width: 120 }).shape).toBe('horizontal');
    expect(resolveLogo('horizontal', { width: 119 }).shape).toBe('chevron');
  });

  it('conserva la proporción oficial', () => {
    const r = resolveLogo('horizontal', { height: 22 });
    expect(r.height).toBe(22);
    expect(r.width / r.height).toBeCloseTo(LOGO_ASPECT.horizontal, 1);
  });
});

describe('uso del logo en el código', () => {
  const files = walk(SRC).filter((f) => !f.endsWith('.spec.ts'));

  it('ninguna pantalla usa la versión «color» (degradado: solo web pública y presentaciones)', () => {
    for (const f of files) expect(readFileSync(f, 'utf-8')).not.toMatch(/ink=["']color["']/);
  });

  it('no se recolorea con filtros de CSS el logo ni se arma el símbolo con trazos propios', () => {
    for (const f of files) {
      const s = readFileSync(f, 'utf-8');
      expect(s).not.toMatch(/<img[^>]*\/brand\/[^>]*(filter|invert)/);
      expect(s).not.toMatch(/NovaCriterioSymbol|logo-geometry/);
    }
  });

  it('el acceso y la creación de contraseña usan el lockup; las barras superiores, el horizontal', () => {
    const read = (...p: string[]) => readFileSync(join(SRC, ...p), 'utf-8');
    expect(read('app', '(auth)', 'login', 'page.tsx')).toContain('shape="lockup"');
    expect(read('app', 'auth', 'set-password', 'page.tsx')).toContain('shape="lockup"');
    for (const f of [['components', 'layout', 'TopNav.tsx'], ['components', 'signature', 'PublicShell.tsx'], ['app', 'portal', 'layout.tsx']]) {
      expect(read(...f)).toContain('shape="horizontal"');
    }
  });

  it('la página inexistente y el error general muestran el lockup oficial', () => {
    const read = (...p: string[]) => readFileSync(join(SRC, ...p), 'utf-8');
    expect(read('components', 'brand', 'ErrorScreen.tsx')).toContain('shape="lockup"');
    expect(read('app', 'not-found.tsx')).toContain('ErrorScreen');
    expect(read('app', 'error.tsx')).toContain('ErrorScreen');
  });
});
