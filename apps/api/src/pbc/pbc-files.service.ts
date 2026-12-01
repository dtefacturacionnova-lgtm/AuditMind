import {
  ConflictException, GoneException, Injectable, Logger, NotFoundException, ServiceUnavailableException, UnauthorizedException, UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PbcFile, PbcRequest, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ClientInfo } from '../signatures/request-info.util';
import { ClamAvService } from '../signatures/clamav.service';
import { sha256Hex } from '../signatures/signature-crypto.util';
import { SignatureAttachmentsService, sanitizeFilename } from '../signatures/signature-attachments.service';
import { OFFICE_MIME, inspectOffice, looksLikeOffice, type OfficeKind } from './office-file.util';
import { SignatureStorageService } from '../signatures/signature-storage.service';
import { PBC_EVENT, PbcEventActor, PbcEventsService, type PbcEventInput } from './pbc-events.service';
import { PBC_TX_OPTIONS, lockPackage } from './pbc-package-lock';
import { MB, PBC_ITEM_FILE_LIMITS, PBC_MAX_FILE_BYTES, PBC_PACKAGE_FILE_LIMITS, PBC_STALE_PENDING_FILE_TTL_MS } from './pbc-limits';
import { PbcItemStatus, PbcPackageStatus, canClientDeliver } from './pbc-items.util';

const SESSION_ERROR = 'Verifica tu correo nuevamente.';

/** Lo que ve el auditado de sus archivos: nada de rutas ni huellas. `itemId`/`round` dicen a qué requerimiento y a qué entrega pertenece. */
export const PORTAL_FILE_SELECT = {
  id: true, originalName: true, sizeBytes: true, messageId: true, submitted: true, createdAt: true, itemId: true, round: true,
} satisfies Prisma.PbcFileSelect;

/** Lo que ve el equipo: además el tipo y las dos huellas (la del original que mandó el cliente y la de la copia limpia que se descarga). */
export const AUDITOR_FILE_SELECT = {
  ...PORTAL_FILE_SELECT, detectedType: true, originalSha256: true, safeSha256: true, uploadedByEmail: true,
} satisfies Prisma.PbcFileSelect;

/** Carpeta de una solicitud en el bucket privado: bajo el id de la auditoría, así la limpieza de huérfanos la reconoce. La ruta NO lleva el id del ítem (§8). */
export function pbcFolder(r: Pick<PbcRequest, 'id' | 'auditId'>): string {
  return `pbc-requests/${r.auditId}/${r.id}`;
}

/** Tipos de archivo que se entregan TAL CUAL (revisados, sin reconstruir): Excel y Word. Todo lo demás se entrega como la copia limpia en PDF. */
export const isOfficeType = (detectedType: string): detectedType is OfficeKind => detectedType === 'xlsx' || detectedType === 'docx';

/**
 * Nombre de descarga. PDF/JPG/PNG: el que puso el cliente, sin su extensión, y `.pdf` (lo que se entrega es la copia reconstruida). Excel y Word: el nombre
 * original con su extensión (`.xlsx`/`.docx`), porque se entrega el archivo tal cual.
 */
export function downloadName(originalName: string, detectedType = 'pdf'): string {
  const base = originalName.replace(/\.[A-Za-z0-9]{1,5}$/, '') || 'archivo';
  return `${base}.${isOfficeType(detectedType) ? detectedType : 'pdf'}`;
}

/** Quién subió, quitó o entregó: el auditado (con su correo, IP y navegador) para la bitácora del paquete. */
export const clientActor = (pkg: Pick<PbcRequest, 'requestedToEmail'>, info: ClientInfo): PbcEventActor => ({
  kind: 'CLIENT', email: pkg.requestedToEmail, ip: info.ip, userAgent: info.userAgent,
});

/** 409 que ve el auditado al tocar un requerimiento que ya no admite entregas (el estado se vuelve a leer bajo el candado). */
export function closedItemMessage(status: PbcItemStatus): string {
  return status === 'NOT_APPLICABLE'
    ? 'Este requerimiento fue marcado como «no aplica» y ya no recibe archivos.'
    : 'Este requerimiento ya fue aceptado y no recibe más archivos.';
}

