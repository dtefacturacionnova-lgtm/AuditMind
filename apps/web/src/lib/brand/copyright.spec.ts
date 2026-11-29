import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { COPYRIGHT_OWNER, NOVATECH_ISOTYPE_FILES, copyrightText } from './copyright';

const SRC = join(__dirname, '..', '..');
const read = (...p: string[]) => readFileSync(join(SRC, ...p), 'utf-8');

describe('aviso de derechos (manual, p. 12)', () => {
  it('versión completa y corta, con el texto exacto del manual', () => {
    expect(copyrightText('full', 2026)).toBe('© 2026 NovaTech Intelligent Systems, S.A. de C.V. · Nova Criterio es una marca de NovaTech · Todos los derechos reservados');
    expect(copyrightText('short', 2026)).toBe('© 2026 NovaTech Intelligent Systems, S.A. de C.V. · Todos los derechos reservados');
  });

  it('el año sale de la fecha actual y no se usa ®', () => {
    const y = new Date().getFullYear();
    expect(copyrightText('full')).toContain(`© ${y} `);
    expect(copyrightText('short', 2031)).toContain('© 2031 ');
    for (const v of ['full', 'short'] as const) expect(copyrightText(v)).not.toContain('®');
    expect(COPYRIGHT_OWNER).toBe('NovaTech Intelligent Systems, S.A. de C.V.');
  });

  it('el isotipo va en una tinta (carbón o hueso), nunca en coral', () => {
    for (const f of Object.values(NOVATECH_ISOTYPE_FILES)) {
      const svg = readFileSync(join(SRC, '..', 'public', f), 'utf-8');
      expect(svg).not.toMatch(/FF5A36/i);
      expect(new Set(svg.match(/stroke="#[0-9A-Fa-f]{6}"/g)).size).toBe(1);
    }
  });
});

describe('dónde va el aviso', () => {
  it('acceso y creación de contraseña: versión completa', () => {
    for (const f of [['app', '(auth)', 'login', 'page.tsx'], ['app', 'auth', 'set-password', 'page.tsx']]) {
      expect(read(...f)).toContain('<CopyrightNotice variant="full"');
    }
  });

  it('barra de pie del dashboard, portal, páginas de firma y precios', () => {
    expect(read('app', 'dashboard', 'layout.tsx')).toContain('<CopyrightNotice />');
    expect(read('app', 'portal', 'layout.tsx')).toContain('<CopyrightNotice />');
    expect(read('components', 'signature', 'PublicShell.tsx')).toContain('<CopyrightNotice');
    expect(read('components', 'pricing', 'PricingChrome.tsx')).toContain('<CopyrightNotice />');
  });

  it('la vista compacta usa la corta y desde 1280 px la completa (el año lo calcula el servidor)', () => {
    const c = read('components', 'brand', 'CopyrightNotice.tsx');
    expect(c).toContain("copyrightText('full', year)");
    expect(c).toContain("copyrightText('short', year)");
    expect(c).toContain('new Date().getFullYear()');
    expect(c).toContain('text-[10.5px]');
  });

  it('no queda ningún «©» escrito a mano con año fijo ni el pie anterior', () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx$/.test(f)) files.push(p); } };
    walk(SRC);
    for (const f of files) {
      const s = readFileSync(f, 'utf-8');
      expect(s).not.toMatch(/©\s*20\d\d/);
      expect(s).not.toContain('Nova Criterio © ');
      expect(s).not.toMatch(/©\s*\{new Date/);
    }
  });
});
