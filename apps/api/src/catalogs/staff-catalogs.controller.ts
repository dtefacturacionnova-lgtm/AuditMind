import { Controller, Get, Post, Patch, Delete, Body, Param, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { StaffCatalogsService } from './staff-catalogs.service';
import { CreateCostCenterDto, CreateJobPositionDto, UpdateCostCenterDto, UpdateJobPositionDto } from './dto/staff-catalogs.dto';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser } from '../auth/jwt.strategy';

@ApiTags('Catálogos Generales')
@ApiBearerAuth()
@Controller('catalogs')
export class StaffCatalogsController {
  constructor(private readonly service: StaffCatalogsService) {}

  @Get('job-positions')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Cargos de la firma (con ?all=true también los inactivos)' })
  listJobPositions(@Query('all') all: string | undefined, @CurrentUser() user: AuthUser) {
    return this.service.listJobPositions(user, all === 'true');
  }

  @Post('job-positions')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Crear cargo' })
  createJobPosition(@Body() dto: CreateJobPositionDto, @CurrentUser() user: AuthUser) {
    return this.service.createJobPosition(dto, user);
  }

  @Patch('job-positions/:id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Renombrar, reordenar o activar/desactivar un cargo' })
  updateJobPosition(@Param('id') id: string, @Body() dto: UpdateJobPositionDto, @CurrentUser() user: AuthUser) {
    return this.service.updateJobPosition(id, dto, user);
  }

  @Delete('job-positions/:id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Borrar un cargo que nadie usa (si está en uso, desactivarlo)' })
  deleteJobPosition(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.deleteJobPosition(id, user);
  }

  @Get('cost-centers')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Centros de costo (con ?all=true también los inactivos)' })
  listCostCenters(@Query('all') all: string | undefined, @CurrentUser() user: AuthUser) {
    return this.service.listCostCenters(user, all === 'true');
  }

  @Post('cost-centers')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Crear centro de costo' })
  createCostCenter(@Body() dto: CreateCostCenterDto, @CurrentUser() user: AuthUser) {
    return this.service.createCostCenter(dto, user);
  }

  @Patch('cost-centers/:id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Editar, reordenar o activar/desactivar un centro de costo' })
  updateCostCenter(@Param('id') id: string, @Body() dto: UpdateCostCenterDto, @CurrentUser() user: AuthUser) {
    return this.service.updateCostCenter(id, dto, user);
  }

  @Delete('cost-centers/:id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Borrar un centro de costo que nadie usa (si está en uso, desactivarlo)' })
  deleteCostCenter(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.deleteCostCenter(id, user);
  }
}
