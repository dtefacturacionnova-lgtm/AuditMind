import { auditTeamIds, notifyUsers } from '../common/utils/notify.util';
import {
  Injectable, NotFoundException, ForbiddenException, UnprocessableEntityException, BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateFindingDto, UpdateFindingDto, AssignResponsibleDto, RejectFindingDto, CreateActionDto, UpdateActionDto } from './dto/create-finding.dto';
import { AuthUser } from '../auth/jwt.strategy';
import { FindingStatus, UserRole, EscalationLevel, Finding } from '@prisma/client';
import { assertInOrg } from '../common/utils/tenant.util';
import { daysLeft } from '../pbc/pbc-reminders.util';
import { acceptsActions, materialAfterAmount } from '../common/utils/finding-status.util';
import {
  assertAssigneeCanSee, assertAuditVisible, assertInvestigationAccess, INVESTIGATION_SELECT, visibleAuditWhere,
} from '../common/utils/investigation-scope.util';
import { countByStatus, searchTerm } from '../common/utils/list-search.util';

// ─── Quality Score Engine ────────────────────────────────────────────────────
function computeQualityScore(data: {
  condition?: string;
  criteria?: string;
  cause?: string;
  effect?: string;
  recommendation?: string;
  normativeReference?: string;
  effectAmount?: number | null;
}): number {
  let score = 0;

  // Completitud (25 pts)
  const condWords = (data.condition ?? '').split(/\s+/).filter(Boolean).length;
  const causeWords = (data.cause ?? '').split(/\s+/).filter(Boolean).length;
  const effectWords = (data.effect ?? '').split(/\s+/).filter(Boolean).length;
  if (condWords >= 50) score += 10;
  else if (condWords >= 20) score += 5;
  if (data.criteria && data.criteria.trim().length > 10) score += 5;
  if (causeWords >= 30) score += 5;
  else if (causeWords >= 10) score += 2;
  if (effectWords >= 30) score += 5;
  else if (effectWords >= 10) score += 2;

  // Especificidad — contiene datos concretos (25 pts)
  // En El Salvador el signo va antes: $12,500.00 · US$4,300 · 12,500 dólares.
  const hasNumbers = /(\$|USD)\s*\d|\d+([.,]\d+)*\s*(%|USD|dólares|€|días|horas|años|meses|veces)/i.test(
    `${data.condition} ${data.effect}`,
  );
  const hasDates = /\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/i.test(
    `${data.condition} ${data.effect}`,
  );
  if (hasNumbers) score += 15;
  if (hasDates) score += 10;

  // Soporte normativo (20 pts)
  if (data.normativeReference && data.normativeReference.trim().length > 2) score += 20;

  // Cuantificación económica (15 pts)
  if (data.effectAmount && data.effectAmount > 0) score += 15;

  // Accionabilidad de la recomendación (15 pts)
  const recWords = (data.recommendation ?? '').split(/\s+/).filter(Boolean).length;
  if (recWords >= 40) score += 15;
  else if (recWords >= 20) score += 8;
  else if (recWords >= 5) score += 3;

  return Math.min(100, score);
}

// ─── Severity order for sorting ──────────────────────────────────────────────
const SEVERITY_ORDER: Record<string, number> = {
  CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3, INFORMATIONAL: 4,
};

const TEXTO_APROBADO = ['title', 'severity', 'condition', 'criteria', 'cause', 'effect', 'risk', 'recommendation'] as const;

/** Estados en los que un hallazgo está en seguimiento. */
const SEGUIBLES: FindingStatus[] = [FindingStatus.APPROVED, FindingStatus.IN_PROGRESS, FindingStatus.OVERDUE];

function exigirMotivo(reason: string | undefined): string {
  const texto = reason?.trim() ?? '';
  if (texto.length < 10) throw new BadRequestException('Indique el motivo (al menos 10 caracteres).');
  return texto;
}

