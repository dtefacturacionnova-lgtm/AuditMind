import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/jwt.strategy';
import { findPending } from './pending';
import { AuditStatus, FindingStatus, PbcRequestStatus, EscalationLevel } from '@prisma/client';
import { canSeeAudit, visibleAuditWhere } from '../common/utils/investigation-scope.util';
import { PBC_AWAITING_CLIENT, PBC_LEGACY_EMPTY_PACKAGE, PBC_OPEN_ITEM_STATUSES } from '../common/utils/pbc-counts.util';
import { overdueCutoff } from '../pbc/pbc-reminders.util';
import { PAPELES_ABIERTOS, PAPELES_EN_REVISION } from '../working-papers/paper-status';
import { APPROVED_OPEN_FINDING, overdueActionWhere } from '../common/utils/finding-status.util';

@Injectable()
export class DashboardService {
  constructor(private prisma: PrismaService) {}

  async getKpis(user: AuthUser) {
    const orgId = user.organizationId;
    // Modo investigación (2026-10-25): todo el panel cuenta y lista solo lo que este usuario puede ver (las investigaciones
    // ajenas a su equipo no suman ni aparecen). CAE, ADMIN y SUPER_ADMIN ven todo.
    const scope = visibleAuditWhere(user);
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

    const [
      auditsInProgress,
      auditsClosed,
      openFindings,
      criticalFindings,
      overduePbc,
      plan,
      aiInteractions,
    ] = await Promise.all([
      this.prisma.audit.count({
        where: {
          ...scope,
          status: { in: [AuditStatus.IN_PROGRESS, AuditStatus.REVIEW] },
        },
      }),
      this.prisma.audit.count({
        where: { ...scope, status: AuditStatus.CLOSED },
      }),
      this.prisma.finding.count({
        where: {
          organizationId: orgId, audit: scope,
          status: { notIn: [FindingStatus.CLOSED] },
        },
      }),
      this.prisma.finding.count({
        where: {
          organizationId: orgId, audit: scope,
          severity: 'CRITICAL',
          status: { notIn: [FindingStatus.CLOSED] },
        },
      }),
      this.countOverduePbcItems(orgId, scope, now),
      this.planCompliance(user, now.getFullYear()),
      this.prisma.aIInteraction.count({
        where: {
          organizationId: orgId,
          createdAt: { gte: monthStart },
        },
      }),
    ]);

    return {
      auditsInProgress,
      auditsCompleted: auditsClosed,
      openFindings,
      criticalFindings,
      overduePbcRequests: overduePbc,
      planComplianceRate: plan && plan.total > 0 ? Math.round((plan.done / plan.total) * 100) : null,
      planDone: plan?.done ?? 0,
      planTotal: plan?.total ?? 0,
      aiInteractionsThisMonth: aiInteractions,
    };
  }

  /**
   * «Cumplimiento del Plan»: líneas del plan del año cuyo informe final ya está firmado, la misma regla del tablero del Comité.
   * null si no hay un plan aprobado para el año.
   */
  private async planCompliance(user: AuthUser, year: number): Promise<{ done: number; total: number } | null> {
    const plan = await this.prisma.auditPlan.findFirst({
      where:  { organizationId: user.organizationId, year, status: { not: 'DRAFT' } },
      select: { items: { select: { audit: { select: { id: true, isInvestigationMode: true, team: { select: { userId: true } } } } } } },
    });
    if (!plan) return null;
    const items = plan.items.filter(i => !i.audit || canSeeAudit(i.audit, user));
    const auditIds = items.flatMap(i => (i.audit ? [i.audit.id] : []));
    const signed = auditIds.length
      ? await this.prisma.workingPaper.findMany({
        where:  { auditId: { in: auditIds }, isCompletionTrigger: true, status: { in: ['SIGNED_OFF', 'CLOSED', 'APPROVED', 'ARCHIVED'] } },
        select: { auditId: true },
      })
      : [];
    const done = new Set(signed.map(p => p.auditId));
    return { done: items.filter(i => i.audit && done.has(i.audit.id)).length, total: items.length };
  }