export interface FileUsage { sizeBytes: number; itemId: string | null }

/**
 * Topes de archivos (§8, decisión D3): por ítem 20 archivos y 100 MB (todas las rondas), por paquete 600 y 500 MB. Los adjuntos de la conversación general
 * (`itemId` null) cuentan para el paquete y tienen su propio cupo, del mismo tamaño que el de un ítem (así un paquete anterior a F2 se comporta igual que
 * hoy y la conversación general no es una puerta para llenar el almacenamiento). `existing` = TODOS los archivos del paquete.
 */
export function assertFileLimits(existing: FileUsage[], itemId: string | null, size: number): void {
  const bucket = existing.filter((f) => f.itemId === itemId);
  const where = itemId ? 'por requerimiento' : 'en la conversación general';
  if (bucket.length >= PBC_ITEM_FILE_LIMITS.maxFiles) {
    throw new UnprocessableEntityException(`Máximo ${PBC_ITEM_FILE_LIMITS.maxFiles} archivos ${where}.`);
  }
  if (bucket.reduce((s, f) => s + f.sizeBytes, 0) + size > PBC_ITEM_FILE_LIMITS.maxTotalBytes) {
    throw new UnprocessableEntityException(`Los archivos superan el límite total de ${PBC_ITEM_FILE_LIMITS.maxTotalBytes / MB} MB ${where}.`);
  }
  if (existing.length >= PBC_PACKAGE_FILE_LIMITS.maxFiles) {
    throw new UnprocessableEntityException(`Máximo ${PBC_PACKAGE_FILE_LIMITS.maxFiles} archivos por paquete.`);
  }
  if (existing.reduce((s, f) => s + f.sizeBytes, 0) + size > PBC_PACKAGE_FILE_LIMITS.maxTotalBytes) {
    throw new UnprocessableEntityException(`Los archivos superan el límite total de ${PBC_PACKAGE_FILE_LIMITS.maxTotalBytes / MB} MB por paquete.`);
  }
}

/**
 * Archivos que el auditado entrega por el portal. Cadena de defensa de la firma (`SignatureAttachmentsService.acceptStandalone`): tipo real por
 * bytes (PDF, JPG o PNG), antivirus que falla cerrado y copia reconstruida; el original queda en cuarentena y NUNCA se sirve. Aquí se agrega
 * lo propio del portal: límites por ítem y por paquete bajo el candado del paquete, sesión vigente al registrar, ronda de entrega, bitácora y descarga
 * solo para el equipo autenticado (F2: un archivo cuelga de un ítem o de la conversación general; nunca se reemplaza ni se borra uno entregado).
 */
@Injectable()
export class PbcFilesService {
  private readonly logger = new Logger(PbcFilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly attachments: SignatureAttachmentsService,
    private readonly storage: SignatureStorageService,
    private readonly clam: ClamAvService,
    private readonly events: PbcEventsService,
  ) {}

  /** Borrado de Storage de mejor esfuerzo: un fallo se registra y NUNCA tapa el error original ni deshace lo ya resuelto en la base. */
  private async safeRemove(paths: string[]): Promise<void> {
    const unique = [...new Set(paths)]; // en un Excel o Word el original y el entregable son el mismo objeto
    try { await this.storage.remove(unique); }
    catch (err) { this.logger.warn(`No se pudieron borrar ${unique.length} archivo(s) de Storage: ${(err as Error).message}`); }
  }

