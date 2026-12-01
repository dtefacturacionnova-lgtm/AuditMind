import { Body, Controller, Delete, Get, Header, Headers, HttpCode, Param, Post, Req, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../common/decorators/public.decorator';
import { SkipStorageSigning } from '../common/storage/skip-storage-signing.decorator';
import { OtpVerifyDto } from '../signatures/dto/signature.dto';
import { getClientInfo } from '../signatures/request-info.util';
import { PublicThrottlerGuard } from '../signatures/public-throttle';
import { AddPortalMessageDto, SubmitPortalDto } from './dto/create-pbc-request.dto';
import { PortalDeliverDto, PortalDoneDto } from './dto/pbc-items.dto';
import { MAX_ATTACHMENT_BYTES } from '../signatures/signature-attachments.service';
import { PBC_PORTAL_LIMITS } from './pbc-limits';
import { PbcPortalService } from './pbc-portal.service';

type Req = { ip?: string; headers?: Record<string, unknown> };
type UploadedPortalFile = { originalname: string; buffer: Buffer } | undefined;

/** Multer en memoria ANTES de validar el enlace: campos, partes y tamaño acotados (lección #52: `parts: 2`, no 1). */
const UPLOAD_LIMITS = { fileSize: MAX_ATTACHMENT_BYTES, files: 1, fields: 0, parts: 2, fieldSize: 1024 };

/**
 * Portal PBC PÚBLICO del auditado (sin login). Mismo trato que la firma por enlace
 * (docs/firma-externa-por-enlace.md §5 y §7, docs/portal-pbc-codigo-por-correo.md):
 *  - el token del enlace va SOLO en la cabecera X-Portal-Token y la sesión en X-Portal-Session: nunca en la ruta ni en la
 *    query, así no llegan a los logs de nginx ni a Referer. En la base solo existe su huella (sha256);
 *  - tener el enlace NO basta: la solicitud, los mensajes y el envío exigen además la sesión que se abre con el código de
 *    6 dígitos que llega al correo registrado. `GET /pbc-portal` solo devuelve la portada (despacho y correo enmascarado);
 *  - cada ruta lleva su límite de intentos por IP y responde sin caché;
 *  - los archivos se suben por `POST items/:itemId/files` (o `POST files` de compatibilidad; nunca como nombres ni enlaces escritos a mano) y se descargan SOLO desde el lado del equipo (`GET /pbc/files/:id/download`, autenticado);
 *  - F2 (paquetes e ítems): el requerimiento del que se habla (`:itemId`) siempre se busca dentro del paquete del token, y uno ajeno es 404;
 *  - fuera de la documentación Swagger.
 * Las rutas viejas `pbc/portal/:token…` (token en la ruta) se eliminaron a propósito.
 * Fuera del interceptor de Storage: lo que escribe el auditado nunca se convierte en un enlace firmado del bucket.
 */
@ApiExcludeController()
@SkipStorageSigning()
@Controller('pbc-portal')
@UseGuards(PublicThrottlerGuard)
export class PbcPortalController {
  constructor(private readonly service: PbcPortalService) {}

  @Public() @Get() @Throttle(PBC_PORTAL_LIMITS.read) @Header('Cache-Control', 'no-store')
  getCover(@Headers('x-portal-token') token: string) {
    return this.service.getCover(token);
  }

  @Public() @Post('otp/send') @HttpCode(200) @Throttle(PBC_PORTAL_LIMITS.otpSend) @Header('Cache-Control', 'no-store')
  sendOtp(@Headers('x-portal-token') token: string, @Req() req: Req) {
    return this.service.sendOtp(token, getClientInfo(req));
  }

  @Public() @Post('otp/verify') @HttpCode(200) @Throttle(PBC_PORTAL_LIMITS.otpVerify) @Header('Cache-Control', 'no-store')
  verifyOtp(@Headers('x-portal-token') token: string, @Body() dto: OtpVerifyDto, @Req() req: Req) {
    return this.service.verifyOtp(token, dto.code, getClientInfo(req));
  }

  /** El paquete con sus requerimientos (estado, archivos y mensajes por requerimiento, avance). Conserva todos los campos de antes. */
  @Public() @Get('request') @Throttle(PBC_PORTAL_LIMITS.read) @Header('Cache-Control', 'no-store')
  getRequest(@Headers('x-portal-token') token: string, @Headers('x-portal-session') session: string) {
    return this.service.getRequest(token, session);
  }

  /** Mensaje en la conversación GENERAL del paquete. */
  @Public() @Post('message') @Throttle(PBC_PORTAL_LIMITS.write) @Header('Cache-Control', 'no-store')
  addMessage(@Headers('x-portal-token') token: string, @Headers('x-portal-session') session: string, @Body() dto: AddPortalMessageDto, @Req() req: Req) {
    return this.service.addMessage(token, session, dto.content, dto.fileIds, getClientInfo(req));
  }

  /** Mensaje en el hilo de UN requerimiento (`fileIds` = archivos pendientes de ese requerimiento). */
  @Public() @Post('items/:itemId/messages') @Throttle(PBC_PORTAL_LIMITS.write) @Header('Cache-Control', 'no-store')
  addItemMessage(
    @Headers('x-portal-token') token: string, @Headers('x-portal-session') session: string, @Param('itemId') itemId: string,
    @Body() dto: AddPortalMessageDto, @Req() req: Req,
  ) {
    return this.service.addItemMessage(token, session, itemId, dto.content, dto.fileIds, getClientInfo(req));
  }

  /** «Entregar este requerimiento»: sus archivos pendientes (y la nota, obligatoria si no hay archivos nuevos) pasan a revisión. */
  @Public() @Post('items/:itemId/deliver') @Throttle(PBC_PORTAL_LIMITS.write) @Header('Cache-Control', 'no-store')
  deliver(
    @Headers('x-portal-token') token: string, @Headers('x-portal-session') session: string, @Param('itemId') itemId: string,
    @Body() dto: PortalDeliverDto, @Req() req: Req,
  ) {
    return this.service.deliver(token, session, itemId, dto.note, getClientInfo(req));
  }

  /** «Terminé este paquete»: con requerimientos que aún esperan algo, la nota es obligatoria. */
  @Public() @Post('done') @Throttle(PBC_PORTAL_LIMITS.write) @Header('Cache-Control', 'no-store')
  done(@Headers('x-portal-token') token: string, @Headers('x-portal-session') session: string, @Body() dto: PortalDoneDto, @Req() req: Req) {
    return this.service.done(token, session, dto.note, getClientInfo(req));
  }

  /** COMPATIBILIDAD (página vieja abierta): vale solo si el paquete tiene exactamente un requerimiento; si no, 409. */
  @Public() @Post('submit') @Throttle(PBC_PORTAL_LIMITS.write) @Header('Cache-Control', 'no-store')
  submit(@Headers('x-portal-token') token: string, @Headers('x-portal-session') session: string, @Body() dto: SubmitPortalDto, @Req() req: Req) {
    return this.service.submit(token, session, dto.auditeeNotes, getClientInfo(req));
  }

  /** Sube un archivo (PDF, JPG, PNG, Excel o Word) a UN requerimiento: tipo real por bytes, antivirus y copia limpia. Queda pendiente hasta entregar el requerimiento. */
  @Public() @Post('items/:itemId/files') @HttpCode(201) @Throttle(PBC_PORTAL_LIMITS.upload) @Header('Cache-Control', 'no-store')
  @UseInterceptors(FileInterceptor('file', { limits: UPLOAD_LIMITS }))
  uploadItemFile(
    @Headers('x-portal-token') token: string,
    @Headers('x-portal-session') session: string,
    @Param('itemId') itemId: string,
    @UploadedFile() file: UploadedPortalFile,
    @Req() req: Req,
  ) {
    return this.service.uploadItemFile(token, session, itemId, file, getClientInfo(req));
  }

  /** COMPATIBILIDAD: sin requerimiento. Paquete anterior a F2 de un solo requerimiento → ese; en cualquier otro caso, adjunto de la conversación general. */
  @Public() @Post('files') @HttpCode(201) @Throttle(PBC_PORTAL_LIMITS.upload) @Header('Cache-Control', 'no-store')
  @UseInterceptors(FileInterceptor('file', { limits: UPLOAD_LIMITS }))
  uploadFile(
    @Headers('x-portal-token') token: string,
    @Headers('x-portal-session') session: string,
    @UploadedFile() file: UploadedPortalFile,
    @Req() req: Req,
  ) {
    return this.service.uploadFile(token, session, file, getClientInfo(req));
  }

  /** Quita un archivo que todavía no se envió (de un requerimiento o de la conversación general). */
  @Public() @Delete('files/:id') @Throttle(PBC_PORTAL_LIMITS.write) @Header('Cache-Control', 'no-store')
  removeFile(@Headers('x-portal-token') token: string, @Headers('x-portal-session') session: string, @Param('id') id: string, @Req() req: Req) {
    return this.service.removeFile(token, session, id, getClientInfo(req));
  }
}
