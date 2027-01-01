import { Injectable, BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/jwt.strategy';
import { ProfitabilityService } from '../portfolio/profitability.service';
import { CapacityService } from '../capacity/capacity.service';
import {
  PeriodType, getPeriodKey, getPeriodRange, getPeriodYear, getPeriodLabel,
  lastNPeriods, isPeriodType,
} from './period.util';
import { COSO_COMPONENTS, computeCosoAuditScore, cosoBandFor } from './coso-score.util';
import { canSeeAudit, visibleAuditWhere } from '../common/utils/investigation-scope.util';
import { APPROVED_OPEN_FINDING, overdueActionWhere } from '../common/utils/finding-status.util';
import { countDays, daysLate, metDeadline } from '../common/utils/deadline.util';
import { daysLeft } from '../pbc/pbc-reminders.util';

// Papel/fase "terminado" para efectos de avance ponderado.
const PROGRESS_DONE = new Set(['REVIEWED', 'SIGNED_OFF', 'CLOSED', 'APPROVED', 'ARCHIVED']);
// Umbral más estricto: el disparador de Informe Final necesita firma real.
const TRIGGER_DONE = new Set(['SIGNED_OFF', 'CLOSED', 'APPROVED', 'ARCHIVED']);
// Para la postura de riesgo del comité un hallazgo cuenta desde que se aprueba; los borradores se informan aparte.
const TOLERANCE_PCT = 8; // margen antes de marcar "en riesgo" vs "a tiempo"

type EngagementState =
  | 'DONE_ON_TIME' | 'DONE_LATE'
  | 'IN_PROGRESS_ON_TRACK' | 'IN_PROGRESS_AT_RISK' | 'IN_PROGRESS_OVERDUE'
  | 'NOT_STARTED_ON_TRACK' | 'NOT_STARTED_OVERDUE';

function daysBetween(a: Date, b: Date): number {
  return Math.round((a.getTime() - b.getTime()) / 86_400_000);
}

@Injectable()
export class CommitteeService {
  constructor(
    private prisma: PrismaService,
    private profitability: ProfitabilityService,
    private capacity: CapacityService,
  ) {}

  // ─── Configuración de frecuencia de corte (Organization.settings) ─────────

  async getCutFrequency(orgId: string): Promise<PeriodType> {
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId },
      select: { settings: true },
    });
    const raw = (org?.settings as Record<string, unknown> | null)?.committeeCutFrequency;
    return isPeriodType(raw) ? raw : 'QUARTERLY';
  }

  async setCutFrequency(orgId: string, periodType: PeriodType): Promise<void> {
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } });
    const settings = { ...(org?.settings as Record<string, unknown> | null ?? {}), committeeCutFrequency: periodType };
    await this.prisma.organization.update({ where: { id: orgId }, data: { settings } });
  }

  // ─── Ponderación de avance de un encargo (peso por sección raíz) ──────────

  private async computeEngagementProgress(auditId: string): Promise<{
    pct: number;
    currentPhaseLabel: string | null;
    breakdown: Array<{ ref: string; name: string; weight: number; pct: number }>;
  }> {
    const [rootFolders, allFolders, papers] = await Promise.all([
      this.prisma.auditFolder.findMany({
        where: { auditId, parentId: null },
        select: { id: true, ref: true, name: true, weight: true, sortOrder: true },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.auditFolder.findMany({
        where: { auditId },
        select: { id: true, parentId: true },
      }),
      this.prisma.workingPaper.findMany({
        where: { auditId },
        select: { id: true, status: true, folderId: true },
      }),
    ]);

    const parentOf = new Map(allFolders.map(f => [f.id, f.parentId]));
    const topOf = (folderId: string | null): string | null => {
      let cur = folderId;
      let hops = 0;
      while (cur && parentOf.has(cur) && parentOf.get(cur) !== null && hops < 4) {
        cur = parentOf.get(cur) ?? null;
        hops++;
      }
      return cur;
    };

    const buckets = new Map<string, { done: number; total: number }>();
    rootFolders.forEach(f => buckets.set(f.id, { done: 0, total: 0 }));
    for (const p of papers) {
      const top = topOf(p.folderId);
      if (!top || !buckets.has(top)) continue;
      const b = buckets.get(top)!;
      b.total++;
      if (PROGRESS_DONE.has(p.status)) b.done++;
    }

    const weighted = rootFolders.map(f => {
      const b = buckets.get(f.id)!;
      const pct = b.total > 0 ? (b.done / b.total) * 100 : 0;
      const weight = f.weight ?? (100 / Math.max(rootFolders.length, 1));
      return { ref: f.ref, name: f.name, weight, pct, hasWork: b.total > 0 };
    });

    const totalWeight = weighted.reduce((s, w) => s + w.weight, 0);
    const overallPct = totalWeight > 0
      ? Math.round(weighted.reduce((s, w) => s + w.pct * w.weight, 0) / totalWeight)
      : 0;

    // Fase actual = la sección con peso > 0 de menor progreso que ya tiene papeles
    // tocados, o si ninguna tiene trabajo, la primera con peso > 0.
    const inFlight = weighted.filter(w => w.weight > 0);
    const current = inFlight.find(w => w.pct < 100 && w.hasWork)
      ?? inFlight.find(w => w.pct < 100)
      ?? inFlight[inFlight.length - 1];

    return {
      pct: overallPct,
      currentPhaseLabel: current ? `${current.ref} — ${current.name}` : null,
      breakdown: weighted.map(w => ({ ref: w.ref, name: w.name, weight: w.weight, pct: Math.round(w.pct) })),
    };
  }

  // ─── Clasificación de un ítem del plan (encargo) para el comité ───────────

  private async classifyPlanItem(item: any, periodEnd: Date, today: Date, orgId: string) {
    const start: Date | null = item.tentativeStartDate;
    const end: Date | null = item.tentativeEndDate;

    if (!item.audit) {
      const notStarted = !start || daysLeft(start, today) >= 0;
      return {
        state: (notStarted ? 'NOT_STARTED_ON_TRACK' : 'NOT_STARTED_OVERDUE') as EngagementState,
        pct: 0,
        currentPhaseLabel: null,
        hoursReal: 0,
        hoursPlanned: item.estimatedHours ?? 0,
        auditStatus: null as string | null,
        financials: null as Awaited<ReturnType<ProfitabilityService['getAuditFinancialSummary']>> | null,
        dateNote: notStarted
          ? (start ? `Inicio previsto ${start.toLocaleDateString('es-SV', { timeZone: 'UTC' })}` : 'Sin fecha planificada')
          : `Planificado desde hace ${countDays(daysLate(start!, today))}, sin iniciar`,
        findings: { total: 0, bySeverity: {}, highest: null as string | null },
      };
    }

    const auditId = item.audit.id as string;
    const [progress, triggerPaper, findings, hoursAgg, financials] = await Promise.all([
      this.computeEngagementProgress(auditId),
      this.prisma.workingPaper.findFirst({
        where: { auditId, isCompletionTrigger: true },
        select: { status: true, signedOffAt: true, updatedAt: true },
      }),
      this.prisma.finding.groupBy({
        by: ['severity'],
        where: { auditId, status: APPROVED_OPEN_FINDING as any },
        _count: { id: true },
      }),
      this.prisma.timeEntry.aggregate({
        where: {
          auditId,
          category: { in: ['CLIENT_BILLABLE', 'CLIENT_NON_BILLABLE'] as any },
          workDate: { lte: periodEnd },
        },
        _sum: { hours: true },
      }),
      // Costo/ingreso/margen cortados al cierre del período — misma semántica
      // que `hoursAgg` de arriba (no reemplaza esa consulta: se deja intacta
      // para no arriesgar el cálculo de estado/atraso ya verificado, esto es
      // un dato adicional en paralelo).
      this.profitability.getAuditFinancialSummary(auditId, orgId, periodEnd),
    ]);

    const bySeverity = Object.fromEntries(findings.map(f => [f.severity, f._count.id]));
    const severityOrder = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFORMATIONAL'];
    const highest = severityOrder.find(s => bySeverity[s] > 0) ?? null;
    const findingsTotal = findings.reduce((s, f) => s + f._count.id, 0);

    const isDone = !!triggerPaper && TRIGGER_DONE.has(triggerPaper.status);
    const hoursReal = hoursAgg._sum.hours ?? 0;
    const hoursPlanned = item.estimatedHours || item.audit.estimatedHours || 0;
    const auditStatus = item.audit.status as string;

    if (isDone) {
      const signOffDate: Date = triggerPaper!.signedOffAt ?? triggerPaper!.updatedAt;
      const onTime = metDeadline(signOffDate, end);
      return {
        state: (onTime ? 'DONE_ON_TIME' : 'DONE_LATE') as EngagementState,
        pct: 100,
        currentPhaseLabel: null,
        hoursReal, hoursPlanned, auditStatus, financials,
        dateNote: onTime
          ? `Informe final firmado ${signOffDate.toLocaleDateString('es-SV', { timeZone: 'America/El_Salvador' })}`
          : `Firmado con ${countDays(daysLate(end!, signOffDate))} de atraso`,
        findings: { total: findingsTotal, bySeverity, highest },
      };
    }

    let expectedPct = 100;
    if (start && end) {
      const totalDays = Math.max(daysBetween(end, start), 1);
      const elapsed = Math.min(Math.max(daysBetween(today, start), 0), totalDays);
      expectedPct = (elapsed / totalDays) * 100;
    }
    const pastDeadline = !metDeadline(today, end);

    let state: EngagementState;
    let dateNote: string;
    if (pastDeadline) {
      state = 'IN_PROGRESS_OVERDUE';
      dateNote = `${countDays(daysLate(end!, today))} vencido sin informe firmado`;
    } else if (progress.pct + TOLERANCE_PCT >= expectedPct) {
      state = 'IN_PROGRESS_ON_TRACK';
      dateNote = `A tiempo — ${Math.round(expectedPct)}% del período planificado transcurrido`;
    } else {
      state = 'IN_PROGRESS_AT_RISK';
      dateNote = `En riesgo — avance ${progress.pct}% vs. ${Math.round(expectedPct)}% esperado a la fecha`;
    }

    return {
      state, pct: progress.pct, currentPhaseLabel: progress.currentPhaseLabel,
      hoursReal, hoursPlanned, auditStatus, financials, dateNote,
      findings: { total: findingsTotal, bySeverity, highest },
    };
  }

  // ─── Control Interno Global (COSO 2013) — rollup a nivel de organización ──
  // A diferencia del resto del dashboard, esto no está cortado por período:
  // el resultado COSO es una conclusión puntual por auditoría (no tiene una
  // fecha de "trabajo" como TimeEntry), así que el "corte" es simplemente el
  // estado actual de las auditorías activas de la organización. Reutiliza el
  // mismo algoritmo de ponderación 25/25/20/15/15 que ya usa el panel del
  // papel PT-COSO (`coso-score.util.ts`, puerto server-side de
  // `CosoScorePanel.tsx::computeComponent` — mismos pesos, misma fórmula de
  // riesgo, mismas bandas 100-400).
  private async computeControlInternoGlobal(orgId: string, scope: Prisma.AuditWhereInput) {
    const [papers, totalAuditsOrg] = await Promise.all([
      this.prisma.workingPaper.findMany({
        where: { paperCode: 'PT-COSO', audit: { AND: [scope], organizationId: orgId, status: { not: 'CANCELLED' } } },
        select: {
          auditId: true,
          audit: { select: { title: true } },
          sections: {
            where: { sectionKey: { in: ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7'] } },
            select: { sectionKey: true, value: true },
          },
        },
      }),
      this.prisma.audit.count({ where: { AND: [scope], organizationId: orgId, status: { not: 'CANCELLED' } } }),
    ]);

    const scores = papers.map(p => {
      const byKey = new Map(p.sections.map(s => [s.sectionKey, s.value]));
      const score = computeCosoAuditScore(p.auditId as string, byKey);
      return { ...score, auditTitle: p.audit.title };
    });
    const evaluated = scores.filter(s => s.totalScore !== null);

    const distribution: Record<string, number> = {};
    for (const s of scores) {
      if (s.conclusionGlobal) distribution[s.conclusionGlobal] = (distribution[s.conclusionGlobal] ?? 0) + 1;
    }

    const avgScore = evaluated.length > 0
      ? Math.round((evaluated.reduce((s, a) => s + (a.totalScore ?? 0), 0) / evaluated.length) * 10) / 10
      : null;
    const globalBand = avgScore !== null ? cosoBandFor(avgScore).label : null;

    // Componentes — promedio de confianza a través de todas las auditorías
    // evaluadas. Es el "bajar a componentes" que pide el auditor/director
    // para saber DÓNDE está débil el control interno a nivel de organización,
    // no solo el resultado global de una auditoría puntual.
    const perComponent = COSO_COMPONENTS.map(meta => {
      const values = evaluated
        .map(s => s.components.find(c => c.sectionKey === meta.sectionKey)?.confidencePct)
        .filter((v): v is number => v !== null && v !== undefined);
      return {
        sectionKey: meta.sectionKey, label: meta.label, weight: meta.weight,
        avgConfidencePct: values.length > 0 ? Math.round(values.reduce((s, v) => s + v, 0) / values.length) : null,
        auditsWithData: values.length,
      };
    });

    // Sub-componentes (principios) — el nivel más granular, ordenado del más
    // débil al más fuerte para que el director vea de inmediato dónde
    // priorizar remediación a nivel de organización.
    const principleMap = new Map<string, { componentShort: string; label: string; values: number[] }>();
    for (const s of evaluated) {
      for (const c of s.components) {
        for (const p of c.principles) {
          if (p.confidencePct === null) continue;
          if (!principleMap.has(p.short)) principleMap.set(p.short, { componentShort: c.short, label: p.principio, values: [] });
          principleMap.get(p.short)!.values.push(p.confidencePct);
        }
      }
    }
    const perPrinciple = [...principleMap.entries()]
      .map(([short, v]) => ({
        short, label: v.label, componentShort: v.componentShort,
        avgConfidencePct: Math.round(v.values.reduce((s, x) => s + x, 0) / v.values.length),
        auditsWithData: v.values.length,
      }))
      .sort((a, b) => a.avgConfidencePct - b.avgConfidencePct);

    return {
      auditsEvaluated: evaluated.length,
      auditsTotal: totalAuditsOrg,
      avgScore, globalBand,
      distribution,
      perComponent,
      perPrinciple,
      byAudit: scores.map(s => ({
        auditId: s.auditId, auditTitle: s.auditTitle, totalScore: s.totalScore, band: s.band,
        conclusionGlobal: s.conclusionGlobal, conclusionEnfoque: s.conclusionEnfoque,
      })),
    };
  }

  // ─── QAIP y Calidad — resumen para el reporte anual (IIA Std. 8.3) ────────
  // A diferencia de controlInternoGlobal (que sí es "punto en el tiempo"),
  // aquí sí importa el período: se busca la evaluación DECIDIDA cuyo `period`
  // coincide con el año del corte — Std. 8.3 exige comunicación AL MENOS
  // anual, no un estado "actual" ambiguo. Si el corte es MENSUAL/TRIMESTRAL,
  // igual se busca por año (una autoevaluación QAIP es anual por diseño), así
  // que puede repetirse entre varios cortes del mismo año — es lo correcto.
  private async computeQaipSummary(orgId: string, year: number) {
    const periodStr = String(year);
    const assessments = await this.prisma.qaipAssessment.findMany({
      where: { organizationId: orgId, period: periodStr, decidedAt: { not: null } },
      select: {
        id: true, track: true, kind: true, overallResult: true, overallJustification: true,
        nextDueAt: true, decidedAt: true,
        decidedBy: { select: { name: true } },
      },
    });
    return {
      year,
      tracks: assessments.map(a => ({
        track: a.track, kind: a.kind, overallResult: a.overallResult,
        overallJustification: a.overallJustification, nextDueAt: a.nextDueAt,
        decidedAt: a.decidedAt, decidedByName: a.decidedBy?.name ?? null,
      })),
    };
  }

  // ─── Períodos disponibles para el selector ─────────────────────────────────

  async listPeriods(user: AuthUser, periodType: PeriodType) {
    const orgId = user.organizationId;
    const currentKey = getPeriodKey(new Date(), periodType);
    const keys = lastNPeriods(currentKey, periodType, 8);
    const reports = await this.prisma.committeeReport.findMany({
      where: { organizationId: orgId, type: periodType, period: { in: keys } },
      select: { period: true, approvedAt: true, createdAt: true },
    });
    const frozenByKey = new Map(reports.map(r => [r.period, r]));
    return keys.map(key => ({
      key,
      label: getPeriodLabel(key, periodType),
      isCurrent: key === currentKey,
      frozen: frozenByKey.has(key),
      publishedAt: frozenByKey.get(key)?.createdAt ?? null,
    })).reverse();
  }

  // ─── Dashboard principal ───────────────────────────────────────────────────

  async getDashboard(user: AuthUser, periodTypeRaw: string, periodKeyRaw?: string) {
    const orgId = user.organizationId;
    const periodType: PeriodType = isPeriodType(periodTypeRaw) ? periodTypeRaw : await this.getCutFrequency(orgId);
    const today = new Date();
    const currentKey = getPeriodKey(today, periodType);
    const periodKey = periodKeyRaw || currentKey;
    const isCurrent = periodKey === currentKey;

    // Snapshot congelado: si ya se presentó este corte al comité, servir esa foto.
    const existing = await this.prisma.committeeReport.findUnique({
      where: { organizationId_period_type: { organizationId: orgId, period: periodKey, type: periodType } },
    });

    if (existing) {
      const preparer = await this.prisma.user.findUnique({
        where: { id: existing.preparedById },
        select: { name: true },
      });
      return {
        ...(existing.content as Record<string, unknown>),
        meta: {
          frozen: true, isCurrent, periodKey, periodType,
          publishedAt: existing.createdAt,
          preparedByName: preparer?.name ?? null,
        },
      };
    }

    const payload = await this.computeDashboard(user, periodType, periodKey, today);
    return { ...payload, meta: { frozen: false, isCurrent, periodKey, periodType, publishedAt: null, preparedByName: null } };
  }

  /**
   * `viewer` decide qué investigaciones (modo investigación) entran en las cifras: por defecto, las que ve `user`. La foto que
   * se congela para el comité (`publishSnapshot`) se calcula con un visor sin acceso a ninguna, porque después la leen todos
   * los gerentes: una investigación nunca queda dentro de un acta.
   */
  private async computeDashboard(
    user: AuthUser, periodType: PeriodType, periodKey: string, today: Date,
    viewer: Pick<AuthUser, 'id' | 'role' | 'organizationId'> = user,
  ) {
    const orgId = user.organizationId;
    const scope = visibleAuditWhere(viewer);
    const { end: periodEnd } = getPeriodRange(periodKey, periodType);
    const year = getPeriodYear(periodKey, periodType);

    const plan = await this.prisma.auditPlan.findFirst({
      where: { organizationId: orgId, year, status: { not: 'DRAFT' } },
      select: {
        id: true, name: true, year: true, status: true, totalHours: true,
        items: {
          select: {
            id: true, estimatedHours: true, tentativeStartDate: true, tentativeEndDate: true,
            auditEntity: { select: { name: true } },
            auditProject: { select: { name: true } },
            auditableUnit: { select: { name: true } },
            audit: { select: { id: true, title: true, status: true, estimatedHours: true, isInvestigationMode: true, team: { select: { userId: true } } } },
          },
        },
      },
    });
    // Un ítem vinculado a una investigación que el visor no ve no existe para este tablero (ni en el período ni en el universo).
    const planItems = (plan?.items ?? []).filter(i => !i.audit || canSeeAudit(i.audit, viewer));

    const itemsInPeriod = planItems.filter(i => {
      const anchor = i.tentativeEndDate ?? i.tentativeStartDate;
      if (!anchor) return false;
      return getPeriodKey(anchor, periodType) === periodKey;
    });

    const planExecution = await Promise.all(itemsInPeriod.map(async item => {
      const cls = await this.classifyPlanItem(item, periodEnd, today, orgId);
      const name = item.audit?.title ?? item.auditProject?.name ?? item.auditEntity?.name
        ?? item.auditableUnit?.name ?? 'Encargo sin nombre';
      return {
        planItemId: item.id,
        name,
        tentativeStartDate: item.tentativeStartDate,
        tentativeEndDate: item.tentativeEndDate,
        auditId: item.audit?.id ?? null,
        ...cls,
      };
    }));

    const doneOnTime = planExecution.filter(i => i.state === 'DONE_ON_TIME' || i.state === 'DONE_LATE').length;
    const delayed = planExecution.filter(i => i.state === 'IN_PROGRESS_OVERDUE' || i.state === 'NOT_STARTED_OVERDUE').length;
    const atRisk = planExecution.filter(i => i.state === 'IN_PROGRESS_AT_RISK').length;
    const onTrack = planExecution.filter(i => i.state === 'IN_PROGRESS_ON_TRACK').length;
    const notStarted = planExecution.filter(i => i.state === 'NOT_STARTED_ON_TRACK').length;
    const completionPct = planExecution.length > 0
      ? Math.round(planExecution.reduce((s, i) => s + i.pct, 0) / planExecution.length)
      : 0;
    const hoursReal = planExecution.reduce((s, i) => s + i.hoursReal, 0);
    const hoursPlanned = planExecution.reduce((s, i) => s + i.hoursPlanned, 0);

    // Cobertura del universo anual (todo el plan del año, no solo el período)
    const yearTotal = planItems.length;
    const yearDone = plan
      ? (await Promise.all(planItems.map(async i => {
          if (!i.audit) return false;
          const trigger = await this.prisma.workingPaper.findFirst({
            where: { auditId: i.audit.id, isCompletionTrigger: true },
            select: { status: true },
          });
          return !!trigger && TRIGGER_DONE.has(trigger.status);
        }))).filter(Boolean).length
      : 0;

    // KPIs de gobierno (org-wide, punto en el tiempo — no filtrados por período)
    const [overdueActionsCount, openBySeverity, overdueActions, escalatedFindings, totalFindingsYear, closedFindingsYear, materialOpen, recurring] =
      await Promise.all([
        this.prisma.findingAction.count({ where: overdueActionWhere(orgId, scope, today) }), // la lista trae solo las 30 más antiguas
        this.prisma.finding.groupBy({ by: ['severity'], where: { organizationId: orgId, audit: scope, status: APPROVED_OPEN_FINDING as any }, _count: { id: true } }),
        this.prisma.findingAction.findMany({
          where: overdueActionWhere(orgId, scope, today),
          include: { finding: { select: { id: true, title: true, severity: true, status: true } } },
          orderBy: { dueDate: 'asc' }, take: 30,
        }),
        this.prisma.finding.findMany({
          where: { organizationId: orgId, audit: scope, status: APPROVED_OPEN_FINDING as any, escalationLevel: { not: 'NONE' as any } },
          orderBy: [{ severity: 'asc' }, { createdAt: 'asc' }], take: 15,
          select: { id: true, title: true, severity: true, escalationLevel: true, dueDate: true, createdAt: true,
            audit: { select: { id: true, title: true } }, responsible: { select: { name: true } } },
        }),
        this.prisma.finding.count({ where: { organizationId: orgId, audit: scope, createdAt: { gte: new Date(today.getFullYear(), 0, 1) } } }),
        this.prisma.finding.count({ where: { organizationId: orgId, audit: scope, status: 'CLOSED' as any, updatedAt: { gte: new Date(today.getFullYear(), 0, 1) } } }),
        this.prisma.finding.count({ where: { organizationId: orgId, audit: scope, isMaterial: true, status: APPROVED_OPEN_FINDING as any } }),
        this.prisma.finding.findMany({
          where: { organizationId: orgId, audit: scope, isRecurring: true, status: APPROVED_OPEN_FINDING as any },
          take: 5, orderBy: { createdAt: 'desc' },
          select: { id: true, title: true, audit: { select: { title: true } } },
        }),
      ]);

    const unapprovedFindings = await this.prisma.finding.count({ where: { organizationId: orgId, audit: scope, status: { in: ['DRAFT', 'IN_REVIEW'] } } });
    const controlInternoGlobal = await this.computeControlInternoGlobal(orgId, scope);
    const qaip = await this.computeQaipSummary(orgId, year);

    // Extensiones de rentabilidad/capacidad agregada (roadmap pendiente desde
    // 2026-08-23) — mismo dato ya expuesto en Cartera (por encargo) y en
    // Capacidad → Firma (@Roles(CAE)), ahora agregado a nivel organización y
    // embebido en el payload de Comité (@Roles(AUDIT_MANAGER)). Precedente ya
    // existente: `planExecution` mezcla financieros por-encargo en este mismo
    // payload — este es el mismo tipo de cruce de límite de rol, a propósito.
    const [orgProfitability, firmUtilization] = await Promise.all([
      this.profitability.getOrgWideProfitability(orgId, periodEnd),
      this.capacity.getFirmDashboard(year, { ...user, id: viewer.id, role: viewer.role } as AuthUser),
    ]);

    const openSevSet = new Set(openBySeverity.map((f: any) => f.severity));
    const riskPosture = openSevSet.has('CRITICAL') ? 'CRITICAL'
      : openSevSet.has('HIGH') ? 'HIGH'
      : openSevSet.has('MEDIUM') ? 'MEDIUM'
      : openSevSet.size > 0 ? 'LOW' : 'NONE';
    const openFindingsTotal = openBySeverity.reduce((s: number, f: any) => s + f._count.id, 0);
    const criticalOpen = openBySeverity.find((f: any) => f.severity === 'CRITICAL')?._count.id ?? 0;

    // Tendencia — cumplimiento del plan en los últimos 4 cortes
    const trendKeys = lastNPeriods(periodKey, periodType, 4);
    const trend = await Promise.all(trendKeys.map(async key => {
      if (key === periodKey) {
        return { period: key, label: getPeriodLabel(key, periodType), completionPct, isCurrent: true, hasData: planExecution.length > 0 };
      }
      const snap = await this.prisma.committeeReport.findUnique({
        where: { organizationId_period_type: { organizationId: orgId, period: key, type: periodType } },
        select: { content: true },
      });
      if (snap) {
        const c = snap.content as any;
        return { period: key, label: getPeriodLabel(key, periodType), completionPct: c?.summary?.completionPct ?? 0, isCurrent: false, hasData: true };
      }
      // Corte pasado sin snapshot (anterior a esta funcionalidad) — no inventar dato.
      return { period: key, label: getPeriodLabel(key, periodType), completionPct: 0, isCurrent: false, hasData: false };
    }));

    return {
      riskPosture,
      period: { key: periodKey, type: periodType, label: getPeriodLabel(periodKey, periodType) },
      plan: plan ? { id: plan.id, name: plan.name, year: plan.year, status: plan.status } : null,
      summary: {
        completionPct,
        doneOnTime, delayed, atRisk, onTrack, notStarted,
        totalItemsInPeriod: planExecution.length,
        hoursReal, hoursPlanned,
        universeCoveragePct: yearTotal > 0 ? Math.round((yearDone / yearTotal) * 100) : 0,
        universeDone: yearDone, universeTotal: yearTotal,
      },
      kpis: {
        openFindings: openFindingsTotal,
        unapprovedFindings,
        criticalOpen,
        materialOpen,
        overdueActionsCount,
        resolutionRateYtd: totalFindingsYear > 0 ? Math.round((closedFindingsYear / totalFindingsYear) * 100) : 0,
      },
      openBySeverity: Object.fromEntries(openBySeverity.map((f: any) => [f.severity, f._count.id])),
      controlInternoGlobal,
      qaip,
      orgProfitability,
      firmUtilization,
      planExecution,
      trend,
      overdueActions,
      escalatedFindings,
      recurringFindings: recurring,
    };
  }

  // ─── Cerrar corte del comité (congelar snapshot) ───────────────────────────

  async publishSnapshot(user: AuthUser, periodTypeRaw: string, periodKeyRaw: string) {
    if (!isPeriodType(periodTypeRaw)) throw new BadRequestException('periodType inválido');
    const orgId = user.organizationId;
    const today = new Date();
    // Modo investigación (2026-10-25): el acta del comité no incluye investigaciones. La foto se calcula con un visor sin acceso a
    // ninguna (ni siquiera la ve completa quien la publica, aunque sea CAE) porque luego la sirve a todos los gerentes.
    const snapshotViewer = { id: '__acta-del-comite__', role: 'AUDIT_MANAGER', organizationId: orgId };
    const payload = await this.computeDashboard(user, periodTypeRaw, periodKeyRaw, today, snapshotViewer);

    // Un acta cerrada no se reemplaza: conservaba la fecha original con cifras de otro día.
    const existing = await this.prisma.committeeReport.findUnique({
      where:  { organizationId_period_type: { organizationId: orgId, period: periodKeyRaw, type: periodTypeRaw } },
      select: { id: true },
    });
    if (existing) throw new ConflictException('Este corte ya está cerrado: el acta no se puede reemplazar.');

    const report = await this.prisma.committeeReport.upsert({
      where: { organizationId_period_type: { organizationId: orgId, period: periodKeyRaw, type: periodTypeRaw } },
      create: {
        organizationId: orgId, period: periodKeyRaw, type: periodTypeRaw,
        content: payload as any, preparedById: user.id,
      },
      update: {
        content: payload as any, preparedById: user.id,
      },
    });
    return { id: report.id, period: report.period, publishedAt: report.createdAt };
  }
}
