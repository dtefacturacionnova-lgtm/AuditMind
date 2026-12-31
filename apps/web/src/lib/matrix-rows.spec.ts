import { padMatrixRows } from './matrix-rows';

describe('padMatrixRows', () => {
  it('conserva las claves internas de cada fila y descarta columnas quitadas', () => {
    const [fila] = padMatrixRows([{ A: '1', B: '2', _origen: 'CONFIRMACION_EXTERNA', _pendiente: 'true' }], ['A', 'C']);
    expect(fila).toEqual({ A: '1', C: '', _origen: 'CONFIRMACION_EXTERNA', _pendiente: 'true' });
  });
});
