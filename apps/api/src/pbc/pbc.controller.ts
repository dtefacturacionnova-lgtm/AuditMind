import {
  Controller, Get, Post, Patch, Put, Delete, Body, Param, Query, ParseIntPipe, DefaultValuePipe, Header, StreamableFile,
  UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { PbcService } from './pbc.service';
import { PbcItemsService } from './pbc-items.service';
import { PbcExcelService, UploadedXlsx } from './pbc-excel.service';
import { PBC_IMPORT_LIMITS } from './pbc-limits';
import { attachmentDisposition } from './pbc-excel.util';
import { PublicThrottlerGuard } from '../signatures/public-throttle';
import {
  AddItemMessageDto, AddItemsDto, ApplyTemplateDto, ReorderItemsDto, ReviewItemsDto, UpdateItemDto, UpdatePackageDto,
} from './dto/pbc-items.dto';
import {
  CreatePbcRequestDto,
  AddAuditorMessageDto,
} from './dto/create-pbc-request.dto';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser } from '../auth/jwt.strategy';
import { PbcRequestStatus, UserRole } from '@prisma/client';
import { IsEnum, IsOptional, IsString } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

class ReviewPbcDto {
  @ApiProperty({ enum: [PbcRequestStatus.ACCEPTED, PbcRequestStatus.REJECTED] })
  @IsEnum(PbcRequestStatus)
  status: PbcRequestStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

@ApiTags('Portal PBC')
@Controller('pbc')
export class PbcController {
  constructor(
    private readonly service: PbcService,
    private readonly items: PbcItemsService,
    private readonly excel: PbcExcelService,
  ) {}

  // ─── Endpoints autenticados ───────────────────────────────────────────────────

  @Post()
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Crear solicitud PBC al auditado' })
  create(@Body() dto: CreatePbcRequestDto, @CurrentUser() user: AuthUser) {
    return this.service.create(dto, user);
  }

  @Get('org')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Listar todas las solicitudes PBC de la organización' })
  @ApiQuery({ name: 'status', required: false, enum: PbcRequestStatus })
  @ApiQuery({ name: 'page',   required: false, type: Number })
  @ApiQuery({ name: 'limit',  required: false, type: Number })
  findAllForOrg(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: PbcRequestStatus,
    @Query('page',  new DefaultValuePipe(1),  ParseIntPipe) page: number = 1,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit: number = 20,
    @Query('search') search?: string,
  ) {
    return this.service.findAllForOrg(user, page, limit, status, search);
  }

  @Get('notices-status')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Si los correos automáticos al auditado (respuestas y recordatorios) están encendidos en este servidor' })
  getNoticesStatus() {
    return this.service.getNoticesStatus();
  }

  /** Formato vacío para cargar ítems por Excel (encabezados e instrucciones). Va ANTES de `:id`: si no, «import-template» se leería como un id. */
  @Get('import-template')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Descargar el formato vacío de Excel para cargar ítems' })
  async importTemplate() {
    const f = await this.excel.emptyTemplate();
    return new StreamableFile(f.data, { type: f.contentType, disposition: attachmentDisposition(f.name), length: f.data.length });
  }

  @Get('by-audit/:auditId')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Listar solicitudes PBC de una auditoría' })
  findAllForAudit(@Param('auditId') auditId: string, @CurrentUser() user: AuthUser) {
    return this.service.findAllForAudit(auditId, user);
  }

