import { Injectable, NotFoundException, ForbiddenException, BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/jwt.strategy';
import { assertInOrg } from '../common/utils/tenant.util';
import { assertAuditVisible, hiddenAuditIds } from '../common/utils/investigation-scope.util';
import {
  CreateQaipFindingDto, UpdateQaipFindingStatusDto,
  CreateQaipRootCauseDto, CreateQaipRemediationActionDto, UpdateQaipRemediationActionDto,
} from './dto/finding.dto';

const FINDING_INCLUDE = {
  createdBy: { select: { id: true, name: true } },
  assessmentItem: { include: { standard: true } },
  rootCauses: { orderBy: { createdAt: 'asc' as const } },
  remediationActions: {
    include: { owner: { select: { id: true, name: true } } },
    orderBy: { dueDate: 'asc' as const },
  },
} satisfies Prisma.QaipFindingInclude;

@Injectable()
export class FindingsService {
  constructor(private readonly prisma: PrismaService) {}

  private async getFindingOrThrow(id: string, user: AuthUser) {
    const f = await this.prisma.qaipFinding.findUnique({ where: { id } });
    if (!f) throw new NotFoundException('Hallazgo de calidad no encontrado');
    if (f.organizationId !== user.organizationId) throw new ForbiddenException();
    // Modo investigación (2026-10-25): un hallazgo de calidad ligado a una investigación solo lo toca quien la ve.
    if (f.engagementId) await assertAuditVisible(this.prisma, f.engagementId, user);
    return f;
  }

  async list(user: AuthUser, track?: string, status?: string) {
    const rows = await this.prisma.qaipFinding.findMany({
      where: {
        organizationId: user.organizationId,
        ...(track && { track: track as any }),
        ...(status && { status: status as any }),
      },
      include: FINDING_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    // `engagementId` no tiene @relation, así que no se puede filtrar en la consulta: se quitan las filas de investigaciones ajenas.
    const hidden = await hiddenAuditIds(this.prisma, rows.map((r) => r.engagementId), user);
    return hidden.size === 0 ? rows : rows.filter((r) => !r.engagementId || !hidden.has(r.engagementId));
  }

  async create(dto: CreateQaipFindingDto, user: AuthUser) {
    if (dto.assessmentItemId) {
      const item = await this.prisma.qaipAssessmentItem.findUnique({
        where: { id: dto.assessmentItemId },
        include: { assessment: true },
      });
      if (!item || item.assessment.organizationId !== user.organizationId) {
        throw new BadRequestException('assessmentItemId inválido para esta organización');
      }
    }
    // engagementId no tiene @relation en el esquema: se valida a mano.
    await assertInOrg(this.prisma.audit, dto.engagementId, { organizationId: user.organizationId }, 'El encargo');
    // Modo investigación (2026-10-25): un hallazgo de calidad solo se vincula a un encargo que el usuario ve.
    if (dto.engagementId) await assertAuditVisible(this.prisma, dto.engagementId, user);
    return this.prisma.qaipFinding.create({
      data: {
        organizationId: user.organizationId,
        track: dto.track,
        source: dto.source,
        assessmentItemId: dto.assessmentItemId,
        engagementId: dto.engagementId,
        severity: dto.severity,
        description: dto.description,
        createdById: user.id,
      },
      include: FINDING_INCLUDE,
    });
  }

  async updateStatus(id: string, dto: UpdateQaipFindingStatusDto, user: AuthUser) {
    await this.getFindingOrThrow(id, user);
    if (dto.status === 'REMEDIATED' && !(await this.puedeRemediarse(id))) {
      throw new BadRequestException('Para darla por remediada faltan la causa raíz o las acciones concluidas con su evidencia de cierre.');
    }
    return this.prisma.qaipFinding.update({
      where: { id },
      data: { status: dto.status },
      include: FINDING_INCLUDE,
    });
  }

  /** NIGC 1 componente 8: análisis de causa raíz obligatorio para toda deficiencia. */
  async addRootCause(findingId: string, dto: CreateQaipRootCauseDto, user: AuthUser) {
    await this.getFindingOrThrow(findingId, user);
    await this.prisma.qaipRootCause.create({
      data: { findingId, category: dto.category, analysis: dto.analysis },
    });
    await this.remediarSiProcede(findingId);
    return this.prisma.qaipFinding.findUnique({ where: { id: findingId }, include: FINDING_INCLUDE });
  }

  async addRemediationAction(findingId: string, dto: CreateQaipRemediationActionDto, user: AuthUser) {
    await this.getFindingOrThrow(findingId, user);
    await assertInOrg(this.prisma.user, dto.ownerId, { organizationId: user.organizationId }, 'El responsable');
    await this.prisma.qaipRemediationAction.create({
      data: {
        findingId, description: dto.description, ownerId: dto.ownerId,
        dueDate: new Date(dto.dueDate),
      },
    });
    return this.prisma.qaipFinding.findUnique({ where: { id: findingId }, include: FINDING_INCLUDE });
  }

  async updateRemediationAction(actionId: string, dto: UpdateQaipRemediationActionDto, user: AuthUser) {
    const action = await this.prisma.qaipRemediationAction.findUnique({
      where: { id: actionId },
      include: { finding: true },
    });
    if (!action) throw new NotFoundException('Plan de acción no encontrado');
    if (action.finding.organizationId !== user.organizationId) throw new ForbiddenException();
    if (action.finding.engagementId) await assertAuditVisible(this.prisma, action.finding.engagementId, user);

    if (dto.status === 'DONE' && !(dto.closureEvidence ?? action.closureEvidence)?.trim()) {
      throw new BadRequestException('Indique la evidencia de cierre para dar la acción por hecha.');
    }
    const updated = await this.prisma.qaipRemediationAction.update({
      where: { id: actionId },
      data: {
        ...(dto.status != null && { status: dto.status }),
        ...(dto.closureEvidence != null && { closureEvidence: dto.closureEvidence }),
        ...(dto.status != null && { closedAt: dto.status === 'DONE' ? new Date() : null }),
      },
    });
    // Reabrir una acción devuelve la deficiencia a abierta.
    if (dto.status != null && dto.status !== 'DONE' && action.finding.status === 'REMEDIATED') {
      await this.prisma.qaipFinding.update({ where: { id: action.findingId }, data: { status: 'OPEN' } });
    }

    if (dto.status === 'DONE') await this.remediarSiProcede(action.findingId);

    return updated;
  }

  /** NIGC 1: sin causa raíz y sin evidencia de cada acción, la deficiencia no se da por remediada. */
  private async puedeRemediarse(findingId: string): Promise<boolean> {
    const causas = await this.prisma.qaipRootCause.count({ where: { findingId } });
    const acciones = await this.prisma.qaipRemediationAction.findMany({ where: { findingId } });
    return causas > 0 && acciones.length > 0 && acciones.every(a => a.status === 'DONE' && !!a.closureEvidence?.trim());
  }

  private async remediarSiProcede(findingId: string): Promise<void> {
    if (!(await this.puedeRemediarse(findingId))) return;
    await this.prisma.qaipFinding.updateMany({ where: { id: findingId, status: 'OPEN' }, data: { status: 'REMEDIATED' } });
  }
}
