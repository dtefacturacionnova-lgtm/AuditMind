import {
  BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger, NotFoundException, PayloadTooLargeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { PdfToolsService } from '../pdf-tools/pdf-tools.service';
import { STORAGE_BUCKET, isPlainStoragePath, ownerOfPath } from '../common/storage/storage-url.service';
import { AuthUser } from '../auth/jwt.strategy';
import { WorkingPapersService } from './working-papers.service';

/**
 * Vista previa de los archivos de Office (Word, Excel, PowerPoint) de un papel de trabajo. Dos caminos:
 *
 *  1. CONVERTIDA EN EL SERVIDOR (siempre disponible): el archivo se descarga del almacenamiento, Stirling-PDF (LibreOffice, en el mismo
 *     servidor) lo convierte a PDF y ese PDF se entrega al navegador. Nada se guarda: el PDF vive en memoria durante la petición.
 *     Topes: tamaño, tiempo y conversiones simultáneas (el VPS lo comparten otras aplicaciones).
 *  2. MICROSOFT OFFICE ONLINE (opcional, APAGADO por defecto): el servidor entrega a Microsoft un enlace firmado de vida CORTA
 *     (OFFICE_VIEWER_TTL_SECONDS) y Microsoft descarga el documento completo. Se enciende con OFFICE_ONLINE_VIEWER_ENABLED=true.
 *
 * Ambos validan el mismo acceso que la pantalla del papel (`WorkingPapersService.findOne`: misma organización y modo investigación) y que
 * el archivo sea del encargo del papel.
 */

/** Vida del enlace firmado que se le entrega a Microsoft. Ver docs/visor-office-privacidad.md para cómo se eligió. */
export const OFFICE_VIEWER_TTL_SECONDS = 15 * 60;
export const PREVIEW_MAX_BYTES = 25 * 1024 * 1024;
export const PREVIEW_MAX_MB = PREVIEW_MAX_BYTES / (1024 * 1024);
export const PREVIEW_TIMEOUT_MS = 60_000;
export const PREVIEW_MAX_CONCURRENT = 2;
/**
 * Si una conversión se pasa del tiempo, Stirling NO la cancela: LibreOffice sigue trabajando hasta terminar (se comprobó con un Excel de 100 000 filas:
 * 60 s de espera y la CPU del contenedor siguió al máximo ~40 s más) y convierte de a una a la vez. Por eso el cupo se conserva este tiempo extra
 * tras un tiempo agotado: así no se apilan conversiones nuevas detrás de una que sigue corriendo en el servidor compartido.
 */
export const PREVIEW_TIMEOUT_COOLDOWN_MS = 60_000;
export const OFFICE_VIEWER_BASE = 'https://view.officeapps.live.com/op/view.aspx?src=';

export type OfficeKind = 'word' | 'excel' | 'powerpoint';
const OFFICE_EXT: Record<string, OfficeKind> = {
  docx: 'word', doc: 'word', xlsx: 'excel', xls: 'excel', pptx: 'powerpoint', ppt: 'powerpoint',
};

/** Qué tipo de Office es el archivo, por su extensión (la extensión manda: el tipo MIME lo manda el navegador al subir y no es fiable). */
export function officeKindOf(filename: string | null | undefined): OfficeKind | null {
  const m = /\.([A-Za-z0-9]+)$/.exec((filename ?? '').trim());
  return m ? OFFICE_EXT[m[1].toLowerCase()] ?? null : null;
}

/** Ruta dentro del bucket a partir de la URL canónica (o firmada) que guarda el papel; null si no es del bucket. */
export function storagePathOf(url: string | null | undefined): string | null {
  const m = /\/storage\/v1\/object\/(?:public|sign)\/audit-files\/([^?#]+)/.exec(url ?? '');
  if (!m) return null;
  let p: string;
  try { p = decodeURIComponent(m[1]); } catch { return null; }
  return isPlainStoragePath(p) ? p : null;
}

@Injectable()
export class PaperFileViewerService {
  private readonly logger = new Logger(PaperFileViewerService.name);
  private active = 0;
  private storageClient?: SupabaseClient;

  constructor(
    private readonly papers: WorkingPapersService,
    private readonly pdfTools: PdfToolsService,
    private readonly config: ConfigService,
  ) {}

  private get storage(): SupabaseClient {
    return (this.storageClient ??= createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!));
  }

  /** Solo el valor exacto «true» lo enciende; ausente, vacío o cualquier otra cosa = apagado. */
  isOfficeViewerEnabled(): boolean {
    return String(this.config.get<string>('OFFICE_ONLINE_VIEWER_ENABLED') ?? '').trim().toLowerCase() === 'true';
  }

  /** Acceso al papel + archivo de Office del encargo del papel. */
  private async resolveOfficeFile(id: string, user: AuthUser) {
    // Mismo acceso que la pantalla del papel: 404 si no existe, 403 si es de otra organización, y modo investigación.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const wp: any = await this.papers.findOne(id, user);
    const name = String(wp.originalFilename ?? '');
    const kind = officeKindOf(name);
    if (!wp.fileUrl || !kind) throw new BadRequestException('Este papel no tiene un archivo de Word, Excel o PowerPoint.');
    const path = storagePathOf(wp.fileUrl);
    if (!path) throw new NotFoundException('No se encontró el archivo de este papel en el almacenamiento.');
    const owner = ownerOfPath(path);
    if (!owner || owner.kind !== 'audit' || owner.id !== wp.auditId) throw new ForbiddenException('El archivo no pertenece al encargo de este papel.');
    return { wp, path, name, kind };
  }

  /** Qué ofrece la pantalla para este papel (sin entregar ningún archivo). */
  async options(id: string, user: AuthUser) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const wp: any = await this.papers.findOne(id, user);
    const kind = officeKindOf(wp.originalFilename);
    const declared = Number(wp.fileSize ?? 0);
    return {
      officeKind: kind,
      officeViewerEnabled: this.isOfficeViewerEnabled(),
      officeViewerTtlMinutes: Math.round(OFFICE_VIEWER_TTL_SECONDS / 60),
      localPreview: { available: !!kind && !!wp.fileUrl, maxMb: PREVIEW_MAX_MB, tooLarge: declared > PREVIEW_MAX_BYTES },
    };
  }

  /** Enlace de Microsoft con el archivo firmado de vida corta. Con el interruptor apagado NO se firma ni se arma nada. */
  async officeViewerUrl(id: string, user: AuthUser) {
    if (!this.isOfficeViewerEnabled()) {
      throw new ForbiddenException('La vista previa de Microsoft está desactivada en este servidor. Usa la vista previa convertida o descarga el archivo.');
    }
    const f = await this.resolveOfficeFile(id, user);
    const { data, error } = await this.storage.storage.from(STORAGE_BUCKET).createSignedUrl(f.path, OFFICE_VIEWER_TTL_SECONDS);
    if (error || !data?.signedUrl) throw new BadRequestException('No se pudo preparar el archivo para la vista previa.');
    this.logger.log(`Visor de Microsoft: papel ${id}, usuario ${user.id}, enlace de ${OFFICE_VIEWER_TTL_SECONDS} s`);
    return { viewerUrl: `${OFFICE_VIEWER_BASE}${encodeURIComponent(data.signedUrl)}`, expiresInSeconds: OFFICE_VIEWER_TTL_SECONDS };
  }

  /** PDF convertido en el servidor. NO se guarda en ningún lado. */
  async previewPdf(id: string, user: AuthUser): Promise<{ pdf: Buffer; filename: string }> {
    const f = await this.resolveOfficeFile(id, user);
    const tooLarge = () => new PayloadTooLargeException(`El archivo pesa más de ${PREVIEW_MAX_MB} MB y no se puede convertir para la vista previa. Descárgalo para verlo en tu equipo.`);
    if (Number(f.wp.fileSize ?? 0) > PREVIEW_MAX_BYTES) throw tooLarge();

    if (this.active >= PREVIEW_MAX_CONCURRENT) {
      throw new HttpException('Hay otras vistas previas en proceso. Inténtalo de nuevo en unos segundos.', HttpStatus.TOO_MANY_REQUESTS);
    }
    this.active++;
    const t0 = Date.now();
    let holdSlot = false;
    try {
      const { data, error } = await this.storage.storage.from(STORAGE_BUCKET).download(f.path);
      if (error || !data) throw new NotFoundException('No se pudo leer el archivo del almacenamiento.');
      const buf = Buffer.from(await data.arrayBuffer());
      if (buf.length > PREVIEW_MAX_BYTES) throw tooLarge();
      const pdf = await this.pdfTools.convertOfficeToPdf(buf, f.name.replace(/[\\/]/g, '_'), String(f.wp.mimeType ?? ''), PREVIEW_TIMEOUT_MS);
      this.logger.log(`Vista previa convertida: papel ${id}, ${f.kind}, ${Math.round(buf.length / 1024)} KB → ${Math.round(pdf.length / 1024)} KB en ${Date.now() - t0} ms`);
      return { pdf, filename: `${f.name.replace(/\.[A-Za-z0-9]+$/, '') || 'documento'}.pdf` };
    } catch (e) {
      holdSlot = e instanceof HttpException && e.getStatus() === HttpStatus.GATEWAY_TIMEOUT;
      throw e;
    } finally {
      if (holdSlot) {
        const timer = setTimeout(() => { this.active--; }, PREVIEW_TIMEOUT_COOLDOWN_MS);
        timer.unref?.();
      } else {
        this.active--;
      }
    }
  }

  /** Solo para pruebas: conversiones en curso. */
  get activeConversions(): number { return this.active; }
}
