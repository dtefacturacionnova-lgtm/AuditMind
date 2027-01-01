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
