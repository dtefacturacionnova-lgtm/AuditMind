import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/jwt.strategy';
import { AuditStatus } from '@prisma/client';
import { PdfService } from '../pdf/pdf.service';
import type { PaperFormat } from '../pdf/paper';
import { renderAuditReportBody, renderFindingBody } from '../pdf/pdf-templates';
import { assertInvestigationAccess, INVESTIGATION_SELECT, visibleAuditWhere } from '../common/utils/investigation-scope.util';
import { effectivePbcItems } from '../common/utils/pbc-counts.util';
import { packageProgress } from '../pbc/pbc-items.util';
import { isPaperLocked } from '../common/utils/paper-lock.util';

/** Valor de PT-FIN-DICT S6 → opinión del reporte. */
const DICTAMEN_OPINION: Record<string, string> = {
  'SIN_MODIFICAR':                 'OPINION_SIN_MODIFICAR',
  'SALVEDAD_INCORRECCIÓN_MATERIAL': 'OPINION_CON_SALVEDAD',
  'OPINION_ADVERSA':               'OPINION_ADVERSA',
  'ABSTENCIÓN_DE_OPINIÓN':         'OPINION_ABSTENCION',
};

export type ReportMode = 'preliminary' | 'final';

/** Estados de hallazgo que no salen en el informe final. */
const SIN_APROBAR = ['DRAFT', 'IN_REVIEW'];

@Injectable()
export class ReportsService {
  constructor(
    private prisma: PrismaService,
    private pdf: PdfService,
  ) {}

  // ─── PDF — Audit report ─────────────────────────────────────────────────────
  async generateAuditPdf(auditId: string, user: AuthUser, paper: PaperFormat = 'Letter', mode: ReportMode = 'final'): Promise<Buffer> {
    const data = await this.getAuditReport(auditId, user, mode);
    const code = data.audit.id.slice(0, 8);
    const borrador = mode === 'preliminary';

    const body = renderAuditReportBody({
      audit: { ...data.audit, code },
      findings: data.findings,
      workingPapers: data.workingPapers,
      opinion: data.overallOpinion,
      preliminary: borrador,
      opinionDraft: !!data.opinionDraft,
    });

    return this.pdf.generateBranded({
      title:    `${borrador ? 'BORRADOR — ' : ''}Informe de Auditoría — ${code}`,
      subtitle: data.audit.title,
      body,
      options:  {
        printPageNumbers: true,
        format: paper,
        cover: true, // portada con el logo oficial y el aviso de derechos completo
        footerNote: [borrador ? 'BORRADOR' : null, code, data.audit.title].filter(Boolean).join(' — '),
      },
    });
  }

  async generateFindingPdf(findingId: string, user: AuthUser, paper: PaperFormat = 'Letter'): Promise<Buffer> {
    const finding = await this.prisma.finding.findFirst({
      where:   { id: findingId, organizationId: user.organizationId },
      include: { audit: { select: { id: true, title: true, ...INVESTIGATION_SELECT } } },
    });
    if (!finding) throw new NotFoundException('Hallazgo no encontrado');
    // Modo investigación (2026-10-25): el PDF de un hallazgo de una investigación ajena es el hallazgo completo.
    assertInvestigationAccess((finding as unknown as { audit: { isInvestigationMode: boolean; team: Array<{ userId: string }> } }).audit, user);

    const auditMeta = {
      title: (finding as unknown as { audit: { title: string } }).audit.title,
      code:  (finding as unknown as { audit: { id: string } }).audit.id.slice(0, 8),
    };

    const body = renderFindingBody({
      finding: {
        id:                 finding.id,
        title:              finding.title,
        severity:           finding.severity,
        status:             finding.status,
        condition:          finding.condition,
        criteria:           finding.criteria,
        cause:              finding.cause,
        effect:             finding.effect,
        risk:               finding.risk,
        recommendation:     finding.recommendation,
        managementResponse: finding.managementResponse,
        isMaterial:         finding.isMaterial,
        normativeReference: finding.normativeReference,
        normativeArticle:   finding.normativeArticle,
        effectAmount:       finding.effectAmount?.toString() ?? null,
        dueDate:            finding.dueDate?.toISOString() ?? null,
        audit:              auditMeta,
      },
    });

    return this.pdf.generateBranded({
      title:    finding.title,
      subtitle: `Hallazgo · ${auditMeta.code} — ${auditMeta.title}`,
      body,
      options:  {
        printPageNumbers: true,
        format: paper,
        footerNote: `${auditMeta.code} — ${auditMeta.title}`,
      },
    });
  }

