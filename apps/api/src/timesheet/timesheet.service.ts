import {
  Injectable, NotFoundException, ForbiddenException, BadRequestException,
} from '@nestjs/common';
import { TimeEntryCategory, TimeEntryLogAction } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/jwt.strategy';
import {
  CreateTimesheetEntryDto, BulkCreateTimesheetEntryDto, UpdateTimesheetEntryDto,
  QueryTimesheetEntriesDto, QueryTimesheetReportDto, TimesheetReportGroupBy,
} from './dto/timesheet.dto';
import { recalculateAuditActualHours } from '../audits/audit-hours.util';
import { assertDailyHoursCap, assertValidHours, assertTimeAnchorsInOrg, completeTimeAnchors } from './daily-hours-cap.util';
import { assertEntryEditable, prepareEntryDeletion } from '../collections/invoiced-hours.guard';
import { hiddenAuditIds, RESTRICTED_AUDIT_TITLE } from '../common/utils/investigation-scope.util';
import { todayInSalvador } from './hours-close.calendar';
import {
  assertPeriodsOpen, validateEntryRules, validateCategoryLinkage, mergeEntryChanges, entrySnapshot, logEntryChange, logEntryChanges, TX_OPTIONS,
  ENTRY_PUBLIC_SELECT,
} from './hours-close.util';

// Mismo criterio de jerarquía que RolesGuard (apps/api/src/common/guards/roles.guard.ts).
// Se replica aquí (en vez de importarlo) porque el guard no lo exporta — solo lo usa internamente.
const ROLE_HIERARCHY: Record<string, number> = {
  SUPER_ADMIN: 100,
  ADMIN: 90,
  CAE: 80,
  AUDIT_MANAGER: 70,
  SENIOR_AUDITOR: 60,
  AUDITOR: 50,
  AUDITEE: 20,
  READ_ONLY: 10,
};

// Categorías que cuelgan de un encargo/ítem de plan (facturables o no al cliente).
const AUDIT_LINKED_CATEGORIES = new Set<TimeEntryCategory>([
  TimeEntryCategory.CLIENT_BILLABLE,
  TimeEntryCategory.CLIENT_NON_BILLABLE,
]);

// Ausencias — no cuentan como "trabajo administrativo" en la vista de asistencia.
const LEAVE_CATEGORIES = new Set<TimeEntryCategory>([
  TimeEntryCategory.VACATION,
  TimeEntryCategory.SICK_LEAVE,
  TimeEntryCategory.PERSONAL_LEAVE,
]);

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

@Injectable()
export class TimesheetService {
  constructor(private prisma: PrismaService) {}

  // ── Helpers ────────────────────────────────────────────────────────────────
  private isManagerOrAbove(user: AuthUser): boolean {
    return (ROLE_HIERARCHY[user.role] ?? 0) >= ROLE_HIERARCHY.AUDIT_MANAGER;
  }

  /**
   * Regla XOR de negocio (no se puede expresar en el esquema Prisma):
   * - Categorías ligadas a cliente (CLIENT_BILLABLE / CLIENT_NON_BILLABLE) requieren
   *   al menos un ancla (auditId o planItemId).
   * - El resto de categorías (ADMIN, TRAINING, VACATION, etc.) no puede traer ninguna
   *   de las dos — esas horas no cuelgan de ningún encargo.
   * Devuelve un mensaje de error si la entrada es inválida, o null si es válida.
   */
  private validateCategoryLinkage(dto: {
    category: TimeEntryCategory; auditId?: string; planItemId?: string;
  }): string | null {
    return validateCategoryLinkage(dto);
  }

