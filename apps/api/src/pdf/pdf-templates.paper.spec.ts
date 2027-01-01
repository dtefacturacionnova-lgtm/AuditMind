import { renderWorkingPaperBody } from './pdf-templates';

const paper = (sections: unknown[]) => renderWorkingPaperBody({
  paper: {
    code: 'B-01', title: 'Papel', type: 'x', wpKind: 'x', status: 'DRAFT', indexSection: 'B', version: 1,
    audit: { title: 'Encargo' }, sections, content: {}, sourceLinks: [], targetLinks: [],
  },
} as never);

describe('PDF del papel: no omite trabajo hecho', () => {
  it('imprime las columnas que solo existen en filas posteriores y los nombres de los adjuntos', () => {
    const html = paper([{ sectionKey: 'S1', label: 'Matriz', fieldType: 'MATRIX', value: [
      { Cuenta: '1101' }, { Cuenta: '1102', Observacion: 'solo aquí', attachments: [{ filename: 'soporte.pdf' }] },
    ] }]);
    expect(html).toContain('solo aquí');
    expect(html).toContain('soporte.pdf');
    expect(html).not.toContain('[object Object]');
  });

  it('muestra la lista de verificación como tabla, no como JSON', () => {
    const html = paper([{ sectionKey: 'S2', label: 'Lista', fieldType: 'CHECKLIST', value: JSON.stringify({
      items: [{ label: 'Carta firmada', value: 'SI', notes: 'vista' }], conclusion: 'Aceptar', fundamento: '',
    }) }]);
    expect(html).toContain('Carta firmada');
    expect(html).toContain('Aceptar');
    expect(html).not.toContain('&quot;items&quot;');
  });

  it('incluye el programa de auditoría con sus actividades', () => {
    const html = paper([{ sectionKey: 'S3', label: 'Programa', fieldType: 'PROCEDURE_GRID', value: null, procedures: [
      { refNumber: 'B-01', description: 'Arqueo', steps: [{ refNumber: 'B-01-A', description: 'Contar efectivo', status: 'APPROVED', conclusion: 'NO_EXCEPTION', evidences: [{ fileName: 'acta.pdf' }] }] },
    ] }]);
    expect(html).toContain('Contar efectivo');
    expect(html).toContain('Sin excepción');
    expect(html).toContain('acta.pdf');
    expect(html).not.toContain('Sin completar');
  });
});
