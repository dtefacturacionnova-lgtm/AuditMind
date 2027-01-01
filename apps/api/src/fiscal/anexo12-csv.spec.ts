import { Anexo12Service } from './anexo12.service';

describe('Anexo 12 en CSV', () => {
  it('un texto con forma de fórmula no se ejecuta en Excel y los montos no cambian', () => {
    const row = { numero: 1, tipo: 'Formal', concepto: '=HYPERLINK("x")', norma: '@norma', articulo: 'Art. 1', descripcion: 'normal', monto: -5, impactoFiscal: 2, severidad: 'ALTA' };
    const csv = new Anexo12Service({} as never).generateCsv({
      auditId: 'a', auditTitle: 't', contribuyente: '+empresa', periodo: '2026', generatedAt: '2027-01-01T00:00:00Z',
      formales: [row], sustantivos: [], totales: { countFormales: 1, countSustantivos: 0, montoTotal: 0, impactoTotal: 0 },
    } as never);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain(`"'@norma"`);
    expect(csv).toContain(`Contribuyente,"'+empresa"`);
    expect(csv).toContain('"normal",-5.00,2.00');
  });
});
