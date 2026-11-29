import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

/**
 * Candado de la escala única de riesgo y estado (manual de marca 1.0, p. 11): ninguna pantalla pinta riesgo, severidad o estado con los colores sueltos de
 * antes. El semáforo vive en lib/brand/semaforo.ts (SEMAFORO, SEM_FILL_CLASS) y las pantallas lo importan; los gráficos que no son riesgo usan los tokens
 * de marca (var(--nc-accent), var(--nc-muted)…).
 */

const SRC = join(__dirname, '..', '..');

/** Hex de riesgo antiguos (rojo, naranja, ámbar, verde y azul de Tailwind que pintaban severidad y estado). */
const OLD_RISK_HEX = ['#ef4444', '#f97316', '#f59e0b', '#10b981', '#dc2626', '#ea580c', '#d97706', '#2563eb', '#22c55e', '#eab308'];

/**
 * Excepciones explícitas (ruta relativa a src, con «/»). Debe quedar vacía: un color de marca ajeno al riesgo que coincida con uno de estos hex se justifica
 * aquí en un comentario, con su archivo. Hoy no hay ninguno.
 */
const EXCEPTIONS: readonly string[] = [];

const EXTENSIONS = /\.(ts|tsx|css)$/;
const SKIP_FILE = /\.spec\.(ts|tsx)$/;
const SKIP_PATHS = new Set(['lib/brand/semaforo.ts']);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === 'node_modules' || name === '.next') continue;
      walk(full, out);
    } else if (EXTENSIONS.test(name) && !SKIP_FILE.test(name)) {
      out.push(full);
    }
  }
  return out;
}

describe('escala única de riesgo y estado (manual, p. 11)', () => {
  const files = walk(SRC)
    .map((f) => ({ full: f, rel: relative(SRC, f).split('\\').join('/') }))
    .filter((f) => !SKIP_PATHS.has(f.rel) && !EXCEPTIONS.includes(f.rel));

  it('recorre el código fuente de la web', () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it('ninguna pantalla usa los hex de riesgo antiguos: importa SEMAFORO o SEM_FILL_CLASS de lib/brand/semaforo', () => {
    const found: string[] = [];
    for (const { full, rel } of files) {
      const lines = readFileSync(full, 'utf-8').split(/\r?\n/);
      lines.forEach((line, i) => {
        const lower = line.toLowerCase();
        for (const hex of OLD_RISK_HEX) {
          if (lower.includes(hex)) found.push(`${rel}:${i + 1} ${hex}`);
        }
      });
    }
    expect(found).toEqual([]);
  });

  it('la lista de excepciones es mínima', () => {
    expect(EXCEPTIONS.length).toBeLessThanOrEqual(3);
  });
});