  // ── POST /timesheet/entries ───────────────────────────────────────────────
  async createEntry(dto: CreateTimesheetEntryDto, user: AuthUser) {
    const error = this.validateCategoryLinkage(dto);
    if (error) throw new BadRequestException(error);
    assertValidHours(dto.hours);
    await assertTimeAnchorsInOrg(this.prisma, user, [dto]);
    // Una sola definición de encargo/ítem de plan (ver completeTimeAnchors): el plan, su reporte y el encargo cuentan las mismas horas.
    const anchors = await completeTimeAnchors(this.prisma, dto);

    await assertDailyHoursCap(this.prisma, user.id, new Map([[dto.workDate, dto.hours]]));

    // El candado del mes, la comprobación de "mes abierto", la escritura y la bitácora van en UNA transacción.
    const entry = await this.prisma.$transaction(async (tx) => {
      const settings = await assertPeriodsOpen(tx, user.organizationId, user.id, [dto.workDate]);
      const ruleError = validateEntryRules(dto, settings.enabled);
      if (ruleError) throw new BadRequestException(ruleError);
      const created = await tx.timeEntry.create({
        data: {
          organizationId: user.organizationId,
          userId:         user.id,
          auditId:        anchors.auditId,
          planItemId:     anchors.planItemId,
          workDate:       new Date(dto.workDate),
          hours:          dto.hours,
          description:    dto.description,
          category:       dto.category,
          nonBillableReason: dto.nonBillableReason ?? null,
        },
      });
      await logEntryChange(tx, {
        organizationId: user.organizationId, userId: user.id, actorId: user.id,
        action: TimeEntryLogAction.CREATE, timeEntryId: created.id, after: entrySnapshot(created),
      });
      return created;
    }, TX_OPTIONS);
    await recalculateAuditActualHours(this.prisma, anchors.auditId);
    return entry;
  }

  // ── POST /timesheet/entries/bulk ──────────────────────────────────────────
  async createEntriesBulk(dto: BulkCreateTimesheetEntryDto, user: AuthUser) {
    const errors: { index: number; error: string }[] = [];
    dto.entries.forEach((entry, index) => {
      const error = this.validateCategoryLinkage(entry);
      if (error) errors.push({ index, error });
    });

    if (errors.length > 0) {
      throw new BadRequestException({
        message: 'Una o más entradas del lote son inválidas',
        errors,
      });
    }

    dto.entries.forEach((entry) => assertValidHours(entry.hours));
    await assertTimeAnchorsInOrg(this.prisma, user, dto.entries);
    const anchorsOf = await Promise.all(dto.entries.map((e) => completeTimeAnchors(this.prisma, e)));

    const hoursByDate = new Map<string, number>();
    for (const entry of dto.entries) {
      hoursByDate.set(entry.workDate, (hoursByDate.get(entry.workDate) ?? 0) + entry.hours);
    }
    await assertDailyHoursCap(this.prisma, user.id, hoursByDate);

    const created = await this.prisma.$transaction(async (tx) => {
      const settings = await assertPeriodsOpen(tx, user.organizationId, user.id, dto.entries.map((e) => e.workDate));
      const ruleErrors: { index: number; error: string }[] = [];
      dto.entries.forEach((entry, index) => {
        const error = validateEntryRules(entry, settings.enabled);
        if (error) ruleErrors.push({ index, error });
      });
      if (ruleErrors.length > 0) {
        throw new BadRequestException({ message: 'Una o más entradas del lote son inválidas', errors: ruleErrors });
      }
      const rows = await tx.timeEntry.createManyAndReturn({
        data: dto.entries.map((entry, i) => ({
          organizationId: user.organizationId,
          userId:         user.id,
          auditId:        anchorsOf[i].auditId,
          planItemId:     anchorsOf[i].planItemId,
          workDate:       new Date(entry.workDate),
          hours:          entry.hours,
          description:    entry.description,
          category:       entry.category,
          nonBillableReason: entry.nonBillableReason ?? null,
        })),
      });
      await logEntryChanges(tx, rows.map((row) => ({
        organizationId: user.organizationId, userId: user.id, actorId: user.id,
        action: TimeEntryLogAction.CREATE, timeEntryId: row.id, after: entrySnapshot(row),
      })));
      return rows;
    }, TX_OPTIONS);

    const affectedAuditIds = [...new Set(anchorsOf.map((a) => a.auditId).filter((v): v is string => !!v))];
    await Promise.all(affectedAuditIds.map((id) => recalculateAuditActualHours(this.prisma, id)));

    return { created: created.length };
  }

