import { countByStatus, searchTerm } from './list-search.util';

describe('búsqueda y conteos de los listados', () => {
  it('ignora lo vacío o lo que no es texto y recorta', () => {
    expect(searchTerm('  ')).toBeUndefined();
    expect(searchTerm(['a'])).toBeUndefined();
    expect(searchTerm('  banco ')).toEqual({ contains: 'banco', mode: 'insensitive' });
    expect(searchTerm('x'.repeat(300))?.contains).toHaveLength(100);
  });

  it('suma por estado aunque haya varias filas del mismo', () => {
    expect(countByStatus([
      { status: 'OPEN', _count: { _all: 2 } }, { status: 'OPEN', _count: { _all: 3 } }, { status: 'CLOSED', _count: { _all: 1 } },
    ])).toEqual({ OPEN: 5, CLOSED: 1 });
  });
});
