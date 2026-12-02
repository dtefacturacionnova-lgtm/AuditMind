import {
  Body, Controller, Delete, Get, Header, Param, Patch, Post, Put, Query, StreamableFile,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AuthUser } from '../auth/jwt.strategy';
import { PbcTemplatesService } from './pbc-templates.service';
import {
  CreatePbcTemplateDto, ListPbcTemplatesQueryDto, ReplaceTemplateItemsDto, TemplateFromPackageDto, UpdatePbcTemplateDto,
} from './dto/pbc-templates.dto';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Plantillas de requerimientos de la organización (docs/requerimientos-f2-diseno.md, §6.3). Leer: Auditor (Solo lectura también puede GET, ver `RolesGuard`).
 * Escribir: Gerente de auditoría o más. Aislamiento por organización y 404 entre organizaciones: ver `PbcTemplatesService`.
 */
@ApiTags('Plantillas de requerimientos PBC')
@ApiBearerAuth()
@Controller('pbc-templates')
export class PbcTemplatesController {
  constructor(private readonly service: PbcTemplatesService) {}

  @Get()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Plantillas de la organización (las que calzan con el tipo y subtipo pedidos, primero)' })
  list(@Query() query: ListPbcTemplatesQueryDto, @CurrentUser() user: AuthUser) {
    return this.service.list(user, query);
  }

  @Post()
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Crear una plantilla (409 si el nombre ya existe en la organización)' })
  create(@Body() dto: CreatePbcTemplateDto, @CurrentUser() user: AuthUser) {
    return this.service.create(dto, user);
  }

  // Rutas fijas ANTES de las de `:id`.
  @Post('from-package/:packageId')
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Guardar como plantilla los ítems de un paquete que el usuario puede ver' })
  fromPackage(@Param('packageId') packageId: string, @Body() dto: TemplateFromPackageDto, @CurrentUser() user: AuthUser) {
    return this.service.createFromPackage(packageId, dto, user);
  }

  @Get(':id')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Una plantilla con sus ítems ordenados' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.findOne(id, user);
  }

  @Patch(':id')
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Cambiar nombre, descripción, tipos, subtipos o activar/desactivar' })
  update(@Param('id') id: string, @Body() dto: UpdatePbcTemplateDto, @CurrentUser() user: AuthUser) {
    return this.service.update(id, dto, user);
  }

  @Put(':id/items')
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Reemplazar la lista completa de ítems (una transacción)' })
  replaceItems(@Param('id') id: string, @Body() dto: ReplaceTemplateItemsDto, @CurrentUser() user: AuthUser) {
    return this.service.replaceItems(id, dto, user);
  }

  @Post(':id/duplicate')
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Duplicar una plantilla («nombre (copia)»)' })
  duplicate(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.duplicate(id, user);
  }

  @Get(':id/export')
  @Roles(UserRole.AUDITOR)
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Exportar la plantilla a Excel (.xlsx)' })
  async exportXlsx(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    const { filename, buffer } = await this.service.exportXlsx(id, user);
    const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      length: buffer.length,
    });
  }

  @Delete(':id')
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Borrar la plantilla (los paquetes ya creados no dependen de ella)' })
  remove(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.remove(id, user);
  }
}