  // ── GET /timesheet/entries ────────────────────────────────────────────────
  async getMyEntries(query: QueryTimesheetEntriesDto, user: AuthUser) {
    const where: any = {
      organizationId: user.organizationId,
      userId:         user.id,
    };
    if (query.dateFrom || query.dateTo) {
      where.workDate = {};
      if (query.dateFrom) where.workDate.gte = new Date(query.dateFrom);
      if (query.dateTo)   where.workDate.lte = new Date(query.dateTo);
    }
    if (query.category) where.category = query.category;
    if (query.auditId)  where.auditId = query.auditId;

    return this.prisma.timeEntry.findMany({
      where, orderBy: { workDate: 'desc' }, select: { ...ENTRY_PUBLIC_SELECT, audit: { select: { title: true } } },
    });
  }

  // ── PATCH /timesheet/entries/:id ──────────────────────────────────────────
  /** Edita una hora PROPIA mientras su mes esté abierto. Pasado el cierre se pide un ajuste (HoursCloseService). */
  async updateEntry(id: string, dto: UpdateTimesheetEntryDto, user: AuthUser) {
    const entry = await this.prisma.timeEntry.findUnique({ where: { id } });
    if (!entry || entry.organizationId !== user.organizationId) throw new NotFoundException();
    if (entry.userId !== user.id) throw new ForbiddenException('Solo puedes editar tus propias entradas');

    const merged = mergeEntryChanges(entry, dto);
    const linkError = this.validateCategoryLinkage({
      category: merged.category, auditId: merged.auditId ?? undefined, planItemId: merged.planItemId ?? undefined,
    });
    if (linkError) throw new BadRequestException(linkError);
    assertValidHours(merged.hours);
    await assertTimeAnchorsInOrg(this.prisma, user, [merged]);
    const anchors = await completeTimeAnchors(this.prisma, merged);
    await assertDailyHoursCap(this.prisma, user.id, new Map([[merged.workDate, merged.hours]]), [id]);

    const updated = await this.prisma.$transaction(async (tx) => {
      const settings = await assertPeriodsOpen(tx, user.organizationId, user.id, [entry.workDate, merged.workDate]);
      // Una hora ya facturada no se edita aunque el cierre de horas esté apagado (Fase 4).
      await assertEntryEditable(tx, user.organizationId, id, { showInvoice: false });
      // Una hora no facturable de antes de este cambio no tiene motivo: editarle solo las horas o la fecha no debe exigirle uno.
      const legacyNoReason = entry.category === TimeEntryCategory.CLIENT_NON_BILLABLE && !entry.nonBillableReason
        && dto.category === undefined && dto.nonBillableReason === undefined;
      const ruleError = validateEntryRules(merged, settings.enabled, { allowMissingReason: legacyNoReason });
      if (ruleError) throw new BadRequestException(ruleError);
      const row = await tx.timeEntry.update({
        where: { id },
        data: {
          workDate: new Date(merged.workDate), hours: merged.hours, category: merged.category,
          description: merged.description, auditId: anchors.auditId ?? null, planItemId: anchors.planItemId ?? null,
          nonBillableReason: merged.nonBillableReason,
        },
      });
      await logEntryChange(tx, {
        organizationId: user.organizationId, userId: user.id, actorId: user.id,
        action: TimeEntryLogAction.UPDATE, timeEntryId: id, before: entrySnapshot(entry), after: entrySnapshot(row),
      });
      return row;
    }, TX_OPTIONS);

    const auditIds = new Set([entry.auditId, updated.auditId].filter((v): v is string => !!v));
    await Promise.all([...auditIds].map((auditId) => recalculateAuditActualHours(this.prisma, auditId)));
    return updated;
  }

