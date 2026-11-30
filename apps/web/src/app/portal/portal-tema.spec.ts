import { readFileSync } from 'fs';
import { join } from 'path';

const page = readFileSync(join(__dirname, 'page.tsx'), 'utf-8');
const layout = readFileSync(join(__dirname, 'layout.tsx'), 'utf-8');

/** Portal del auditado en oscuro (revisado con capturas reales, 2026-11-30): campos sin fondo propio, texto con color de línea y etiqueta de estado clara. */
describe('portal del auditado: tema oscuro', () => {
  it('los campos de texto llevan fondo y color del tema (sin fondo propio caían al gris del navegador)', () => {
    const textareas = page.match(/<textarea[\s\S]*?\/>/g) ?? [];
    expect(textareas.length).toBe(2);
    for (const t of textareas) expect(t).toContain('bg-nc-panel text-nc-text placeholder:text-nc-muted');
  });

  it('ningún texto usa el color de línea (nc-line-strong es de bordes: en oscuro casi no se lee); solo los íconos pueden', () => {
    expect(page).not.toMatch(/text-xs text-nc-line-strong/);
    expect(page).toContain('text-xs text-nc-muted mt-1">El equipo auditor te enviará instrucciones aquí');
  });

  it('la etiqueta de estado (PBC_STATUS_CONFIG, nombres de Tailwind) lleva nc-bridge SOLO ella; el diseño del portal sigue sin puente (shell.spec)', () => {
    expect(page).toMatch(/<span className=\{`nc-bridge flex items-center gap-1\.5 px-3 py-1\.5 rounded-\[3px\][^`]*\$\{st\.bg\} \$\{st\.color\}`\}>/);
    expect(layout).not.toContain('nc-bridge');
  });
});