  /** Archivo entregado por el auditado (copia limpia en PDF, o Excel/Word revisado). Binario con `attachment`: nunca se muestra dentro de la página. */
  @Get('files/:fileId/download')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Descargar un archivo entregado por el auditado (copia limpia)' })
  async downloadFile(@Param('fileId') fileId: string, @CurrentUser() user: AuthUser) {
    const { name, data, contentType } = await this.service.downloadFile(fileId, user);
    const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
    return new StreamableFile(data, {
      type: contentType,
      disposition: `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      length: data.length,
    });
  }

  @Get('stats/:auditId')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Estadísticas PBC de una auditoría' })
  getStats(@Param('auditId') auditId: string, @CurrentUser() user: AuthUser) {
    return this.service.getStats(auditId, user);
  }

  @Get(':id')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Obtener solicitud PBC por ID (auditor)' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.findOneForAuditor(id, user);
  }

  @Post(':id/message')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Auditor agrega mensaje al hilo de la solicitud' })
  addAuditorMessage(
    @Param('id') id: string,
    @Body() dto: AddAuditorMessageDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.addAuditorMessage(id, user, dto.content, dto.attachmentUrls);
  }

  @Patch(':id/review')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Revisar y aceptar/rechazar respuesta del auditado' })
  review(
    @Param('id') id: string,
    @Body() dto: ReviewPbcDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.review(id, dto.status, dto.notes, user);
  }

  // ─── F2: paquetes e ítems (docs/requerimientos-f2-diseno.md §6.2) ─────────────────────────────────────────────
  // Todas con el rol AUDITOR (READ_ONLY solo puede GET). Organización ajena → 404; investigación ajena → 403 (como el resto del módulo).

  @Patch(':id')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Cambiar título, descripción y fecha general del paquete' })
  updatePackage(@Param('id') id: string, @Body() dto: UpdatePackageDto, @CurrentUser() user: AuthUser) {
    return this.items.updatePackage(id, dto, user);
  }

  @Post(':id/items')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Agregar ítems (requerimientos) al paquete' })
  addItems(@Param('id') id: string, @Body() dto: AddItemsDto, @CurrentUser() user: AuthUser) {
    return this.items.addItems(id, dto, user);
  }

  // Rutas fijas (`items/order`, `items/review`) ANTES de `items/:itemId`.
  @Put(':id/items/order')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Reordenar los ítems del paquete (la lista trae todos los ids)' })
  reorderItems(@Param('id') id: string, @Body() dto: ReorderItemsDto, @CurrentUser() user: AuthUser) {
    return this.items.reorder(id, dto.itemIds, user);
  }

  @Post(':id/items/review')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Revisar varios ítems a la vez: aceptar, pedir ajustes, no aplica o reabrir (todo o nada)' })
  reviewItems(@Param('id') id: string, @Body() dto: ReviewItemsDto, @CurrentUser() user: AuthUser) {
    return this.items.review(id, dto, user);
  }

  @Patch(':id/items/:itemId')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Editar un ítem' })
  updateItem(@Param('id') id: string, @Param('itemId') itemId: string, @Body() dto: UpdateItemDto, @CurrentUser() user: AuthUser) {
    return this.items.updateItem(id, itemId, dto, user);
  }

  @Delete(':id/items/:itemId')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Eliminar un ítem que sigue sin entregar y sin archivos ni mensajes' })
  deleteItem(@Param('id') id: string, @Param('itemId') itemId: string, @CurrentUser() user: AuthUser) {
    return this.items.deleteItem(id, itemId, user);
  }

  @Post(':id/items/:itemId/messages')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'El equipo escribe en el hilo de un ítem' })
  addItemMessage(@Param('id') id: string, @Param('itemId') itemId: string, @Body() dto: AddItemMessageDto, @CurrentUser() user: AuthUser) {
    return this.items.addItemMessage(id, itemId, user, dto.content);
  }

  /** Exporta los ítems del paquete a Excel (celdas siempre como texto: nunca fórmulas). */
  @Get(':id/export')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Exportar los ítems del paquete a Excel' })
  async exportItems(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    const f = await this.excel.export(id, user);
    return new StreamableFile(f.data, { type: f.contentType, disposition: attachmentDisposition(f.name), length: f.data.length });
  }

  /** Vista previa de una carga por Excel: valida todo y NO guarda nada. Aplicar la carga es `POST :id/items` con `origin: 'IMPORT'`, que valida de nuevo. */
  @Post(':id/items/import/preview')
  @UseGuards(PublicThrottlerGuard)
  @Throttle(PBC_IMPORT_LIMITS.previewThrottle)
  @UseInterceptors(FileInterceptor('file', { limits: PBC_IMPORT_LIMITS.multer }))
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Vista previa de una carga de ítems por Excel (no guarda nada)' })
  previewImport(@Param('id') id: string, @UploadedFile() file: UploadedXlsx | undefined, @CurrentUser() user: AuthUser) {
    return this.excel.preview(id, file, user);
  }

  @Post(':id/apply-template')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Copiar al paquete los ítems de una plantilla de la organización' })
  applyTemplate(@Param('id') id: string, @Body() dto: ApplyTemplateDto, @CurrentUser() user: AuthUser) {
    return this.items.applyTemplate(id, dto.templateId, user);
  }

  @Post(':id/notify-client')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Avisar al cliente por correo (reenvía el enlace); mismo tope diario que las invitaciones' })
  notifyClient(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.notifyClient(id, user);
  }

  @Get(':id/events')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Bitácora del paquete (más reciente primero, máximo 500)' })
  @ApiQuery({ name: 'itemId', required: false, type: String })
  listEvents(@Param('id') id: string, @CurrentUser() user: AuthUser, @Query('itemId') itemId?: string) {
    return this.service.listEvents(id, itemId || undefined, user);
  }

  @Get(':id/portal-link')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Enlace vigente del portal para copiarlo (se descifra al pedirlo; nunca va en los listados)' })
  getPortalLink(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.getPortalLink(id, user);
  }

  @Post(':id/regenerate-token')
  @ApiBearerAuth()
  @Roles(UserRole.AUDITOR)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Regenerar el enlace del portal (el anterior deja de servir); devuelve el enlace nuevo' })
  regenerateToken(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.regenerateToken(id, user);
  }

  @Post('admin/mark-overdue')
  @ApiBearerAuth()
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Marcar como vencidas las solicitudes expiradas' })
  markOverdue(@CurrentUser() user: AuthUser) {
    return this.service.markOverdue(user);
  }
}