  // ── DELETE /timesheet/entries/:id ─────────────────────────────────────────
  async deleteEntry(id: string, user: AuthUser) {
    const entry = await this.prisma.timeEntry.findUnique({ where: { id } });
    if (!entry || entry.organizationId !== user.organizationId) throw new NotFoundException();
    if (entry.userId !== user.id) throw new ForbiddenException('Solo puedes eliminar tus propias entradas');
    await this.prisma.$transaction(async (tx) => {
      await assertPeriodsOpen(tx, user.organizationId, user.id, [entry.workDate]);
      await prepareEntryDeletion(tx, user.organizationId, [id], { showInvoice: false });
      await tx.timeEntry.delete({ where: { id } });
      await logEntryChange(tx, {
        organizationId: user.organizationId, userId: user.id, actorId: user.id,
        action: TimeEntryLogAction.DELETE, timeEntryId: id, before: entrySnapshot(entry),
      });
    }, TX_OPTIONS);
    await recalculateAuditActualHours(this.prisma, entry.auditId);
    return { deleted: true };
  }

  // ── GET /timesheet/my-assignments ─────────────────────────────────────────
  async getMyAssignments(user: AuthUser) {
    return this.prisma.auditTeam.findMany({
      where:   { userId: user.id },
      include: { audit: { select: { id: true, title: true } } },
      orderBy: { assignedAt: 'desc' },
    });
  }