const PALABRAS_COMUNES = new Set(['falta', 'sobre', 'entre', 'desde', 'hasta', 'control', 'proceso', 'deficiencia', 'deficiencias', 'registro', 'registros']);

/** Dos títulos se parecen si comparten al menos dos palabras con contenido. */
export function titulosParecidos(a: string, b: string): boolean {
  const palabras = (t: string) => new Set(
    t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(w => w.length > 4 && !PALABRAS_COMUNES.has(w)),
  );
  const otras = palabras(b);
  return [...palabras(a)].filter(w => otras.has(w)).length >= 2;
}

@Injectable()
export class FindingsService {
  constructor(private prisma: PrismaService) {}

  // ─── Guards ────────────────────────────────────────────────────────────────
  /**
   * La auditoría es de la organización y, si está en modo investigación, el usuario es del equipo (o CAE/ADMIN).
   * Revisión del modo investigación (2026-10-25): antes solo se comparaba la organización y cualquier AUDITOR podía leer,
   * crear, editar, aprobar o cerrar hallazgos de una investigación ajena.
   */
  private async assertAuditAccess(auditId: string, user: AuthUser) {
    await assertAuditVisible(this.prisma, auditId, user);
  }

  private async assertFindingAccess(id: string, user: AuthUser) {
    const finding = await this.prisma.finding.findUnique({
      where: { id },
      include: { audit: { select: { id: true, organizationId: true, materiality: true, ...INVESTIGATION_SELECT } } },
    });
    if (!finding) throw new NotFoundException('Hallazgo no encontrado');
    if (finding.audit.organizationId !== user.organizationId) throw new ForbiddenException();
    assertInvestigationAccess(finding.audit, user);
    return finding;
  }

  // ─── CRUD ──────────────────────────────────────────────────────────────────
  async create(dto: CreateFindingDto, user: AuthUser) {
    await this.assertAuditAccess(dto.auditId, user);
    // El papel de trabajo debe ser de ESTE encargo (antes se aceptaba cualquier id).
    await assertInOrg(this.prisma.workingPaper, dto.workingPaperId, { auditId: dto.auditId }, 'El papel de trabajo');

    const score = computeQualityScore(dto);
    const isMaterial = dto.isMaterial ??
      (dto.effectAmount != null && dto.effectAmount > 0 ? null : null);

    const finding = await this.prisma.finding.create({
      data: {
        title: dto.title,
        severity: dto.severity,
        auditId: dto.auditId,
        workingPaperId: dto.workingPaperId ?? null,
        organizationId: user.organizationId,
        condition: dto.condition,
        criteria: dto.criteria,
        cause: dto.cause,
        effect: dto.effect,
        risk: dto.risk ?? dto.effect,
        recommendation: dto.recommendation ?? '',
        effectAmount: dto.effectAmount as any ?? null,
        isMaterial: isMaterial ?? null,
        normativeReference: dto.normativeReference ?? null,
        normativeArticle: dto.normativeArticle ?? null,
        isRecurring: dto.isRecurring ?? false,
        escalationLevel: EscalationLevel.NONE,
        qualityScore: score,
        aiDraftUsed: false,
        status: FindingStatus.DRAFT,
      },
    });

    // Auto-check materiality if audit has materiality set
    await this.autoCheckMateriality(finding.id, dto.auditId, dto.effectAmount);

    return finding;
  }