  /**
   * `overduePbcRequests` («PBC Vencidas»). F2, decisión D10: cuenta ÍTEMS, no paquetes. Un ítem está atrasado si espera al auditado
   * (PENDING, OVERDUE o REJECTED, lo mismo que `PbcService.getStats` y el avance del paquete) y su día límite ya pasó, por día de
   * El Salvador (`overdueCutoff`). Antes de F2 «lo entregado sin revisar» con fecha pasada también sumaba; ya no: ahí la pelota está
   * del lado del equipo, no del auditado. Un paquete de formato 0 sin ítems cuenta como UN ítem con el estado y la fecha del paquete.
   * El nombre de la clave no cambia (la web la lee así).
   */
  private async countOverduePbcItems(orgId: string, scope: ReturnType<typeof visibleAuditWhere>, now: Date): Promise<number> {
    const cutoff = overdueCutoff(now);
    const [items, legacy] = await Promise.all([
      this.prisma.pbcItem.count({
        where: { package: { organizationId: orgId, audit: scope }, status: { in: PBC_AWAITING_CLIENT }, dueDate: { lt: cutoff } },
      }),
      this.prisma.pbcRequest.count({
        where: {
          organizationId: orgId, audit: scope, ...PBC_LEGACY_EMPTY_PACKAGE,
          status: { in: [PbcRequestStatus.PENDING, PbcRequestStatus.OVERDUE, PbcRequestStatus.REJECTED] },
          dueDate: { lt: cutoff },
        },
      }),
    ]);
    return items + legacy;
  }

  async getAuditTimeline(user: AuthUser) {
    const now = new Date();
    const threeMonthsLater = new Date();
    threeMonthsLater.setMonth(threeMonthsLater.getMonth() + 3);

    return this.prisma.audit.findMany({
      where: {
        ...visibleAuditWhere(user),
        status: { notIn: [AuditStatus.CLOSED, AuditStatus.CANCELLED] },
        startDate: { lte: threeMonthsLater },
      },
      orderBy: { startDate: 'asc' },
      select: {
        id: true,
        title: true,
        type: true,
        status: true,
        startDate: true,
        endDate: true,
        estimatedHours: true,
        actualHours: true,
        team: {
          where: { role: 'LEAD' },
          include: { user: { select: { id: true, name: true, avatarUrl: true } } },
          take: 1,
        },
        auditEntity: { select: { name: true } },
      },
    });
  }

  async getRecentFindings(user: AuthUser, limit = 10) {
    return this.prisma.finding.findMany({
      where: {
        organizationId: user.organizationId, audit: visibleAuditWhere(user),
        status: { notIn: [FindingStatus.CLOSED] },
      },
      orderBy: [{ severity: 'asc' }, { createdAt: 'desc' }],
      take: limit,
      select: {
        id: true, title: true,
        severity: true, status: true, isMaterial: true,
        audit: { select: { id: true, title: true } },
        createdAt: true,
      },
    });
  }

  async getUpcomingDeadlines(user: AuthUser) {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() + 14);

    const from = overdueCutoff(new Date()); // desde hoy en El Salvador: lo que vence hoy todavía es «próximo»

    const [pbcDue, auditsEnding] = await Promise.all([
      this.upcomingPbcDeadlines(user, from, cutoff),
      this.prisma.audit.findMany({
        where: {
          ...visibleAuditWhere(user),
          endDate: { lte: cutoff, gte: new Date() },
          status: { notIn: [AuditStatus.CLOSED, AuditStatus.CANCELLED] },
        },
        orderBy: { endDate: 'asc' },
        take: 5,
        select: { id: true, title: true, endDate: true, status: true },
      }),
    ]);

