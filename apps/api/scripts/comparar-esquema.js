#!/usr/bin/env node
// Freno del despliegue: ¿la base tiene todas las tablas, columnas y valores de enumeración que espera el código?
// Si falta algo, la API nueva fallaría con P2022: casi siempre es un SQL de infrastructure/db-migrations sin aplicar.
// SOLO LEE la base. Termina con 0 (completa), 1 (falta algo) o 2 (no se pudo revisar: tampoco se debe desplegar).
//
//   DIRECT_URL=... node apps/api/scripts/comparar-esquema.js        (en el servidor lo llama deploy/desplegar.sh)
//
// No detecta SQL que solo cambia datos, índices o permisos.

/** Lo que espera el cliente Prisma generado: tabla → columnas, y enumeración → valores. */
function esperadoDe(datamodel) {
  const tablas = new Map();
  const enumeraciones = new Map();
  const listasSinClave = new Map(); // relaciones muchos a muchos implícitas: Prisma crea una tabla «_Nombre» con columnas A y B

  for (const modelo of datamodel.models) {
    const columnas = new Set();
    for (const campo of modelo.fields) {
      if (campo.kind === 'scalar' || campo.kind === 'enum') columnas.add(campo.dbName || campo.name);
      else if (campo.kind === 'object' && campo.isList && !(campo.relationFromFields || []).length) {
        listasSinClave.set(campo.relationName, (listasSinClave.get(campo.relationName) || 0) + 1);
      }
    }
    tablas.set(modelo.dbName || modelo.name, columnas);
  }
  for (const [relacion, lados] of listasSinClave) if (lados === 2) tablas.set(`_${relacion}`, new Set(['A', 'B']));
  for (const e of datamodel.enums) enumeraciones.set(e.dbName || e.name, new Set(e.values.map((v) => v.dbName || v.name)));
  return { tablas, enumeraciones };
}

/** Lo que tiene la base en ese esquema. pg_catalog no oculta nada por permisos (information_schema sí). */
async function realDe(cliente, esquema) {
  const columnas = await cliente.$queryRawUnsafe(
    `SELECT c.relname::text AS tabla, a.attname::text AS columna
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid
      WHERE n.nspname = $1 AND c.relkind IN ('r', 'p', 'v', 'm', 'f') AND a.attnum > 0 AND NOT a.attisdropped`,
    esquema,
  );
  const valores = await cliente.$queryRawUnsafe(
    `SELECT t.typname::text AS tipo, e.enumlabel::text AS valor
       FROM pg_enum e
       JOIN pg_type t ON t.oid = e.enumtypid
       JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = $1`,
    esquema,
  );
  const agrupar = (filas, clave, valor) => {
    const mapa = new Map();
    for (const f of filas) {
      if (!mapa.has(f[clave])) mapa.set(f[clave], new Set());
      mapa.get(f[clave]).add(f[valor]);
    }
    return mapa;
  };
  return { tablas: agrupar(columnas, 'tabla', 'columna'), enumeraciones: agrupar(valores, 'tipo', 'valor') };
}

/** Lo que falta bloquea; las tablas que sobran (p. ej. las de normas, que no están en Prisma) solo se informan. */
function comparar(esperado, real) {
  const faltan = [];
  for (const [tabla, columnas] of esperado.tablas) {
    const enBase = real.tablas.get(tabla);
    if (!enBase) faltan.push(`tabla ${tabla}`);
    else for (const c of columnas) if (!enBase.has(c)) faltan.push(`columna ${tabla}.${c}`);
  }
  for (const [tipo, valores] of esperado.enumeraciones) {
    const enBase = real.enumeraciones.get(tipo);
    if (!enBase) faltan.push(`enumeración ${tipo}`);
    else for (const v of valores) if (!enBase.has(v)) faltan.push(`valor ${tipo}.${v}`);
  }
  const sobran = [...real.tablas.keys()].filter((t) => !esperado.tablas.has(t)).sort();
  return { faltan, sobran };
}

/** Una sola conexión: el pooler tiene 15 compartidas con la versión que está corriendo. */
function conUnaConexion(url) {
  const u = new URL(url);
  u.searchParams.set('connection_limit', '1');
  return { url: u.toString(), esquema: u.searchParams.get('schema') || 'public' };
}

async function principal() {
  // La conexión se toma ANTES de cargar el cliente: Prisma lee por su cuenta un .env vecino, y no se quiere revisar «la base que haya».
  const dada = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!dada) {
    console.error('No se revisó el esquema: defina DIRECT_URL o DATABASE_URL.');
    return 2;
  }
  let cliente;
  try {
    const { Prisma, PrismaClient } = require('@prisma/client');
    const { url, esquema } = conUnaConexion(dada);
    const esperado = esperadoDe(Prisma.dmmf.datamodel);
    if (esperado.tablas.size === 0) throw new Error('el cliente Prisma no está generado (ejecute «prisma generate»)');
    cliente = new PrismaClient({ datasources: { db: { url } } });
    const { faltan, sobran } = comparar(esperado, await realDe(cliente, esquema));
    if (sobran.length) console.log(`Aviso: ${sobran.length} tablas de la base no están en Prisma (no bloquea).`);
    if (faltan.length) {
      console.error(`A la base le faltan ${faltan.length} elementos que este código usa:`);
      for (const f of faltan) console.error(`  - ${f}`);
      console.error('Aplique primero el SQL que corresponda de infrastructure/db-migrations (con respaldo previo).');
      return 1;
    }
    console.log(`Esquema completo: ${esperado.tablas.size} tablas y ${esperado.enumeraciones.size} enumeraciones.`);
    return 0;
  } catch (e) {
    console.error(`No se pudo revisar el esquema: ${String(e && e.message ? e.message : e).replace(/postgres(ql)?:\/\/\S+/g, 'postgresql://…')}`);
    return 2;
  } finally {
    if (cliente) await cliente.$disconnect().catch(() => {});
  }
}

module.exports = { esperadoDe, realDe, comparar, conUnaConexion, principal };

if (require.main === module) principal().then((codigo) => process.exit(codigo));