  // ── GET /timesheet/report ─────────────────────────────────────────────────
  async getReport(query: QueryTimesheetReportDto, user: AuthUser) {
    const isManagerPlus = this.isManagerOrAbove(user);

    const where: any = { organizationId: user.organizationId };
    if (isManagerPlus) {
      if (query.userId) where.userId = query.userId;
    } else {
      // Auditores rasos solo ven su propio consolidado — se ignora cualquier userId del query.
      where.userId = user.id;
    }
    if (query.dateFrom || query.dateTo) {
      where.workDate = {};
      if (query.dateFrom) where.workDate.gte = new Date(query.dateFrom);
      if (query.dateTo)   where.workDate.lte = new Date(query.dateTo);
    }
    if (query.category) where.category = query.category;
    if (query.auditId)  where.auditId = query.auditId;
    // Modo investigación (2026-10-25): filtrar por una investigación ajena entregaba quién trabajó en ella y cuántas horas.
    if (query.auditId && (await hiddenAuditIds(this.prisma, [query.auditId], user)).size > 0) {
      throw new ForbiddenException('Acceso restringido — modo investigación');
    }

    if (query.groupBy === TimesheetReportGroupBy.PLAN) {
      if (!query.planId) throw new BadRequestException('planId es requerido para groupBy=plan');
      const planItems = await this.prisma.auditPlanItem.findMany({
        where:  { planId: query.planId, plan: { organizationId: user.organizationId } },
        select: { id: true },
      });
      where.planItemId = { in: planItems.map((i) => i.id) };
    }

    // Totales generales (facturable vs no facturable) sobre el mismo filtro,
    // independientes de la dimensión de agrupación elegida.
    const categoryTotals = await this.prisma.timeEntry.groupBy({
      by: ['category'],
      where,
      _sum: { hours: true },
    });
    let billableHours = 0;
    let nonBillableHours = 0;
    for (const row of categoryTotals) {
      const hours = row._sum.hours ?? 0;
      if (row.category === TimeEntryCategory.CLIENT_BILLABLE) billableHours += hours;
      else nonBillableHours += hours;
    }
    const totals = {
      billableHours,
      nonBillableHours,
      totalHours: billableHours + nonBillableHours,
    };

    let breakdown: any[];

    switch (query.groupBy) {
      case TimesheetReportGroupBy.USER: {
        const rows = await this.prisma.timeEntry.groupBy({
          by: ['userId', 'category'],
          where,
          _sum: { hours: true },
        });
        const userIds = [...new Set(rows.map((r) => r.userId))];
        const users = await this.prisma.user.findMany({
          where:  { id: { in: userIds }, organizationId: user.organizationId },
          select: { id: true, name: true, email: true },
        });
        breakdown = rows.map((r) => ({
          userId:   r.userId,
          userName: users.find((u) => u.id === r.userId)?.name ?? r.userId,
          category: r.category,
          hours:    r._sum.hours ?? 0,
        }));
        break;
      }

      case TimesheetReportGroupBy.AUDIT: {
        const rows = await this.prisma.timeEntry.groupBy({
          by: ['auditId', 'category'],
          where,
          _sum: { hours: true },
        });
        const auditIds = [...new Set(rows.map((r) => r.auditId).filter((v): v is string => !!v))];
        const audits = await this.prisma.audit.findMany({
          where:  { id: { in: auditIds }, organizationId: user.organizationId },
          select: { id: true, title: true },
        });
        const hidden = await hiddenAuditIds(this.prisma, auditIds, user);
        breakdown = rows.map((r) => ({
          auditId:    r.auditId,
          auditTitle: r.auditId
            ? (hidden.has(r.auditId) ? RESTRICTED_AUDIT_TITLE : (audits.find((a) => a.id === r.auditId)?.title ?? r.auditId))
            : 'Sin encargo',
          category:   r.category,
          hours:      r._sum.hours ?? 0,
        }));
        break;
      }

      case TimesheetReportGroupBy.PLAN: {
        const rows = await this.prisma.timeEntry.groupBy({
          by: ['planItemId', 'category'],
          where,
          _sum: { hours: true },
        });
        const planItemIds = [...new Set(rows.map((r) => r.planItemId).filter((v): v is string => !!v))];
        const planItems = await this.prisma.auditPlanItem.findMany({
          where:  { id: { in: planItemIds }, plan: { organizationId: user.organizationId } },
          include: {
            auditEntity:  { select: { id: true, name: true } },
            auditProject: { select: { id: true, name: true, correlative: true } },
          },
        });
        breakdown = rows.map((r) => {
          const item = r.planItemId ? planItems.find((p) => p.id === r.planItemId) : undefined;
          const label = item
            ? (item.auditProject?.name ?? item.auditEntity?.name ?? item.id)
            : 'Sin ítem de plan';
          return {
            planItemId:    r.planItemId,
            planItemLabel: label,
            category:      r.category,
            hours:         r._sum.hours ?? 0,
          };
        });
        break;
      }

      case TimesheetReportGroupBy.DATE:
      default: {
        const entries = await this.prisma.timeEntry.findMany({
          where,
          select: { workDate: true, hours: true, category: true },
        });
        const map = new Map<string, Map<TimeEntryCategory, number>>();
        for (const e of entries) {
          const dateKey = e.workDate.toISOString().slice(0, 10);
          if (!map.has(dateKey)) map.set(dateKey, new Map());
          const catMap = map.get(dateKey)!;
          catMap.set(e.category, (catMap.get(e.category) ?? 0) + e.hours);
        }
        breakdown = [];
        for (const [date, catMap] of [...map.entries()].sort(([a], [b]) => a.localeCompare(b))) {
          for (const [category, hours] of catMap.entries()) {
            breakdown.push({ date, category, hours });
          }
        }
        break;
      }
    }

    return { groupBy: query.groupBy, breakdown, totals };
  }

