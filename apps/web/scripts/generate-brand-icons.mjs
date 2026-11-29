// Genera los iconos de la aplicación (PWA, pantalla de inicio de iOS, favicon PNG) a partir del símbolo de Nova Criterio.
// Uso (desde apps/web):  node scripts/generate-brand-icons.mjs
// El símbolo es el mismo dibujo de src/app/icon.svg y de components/brand/NovaCriterioLogo; los colores son la paleta CLARA de lib/brand/tokens.ts.
import { createRequire } from 'module';
import { mkdirSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const sharp = require('sharp');
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const BG = '#F6F3EC';
const INK = '#0B0E14';
const ACCENT = '#8A6A1F';

/** Símbolo sobre fondo hueso. `scale` es la fracción del lienzo que ocupa el dibujo (0.6 normal; 0.5 en los maskable para respetar la zona segura). */
function svg(size, scale, rounded) {
  const s = (size * scale) / 24;
  const off = (size - 24 * s) / 2;
  const offY = off - 1.3 * s; // el dibujo ocupa de y=4.1 a y=22: se sube para que quede centrado ópticamente
  const radius = rounded ? Math.round(size * 0.18) : 0;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" rx="${radius}" fill="${BG}"/>
  <g transform="translate(${off} ${offY}) scale(${s})" fill="none">
    <path d="M3.5 11.5L9.5 5.5L15.5 11.5" stroke="${INK}" stroke-width="2.75" stroke-linejoin="miter" stroke-miterlimit="10"/>
    <path d="M3 16.5H21M3 21H21" stroke="${ACCENT}" stroke-width="2"/>
  </g>
</svg>`);
}

const targets = [
  // [archivo, tamaño, escala del dibujo, esquinas redondeadas]
  ['public/icons/icon-16.png', 16, 0.8, false],
  ['public/icons/icon-32.png', 32, 0.8, false],
  ['public/icons/icon-48.png', 48, 0.8, false],
  ['public/icons/icon-192.png', 192, 0.62, true],
  ['public/icons/icon-512.png', 512, 0.62, true],
  ['public/icons/icon-maskable-512.png', 512, 0.5, false], // sin esquinas: el sistema recorta; el dibujo queda dentro de la zona segura (80 %)
  ['src/app/apple-icon.png', 180, 0.62, false], // iOS aplica sus propias esquinas
];

mkdirSync(join(root, 'public', 'icons'), { recursive: true });
for (const [file, size, scale, rounded] of targets) {
  const buf = await sharp(svg(size, scale, rounded)).png().toBuffer();
  writeFileSync(join(root, file), buf);
  console.log('ok', file, size + 'x' + size);
}
