import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/jwt.strategy';
import { CreateCostCenterDto, CreateJobPositionDto, UpdateCostCenterDto, UpdateJobPositionDto } from './dto/staff-catalogs.dto';

/** Lista inicial de cargos (la que propuso el usuario, 2026-12-05). Cada organización la edita a su gusto: cambiar nombres, agregar o desactivar. */
export const DEFAULT_JOB_POSITIONS = [
  'Socio(a)',
  'Gerente',
  'Supervisor(a) de Auditoría',
  'Encargado(a) de Auditoría (Auditor(a) Senior)',
  'Asistente de Auditoría (Auditor(a) Junior)',
  'Consultor(a)',
  'Especialista',
].map((name, sortOrder) => ({ name, sortOrder }));

/** Lista inicial de centros de costo (editable por organización). */
export const DEFAULT_COST_CENTERS = [
  { code: 'AUD-EXT', name: 'Auditoría Externa' },
  { code: 'AUD-INT', name: 'Auditoría Interna' },
  { code: 'CONSULT', name: 'Consultoría' },
  { code: 'ADMIN', name: 'Administración' },
].map((c, sortOrder) => ({ ...c, sortOrder }));

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

/**
 * Catálogos de cargos y de centros de costo de cada organización. Son ETIQUETAS de clasificación (personas, perfiles de costeo y reportes):
 * no entran a ninguna fórmula de costo ni de tarifa. Se siembran la primera vez que se consultan, igual que los tipos de entidad.
 */
@Injectable()
export class StaffCatalogsService {
  constructor(private readonly prisma: PrismaService) {}