  /**
   * Excel (.xlsx) o Word (.docx): revisión estricta de su estructura (`inspectOffice`: sin macros, objetos incrustados, plantillas ni vínculos externos, sin
   * bombas de compresión), antivirus que falla cerrado y, solo entonces, se guarda EL ORIGINAL (no se reconstruye: se perderían las fórmulas). Un solo objeto en
   * Storage: el original y el entregable son el mismo. Devuelve la misma forma que la cadena de la firma.
   */
  private async acceptOffice(file: { originalname: string; buffer: Buffer }, folder: string) {
    const size = file.buffer.length;
    if (size === 0) throw new UnprocessableEntityException('El archivo está vacío.');
    if (size > PBC_MAX_FILE_BYTES) throw new UnprocessableEntityException('El archivo supera el límite de 10 MB.');
    const { kind } = await inspectOffice(file.buffer, file.originalname); // lanza 422 con qué hacer; verifica cada entrada en flujo, sin bloquear el servidor

    const scan = await this.clam.scan(file.buffer);
    if (scan.status === 'INFECTED') throw new UnprocessableEntityException('El archivo fue rechazado por el antivirus.');
    if (scan.status === 'ERROR') throw new ServiceUnavailableException('No se pudo verificar el archivo. Inténtalo más tarde.');

    const id = randomUUID();
    const path = `${folder}/${id}.${kind}`;
    const sha = sha256Hex(file.buffer);
    await this.storage.upload(path, file.buffer, OFFICE_MIME[kind], false);
    return { id, name: sanitizeFilename(file.originalname), sizeBytes: size, originalSha256: sha, safePath: path, safeSha256: sha, quarantinePath: path, detectedType: kind };
  }

  /**
   * Recibe un archivo del auditado para un requerimiento (`item`) o para la conversación general (`item` null). Cualquier fallo lo descarta: sin escaneo no se
   * acepta nada. Los topes se comprueban DOS veces, como en F0: antes de escanear (barato) y bajo el CANDADO del paquete al registrar, donde además se vuelve a
   * comprobar que la sesión sigue vigente, que el paquete y el requerimiento aún reciben archivos y se fija la ronda de entrega (`round` = rechazos del ítem).
   * Varias subidas en paralelo no esquivan el tope. El ítem se carga SIEMPRE con `{ id, packageId }`: uno ajeno es 404.
   */
  async accept(req: PbcRequest, item: { id: string } | null, sessionId: string, file: { originalname: string; buffer: Buffer }, info: ClientInfo) {
    const itemId = item?.id ?? null;
    assertFileLimits(
      await this.prisma.pbcFile.findMany({ where: { requestId: req.id }, select: { sizeBytes: true, itemId: true } }), itemId, file.buffer.length,
    );

    // Excel y Word se revisan y se guardan tal cual; PDF, JPG y PNG pasan por la cadena de la firma (antivirus + copia reconstruida).
    const accepted = looksLikeOffice(file.buffer, file.originalname)
      ? await this.acceptOffice(file, pbcFolder(req))
      : await this.attachments.acceptStandalone(file, pbcFolder(req));
    try {
      return await this.prisma.$transaction(async (tx) => {
        const cur = await lockPackage(tx, req.id);
        const now = new Date();
        if (cur.status === 'ACCEPTED') throw new ConflictException('Esta solicitud ya fue aceptada y no recibe más archivos.');
        if (cur.portalTokenExpiresAt && cur.portalTokenExpiresAt.getTime() < now.getTime()) throw new GoneException('Este enlace venció. Pide uno nuevo al equipo auditor.');
        const s = await tx.pbcPortalSession.findUnique({ where: { id: sessionId } });
        if (!s || s.requestId !== req.id || s.revokedAt || s.expiresAt.getTime() <= now.getTime()) throw new UnauthorizedException(SESSION_ERROR);

        let round = 0;
        if (itemId) {
          const row = await tx.pbcItem.findFirst({ where: { id: itemId, packageId: req.id }, select: { id: true, status: true, rejectionCount: true } });
          if (!row) throw new NotFoundException('Requerimiento no encontrado');
          if (!canClientDeliver(row.status as PbcItemStatus, cur.status as PbcPackageStatus)) throw new ConflictException(closedItemMessage(row.status as PbcItemStatus));
          round = row.rejectionCount;
        }
        assertFileLimits(
          await tx.pbcFile.findMany({ where: { requestId: req.id }, select: { sizeBytes: true, itemId: true } }), itemId, accepted.sizeBytes,
        );
        const created = await tx.pbcFile.create({
          data: {
            id: accepted.id, requestId: req.id, itemId, round, originalName: accepted.name, detectedType: accepted.detectedType, sizeBytes: accepted.sizeBytes,
            originalSha256: accepted.originalSha256, quarantinePath: accepted.quarantinePath, safePath: accepted.safePath, safeSha256: accepted.safeSha256,
            scanStatus: 'CLEAN', submitted: false, uploadedByEmail: cur.requestedToEmail, ip: info.ip, userAgent: info.userAgent,
          },
          select: PORTAL_FILE_SELECT,
        });
        await this.events.record(tx, req.id, {
          itemId, type: PBC_EVENT.FILE_UPLOADED, actor: clientActor(cur, info),
          detail: { fileId: accepted.id, name: accepted.name, sizeBytes: accepted.sizeBytes, detectedType: accepted.detectedType, round, originalSha256: accepted.originalSha256 },
        });
        return created;
      }, PBC_TX_OPTIONS);
    } catch (err) {
      await this.safeRemove([accepted.quarantinePath, accepted.safePath]); // no se registró: no dejar archivos huérfanos
      throw err;
    }
  }

