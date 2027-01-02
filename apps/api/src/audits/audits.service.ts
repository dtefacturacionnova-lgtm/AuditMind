import { notifyUsers } from '../common/utils/notify.util';
import {
  Injectable, NotFoundException, ForbiddenException, BadRequestException, ConflictException, Logger, Optional } from '@nestjs/common';
import { assertInOrg, assertAllInOrg } from '../common/utils/tenant.util';
import { cancelEngagementInTx } from '../portfolio/engagement-cancel.util';
import { ROLE_HIERARCHY } from '../common/guards/roles.guard';
import { resolveCostRate } from '../timesheet/frozen-rates';
import {
  assertAuditVisible, assertInvestigationAccess, INVESTIGATION_SELECT, seesAllInvestigations, visibleAuditWhere,
} from '../common/utils/investigation-scope.util';
import { countByStatus } from '../common/utils/list-search.util';
import { PrismaService } from '../prisma/prisma.service';
import { StorageUsageService } from '../billing/storage-usage.service';
import { CreateAuditDto } from './dto/create-audit.dto';
import { IssueReportDto } from './dto/issue-report.dto';
import { todayInSalvador } from '../timesheet/hours-close.calendar';
import { toCents } from './visits/visit-rules';
import { UpdateAuditDto, UpdateAuditStatusDto } from './dto/update-audit.dto';
import { UpdateTeamMemberRateDto } from './dto/team-rate.dto';
import { AddTeamMemberDto, UpdateTeamMemberDto } from './dto/team.dto';
import { AuthUser } from '../auth/jwt.strategy';
import { AuditStatus, AuditType, Prisma, ScaffoldStatus, UserRole } from '@prisma/client';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { AuditIndexService } from './audit-index.service';
import { AiService } from '../ai/ai.service';
import { AuditFoldersService } from '../audit-folders/audit-folders.service';
import { mergeStatusCounts, PBC_LEGACY_EMPTY_PACKAGE } from '../common/utils/pbc-counts.util';
import { assertEqrCompleted, EQR_CLOSE_MESSAGE } from '../qaip/eqr-gate';
import { runExpedienteScaffold, SCAFFOLD_STALE_MS } from './expediente-scaffold';

/** Tipos de la línea de Auditoría Externa: son los que pasan por la compuerta EQR al cerrarse (la Interna conserva su comportamiento). */
const EXTERNAL_AUDIT_TYPES: ReadonlySet<AuditType> = new Set([AuditType.EXTERNAL, AuditType.FINANCIAL, AuditType.EXTERNAL_FINANCIAL]);
const AUDIT_RISK_TARGET = 0.05;
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const BENFORD_LABEL: Record<string, string> = {
  CLOSE: 'Muy cercano a Benford', ACCEPTABLE: 'Aceptable', SUSPECT: 'Desviación moderada', NON_CONFORMING: 'Desviación alta',
  INSUFFICIENT_SAMPLE: 'Muestra insuficiente (orientativo)',
};

@Injectable()
export class AuditsService {
  private readonly logger = new Logger(AuditsService.name);
  private readonly supabaseAdmin: SupabaseClient;

