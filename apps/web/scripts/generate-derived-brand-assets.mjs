// Genera los tres archivos derivados del logo oficial (no vienen en la carpeta de marca). Uso, desde apps/web:
//   node scripts/generate-derived-brand-assets.mjs
// - public/icons/icon-192.png: el icono-512.png oficial reducido (para el manifiesto).
// - public/icons/icon-maskable-512.png: el ^ del favicon oficial (mismo trazo y colores: #E9E4D6 sobre petróleo #0A2630), a pantalla completa y dentro de la
//   zona segura de 80 % que exigen los iconos «maskable» (el sistema recorta el lienzo con la forma que quiera).
// - public/og/nova-criterio-1200x630.png: imagen para compartir (Open Graph): el lockup oficial para fondos oscuros sobre petróleo.
// - public/brand/email/horizontal-claro-email.png: el horizontal oficial en PNG para los correos (no admiten SVG).
import { createRequire } from 'module';
import { mkdirSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const sharp = require('sharp');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = (p) => join(root, 'public', p);

const PETROLEO = '#0A2630';
const HUESO = '#E9E4D6';
// Trazo del ^ en el lienzo 32 × 32 de favicon.svg (se lee del archivo para no copiarlo a mano).
const fav = readFileSync(out('favicon.svg'), 'utf-8');
const chevron = /<path d="([^"]+)"/.exec(fav)?.[1];
if (!chevron) throw new Error('No se encontró el trazo del ^ en public/favicon.svg');

mkdirSync(out('icons'), { recursive: true });
mkdirSync(out('og'), { recursive: true });

await sharp(out('brand/icono-512.png')).resize(192, 192).png().toFile(out('icons/icon-192.png'));

// El ^ ocupa x 4.7–27.3 e y 5.5–19.9 (centro 16, 12.7): escala 14 px por unidad → 316 px de ancho, lejos del borde de la zona segura (radio 205 px).
const k = 14;
await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="${PETROLEO}"/>
  <g transform="translate(${256 - 16 * k} ${256 - 12.7 * k}) scale(${k})"><path d="${chevron}" fill="${HUESO}"/></g>
</svg>`)).png().toFile(out('icons/icon-maskable-512.png'));

const lockup = await sharp(out('brand/png/transparente/lockup-oscuro-transparente.png')).resize({ width: 900 }).png().toBuffer();
await sharp({ create: { width: 1200, height: 630, channels: 4, background: PETROLEO } })
  .composite([{ input: lockup, gravity: 'center' }])
  .png()
  .toFile(out('og/nova-criterio-1200x630.png'));

// Logo para correos: los clientes de correo no admiten SVG. El horizontal oficial para fondo claro (1439 × 170), en PNG de 420 px de ancho con fondo
// transparente (se muestra a 210 px: doble resolución para pantallas densas).
mkdirSync(out('brand/email'), { recursive: true });
await sharp(out('brand/horizontal-claro.svg'), { density: 300 }).resize({ width: 420 }).png().toFile(out('brand/email/horizontal-claro-email.png'));

console.log('Listo: icon-192, icon-maskable-512, og/nova-criterio-1200x630 y brand/email/horizontal-claro-email.png.');
