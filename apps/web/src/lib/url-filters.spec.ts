import { hasFilters, pageOf, readFilters, writeFilters } from './url-filters';

const defaults = { q: '', status: '', mine: '', page: '1' };

describe('filtros en la dirección', () => {
  it('ida y vuelta: lo que se escribe es lo que se lee', () => {
    const filters = { q: 'caja & bancos', status: 'CLOSED', mine: '1', page: '3' };
    expect(readFilters(writeFilters('', filters, defaults), defaults)).toEqual(filters);
  });
  it('sin filtros la dirección queda limpia y lo ajeno se conserva', () => {
    expect(writeFilters('?status=CLOSED&page=2', defaults, defaults)).toBe('');
    expect(writeFilters('?auditId=a1&status=CLOSED', defaults, defaults)).toBe('?auditId=a1');
  });
  it('ignora lo que no es un filtro de la pantalla', () => {
    expect(readFilters('?otro=1&status=REVIEW', defaults)).toEqual({ ...defaults, status: 'REVIEW' });
  });
  it('estar en la página 2 no es tener filtros', () => {
    expect(hasFilters({ ...defaults, page: '2' }, defaults)).toBe(false);
    expect(hasFilters({ ...defaults, mine: '1' }, defaults)).toBe(true);
    expect(hasFilters({ ...defaults, q: '  ' }, defaults)).toBe(false);
  });
  it('una página que no es un número es la primera', () => {
    expect(['2', 'x', '-4', '0', '', '2.9'].map(pageOf)).toEqual([2, 1, 1, 1, 1, 2]);
  });
});
