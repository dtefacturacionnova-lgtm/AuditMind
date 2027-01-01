/**
 * Candado y recálculo del PAQUETE del portal PBC (docs/requerimientos-f2-diseno.md §3.3 y §4.3, fase F2).
 *
 * `pbc_requests` es el paquete; sus ítems cuelgan de él. TODA operación que cambie un ítem, un archivo, un mensaje o el estado del paquete corre en una
 * transacción que empieza con `lockPackage` (el mismo `SELECT … FOR UPDATE` que ya toman el portal y los archivos: todo lo que toca un paquete queda en
 * fila, incluidos los contadores del código por correo) y termina con `recomputePackage`. Dentro del candado, cada decisión «una sola vez» se RECLAMA con
 * `updateMany` condicional y se exige `count === 1` (lección #45): leer el estado antes de la transacción solo sirve para mensajes.
 *
 * `pbc_requests.status` solo se escribe aquí (`recomputePackage`) y al crear el paquete. Una prueba (`pbc-package-lock.spec.ts`) vigila que ningún otro
 * archivo de este módulo lo escriba a mano.
 */
import { NotFoundException } from '@nestjs/common';
import { PbcRequest, Prisma } from '@prisma/client';
import { derivePackageStatus, planReminderAnchor, portalExpiryFor, reminderAnchorFor, type PbcItemStatus, type PbcPackageStatus } from './pbc-items.util';

/** Opciones de las transacciones interactivas del módulo (las mismas de `pbc-portal.service.ts`). */
export const PBC_TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 } as const;

/** Id determinista del ítem de un paquete de formato 0: volver a correr el relleno (SQL o código) no lo duplica. */
export const legacyItemId = (packageId: string): string => `pbci_${packageId}`;

type LegacySource = Pick<
  PbcRequest,
  'id' | 'formatVersion' | 'title' | 'description' | 'dueDate' | 'status' | 'submittedAt' | 'acceptedAt' | 'rejectionReason' | 'requestedToEmail' | 'createdById' | 'createdAt'
>;

/** Máximo de caracteres del título de un ítem (`pbc_items.title` es VARCHAR(300)); el paquete conserva el título completo. */
function itemTitleOf(title: string): string {
  const t = title.trim();
  return Array.from(t.length > 0 ? t : '(sin título)').slice(0, 300).join('');
}

/**
 * Autocuración de un paquete de formato 0 (creado antes de F2) que se lee o se bloquea sin ítems: le crea su ítem LEGACY con el mismo criterio que el
 * relleno del SQL (§4.1, 9a y 9c). Idempotente y barato: si el paquete ya tiene ítems, no hace nada. Debe correr DENTRO del candado.
 */
export async function ensureLegacyItem(tx: Prisma.TransactionClient, pkg: LegacySource): Promise<void> {
  if (pkg.formatVersion !== 0) return;
  const existing = await tx.pbcItem.count({ where: { packageId: pkg.id } });
  if (existing > 0) return;
  const id = legacyItemId(pkg.id);
  await tx.pbcItem.createMany({
    data: [{
      id, packageId: pkg.id, position: 0,
      title: itemTitleOf(pkg.title), description: pkg.description ?? '', priority: 'MEDIUM', dueDate: pkg.dueDate,
      status: pkg.status, origin: 'LEGACY',
      submittedAt: pkg.submittedAt, submittedByEmail: pkg.submittedAt ? pkg.requestedToEmail : null,
      acceptedAt: pkg.acceptedAt, rejectionReason: pkg.rejectionReason, rejectionCount: pkg.status === 'REJECTED' ? 1 : 0,
      createdById: pkg.createdById, createdAt: pkg.createdAt,
    }],
    skipDuplicates: true,
  });
  // Los archivos de un paquete de formato 0 son todos de su único ítem, ronda 0 (§4.1, 9c).
  await tx.pbcFile.updateMany({ where: { requestId: pkg.id, itemId: null }, data: { itemId: id } });
}