  // ─── Reporte completo de una auditoría ───────────────────────────────────────
  async getAuditReport(auditId: string, user: AuthUser, mode: ReportMode = 'final') {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const audit: any = await this.prisma.audit.findFirst({
      where: { id: auditId, organizationId: user.organizationId },
      include: {
        auditEntity: { select: { name: true, category: true, responsible: true } },
        organization: { select: { name: true, logoUrl: true } },
        team: {
          include: {
            user: { select: { id: true, name: true, role: true, email: true } },
          },
        },
        findings: {
          orderBy: [{ severity: 'asc' }, { createdAt: 'desc' }],
          select: {
            id: true, title: true, severity: true, status: true,
            condition: true, criteria: true, cause: true, effect: true,
            risk: true, recommendation: true, managementResponse: true,
            effectAmount: true, isMaterial: true, qualityScore: true,
            dueDate: true, closedAt: true, escalationLevel: true,
            normativeReference: true, normativeArticle: true,
            responsible: { select: { name: true } },
            actions: {
              select: {
                id: true, description: true, status: true,
                progressPct: true, dueDate: true, completionDate: true, comments: true,
              },
              orderBy: { createdAt: 'asc' },
            },
          },
        },
        workingPapers: {
          orderBy: { code: 'asc' },
          select: {
            id: true, title: true, type: true, status: true,
            code: true, indexSection: true, conclusion: true,
            createdAt: true, updatedAt: true,
          },
        },
        pbcRequests: {
          select: {
            id: true, title: true, status: true, requestedToName: true,
            dueDate: true, submittedAt: true,
            // F2 (D10): para contar ÍTEMS en el resumen; no salen en la respuesta (se quitan abajo).
            formatVersion: true, items: { select: { status: true, dueDate: true } },
          },
        },
        externalConfirmations: {
          select: {
            id: true, type: true, status: true, respondentName: true,
            respondentEmail: true, amount: true, responseAmount: true,
            difference: true, sentAt: true, responseReceivedAt: true,
          },
        },
      },
    });

    if (!audit) throw new NotFoundException('Auditoría no encontrada');
    // Modo investigación (2026-10-25): el informe trae hallazgos, conclusiones de papeles, PBC, confirmaciones y el equipo
    // con sus correos; el `include` ya trae `isInvestigationMode` y `team`.
    assertInvestigationAccess(audit, user);

    // ─── KPIs ────────────────────────────────────────────────────────────────
    // El Final solo lleva lo aprobado: borradores, rechazados y los que genera un análisis esperan la revisión.
    const todos          = audit.findings as any[];
    const findings       = mode === 'final' ? todos.filter((f: any) => !SIN_APROBAR.includes(f.status)) : todos;
    const workingPapers  = audit.workingPapers as any[];
    // F2: cada fila de pbc_requests es un PAQUETE con sus ítems. La lista `pbcRequests` sigue siendo de paquetes (mismos campos de siempre
    // más `itemCounts`); el resumen `summary.pbc` cuenta ÍTEMS (ver abajo). Un paquete de formato 0 sin ítems cuenta como UN ítem.
    const now            = new Date();
    const pbcPackages    = audit.pbcRequests as any[];
    const pbcEffective   = pbcPackages.map((p: any) => effectivePbcItems(p));
    const pbcProgress    = packageProgress(pbcEffective.flat(), now);
    const pbcRequests    = pbcPackages.map(({ items: _items, formatVersion: _fv, ...p }: any, i: number) => {
      const prog = packageProgress(pbcEffective[i], now);
      return {
        ...p,
        itemCounts: {
          total: prog.total, applicable: prog.applicable, accepted: prog.accepted,
          toReview: prog.toReview, awaitingClient: prog.awaitingClient, overdue: prog.overdue,
        },
      };
    });
    const confirmations  = audit.externalConfirmations as any[];

    const findingsBySeverity = this.countBy(findings, 'severity');
    const findingsByStatus   = this.countBy(findings, 'status');
    const totalFindings      = findings.length;
    const closedFindings     = findings.filter((f: any) => f.status === 'CLOSED').length;
    const criticalFindings   = findings.filter((f: any) => f.severity === 'CRITICAL').length;
    const materialFindings   = findings.filter((f: any) => f.isMaterial).length;

    const wpByStatus  = this.countBy(workingPapers, 'status');
    const wpBySection = this.countBy(workingPapers, 'indexSection');

    // «Aceptadas / pendientes» (D10): ÍTEMS. Los «no aplica» salen de la cuenta (como el avance del paquete): total = aceptadas + pendientes.
    const pbcAccepted      = pbcProgress.accepted;
    const confirmsReconciled = confirmations.filter((c: any) => c.status === 'RECONCILED').length;

    const lead = (audit.team as any[]).find((t: any) => t.role === 'LEAD')?.user;
    const hoursPlanned  = Number(audit.estimatedHours ?? 0);
    const hoursActual   = Number(audit.actualHours ?? 0);
    const hoursVariance = hoursPlanned > 0
      ? Math.round(((hoursActual - hoursPlanned) / hoursPlanned) * 100)
      : 0;

    return {
      generatedAt: new Date().toISOString(),
      mode,
      excludedFindings: todos.length - findings.length,
      ...(await this.resolveOpinion(audit.id, audit.auditOpinion ?? null)),
      findingsIndicator: this.findingsIndicator(findings),
      audit: {
        id:                 audit.id,
        title:              audit.title,
        type:               audit.type,
        status:             audit.status,
        auditOpinion:       audit.auditOpinion ?? null,
        methodology:        audit.methodology ?? null,
        materiality:        audit.materiality ? Number(audit.materiality) : null,
        materialityExecution: audit.materialityExecution ? Number(audit.materialityExecution) : null,
        startDate:          audit.startDate,
        endDate:            audit.endDate,
        auditPeriodStart:   audit.auditPeriodStart ?? null,
        auditPeriodEnd:     audit.auditPeriodEnd ?? null,
        reportIssuanceDate: audit.reportIssuanceDate ?? null,
        objectives:         audit.objectives,
        scope:              audit.scope,
        overallConclusion:  audit.overallConclusion ?? null,
        organization:       audit.organization,
        auditEntity:        audit.auditEntity,
        lead,
        team: (audit.team as any[]).map((t: any) => ({ ...t.user, teamRole: t.role })),
        estimatedHours:     hoursPlanned,
        actualHours:        hoursActual,
        hoursVariancePct:   hoursVariance,
      },
      summary: {
        findings: {
          total:      totalFindings,
          closed:     closedFindings,
          open:       totalFindings - closedFindings,
          critical:   criticalFindings,
          material:   materialFindings,
          bySeverity: findingsBySeverity,
          byStatus:   findingsByStatus,
        },
        workingPapers: {
          total:     workingPapers.length,
          approved:  ['APPROVED', 'SIGNED_OFF', 'CLOSED', 'ARCHIVED'].reduce((n, s) => n + (wpByStatus[s] ?? 0), 0),
          byStatus:  wpByStatus,
          bySection: wpBySection,
        },
        pbc: {
          // D10: total / accepted / pending cuentan ÍTEMS aplicables (la web los muestra como «N aceptadas · M pendientes»). `pending` incluye
          // lo entregado sin revisar y lo rechazado. Campos nuevos: `notApplicable`, `toReview`, `overdue` (ítems) y `packages` (solicitudes).
          total:         pbcProgress.applicable,
          accepted:      pbcAccepted,
          pending:       pbcProgress.applicable - pbcAccepted,
          notApplicable: pbcProgress.total - pbcProgress.applicable,
          toReview:      pbcProgress.toReview,
          overdue:       pbcProgress.overdue,
          packages: {
            total:    pbcRequests.length,
            accepted: pbcRequests.filter((p: any) => p.status === 'ACCEPTED').length,
            pending:  pbcRequests.filter((p: any) => p.status !== 'ACCEPTED').length,
          },
        },
        confirmations: {
          total:      confirmations.length,
          reconciled: confirmsReconciled,
          pending:    confirmations.length - confirmsReconciled,
        },
      },
      findings:      findings.map((f: any) => ({
        ...f,
        effectAmount: f.effectAmount ? Number(f.effectAmount) : null,
      })),
      workingPapers,
      pbcRequests,
      confirmations: confirmations.map((c: any) => ({
        ...c,
        amount:         c.amount ? Number(c.amount) : null,
        responseAmount: c.responseAmount ? Number(c.responseAmount) : null,
        difference:     c.difference ? Number(c.difference) : null,
      })),
    };
  }

