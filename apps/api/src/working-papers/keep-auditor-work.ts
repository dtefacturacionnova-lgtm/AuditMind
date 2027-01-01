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
/** Estas columnas salen del papel de origen y se refrescan; las demás, si el auditor las llenó, mandan. */
const FROM_SOURCE = new Set(['#', DESCRIPTION, AREA, 'Severidad']);

/**
 * PT-NIA265: junta las deficiencias traídas de PT-A3 y PT-ITGC con las que ya estaban. Conserva lo llenado a mano y las filas
 * agregadas por el auditor; solo retira las que vinieron del origen, ya no están allí y nadie completó.
 */
export function mergeDeficiencies(existing: Row[], fresh: Record<string, string>[]): Record<string, string>[] {
  const keyOf = (r: Row) => `${text(r[DESCRIPTION]).toLowerCase()}|${text(r[AREA]).toLowerCase()}`;
  const pending = [...existing];

  const merged = fresh.map((row) => {
    const i = pending.findIndex((p) => keyOf(p) === keyOf(row));
    if (i === -1) return row;
    const [prior] = pending.splice(i, 1);
    const out: Row = { ...row };
    for (const [column, value] of Object.entries(prior)) {
      if (!FROM_SOURCE.has(column) && text(value)) out[column] = value;
    }
    return out as Record<string, string>;
  });

  for (const row of pending) {
    const written = Object.entries(row).some(([column, value]) => column !== '#' && text(value));
    const fromSource = /^PT-(A3|ITGC)::/.test(text(row['Ref. PT origen']));
    const completed = text(row['Recomendación']) || text(row['Cuentas EEFF afectadas']);
    if (written && (!fromSource || completed)) merged.push(row as Record<string, string>);
  }

  return merged.map((row, i) => ({ ...row, '#': String(i + 1) }));
}
