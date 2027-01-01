/** ¿La clasificación (S2) quedó atrás de la balanza (S1)? Compara cuentas y saldos, sin importar el orden. */
type Row = { cuenta?: unknown; saldo_actual?: unknown; saldo_anterior?: unknown; saldo_anterior2?: unknown };

const footprint = (rows: Row[]) => rows
  .map((r) => [String(r.cuenta ?? '').trim(), ...[r.saldo_actual, r.saldo_anterior, r.saldo_anterior2].map((v) => Number(v ?? 0).toFixed(2))].join('|'))
  .sort()
  .join(';');

export function balanceChanged(balance: Row[], classified: Row[]): boolean {
  return balance.length > 0 && footprint(balance) !== footprint(classified);
}

export const BALANCE_CHANGED_MESSAGE =
  'La balanza cambió después de guardar la clasificación en B-00: pulse «Sync desde balance», guarde y vuelva a intentarlo.';

/** Con las secciones S1 (balanza) y S2 (clasificación) de PT-FIN-B00: los saldos clasificados, ¿siguen siendo los de la balanza? */
export function classificationOutdated(sections: Array<{ sectionKey: string; value: unknown }>): boolean {
  const rows = (key: string): Row[] => {
    const value = sections.find((s) => s.sectionKey === key)?.value;
    return Array.isArray(value) ? (value as Row[]) : [];
  };
  return rows('S2').length > 0 && balanceChanged(rows('S1'), rows('S2'));
}
