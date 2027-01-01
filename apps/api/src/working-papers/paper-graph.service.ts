import {
  Injectable, NotFoundException, ForbiddenException, BadRequestException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/jwt.strategy';
import { SyncStatus, WorkingPaperStatus } from '@prisma/client';
import { CreatePaperLinkDto } from './dto/paper-section.dto';
import { assertInvestigationAccess, AUDIT_ACCESS_SELECT, INVESTIGATION_SELECT } from '../common/utils/investigation-scope.util';
import { linkSections } from './link-fields';

@Injectable()
export class PaperGraphService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  // ─── Graph propagation ───────────────────────────────────────────────────

  /**
   * Called when a section is updated in a SMART paper.
   * PI.2 — Granular cascade invalidation:
   *   - Finds all PaperLinks where sourceId = paperId AND sourceField matches.
   *   - Marks ONLY the specific target sections (PaperSection.isStale = true),
   *     not the entire target paper.
   *   - The target paper's syncStatus is set to STALE as a banner flag
   *     ("this paper has at least one stale section").
   *   - Emits `paper.section.stale` for each affected target section.
   *
   * PCAOB/IAASB compliance: APPROVED papers are NEVER auto-rewritten.
   * Only the stale flag is set — the auditor must re-confirm.
   */
  async onSectionUpdated(
    paperId: string,
    sectionKey: string,
    _newValue: unknown,
  ): Promise<void> {
    const candidates = await this.prisma.paperLink.findMany({
      where:   { sourceId: paperId, isActive: true },
      include: {
        target: { select: { id: true, syncStatus: true, status: true, code: true } },
        source: { select: { code: true, title: true } },
      },
    });

    const links = candidates.filter(l => linkSections(l.sourceField).includes(sectionKey));
    const now = new Date();
    const affectedTargets = new Map<string, { paperId: string; sections: string[] }>();

    for (const link of links) {
      const target = link.target;

      // PCAOB/IAASB compliance — never auto-modify an APPROVED paper
      if (target.status === WorkingPaperStatus.APPROVED) {
        continue;
      }

      // Mark the specific target sections as stale
      const reason = `${link.source.code} · ${sectionKey} fue modificado`;
      const entry = affectedTargets.get(target.id) ?? { paperId: target.id, sections: [] };
      for (const targetSectionKey of linkSections(link.targetField)) {
        try {
          await this.prisma.paperSection.updateMany({
            where: { paperId: target.id, sectionKey: targetSectionKey },
            data:  { isStale: true, staleSince: now, staleReason: reason },
          });
        } catch {
          // section may not exist yet — ignore
        }
        // Aggregate affected sections per target paper for paper-level banner
        if (!entry.sections.includes(targetSectionKey)) entry.sections.push(targetSectionKey);
      }
      affectedTargets.set(target.id, entry);

      for (const sectionKeyTarget of entry.sections) {
        this.eventEmitter.emit('paper.section.stale', {
          paperId:    target.id,
          sectionKey: sectionKeyTarget,
          sourceId:   paperId,
          sourceSection: sectionKey,
          reason,
        });
      }
    }

    // Update paper-level syncStatus banner (one update per affected paper)
    for (const { paperId: tId } of affectedTargets.values()) {
      const target = await this.prisma.workingPaper.findUnique({
        where: { id: tId }, select: { syncStatus: true },
      });
      if (target && target.syncStatus === SyncStatus.SYNCED) {
        await this.prisma.workingPaper.update({
          where: { id: tId },
          data:  { syncStatus: SyncStatus.STALE },
        });
        this.eventEmitter.emit('paper.stale', {
          paperId: tId,
          sourceId: paperId,
          reason:  `Una o más secciones desactualizadas por cambios en ${sectionKey}`,
        });
      }
    }
  }

  /**
   * Get all papers that feed into a given paper (upstream / sources).
   */
  async getUpstreamPapers(paperId: string) {
    const links = await this.prisma.paperLink.findMany({
      // Solo papeles del mismo encargo (un vínculo anterior a la regla «misma auditoría» no debe servir para leer otro encargo).
      where:   { targetId: paperId, isActive: true, source: { audit: { workingPapers: { some: { id: paperId } } } } },
      include: {
        source: {
          select: {
            id: true, code: true, title: true,
            wpKind: true, syncStatus: true, paperCode: true,
          },
        },
      },
    });
    return links.map((l) => ({
      ...l.source,
      sourceField: l.sourceField,
      targetField: l.targetField,
      mappingType: l.mappingType,
      description: l.description ?? null,
    }));
  }

  /**
   * Get all papers that depend on a given paper (downstream / targets).
   */
  async getDownstreamPapers(paperId: string) {
    const links = await this.prisma.paperLink.findMany({
      where:   { sourceId: paperId, isActive: true, target: { audit: { workingPapers: { some: { id: paperId } } } } },
      include: {
        target: {
          select: {
            id: true, code: true, title: true,
            wpKind: true, syncStatus: true, paperCode: true,
          },
        },
      },
    });
    return links.map((l) => ({
      ...l.target,
      sourceField: l.sourceField,
      targetField: l.targetField,
      mappingType: l.mappingType,
      description: l.description ?? null,
    }));
  }

  /**
   * Mark a paper and ALL its downstream dependents as STALE (cascades).
   * APPROVED papers are exempt per PCAOB/IAASB compliance.
   */
  async markStale(paperId: string, reason: string): Promise<void> {
    await this._markStaleRecursive(paperId, reason, new Set<string>());
  }

  private async _markStaleRecursive(
    paperId: string,
    reason:  string,
    visited: Set<string>,
  ): Promise<void> {
    if (visited.has(paperId)) return; // cycle guard
    visited.add(paperId);

    const paper = await this.prisma.workingPaper.findUnique({
      where:  { id: paperId },
      select: { id: true, syncStatus: true, status: true },
    });

    if (!paper) return;

    // PCAOB/IAASB compliance — skip APPROVED papers
    if (paper.status !== WorkingPaperStatus.APPROVED) {
      await this.prisma.workingPaper.update({
        where: { id: paperId },
        data:  { syncStatus: SyncStatus.STALE },
      });

      this.eventEmitter.emit('paper.stale', { paperId, reason });
    }

    // Cascade to all downstream dependents
    const downstreamLinks = await this.prisma.paperLink.findMany({
      where:  { sourceId: paperId, isActive: true },
      select: { targetId: true },
    });

    for (const link of downstreamLinks) {
      await this._markStaleRecursive(link.targetId, reason, visited);
    }
  }

  // ─── Link management ─────────────────────────────────────────────────────

  /**
   * Create a directional link between two papers.
   * The target paper `id` is taken from the route param; sourceId is in the DTO.
   */
  async createLink(targetId: string, dto: CreatePaperLinkDto, user: AuthUser) {
    // Verify target paper belongs to user's org
    const target = await this.prisma.workingPaper.findUnique({
      where:   { id: targetId },
      include: { audit: { select: AUDIT_ACCESS_SELECT } },
    });
    if (!target) throw new NotFoundException('Papel destino no encontrado');
    if (target.audit.organizationId !== user.organizationId) throw new ForbiddenException();
    assertInvestigationAccess(target.audit, user);

    // Verify source paper belongs to user's org
    const source = await this.prisma.workingPaper.findUnique({
      where:   { id: dto.sourceId },
      include: { audit: { select: AUDIT_ACCESS_SELECT } },
    });
    if (!source) throw new NotFoundException('Papel fuente no encontrado');
    if (source.audit.organizationId !== user.organizationId) throw new ForbiddenException();
    assertInvestigationAccess(source.audit, user);
    // Modo investigación (2026-10-25): un vínculo entre papeles de AUDITORÍAS distintas permitía vincular como fuente un
    // papel de una investigación ajena a un papel propio y consolidar para copiar su contenido.
    if (source.auditId !== target.auditId) throw new BadRequestException('Solo se pueden vincular papeles de la misma auditoría.');

    return this.prisma.paperLink.create({
      data: {
        sourceId:    dto.sourceId,
        targetId,
        sourceField: dto.sourceField,
        targetField: dto.targetField,
        mappingType: dto.mappingType ?? 'DIRECT',
        description: dto.description,
        isActive:    dto.isActive ?? true,
      },
    });
  }

  // ─── PI.4: Full audit graph ──────────────────────────────────────────────

  /**
   * Return the complete knowledge graph for an entire audit:
   * - All working papers as nodes (with code, title, wpKind, syncStatus, staleCount)
   * - All PaperLinks as edges (sourceId → targetId)
   * - Phase grouping (PLANNING / FIELDWORK / REPORTING / FOLLOWUP) from audit folders
   */
  async getAuditGraph(auditId: string, user: AuthUser) {
    const audit = await this.prisma.audit.findUnique({
      where:   { id: auditId },
      select:  { id: true, title: true, organizationId: true, ...INVESTIGATION_SELECT },
    });
    if (!audit) throw new NotFoundException('Auditoría no encontrada');
    if (audit.organizationId !== user.organizationId) throw new ForbiddenException();
    assertInvestigationAccess(audit, user);

    // 1. All papers in this audit with section counts
    const papers = await this.prisma.workingPaper.findMany({
      where:  { auditId },
      select: {
        id: true, code: true, title: true, indexSection: true,
        wpKind: true, syncStatus: true, status: true, paperCode: true,
        folder: { select: { id: true, name: true, phase: { select: { id: true, name: true, phaseType: true } } } },
        sections: { select: { id: true, isStale: true } },
        _count: { select: { sourceLinks: true, targetLinks: true } },
      },
      orderBy: [{ indexSection: 'asc' }, { code: 'asc' }],
    });

    // 2. All paper links within this audit (both endpoints must be in this audit)
    const paperIds = papers.map(p => p.id);
    const links = await this.prisma.paperLink.findMany({
      where:  {
        isActive: true,
        sourceId: { in: paperIds },
        targetId: { in: paperIds },
      },
      select: {
        id: true, sourceId: true, targetId: true,
        sourceField: true, targetField: true, mappingType: true,
      },
    });

    // 3. Shape nodes for the frontend
    const nodes = papers.map(p => ({
      id:           p.id,
      code:         p.code,
      title:        p.title,
      indexSection: p.indexSection,
      wpKind:       p.wpKind,
      syncStatus:   p.syncStatus,
      status:       p.status,
      paperCode:    p.paperCode,
      phase:        p.folder?.phase?.name ?? p.indexSection ?? 'Sin fase',
      phaseType:    p.folder?.phase?.phaseType ?? null,
      folderName:   p.folder?.name ?? null,
      // PI.2 — stale section count
      staleCount:   p.sections.filter(s => s.isStale).length,
      totalSections: p.sections.length,
      // Graph metrics
      outDegree:    p._count.sourceLinks,  // how many papers this feeds
      inDegree:     p._count.targetLinks,  // how many papers feed this
    }));

    return {
      auditId,
      auditTitle: audit.title,
      nodes,
      edges: links,
      stats: {
        totalPapers:   nodes.length,
        totalLinks:    links.length,
        stalePapers:   nodes.filter(n => n.syncStatus === 'STALE').length,
        syncedPapers:  nodes.filter(n => n.syncStatus === 'SYNCED').length,
        masterPapers:  nodes.filter(n => n.wpKind === 'MASTER').length,
        smartPapers:   nodes.filter(n => n.wpKind === 'SMART').length,
      },
    };
  }

  // ─── Graph overview ──────────────────────────────────────────────────────

  /**
   * Return both upstream sources and downstream targets with sync status.
   */
  async getGraphForPaper(paperId: string, user: AuthUser) {
    const paper = await this.prisma.workingPaper.findUnique({
      where:   { id: paperId },
      include: { audit: { select: AUDIT_ACCESS_SELECT } },
    });
    if (!paper) throw new NotFoundException('Papel de trabajo no encontrado');
    if (paper.audit.organizationId !== user.organizationId) throw new ForbiddenException();
    assertInvestigationAccess(paper.audit, user);

    const [sources, targets] = await Promise.all([
      this.getUpstreamPapers(paperId),
      this.getDownstreamPapers(paperId),
    ]);

    return { sources, targets };
  }
}
