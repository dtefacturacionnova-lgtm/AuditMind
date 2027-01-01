import {
  Controller, Get, Post, Patch, Delete, Body, Param,
  Query, ParseIntPipe, DefaultValuePipe, ForbiddenException
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { UsersService } from './users.service';
import { UpdateUserAssignmentDto } from '../catalogs/dto/staff-catalogs.dto';
import { UpdateUserDto, UpdateUserRoleDto } from './dto/update-user.dto';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser } from '../auth/jwt.strategy';
import { UserRole } from '@prisma/client';

@ApiTags('Usuarios')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly service: UsersService) {}

  @Get()
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Listar usuarios de la organización' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'search', required: false, type: String })
  findAll(
    @CurrentUser() user: AuthUser,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit: number,
    @Query('search') search?: string,
    @Query('inactive') inactive?: string,
  ) {
    return this.service.findAll(user, page, limit, search, inactive === 'true');
  }

  @Get('assignable')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Personas activas de la organización a quienes asignar una tarea (solo nombre e identificador)' })
  assignable(@CurrentUser() user: AuthUser) {
    // «Solo lectura» no asigna tareas: no necesita la lista del personal.
    if (user.role === UserRole.READ_ONLY) throw new ForbiddenException('Su rol no permite asignar tareas');
    return this.service.assignable(user);
  }

  @Get('me')
  @ApiOperation({ summary: 'Perfil del usuario actual' })
  getMe(@CurrentUser() user: AuthUser) {
    return this.service.findOne(user.id, user);
  }

  @Patch('me')
  @ApiOperation({ summary: 'Actualizar perfil propio' })
  updateMe(@CurrentUser() user: AuthUser, @Body() dto: UpdateUserDto) {
    return this.service.updateMe(user.id, dto);
  }

  @Get(':id')
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Obtener usuario por ID' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.findOne(id, user);
  }

  @Post(':id/resend-invite')
  @Roles(UserRole.CAE)
  @ApiOperation({ summary: 'Reenviar la invitación a un usuario que nunca la aceptó (CAE o superior)' })
  resendInvite(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.resendInvite(id, user);
  }

  @Patch(':id/role')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Cambiar rol de usuario (ADMIN/CAE)' })
  updateRole(
    @Param('id') id: string,
    @Body() dto: UpdateUserRoleDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.updateRole(id, dto, user);
  }

  @Patch(':id/assignment')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Asignar cargo y centro de costo vigentes de una persona (catálogos de la organización)' })
  updateAssignment(@Param('id') id: string, @Body() dto: UpdateUserAssignmentDto, @CurrentUser() user: AuthUser) {
    return this.service.updateAssignment(id, dto, user);
  }

  @Get(':id/assigned-work')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Trabajo abierto a cargo de una persona (antes de desactivarla)' })
  assignedWork(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.assignedWork(id, user);
  }

  @Post(':id/reactivate')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Reactivar un usuario desactivado' })
  reactivate(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.reactivate(id, user);
  }

  @Delete(':id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Desactivar usuario' })
  deactivate(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.deactivate(id, user);
  }
}
