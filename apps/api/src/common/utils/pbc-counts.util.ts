/**
 * Conteos de PBC para los módulos de FUERA del portal (panel, informes, encargos). Reglas puras, sin Prisma ni reloj propio.
 *
 * Desde F2 una fila de `pbc_requests` es un PAQUETE y cada requerimiento es un ítem (`pbc_items`). Criterio de la decisión D10
 * (docs/requerimientos-f2-diseno.md §12): los números de «pendientes / atrasados / aceptados» cuentan ÍTEMS; «cuántas solicitudes»
 * cuenta PAQUETES. Aquí vive lo que comparten los servicios para no repetir el criterio.
 */
import { AWAITING_CLIENT, FINAL, ITEM_STATUSES, PbcItemStatus } from '../../pbc/pbc-items.util';

/** Ítems que esperan al auditado (pendiente, vencido, rechazado): lo mismo que `getStats` y `packageProgress.overdue` del portal PBC. */
export const PBC_AWAITING_CLIENT: PbcItemStatus[] = [...AWAITING_CLIENT];

/** Ítems abiertos = todo lo que no está cerrado (ni aceptado ni «no aplica»): incluye lo entregado que el equipo aún debe revisar. */
export const PBC_OPEN_ITEM_STATUSES: PbcItemStatus[] = (ITEM_STATUSES as readonly PbcItemStatus[]).filter((s) => !(FINAL as readonly string[]).includes(s));

/**
 * Filtro Prisma de un paquete de formato 0 que todavía no tiene su ítem (anterior a F2, sin abrir desde el despliegue; el portal lo autocura al abrirlo).
 * Se cuenta como UN ítem con el estado y la fecha del paquete, igual que `withProgress` de `pbc.service.ts`: así nunca aparece «0 de 0».
 */
export const PBC_LEGACY_EMPTY_PACKAGE = { formatVersion: 0, items: { none: {} } } as const;

/** Ítems efectivos de un paquete: los suyos o, si es de formato 0 sin ítems, uno con el estado y la fecha del paquete. */
export function effectivePbcItems<T extends { status: PbcItemStatus; dueDate: Date }>(pkg: {
  formatVersion: number;
  status: PbcItemStatus;
  dueDate: Date;
  items: T[];
}): Array<{ status: PbcItemStatus; dueDate: Date }> {
  return pkg.items.length === 0 && pkg.formatVersion === 0 ? [{ status: pkg.status, dueDate: pkg.dueDate }] : pkg.items;
}

/** Suma dos resultados de `groupBy({ by: ['status'], _count: { id: true } })` (ítems + paquetes legacy) en uno solo, con la misma forma. */
export function mergeStatusCounts(
  ...lists: Array<Array<{ status: string; _count: { id: number } }>>
): Array<{ status: string; _count: { id: number } }> {
  const byStatus = new Map<string, number>();
  for (const list of lists) for (const row of list) byStatus.set(row.status, (byStatus.get(row.status) ?? 0) + row._count.id);
  return [...byStatus.entries()].map(([status, id]) => ({ status, _count: { id } }));
}