  // ─── Lista de reportes disponibles para la org ───────────────────────────────
  async listAvailableReports(user: AuthUser) {
    const audits = await this.prisma.audit.findMany({
      where: {
        // `AND`: el filtro de visibilidad trae su propio `OR`. Sin las investigaciones ajenas al equipo.
        AND: [visibleAuditWhere(user), { status: { in: [AuditStatus.IN_PROGRESS, AuditStatus.REVIEW, AuditStatus.CLOSED] } }],
      },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        title: true,
        status: true,
        type: true,
        startDate: true,
        endDate: true,
        auditEntity: { select: { name: true, category: true } },
        _count: {
          select: { findings: true, workingPapers: true },
        },
      },
    });

    return { items: audits, total: audits.length };
  }

  // ─── Util ─────────────────────────────────────────────────────────────────
  /**
   * La opinión es la que definió el auditor (en la auditoría o en el dictamen PT-FIN-DICT S6). Sin ella el reporte
   * dice «Sin calificación»: nunca se deduce de los hallazgos.
   */
  private async resolveOpinion(auditId: string, auditOpinion: string | null) {
    const dictamen = await this.prisma.workingPaper.findFirst({
      where:   { auditId, paperCode: 'PT-FIN-DICT' },
      orderBy: { updatedAt: 'desc' },
      select: { status: true, signedOffAt: true, sections: { where: { sectionKey: 'S6' }, select: { value: true } } },
    });
    const opinion = DICTAMEN_OPINION[String(dictamen?.sections[0]?.value ?? '')];
    // El dictamen firmado manda; la calificación guardada en la auditoría, antes que un dictamen en borrador.
    const firmado = !!dictamen && !!opinion && isPaperLocked(dictamen);
    if (auditOpinion && !firmado) return { overallOpinion: auditOpinion, opinionSource: 'AUDIT', opinionDraft: false };
    if (!dictamen || !opinion) return { overallOpinion: 'NOT_RATED', opinionSource: 'NONE', opinionDraft: false };
    return { overallOpinion: opinion, opinionSource: 'DICTAMEN', opinionDraft: !firmado };
  }

  /** Semáforo automático por la gravedad de los hallazgos abiertos. Es un indicador, no una opinión. */
  private findingsIndicator(findings: any[]): string {
    const open = findings.filter((f: any) => !['CLOSED', 'ACCEPTED_RISK'].includes(f.status));
    if (open.some((f: any) => f.severity === 'CRITICAL')) return 'CRITICAL';
    if (open.some((f: any) => f.severity === 'HIGH'))     return 'UNSATISFACTORY';
    if (open.some((f: any) => f.severity === 'MEDIUM'))   return 'NEEDS_IMPROVEMENT';
    return 'SATISFACTORY';
  }

  private countBy<T extends Record<string, any>>(arr: T[], key: string): Record<string, number> {
    return arr.reduce((acc, item) => {
      const val = item[key] ?? 'UNKNOWN';
      acc[val] = (acc[val] ?? 0) + 1;
      return acc;
    }, {} as Record<string, number>);
  }
}
