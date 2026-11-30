import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import manifest from '../../app/manifest';

const WEB = join(__dirname, '..', '..', '..');
const PUBLIC = join(WEB, 'public');
const read = (...p: string[]) => readFileSync(join(WEB, ...p), 'utf-8');

/** Ancho y alto de un PNG, leídos de su cabecera (IHDR). */
function pngSize(file: string): { w: number; h: number } {
  const b = readFileSync(join(PUBLIC, file));
  expect(b.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

describe('íconos de la aplicación (logo oficial, manual 1.0)', () => {
  it.each([
    ['brand/favicon-16.png', 16, 16],
    ['brand/favicon-32.png', 32, 32],
    ['brand/favicon-48.png', 48, 48],
    ['apple-touch-icon-180.png', 180, 180],
    ['brand/icono-512.png', 512, 512],
    ['icons/icon-192.png', 192, 192],
    ['icons/icon-maskable-512.png', 512, 512],
    ['og/nova-auditech-1200x630.png', 1200, 630],
    ['brand/email/horizontal-claro-email.png', 420, 50],
  ])('%s mide %i × %i', (file, w, h) => {
    expect(pngSize(file)).toEqual({ w, h });
  });

  it('favicon.svg y favicon.ico son los oficiales: ^ en hueso sobre petróleo', () => {
    const svg = readFileSync(join(PUBLIC, 'favicon.svg'), 'utf-8');
    expect(svg).toContain('fill="#0A2630"');
    expect(svg).toContain('fill="#E9E4D6"');
    const ico = readFileSync(join(PUBLIC, 'favicon.ico'));
    expect(ico.readUInt16LE(0)).toBe(0); // reservado
    expect(ico.readUInt16LE(2)).toBe(1); // tipo: ícono
    expect(ico.readUInt16LE(4)).toBeGreaterThanOrEqual(1);
  });

  it('el ícono maskable lleva el ^ de la marca dentro de la zona segura (centro, sin tocar los bordes)', () => {
    const script = read('scripts', 'generate-derived-brand-assets.mjs');
    expect(script).toContain("const PETROLEO = '#0A2630'");
    expect(script).toContain("const HUESO = '#E9E4D6'");
    expect(script).toContain('const k = 14'); // 316 px de ancho sobre 512: dentro del círculo seguro (radio 205 px)
  });

  it('el manifiesto apunta a íconos que existen, con uno maskable', () => {
    const m = manifest();
    expect(m.name).toBe('Nova-AudiTech');
    const icons = m.icons ?? [];
    expect(icons.map((i) => i.purpose).sort()).toEqual(['any', 'any', 'maskable']);
    for (const i of icons) {
      expect(existsSync(join(PUBLIC, i.src))).toBe(true);
      const { w } = pngSize(i.src);
      expect(`${w}x${w}`).toBe(i.sizes);
    }
  });

  it('el layout declara los íconos oficiales y Open Graph con dirección pública absoluta', () => {
    const layout = read('src', 'app', 'layout.tsx');
    for (const x of ["url: '/favicon.svg'", "url: '/favicon.ico'", "url: '/apple-touch-icon-180.png'", '/og/nova-auditech-1200x630.png', 'metadataBase', 'https://auditoria.ianovatechsystems.com']) {
      expect(layout).toContain(x);
    }
  });

  it('no quedan íconos ni el generador del logo anterior', () => {
    for (const f of ['src/app/icon.svg', 'src/app/apple-icon.png', 'scripts/generate-brand-icons.mjs', 'public/icons/icon-16.png', 'public/icons/icon-512.png']) {
      expect(existsSync(join(WEB, f))).toBe(false);
    }
  });
});
