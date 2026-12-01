import { Injectable, NotFoundException, ServiceUnavailableException, UnprocessableEntityException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/jwt.strategy';
import { assertAuditVisible } from '../common/utils/investigation-scope.util';
import { ClamAvService } from '../signatures/clamav.service';
import {
  buildExportWorkbook, buildImportTemplate, exportFileName, ExportItemRow, ImportPreview, readImportPreview, XLSX_CONTENT_TYPE,
} from './pbc-excel.util';
import { packageProgress } from './pbc-items.util';
import { PBC_MAX_ITEMS_PER_PACKAGE } from './pbc-limits';

/** Archivo tal como lo entrega Multer (`FileInterceptor`, en memoria). */
export interface UploadedXlsx {
  originalname: string;
  buffer: Buffer;
}

export interface XlsxDownload {
  name: string;
  data: Buffer;
  contentType: string;
}

/**
 * Importar y exportar Excel de un paquete PBC (docs/requerimientos-f2-diseno.md §6.2 y §6.5). Capa fina sobre `pbc-excel.util.ts`:
 *  - comprueba el acceso como el resto de rutas del equipo: el paquete es de la organización del usuario (404 si no) y la auditoría es visible para él (modo
 *    investigación: un usuario ajeno al equipo recibe el mismo 404, que no revela que el paquete existe — §6, §9.1);
 *  - NO escribe en la base: la vista previa no guarda nada y la aplicación del import la hace `POST /pbc/:id/items` con los datos validados (que el servidor
 *    VUELVE a validar: nunca confía en lo que devolvió la vista previa);
 *  - el archivo vive solo en memoria lo que dura la llamada.
 */
@Injectable()
export class PbcExcelService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clam: ClamAvService,
  ) {}

  /** Paquete de la organización y visible para el usuario. 404 «Solicitud no encontrada» en cualquier otro caso (no se revela que existe). */
  private async loadPackage<T extends { id: string; auditId: string }>(id: string, user: AuthUser, select: object): Promise<T> {
    const pkg = (await this.prisma.pbcRequest.findFirst({
      where: { id, organizationId: user.organizationId },
      select: { id: true, auditId: true, ...select },
    })) as T | null;
    if (!pkg) throw new NotFoundException('Solicitud no encontrada');
    try {
      await assertAuditVisible(this.prisma, pkg.auditId, user);
    } catch (e) {
      // 403 de «modo investigación» → 404: no se revela que el paquete existe. La auditoría ausente ya es 404.
      if (e instanceof ForbiddenException) throw new NotFoundException('Solicitud no encontrada');
      throw e;
    }
    return pkg;
  }

  /** Antivirus: falla cerrado (sin escaneo, el archivo no se acepta), igual que un archivo del portal. */
  private readonly scan = async (buffer: Buffer): Promise<void> => {
    const result = await this.clam.scan(buffer);
    if (result.status === 'INFECTED') throw new UnprocessableEntityException('El archivo fue rechazado por el antivirus.');
    if (result.status === 'ERROR') throw new ServiceUnavailableException('No se pudo verificar el archivo. Inténtalo más tarde.');
  };

  /** `POST /pbc/:id/items/import/preview`. No guarda nada. Lanza 422 si el archivo se rechaza; los problemas de contenido vuelven en el `ImportPreview`. */
  async preview(packageId: string, file: UploadedXlsx | undefined, user: AuthUser, now: Date = new Date()): Promise<ImportPreview> {
    await this.loadPackage(packageId, user, {});
    if (!file?.buffer) throw new UnprocessableEntityException('Adjunta un archivo Excel (.xlsx).');
    const current = await this.prisma.pbcItem.count({ where: { packageId } });
    return readImportPreview(file.buffer, file.originalname, {
      mode: 'items',
      remainingCapacity: Math.max(0, PBC_MAX_ITEMS_PER_PACKAGE - current),
      now,
      scan: this.scan,
    });
  }

  /** `GET /pbc/:id/export`: `.xlsx` del paquete con sus ítems y su resumen. */
  async export(packageId: string, user: AuthUser, now: Date = new Date()): Promise<XlsxDownload> {
    const pkg = await this.loadPackage<{ id: string; auditId: string; title: string; requestedToEmail: string; requestedToName: string | null; dueDate: Date; audit: { title: string } }>(
      packageId, user,
      { title: true, requestedToEmail: true, requestedToName: true, dueDate: true, audit: { select: { title: true } } },
    );
    const items = await this.prisma.pbcItem.findMany({
      where: { packageId },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      take: PBC_MAX_ITEMS_PER_PACKAGE + 1, // tope de seguridad: un paquete nunca pasa de 300 ítems
      select: {
        code: true, section: true, title: true, description: true, priority: true, dueDate: true, status: true, submittedAt: true, acceptedAt: true,
        rejectionReason: true, notApplicableReason: true, _count: { select: { files: { where: { submitted: true } } } },
      },
    });
    const progress = packageProgress(items, now);
    const rows: ExportItemRow[] = items.map((i) => ({
      code: i.code, section: i.section, title: i.title, description: i.description, priority: i.priority, dueDate: i.dueDate, status: i.status,
      submittedAt: i.submittedAt, deliveredFileCount: i._count.files, acceptedAt: i.acceptedAt,
      reason: i.status === 'NOT_APPLICABLE' ? i.notApplicableReason : i.rejectionReason,
    }));
    const data = await buildExportWorkbook({
      title: pkg.title,
      auditTitle: pkg.audit.title,
      requestedTo: pkg.requestedToName ? `${pkg.requestedToName} <${pkg.requestedToEmail}>` : pkg.requestedToEmail,
      packageDueDate: pkg.dueDate,
      percentAccepted: progress.percentAccepted,
      percentReceived: progress.percentReceived,
      exportedAt: now,
      exportedBy: user.name,
      items: rows,
    });
    return { name: exportFileName(pkg.title, now), data, contentType: XLSX_CONTENT_TYPE };
  }

  /** `GET /pbc/import-template`: formato vacío con encabezados e instrucciones. No depende de ningún paquete. */
  async emptyTemplate(): Promise<XlsxDownload> {
    return { name: 'Formato_requerimientos.xlsx', data: await buildImportTemplate('items'), contentType: XLSX_CONTENT_TYPE };
  }
}