  // ─── Cargos ────────────────────────────────────────────────────────────────
  async listJobPositions(user: AuthUser, includeInactive = false) {
    await this.seedJobPositions(user.organizationId);
    return this.prisma.jobPosition.findMany({
      where: { organizationId: user.organizationId, ...(includeInactive ? {} : { active: true }) },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { users: true } } },
    });
  }

  async createJobPosition(dto: CreateJobPositionDto, user: AuthUser) {
    try {
      return await this.prisma.jobPosition.create({
        data: { organizationId: user.organizationId, name: dto.name.trim(), sortOrder: dto.sortOrder ?? (await this.nextOrder('jobPosition', user.organizationId)) },
      });
    } catch (e) {
      if (isUnique(e)) throw new ConflictException(`Ya existe un cargo llamado «${dto.name.trim()}».`);
      throw e;
    }
  }

  async updateJobPosition(id: string, dto: UpdateJobPositionDto, user: AuthUser) {
    await this.assertJobPosition(id, user);
    try {
      return await this.prisma.jobPosition.update({
        where: { id },
        data: { ...(dto.name !== undefined && { name: dto.name.trim() }), ...(dto.sortOrder !== undefined && { sortOrder: dto.sortOrder }), ...(dto.active !== undefined && { active: dto.active }) },
      });
    } catch (e) {
      if (isUnique(e)) throw new ConflictException(`Ya existe un cargo llamado «${dto.name?.trim()}».`);
      throw e;
    }
  }

  /** Borra solo si nadie lo usa; si está en uso se pide desactivarlo (así los reportes viejos no pierden la etiqueta). */
  async deleteJobPosition(id: string, user: AuthUser) {
    await this.assertJobPosition(id, user);
    const [users, profiles] = await Promise.all([
      this.prisma.user.count({ where: { jobPositionId: id } }),
      this.prisma.userCostProfile.count({ where: { jobPositionId: id } }),
    ]);
    if (users + profiles > 0) {
      throw new ConflictException(`El cargo está asignado a ${users} persona(s) y ${profiles} perfil(es) de costeo: desactívelo en lugar de borrarlo.`);
    }
    await this.prisma.jobPosition.delete({ where: { id } });
    return { id, deleted: true };
  }

  // ─── Centros de costo ──────────────────────────────────────────────────────
  async listCostCenters(user: AuthUser, includeInactive = false) {
    await this.seedCostCenters(user.organizationId);
    return this.prisma.costCenter.findMany({
      where: { organizationId: user.organizationId, ...(includeInactive ? {} : { active: true }) },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { users: true } } },
    });
  }

  async createCostCenter(dto: CreateCostCenterDto, user: AuthUser) {
    try {
      return await this.prisma.costCenter.create({
        data: { organizationId: user.organizationId, code: dto.code.trim().toUpperCase(), name: dto.name.trim(), sortOrder: dto.sortOrder ?? (await this.nextOrder('costCenter', user.organizationId)) },
      });
    } catch (e) {
      if (isUnique(e)) throw new ConflictException(`Ya existe un centro de costo con el código «${dto.code.trim().toUpperCase()}».`);
      throw e;
    }
  }

  async updateCostCenter(id: string, dto: UpdateCostCenterDto, user: AuthUser) {
    await this.assertCostCenter(id, user);
    try {
      return await this.prisma.costCenter.update({
        where: { id },
        data: {
          ...(dto.code !== undefined && { code: dto.code.trim().toUpperCase() }), ...(dto.name !== undefined && { name: dto.name.trim() }),
          ...(dto.sortOrder !== undefined && { sortOrder: dto.sortOrder }), ...(dto.active !== undefined && { active: dto.active }),
        },
      });
    } catch (e) {
      if (isUnique(e)) throw new ConflictException(`Ya existe un centro de costo con el código «${dto.code?.trim().toUpperCase()}».`);
      throw e;
    }
  }

  async deleteCostCenter(id: string, user: AuthUser) {
    await this.assertCostCenter(id, user);
    const [users, profiles] = await Promise.all([
      this.prisma.user.count({ where: { costCenterId: id } }),
      this.prisma.userCostProfile.count({ where: { costCenterId: id } }),
    ]);
    if (users + profiles > 0) {
      throw new ConflictException(`El centro de costo está asignado a ${users} persona(s) y ${profiles} perfil(es) de costeo: desactívelo en lugar de borrarlo.`);
    }
    await this.prisma.costCenter.delete({ where: { id } });
    return { id, deleted: true };
  }

  // ─── Internos ──────────────────────────────────────────────────────────────
  private async assertJobPosition(id: string, user: AuthUser) {
    const row = await this.prisma.jobPosition.findFirst({ where: { id, organizationId: user.organizationId }, select: { id: true } });
    if (!row) throw new NotFoundException('Cargo no encontrado');
  }

  private async assertCostCenter(id: string, user: AuthUser) {
    const row = await this.prisma.costCenter.findFirst({ where: { id, organizationId: user.organizationId }, select: { id: true } });
    if (!row) throw new NotFoundException('Centro de costo no encontrado');
  }

  private async nextOrder(model: 'jobPosition' | 'costCenter', organizationId: string): Promise<number> {
    const agg = await (this.prisma[model] as unknown as { aggregate(a: unknown): Promise<{ _max: { sortOrder: number | null } }> }).aggregate({ where: { organizationId }, _max: { sortOrder: true } });
    return (agg._max.sortOrder ?? -1) + 1;
  }

  /** Solo siembra si la organización no tiene NINGUNO (así, lo que se desactiva o renombra no reaparece). `skipDuplicates` cubre dos primeras consultas simultáneas. */
  private async seedJobPositions(organizationId: string) {
    if ((await this.prisma.jobPosition.count({ where: { organizationId } })) > 0) return;
    await this.prisma.jobPosition.createMany({ data: DEFAULT_JOB_POSITIONS.map((p) => ({ ...p, organizationId })), skipDuplicates: true });
  }

  private async seedCostCenters(organizationId: string) {
    if ((await this.prisma.costCenter.count({ where: { organizationId } })) > 0) return;
    await this.prisma.costCenter.createMany({ data: DEFAULT_COST_CENTERS.map((c) => ({ ...c, organizationId })), skipDuplicates: true });
  }
}
