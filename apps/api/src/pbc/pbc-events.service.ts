import { Injectable } from '@nestjs/common';
import { PbcPackageEvent, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PBC_MAX_EVENTS_RETURNED } from './pbc-limits';

/** Quién hizo el cambio: el equipo (con su usuario), el auditado (con su correo, IP y navegador) o el sistema (tareas programadas). */
export interface PbcEventActor {
  kind: 'TEAM' | 'CLIENT' | 'SYSTEM';
  userId?: string | null;
  email?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}

export interface PbcEventInput {
  itemId?: string | null;
  /** Ver `PBC_EVENT`. Máximo 40 caracteres (`pbc_package_events.type`). */
  type: string;
  actor: PbcEventActor;
  detail?: Prisma.InputJsonValue | null;
}

/** Tipos de evento de la bitácora del paquete (F2). F3 les agregará la cadena de huellas. */
export const PBC_EVENT = {
  PACKAGE_CREATED: 'PACKAGE_CREATED',
  PACKAGE_UPDATED: 'PACKAGE_UPDATED',
  LINK_REGENERATED: 'LINK_REGENERATED',
  CLIENT_NOTIFIED: 'CLIENT_NOTIFIED',
  ITEM_CREATED: 'ITEM_CREATED',
  ITEM_UPDATED: 'ITEM_UPDATED',
  ITEM_DELETED: 'ITEM_DELETED',
  ITEMS_REORDERED: 'ITEMS_REORDERED',
  ITEM_DELIVERED: 'ITEM_DELIVERED',
  ITEM_ACCEPTED: 'ITEM_ACCEPTED',
  ITEM_REJECTED: 'ITEM_REJECTED',
  ITEM_NOT_APPLICABLE: 'ITEM_NOT_APPLICABLE',
  ITEM_REOPENED: 'ITEM_REOPENED',
  ITEM_OVERDUE: 'ITEM_OVERDUE',
  FILE_UPLOADED: 'FILE_UPLOADED',
  FILE_REMOVED: 'FILE_REMOVED',
  MESSAGE_SENT: 'MESSAGE_SENT',
  CLIENT_DONE: 'CLIENT_DONE',
} as const;

/**
 * Bitácora del paquete SIN cadena de hash (docs/requerimientos-f2-diseno.md §4.1 y §13.2). El orden lo da `seq`, que se asigna bajo el candado del paquete:
 * el contador `pbc_requests.eventSeq` se incrementa con un `UPDATE … RETURNING` dentro de la MISMA transacción que hace el cambio, así que dos
 * cambios simultáneos nunca reciben el mismo número ni dejan huecos (si la transacción se deshace, el contador también). F3 agregará `prevHash`/`hash`
 * calculados sobre estos mismos eventos en orden de `seq`.
 * Todo `record*` exige la transacción del llamador: un evento sin su cambio (o un cambio sin su evento) no debe existir.
 */
@Injectable()
export class PbcEventsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Reserva `n` números consecutivos del paquete. Devuelve el primero. */
  private async reserve(tx: Prisma.TransactionClient, packageId: string, n: number): Promise<number> {
    const rows = await tx.$queryRaw<Array<{ eventSeq: number }>>`UPDATE pbc_requests SET "eventSeq" = "eventSeq" + ${n} WHERE id = ${packageId} RETURNING "eventSeq"`;
    if (!rows || rows.length === 0) throw new Error(`El paquete ${packageId} no existe: no se puede registrar el evento.`);
    return Number(rows[0].eventSeq) - n + 1;
  }

  private static row(packageId: string, seq: number, ev: PbcEventInput): Prisma.PbcPackageEventUncheckedCreateInput {
    return {
      packageId, seq, itemId: ev.itemId ?? null, type: ev.type, actorKind: ev.actor.kind,
      actorUserId: ev.actor.userId ?? null, actorEmail: ev.actor.email ?? null, ip: ev.actor.ip ?? null, userAgent: ev.actor.userAgent ?? null,
      ...(ev.detail != null && { detail: ev.detail }),
    };
  }

  /** Un evento. Debe correr bajo `lockPackage`. */
  async record(tx: Prisma.TransactionClient, packageId: string, ev: PbcEventInput): Promise<void> {
    const seq = await this.reserve(tx, packageId, 1);
    await tx.pbcPackageEvent.create({ data: PbcEventsService.row(packageId, seq, ev) });
  }

  /** Varios eventos con números consecutivos, en el orden dado (una reserva y un solo INSERT). */
  async recordMany(tx: Prisma.TransactionClient, packageId: string, evs: PbcEventInput[]): Promise<void> {
    if (evs.length === 0) return;
    const first = await this.reserve(tx, packageId, evs.length);
    await tx.pbcPackageEvent.createMany({ data: evs.map((ev, i) => PbcEventsService.row(packageId, first + i, ev)) });
  }

  /** Más reciente primero, máximo 500. `itemId` filtra por ítem. El llamador ya comprobó que el paquete (y el ítem) son visibles para el usuario. */
  async list(packageId: string, itemId?: string): Promise<PbcPackageEvent[]> {
    return this.prisma.pbcPackageEvent.findMany({
      where: { packageId, ...(itemId && { itemId }) },
      orderBy: { seq: 'desc' },
      take: PBC_MAX_EVENTS_RETURNED,
    });
  }
}
