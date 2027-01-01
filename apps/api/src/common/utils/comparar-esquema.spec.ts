// eslint-disable-next-line @typescript-eslint/no-var-requires
const { esperadoDe, comparar, conUnaConexion } = require('../../../scripts/comparar-esquema.js');

const campo = (name: string, kind = 'scalar', extra: Record<string, unknown> = {}) => ({ name, kind, ...extra });
const DATAMODEL = {
  models: [
    {
      name: 'Audit',
      dbName: 'audits',
      fields: [campo('id'), campo('estado', 'enum'), campo('titulo', 'scalar', { dbName: 'title' }), campo('etiquetas', 'object', { isList: true, relationName: 'AuditToTag', relationFromFields: [] })],
    },
    { name: 'Tag', dbName: null, fields: [campo('id'), campo('audits', 'object', { isList: true, relationName: 'AuditToTag', relationFromFields: [] })] },
  ],
  enums: [{ name: 'Estado', dbName: null, values: [{ name: 'ABIERTO' }, { name: 'CERRADO', dbName: 'cerrado' }] }],
};
const mapa = (o: Record<string, string[]>) => new Map(Object.entries(o).map(([k, v]) => [k, new Set(v)]));
const COMPLETA = () => ({
  tablas: mapa({ audits: ['id', 'estado', 'title', 'de_mas'], Tag: ['id'], _AuditToTag: ['A', 'B'], rag_chunks: ['id'] }),
  enumeraciones: mapa({ Estado: ['ABIERTO', 'cerrado', 'OTRO'] }),
});

describe('comparar-esquema', () => {
  const esperado = esperadoDe(DATAMODEL);

  it('usa los nombres de la base (@map, @@map) e incluye las tablas de muchos a muchos', () => {
    expect([...esperado.tablas.keys()].sort()).toEqual(['Tag', '_AuditToTag', 'audits']);
    expect([...esperado.tablas.get('audits')]).toEqual(['id', 'estado', 'title']);
    expect([...esperado.enumeraciones.get('Estado')]).toEqual(['ABIERTO', 'cerrado']);
  });

  it('no bloquea por lo que sobra en la base', () => {
    expect(comparar(esperado, COMPLETA())).toEqual({ faltan: [], sobran: ['rag_chunks'] });
  });

  it('nombra la tabla, la columna y el valor de enumeración que faltan', () => {
    const real = COMPLETA();
    real.tablas.delete('Tag');
    real.tablas.get('audits')!.delete('title');
    real.enumeraciones.get('Estado')!.delete('cerrado');
    expect(comparar(esperado, real).faltan).toEqual(['columna audits.title', 'tabla Tag', 'valor Estado.cerrado']);
  });

  it('pide una sola conexión y respeta el esquema de la URL', () => {
    expect(conUnaConexion('postgresql://u:c@h.invalid:5432/x')).toEqual({ url: 'postgresql://u:c@h.invalid:5432/x?connection_limit=1', esquema: 'public' });
    expect(conUnaConexion('postgresql://u:c@h.invalid/x?schema=otro&connection_limit=8').url).toContain('schema=otro&connection_limit=1');
  });
});