  /**
   * Quita un archivo que todavía no se envió (de un requerimiento o de la conversación general). Uno ya adjunto a un mensaje o a la entrega forma parte del
   * expediente y no se puede quitar. Bajo el candado del paquete y con su evento `FILE_REMOVED`.
   */
  async removePending(requestId: string, fileId: string, actor: PbcEventActor): Promise<boolean> {
    const row = await this.prisma.$transaction(async (tx) => {
      await lockPackage(tx, requestId);
      const f = await tx.pbcFile.findFirst({ where: { id: fileId, requestId, messageId: null, submitted: false } });
      if (!f) return null;
      const res = await tx.pbcFile.deleteMany({ where: { id: f.id, requestId, messageId: null, submitted: false } });
      if (res.count !== 1) return null;
      await this.events.record(tx, requestId, {
        itemId: f.itemId, type: PBC_EVENT.FILE_REMOVED, actor, detail: { fileId: f.id, name: f.originalName, sizeBytes: f.sizeBytes, round: f.round, reason: 'CLIENT' },
      });
      return f;
    }, PBC_TX_OPTIONS);
    if (!row) return false;
    await this.safeRemove([row.quarantinePath, row.safePath]);
    return true;
  }

  /**
   * Dentro de la transacción de «enviar mensaje»: los archivos nombrados (suyos y aún pendientes) pasan a ese mensaje. `scope` = a qué ítems pueden pertenecer
   * (`[itemId]` en el hilo de un requerimiento; `[null]` en la conversación general, y en un paquete anterior a F2 también su ítem único). Un id de otro
   * paquete, de otro requerimiento, repetido o ya adjunto se rechaza y no adjunta nada a medias.
   */
  async attachToMessage(
    tx: Prisma.TransactionClient, requestId: string, fileIds: string[] | undefined, messageId: string, scope: Array<string | null> = [null],
  ): Promise<number> {
    const ids = [...new Set(fileIds ?? [])];
    if (ids.length === 0) return 0;
    const r = await tx.pbcFile.updateMany({
      where: { id: { in: ids }, requestId, messageId: null, submitted: false, OR: scope.map((itemId) => ({ itemId })) }, data: { messageId },
    });
    if (r.count !== ids.length) throw new UnprocessableEntityException('Alguno de los archivos ya no está disponible. Súbelo de nuevo.');
    return r.count;
  }

  /** Cuántos archivos del requerimiento están por entregar (subidos y sin entregar; con o sin mensaje). Dentro del candado. */
  async pendingCount(tx: Prisma.TransactionClient, requestId: string, itemId: string): Promise<number> {
    return tx.pbcFile.count({ where: { requestId, itemId, submitted: false } });
  }

  /**
   * Dentro de la transacción de «entregar un requerimiento»: todo lo que el auditado subió a ese ítem y sigue sin entregar forma parte de la entrega. Los que
   * no colgaban de ningún mensaje cuelgan del mensaje de la nota (si la hay). `round` = rechazos del ítem: lo que se entrega ahora es de la ronda vigente,
   * aunque se haya subido antes de un rechazo y quedara pendiente. Nunca toca lo ya entregado ni los archivos de otro ítem. Devuelve cuántos entregó.
   */
  async deliverItem(
    tx: Prisma.TransactionClient, args: { requestId: string; itemId: string; noteMessageId: string | null; round: number },
  ): Promise<number> {
    const { requestId, itemId, noteMessageId, round } = args;
    if (noteMessageId) {
      await tx.pbcFile.updateMany({ where: { requestId, itemId, submitted: false, messageId: null }, data: { messageId: noteMessageId } });
    }
    const r = await tx.pbcFile.updateMany({ where: { requestId, itemId, submitted: false }, data: { submitted: true, round } });
    return r.count;
  }