  constructor(
    private prisma: PrismaService,
    private readonly auditIndex: AuditIndexService,
    private readonly aiService: AiService,
    private readonly auditFolders: AuditFoldersService,
    // Opcional: sin él (pruebas que construyen el servicio a mano) no se verifica la cuota del plan.
    @Optional() private readonly storageQuota?: StorageUsageService,
  ) {
    this.supabaseAdmin = createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    );
  }

  private computeMateriality(base: number, pct: number) {
    const mg = (base * pct) / 100;
    return {
      materiality: mg,
      materialityExecution: mg * 0.75,
      materialityAccumulation: mg * 0.50,
      materialityBaseAmount: base,
    };
  }

  private computeAuditRisk(inherentRisk: number, controlRisk: number) {
    const detectionRisk = AUDIT_RISK_TARGET / (inherentRisk * controlRisk);
    return {
      inherentRisk,
      controlRisk,
      detectionRisk: Math.min(detectionRisk, 1),
      auditRisk: inherentRisk * controlRisk * Math.min(detectionRisk, 1),
    };
  }

  private assertPeriodOrder(start?: Date | string | null, end?: Date | string | null) {
    if (start && end && new Date(end) < new Date(start)) {
      throw new BadRequestException('El período examinado termina antes de empezar.');
    }
  }

  async create(dto: CreateAuditDto, user: AuthUser) {
    this.assertPeriodOrder(dto.auditPeriodStart, dto.auditPeriodEnd);
    const unit = await this.prisma.auditEntity.findFirst({
      where: { id: dto.auditableUnitId, organizationId: user.organizationId },
    });
    if (!unit) throw new NotFoundException('Unidad auditable no encontrada');
    // Plantilla y equipo deben ser de la propia organización (auditoría de
    // seguridad 2026-10-18): antes se podía instanciar la plantilla privada de
    // otra organización o meter a sus usuarios en el equipo de este encargo.
    const orgScope = { organizationId: user.organizationId };
    await assertInOrg(this.prisma.auditTemplate, dto.templateId, orgScope, 'La plantilla de auditoría');
    await assertAllInOrg(this.prisma.user, dto.teamMemberIds ?? [], orgScope, 'Miembros del equipo');

    const materialityData = dto.materiality
      ? this.computeMateriality(dto.materiality.base, dto.materiality.percentage)
      : undefined;

    const riskModelData = dto.auditRiskModel
      ? this.computeAuditRisk(dto.auditRiskModel.inherentRisk, dto.auditRiskModel.controlRisk)
      : undefined;

    const audit = await this.prisma.audit.create({
      data: {
        title:   dto.title,
        type:    dto.type,
        subtype: dto.subtype ?? null,
        auditEntityId: dto.auditableUnitId,
        organizationId: user.organizationId,
        leadAuditorId: user.id,
        startDate: dto.startDate ? new Date(dto.startDate) : undefined,
        endDate: dto.endDate ? new Date(dto.endDate) : undefined,
        auditPeriodStart: dto.auditPeriodStart ? new Date(dto.auditPeriodStart) : undefined,
        auditPeriodEnd: dto.auditPeriodEnd ? new Date(dto.auditPeriodEnd) : undefined,
        estimatedHours: dto.plannedHours ?? 0,
        scope: dto.scope,
        objectives: dto.objectives,
        isInvestigationMode: dto.isInvestigationMode ?? false,
        templateId: dto.templateId ?? null,
        originType: dto.originType,
        requestedByName: dto.requestedByName ?? null,
        requestedByRole: dto.requestedByRole ?? null,
        requestDate:     dto.requestDate ? new Date(dto.requestDate) : null,
        requestReason:   dto.requestReason ?? null,
        requestAntecedents: dto.requestAntecedents ?? null,
        ...( materialityData && {
          materiality: materialityData.materiality,
          materialityExecution: materialityData.materialityExecution,
          materialityAccumulation: materialityData.materialityAccumulation,
          materialityBase: dto.materiality?.baseDescription,
          materialityBaseAmount: materialityData.materialityBaseAmount,
        }),
        auditRiskModel: riskModelData ?? undefined,
        status: AuditStatus.PLANNING,
        // El armado del expediente corre en segundo plano: figura «armando» y termina OK o FAILED (con motivo, reintentable).
        scaffoldStatus: ScaffoldStatus.PENDING,
        scaffoldAt: new Date(),
      },
    });

    // Add team members if provided
    if (dto.teamMemberIds?.length) {
      await this.prisma.auditTeam.createMany({
        data: dto.teamMemberIds.map((userId) => ({
          auditId: audit.id,
          userId,
          role: 'AUDITOR',
        })),
        skipDuplicates: true,
      });
    }

    // Always add lead auditor to team
    await this.prisma.auditTeam.upsert({
      where: { auditId_userId: { auditId: audit.id, userId: user.id } },
      create: { auditId: audit.id, userId: user.id, role: 'LEAD' },
      update: { role: 'LEAD' },
    });

    // Auto-scaffold working papers + folder structure (fire-and-forget, sequential)
    // With a template: create papers first, then phases+folders so linkOrphanPapersToFolders can assign every paper to its folder immediately.
    // Sin plantilla solo se arman los papeles del índice por tipo. En ambos casos el resultado queda en `scaffoldStatus` (antes un fallo solo iba al log).
    void runExpedienteScaffold(
      { prisma: this.prisma, auditIndex: this.auditIndex, auditFolders: this.auditFolders },
      { auditId: audit.id, auditType: audit.type as AuditType, user, templateId: dto.templateId, scaffoldMode: dto.scaffoldMode, initFolders: !!dto.templateId },
    );

    return this.findOne(audit.id, user);
  }

  async findAll(
    user: AuthUser,
    page = 1,
    limit = 20,
    search?: string,
    status?: string,
    type?: string,
    subtype?: string,
    mine = false,
  ) {
    const skip = (page - 1) * limit;
    const base: Prisma.AuditWhereInput = {
      // `AND`: el filtro de visibilidad trae su propio `OR` y la búsqueda no debe pisarlo.
      AND: [
        visibleAuditWhere(user), // sin las auditorías en modo investigación ajenas a su equipo
        ...(search ? [{ OR: [{ title: { contains: search, mode: 'insensitive' as const } }] }] : []),
        ...(mine ? [{ OR: [{ leadAuditorId: user.id }, { team: { some: { userId: user.id } } }] }] : []),
      ],
      ...(type    && { type:    type    as any }),
      ...(subtype && { subtype }),
    };
    const where: Prisma.AuditWhereInput = { ...base, ...(status && { status: status as AuditStatus }) };

    const [audits, total, byStatus] = await Promise.all([
      this.prisma.audit.findMany({
        where,
        skip,
        take: limit,
        orderBy: { updatedAt: 'desc' },
        include: {
          auditEntity: { select: { id: true, name: true, category: true } },
          team: {
            where: { role: 'LEAD' },
            include: { user: { select: { id: true, name: true, avatarUrl: true } } },
            take: 1,
          },
          _count: {
            select: {
              workingPapers: true,
              // Excluye hallazgos de seguimiento de informes anteriores (isRecurring)
              // para no inflar el conteo "propio" del encargo — ver AuditsService.findOne.
              findings: { where: { isRecurring: false } },
              // F2, decisión D10: «cuántas solicitudes» cuenta PAQUETES (cada fila de pbc_requests). Los ítems por estado salen en getProgress (`pbcItemStats`).
              pbcRequests: true,
            },
          },
        },
      }),
      this.prisma.audit.count({ where }),
      this.prisma.audit.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
    ]);

    return {
      data: audits,
      meta: {
        counts: countByStatus(byStatus),
        total, page, limit,
        totalPages: Math.ceil(total / limit),
        hasNext: page * limit < total,
        hasPrev: page > 1,
      },
    };
  }

  async findOne(id: string, user: AuthUser) {
    const audit = await this.prisma.audit.findFirst({
      where: { id, organizationId: user.organizationId },
      include: {
        auditEntity: true,
        team: {
          include: { user: { select: { id: true, name: true, role: true, avatarUrl: true } } },
        },
        template: { select: { id: true, name: true } },
        _count: {
          select: {
            workingPapers: true,
            // "Hallazgos" del dashboard = solo los propios del encargo. Los de
            // seguimiento de informes anteriores (isRecurring, ej. un PT-HALL
            // "Reabierto") se cuentan aparte en recurringFindingsCount, para no
            // inflar el total con hallazgos que ya deberían existir en el Finding
            // del encargo ANTERIOR donde se identificaron originalmente.
            findings: { where: { isRecurring: false } },
            pbcRequests: true, // D10: número de solicitudes = PAQUETES (ver el comentario de findAll); los ítems por estado: getProgress.pbcItemStats
            externalConfirmations: true,
          },
        },
      },
    });
    if (!audit) throw new NotFoundException('Auditoría no encontrada');

    const recurringFindingsCount = await this.prisma.finding.count({
      where: { auditId: id, isRecurring: true },
    });

    // Investigation mode: restrict to team members + CAE+
    if (audit.isInvestigationMode) {
      const isTeamMember = audit.team.some((m) => m.userId === user.id);
      const privilegedRoles: string[] = [UserRole.CAE, UserRole.ADMIN, UserRole.SUPER_ADMIN];
      const isPrivileged = privilegedRoles.includes(user.role);
      if (!isTeamMember && !isPrivileged) {
        throw new ForbiddenException('Acceso restringido — modo investigación');
      }
    }

    return { ...audit, recurringFindingsCount };
  }

  async update(id: string, dto: UpdateAuditDto, user: AuthUser) {
    const current = await this.findOne(id, user);
    // Modo investigación (2026-10-25): activarlo o apagarlo en una auditoría que ya existe lo decide la dirección. Si un gerente
    // del equipo pudiera apagarlo, la investigación quedaría a la vista de toda la organización; si pudiera encenderlo, podría
    // esconder una auditoría a sus colegas. Reenviar el valor que ya tiene no cuenta como cambio. Al CREAR sí puede marcarla
    // quien la crea (queda más restringida, y el CAE la sigue viendo).
    if (dto.isInvestigationMode !== undefined && dto.isInvestigationMode !== current.isInvestigationMode && !seesAllInvestigations(user)) {
      throw new ForbiddenException('Solo CAE, ADMIN o SUPER_ADMIN pueden activar o desactivar el modo investigación de una auditoría existente.');
    }

    this.assertPeriodOrder(dto.auditPeriodStart ?? current.auditPeriodStart, dto.auditPeriodEnd ?? current.auditPeriodEnd);

    const materialityData = dto.materiality
      ? this.computeMateriality(dto.materiality.base, dto.materiality.percentage)
      : undefined;

    const riskModelData = dto.auditRiskModel
      ? this.computeAuditRisk(dto.auditRiskModel.inherentRisk, dto.auditRiskModel.controlRisk)
      : undefined;

    return this.prisma.audit.update({
      where: { id },
      data: {
        title:              dto.title,
        subtype:            dto.subtype,
        scope:              dto.scope,
        objectives:         dto.objectives,
        estimatedHours:     dto.plannedHours,
        isInvestigationMode: dto.isInvestigationMode,
        ...(dto.startDate && { startDate: new Date(dto.startDate) }),
        ...(dto.endDate && { endDate: new Date(dto.endDate) }),
        ...(dto.auditPeriodStart && { auditPeriodStart: new Date(dto.auditPeriodStart) }),
        ...(dto.auditPeriodEnd && { auditPeriodEnd: new Date(dto.auditPeriodEnd) }),
        ...(materialityData && {
          materiality: materialityData.materiality,
          materialityExecution: materialityData.materialityExecution,
          materialityAccumulation: materialityData.materialityAccumulation,
          materialityBase: dto.materiality?.baseDescription,
          materialityBaseAmount: materialityData.materialityBaseAmount,
        }),
        ...(riskModelData && { auditRiskModel: riskModelData }),
      },
    });
  }

  /** Emite el informe: fija su fecha y la calificación. Sin esto el informe dice «Sin emitir». */
  async issueReport(id: string, dto: IssueReportDto, user: AuthUser) {
    await this.findOne(id, user);
    const day = dto.issuanceDate.slice(0, 10);
    if (day > todayInSalvador()) throw new BadRequestException('La fecha de emisión no puede ser futura.');
    return this.prisma.audit.update({
      where: { id },
      data: {
        reportIssuanceDate: new Date(`${day}T00:00:00.000Z`),
        ...(dto.opinion && { auditOpinion: dto.opinion }),
      },
      select: { id: true, reportIssuanceDate: true, auditOpinion: true },
    });
  }

  async updateStatus(id: string, dto: UpdateAuditStatusDto, user: AuthUser) {
    const audit = await this.findOne(id, user);

    const allowedTransitions: Partial<Record<AuditStatus, AuditStatus[]>> = {
      [AuditStatus.PLANNING]:   [AuditStatus.IN_PROGRESS, AuditStatus.CANCELLED],
      [AuditStatus.IN_PROGRESS]:[AuditStatus.REVIEW, AuditStatus.CANCELLED],
      [AuditStatus.REVIEW]:     [AuditStatus.CLOSED, AuditStatus.IN_PROGRESS],
      [AuditStatus.CLOSED]:     [AuditStatus.REVIEW], // reapertura: gerente o superior (ruta), con motivo
    };

    const allowed = allowedTransitions[audit.status as AuditStatus] ?? [];
    if (!allowed.includes(dto.status)) {
      throw new BadRequestException(
        `Transición no permitida: ${audit.status} → ${dto.status}`,
      );
    }

    // Reabrir desbloquea papeles, hallazgos y evidencias: queda registrado quién lo hizo y por qué.
    if (audit.status === AuditStatus.CLOSED) {
      const reason = dto.comment?.trim() ?? '';
      if (reason.length < 10) throw new BadRequestException('Para reabrir una auditoría cerrada indique el motivo (al menos 10 caracteres).');
      return this.prisma.$transaction(async (tx) => {
        await tx.auditReopening.create({ data: { organizationId: user.organizationId, auditId: id, reason, reopenedById: user.id } });
        return tx.audit.update({ where: { id }, data: { status: dto.status } });
      });
    }

    // Cerrar el encargo exige la Revisión de Calidad del Encargo (EQR, NIGC 2) completada cuando fue marcada como requerida: es la misma
    // compuerta de la firma del informe final y antes se podía rodear cerrando por aquí. Solo auditorías externas; la Interna no cambia.
    if (dto.status === AuditStatus.CLOSED && EXTERNAL_AUDIT_TYPES.has(audit.type as AuditType)) {
      await assertEqrCompleted(this.prisma, { id, requiresEqr: audit.requiresEqr }, EQR_CLOSE_MESSAGE);
    }

    // Cancelar la auditoría de un encargo (Cartera) cancela también el encargo; antes quedaba «Aprobado» con una auditoría
    // muerta y ese cliente no podía volver a tener su ejercicio. Si el encargo ya tiene facturas vigentes, no se cancela.
    if (dto.status === AuditStatus.CANCELLED) {
      return this.prisma.$transaction(async (tx) => {
        const engagement = await tx.engagement.findUnique({ where: { auditId: id }, select: { id: true } });
        if (engagement) await cancelEngagementInTx(tx, engagement.id, user, { viaAudit: true });
        return tx.audit.update({ where: { id }, data: { status: dto.status } });
      });
    }

    return this.prisma.audit.update({
      where: { id },
      data: { status: dto.status },
    });
  }

  async findReopenings(id: string, user: AuthUser) {
    await this.findOne(id, user);
    const filas = await this.prisma.auditReopening.findMany({
      where: { auditId: id, organizationId: user.organizationId },
      orderBy: { createdAt: 'desc' },
    });
    const personas = await this.prisma.user.findMany({
      where: { id: { in: filas.map(f => f.reopenedById) }, organizationId: user.organizationId },
      select: { id: true, name: true },
    });
    const nombres = new Map(personas.map(p => [p.id, p.name]));
    return filas.map(f => ({ id: f.id, reason: f.reason, createdAt: f.createdAt, reopenedBy: nombres.get(f.reopenedById) ?? '—' }));
  }

  // ─── Reintentar el armado del expediente ────────────────────────────────────────
  /**
   * Vuelve a armar papeles y carpetas de una auditoría cuyo armado FALLÓ (o quedó «armando» hace más de 10 min: el proceso se cayó). Es seguro repetirlo:
   * `scaffold` salta los papeles que ya existen y las carpetas se crean una sola vez. El reclamo es atómico (`updateMany` con el estado esperado): de dos
   * clics simultáneos gana uno y el otro recibe 409. Espera a que termine y devuelve el estado final.
   */
  async retryScaffold(id: string, user: AuthUser) {
    const audit = await this.findOne(id, user);
    const stale = new Date(Date.now() - SCAFFOLD_STALE_MS);
    const claimed = await this.prisma.audit.updateMany({
      where: {
        id, organizationId: user.organizationId,
        OR: [{ scaffoldStatus: ScaffoldStatus.FAILED }, { scaffoldStatus: ScaffoldStatus.PENDING, scaffoldAt: { lt: stale } }],
      },
      data: { scaffoldStatus: ScaffoldStatus.PENDING, scaffoldError: null, scaffoldAt: new Date() },
    });
    if (claimed.count !== 1) {
      if (audit.scaffoldStatus === ScaffoldStatus.PENDING) throw new ConflictException('El expediente se está armando ahora mismo: espere a que termine.');
      throw new BadRequestException('El expediente de esta auditoría ya está armado: no hay nada que reintentar.');
    }
    const result = await runExpedienteScaffold(
      { prisma: this.prisma, auditIndex: this.auditIndex, auditFolders: this.auditFolders },
      { auditId: id, auditType: audit.type as AuditType, user, templateId: audit.templateId, initFolders: !!audit.templateId },
    );
    return { auditId: id, scaffoldStatus: result.status, scaffoldError: result.error };
  }

  // ─── F6.1 Roll-forward ───────────────────────────────────────────────────────
  async rollForward(
    id: string,
    dto: {
      title: string;
      startDate?: string;
      endDate?: string;
      carryOpenFindings?: boolean;
    },
    user: AuthUser,
  ) {
    const source = await this.findOne(id, user);

    // Create new audit copying key attributes
    const newAudit = await this.prisma.audit.create({
      data: {
        title:              dto.title,
        type:               source.type,
        subtype:            (source as any).subtype ?? null,
        auditEntityId:      source.auditEntityId ?? undefined,
        organizationId:     user.organizationId,
        leadAuditorId:      user.id,
        startDate:          dto.startDate ? new Date(dto.startDate) : null,
        endDate:            dto.endDate   ? new Date(dto.endDate)   : null,
        estimatedHours:     source.estimatedHours ?? 0,
        scope:              source.scope ?? null,
        objectives:         source.objectives ?? null,
        materiality:        source.materiality ?? null,
        materialityExecution:    source.materialityExecution ?? null,
        materialityAccumulation: source.materialityAccumulation ?? null,
        materialityBase:    source.materialityBase ?? null,
        materialityBaseAmount:   source.materialityBaseAmount ?? null,
        // Modo investigación (2026-10-25): la auditoría del año siguiente de una investigación sigue siendo una investigación.
        // Antes nacía como una auditoría normal y, con carryOpenFindings, copiaba los hallazgos a la vista de toda la organización.
        isInvestigationMode: source.isInvestigationMode,
        status:             AuditStatus.PLANNING,
      },
    });

    // Add lead auditor to team
    await this.prisma.auditTeam.upsert({
      where:  { auditId_userId: { auditId: newAudit.id, userId: user.id } },
      create: { auditId: newAudit.id, userId: user.id, role: 'LEAD' },
      update: { role: 'LEAD' },
    });

    // ...y conserva el mismo equipo (quien ya la veía sigue viéndola; el resto, no).
    if (source.isInvestigationMode) {
      const previousTeam = await this.prisma.auditTeam.findMany({ where: { auditId: id }, select: { userId: true } });
      await this.prisma.auditTeam.createMany({
        data: previousTeam.filter((m) => m.userId !== user.id).map((m) => ({ auditId: newAudit.id, userId: m.userId, role: 'AUDITOR' as const })),
        skipDuplicates: true,
      });
    }

    // Copy working paper structure (shell only — no content, reset status)
    const sourcePapers = await this.prisma.workingPaper.findMany({
      where: { auditId: id },
      orderBy: [{ indexSection: 'asc' }, { code: 'asc' }],
    });

    for (const wp of sourcePapers) {
      await this.prisma.workingPaper.create({
        data: {
          auditId:      newAudit.id,
          code:         wp.code,
          indexSection: wp.indexSection,
          title:        wp.title,
          type:         wp.type,
          wpKind:       wp.wpKind,
          paperCode:    wp.paperCode ?? null,
          preparedById: user.id,
          content:      {} as any,
          tickMarks:    [] as any,
          crossReferences: [] as any,
          status:       'IN_PROGRESS' as any,
          version:      1,
          carryForward: true,  // marks these as rolled-forward
          notesToReviewer: `Roll-forward desde auditoría anterior (${source.title})`,
        },
      });
    }

    // Optionally carry open/in-progress findings (antes la lista traía 'REOPENED', que no es un estado de hallazgo: Prisma rechazaba la consulta
    // y el traspaso de hallazgos abiertos nunca funcionó).
    if (dto.carryOpenFindings) {
      const openFindings = await this.prisma.finding.findMany({
        where: { auditId: id, status: { in: ['DRAFT', 'IN_REVIEW', 'APPROVED', 'IN_PROGRESS', 'OVERDUE'] as any } },
      });
      for (const f of openFindings) {
        await this.prisma.finding.create({
          data: {
            auditId:        newAudit.id,
            organizationId: user.organizationId,
            title:          `[CF] ${f.title}`,
            severity:       f.severity,
            status:         'DRAFT' as any,
            condition:      f.condition || '(Carry-forward — completar)',
            criteria:       f.criteria  || '(Carry-forward — completar)',
            cause:          f.cause     || '(Carry-forward — completar)',
            effect:         f.effect    || '(Carry-forward — completar)',
            risk:           f.risk      || '(Carry-forward — completar)',
            recommendation: f.recommendation || '(Carry-forward — completar)',
            isRecurring:    true,
            previousFindingId: f.id,
          },
        });
      }
    }

    return this.findOne(newAudit.id, user);
  }

  // ─── F6.7 Trial Balance ──────────────────────────────────────────────────────

  async importTrialBalance(
    auditId: string,
    dto: {
      filename: string;
      periodLabel: string;
      accounts: Array<{ code: string; name: string; debit: number; credit: number; balance: number }>;
    },
    user: AuthUser,
  ) {
    await this.findOne(auditId, user); // validates access + org

    const totalDebit  = dto.accounts.reduce((s, a) => s + (a.debit  ?? 0), 0);
    const totalCredit = dto.accounts.reduce((s, a) => s + (a.credit ?? 0), 0);
    // En centavos enteros: con decimales de punto flotante, 1000.01 − 1000 da 0.00999… y un centavo de diferencia se daba por cuadrado.
    const isBalanced  = toCents(totalDebit) === toCents(totalCredit);

    return this.prisma.trialBalance.create({
      data: {
        auditId,
        orgId:       user.organizationId,
        filename:    dto.filename,
        periodLabel: dto.periodLabel,
        accounts:    dto.accounts as any,
        totalDebit,
        totalCredit,
        isBalanced,
        importedById: user.id,
      },
    });
  }

  async listTrialBalances(auditId: string, user: AuthUser) {
    await this.findOne(auditId, user);
    return this.prisma.trialBalance.findMany({
      where:   { auditId },
      orderBy: { importedAt: 'desc' },
      select: {
        id: true, filename: true, periodLabel: true, importedAt: true,
        totalDebit: true, totalCredit: true, isBalanced: true,
        _count: { select: { paperLinks: true } },
      },
    });
  }

  async getTrialBalance(tbId: string, user: AuthUser) {
    const tb = await this.prisma.trialBalance.findUnique({
      where: { id: tbId },
      include: {
        paperLinks: {
          include: {
            paper: { select: { id: true, code: true, title: true, indexSection: true } },
          },
        },
      },
    });
    if (!tb) throw new NotFoundException('Balance no encontrado');
    if (tb.orgId !== user.organizationId) throw new ForbiddenException();
    await assertAuditVisible(this.prisma, tb.auditId, user); // modo investigación
    return tb;
  }

  async linkTrialBalanceToPaper(
    tbId: string,
    paperId: string,
    accountCodes: string[],
    note: string | undefined,
    user: AuthUser,
  ) {
    const tb = await this.prisma.trialBalance.findUnique({ where: { id: tbId } });
    if (!tb) throw new NotFoundException('Balance no encontrado');
    if (tb.orgId !== user.organizationId) throw new ForbiddenException();
    await assertAuditVisible(this.prisma, tb.auditId, user); // modo investigación
    await assertInOrg(this.prisma.workingPaper, paperId, { auditId: tb.auditId }, 'El papel de trabajo');

    return this.prisma.trialBalancePaperLink.upsert({
      where:  { trialBalanceId_paperId: { trialBalanceId: tbId, paperId } },
      create: { trialBalanceId: tbId, paperId, accountCodes, note, createdById: user.id },
      update: { accountCodes, note },
    });
  }

  async deleteTrialBalance(tbId: string, user: AuthUser) {
    const tb = await this.prisma.trialBalance.findUnique({ where: { id: tbId } });
    if (!tb) throw new NotFoundException();
    if (tb.orgId !== user.organizationId) throw new ForbiddenException();
    await assertAuditVisible(this.prisma, tb.auditId, user); // modo investigación
    await this.prisma.trialBalance.delete({ where: { id: tbId } });
    return { deleted: true };
  }

  // ─── PI.7b — Benford analysis on Trial Balance ────────────────────────────
  /**
   * Run the Benford analysis on a Trial Balance.
   * - Extracts amounts from accounts[].balance | debit | credit (whichever is non-zero)
   * - Calls ai-service /analytics/benford
   * - Persists result on TrialBalance.benfordResult
   * - If conformity is SUSPECT or NON_CONFORMING: auto-creates a Finding draft
   */
  async runBenfordOnTrialBalance(tbId: string, user: AuthUser) {
    const tb = await this.prisma.trialBalance.findUnique({ where: { id: tbId } });
    if (!tb) throw new NotFoundException('Balance no encontrado');
    if (tb.orgId !== user.organizationId) throw new ForbiddenException();
    await assertAuditVisible(this.prisma, tb.auditId, user); // modo investigación

    // Extract monetary amounts from accounts
    interface TBAccount { code: string; name: string; balance?: number | string; debit?: number | string; credit?: number | string }
    const accounts = (tb.accounts as unknown as TBAccount[]) ?? [];
    const records: Array<{ code: string; name: string; amount: number }> = [];
    const amounts: number[] = [];
    for (const acc of accounts) {
      const raw = acc.balance ?? acc.debit ?? acc.credit ?? 0;
      const n = typeof raw === 'string' ? parseFloat(raw) : Number(raw);
      if (Number.isFinite(n) && n !== 0) {
        amounts.push(Math.abs(n));
        records.push({ code: acc.code, name: acc.name, amount: n });
      }
    }

    if (amounts.length < 50) {
      throw new BadRequestException(
        `Benford requiere mínimo 50 cuentas con saldo. El balance tiene ${amounts.length}.`,
      );
    }

    // Call AI service via shared AiService
    const result = await this.aiService.runCaats('benford', { amounts, records }) as {
      total_records: number;
      valid_records: number;
      chi2_statistic: number;
      chi2_pvalue: number;
      mad: number;
      conformity: 'CLOSE' | 'ACCEPTABLE' | 'SUSPECT' | 'NON_CONFORMING' | 'INSUFFICIENT_SAMPLE';
      risk_score: number;
      digits: Array<{ digit: number; observed_pct: number; expected_pct: number; deviation_pct: number; is_anomalous: boolean }>;
      top_anomalous_amounts: Array<{ code: string; name: string; amount: number }>;
      interpretation: string;
    };

    // La prueba solo señala: el borrador de hallazgo lo crea el auditor si lo decide (createBenfordFinding).
    const now = new Date();
    const findingId = await this.linkedFindingId(tb.benfordFindingId, user.organizationId);

    await this.prisma.trialBalance.update({
      where: { id: tbId },
      data: {
        benfordResult:    result as unknown as Prisma.InputJsonValue,
        benfordRunAt:     now,
      },
    });

    return { result, findingId, runAt: now.toISOString() };
  }

  /** Crea (o actualiza, si sigue en borrador) el hallazgo del último análisis Benford, a pedido del auditor. */
  async createBenfordFinding(tbId: string, user: AuthUser) {
    const tb = await this.prisma.trialBalance.findUnique({ where: { id: tbId } });
    if (!tb) throw new NotFoundException('Balance no encontrado');
    if (tb.orgId !== user.organizationId) throw new ForbiddenException();
    await assertAuditVisible(this.prisma, tb.auditId, user); // modo investigación

    const result = tb.benfordResult as unknown as
      (Parameters<AuditsService['buildBenfordFindingPayload']>[1] & { assessment?: unknown }) | null;
    // Los resultados sin `assessment` son de antes de tratar aparte la muestra pequeña: con menos de 500 montos su clasificación no vale.
    if (result && !result.assessment && result.valid_records < 500) {
      throw new BadRequestException(
        'El análisis Benford guardado es de una versión anterior y usó menos de 500 montos. Vuelva a ejecutarlo antes de crear un hallazgo.',
      );
    }
    if (!result || (result.conformity !== 'SUSPECT' && result.conformity !== 'NON_CONFORMING')) {
      throw new BadRequestException('El último análisis Benford no señala desviaciones que justifiquen un hallazgo.');
    }

    const existing = tb.benfordFindingId
      ? await this.prisma.finding.findFirst({ where: { id: tb.benfordFindingId, organizationId: user.organizationId } })
      : null;
    if (existing && existing.status !== 'DRAFT') return { findingId: existing.id };

    const data = this.buildBenfordFindingPayload(tb, result, user.organizationId);
    const finding = existing
      ? await this.prisma.finding.update({ where: { id: existing.id }, data })
      : await this.prisma.finding.create({ data: { auditId: tb.auditId, organizationId: user.organizationId, ...data } });
    await this.prisma.trialBalance.update({ where: { id: tbId }, data: { benfordFindingId: finding.id } });
    return { findingId: finding.id };
  }

  // ─── PI.7d — Orchestrator: run all available AI tests on an audit ────────
  /**
   * Iterates all data sources of the audit and runs every applicable AI test,
   * persisting a consolidated report on Audit.lastAiTestSummary.
   *
   * Tests currently orchestrated:
   *   - BENFORD on every Trial Balance with ≥50 accounts (PI.7b)
   *   - COSO assessment on the first paperCode=PT-COSO paper if present (PI.7c)
   *
   * Each test is best-effort: failures are caught per-test so a single error
   * does NOT block the rest. Returns the same summary that gets persisted.
   */
  async runAiTests(auditId: string, user: AuthUser) {
    const audit = await this.findOne(auditId, user);

    const ranAt = new Date();
    const startMs = Date.now();
    const tests: Array<{
      kind:     'BENFORD' | 'COSO';
      target:   string;            // tbId or paperId
      label:    string;            // human-readable target
      status:   'SUCCESS' | 'FAILED' | 'SKIPPED';
      message:  string;
      findingId?: string | null;
      meta?:    Record<string, unknown>;
    }> = [];
    const findingIds: string[] = [];

    // ── BENFORD on each Trial Balance ─────────────────────────────────────
    const tbs = await this.prisma.trialBalance.findMany({
      where:   { auditId },
      select:  { id: true, filename: true, periodLabel: true, accounts: true },
      orderBy: { importedAt: 'desc' },
    });

    for (const tb of tbs) {
      const accountsCount = Array.isArray(tb.accounts) ? (tb.accounts as unknown[]).length : 0;
      const label = `${tb.filename} (${tb.periodLabel})`;

      if (accountsCount < 50) {
        tests.push({
          kind: 'BENFORD', target: tb.id, label, status: 'SKIPPED',
          message: `Saltado: ${accountsCount} cuentas (mínimo 50 para Benford)`,
        });
        continue;
      }

      try {
        const res = await this.runBenfordOnTrialBalance(tb.id, user);
        tests.push({
          kind: 'BENFORD', target: tb.id, label, status: 'SUCCESS',
          message: `${BENFORD_LABEL[res.result.conformity] ?? res.result.conformity} · score ${res.result.risk_score}/100 · revisa el resultado antes de crear un hallazgo`,
          findingId: res.findingId,
          meta: {
            conformity: res.result.conformity,
            riskScore:  res.result.risk_score,
            mad:        res.result.mad,
          },
        });
      } catch (e) {
        tests.push({
          kind: 'BENFORD', target: tb.id, label, status: 'FAILED',
          message: (e as Error).message?.slice(0, 200) ?? 'Error desconocido',
        });
      }
    }

    // ── COSO on first COSO paper ──────────────────────────────────────────
    const cosoPaper = await this.prisma.workingPaper.findFirst({
      where: {
        auditId,
        OR: [
          { paperCode: 'PT-COSO' },
          { code: { startsWith: 'A-06' } },
          { title: { contains: 'COSO', mode: 'insensitive' } },
        ],
      },
      select: { id: true, code: true, title: true },
      orderBy: { createdAt: 'asc' },
    });

    if (cosoPaper) {
      const label = `${cosoPaper.code} — ${cosoPaper.title}`;
      try {
        const res = await this.aiService.cosoAssess({
          auditTitle: audit.title,
          auditType:  audit.type,
          scope:      audit.scope ?? undefined,
          entityContext:     await this.summarizePeerPaper(auditId, 'PT-A1'),
          riskAssessment:    await this.summarizePeerPaper(auditId, 'PT-A2'),
          controlEvaluation: await this.summarizePeerPaper(auditId, 'PT-A3'),
          currentCosoNotes:  await this.summarizePeerPaper(auditId, undefined, cosoPaper.id),
          findingsSummary:   await this.summarizeFindings(auditId),
        }) as {
          assessment: { overallScore: number; overallMaturity: string };
          model: string; tokens_used: number;
        };
        tests.push({
          kind: 'COSO', target: cosoPaper.id, label, status: 'SUCCESS',
          message: `${res.assessment.overallMaturity} · score ${res.assessment.overallScore}/100`,
          meta: {
            overallScore:    res.assessment.overallScore,
            overallMaturity: res.assessment.overallMaturity,
            model:           res.model,
            tokensUsed:      res.tokens_used,
          },
        });
      } catch (e) {
        tests.push({
          kind: 'COSO', target: cosoPaper.id, label, status: 'FAILED',
          message: (e as Error).message?.slice(0, 200) ?? 'Error desconocido',
        });
      }
    } else {
      tests.push({
        kind: 'COSO', target: '', label: 'PT-COSO no encontrado', status: 'SKIPPED',
        message: 'No hay papel COSO (A-06 / PT-COSO) en el expediente',
      });
    }

    // ── Build summary ─────────────────────────────────────────────────────
    const durationMs = Date.now() - startMs;
    const summary = {
      ranAt:        ranAt.toISOString(),
      durationMs,
      ranById:      user.id,
      tests,
      findingIds,
      counts: {
        total:     tests.length,
        success:   tests.filter(t => t.status === 'SUCCESS').length,
        failed:    tests.filter(t => t.status === 'FAILED').length,
        skipped:   tests.filter(t => t.status === 'SKIPPED').length,
        findingsCreated: findingIds.length,
      },
    };

    await this.prisma.audit.update({
      where: { id: auditId },
      data: {
        lastAiTestRunAt:   ranAt,
        lastAiTestSummary: summary as unknown as Prisma.InputJsonValue,
      },
    });

    return summary;
  }

  async getAiTestsReport(auditId: string, user: AuthUser) {
    const audit = await this.findOne(auditId, user);
    return {
      ranAt:   audit.lastAiTestRunAt?.toISOString() ?? null,
      summary: audit.lastAiTestSummary,
    };
  }

  private async summarizePeerPaper(
    auditId: string,
    paperCode?: string,
    paperId?: string,
  ): Promise<string> {
    const wp = await this.prisma.workingPaper.findFirst({
      where:  paperId ? { id: paperId } : { auditId, paperCode },
      include: { sections: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!wp) return '';
    const sectionsText = wp.sections
      .filter(s => s.value != null && String(s.value).trim().length > 0)
      .slice(0, 10)
      .map(s => `  • ${s.label}: ${String(s.value).slice(0, 350)}`)
      .join('\n');
    return [
      `Papel: ${wp.code} — ${wp.title}`,
      wp.narrative ? `Narrativa: ${wp.narrative.slice(0, 500)}` : '',
      sectionsText ? `Secciones:\n${sectionsText}` : '',
    ].filter(Boolean).join('\n');
  }

  private async summarizeFindings(auditId: string): Promise<string> {
    const findings = await this.prisma.finding.findMany({
      where:   { auditId },
      orderBy: { createdAt: 'desc' },
      take:    10,
      select:  { title: true, severity: true, condition: true, status: true },
    });
    if (findings.length === 0) return '';
    return findings
      .map(f => `[${f.severity}] ${f.title} (${f.status}) — ${f.condition.slice(0, 200)}`)
      .join('\n');
  }

  async getBenfordResult(tbId: string, user: AuthUser) {
    const tb = await this.prisma.trialBalance.findUnique({
      where: { id: tbId },
      select: { orgId: true, auditId: true, benfordResult: true, benfordRunAt: true, benfordFindingId: true },
    });
    if (!tb) throw new NotFoundException('Balance no encontrado');
    if (tb.orgId !== user.organizationId) throw new ForbiddenException();
    await assertAuditVisible(this.prisma, tb.auditId, user);
    return {
      result:    tb.benfordResult,
      runAt:     tb.benfordRunAt?.toISOString() ?? null,
      findingId: await this.linkedFindingId(tb.benfordFindingId, user.organizationId),
    };
  }

  /** El hallazgo vinculado solo si todavía existe en la organización: si lo borraron, el auditor puede crear otro. */
  private async linkedFindingId(findingId: string | null, organizationId: string): Promise<string | null> {
    if (!findingId) return null;
    const finding = await this.prisma.finding.findFirst({ where: { id: findingId, organizationId }, select: { id: true } });
    return finding?.id ?? null;
  }

  private buildBenfordFindingPayload(
    tb: { id: string; periodLabel: string; filename: string; auditId: string },
    result: {
      conformity: string;
      risk_score: number;
      mad: number;
      chi2_pvalue: number;
      valid_records: number;
      interpretation: string;
      top_anomalous_amounts: Array<{ code: string; name: string; amount: number }>;
    },
    _organizationId: string,
  ): Omit<Prisma.FindingUncheckedCreateInput, 'auditId' | 'organizationId'> {
    const topAcc = result.top_anomalous_amounts.slice(0, 5)
      .map(a => `  - ${a.code} ${a.name}: ${Number(a.amount).toLocaleString('es-SV')}`)
      .join('\n');

    return {
      title:          `Análisis Benford — ${tb.periodLabel}: distribución del primer dígito por revisar`,
      condition:      `Los saldos del balance "${tb.filename}" (período ${tb.periodLabel}) se apartan de la distribución teórica del primer dígito (Ley de Benford).\n\nMétricas:\n- Conformidad (escala Nigrini): ${result.conformity}\n- MAD: ${result.mad}\n- p-valor Chi²: ${result.chi2_pvalue}\n- Cuentas analizadas: ${result.valid_records}\n\nCuentas a examinar:\n${topAcc}`,
      criteria:       'Ley de Benford usada como procedimiento analítico (NIA 520 y NIA 240): una desviación señala cuentas a examinar; por sí sola no prueba errores ni fraude.',
      cause:          'Por determinar. Puede deberse a la naturaleza de las cuentas (importes fijos, límites de aprobación), a errores de captura o a manipulación.',
      effect:         'Por determinar según el resultado de los procedimientos sustantivos sobre las cuentas señaladas.',
      risk:           'Por evaluar después de examinar las cuentas señaladas.',
      recommendation: '1. Examinar la documentación de las cuentas señaladas.\n2. Indagar cómo se generan y aprueban esos registros.\n3. Documentar la conclusión en un papel de trabajo.',
      severity:       'MEDIUM',
      status:         'DRAFT',
      aiDraftUsed:    true,
      normativeReference: 'NIA 240 — Responsabilidades del auditor en la auditoría de estados financieros frente al fraude',
      normativeArticle:   'NIA 240 y NIA 520 (procedimientos analíticos)',
      qualityScore:   60,
    };
  }

  async getProgress(id: string, user: AuthUser) {
    const audit = await this.findOne(id, user);
    // F2, decisión D10: `pbcStats` sigue contando PAQUETES por estado (el estado del paquete se deriva de sus ítems); `pbcItemStats` (nuevo, misma
    // forma) cuenta ÍTEMS por estado: ahí viven «pendientes / atrasados / aceptados». Un paquete de formato 0 sin ítems cuenta como UN ítem con el
    // estado del paquete (mismo criterio que el listado del portal PBC), para no mostrar «0» a una solicitud real.
    const [wpStats, findingStats, pbcStats, pbcItemRows, pbcLegacyRows] = await Promise.all([
      this.prisma.workingPaper.groupBy({
        by: ['status'],
        where: { auditId: id },
        _count: { id: true },
      }),
      this.prisma.finding.groupBy({
        by: ['status'],
        where: { auditId: id },
        _count: { id: true },
      }),
      this.prisma.pbcRequest.groupBy({
        by: ['status'],
        where: { auditId: id },
        _count: { id: true },
      }),
      this.prisma.pbcItem.groupBy({
        by: ['status'],
        where: { package: { auditId: id, organizationId: user.organizationId } },
        _count: { id: true },
      }),
      this.prisma.pbcRequest.groupBy({
        by: ['status'],
        where: { auditId: id, organizationId: user.organizationId, ...PBC_LEGACY_EMPTY_PACKAGE },
        _count: { id: true },
      }),
    ]);
    const pbcItemStats = mergeStatusCounts(pbcItemRows, pbcLegacyRows);
    return { audit, wpStats, findingStats, pbcStats, pbcItemStats };
  }

  // ─── Papeles disponibles desde plantilla ─────────────────────────────────────

  async getAvailableTemplatePapers(auditId: string, user: AuthUser) {
    await assertAuditVisible(this.prisma, auditId, user);
    return this.auditIndex.getAvailableTemplatePapers(auditId, user.organizationId);
  }

  async addPaperFromTemplate(auditId: string, code: string, user: AuthUser) {
    // Verify audit belongs to org
    await this.findOne(auditId, user);
    return this.auditIndex.addPaperFromTemplate(auditId, code, user.id, user.organizationId);
  }

  // ─── Documentos de soporte — Auditorías Imprevistas ──────────────────────────

  async listRequestDocuments(auditId: string, user: AuthUser) {
    await this.findOne(auditId, user); // verifica acceso
    return this.prisma.auditRequestDocument.findMany({
      where: { auditId },
      orderBy: { createdAt: 'desc' },
      include: { uploadedBy: { select: { id: true, name: true, avatarUrl: true } } },
    });
  }

  async addRequestDocument(
    auditId: string,
    file: Express.Multer.File,
    description: string | undefined,
    user: AuthUser,
  ) {
    await this.findOne(auditId, user); // verifica acceso
    await this.storageQuota?.assertCanUpload(user.organizationId, { sizeBytes: file.size ?? file.buffer.length, mimeType: file.mimetype, filename: file.originalname });

    const safeName = file.originalname.replace(/[^\w.\-]/g, '_');
    const path = `request-docs/${auditId}/${Date.now()}_${safeName}`;

    const { error: upErr } = await this.supabaseAdmin.storage
      .from('audit-files')
      .upload(path, file.buffer, {
        contentType: file.mimetype || 'application/octet-stream',
        cacheControl: '3600',
        upsert: false,
      });
    if (upErr) throw new BadRequestException(`Error al subir archivo: ${upErr.message}`);

    const { data: urlData } = this.supabaseAdmin.storage
      .from('audit-files')
      .getPublicUrl(path);

    return this.prisma.auditRequestDocument.create({
      data: {
        auditId,
        uploadedById: user.id,
        filename:     path.split('/').pop()!,
        originalName: file.originalname,
        mimeType:     file.mimetype,
        fileSize:     file.size,
        fileUrl:      urlData.publicUrl,
        description:  description ?? null,
      },
      include: { uploadedBy: { select: { id: true, name: true, avatarUrl: true } } },
    });
  }

  async removeRequestDocument(auditId: string, docId: string, user: AuthUser) {
    await this.findOne(auditId, user);
    const doc = await this.prisma.auditRequestDocument.findFirst({
      where: { id: docId, auditId },
    });
    if (!doc) throw new NotFoundException('Documento no encontrado');

    // Intentar eliminar de Storage (no fatal si falla)
    const storagePath = `request-docs/${auditId}/${doc.filename}`;
    await this.supabaseAdmin.storage.from('audit-files').remove([storagePath]).catch(() => null);

    await this.prisma.auditRequestDocument.delete({ where: { id: docId } });
    return { removed: true };
  }

  // ─── Equipo del encargo — alta, baja y cambio de rol ───────────────────────
  // Antes de esto, AuditTeam solo se poblaba una vez al crear el encargo
  // (dto.teamMemberIds) o al aprobar un Engagement de Cartera — no existía
  // ninguna forma de agregar/quitar gente ni cambiar su rol después.

  /**
   * Quién puede cambiar quién forma parte del equipo. Sumar a alguien al equipo de una INVESTIGACIÓN es darle acceso a ella, así que ahí
   * solo lo hace el CAE (o superior) o el auditor líder de esa investigación; antes lo hacía cualquier gerente del equipo. Cada cambio
   * en una investigación deja una línea en el registro del servidor (quién, cuándo y a quién).
   */
  private async assertCanChangeTeam(auditId: string, user: AuthUser, what: string): Promise<boolean> {
    const audit = await this.prisma.audit.findFirst({
      where: { id: auditId, organizationId: user.organizationId },
      select: { isInvestigationMode: true, team: { select: { userId: true, role: true } } },
    });
    if (!audit) throw new NotFoundException('Auditoría no encontrada');
    if (!audit.isInvestigationMode) return false;
    const isLead = audit.team.some((m) => m.userId === user.id && m.role === 'LEAD');
    if (!seesAllInvestigations(user) && !isLead) {
      throw new ForbiddenException('En una investigación solo el CAE o el auditor líder de la investigación puede cambiar el equipo.');
    }
    this.logger.warn(`[Investigación ${auditId}] ${user.name} (${user.id}) ${what}`);
    return true;
  }

  async addTeamMember(auditId: string, dto: AddTeamMemberDto, user: AuthUser) {
    await this.findOne(auditId, user);
    await this.assertCanChangeTeam(auditId, user, `agregó al equipo al usuario ${dto.userId} como ${dto.role ?? 'AUDITOR'}`);

    const targetUser = await this.prisma.user.findFirst({
      where: { id: dto.userId, organizationId: user.organizationId },
      select: { id: true },
    });
    if (!targetUser) throw new NotFoundException('Usuario no encontrado en esta organización');

    const existing = await this.prisma.auditTeam.findUnique({
      where: { auditId_userId: { auditId, userId: dto.userId } },
    });
    if (existing) throw new BadRequestException('Este usuario ya es parte del equipo del encargo');

    const member = await this.prisma.auditTeam.create({
      data: { auditId, userId: dto.userId, role: dto.role ?? 'AUDITOR' },
      include: { user: { select: { id: true, name: true, role: true, avatarUrl: true } } },
    });
    await notifyUsers(this.prisma, {
      organizationId: user.organizationId, actorId: user.id, userIds: [dto.userId], type: 'AUDIT_ASSIGNED',
      title: 'Te asignaron a un encargo', body: 'Ábrelo para ver el siguiente paso.', entityType: 'audit', entityId: auditId,
    });
    return member;
  }

  /** Bloquea quitar/degradar al único LEAD del equipo — un encargo sin líder es un estado roto. */
  private async assertNotLastLead(auditId: string, memberId: string) {
    const otherLeads = await this.prisma.auditTeam.count({
      where: { auditId, role: 'LEAD', id: { not: memberId } },
    });
    if (otherLeads === 0) {
      throw new BadRequestException(
        'No se puede quitar al único Auditor Líder del encargo — asigna otro líder primero',
      );
    }
  }

  async removeTeamMember(auditId: string, memberId: string, user: AuthUser) {
    await this.findOne(auditId, user);
    await this.assertCanChangeTeam(auditId, user, `quitó del equipo al integrante ${memberId}`);
    const member = await this.prisma.auditTeam.findFirst({ where: { id: memberId, auditId } });
    if (!member) throw new NotFoundException('Miembro del equipo no encontrado en este encargo');

    if (member.role === 'LEAD') await this.assertNotLastLead(auditId, memberId);

    await this.prisma.auditTeam.delete({ where: { id: memberId } });
    return { removed: true };
  }

  async updateTeamMember(auditId: string, memberId: string, dto: UpdateTeamMemberDto, user: AuthUser) {
    await this.findOne(auditId, user);
    // Cambiar el rol (p. ej. nombrar un líder) cambia quién gobierna el equipo; las horas presupuestadas las puede ajustar cualquier gerente.
    if (dto.role !== undefined) await this.assertCanChangeTeam(auditId, user, `cambió el rol del integrante ${memberId} a ${dto.role}`);
    const member = await this.prisma.auditTeam.findFirst({ where: { id: memberId, auditId } });
    if (!member) throw new NotFoundException('Miembro del equipo no encontrado en este encargo');

    if (member.role === 'LEAD' && dto.role !== undefined && dto.role !== 'LEAD') {
      await this.assertNotLastLead(auditId, memberId);
    }

    return this.prisma.auditTeam.update({
      where: { id: memberId },
      data: {
        ...(dto.role !== undefined && { role: dto.role }),
        ...(dto.budgetedHours !== undefined && { budgetedHours: dto.budgetedHours }),
      },
      include: { user: { select: { id: true, name: true, role: true, avatarUrl: true } } },
    });
  }

  // ─── Presupuesto vs. Real ───────────────────────────────────────────────────
  /**
   * Cruza `AuditTeam.budgetedHours` (presupuesto real por persona, editable en
   * la pestaña Equipo) contra `SUM(TimeEntry.hours)` real de cada persona en
   * este encargo. Reemplaza la pestaña "Horas" anterior, que leía
   * `Audit.estimatedHours` — un total suelto nunca desglosado por persona.
   * Mismo criterio que el resto del sistema: si NADIE del equipo tiene
   * presupuesto asignado, el total no se muestra como "0" sino como
   * `null` — nunca se inventa un presupuesto que nadie definió.
   *
   * COSTOS: `costoReal`, `horasSinCostear` y `costoTotal` salen del UserCostProfile (el costo por hora de cada persona sale de su
   * salario), así que SOLO los recibe la dirección (CAE o superior), el mismo criterio de la pantalla de rentabilidad y de las
   * tarifas del equipo. Para el resto del equipo la respuesta ni los trae: con costoReal ÷ horasReales se despejaba el costo por
   * hora de cada compañero.
   */
  async getBudgetReport(auditId: string, user: AuthUser) {
    const canSeeCost = (ROLE_HIERARCHY[user.role] ?? 0) >= ROLE_HIERARCHY.CAE;
    const audit = await this.prisma.audit.findFirst({
      where: { id: auditId, organizationId: user.organizationId },
      select: { id: true, ...INVESTIGATION_SELECT },
    });
    if (!audit) throw new NotFoundException('Auditoría no encontrada');
    assertInvestigationAccess(audit, user);

    const [team, entries] = await Promise.all([
      this.prisma.auditTeam.findMany({
        where: { auditId },
        select: {
          id: true, userId: true, role: true, budgetedHours: true,
          user: { select: { id: true, name: true } },
        },
        orderBy: { assignedAt: 'asc' },
      }),
      this.prisma.timeEntry.findMany({
        where: { auditId },
        select: { userId: true, workDate: true, hours: true, closedAt: true, costRateSnapshot: true },
      }),
    ]);

    // Horas reales por persona. El costo se calcula hora por hora más abajo (el costo por hora depende del
    // UserCostProfile del año en que se trabajó, o del costo congelado si el mes ya se cerró — mismo criterio que
    // ProfitabilityService).
    const actualByUser = new Map<string, number>();
    for (const e of entries) {
      actualByUser.set(e.userId, (actualByUser.get(e.userId) ?? 0) + e.hours);
    }

    // Horas cargadas por alguien que ya no está (o nunca estuvo) en AuditTeam —
    // no se descartan, aparecen aparte para que no "desaparezcan" del reporte.
    const teamUserIds = new Set(team.map((m) => m.userId));
    const orphanUserIds = [...actualByUser.keys()].filter((id) => !teamUserIds.has(id));
    const orphanUsers = orphanUserIds.length > 0
      ? await this.prisma.user.findMany({ where: { id: { in: orphanUserIds } }, select: { id: true, name: true } })
      : [];
    const orphanNameMap = new Map(orphanUsers.map((u) => [u.id, u.name]));

    // Costo real en $ — para el criterio de Interna ("costo vs. presupuesto", sin
    // tarifas de venta) y como dato complementario para Externa. Mismo criterio
    // "nunca inventar": una persona+año sin UserCostProfile queda en costoSinCalcular,
    // nunca se asume $0.
    const allUserIds = [...new Set(entries.map((e) => e.userId))];
    const years = [...new Set(entries.map((e) => e.workDate.getUTCFullYear()))];
    const costProfiles = canSeeCost && allUserIds.length > 0 && years.length > 0
      ? await this.prisma.userCostProfile.findMany({
          where: { organizationId: user.organizationId, userId: { in: allUserIds }, year: { in: years } },
          select: { userId: true, year: true, costRatePerHour: true },
        })
      : [];
    const costRateMap = new Map(costProfiles.map((cp) => [`${cp.userId}:${cp.year}`, Number(cp.costRatePerHour)]));

    // Solo la dirección ve costos: para el resto no se calcula nada. Cada hora vale el costo congelado al cerrar su mes
    // (si ya se cerró) o el perfil vigente; sin costo, queda sin costear (nunca $0). Un perfil con costo/hora 0 (p. ej. sin horas netas de disponibilidad) sí cuesta $0: esas horas se cuentan aparte (`horasCostoCero`) para avisarlo.
    const costByUser = new Map<string, { costo: number; sinCostear: number; costoCero: number; algunoCosteado: boolean }>();
    if (canSeeCost) {
      for (const e of entries) {
        const acc = costByUser.get(e.userId) ?? { costo: 0, sinCostear: 0, costoCero: 0, algunoCosteado: false };
        const { rate } = resolveCostRate(e, costRateMap.get(`${e.userId}:${e.workDate.getUTCFullYear()}`));
        if (rate !== null) { acc.costo += e.hours * rate; acc.algunoCosteado = true; if (rate === 0) acc.costoCero += e.hours; } else { acc.sinCostear += e.hours; }
        costByUser.set(e.userId, acc);
      }
    }
    const costoPorPersona = (userId: string): { costoReal: number | null; horasSinCostear: number; horasCostoCero: number } => {
      const acc = costByUser.get(userId);
      return { costoReal: acc?.algunoCosteado ? round2(acc.costo) : null, horasSinCostear: round2(acc?.sinCostear ?? 0), horasCostoCero: round2(acc?.costoCero ?? 0) };
    };

    const porPersona = [
      ...team.map((m) => {
        const { costoReal, horasSinCostear, horasCostoCero } = costoPorPersona(m.userId);
        return {
          memberId: m.id,
          userId: m.userId,
          userName: m.user.name,
          role: m.role,
          horasPresupuestadas: m.budgetedHours ?? null,
          horasReales: round2(actualByUser.get(m.userId) ?? 0),
          ...(canSeeCost ? { costoReal, horasSinCostear, horasCostoCero } : {}),
          enEquipo: true,
        };
      }),
      ...orphanUserIds.map((id) => {
        const { costoReal, horasSinCostear, horasCostoCero } = costoPorPersona(id);
        return {
          memberId: null,
          userId: id,
          userName: orphanNameMap.get(id) ?? id,
          role: null,
          horasPresupuestadas: null,
          horasReales: round2(actualByUser.get(id) ?? 0),
          ...(canSeeCost ? { costoReal, horasSinCostear, horasCostoCero } : {}),
          enEquipo: false,
        };
      }),
    ];

    const conPresupuesto = team.filter((m) => m.budgetedHours != null);
    const totalPresupuestado = conPresupuesto.length > 0
      ? round2(conPresupuesto.reduce((sum, m) => sum + (m.budgetedHours ?? 0), 0))
      : null;
    const totalReal = round2(porPersona.reduce((sum, p) => sum + p.horasReales, 0));
    const sinPresupuesto = team.filter((m) => m.budgetedHours == null).length + orphanUserIds.length;

    const conCosto = porPersona.filter((p) => p.costoReal != null);
    const costoTotal = conCosto.length > 0 ? round2(conCosto.reduce((sum, p) => sum + (p.costoReal ?? 0), 0)) : null;

    const variacionHoras = totalPresupuestado !== null ? round2(totalReal - totalPresupuestado) : null;
    const variacionPct = totalPresupuestado !== null && totalPresupuestado !== 0
      ? round2((variacionHoras! / totalPresupuestado) * 100)
      : null;

    return {
      totalPresupuestado,
      totalReal,
      variacionHoras,
      variacionPct,
      sinPresupuesto,
      ...(canSeeCost ? { costoTotal } : {}),
      porPersona,
    };
  }

  // ─── Equipo del encargo — tarifa pactada con el cliente ────────────────────
  /**
   * Las 4 tarifas seleccionables para un miembro del equipo, resueltas contra
   * su UserCostProfile del año EN CURSO (el año en que se pacta la tarifa con
   * el cliente, no el período fiscal auditado — un encargo de un ejercicio ya
   * cerrado igual se factibiliza con la estructura de costos vigente hoy).
   * "Tarifa base (sugerida)" (type COST, el nombre del tipo no cambia) = effectiveOverrideRate ?? suggestedBillingRate del perfil
   * — la Tarifa Sugerida se trata como la base sobre la que se calculan las 3
   * tarifas de venta (ver CapacityService.computeSaleTiers).
   */
  async getTeamMemberRateOptions(auditId: string, memberId: string, user: AuthUser) {
    const audit = await this.prisma.audit.findFirst({
      where: { id: auditId, organizationId: user.organizationId },
      select: { id: true },
    });
    if (!audit) throw new NotFoundException('Auditoría no encontrada');

    const member = await this.prisma.auditTeam.findFirst({
      where: { id: memberId, auditId },
      select: { userId: true },
    });
    if (!member) throw new NotFoundException('Miembro del equipo no encontrado en este encargo');

    // En enero todavía puede no estar cargado el perfil del año: se usa el más reciente anterior y la respuesta dice de qué año es.
    const currentYear = new Date().getUTCFullYear();
    const profile = await this.prisma.userCostProfile.findFirst({
      where: { organizationId: user.organizationId, userId: member.userId, year: { lte: currentYear } },
      orderBy: { year: 'desc' },
    });
    const year = profile?.year ?? currentYear;

    const costRate = profile ? Number(profile.effectiveOverrideRate ?? profile.suggestedBillingRate) : null;
    const tierAmount = (v: Prisma.Decimal | null | undefined) => (v != null ? Number(v) : null);

    return {
      year,
      hasCostProfile: !!profile,
      options: [
        { type: 'COST' as const, label: 'Tarifa base (sugerida)', amount: costRate },
        { type: 'TIER1' as const, label: profile?.saleTier1Label ?? 'Tarifa de Venta 1', amount: tierAmount(profile?.saleTier1Amount) },
        { type: 'TIER2' as const, label: profile?.saleTier2Label ?? 'Tarifa de Venta 2', amount: tierAmount(profile?.saleTier2Amount) },
        { type: 'TIER3' as const, label: profile?.saleTier3Label ?? 'Tarifa de Venta 3', amount: tierAmount(profile?.saleTier3Amount) },
      ],
    };
  }

  /** Asigna qué tarifa se pactó con el cliente para este miembro y congela su
   *  monto en $ (`agreedRatePerHour`) — para que la rentabilidad ya calculada
   *  no se mueva si el perfil de costeo cambia después. */
  async updateTeamMemberRate(auditId: string, memberId: string, dto: UpdateTeamMemberRateDto, user: AuthUser) {
    const options = await this.getTeamMemberRateOptions(auditId, memberId, user);
    const chosen = options.options.find((o) => o.type === dto.billingRateType);
    if (!chosen || chosen.amount === null) {
      throw new BadRequestException(
        `No se puede asignar "${dto.billingRateType}" — el perfil de costeo de este usuario para ${options.year} no tiene esa tarifa configurada.`,
      );
    }

    return this.prisma.auditTeam.update({
      where: { id: memberId },
      data: { billingRateType: dto.billingRateType, agreedRatePerHour: chosen.amount },
      include: { user: { select: { id: true, name: true, role: true, avatarUrl: true } } },
    });
  }
}
