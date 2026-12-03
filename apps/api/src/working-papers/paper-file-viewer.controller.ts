import { Controller, Get, Param, Post, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import type { Response } from 'express';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser } from '../auth/jwt.strategy';
import { PaperFileViewerService } from './paper-file-viewer.service';

/**
 * Vista previa de los archivos de Office de un papel (ver PaperFileViewerService). Las rutas llevan DOS segmentos (`:id/…`) a propósito:
 * `GET working-papers/:id` es del otro controlador y una ruta de un solo segmento aquí podría quedar tapada por él.
 */
@ApiTags('Papeles de Trabajo')
@ApiBearerAuth()
@Controller('working-papers')
export class PaperFileViewerController {
  constructor(private readonly viewer: PaperFileViewerService) {}

  @Get(':id/file-viewer')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Qué vistas previas ofrece el archivo de Office de este papel (interruptor de Microsoft, topes de la conversión)' })
  options(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.viewer.options(id, user);
  }

  @Post(':id/office-viewer-url')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Enlace del visor de Microsoft con el archivo firmado de vida corta (403 si el visor está apagado)' })
  officeViewerUrl(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.viewer.officeViewerUrl(id, user);
  }

  @Get(':id/preview-pdf')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'PDF convertido en el servidor a partir del Word/Excel/PowerPoint del papel (no se guarda)' })
  async previewPdf(@Param('id') id: string, @CurrentUser() user: AuthUser, @Res() res: Response) {
    const { pdf, filename } = await this.viewer.previewPdf(id, user);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${filename.replace(/[^\w.\-]/g, '_')}"`);
    res.setHeader('Content-Length', pdf.length);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(pdf);
  }
}