  // ── GET /timesheet/attendance — calendario diario: encargos, administrativas y festivos ──
  async getAttendance(targetUserId: string | undefined, year: number, month: number, user: AuthUser) {
    if (!year || !month) throw new BadRequestException('Los parámetros "year" y "month" son requeridos');

    // Igual criterio que getReport: managers+ pueden ver a cualquiera de la org,
    // el resto solo se ve a sí mismo (se ignora cualquier userId ajeno del query).
    const isManagerPlus = this.isManagerOrAbove(user);
    const userId = isManagerPlus && targetUserId ? targetUserId : user.id;

    const targetUser = await this.prisma.user.findFirst({
      where: { id: userId, organizationId: user.organizationId },
      select: { id: true, name: true },
    });
    if (!targetUser) throw new NotFoundException('Usuario no encontrado en esta organización');

    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    const monthEnd = new Date(Date.UTC(year, month, 1));
    const daysInMonth = Math.round((monthEnd.getTime() - monthStart.getTime()) / 86_400_000);

    const [entries, holidayByDate] = await Promise.all([
      this.prisma.timeEntry.findMany({
        where: { organizationId: user.organizationId, userId, workDate: { gte: monthStart, lt: monthEnd } },
        select: { workDate: true, hours: true, category: true },
      }),
      this.holidaysBetween(user.organizationId, monthStart, monthEnd),
    ]);
    const entriesByDate = new Map<string, { billable: number; admin: number; leave: number }>();
    for (const e of entries) {
      const key = e.workDate.toISOString().slice(0, 10);
      const bucket = entriesByDate.get(key) ?? { billable: 0, admin: 0, leave: 0 };
      if (AUDIT_LINKED_CATEGORIES.has(e.category)) bucket.billable += e.hours;
      else if (LEAVE_CATEGORIES.has(e.category)) bucket.leave += e.hours;
      else bucket.admin += e.hours;
      entriesByDate.set(key, bucket);
    }

    const todayKey = todayInSalvador();

    const days: {
      date: string; dayOfWeek: number; isWeekend: boolean; isHoliday: boolean; holidayLabel: string | null;
      isFuture: boolean; billableHours: number; adminHours: number; leaveHours: number; totalHours: number; hasGap: boolean;
    }[] = [];
    let totalBillable = 0, totalAdmin = 0, totalLeave = 0, gapDays = 0, holidayDays = 0, weekendDays = 0;

    for (let i = 0; i < daysInMonth; i++) {
      const d = new Date(Date.UTC(year, month - 1, 1 + i));
      const dateKey = d.toISOString().slice(0, 10);
      const dayOfWeek = d.getUTCDay();
      const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
      const isFuture = dateKey > todayKey;
      const holidayLabel = holidayByDate.get(dateKey) ?? null;
      const isHoliday = holidayLabel !== null;
      const bucket = entriesByDate.get(dateKey) ?? { billable: 0, admin: 0, leave: 0 };
      const totalHours = bucket.billable + bucket.admin + bucket.leave;
      const hasGap = !isWeekend && !isHoliday && !isFuture && totalHours === 0;

      totalBillable += bucket.billable;
      totalAdmin += bucket.admin;
      totalLeave += bucket.leave;
      if (isHoliday) holidayDays++;
      else if (isWeekend) weekendDays++;
      if (hasGap) gapDays++;

      days.push({
        date: dateKey, dayOfWeek, isWeekend, isHoliday, holidayLabel, isFuture,
        billableHours: round2(bucket.billable), adminHours: round2(bucket.admin), leaveHours: round2(bucket.leave),
        totalHours: round2(totalHours), hasGap,
      });
    }

    return {
      userId: targetUser.id, userName: targetUser.name, year, month,
      days,
      summary: {
        totalBillable: round2(totalBillable), totalAdmin: round2(totalAdmin), totalLeave: round2(totalLeave),
        holidayDays, weekendDays, gapDays,
      },
    };
  }

  /** Feriados del rango (fecha → nombre), incluidos los que se repiten cada año aunque se hayan guardado en un año anterior. */
  private async holidaysBetween(organizationId: string, gte: Date, lt: Date): Promise<Map<string, string>> {
    const rows = await this.prisma.holidayConfig.findMany({
      where: { organizationId, active: true },
      select: { date: true, label: true, recurring: true },
    });
    const out = new Map<string, string>();
    for (let d = new Date(gte); d < lt; d.setUTCDate(d.getUTCDate() + 1)) {
      const key = d.toISOString().slice(0, 10);
      const hit = rows.find((h) => h.date.toISOString().slice(0, 10) === key)
        ?? rows.find((h) => h.recurring && h.date.toISOString().slice(5, 10) === key.slice(5));
      if (hit) out.set(key, hit.label);
    }
    return out;
  }

