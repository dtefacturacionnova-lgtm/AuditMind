/** ¿La clasificación (S2) quedó atrás de la balanza (S1)? Compara cuentas y saldos, sin importar el orden. */
type Row = { cuenta?: unknown; saldo_actual?: unknown; saldo_anterior?: unknown; saldo_anterior2?: unknown };

const footprint = (rows: Row[]) => rows
  .map((r) => [String(r.cuenta ?? '').trim(), ...[r.saldo_actual, r.saldo_anterior, r.saldo_anterior2].map((v) => Number(v ?? 0).toFixed(2))].join('|'))
  .sort()
  .join(';');

export function balanceChanged(balance: Row[], classified: Row[]): boolean {
  return balance.length > 0 && footprint(balance) !== footprint(classified);
}
