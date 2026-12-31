import { mezclarContenido } from './content-merge';

describe('mezclarContenido', () => {
  const guardado = {
    objective: 'viejo', scope: 'alcance',
    documentEvidence: [{ id: 'r1', name: 'Contrato', attachments: [{ id: 'a1' }] }],
    accountScheduleEvidence: { f1: { attachments: [{ id: 'a2' }] } },
  };

  it('cambia solo lo enviado', () => {
    expect(mezclarContenido(guardado, { objective: 'nuevo' })).toEqual({ ...guardado, objective: 'nuevo' });
  });

  it('una copia vieja de la pantalla no borra adjuntos', () => {
    const r = mezclarContenido(guardado, {
      documentEvidence: [{ id: 'r1', name: 'Contrato firmado', attachments: [] }],
      accountScheduleEvidence: {},
    });
    expect(r.documentEvidence).toEqual([{ id: 'r1', name: 'Contrato firmado', attachments: [{ id: 'a1' }] }]);
    expect(r.accountScheduleEvidence).toBe(guardado.accountScheduleEvidence);
  });

  it('quitar una fila sigue funcionando', () => {
    expect(mezclarContenido(guardado, { documentEvidence: [] }).documentEvidence).toEqual([]);
  });

  it('no deja reemplazar la lista de procedimientos con un texto', () => {
    expect(() => mezclarContenido({ procedures: [{ id: 'p1' }] }, { procedures: 'texto' })).toThrow(/uno por uno/);
  });
});
