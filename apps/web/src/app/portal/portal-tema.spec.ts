import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

const root = join(__dirname, '..', '..');
const read = (...p: string[]) => readFileSync(join(root, ...p), 'utf-8');
const page = read('app', 'portal', 'page.tsx');
const layout = read('app', 'portal', 'layout.tsx');
const componentDir = join(root, 'components', 'portal');
const components = readdirSync(componentDir).filter((f) => f.endsWith('.tsx'));
const all = [{ name: 'app/portal/page.tsx', src: page }, ...components.map((f) => ({ name: `components/portal/${f}`, src: readFileSync(join(componentDir, f), 'utf-8') }))];

/** Portal del auditado en oscuro (revisado con capturas reales, 2026-11-30): campos sin fondo propio y texto con color de línea; en F2 los estados usan solo tokens. */
describe('portal del auditado: tema oscuro', () => {
  it('todo campo de texto lleva el estilo común (fondo y color del tema; sin fondo propio caían al gris del navegador)', () => {
    const shared = read('components', 'portal', 'shared.tsx');
    expect(shared).toContain('bg-nc-panel text-nc-text placeholder:text-nc-muted');
    let textareas = 0;
    for (const { name, src } of all) {
      for (const t of src.match(/<textarea[\s\S]*?\/>/g) ?? []) {
        textareas++;
        expect({ name, usaElEstiloComun: t.includes('PORTAL_TEXTAREA') }).toEqual({ name, usaElEstiloComun: true });
      }
      // ningún <textarea> se queda sin cerrar en una sola etiqueta (la expresión de arriba no lo vería)
      expect((src.match(/<textarea/g) ?? []).length).toBe((src.match(/<textarea[\s\S]*?\/>/g) ?? []).length);
    }
    expect(textareas).toBe(3); // nota de entrega, nota de «Terminé» y la caja de mensajes (general y de cada requerimiento)
  });

  it('ningún texto usa el color de línea (nc-line-strong es de bordes: en oscuro casi no se lee); solo los íconos pueden', () => {
    for (const { src } of all) expect(src).not.toMatch(/text-xs text-nc-line-strong/);
    expect(read('components', 'portal', 'PortalThread.tsx')).toContain('text-xs text-nc-muted mt-1">{hint}');
    expect(page).toContain('hint="El equipo auditor te enviará instrucciones aquí"');
  });

  it('los estados usan SOLO tokens del tema (nada de la paleta de Tailwind ni del puente): el portal sigue sin nc-bridge (shell.spec)', () => {
    for (const { name, src } of all) {
      expect({ name, bridge: src.includes('nc-bridge') }).toEqual({ name, bridge: false });
      expect({ name, hex: /(?:bg|text|border)-\[#[0-9A-Fa-f]{3,6}\]/.test(src) }).toEqual({ name, hex: false });
    }
    expect(layout).not.toContain('nc-bridge');
  });
});
