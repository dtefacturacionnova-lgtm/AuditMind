import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

/**
 * Principios de interfaz del manual de marca 1.0 (p. 8 y 10) que se pueden vigilar leyendo el código: sin coral, sin degradados, sin colores decorativos fuera
 * de la paleta y sin píldoras en etiquetas con texto. (El ocre «máximo dos veces por pantalla» se mide en el navegador, no aquí.)
 */
const SRC = join(__dirname, '..', '..');
const files: string[] = [];
(function walk(d: string) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(tsx?|css)$/.test(f) && !/\.spec\.tsx?$/.test(f)) files.push(p);
  }
})(SRC);
const rel = (p: string) => p.slice(SRC.length + 1).replace(/\\/g, '/');

describe('principios de interfaz', () => {
  it('no hay coral (#FF5A36): es de NovaTech como empresa, no de Nova-AudiTech', () => {
    expect(files.filter((f) => /FF5A36/i.test(readFileSync(f, 'utf-8'))).map(rel)).toEqual([]);
  });

  it('no hay degradados, salvo la regleta del papel y el halo del cargador de borrado', () => {
    const ALLOWED = new Set(['components/brand/LedgerPage.tsx', 'components/ui/DocumentDeleteLoader.tsx']);
    const bad = files.filter((f) => !ALLOWED.has(rel(f)) && !rel(f).startsWith('lib/brand/') && /bg-gradient|linear-gradient|radial-gradient/.test(readFileSync(f, 'utf-8')));
    expect(bad.map(rel)).toEqual([]);
  });

  it('no hay paletas decorativas fuera de la marca (índigo, violeta, púrpura, cielo, cian, verde azulado, rosa, fucsia, lima)', () => {
    const re = /(?<![\w-])(?:bg|text|border|ring|from|to|via|divide|fill|stroke|outline|decoration|accent|placeholder)-(?:indigo|violet|purple|sky|cyan|teal|pink|fuchsia|lime)-\d{2,3}\b/;
    expect(files.filter((f) => !rel(f).startsWith('lib/brand/') && re.test(readFileSync(f, 'utf-8'))).map(rel)).toEqual([]);
  });

  it('las etiquetas con texto no son píldoras: ningún rounded-full junto a px- sin tamaño fijo (los círculos de ícono o avatar llevan w-/h-)', () => {
    const offenders: string[] = [];
    for (const f of files.filter((x) => x.endsWith('.tsx'))) {
      readFileSync(f, 'utf-8').split('\n').forEach((ln, i) => {
        if (ln.includes('rounded-full') && /(^|[\s"'`])px-/.test(ln) && !/(^|[\s"'`])(w|h|size)-\d|aspect-square|animate-|\bw-\[|\bh-\[|overflow-hidden/.test(ln)) {
          offenders.push(`${rel(f)}:${i + 1}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
