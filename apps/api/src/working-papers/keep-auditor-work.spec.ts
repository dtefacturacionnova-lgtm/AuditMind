import { balancesChanged, mergeDeficiencies, writtenTexts } from './keep-auditor-work';

describe('reconsolidar una sumaria sin pisar lo escrito', () => {
  it('conserva la conclusión con texto y deja llenar la vacía', () => {
    const existing = new Map<string, unknown>([['S6', '  '], ['S9', 'Mi conclusión']]);
    expect(writtenTexts(['S6', 'S9'], existing)).toEqual({ S9: 'Mi conclusión' });
  });

  it('avisa solo si cambiaron cuentas o saldos', () => {
    const existing = new Map<string, unknown>([['S2', [{ cuenta: '11', saldo_actual: 100, saldo_anterior: 90, nota_auditor: 'ok' }]]]);
    expect(balancesChanged(['S2'], existing, { S2: [{ cuenta: '11', saldo_actual: 100, saldo_anterior: 90 }] })).toBe(false);
    expect(balancesChanged(['S2'], existing, { S2: [{ cuenta: '11', saldo_actual: 120, saldo_anterior: 90 }] })).toBe(true);
  });
});

describe('deficiencias de control en PT-NIA265', () => {
  const fresh = [{
    '#': '1', 'Descripción de la deficiencia': 'Pagos sin autorización', 'Proceso/Área afectada': 'C-02',
    'Severidad': 'DEFICIENCIA_MATERIAL', 'Riesgo potencial': 'Causa nueva', 'Cuentas EEFF afectadas': '', 'Ref. PT origen': 'PT-A3::S4',
  }];

  it('conserva las columnas llenadas a mano y refresca la severidad', () => {
    const [row] = mergeDeficiencies([{
      '#': '1', 'Descripción de la deficiencia': 'Pagos sin autorización', 'Proceso/Área afectada': 'C-02',
      'Severidad': 'DEFICIENCIA_MENOR', 'Cuentas EEFF afectadas': 'Bancos', 'Recomendación': 'Doble firma', 'Ref. PT origen': 'A-04',
    }], fresh);
    expect(row).toMatchObject({
      'Severidad': 'DEFICIENCIA_MATERIAL', 'Cuentas EEFF afectadas': 'Bancos', 'Recomendación': 'Doble firma', 'Ref. PT origen': 'A-04',
      'Riesgo potencial': 'Causa nueva',
    });
  });

  it('mantiene las filas del auditor y retira las del origen que ya no existen y nadie completó', () => {
    const merged = mergeDeficiencies([
      { '#': '1', 'Descripción de la deficiencia': 'Escrita a mano', 'Proceso/Área afectada': 'Caja' },
      { '#': '2', 'Descripción de la deficiencia': 'Vieja sin completar', 'Ref. PT origen': 'PT-ITGC::S1', 'Cuentas EEFF afectadas': '' },
      { '#': '3', 'Descripción de la deficiencia': 'Vieja ya trabajada', 'Ref. PT origen': 'PT-A3::S4', 'Recomendación': 'x' },
      { '#': '4', 'Descripción de la deficiencia': '' },
    ], fresh);
    expect(merged.map((r) => [r['#'], r['Descripción de la deficiencia']])).toEqual([
      ['1', 'Pagos sin autorización'], ['2', 'Escrita a mano'], ['3', 'Vieja ya trabajada'],
    ]);
  });
});

describe('deficiencias con referencia a su origen', () => {
  const source = (description: string, severidad = 'DEFICIENCIA_MENOR') => ({
    '#': '1', 'Descripción de la deficiencia': description, 'Proceso/Área afectada': 'C-01', 'Severidad': severidad,
    'Ref. PT origen': 'PT-A3::S4', _origen: 'wp:S4:r1',
  });

  it('al mejorar la redacción no se duplica y lo corregido se conserva, aunque el origen cambie lo demás', () => {
    const [imported] = mergeDeficiencies([], [source('pago sin firma')]);
    const edited = { ...imported, 'Descripción de la deficiencia': 'Pagos emitidos sin firma autorizada', 'Recomendación': 'Doble firma' };
    const merged = mergeDeficiencies([edited], [source('pago sin firma', 'DEFICIENCIA_MATERIAL')]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      'Descripción de la deficiencia': 'Pagos emitidos sin firma autorizada', 'Severidad': 'DEFICIENCIA_MATERIAL', 'Recomendación': 'Doble firma',
    });
  });

  it('si el origen desaparece, la fila con nota o evidencia no se retira; la intacta sí', () => {
    const [imported] = mergeDeficiencies([], [source('pago sin firma')]);
    expect(mergeDeficiencies([imported], [])).toEqual([]);
    expect(mergeDeficiencies([{ ...imported, _nota: 'conversado con gerencia' }], [])).toHaveLength(1);
    expect(mergeDeficiencies([{ ...imported, _attachments: '[{"id":"a"}]' }], [])).toHaveLength(1);
  });
});

describe('saldos sin cambios', () => {
  it('una tabla que solo tiene filas a mano (no se reescribe) o una marca de cuenta trasladada no cuentan como cambio', () => {
    const existing = new Map<string, unknown>([['S2', [{ cuenta: 'M1', saldo_actual: 5 }]], ['S3', [{ cuenta: '11', reclasificada_a: 'B-02a', saldo_actual: 0 }]]]);
    expect(balancesChanged(['S2', 'S3'], existing, { S3: [] })).toBe(false);
  });
});

describe('deficiencias después de guardar la tabla en pantalla', () => {
  // Lo mismo que hace la tabla web al guardar: cada celda pasa a texto.
  const saved = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, String(v)]));
  const source = (description: string, origin = `wp:S4:${description}`) => ({
    '#': '1', 'Descripción de la deficiencia': description, 'Proceso/Área afectada': 'C-01', 'Severidad': 'DEFICIENCIA_MENOR',
    'Ref. PT origen': 'PT-A3::S4', _origen: origin,
  });

  it('lo corregido por el auditor se conserva', () => {
    const [imported] = mergeDeficiencies([], [source('pago sin firma')]);
    const edited = saved({ ...imported, 'Descripción de la deficiencia': 'Pagos sin firma autorizada' });
    const [row] = mergeDeficiencies([edited], [source('pago sin firma')]);
    expect(row['Descripción de la deficiencia']).toBe('Pagos sin firma autorizada');
  });

  it('corregir el texto en el papel de origen no duplica la deficiencia', () => {
    const [imported] = mergeDeficiencies([], [source('pago sin frima')]);
    const worked = saved({ ...imported, 'Recomendación': 'Doble firma' });
    const merged = mergeDeficiencies([worked], [source('pago sin firma')]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ 'Descripción de la deficiencia': 'pago sin firma', 'Recomendación': 'Doble firma' });
  });
});