  /**
   * El archivo entregable, para la descarga del equipo: la COPIA LIMPIA en PDF (PDF, JPG, PNG) o el Excel/Word revisado tal cual. La ruta nunca sale de aquí:
   * la entrega la hace el controlador, siempre como adjunto.
   */
  async readSafeCopy(file: Pick<PbcFile, 'id' | 'safePath' | 'originalName'> & { detectedType?: string }): Promise<{ name: string; data: Buffer; contentType: string }> {
    const type = file.detectedType ?? 'pdf';
    try {
      return {
        name: downloadName(file.originalName, type),
        data: await this.storage.download(file.safePath),
        contentType: isOfficeType(type) ? OFFICE_MIME[type] : 'application/pdf',
      };
    } catch (err) {
      this.logger.error(`No se pudo leer el archivo ${file.id}: ${(err as Error).message}`);
      throw new NotFoundException('No se pudo leer el archivo. Inténtalo de nuevo.');
    }
  }

  /**
   * Descarta los archivos que nunca se enviaron y pasaron su plazo: los de la conversación general a las 24 h, los de un requerimiento a los 7 días (un auditado
   * con 40 requerimientos sube a lo largo de varios días antes de entregar; §5.5). Se descarta por paquete, bajo su candado, con un evento `FILE_REMOVED`
   * (actor del sistema) por archivo; un fallo en un paquete se registra y no detiene los demás. Devuelve cuántos archivos quitó.
   */
  async purgeStalePending(now = new Date(), ttls: { general: number; item: number } = PBC_STALE_PENDING_FILE_TTL_MS): Promise<number> {
    const generalCutoff = new Date(now.getTime() - ttls.general);
    const itemCutoff = new Date(now.getTime() - ttls.item);
    const rows = await this.prisma.pbcFile.findMany({
      where: {
        messageId: null, submitted: false,
        OR: [{ itemId: null, createdAt: { lt: generalCutoff } }, { itemId: { not: null }, createdAt: { lt: itemCutoff } }],
      },
      take: 200,
    });
    if (rows.length === 0) return 0;

    const byPackage = new Map<string, string[]>();
    for (const r of rows) byPackage.set(r.requestId, [...(byPackage.get(r.requestId) ?? []), r.id]);
    let purged = 0;
    for (const [requestId, ids] of byPackage) {
      try {
        const gone = await this.prisma.$transaction(async (tx) => {
          await lockPackage(tx, requestId);
          // Bajo el candado se vuelve a mirar: entre listar y aquí, alguno pudo adjuntarse a un mensaje o entregarse. Ese sigue en la base y NO se toca en Storage.
          const live = await tx.pbcFile.findMany({ where: { id: { in: ids }, requestId, messageId: null, submitted: false } });
          if (live.length === 0) return [];
          await tx.pbcFile.deleteMany({ where: { id: { in: live.map((f) => f.id) }, requestId, messageId: null, submitted: false } });
          await this.events.recordMany(tx, requestId, live.map((f): PbcEventInput => ({
            itemId: f.itemId, type: PBC_EVENT.FILE_REMOVED, actor: { kind: 'SYSTEM' },
            detail: { fileId: f.id, name: f.originalName, sizeBytes: f.sizeBytes, round: f.round, reason: 'STALE' },
          })));
          return live;
        }, PBC_TX_OPTIONS);
        await this.safeRemove(gone.flatMap((r) => [r.quarantinePath, r.safePath]));
        purged += gone.length;
      } catch (err) {
        this.logger.error(`No se pudieron descartar los archivos sin enviar del paquete ${requestId}: ${(err as Error).message}`);
      }
    }
    return purged;
  }
}
