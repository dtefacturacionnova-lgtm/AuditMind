import { readFileSync } from 'fs';
import { join } from 'path';
import manifest from '../../app/manifest';

const WEB = join(__dirname, '..', '..', '..');

/** Ancho y alto de un PNG, leídos de su cabecera (IHDR). */
function pngSize(file: string): { w: number; h: number } {
  const b = readFileSync(join(WEB, file));
  expect(b.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

describe('iconos de la aplicación', () => {
  it.each([
    ['public/icons/icon-16.png', 16],
    ['public/icons/icon-32.png', 32],
    ['public/icons/icon-48.png', 48],
    ['public/icons/icon-192.png', 192],
    ['public/icons/icon-512.png', 512],
    ['public/icons/icon-maskable-512.png', 512],
    ['src/app/apple-icon.png', 180],
  ])('%s mide %i × %i', (file, size) => {
    expect(pngSize(file)).toEqual({ w: size, h: size });
  });

  it('el manifiesto apunta a iconos que existen y usa los colores de la marca', () => {
    const m = manifest();
    expect(m.name).toBe('Nova Criterio');
    expect(m.background_color).toBe('#F6F3EC');
    const icons = m.icons ?? [];
    expect(icons.map((i) => i.purpose).sort()).toEqual(['any', 'any', 'maskable']);
    for (const i of icons) {
      const { w } = pngSize(`public${i.src}`);
      expect(`${w}x${w}`).toBe(i.sizes);
    }
  });

  it('el favicon vectorial sigue ahí y el layout declara los PNG de respaldo', () => {
    expect(readFileSync(join(WEB, 'src/app/icon.svg'), 'utf-8')).toContain('<svg');
    const layout = readFileSync(join(WEB, 'src/app/layout.tsx'), 'utf-8');
    expect(layout).toContain('/icons/icon-32.png');
    // declarar `icons` desactiva los archivos por convención: el vectorial y el de iOS deben ir listados a mano
    expect(layout).toContain("url: '/icon.svg'");
    expect(layout).toContain("url: '/apple-icon.png'");
  });
});
