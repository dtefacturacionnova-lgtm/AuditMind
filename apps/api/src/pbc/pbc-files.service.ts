import { ConflictException, GoneException, Injectable, Logger, NotFoundException, UnauthorizedException, UnprocessableEntityException } from '@nestjs/common';
import { PbcFile, PbcRequest, PbcRequestStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ClientInfo } from '../signatures/request-info.util';
import { ATTACHMENT_LIMITS, SignatureAttachmentsService } from '../signatures/signature-attachments.service';
import { SignatureStorageService } from '../signatures/signature-storage.service';

/**
 * Límites de los archivos del portal PBC (docs/requerimientos-informacion-cliente-propuesta.md, fase 0). Por archivo, el mismo tope que la firma
 * (10 MB, lo impone también Multer); por solicitud se permite más que en la firma: una entrega suele ser una lista de documentos.
 * Valores de partida, a ajustar con el despacho (propuesta §9, puntos 3 y 4).
 */
export const PBC_FILE_LIMITS = {
  maxFiles: 20,
  maxBytes: ATTACHMENT_LIMITS.maxBytes,
  maxTotalBytes: 100 * 1024 * 1024,
};

/** Un archivo sin enviar (ni a un mensaje ni a la entrega) se descarta a las 24 h. */
export const PENDING_FILE_TTL_MS = 24 * 3600 * 1000;

const SESSION_ERROR = 'Verifica tu correo nuevamente.';
const TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 } as const;

/** Lo que ve el auditado de sus archivos: nada de rutas ni huellas. */
export const PORTAL_FILE_SELECT = {
  id: true, originalName: true, sizeBytes: true, messageId: true, submitted: true, createdAt: true,
} satisfies Prisma.PbcFileSelect;

/** Lo que ve el equipo: además el tipo y las dos huellas (la del original que mandó el cliente y la de la copia limpia que se descarga). */
export const AUDITOR_FILE_SELECT = {
  ...PORTAL_FILE_SELECT, detectedType: true, originalSha256: true, safeSha256: true, uploadedByEmail: true,
} satisfies Prisma.PbcFileSelect;

/** Carpeta de una solicitud en el bucket privado: bajo el id de la auditoría, así la limpieza de huérfanos la reconoce. */
export function pbcFolder(r: Pick<PbcRequest, 'id' | 'auditId'>): string {
  return `pbc-requests/${r.auditId}/${r.id}`;
}

/** Nombre de descarga: el que puso el cliente, sin su extensión, y `.pdf` (lo que se entrega es la copia reconstruida). */
export function downloadName(originalName: string): string {
  const base = originalName.replace(/\.[A-Za-z0-9]{1,5}$/, '') || 'archivo';
  return `${base}.pdf`;
}

/**
 * Archivos que el auditado entrega por el portal. Cadena de defensa de la firma (`SignatureAttachmentsService.acceptStandalone`): tipo real por
 * bytes (PDF, JPG o PNG), antivirus que falla cerrado y copia reconstruida; el original queda en cuarentena y NUNCA se sirve. Aquí se agrega
 * lo propio del portal: límites por solicitud bajo el bloqueo de la fila, sesión vigente al registrar y descarga solo para el equipo autenticado.
 */
@Injectable()
export class PbcFilesService {
  private readonly logger = new Logger(PbcFilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly attachments: SignatureAttachmentsService,
    private readonly storage: SignatureStorageService,
  ) {}

  private static assertWithinLimits(existing: Array<{ sizeBytes: number }>, size: number): void {
    if (existing.length >= PBC_FILE_LIMITS.maxFiles) {
      throw new UnprocessableEntityException(`Máximo ${PBC_FILE_LIMITS.maxFiles} archivos por solicitud.`);
    }
    if (existing.reduce((s, f) => s + f.sizeBytes, 0) + size > PBC_FILE_LIMITS.maxTotalBytes) {
      throw new UnprocessableEntityException('Los archivos superan el límite total de 100 MB por solicitud.');
    }
  }

  /** Borrado de Storage de mejor esfuerzo: un fallo se registra y NUNCA tapa el error original ni deshace lo ya resuelto en la base. */
  private async safeRemove(paths: string[]): Promise<void> {
    try { await this.storage.remove(paths); }
    catch (err) { this.logger.warn(`No se pudieron borrar ${paths.length} archivo(s) de Storage: ${(err as Error).message}`); }
  }

  private async lockRequest(tx: Prisma.TransactionClient, id: string): Promise<PbcRequest> {
    await tx.$queryRaw`SELECT id FROM pbc_requests WHERE id = ${id} FOR UPDATE`;
    return tx.pbcRequest.findUniqueOrThrow({ where: { id } });
  }