  // ── GET /timesheet/distribution — 3 secciones + % para un rango de fechas ───
  // Sección 1 "A Clientes": AUDIT_LINKED_CATEGORIES. Sección 2 "Administrativas":
  // ADMIN/TRAINING/BUSINESS_DEVELOPMENT/OTHER_NON_BILLABLE. Sección 3 "Otras":
  // LEAVE_CATEGORIES + festivos convertidos a horas-equivalente. Mapeo confirmado
  // explícitamente por el usuario (2026-08-22) — Capacitación y Desarrollo de
  // Negocio van en Administrativas, no en Otras.
  async getDistribution(targetUserId: string | undefined, dateFrom: string, dateTo: string, user: AuthUser) {
    if (!dateFrom || !dateTo) throw new BadRequestException('Los parámetros "dateFrom" y "dateTo" son requeridos');

    const isManagerPlus = this.isManagerOrAbove(user);
    const userId = isManagerPlus && targetUserId ? targetUserId : user.id;

    const targetUser = await this.prisma.user.findFirst({
      where: { id: userId, organizationId: user.organizationId },
      select: { id: true, name: true },
    });
    if (!targetUser) throw new NotFoundException('Usuario no encontrado en esta organización');

    const rangeStart = new Date(`${dateFrom}T00:00:00.000Z`);
    const rangeEnd = new Date(`${dateTo}T00:00:00.000Z`);
    rangeEnd.setUTCDate(rangeEnd.getUTCDate() + 1); // inclusivo del último día

    const [entries, holidayMap] = await Promise.all([
      this.prisma.timeEntry.findMany({
        where: { organizationId: user.organizationId, userId, workDate: { gte: rangeStart, lt: rangeEnd } },
        select: { hours: true, category: true },
      }),
      this.holidaysBetween(user.organizationId, rangeStart, rangeEnd),
    ]);
    const holidays = [...holidayMap.keys()].map((key) => ({ date: new Date(`${key}T00:00:00.000Z`) }));

    let clienteHours = 0, administrativasHours = 0, leaveHours = 0;
    for (const e of entries) {
      if (AUDIT_LINKED_CATEGORIES.has(e.category)) clienteHours += e.hours;
      else if (LEAVE_CATEGORIES.has(e.category)) leaveHours += e.hours;
      else administrativasHours += e.hours;
    }

    // Festivos → horas-equivalente, usando standardDailyHours del perfil de
    // disponibilidad del AÑO de cada festivo. Nunca se inventa un default — un
    // festivo cuyo año no tiene perfil configurado se cuenta aparte, no se
    // fuerza a 8h, para no fabricar un número que no está respaldado por datos.
    const holidayYears = [...new Set(holidays.map((h) => h.date.getUTCFullYear()))];
    const profiles = holidayYears.length > 0
      ? await this.prisma.userAvailabilityProfile.findMany({
          where: { organizationId: user.organizationId, userId, year: { in: holidayYears } },
          select: { year: true, standardDailyHours: true },
        })
      : [];
    const dailyHoursByYear = new Map(profiles.map((p) => [p.year, p.standardDailyHours]));

    let holidayHours = 0;
    let holidayDaysWithoutProfile = 0;
    for (const h of holidays) {
      const daily = dailyHoursByYear.get(h.date.getUTCFullYear());
      if (daily !== undefined) holidayHours += daily;
      else holidayDaysWithoutProfile++;
    }

    const otrasHours = leaveHours + holidayHours;
    const totalHours = clienteHours + administrativasHours + otrasHours;
    const pct = (n: number) => (totalHours > 0 ? round2((n / totalHours) * 100) : null);

    return {
      userId: targetUser.id, userName: targetUser.name, dateFrom, dateTo,
      clienteHours: round2(clienteHours),
      administrativasHours: round2(administrativasHours),
      otrasHours: round2(otrasHours),
      otrasBreakdown: {
        leaveHours: round2(leaveHours), holidayHours: round2(holidayHours),
        holidayDays: holidays.length, holidayDaysWithoutProfile,
      },
      totalHours: round2(totalHours),
      pctCliente: pct(clienteHours),
      pctAdministrativas: pct(administrativasHours),
      pctOtras: pct(otrasHours),
    };
  }
}
