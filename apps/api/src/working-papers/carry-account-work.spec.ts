/* eslint-disable @typescript-eslint/no-explicit-any */
import { carryAccountWork } from './carry-account-work';

const fresh = (cuenta: string) => ({ cuenta, descripcion: 'Anticipos', saldo_actual: 500, saldo_anterior: 400 });
const worked = { id: 'r1', cuenta: '1190', descripcion: 'Anticipos', saldo_actual: 500, nota_auditor: 'revisada', ajuste_debito: 20 };
const evidence = new Map([['b01', { r1: { attachments: [{ id: 'a1' }] } }]]);
const classification = new Map([['1190', 'B-02c']]);
const base = { classification, evidence, now: '2027-01-01T00:00:00.000Z' };

describe('una cuenta que cambia de cédula no pierde el trabajo del auditor', () => {
  it('destino reconsolidado primero: toma notas, ajustes y evidencia de la otra cédula', () => {
    const out = carryAccountWork({ ...base, paperId: 'b02', keys: ['S4'], fresh: { S4: [fresh('1190')] }, own: new Map(), others: [{ paperId: 'b01', row: worked }] });
    expect((out.sections.S4 as any[])[0]).toMatchObject({ id: 'r1', nota_auditor: 'revisada', ajuste_debito: 20, saldo_actual: 500 });
    expect(out.evidence).toEqual({ r1: { attachments: [{ id: 'a1' }] } });
  });

  it('origen reconsolidado primero: la fila queda marcada sin saldo ni ajuste y el destino los recupera de ahí', () => {
    const source = carryAccountWork({ ...base, paperId: 'b01', keys: ['S5'], fresh: {}, own: new Map([['S5', [worked]]]), others: [] });
    const marker = (source.sections.S5 as any[])[0];
    expect(marker).toMatchObject({ saldo_actual: 0, ajuste_debito: 0, reclasificada_a: 'B-02c', nota_auditor: 'revisada' });
    expect(marker.descripcion).toBe('Pasó a B-02c — Anticipos');

    const target = carryAccountWork({ ...base, paperId: 'b02', keys: ['S4'], fresh: { S4: [fresh('1190')] }, own: new Map(), others: [{ paperId: 'b01', row: marker }] });
    expect((target.sections.S4 as any[])[0]).toMatchObject({ id: 'r1', ajuste_debito: 20, nota_auditor: 'revisada', descripcion: 'Anticipos' });
    expect((target.sections.S4 as any[])[0].reclasificada_a).toBeUndefined();

    // Volver a reconsolidar el origen no duplica la marca ni su texto.
    const again = carryAccountWork({ ...base, paperId: 'b01', keys: ['S5'], fresh: {}, own: new Map([['S5', [marker]]]), others: [] });
    expect(again.sections.S5).toEqual([marker]);
  });

  it('una cuenta sin trabajo que sale no deja rastro', () => {
    const out = carryAccountWork({ ...base, paperId: 'b01', keys: ['S5'], fresh: {}, own: new Map([['S5', [{ cuenta: '1190', saldo_actual: 5 }]]]), others: [] });
    expect(out.sections).toEqual({});
  });
});
