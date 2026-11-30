// Regenera apps/api/src/common/brand/brand-assets.ts a partir de los archivos oficiales de apps/web/public/brand. Uso, desde apps/api:
//   node scripts/generate-brand-assets.mjs
// La API no puede leer los archivos de la web en producción, así que el contenido del logo para el PDF viaja como texto. `brand-semaforo.spec.ts` comprueba que
// el archivo generado sigue idéntico a los de la web: si cambia el logo, se vuelve a correr este script.
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const brand = join(here, '..', '..', 'web', 'public', 'brand');
const read = (p) => readFileSync(join(brand, p), 'utf-8').trim();

const out = `/**
 * Archivos oficiales del logo de Nova-AudiTech y del isotipo NT de NovaTech, para el PDF (portada y pie). Son copia EXACTA de \`apps/web/public/brand/…\`: la API
 * no puede leer los archivos de la web en producción, así que el contenido viaja como texto. \`brand.spec.ts\` comprueba que siguen idénticos a los de la web.
 * Generado por \`scripts/generate-brand-assets.mjs\` (no editar a mano; si el logo cambia, se vuelve a generar).
 */

export const LOCKUP_CLARO_SVG: string = ${JSON.stringify(read('lockup-claro.svg'))};

export const LOCKUP_UNA_TINTA_NEGRO_SVG: string = ${JSON.stringify(read('lockup-una-tinta-negro.svg'))};

export const NT_ISOTYPE_CLARO_SVG: string = ${JSON.stringify(read('isotipo-novatech/isotipo-NT-onda-claro.svg'))};
`;
writeFileSync(join(here, '..', 'src', 'common', 'brand', 'brand-assets.ts'), out, 'utf-8');
console.log('Listo: apps/api/src/common/brand/brand-assets.ts');
