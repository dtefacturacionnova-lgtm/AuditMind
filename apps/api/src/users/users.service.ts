import { Injectable, NotFoundException, ForbiddenException, BadRequestException, Optional } from '@nestjs/common';
import { EntitlementsService } from '../billing/entitlements.service';
import { isBillableRole } from '../billing/billing.constants';
import { assertCanGrantRole, assertCanManageUser } from '../common/utils/tenant.util';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateUserDto, UpdateUserRoleDto } from './dto/update-user.dto';
import { UpdateUserAssignmentDto } from '../catalogs/dto/staff-catalogs.dto';
import { AuthUser } from '../auth/jwt.strategy';
import { UserRole } from '@prisma/client';
import { AuthService } from '../auth/auth.service';

@Injectable()
export class UsersService {
  constructor(
    private prisma: PrismaService,
    private authService: AuthService,
    @Optional() private entitlements?: EntitlementsService,
  ) {}

  /** Para elegir responsable sin exponer correos ni roles a quien no administra usuarios. */
  assignable(user: AuthUser) {
    return this.prisma.user.findMany({
      where:   { organizationId: user.organizationId, active: true },
      orderBy: { name: 'asc' },
      select:  { id: true, name: true },
    });
  }

  async findAll(user: AuthUser, page = 1, limit = 20, search?: string, inactive = false) {
    const skip = (page - 1) * limit;
    const where = {
      ...(user.role !== UserRole.SUPER_ADMIN && { organizationId: user.organizationId }),
      active: !inactive,
      ...(search && {
        OR: [
          { name: { contains: search, mode: 'insensitive' as const } },
          { email: { contains: search, mode: 'insensitive' as const } },
        ],
      }),
    };
    const [users, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy: { name: 'asc' },
        select: {
          id: true, name: true, email: true, role: true,
          avatarUrl: true, active: true, createdAt: true,
          organizationId: true, supabaseUserId: true,
          jobPositionId: true, costCenterId: true,
          jobPosition: { select: { id: true, name: true } }, costCenter: { select: { id: true, code: true, name: true } },
          organization: { select: { name: true } },
        },
      }),
      this.prisma.user.count({ where }),
    ]);
    // Invitaciones pendientes (nunca confirmaron su correo ni entraron): una sola consulta para toda la página.
    const pending = await this.authService.pendingInvites(users.map((u) => u.supabaseUserId));
    const isSuper = user.role === UserRole.SUPER_ADMIN;
    const data = users.map(({ supabaseUserId, organization, ...rest }) => ({
      ...rest,
      invitePending: pending.has(supabaseUserId),
      // El Super Admin ve usuarios de todas las organizaciones: se le dice a cuál pertenece cada uno.
      ...(isSuper && { organizationName: organization.name }),
    }));
    return {
      data,
      meta: {
        total, page, limit,
        totalPages: Math.ceil(total / limit),
        hasNext: page * limit < total,
        hasPrev: page > 1,
      },
    };
  }

  /** Reenvía la invitación a quien nunca la aceptó (ver AuthService.resendInvite). */
  resendInvite(id: string, requester: AuthUser) {
    return this.authService.resendInvite(id, requester);
  }

  async findOne(id: string, requester: AuthUser) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true, name: true, email: true, role: true,
        avatarUrl: true, active: true, createdAt: true,
        organizationId: true, aiAssistantPersonality: true,
        timezone: true, preferredLanguage: true, initials: true,
        jobPositionId: true, costCenterId: true,
        jobPosition: { select: { id: true, name: true } }, costCenter: { select: { id: true, code: true, name: true } },
      },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    if (
      requester.role !== UserRole.SUPER_ADMIN &&
      user.organizationId !== requester.organizationId
    ) {
      throw new ForbiddenException();
    }
    return user;
  }

  async updateMe(id: string, dto: UpdateUserDto) {
    return this.prisma.user.update({
      where: { id },
      data: {
        name: dto.name,
        initials: dto.initials,
        aiAssistantPersonality: dto.aiAssistantPersonality as any,
      },
      select: {
        id: true, name: true, email: true, role: true,
        avatarUrl: true, aiAssistantPersonality: true, initials: true,
      },
    });
  }

  async updateRole(id: string, dto: UpdateUserRoleDto, requester: AuthUser) {
    const target = await this.findOne(id, requester);
    if (target.organizationId !== requester.organizationId) throw new ForbiddenException();
    // Antes un ADMIN podía ascenderse (o ascender a otro) a SUPER_ADMIN, rol de plataforma.
    assertCanManageUser(requester, target);
    assertCanGrantRole(requester, dto.role);
    // Plan: pasar de invitado/solo lectura a un rol de pago ocupa una plaza.
    if (!isBillableRole(target.role) && isBillableRole(dto.role)) {
      await this.entitlements?.assertCanAddBillableUser(target.organizationId, dto.role, target.id);
    }
    await this.authService.updateUserRole(target.id, dto.role);
    return this.prisma.user.update({
      where: { id },
      data: { role: dto.role },
      select: { id: true, name: true, email: true, role: true },
    });
  }

  /**
   * Cargo y centro de costo VIGENTES de una persona (etiquetas de clasificación: no tocan ninguna fórmula). `null` los quita; omitir el campo lo deja igual.
   * Lo que se ASIGNA debe ser de la organización y estar activo; quitar o conservar uno ya inactivo siempre se puede. Un administrador puede asignarse a sí mismo
   * (aquí no aplica la regla de no gestionar a uno igual o superior: no cambia permisos).
   */
  async updateAssignment(id: string, dto: UpdateUserAssignmentDto, requester: AuthUser) {
    const target = await this.findOne(id, requester);
    if (target.organizationId !== requester.organizationId) throw new ForbiddenException();
    const data: { jobPositionId?: string | null; costCenterId?: string | null } = {};
    if (dto.jobPositionId !== undefined) {
      if (dto.jobPositionId !== null && dto.jobPositionId !== target.jobPositionId) {
        const ok = await this.prisma.jobPosition.findFirst({ where: { id: dto.jobPositionId, organizationId: target.organizationId, active: true }, select: { id: true } });
        if (!ok) throw new BadRequestException('El cargo no existe en tu organización o está desactivado.');
      }
      data.jobPositionId = dto.jobPositionId;
    }
    if (dto.costCenterId !== undefined) {
      if (dto.costCenterId !== null && dto.costCenterId !== target.costCenterId) {
        const ok = await this.prisma.costCenter.findFirst({ where: { id: dto.costCenterId, organizationId: target.organizationId, active: true }, select: { id: true } });
        if (!ok) throw new BadRequestException('El centro de costo no existe en tu organización o está desactivado.');
      }
      data.costCenterId = dto.costCenterId;
    }
    return this.prisma.user.update({
      where: { id },
      data,
      select: {
        id: true, name: true, jobPositionId: true, costCenterId: true,
        jobPosition: { select: { id: true, name: true } }, costCenter: { select: { id: true, code: true, name: true } },
      },
    });
  }

  /** Lo que queda sin responsable si se da de baja a la persona: se muestra antes de confirmar. */
  async assignedWork(id: string, requester: AuthUser) {
    const target = await this.findOne(id, requester);
    const org = target.organizationId;
    const [audits, findings, actions, tasks] = await Promise.all([
      this.prisma.audit.count({ where: { organizationId: org, leadAuditorId: id, status: { notIn: ['CLOSED', 'CANCELLED'] } } }),
      this.prisma.finding.count({ where: { organizationId: org, responsibleId: id, status: { not: 'CLOSED' } } }),
      this.prisma.findingAction.count({ where: { organizationId: org, responsibleId: id, status: { not: 'COMPLETED' } } }),
      this.prisma.adminTask.count({ where: { organizationId: org, assignedToId: id, status: { in: ['TODO', 'IN_PROGRESS'] } } }),
    ]);
    return { audits, findings, actions, tasks };
  }

  /** Devuelve el acceso a una persona dada de baja. Un rol de pago vuelve a ocupar una plaza del plan. */
  async reactivate(id: string, requester: AuthUser) {
    const target = await this.findOne(id, requester);
    assertCanManageUser(requester, target);
    if (target.active) return { id: target.id, active: true };
    if (isBillableRole(target.role)) {
      await this.entitlements?.assertCanAddBillableUser(target.organizationId, target.role, target.id);
    }
    return this.prisma.user.update({
      where: { id },
      data: { active: true },
      select: { id: true, active: true },
    });
  }

  async deactivate(id: string, requester: AuthUser) {
    const target = await this.findOne(id, requester);
    assertCanManageUser(requester, target);
    return this.prisma.user.update({
      where: { id },
      data: { active: false },
      select: { id: true, active: true },
    });
  }
}