/**
 * Bloquea la fila del paquete hasta que termine la transacción y devuelve su estado ACTUAL (la lectura es posterior al candado). Si es de formato 0 y no
 * tiene ítems, se los crea (`ensureLegacyItem`). 404 si el paquete ya no existe.
 */
export async function lockPackage(tx: Prisma.TransactionClient, packageId: string): Promise<PbcRequest> {
  await tx.$queryRaw`SELECT id FROM pbc_requests WHERE id = ${packageId} FOR UPDATE`;
  const pkg = await tx.pbcRequest.findUnique({ where: { id: packageId } });
  if (!pkg) throw new NotFoundException('Solicitud no encontrada');
  if (pkg.formatVersion === 0) await ensureLegacyItem(tx, pkg);
  return pkg;
}

export interface RecomputeOptions {
  /** Rechazo y «reabrir»: la etapa de recordatorio se recalcula contra la ancla de HOY (regla de F1 en `review`). */
  resetStageToToday?: boolean;
  /** Rechazar, reabrir o agregar ítems: el auditado tendrá que volver a decir «Terminé este paquete» (§5.2). Se aplica en el mismo `update`. */
  clearClientDone?: boolean;
}

export interface RecomputeResult {
  previousStatus: PbcPackageStatus;
  status: PbcPackageStatus;
  changed: boolean;
}

/**
 * Deriva el estado del paquete a partir de sus ítems (`derivePackageStatus`) y ajusta sus marcas de tiempo y la ancla de recordatorios (§4.3). Un solo
 * `update` del paquete (ninguno si nada cambia). Debe correr DENTRO del candado, al final de toda transacción que cambie ítems.
 */
export async function recomputePackage(
  tx: Prisma.TransactionClient, packageId: string, now: Date, opts: RecomputeOptions = {},
): Promise<RecomputeResult> {
  const pkg = await tx.pbcRequest.findUnique({
    where: { id: packageId },
    select: { status: true, clientDoneAt: true, reminderAnchor: true, reminderStage: true, dueDate: true, portalTokenExpiresAt: true },
  });
  if (!pkg) throw new NotFoundException('Solicitud no encontrada');
  const items = (await tx.pbcItem.findMany({ where: { packageId }, select: { status: true, dueDate: true } })) as Array<{ status: PbcItemStatus; dueDate: Date }>;

  const clientDoneAt = opts.clearClientDone ? null : pkg.clientDoneAt;
  const status = derivePackageStatus(items, clientDoneAt);
  const previousStatus = pkg.status as PbcPackageStatus;

  const data: Prisma.PbcRequestUncheckedUpdateInput = {};
  if (opts.clearClientDone && pkg.clientDoneAt) data.clientDoneAt = null;
  if (status !== previousStatus) {
    data.status = status;
    if (status === 'SUBMITTED') data.submittedAt = now;
    if (status === 'ACCEPTED') data.acceptedAt = now;
    if (previousStatus === 'ACCEPTED' && status !== 'ACCEPTED') data.acceptedAt = null;
  }
  Object.assign(data, planReminderAnchor({
    currentAnchor: pkg.reminderAnchor, next: reminderAnchorFor(items, now), now, resetStageToToday: opts.resetStageToToday,
  }));

  // Si alguna fecha se movió más allá, el enlace del cliente se extiende con ella; nunca se acorta.
  const expiry = portalExpiryFor([pkg.dueDate, ...items.map((i) => i.dueDate)]);
  if (pkg.portalTokenExpiresAt && expiry.getTime() > pkg.portalTokenExpiresAt.getTime()) data.portalTokenExpiresAt = expiry;

  if (Object.keys(data).length > 0) await tx.pbcRequest.update({ where: { id: packageId }, data });
  return { previousStatus, status, changed: status !== previousStatus };
}