    return { pbcDue, auditsEnding };
  }

  /**
   * `pbcDue` de «Vencimientos próximos». F2, decisión D10: el vencimiento es de los ÍTEMS que esperan al auditado (PENDING, OVERDUE,
   * REJECTED), pero la lista sigue siendo de SOLICITUDES: una fila por paquete (`distinct: packageId`) con la fecha de su ítem más
   * próximo, para que un paquete de 30 ítems no llene los 5 lugares. `id`, `title`, `dueDate`, `requestedToName` y `audit.title` son
   * los de siempre (id y título del paquete); `dueDate` pasa a ser la del ítem más próximo y `nextItemTitle` es nuevo. Un paquete de
   * formato 0 sin ítems entra con su propia fecha (un ítem virtual) mientras no esté aceptado.
   */
  private async upcomingPbcDeadlines(user: AuthUser, from: Date, cutoff: Date) {
    const packageWhere = { organizationId: user.organizationId, audit: visibleAuditWhere(user) };
    const [itemRows, legacyRows] = await Promise.all([
      this.prisma.pbcItem.findMany({
        where: { package: packageWhere, status: { in: PBC_AWAITING_CLIENT }, dueDate: { gte: from, lte: cutoff } },
        distinct: ['packageId'],
        orderBy: [{ dueDate: 'asc' }, { position: 'asc' }],
        take: 5,
        select: {
          title: true, dueDate: true,
          package: { select: { id: true, title: true, requestedToName: true, audit: { select: { title: true } } } },
        },
      }),
      this.prisma.pbcRequest.findMany({
        where: {
          ...packageWhere, ...PBC_LEGACY_EMPTY_PACKAGE,
          dueDate: { gte: from, lte: cutoff },
          status: { notIn: [PbcRequestStatus.ACCEPTED] },
        },
        orderBy: { dueDate: 'asc' },
        take: 5,
        select: { id: true, title: true, dueDate: true, requestedToName: true, audit: { select: { title: true } } },
      }),
    ]);

    return [
      ...itemRows.map((r) => ({
        id: r.package.id, title: r.package.title, dueDate: r.dueDate, requestedToName: r.package.requestedToName,
        audit: r.package.audit, nextItemTitle: r.title as string | null,
      })),
      ...legacyRows.map((r) => ({ ...r, nextItemTitle: null as string | null })),
    ]
      .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())
      .slice(0, 5);
  }

  // ─── VISTA CAE / AUDIT_MANAGER ──────────────────────────────────────────────
  async getManagerDashboard(user: AuthUser) {
    const orgId = user.organizationId;
    const scope = visibleAuditWhere(user); // modo investigación (2026-10-25)
    const now   = new Date();
    const yearStart = new Date(now.getFullYear(), 0, 1);

    // Carga del equipo: auditorías activas por auditor. Cuenta TODAS las de la organización (también investigaciones): es una
    // medida de carga de trabajo por persona, no dice cuál es la auditoría; sacar las reservadas la subestimaría.
    const teamLoad = await this.prisma.auditTeam.groupBy({
      by: ['userId'],
      where: {
        audit: {
          organizationId: orgId,
          status: { in: [AuditStatus.IN_PROGRESS, AuditStatus.REVIEW] },
        },
      },
      _count: { auditId: true },
    });

    const userIds = teamLoad.map(t => t.userId);
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, name: true, role: true, avatarUrl: true },
    });
    const userMap = Object.fromEntries(users.map(u => [u.id, u]));

    const teamWorkload = teamLoad
      .map(t => ({ ...userMap[t.userId], activeAudits: t._count.auditId }))
      .sort((a, b) => b.activeAudits - a.activeAudits);

    // Hallazgos pendientes de aprobación (IN_REVIEW)
    const pendingApproval = await this.prisma.finding.findMany({
      where: { organizationId: orgId, audit: scope, status: FindingStatus.IN_REVIEW },
      orderBy: [{ severity: 'asc' }, { createdAt: 'asc' }],
      take: 10,
      select: {
        id: true, title: true, severity: true, qualityScore: true,
        audit: { select: { id: true, title: true } },
        createdAt: true,
      },
    });

    // Hallazgos escalados (nivel > NONE)
    const escalated = await this.prisma.finding.findMany({
      where: {
        organizationId: orgId, audit: scope,
        status: { notIn: [FindingStatus.CLOSED] },
        escalationLevel: { not: EscalationLevel.NONE },
      },
      orderBy: { createdAt: 'asc' },
      take: 8,
      select: {
        id: true, title: true, severity: true, status: true, escalationLevel: true,
        audit: { select: { id: true, title: true } },
      },
    });

    // Tendencia hallazgos mes a mes (últimos 6 meses)
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

    // Se agrupa en memoria (y no con SQL a mano) para reutilizar el mismo filtro de visibilidad que el resto del panel.
    const trendRows = await this.prisma.finding.findMany({
      where: { organizationId: orgId, audit: scope, createdAt: { gte: sixMonthsAgo } },
      select: { createdAt: true, status: true },
    });
    const trendByMonth = new Map<string, { total: number; closed: number }>();
    for (const f of trendRows) {
      const month = f.createdAt.toISOString().slice(0, 7);
      const bucket = trendByMonth.get(month) ?? { total: 0, closed: 0 };
      bucket.total += 1;
      if (f.status === FindingStatus.CLOSED) bucket.closed += 1;
      trendByMonth.set(month, bucket);
    }
    const findingsTrend = [...trendByMonth.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([month, v]) => ({ month, ...v }));

    const [closedYear, totalYear, totalFindings, closedFindings, activePlans] = await Promise.all([
      this.prisma.audit.count({ where: { ...scope, status: AuditStatus.CLOSED, updatedAt: { gte: yearStart } } }),
      this.prisma.audit.count({ where: { ...scope, createdAt: { gte: yearStart } } }),
      this.prisma.finding.count({ where: { organizationId: orgId, audit: scope, createdAt: { gte: yearStart } } }),
      this.prisma.finding.count({ where: { organizationId: orgId, audit: scope, status: FindingStatus.CLOSED, updatedAt: { gte: yearStart } } }),
      this.prisma.auditPlan.count({ where: { organizationId: orgId, status: { in: ['ACTIVE', 'APPROVED'] as any } } }),
    ]);

    return {
      teamWorkload,
      pendingApproval,
      escalated,
      findingsTrend,
      kpis: {
        auditsClosedThisYear: closedYear,
        auditsTotalThisYear:  totalYear,
        findingsThisYear:     totalFindings,
        findingsClosedThisYear: closedFindings,
        findingResolutionRate: totalFindings > 0
          ? Math.round((closedFindings / totalFindings) * 100)
          : 0,
        activePlans,
        pendingApprovalCount: pendingApproval.length,
        escalatedCount:       escalated.length,
      },
    };
  }

  // ─── VISTA COMITÉ DE AUDITORÍA ──────────────────────────────────────────────
  async getCommitteeDashboard(user: AuthUser) {
    const orgId = user.organizationId;
    const scope = visibleAuditWhere(user); // modo investigación (2026-10-25)
    const now   = new Date();
    const yearStart = new Date(now.getFullYear(), 0, 1);

    const [
      overdueActionsCount,
      openBySeverity,
      allByStatus,
      overdueActions,
      auditsByStatus,
      activePlan,
      escalatedFindings,
      totalFindingsYear,
      closedFindingsYear,
      materialOpen,
    ] = await Promise.all([
      this.prisma.findingAction.count({ where: overdueActionWhere(orgId, scope, now) }), // la lista trae solo las 30 más antiguas
      this.prisma.finding.groupBy({
        by: ['severity'],
        where: { organizationId: orgId, audit: scope, status: APPROVED_OPEN_FINDING as any },
        _count: { id: true },
      }),
      this.prisma.finding.groupBy({
        by: ['status'],
        where: { organizationId: orgId, audit: scope },
        _count: { id: true },
      }),
      this.prisma.findingAction.findMany({
        where: overdueActionWhere(orgId, scope, now),
        include: {
          finding: { select: { id: true, title: true, severity: true, status: true } },
        },
        orderBy: { dueDate: 'asc' },
        take: 30,
      }),
      this.prisma.audit.groupBy({
        by: ['status'],
        where: { ...scope, status: { not: AuditStatus.CANCELLED } },
        _count: { id: true },
      }),
      this.prisma.auditPlan.findFirst({
        where: { organizationId: orgId, status: { in: ['ACTIVE', 'APPROVED'] as any } },
        orderBy: { year: 'desc' },
        select: {
          id: true, name: true, year: true, status: true, totalHours: true,
          items: { select: { id: true, estimatedHours: true, audit: { select: { status: true, isInvestigationMode: true, team: { select: { userId: true } } } } } },
        },
      }),
      this.prisma.finding.findMany({
        where: {
          organizationId: orgId, audit: scope,
          status: APPROVED_OPEN_FINDING as any,
          escalationLevel: { not: EscalationLevel.NONE },
        },
        orderBy: [{ severity: 'asc' }, { createdAt: 'asc' }],
        take: 15,
        select: {
          id: true, title: true, severity: true, escalationLevel: true, dueDate: true,
          audit: { select: { id: true, title: true } },
          responsible: { select: { name: true } },
        },
      }),
      this.prisma.finding.count({ where: { organizationId: orgId, audit: scope, createdAt: { gte: yearStart } } }),
      this.prisma.finding.count({ where: { organizationId: orgId, audit: scope, status: 'CLOSED' as any, updatedAt: { gte: yearStart } } }),
      this.prisma.finding.count({ where: { organizationId: orgId, audit: scope, isMaterial: true, status: APPROVED_OPEN_FINDING as any } }),
    ]);

    // Postura de riesgo
    const openSevSet = new Set(openBySeverity.map((f: any) => f.severity));
    const riskPosture = openSevSet.has('CRITICAL') ? 'CRITICAL'
      : openSevSet.has('HIGH')   ? 'HIGH'
      : openSevSet.has('MEDIUM') ? 'MEDIUM'
      : openSevSet.size > 0      ? 'LOW' : 'NONE';

    // Resumen plan activo
    let planSummary: Record<string, unknown> | null = null;
    if (activePlan) {
      // Modo investigación (2026-10-25): los ítems vinculados a una investigación ajena no cuentan (el avance delataría si está cerrada).
      const visibleItems   = activePlan.items.filter((i: any) => !i.audit || canSeeAudit(i.audit, user));
      const totalItems     = visibleItems.length;
      const completedItems = visibleItems.filter((i: any) => i.audit?.status === 'CLOSED').length;
      const allocatedHours = visibleItems.reduce((s: number, i: any) => s + (i.estimatedHours || 0), 0);
      planSummary = {
        id: activePlan.id, name: activePlan.name, year: activePlan.year, status: activePlan.status,
        totalItems, completedItems,
        completionPct:  totalItems > 0 ? Math.round((completedItems / totalItems) * 100) : 0,
        totalHours:     activePlan.totalHours,
        allocatedHours,
        utilizationPct: activePlan.totalHours > 0
          ? Math.round((allocatedHours / activePlan.totalHours) * 100) : 0,
      };
    }

    const openFindingsTotal = openBySeverity.reduce((s: number, f: any) => s + f._count.id, 0);
    const criticalOpen = openBySeverity.find((f: any) => f.severity === 'CRITICAL')?._count.id ?? 0;

    return {
      riskPosture,
      kpis: {
        openFindings: openFindingsTotal,
        criticalOpen,
        materialOpen,
        overdueActionsCount,
        resolutionRateYtd: totalFindingsYear > 0
          ? Math.round((closedFindingsYear / totalFindingsYear) * 100) : 0,
      },
      openBySeverity:    Object.fromEntries(openBySeverity.map((f: any) => [f.severity, f._count.id])),
      allByStatus:       Object.fromEntries(allByStatus.map((f: any)    => [f.status, f._count.id])),
      auditsByStatus:    Object.fromEntries(auditsByStatus.map((a: any) => [a.status, a._count.id])),
      overdueActions,
      escalatedFindings,
      planSummary,
    };
  }

  // ─── VISTA AUDITOR / SENIOR_AUDITOR ─────────────────────────────────────────
  getPending(user: AuthUser, auditId?: string) {
    return findPending(this.prisma, user, auditId);
  }

  async getMyWorkload(user: AuthUser) {
    const userId = user.id;
    const orgId  = user.organizationId;
    const now    = new Date();

    // Mis auditorías activas
    const myAudits = await this.prisma.audit.findMany({
      where: {
        organizationId: orgId,
        status: { notIn: [AuditStatus.CLOSED, AuditStatus.CANCELLED] },
        team: { some: { userId } },
      },
      orderBy: { endDate: 'asc' },
      select: {
        id: true, title: true, status: true, type: true,
        startDate: true, endDate: true, estimatedHours: true, actualHours: true,
        auditEntity: { select: { name: true } },
        team: { where: { userId }, select: { role: true } },
        _count: { select: { findings: true, workingPapers: true } },
      },
    });

    // Mis hallazgos asignados abiertos
    const myFindings = await this.prisma.finding.findMany({
      where: {
        organizationId: orgId,
        audit: visibleAuditWhere(user), // si lo sacaron del equipo de una investigación, deja de ver sus hallazgos aquí
        status: { notIn: [FindingStatus.CLOSED] },
        responsibleId: userId,
      },
      orderBy: [{ severity: 'asc' }, { dueDate: 'asc' }],
      take: 15,
      select: {
        id: true, title: true, severity: true, status: true, dueDate: true,
        audit: { select: { id: true, title: true } },
      },
    });

    const overdueFindings = myFindings.filter(
      f => f.dueDate && new Date(f.dueDate) < now,
    );

    // Mis papeles de trabajo pendientes/en revisión
    const myPapers = await this.prisma.workingPaper.findMany({
      where: {
        audit: { organizationId: orgId, team: { some: { userId } } },
        status: { in: [...PAPELES_ABIERTOS, ...PAPELES_EN_REVISION] },
      },
      orderBy: { updatedAt: 'asc' },
      take: 10,
      select: {
        id: true, title: true, type: true, status: true, code: true,
        audit: { select: { id: true, title: true } },
      },
    });

    // Solicitudes PBC pendientes. F2, decisión D10: la LISTA (`myPbc`) sigue siendo de solicitudes (paquetes) y el número «PBC pendientes»
    // (`kpis.pendingPbc`) pasa a contar ÍTEMS abiertos (todo lo que no está aceptado ni «no aplica»; ahora incluye los rechazados, porque
    // rechazar reabre el ítem). Antes pendingPbc = myPbc.length, que además se topaba en 10. `kpis.pendingPbcPackages` (nuevo) conserva el
    // conteo de paquetes. Un paquete de formato 0 sin ítems cuenta como UN ítem abierto mientras no esté aceptado.
    const myAuditsScope = { team: { some: { userId } } };
    const myPackagesWhere = {
      organizationId: orgId,
      audit: myAuditsScope,
      OR: [
        { items: { some: { status: { in: PBC_OPEN_ITEM_STATUSES } } } },
        { ...PBC_LEGACY_EMPTY_PACKAGE, status: { not: PbcRequestStatus.ACCEPTED } },
      ],
    };
    const [myPbcRows, pendingPbcPackages, pendingPbcItems, pendingLegacyPackages] = await Promise.all([
      this.prisma.pbcRequest.findMany({
        where: myPackagesWhere,
        orderBy: { dueDate: 'asc' },
        take: 10,
        select: {
          id: true, title: true, status: true, dueDate: true, requestedToName: true, formatVersion: true,
          audit: { select: { id: true, title: true } },
          _count: { select: { items: { where: { status: { in: PBC_OPEN_ITEM_STATUSES } } } } },
        },
      }),
      this.prisma.pbcRequest.count({ where: myPackagesWhere }),
      this.prisma.pbcItem.count({
        where: { status: { in: PBC_OPEN_ITEM_STATUSES }, package: { organizationId: orgId, audit: myAuditsScope } },
      }),
      this.prisma.pbcRequest.count({
        where: { organizationId: orgId, audit: myAuditsScope, ...PBC_LEGACY_EMPTY_PACKAGE, status: { not: PbcRequestStatus.ACCEPTED } },
      }),
    ]);
    // Cada fila conserva sus campos de siempre; `pendingItems` (nuevo) son sus ítems abiertos (1 si es de formato 0 sin ítems).
    const myPbc = myPbcRows.map(({ _count, formatVersion, ...row }) => ({
      ...row,
      pendingItems: formatVersion === 0 && _count.items === 0 ? 1 : _count.items,
    }));

    const totalPlanned = myAudits.reduce((s, a) => s + (a.estimatedHours ?? 0), 0);
    const totalActual  = myAudits.reduce((s, a) => s + (a.actualHours  ?? 0), 0);

    return {
      myAudits: myAudits.map(a => ({
        ...a,
        myRole: a.team[0]?.role ?? 'MEMBER',
        team: undefined,
      })),
      myFindings,
      overdueFindings,
      myWorkingPapers: myPapers,
      myPbc,
      kpis: {
        activeAudits:       myAudits.length,
        openFindings:       myFindings.length,
        overdueFindings:    overdueFindings.length,
        pendingPapers:      myPapers.length,
        pendingPbc:         pendingPbcItems + pendingLegacyPackages, // ÍTEMS abiertos (D10)
        pendingPbcPackages,                                         // paquetes con algo abierto
        hoursPlanned:       totalPlanned,
        hoursActual:        totalActual,
        hoursVariancePct:   totalPlanned > 0
          ? Math.round(((totalActual - totalPlanned) / totalPlanned) * 100)
          : 0,
      },
    };
  }
}
