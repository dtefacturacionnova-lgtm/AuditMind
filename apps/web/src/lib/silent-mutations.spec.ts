import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

/**
 * `.mutate()` se traga el error. Si la pantalla no lo muestra, la acción falla y nada cambia: en ese caso se usa `mutateAsync` sin `catch`,
 * y el aviso común (ErrorNoticeHost) lo dice.
 */
const SILENT_ON_PURPOSE = ['checkin', 'markRead', 'markAllRead'];   // liberar el papel y marcar avisos como leídos: no le sirven al usuario
const HANDLED_ELSEWHERE = ['admin/paper-library/page.tsx'];         // pasa `done`, que incluye onError

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? sources(join(dir, e.name)) : e.name.endsWith('.tsx') ? [join(dir, e.name)] : []);
}

function callText(source: string, start: number): string {
  let depth = 0;
  for (let i = source.indexOf('(', start); i < source.length; i++) {
    if (source[i] === '(') depth++;
    else if (source[i] === ')' && --depth === 0) return source.slice(start, i + 1);
  }
  return source.slice(start);
}

it('ninguna acción falla en silencio', () => {
  const silent: string[] = [];
  for (const file of sources(join(__dirname, '..'))) {
    const path = file.replace(/\\/g, '/');
    if (HANDLED_ELSEWHERE.some(h => path.endsWith(h))) continue;
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/(\w+)\.mutate\(/g)) {
      const name = match[1];
      if (SILENT_ON_PURPOSE.includes(name) || callText(source, match.index!).includes('onError')) continue;
      if (new RegExp(`\\b${name}\\??\\.(isError|error|status)\\b`).test(source)) continue;
      silent.push(`${path.split('/src/')[1]}:${source.slice(0, match.index).split('\n').length} ${name}`);
    }
  }
  expect(silent).toEqual([]);
});