  async update(id: string, dto: UpdateFindingDto, user: AuthUser) {
    const existing = await this.assertFindingAccess(id, user);

    if (existing.status === FindingStatus.CLOSED || existing.status === FindingStatus.APPROVED) {
      throw new ForbiddenException('No se puede editar un hallazgo cerrado o aprobado');
    }
    // Al asignar responsable el hallazgo pasa a seguimiento: el texto aprobado sigue siendo el aprobado.
    const enElaboracion = existing.status === FindingStatus.DRAFT || existing.status === FindingStatus.IN_REVIEW;
    if (!enElaboracion && TEXTO_APROBADO.some(campo => dto[campo] !== undefined)) {
      throw new ForbiddenException('El texto de un hallazgo aprobado no se modifica: registre la respuesta, las acciones o una nota.');
    }

    const merged = {
      condition: dto.condition ?? existing.condition,
      criteria: dto.criteria ?? existing.criteria,
      cause: dto.cause ?? existing.cause,
      effect: dto.effect ?? existing.effect,
      recommendation: dto.recommendation ?? (existing.recommendation ?? ''),
      normativeReference: dto.normativeReference ?? existing.normativeReference ?? undefined,
      effectAmount: dto.effectAmount ?? (existing.effectAmount as any),
    };

    const score = computeQualityScore(merged);

    const isMaterial = dto.effectAmount === undefined || dto.isMaterial !== undefined
      ? dto.isMaterial
      : materialAfterAmount({
          before: Number(existing.effectAmount ?? 0), after: dto.effectAmount,
          materiality: Number(existing.audit.materiality ?? 0), isMaterial: existing.isMaterial,
        });
    const updated = await this.prisma.finding.update({
      where: { id },
      data: {
        ...Object.fromEntries(
          Object.entries(dto).filter(([, v]) => v !== undefined),
        ),
        risk: dto.risk ?? undefined, // editar el efecto no pisa el riesgo escrito
        isMaterial,
        qualityScore: score,
      },
    });
    const changed = isMaterial !== undefined && !!isMaterial !== !!existing.isMaterial;
    return {
      ...updated,
      materialityNotice: !changed ? null : isMaterial
        ? 'Con este monto el hallazgo pasa a ser material: alcanza la materialidad de la auditoría.'
        : 'Con este monto el hallazgo deja de ser material: queda por debajo de la materialidad de la auditoría.',
    };
  }

  async findAllForAudit(
    auditId: string,
    user: AuthUser,
    severity?: string,
    status?: string,
  ) {
    await this.assertAuditAccess(auditId, user);
    const findings = await this.prisma.finding.findMany({
      where: {
        auditId,
        ...(severity && { severity: severity as any }),
        ...(status && { status: status as any }),
      },
      orderBy: { createdAt: 'desc' },
      include: {
        workingPaper: { select: { id: true, code: true } },
        responsible: { select: { id: true, name: true, avatarUrl: true } },
        _count: { select: { actions: true, comments: true } },
      },
    });

    return findings.sort((a, b) =>
      (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9),
    );
  }

