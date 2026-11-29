import { readFileSync } from 'fs';
import { join } from 'path';
import { VISITS_PAPER_CODE, VISITS_TAB, effectiveTab, paperTabs } from './paper-tabs';

/**
 * Paso 5 de visitas — REGRESIÓN: sin visitas (o fuera de B-00) las pestañas de los papeles son EXACTAMENTE las de siempre
 * (docs/visitas-auditoria-financiera-propuesta.md §8.3: «Encargos sin visitas: nada cambia»).
 */
const B00_TABS = ['Importación', 'Clasificación', 'Análisis'];

describe('pestañas: «Visitas» solo aparece donde corresponde', () => {
  it('en B-00 con un encargo que admite visitas se agrega al final, sin tocar las demás ni su orden', () => {
    expect(paperTabs({ paperCode: 'PT-FIN-B00', sectionTabs: B00_TABS, visitsSupported: true })).toEqual([...B00_TABS, VISITS_TAB]);
  });

  it.each([
    ['encargo que no admite visitas', { paperCode: 'PT-FIN-B00', sectionTabs: B00_TABS, visitsSupported: false }],
    ['todavía no se sabe si admite (cargando o sin permiso)', { paperCode: 'PT-FIN-B00', sectionTabs: B00_TABS, visitsSupported: undefined }],
    ['otro papel aunque el encargo admita visitas', { paperCode: 'PT-FIN-B01', sectionTabs: B00_TABS, visitsSupported: true }],
    ['papel sin código', { paperCode: undefined, sectionTabs: B00_TABS, visitsSupported: true }],
  ])('%s: las pestañas son exactamente las del papel', (_n, opts) => {
    expect(paperTabs(opts)).toEqual(B00_TABS);
  });

  it('un papel sin pestañas sigue plano (sin barra) aunque sea B-00 y admita visitas', () => {
    expect(paperTabs({ paperCode: 'PT-FIN-B00', sectionTabs: [], visitsSupported: true })).toEqual([]);
    expect(effectiveTab([], 'Visitas')).toBeNull();
  });

  it('no modifica la lista original', () => {
    const original = [...B00_TABS];
    paperTabs({ paperCode: 'PT-FIN-B00', sectionTabs: original, visitsSupported: true });
    expect(original).toEqual(B00_TABS);
  });

  it('el nombre y el código son los de siempre', () => {
    expect(VISITS_TAB).toBe('Visitas');
    expect(VISITS_PAPER_CODE).toBe('PT-FIN-B00');
  });
});

describe('pestaña activa', () => {
  it('con barra de pestañas: la elegida si existe, si no la primera', () => {
    expect(effectiveTab(B00_TABS, 'Clasificación')).toBe('Clasificación');
    expect(effectiveTab(B00_TABS, null)).toBe('Importación');
    expect(effectiveTab(B00_TABS, 'Visitas')).toBe('Importación'); // «Visitas» no existe si el encargo no las admite
    expect(effectiveTab([...B00_TABS, VISITS_TAB], 'Visitas')).toBe('Visitas');
  });

  it('con una sola pestaña o ninguna no hay barra: se muestran todas las secciones', () => {
    expect(effectiveTab([], null)).toBeNull();
    expect(effectiveTab(['Única'], 'Única')).toBeNull();
  });
});

describe('la pantalla del papel sigue mostrando las secciones de siempre', () => {
  const src = readFileSync(join(__dirname, '..', '..', 'components', 'working-papers', 'SmartPaperSections.tsx'), 'utf-8').replace(/\r\n/g, '\n');

  it('las secciones solo se ocultan mientras la pestaña «Visitas» está activa', () => {
    expect(src).toContain('{effectiveTab !== VISITS_TAB && (');
    expect(src).toContain('{effectiveTab === VISITS_TAB && (');
    expect(src).toContain('const visibleSections = effectiveTab ? sorted.filter(s => s.tab === effectiveTab) : sorted;');
  });

  it('B-00 sigue usando el importador de S1 y el clasificador de S2, y la lógica de pestañas ya no está duplicada en la pantalla', () => {
    expect(src).toContain('<TrialBalanceImporter');
    expect(src).toContain('<AccountClassifier');
    expect(src).toContain("paperTabs({ paperCode, sectionTabs, visitsSupported: visitsInfo?.supported })");
    expect(src).not.toMatch(/const VISITS_TAB =/);
  });
});