  /**
   * Recibe un archivo del auditado. Cualquier fallo lo descarta: sin escaneo no se acepta nada. Al registrarlo se vuelve a comprobar, BAJO EL
   * BLOQUEO de la solicitud, que la sesión sigue vigente, que la solicitud no se cerró y que caben (varias subidas en paralelo no esquivan el tope).
   */
  async accept(req: PbcRequest, sessionId: string, file: { originalname: string; buffer: Buffer }, info: ClientInfo) {
    PbcFilesService.assertWithinLimits(
      await this.prisma.pbcFile.findMany({ where: { requestId: req.id }, select: { sizeBytes: true } }), file.buffer.length,
    );

    const accepted = await this.attachments.acceptStandalone(file, pbcFolder(req));
    try {
      return await this.prisma.$transaction(async (tx) => {
        const cur = await this.lockRequest(tx, req.id);
        const now = new Date();
        if (cur.status === PbcRequestStatus.ACCEPTED) throw new ConflictException('Esta solicitud ya fue aceptada y no recibe más archivos.');
        if (cur.portalTokenExpiresAt && cur.portalTokenExpiresAt.getTime() < now.getTime()) throw new GoneException('Este enlace venció. Pide uno nuevo al equipo auditor.');
        const s = await tx.pbcPortalSession.findUnique({ where: { id: sessionId } });
        if (!s || s.requestId !== req.id || s.revokedAt || s.expiresAt.getTime() <= now.getTime()) throw new UnauthorizedException(SESSION_ERROR);
        PbcFilesService.assertWithinLimits(
          await tx.pbcFile.findMany({ where: { requestId: req.id }, select: { sizeBytes: true } }), accepted.sizeBytes,
        );
        return tx.pbcFile.create({
          data: {
            id: accepted.id, requestId: req.id, originalName: accepted.name, detectedType: accepted.detectedType, sizeBytes: accepted.sizeBytes,
            originalSha256: accepted.originalSha256, quarantinePath: accepted.quarantinePath, safePath: accepted.safePath, safeSha256: accepted.safeSha256,
            scanStatus: 'CLEAN', submitted: false, uploadedByEmail: cur.requestedToEmail, ip: info.ip, userAgent: info.userAgent,
          },
          select: PORTAL_FILE_SELECT,
        });
      }, TX_OPTIONS);
    } catch (err) {
      await this.safeRemove([accepted.quarantinePath, accepted.safePath]); // no se registró: no dejar archivos huérfanos
      throw err;
    }
  }

  /** Quita un archivo que todavía no se envió. Uno ya adjunto a un mensaje o a la entrega forma parte del expediente y no se puede quitar. */
  async removePending(requestId: string, fileId: string): Promise<boolean> {
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lockRequest(tx, requestId);
      const f = await tx.pbcFile.findFirst({ where: { id: fileId, requestId, messageId: null, submitted: false } });
      if (!f) return null;
      const res = await tx.pbcFile.deleteMany({ where: { id: f.id, requestId, messageId: null, submitted: false } });
      return res.count === 1 ? f : null;
    }, TX_OPTIONS);
    if (!row) return false;
    await this.safeRemove([row.quarantinePath, row.safePath]);
    return true;
  }

  /** Dentro de la transacción de «enviar mensaje»: los archivos nombrados (suyos y aún pendientes) pasan a ese mensaje. */
  async attachToMessage(tx: Prisma.TransactionClient, requestId: string, fileIds: string[] | undefined, messageId: string): Promise<number> {
    const ids = [...new Set(fileIds ?? [])];
    if (ids.length === 0) return 0;
    const r = await tx.pbcFile.updateMany({ where: { id: { in: ids }, requestId, messageId: null, submitted: false }, data: { messageId } });
    if (r.count !== ids.length) throw new UnprocessableEntityException('Alguno de los archivos ya no está disponible. Súbelo de nuevo.');
    return r.count;
  }

  /** Dentro de la transacción de «enviar respuesta»: todo lo pendiente forma parte de la entrega (y cuelga del mensaje de notas, si lo hay). */
  async markSubmitted(tx: Prisma.TransactionClient, requestId: string, messageId: string | null): Promise<number> {
    const r = await tx.pbcFile.updateMany({
      where: { requestId, messageId: null, submitted: false }, data: { submitted: true, ...(messageId && { messageId }) },
    });
    return r.count;
  }

  /** La copia limpia del archivo, para la descarga del equipo. La ruta nunca sale de aquí: la entrega la hace el controlador. */
  async readSafeCopy(file: Pick<PbcFile, 'id' | 'safePath' | 'originalName'>): Promise<{ name: string; data: Buffer }> {
    try {
      return { name: downloadName(file.originalName), data: await this.storage.download(file.safePath) };
    } catch (err) {
      this.logger.error(`No se pudo leer el archivo ${file.id}: ${(err as Error).message}`);
      throw new NotFoundException('No se pudo leer el archivo. Inténtalo de nuevo.');
    }
  }

  /** Descarta los archivos que nunca se enviaron y tienen más de `ttlMs`. Devuelve cuántos. */
  async purgeStalePending(now = new Date(), ttlMs = PENDING_FILE_TTL_MS): Promise<number> {
    const cutoff = new Date(now.getTime() - ttlMs);
    const rows = await this.prisma.pbcFile.findMany({ where: { messageId: null, submitted: false, createdAt: { lt: cutoff } }, take: 200 });
    if (rows.length === 0) return 0;
    const ids = rows.map((r) => r.id);
    await this.prisma.pbcFile.deleteMany({ where: { id: { in: ids }, messageId: null, submitted: false } });
    // Entre listar y borrar, alguno pudo adjuntarse a un mensaje: ese sigue en la base y NO se toca en Storage.
    const kept = new Set((await this.prisma.pbcFile.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((r) => r.id));
    const gone = rows.filter((r) => !kept.has(r.id));
    await this.safeRemove(gone.flatMap((r) => [r.quarantinePath, r.safePath]));
    return gone.length;
  }
}