  async findAllForOrg(
    user: AuthUser,
    filters?: { severity?: string; status?: string; page?: number; limit?: number; search?: string },
  ) {
    const page = filters?.page ?? 1;
    const limit = filters?.limit ?? 20;
    const skip = (page - 1) * limit;

    const term = searchTerm(filters?.search);
    const base = {
      organizationId: user.organizationId,
      audit: visibleAuditWhere(user), // sin las investigaciones ajenas a su equipo
      ...(term && { OR: [{ title: term }, { audit: { title: term } }] }),
    };
    const where = {
      ...base,
      ...(filters?.severity && { severity: filters.severity as any }),
      ...(filters?.status && { status: filters.status as any }),
    };

    const [findings, total, byState] = await Promise.all([
      this.prisma.finding.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ severity: 'asc' }, { createdAt: 'desc' }],
        include: {
          audit: { select: { id: true, title: true } },
          responsible: { select: { id: true, name: true, avatarUrl: true } },
        },
      }),
      this.prisma.finding.count({ where }),
      this.prisma.finding.groupBy({ by: ['status', 'severity'], where: base, _count: { _all: true } }),
    ]);

    const byStatus = countByStatus(byState);
    const criticalOpen = byState
      .filter(r => r.severity === 'CRITICAL' && r.status !== 'CLOSED')
      .reduce((n, r) => n + r._count._all, 0);

    return {
      data: findings,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit), counts: { ...byStatus, criticalOpen } },
    };
  }

  async findOne(id: string, user: AuthUser) {
    await this.assertFindingAccess(id, user);
    const finding = await this.prisma.finding.findUnique({
      where: { id },
      include: {
        audit: { select: { id: true, title: true, materiality: true, materialityExecution: true } },
        workingPaper: { select: { id: true, code: true, title: true } },
        responsible: { select: { id: true, name: true, avatarUrl: true, email: true } },
        actions: {
          orderBy: { createdAt: 'asc' },
        },
        comments: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!finding) throw new NotFoundException('Hallazgo no encontrado');

    // FindingComment solo guarda el id del autor: el nombre se resuelve aquí, dentro de la organización.
    const autores = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(finding.comments.map(c => c.authorId))] }, organizationId: user.organizationId },
      select: { id: true, name: true },
    });
    const porId = new Map(autores.map(a => [a.id, a]));
    return {
      ...finding,
      comments: finding.comments.map(c => ({ ...c, author: porId.get(c.authorId) ?? { id: c.authorId, name: 'Usuario' } })),
      posibleAntecedente: await this.buscarAntecedente(finding, user),
    };
  }

  // ─── Workflow ──────────────────────────────────────────────────────────────
  async submitForReview(id: string, user: AuthUser) {
    const finding = await this.assertFindingAccess(id, user);

    if (finding.status !== FindingStatus.DRAFT) {
      throw new ForbiddenException('Solo se pueden enviar a revisión hallazgos en borrador');
    }

    const score = computeQualityScore({
      condition: finding.condition,
      criteria: finding.criteria,
      cause: finding.cause,
      effect: finding.effect,
      recommendation: finding.recommendation ?? '',
      normativeReference: finding.normativeReference ?? undefined,
      effectAmount: finding.effectAmount as any,
    });

    if (score < 60) {
      const missing: string[] = [];
      const cWords = finding.condition.split(/\s+/).length;
      if (cWords < 50) missing.push(`Condición muy corta (${cWords} palabras, mínimo 50)`);
      if (!finding.criteria || finding.criteria.length < 10) missing.push('Criterio normativo incompleto');
      if (!finding.recommendation || finding.recommendation.split(/\s+/).length < 20)
        missing.push('Recomendación insuficiente (mínimo 20 palabras)');
      if (!finding.normativeReference) missing.push('Falta referencia normativa');
      if (!finding.effectAmount) missing.push('Falta cuantificación del efecto económico');

      throw new UnprocessableEntityException({
        message: `Score de calidad insuficiente: ${score}/100 (mínimo 60). Para subirlo: ${missing.join('; ') || 'agregue cifras y fechas en la condición y el efecto'}.`,
        currentScore: score,
        minimumScore: 60,
        improvements: missing,
      });
    }

    const enviado = await this.prisma.finding.update({
      where: { id },
      data: { status: FindingStatus.IN_REVIEW, qualityScore: score },
    });
    await this.avisar(finding, await auditTeamIds(this.prisma, finding.auditId, true), 'FINDING_TO_REVIEW', 'Hallazgo por revisar', user);
    return enviado;
  }

  async approve(id: string, user: AuthUser) {
    const finding = await this.assertFindingAccess(id, user);
    const managerRoles: string[] = [UserRole.AUDIT_MANAGER, UserRole.CAE, UserRole.ADMIN, UserRole.SUPER_ADMIN];
    if (!managerRoles.includes(user.role as UserRole)) {
      throw new ForbiddenException('Solo gerentes de auditoría o superiores pueden aprobar hallazgos');
    }
    if (finding.status !== FindingStatus.IN_REVIEW) {
      throw new ForbiddenException('Solo se pueden aprobar hallazgos en estado IN_REVIEW');
    }
    return this.prisma.finding.update({
      where: { id },
      data: { status: FindingStatus.APPROVED },
    });
  }

  async reject(id: string, dto: RejectFindingDto, user: AuthUser) {
    const finding = await this.assertFindingAccess(id, user);
    const managerRoles: string[] = [UserRole.AUDIT_MANAGER, UserRole.CAE, UserRole.ADMIN, UserRole.SUPER_ADMIN];
    if (!managerRoles.includes(user.role as UserRole)) {
      throw new ForbiddenException('Solo gerentes o superiores pueden rechazar hallazgos');
    }
    if (finding.status !== FindingStatus.IN_REVIEW) {
      throw new ForbiddenException('Solo se pueden rechazar hallazgos en estado IN_REVIEW');
    }

    // Add rejection reason as internal comment
    await this.prisma.findingComment.create({
      data: { findingId: id, authorId: user.id, content: `[RECHAZO] ${dto.reason}`, isInternal: true },
    });

    const devuelto = await this.prisma.finding.update({
      where: { id },
      data: { status: FindingStatus.DRAFT },
    });
    await this.avisar(finding, await auditTeamIds(this.prisma, finding.auditId), 'FINDING_REJECTED', 'Devolvieron un hallazgo a borrador', user);
    return devuelto;
  }

  private avisar(finding: { id: string; title: string }, userIds: string[], type: string, title: string, user: AuthUser) {
    return notifyUsers(this.prisma, {
      organizationId: user.organizationId, actorId: user.id, userIds, type, title,
      body: finding.title, entityType: 'finding', entityId: finding.id,
    });
  }

  async assignResponsible(id: string, dto: AssignResponsibleDto, user: AuthUser) {
    const finding = await this.assertFindingAccess(id, user);
    if (finding.status !== FindingStatus.APPROVED) {
      throw new ForbiddenException('Solo se puede asignar responsable a hallazgos aprobados');
    }
    await assertInOrg(this.prisma.user, dto.responsibleId, { organizationId: user.organizationId }, 'El responsable');
    await assertAssigneeCanSee(this.prisma, dto.responsibleId, finding.audit);

    const dueDate = new Date(dto.dueDate);

    const [updated] = await this.prisma.$transaction([
      this.prisma.finding.update({
        where: { id },
        data: {
          responsibleId: dto.responsibleId,
          dueDate,
          status: FindingStatus.IN_PROGRESS,
        },
      }),
      this.prisma.findingAction.create({
        data: {
          findingId: id,
          organizationId: user.organizationId,
          description: dto.actionDescription ?? 'Plan de acción por definir',
          responsibleId: dto.responsibleId,
          dueDate,
          status: 'PENDING',
          progressPct: 0,
          evidenceUrls: [],
        },
      }),
    ]);

    await this.avisar(finding, [dto.responsibleId], 'FINDING_ASSIGNED', 'Te asignaron un hallazgo', user);
    return updated;
  }

  // ─── FindingAction CRUD ────────────────────────────────────────────────────
  async createAction(findingId: string, dto: CreateActionDto, user: AuthUser) {
    const finding = await this.assertFindingAccess(findingId, user);
    if (!acceptsActions(finding.status)) {
      throw new BadRequestException('Solo se agregan acciones a un hallazgo aprobado y abierto. Apruébelo o reábralo primero.');
    }
    await assertInOrg(this.prisma.user, dto.responsibleId, { organizationId: user.organizationId }, 'El responsable');
    await assertAssigneeCanSee(this.prisma, dto.responsibleId, finding.audit);
    return this.prisma.findingAction.create({
      data: {
        findingId,
        organizationId: user.organizationId,
        description: dto.description,
        responsibleId: dto.responsibleId ?? null,
        dueDate: new Date(dto.dueDate),
        status: 'PENDING',
        progressPct: dto.progressPct ?? 0,
        evidenceUrls: [],
      },
    });
  }

  async updateAction(actionId: string, dto: UpdateActionDto, user: AuthUser) {
    const action = await this.prisma.findingAction.findUnique({
      where: { id: actionId },
      include: { finding: { select: { audit: { select: { organizationId: true, ...INVESTIGATION_SELECT } } } } },
    });
    if (!action) throw new NotFoundException('Acción no encontrada');
    // Se valida contra la organización del ENCARGO (fuente de verdad), no solo
    // contra la copia `organizationId` de la acción.
    if (action.organizationId !== user.organizationId
      || action.finding?.audit?.organizationId !== user.organizationId) throw new ForbiddenException();
    assertInvestigationAccess(action.finding.audit, user);

    const data: Record<string, unknown> = {};
    if (dto.status      !== undefined) data.status      = dto.status;
    if (dto.progressPct !== undefined) data.progressPct = dto.progressPct;
    if (dto.comments    !== undefined) data.comments    = dto.comments;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.completionDate !== undefined) {
      data.completionDate = dto.completionDate ? new Date(dto.completionDate) : null;
    }

    const completing = dto.status === 'COMPLETED' && action.status !== 'COMPLETED';
    const verified = dto.verification?.trim() ?? '';
    if (completing) {
      if (verified.length < 10) throw new BadRequestException('Para completar la acción escriba qué se verificó (al menos 10 caracteres).');
      data.completionDate ??= new Date();
      data.progressPct = 100;
      data.comments = [dto.comments ?? action.comments, `Verificado: ${verified}`].filter(Boolean).join('\n');
    } else if (dto.status && dto.status !== 'COMPLETED' && action.status === 'COMPLETED') {
      data.completionDate = null; // se reabrió: ya no está completada
    }

    const update = this.prisma.findingAction.update({ where: { id: actionId }, data });
    if (!completing) return update;
    // La nota del hallazgo deja constancia de quién verificó y cuándo
    const [updated] = await this.prisma.$transaction([
      update,
      this.prisma.findingComment.create({
        data: {
          findingId: action.findingId, authorId: user.id, isInternal: true,
          content: `[ACCIÓN COMPLETADA] ${action.description}\nSe verificó: ${verified}`,
        },
      }),
    ]);
    return updated;
  }

  async addComment(id: string, content: string, isInternal: boolean, user: AuthUser) {
    await this.assertFindingAccess(id, user);
    return this.prisma.findingComment.create({
      data: { findingId: id, authorId: user.id, content, isInternal },
    });
  }

  async close(id: string, reason: string, user: AuthUser) {
    return this.terminar(id, FindingStatus.CLOSED, '[CIERRE]', reason, user);
  }

  async acceptRisk(id: string, reason: string, user: AuthUser) {
    return this.terminar(id, FindingStatus.ACCEPTED_RISK, '[RIESGO ACEPTADO]', reason, user);
  }

  /** Cerrar o aceptar el riesgo: gerente o superior, desde un hallazgo ya aprobado y dejando escrito por qué. */
  private async terminar(id: string, destino: FindingStatus, etiqueta: string, reason: string, user: AuthUser) {
    const finding = await this.assertFindingAccess(id, user);
    this.exigirGerente(user);
    if (!SEGUIBLES.includes(finding.status)) {
      throw new ForbiddenException('Solo se puede cerrar un hallazgo aprobado, en seguimiento o vencido.');
    }
    const texto = exigirMotivo(reason);
    const [, actualizado] = await this.prisma.$transaction([
      this.prisma.findingComment.create({ data: { findingId: id, authorId: user.id, content: `${etiqueta} ${texto}`, isInternal: true } }),
      this.prisma.finding.update({
        where: { id },
        data: destino === FindingStatus.CLOSED ? { status: destino, closedAt: new Date(), closedById: user.id } : { status: destino },
      }),
    ]);
    return actualizado;
  }

  async reopen(id: string, reason: string, user: AuthUser) {
    const finding = await this.assertFindingAccess(id, user);
    this.exigirGerente(user);
    if (finding.status !== FindingStatus.CLOSED && finding.status !== FindingStatus.ACCEPTED_RISK) {
      throw new ForbiddenException('Solo se reabre un hallazgo cerrado o con riesgo aceptado.');
    }
    const texto = exigirMotivo(reason);
    const status = finding.responsibleId && finding.dueDate ? FindingStatus.IN_PROGRESS : FindingStatus.APPROVED;
    const [, actualizado] = await this.prisma.$transaction([
      this.prisma.findingComment.create({ data: { findingId: id, authorId: user.id, content: `[REAPERTURA] ${texto}`, isInternal: true } }),
      this.prisma.finding.update({ where: { id }, data: { status, closedAt: null, closedById: null } }),
    ]);
    return actualizado;
  }

  /** La respuesta de la gerencia suele llegar con el hallazgo ya aprobado, cuando el resto ya no se edita. */
  async registerManagementResponse(id: string, response: string, user: AuthUser) {
    const finding = await this.assertFindingAccess(id, user);
    if (!SEGUIBLES.includes(finding.status) && finding.status !== FindingStatus.IN_REVIEW) {
      throw new ForbiddenException('La respuesta se registra en hallazgos en revisión, aprobados o en seguimiento.');
    }
    const texto = response.trim();
    if (!texto) throw new BadRequestException('Escriba la respuesta de la gerencia.');
    const [, actualizado] = await this.prisma.$transaction([
      this.prisma.findingComment.create({
        data: { findingId: id, authorId: user.id, content: `[RESPUESTA DE LA GERENCIA] ${texto}`, isInternal: true },
      }),
      this.prisma.finding.update({ where: { id }, data: { managementResponse: texto } }),
    ]);
    return actualizado;
  }

  private exigirGerente(user: AuthUser) {
    const gerentes: string[] = [UserRole.AUDIT_MANAGER, UserRole.CAE, UserRole.ADMIN, UserRole.SUPER_ADMIN];
    if (!gerentes.includes(user.role as UserRole)) throw new ForbiddenException('Solo gerentes o superiores pueden hacer esto.');
  }

  // ─── Analytics & Summaries ─────────────────────────────────────────────────
  async getSummaryByAudit(auditId: string, user: AuthUser) {
    await this.assertAuditAccess(auditId, user);
    const [bySeverity, byStatus, materialCount, overdueCount, avgScore] = await Promise.all([
      this.prisma.finding.groupBy({
        by: ['severity'],
        where: { auditId },
        _count: { id: true },
      }),
      this.prisma.finding.groupBy({
        by: ['status'],
        where: { auditId },
        _count: { id: true },
      }),
      this.prisma.finding.count({ where: { auditId, isMaterial: true } }),
      this.prisma.finding.count({
        where: { auditId, status: FindingStatus.OVERDUE },
      }),
      this.prisma.finding.aggregate({
        where: { auditId },
        _avg: { qualityScore: true },
      }),
    ]);
    return { bySeverity, byStatus, materialCount, overdueCount, avgQualityScore: avgScore._avg.qualityScore };
  }

  async getOverdueByOrg(user: AuthUser) {
    return this.prisma.finding.findMany({
      where: {
        organizationId: user.organizationId,
        audit: visibleAuditWhere(user),
        status: { in: [FindingStatus.OVERDUE, FindingStatus.IN_PROGRESS] },
        dueDate: { lt: new Date() },
      },
      include: {
        audit: { select: { id: true, title: true } },
        responsible: { select: { id: true, name: true } },
      },
      orderBy: { dueDate: 'asc' },
    });
  }

  async getRecurringFindings(user: AuthUser) {
    return this.prisma.finding.findMany({
      where: { organizationId: user.organizationId, isRecurring: true, audit: visibleAuditWhere(user) },
      include: {
        audit: { select: { id: true, title: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  // ─── Internal helpers ──────────────────────────────────────────────────────
  private async autoCheckMateriality(
    findingId: string,
    auditId: string,
    effectAmount?: number,
  ) {
    if (!effectAmount) return;
    const audit = await this.prisma.audit.findUnique({
      where: { id: auditId },
      select: { materiality: true },
    });
    if (!audit?.materiality) return;
    const materialityNum = Number(audit.materiality);
    if (effectAmount >= materialityNum) {
      await this.prisma.finding.update({
        where: { id: findingId },
        data: { isMaterial: true },
      });
    }
  }

  /**
   * Posible hallazgo anterior de la MISMA entidad con un título parecido. Solo se sugiere: marcarlo como recurrente lo decide el
   * auditor, porque un recurrente sale del conteo propio del encargo. No mira investigaciones ajenas.
   */
  private async buscarAntecedente(
    finding: { id: string; auditId: string; title: string; status: FindingStatus; isRecurring: boolean; createdAt: Date },
    user: AuthUser,
  ) {
    if (finding.isRecurring || (finding.status !== FindingStatus.DRAFT && finding.status !== FindingStatus.IN_REVIEW)) return null;
    const audit = await this.prisma.audit.findFirst({
      where: { id: finding.auditId, organizationId: user.organizationId },
      select: { auditEntityId: true },
    });
    if (!audit?.auditEntityId) return null;
    const anteriores = await this.prisma.finding.findMany({
      where: {
        organizationId: user.organizationId,
        auditId: { not: finding.auditId },
        createdAt: { lt: finding.createdAt },
        audit: { AND: [visibleAuditWhere(user), { auditEntityId: audit.auditEntityId, isInvestigationMode: false }] },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: { id: true, title: true, audit: { select: { title: true } } },
    });
    return anteriores.find(a => titulosParecidos(a.title, finding.title)) ?? null;
  }

  /** El auditor confirma (o quita) que el hallazgo repite uno de una auditoría anterior. */
  async setRecurrence(id: string, previousFindingId: string | null, user: AuthUser) {
    const finding = await this.assertFindingAccess(id, user);
    if (previousFindingId) {
      const previo = await this.assertFindingAccess(previousFindingId, user);
      if (previo.auditId === finding.auditId) throw new BadRequestException('El antecedente debe ser de una auditoría anterior.');
    }
    return this.prisma.finding.update({
      where: { id },
      data: { isRecurring: !!previousFindingId, previousFindingId },
    });
  }

  // ─── Cron: mark overdue + escalation ──────────────────────────────────────
  async processOverdueEscalation(organizationId: string, now = new Date()) {
    const overdue = await this.prisma.finding.findMany({
      where: {
        organizationId,
        status: { in: [FindingStatus.IN_PROGRESS, FindingStatus.OVERDUE] },
        dueDate: { lt: now },
      },
    });

    const results = [];
    for (const f of overdue) {
      if (!f.dueDate) continue;
      // Por días de El Salvador: lo que vence hoy todavía no está vencido.
      const daysOverdue = -daysLeft(f.dueDate, now);
      if (daysOverdue < 1) continue;

      let escalation = f.escalationLevel;
      if (daysOverdue >= 30) escalation = EscalationLevel.COMMITTEE;
      else if (daysOverdue >= 15) escalation = EscalationLevel.CAE;
      else if (daysOverdue >= 7) escalation = EscalationLevel.MANAGER;
      else if (daysOverdue >= 1) escalation = EscalationLevel.MANAGER; // min escalation

      await this.prisma.finding.update({
        where: { id: f.id },
        data: { status: FindingStatus.OVERDUE, escalationLevel: escalation },
      });
      results.push({ id: f.id, title: f.title, daysOverdue, escalation });
    }
    return { processed: results.length, findings: results };
  }
}
