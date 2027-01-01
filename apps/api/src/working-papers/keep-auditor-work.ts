/**
 * Reglas para que traer o reconsolidar datos no pise lo que el auditor ya trabajó en el papel.
 */
type Row = Record<string, unknown>;

const text = (v: unknown): string => (v == null ? '' : String(v)).trim();

/** Secciones de texto (análisis, procedimientos, conclusión) que ya tienen contenido: se conservan tal cual. */
export function writtenTexts(keys: string[], existing: Map<string, unknown>): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const key of keys) {
    const value = existing.get(key);
    if (typeof value === 'string' && value.trim()) kept[key] = value;
  }
  return kept;
}

/** ¿Cambiaron las cuentas o los saldos de las filas de detalle? */
export function balancesChanged(keys: string[], existing: Map<string, unknown>, fresh: Record<string, unknown>): boolean {
  const footprint = (value: unknown) => (Array.isArray(value) ? (value as Row[]) : [])
    .filter((r) => !r.reclasificada_a)
    .map((r) => `${text(r.cuenta)}|${Number(r.saldo_actual ?? 0)}|${Number(r.saldo_anterior ?? 0)}`)
    .sort()
    .join(';');
  // Una tabla que no se vuelve a escribir (solo filas a mano) no cambió.
  return keys.some((key) => fresh[key] !== undefined && footprint(existing.get(key)) !== footprint(fresh[key]));
}

const DESCRIPTION = 'Descripción de la deficiencia';
const AREA = 'Proceso/Área afectada';
/** Estas columnas salen del papel de origen: se refrescan salvo que el auditor las haya corregido. */
const FROM_SOURCE = new Set(['#', DESCRIPTION, AREA, 'Severidad']);

type Source = Record<string, string>;
const sourceOf = (r: Row): Source | null => (r._fuente && typeof r._fuente === 'object' ? (r._fuente as Source) : null);

/** ¿El auditor cambió esta columna respecto de lo que trajo el origen? */
const edited = (row: Row, column: string): boolean => {
  const source = sourceOf(row);
  return !!source && column !== '#' && text(row[column]) !== text(source[column]);
};

/** Trabajo que impide retirar una fila traída cuyo origen ya no está. */
const hasWorkOn = (row: Row): boolean =>
  !!text(row['Recomendación']) || !!text(row['Cuentas EEFF afectadas']) || !!text(row._nota)
  || (!!text(row._attachments) && text(row._attachments) !== '[]')
  || Object.keys(row).some((column) => !column.startsWith('_') && edited(row, column));

/**
 * PT-NIA265: junta las deficiencias traídas de PT-A3 y PT-ITGC con las que ya estaban. Cada fila traída recuerda su origen
 * (`_origen`) y lo que decía (`_fuente`): así se reconoce aunque el auditor mejore la redacción, y lo corregido se conserva.
 * Conserva las filas agregadas por el auditor; solo retira las que vinieron del origen, ya no están allí y nadie trabajó.
 */
export function mergeDeficiencies(existing: Row[], fresh: Record<string, string>[]): Row[] {
  const keyOf = (r: Row) => `${text(r[DESCRIPTION]).toLowerCase()}|${text(r[AREA]).toLowerCase()}`;
  const pending = [...existing];
  const take = (match: (p: Row) => boolean) => {
    const i = pending.findIndex(match);
    return i === -1 ? undefined : pending.splice(i, 1)[0];
  };
  // Primero por origen; las filas traídas antes de guardar el origen, por descripción y área.
  const priors = fresh.map((row) => (row._origen ? take((p) => p._origen === row._origen) : undefined));
  fresh.forEach((row, i) => { priors[i] ??= take((p) => !p._origen && keyOf(p) === keyOf(row)); });

  const merged: Row[] = fresh.map((row, i) => {
    const source = Object.fromEntries(Object.entries(row).filter(([column]) => !column.startsWith('_')));
    const prior = priors[i];
    if (!prior) return { ...row, _fuente: source };
    const out: Row = { ...row, _fuente: source };
    for (const [column, value] of Object.entries(prior)) {
      if (column === '_origen' || column === '_fuente') continue;
      if (column.startsWith('_') || edited(prior, column) || (!FROM_SOURCE.has(column) && text(value) && !sourceOf(prior))) {
        out[column] = value;
      }
    }
    return out;
  });

  for (const row of pending) {
    const written = Object.entries(row).some(([column, value]) => column !== '#' && !column.startsWith('_') && text(value));
    const fromSource = /^PT-(A3|ITGC)::/.test(text(row['Ref. PT origen']));
    if (written && (!fromSource || hasWorkOn(row))) merged.push(row);
  }

  return merged.map((row, i) => ({ ...row, '#': String(i + 1) }));
}
