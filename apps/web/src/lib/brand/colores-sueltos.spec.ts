import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';

/**
 * Modo oscuro, fase 2 (docs/modo-oscuro-plan.md): ninguna pantalla lleva un color fijo (#rrggbb) que no cambie con el tema.
 * Los colores salen de los tokens: clases `bg-nc-*`, variables `var(--nc-*)` (gráficos SVG, recharts, React Flow) o el semáforo (`lib/brand/semaforo.ts`).
 * Las únicas excepciones son valores que NO son de la interfaz y se anotan aquí con su razón.
 */
const SRC = join(__dirname, '..', '..');
const HEX = /#[0-9a-fA-F]{6}\b|['"]#[0-9a-fA-F]{3}['"]/;

const EXCEPCIONES: Record<string, string> = {
  'app/manifest.ts': 'el manifiesto de la PWA exige colores literales',
  'app/dashboard/admin/organization/page.tsx': 'color de marca de la organización cliente: es un dato, no la interfaz',
  'app/dashboard/pdf-tools/page.tsx': 'valor inicial del selector de color de las herramientas de PDF (dato del documento)',
  'lib/pdf-tools-config.ts': 'valores por defecto de las herramientas de PDF (color de marca de agua y de redacción)',
  'components/audits/WorkingPaperIndexReport.tsx': 'hoja clara que se imprime: va dentro de `.nc-paper` (tokens del claro aunque la app esté en oscuro)',
  'components/collections/AgingPanel.tsx': 'HTML de la ventana de impresión (documento aparte, siempre claro)',
  'components/layout/Sidebar.tsx': 'barra lateral anterior, sin usar (queda para volver atrás; decisión de borrarla pendiente del usuario)',
};

function archivos(dir: string, out: string[] = []): string[] {
  for (const nombre of readdirSync(dir)) {
    const ruta = join(dir, nombre);
    if (statSync(ruta).isDirectory()) archivos(ruta, out);
    else if (/\.(ts|tsx)$/.test(nombre) && !/\.spec\.tsx?$/.test(nombre)) out.push(ruta);
  }
  return out;
}

const rel = (f: string) => relative(SRC, f).split(sep).join('/');

describe('colores sueltos en las pantallas (modo oscuro, fase 2)', () => {
  const fuera = archivos(SRC).filter((f) => !rel(f).startsWith('lib/brand/')); // lib/brand define los tokens y el semáforo

  it('ningún archivo de la interfaz lleva un hexadecimal fijo salvo las excepciones anotadas', () => {
    const malos = fuera.filter((f) => !(rel(f) in EXCEPCIONES) && HEX.test(readFileSync(f, 'utf-8'))).map(rel);
    expect(malos).toEqual([]);
  });

  it('cada excepción sigue existiendo y sigue necesitándola (si ya no tiene hexadecimales, se quita de la lista)', () => {
    for (const ruta of Object.keys(EXCEPCIONES)) {
      const archivo = join(SRC, ruta);
      expect(statSync(archivo).isFile()).toBe(true);
      expect(HEX.test(readFileSync(archivo, 'utf-8'))).toBe(true);
    }
  });

  it('los gráficos leen los tokens: stroke/fill con var(--nc-*) y nunca con un hexadecimal', () => {
    for (const f of fuera) {
      if (rel(f) in EXCEPCIONES) continue;
      expect(readFileSync(f, 'utf-8')).not.toMatch(/(stroke|fill|color)=["']#/);
    }
  });

  it('ninguna clase de degradado suelta (from-/via-/to-) queda sin su bg-gradient: el barrido de degradados dejó bandas claras con texto blanco', () => {
    const sueltas = fuera.filter((f) => /[\s"'`](from|via)-[a-z]/.test(readFileSync(f, 'utf-8')) && !/bg-gradient-to/.test(readFileSync(f, 'utf-8'))).map(rel);
    expect(sueltas).toEqual([]);
  });

  it('la hoja clara existe y la usa el informe de índice de papeles', () => {
    expect(readFileSync(join(SRC, 'app', 'nc-bridge.css'), 'utf-8')).toMatch(/^\.nc-paper \{/m);
    expect(readFileSync(join(SRC, 'components/audits/WorkingPaperIndexReport.tsx'), 'utf-8')).toContain('className="nc-paper"');
  });

  it('React Flow toma sus colores de los tokens del tema', () => {
    const css = readFileSync(join(SRC, 'app', 'globals.css'), 'utf-8');
    expect(css).toMatch(/\.react-flow \{[^}]*--xy-background-color: rgb\(var\(--nc-panel-rgb\)\)/);
    expect(css).toMatch(/--xy-controls-button-background-color: rgb\(var\(--nc-panel-rgb\)\)/);
  });
});
