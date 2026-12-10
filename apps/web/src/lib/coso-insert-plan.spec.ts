import { keysToWrite, planCosoInsert, sectionHasContent } from './coso-insert-plan';

const llenas = [
  { sectionKey: 'S1_EVAL', value: 'EFECTIVO' }, { sectionKey: 'S6', value: 'EFECTIVO' }, { sectionKey: 'S7', value: 'ENFOQUE_MIXTO' },
  { sectionKey: 'S8', value: [{ '#': '1', 'Descripción de la Deficiencia': 'Falta de política', 'Recomendación': '' }] },
  { sectionKey: 'S9', value: 'Conclusión redactada por el auditor.' },
];
const vacias = [
  { sectionKey: 'S6', value: '' }, { sectionKey: 'S7', value: null }, { sectionKey: 'S8', value: [{ '#': '1', 'Descripción de la Deficiencia': '' }] },
  { sectionKey: 'S9', value: '   ' },
];

describe('sectionHasContent', () => {
  it.each([
    [undefined, false], [null, false], ['', false], ['  \n ', false], ['texto', true], ['EFECTIVO', true],
    [[], false], [[{ '#': '1', a: '' }], false], [[{ '#': '1', a: 'x' }], true],
  ])('%p → %p', (v, esperado) => { expect(sectionHasContent(v)).toBe(esperado); });
});

describe('planCosoInsert / keysToWrite', () => {
  it('con S6–S9 llenas, el modo por defecto («empty») no escribe ninguna de esas secciones', () => {
    const plan = planCosoInsert(llenas);
    expect(plan.filter(t => t.hasContent).map(t => t.key)).toEqual(['S1_EVAL', 'S6', 'S7', 'S8', 'S9']);
    const escritas = keysToWrite(plan, 'empty');
    for (const k of ['S6', 'S7', 'S8', 'S9', 'S1_EVAL']) expect(escritas).not.toContain(k);
    expect(escritas).toEqual(['S2_EVAL', 'S3_EVAL', 'S4_EVAL', 'S5_EVAL']);
  });

  it('con S6–S9 llenas, «all» reemplaza todo', () => {
    expect(keysToWrite(planCosoInsert(llenas), 'all')).toHaveLength(9);
  });

  it('con S6–S9 vacías, ambos modos escriben las 9 secciones', () => {
    const plan = planCosoInsert(vacias);
    expect(plan.filter(t => t.hasContent)).toHaveLength(0);
    expect(keysToWrite(plan, 'empty')).toHaveLength(9);
    expect(keysToWrite(plan, 'all')).toHaveLength(9);
  });

  it('sin secciones cargadas se trata todo como vacío', () => {
    expect(keysToWrite(planCosoInsert(undefined), 'empty')).toHaveLength(9);
  });
});
