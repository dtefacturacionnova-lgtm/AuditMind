import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

const SRC = join(__dirname, '..', '..');
const read = (...p: string[]) => readFileSync(join(SRC, ...p), 'utf-8');

/**
 * Decisión del usuario (2026-11-30): en Acceso y en el menú del usuario el logo va a TODO COLOR en el tema claro y con su versión oscura en el tema oscuro
 * (`ink="color-auto"`). El manual reserva el degradado para la web pública y las presentaciones, así que es una excepción acotada: este guardia impide
 * que se extienda a otras pantallas sin querer.
 */
describe('logo a todo color en Acceso y en el menú del usuario', () => {
  it('el componente dibuja `color` en claro y `oscuro` en oscuro con las mismas clases de tema que la tinta automática', () => {
    const c = read('components', 'brand', 'NovaAudiTechLogo.tsx');
    expect(c).toContain("ink?: LogoInk | 'auto' | 'color-auto';");
    expect(c).toContain("if (ink !== 'auto' && ink !== 'color-auto') return img(ink);");
    expect(c).toContain("{img(ink === 'color-auto' ? 'color' : 'claro', 'nc-logo-light')}");
    expect(c).toContain("{img('oscuro', 'nc-logo-dark')}");
  });

  it('Acceso (inicio de sesión, dos pantallas) y definir contraseña usan el logo a todo color, sobre su placa petróleo', () => {
    const plate = '<div className="nc-logo-plate"><NovaAudiTechLogo shape="lockup" ink="color-auto" width={320} /></div>';
    expect(read('app', '(auth)', 'login', 'page.tsx').split(plate)).toHaveLength(3); // dos apariciones
    expect(read('app', 'auth', 'set-password', 'page.tsx')).toContain(plate);
  });

  it('la placa y la banda son petróleo (#0A2630, manual p. 5) en el tema claro y desaparecen en el oscuro: el ^ y el nombre del logo a todo color son hueso y no se ven sobre fondo claro', () => {
    const css = read('app', 'globals.css');
    expect(css).toMatch(/\.nc-logo-plate \{[^}]*background: #0A2630;/);
    expect(css).toMatch(/\.nc-logo-band \{ background: #0A2630; \}/);
    expect(css).toContain(":root[data-theme='dark'] .nc-logo-plate, :root[data-theme='dark'] .nc-logo-band { background: transparent; }");
    expect(css).toContain(":root:not([data-theme='light']) .nc-logo-plate, :root:not([data-theme='light']) .nc-logo-band { background: transparent; }");
    expect(read('components', 'layout', 'TopNav.tsx')).toContain('className="nc-logo-band flex justify-center');
  });

  it('el menú del usuario lleva el logo a todo color arriba, antes de los datos de la persona', () => {
    const nav = read('components', 'layout', 'TopNav.tsx');
    const logo = nav.indexOf('<NovaAudiTechLogo shape="lockup" ink="color-auto" width={320} />');
    expect(logo).toBeGreaterThan(0);
    expect(logo).toBeLessThan(nav.indexOf("user.organizationName ?? 'Mi Organización'"));
  });

  it('ninguna otra pantalla usa el degradado (`ink="color"` ni `color-auto`) fuera de esas tres', () => {
    const allowed = new Set(['app/(auth)/login/page.tsx', 'app/auth/set-password/page.tsx', 'components/layout/TopNav.tsx', 'components/brand/NovaAudiTechLogo.tsx', 'components/brand/logo-color-auto.spec.ts']);
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) { walk(p); continue; }
        if (!/\.(tsx|ts)$/.test(n)) continue;
        const rel = p.slice(SRC.length + 1).replace(/\\/g, '/');
        if (allowed.has(rel)) continue;
        if (/ink="color(-auto)?"|ink=\{['"]color(-auto)?['"]\}/.test(readFileSync(p, 'utf-8'))) offenders.push(rel);
      }
    };
    walk(SRC);
    expect(offenders).toEqual([]);
  });
});
