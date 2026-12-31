import { readFileSync } from 'fs';
import { join } from 'path';
import { DEFAULT_PAPER, PAPER_CHOICES, PAPER_STORAGE_KEY, parsePaperChoice, printPageSize, readPaper, storePaper, withPaper } from './paper';

/** Selector Carta / Oficio (decisión del usuario, 2026-11-30: en Latinoamérica se imprime en carta u oficio, no en A4; oficio = 8.5 × 13 in). */
describe('tamaño de papel: carta u oficio', () => {
  it('sin elegir (o con un valor raro) es carta; solo «oficio» cambia', () => {
    expect(DEFAULT_PAPER).toBe('carta');
    expect([...PAPER_CHOICES]).toEqual(['carta', 'oficio']);
    for (const v of [null, undefined, '', 'a4', 'letter', 'legal', 'Oficio', 7]) expect(parsePaperChoice(v)).toBe('carta');
    expect(parsePaperChoice('oficio')).toBe('oficio');
  });

  it('la elección se guarda y se lee; sin almacenamiento o con almacenamiento roto vuelve a carta sin lanzar', () => {
    const mem: Record<string, string> = {};
    const storage = { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; } };
    storePaper('oficio', storage);
    expect(mem[PAPER_STORAGE_KEY]).toBe('oficio');
    expect(readPaper(storage)).toBe('oficio');
    storePaper('carta', storage);
    expect(readPaper(storage)).toBe('carta');
    expect(readPaper(undefined)).toBe('carta');
    expect(readPaper({ getItem: () => { throw new Error('bloqueado'); } })).toBe('carta');
    expect(() => storePaper('oficio', { setItem: () => { throw new Error('cuota'); } })).not.toThrow();
  });

  it('las descargas de PDF llevan ?papel=oficio solo con oficio, con o sin otros parámetros', () => {
    expect(withPaper('/reports/audit/a1/pdf', 'carta')).toBe('/reports/audit/a1/pdf');
    expect(withPaper('/reports/audit/a1/pdf', 'oficio')).toBe('/reports/audit/a1/pdf?papel=oficio');
    expect(withPaper('/x/pdf?mode=preliminary', 'oficio')).toBe('/x/pdf?mode=preliminary&papel=oficio');
  });

  it('las hojas que se imprimen desde el navegador usan las pulgadas exactas', () => {
    expect(printPageSize('carta')).toBe('Letter');
    expect(printPageSize('oficio')).toBe('8.5in 13in');
  });
});

describe('cableado del selector', () => {
  const read = (...p: string[]) => readFileSync(join(__dirname, '..', ...p), 'utf-8');

  it('el menú del usuario lo ofrece justo después de la apariencia y antes de «Cerrar sesión»', () => {
    const nav = read('components', 'layout', 'TopNav.tsx');
    expect(nav.indexOf('<PaperSelector />')).toBeGreaterThan(nav.indexOf('<ThemeSelector />'));
    expect(nav.indexOf('<PaperSelector />')).toBeLessThan(nav.indexOf('Cerrar sesión'));
    const sel = read('components', 'layout', 'PaperSelector.tsx');
    expect(sel).toContain('role="radiogroup"');
    expect(sel).toContain('aria-checked={on}');
  });

  it('cada descarga de PDF (informe, papel, control interno, CAATs) manda el tamaño elegido', () => {
    expect(read('app', 'dashboard', 'reports', 'audit', '[id]', 'page.tsx')).toContain('withPaper(`/reports/audit/${id}/pdf?mode=');
    expect(read('app', 'dashboard', 'working-papers', '[id]', 'page.tsx')).toContain('withPaper(`/working-papers/${params.id}/pdf`)');
    expect(read('components', 'audits', 'ControlInternoTab.tsx')).toContain('withPaper(`/working-papers/control-interno-report/${auditId}/pdf`)');
    expect(read('app', 'dashboard', 'analytics', 'page.tsx')).toContain('withPaper(`/ai/analytics/${selected.id}/pdf`)');
  });

  it('las hojas de impresión del navegador toman el tamaño elegido y ninguna dice A4 ni «Letter» fijo', () => {
    const informe = read('app', 'dashboard', 'reports', 'audit', '[id]', 'page.tsx');
    expect(informe).toContain('size: ${printPageSize(paper)};');
    expect(informe).not.toMatch(/size: (A4|Letter)/);
    const indice = read('components', 'audits', 'WorkingPaperIndexReport.tsx');
    expect(indice).toContain('size: ${printPageSize(readPaper())};');
    expect(indice).not.toMatch(/size: (A4|Letter)/);
  });
});
