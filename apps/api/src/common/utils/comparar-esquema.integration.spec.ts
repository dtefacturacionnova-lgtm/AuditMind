/**
 * Las consultas de scripts/comparar-esquema.js contra un Postgres real. Se omite sin COLLECTIONS_TEST_DATABASE_URL.
 * Que la base de pruebas esté completa lo comprueba un paso aparte del CI (aquí otras suites la modifican a la vez).
 */
import { Prisma, PrismaClient } from '@prisma/client';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { esperadoDe, realDe, comparar } = require('../../../scripts/comparar-esquema.js');

const URL_PRUEBAS = process.env.COLLECTIONS_TEST_DATABASE_URL;
const conBase = URL_PRUEBAS ? describe : describe.skip;

conBase('comparar-esquema contra Postgres', () => {
  let cliente: PrismaClient;
  beforeAll(() => { cliente = new PrismaClient({ datasources: { db: { url: URL_PRUEBAS! } } }); });
  afterAll(() => cliente.$disconnect());

  it('lee tablas, columnas y enumeraciones, y nombra lo que falta', async () => {
    const real = await realDe(cliente, 'public');
    expect([...real.tablas.get('organizations')]).toEqual(expect.arrayContaining(['id', 'name']));
    expect(real.enumeraciones.get('UserRole').has('AUDITOR')).toBe(true);

    const esperado = esperadoDe(Prisma.dmmf.datamodel);
    esperado.tablas.get('organizations')!.add('columna_que_no_existe');
    esperado.tablas.set('tabla_que_no_existe', new Set(['id']));
    esperado.enumeraciones.get('UserRole')!.add('VALOR_QUE_NO_EXISTE');
    expect(comparar(esperado, real).faltan).toEqual(
      expect.arrayContaining(['columna organizations.columna_que_no_existe', 'tabla tabla_que_no_existe', 'valor UserRole.VALOR_QUE_NO_EXISTE']),
    );
  });
});
