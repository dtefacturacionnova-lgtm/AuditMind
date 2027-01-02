import { Injectable, Logger } from '@nestjs/common';
import { AuditType, WpKind, WorkingPaperType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PAPER_TEMPLATES } from '../working-papers/paper-templates';
import { resolveFolderId } from '../audit-folders/folder-match.util';

// ─── Paper definition within an index ────────────────────────────────────────

export interface PaperDef {
  code:         string;           // A-01, B-00, etc.
  indexSection: string;           // A | B | C | D | E
  title:        string;
  type:         WorkingPaperType;
  wpKind:       WpKind;
  paperCode?:   string;           // template key → auto-init sections
  isCompletionTrigger?: boolean;  // Comité de Auditoría: marca el encargo 100% al firmarse
}

// ─── Service ──────────────────────────────────────────────────────────────────

/**
 * Resultado del armado de papeles. `failed` lista los códigos que no se pudieron crear; `linksError`, el motivo si no se instanciaron los vínculos del
 * grafo. Quien llama (runExpedienteScaffold) lo usa para dejar el estado del expediente en la auditoría en lugar de dejar el error solo en el log.
 */
export interface ScaffoldReport {
  created: number;
  skipped: number;
  failed: string[];
  linksError: string | null;
}

@Injectable()
export class AuditIndexService {
  private readonly logger = new Logger(AuditIndexService.name);

  constructor(private readonly prisma: PrismaService) {}

  // ─── Private helper: crea un solo papel + sus secciones ──────────────────

  private async _createOnePaper(
    auditId:      string,
    def:          PaperDef,
    preparedById: string,
  ) {
    const wp = await this.prisma.workingPaper.create({
      data: {
        auditId,
        code:         def.code,
        indexSection: def.indexSection,
        title:        def.title,
        type:         def.type,
        wpKind:       def.wpKind,
        paperCode:    def.paperCode ?? null,
        isCompletionTrigger: def.isCompletionTrigger ?? false,
        preparedById,
      },
    });

    if (def.paperCode && (def.wpKind === WpKind.SMART || def.wpKind === WpKind.MASTER)) {
      const tpl = PAPER_TEMPLATES[def.paperCode];
      if (tpl?.length) {
        await this.prisma.paperSection.createMany({
          data: tpl.map((t) => ({
            paperId:      wp.id,
            sectionKey:   t.sectionKey,
            label:        t.label,
            description:  t.description   ?? null,
            fieldType:    t.fieldType,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            value:        (t.defaultValue ?? null) as any,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            options:      (t.options       ?? [])  as any,
            isRequired:   t.isRequired,
            isAutoFilled: t.isAutoFilled,
            sourceRef:    t.sourceRef      ?? null,
            sortOrder:    t.sortOrder,
            aiHint:       t.aiHint         ?? null,
          })),
          skipDuplicates: true,
        });
        this.logger.debug(`[AuditIndex]   ✓ ${def.code} (${def.paperCode}) — ${tpl.length} sections`);
      }
    } else {
      this.logger.debug(`[AuditIndex]   ✓ ${def.code} — STANDARD`);
    }

    return wp;
  }

  /**
   * Auto-scaffold working papers for a newly created audit.
   * - scaffoldMode 'FULL' (default): crea todos los papeles de la plantilla
   * - scaffoldMode 'STRUCTURE_ONLY': omite la creación de papeles (el usuario
   *   los agregará manualmente desde "Papeles disponibles de la plantilla")
   */
  async scaffold(
    auditId:       string,
    auditType:     AuditType,
    preparedById:  string,
    templateId?:   string,
    scaffoldMode?: 'FULL' | 'STRUCTURE_ONLY',
  ): Promise<ScaffoldReport> {
    const report: ScaffoldReport = { created: 0, skipped: 0, failed: [], linksError: null };
    // STRUCTURE_ONLY: no crear papeles ahora; el usuario los añade a demanda
    if (scaffoldMode === 'STRUCTURE_ONLY') {
      this.logger.log(
        `[AuditIndex] STRUCTURE_ONLY — omitiendo creación de papeles para audit ${auditId}`,
      );
      return report;
    }

    // Sin plantilla el expediente empieza vacío, como dice la pantalla: antes recibía los papeles de otro tipo de auditoría.
    if (!templateId) return report;

    const auditOrg = (await this.prisma.audit.findUnique({ where: { id: auditId }, select: { organizationId: true } }))?.organizationId;
    const template = await this.prisma.auditTemplate.findFirst({ where: { id: templateId, organizationId: auditOrg ?? '__none__' } });
    if (!template) throw new Error('La plantilla elegida ya no existe: no se creó ningún papel.');
    const index = template.papers as unknown as PaperDef[];

    this.logger.log(
      `[AuditIndex] Scaffolding ${index.length} papers for audit ${auditId} (${auditType})`,
    );

    // IDEMPOTENTE: `working_papers` no tiene único (auditId, code); sin esta guarda, reintentar un armado que falló a medias DUPLICARÍA los papeles que
    // sí se habían creado. Un papel que ya existe (mismo código en esta auditoría) se salta.
    const existingCodes = new Set(
      (await this.prisma.workingPaper.findMany({ where: { auditId }, select: { code: true } })).map((p) => p.code),
    );

    for (const def of index) {
      if (existingCodes.has(def.code)) { report.skipped++; continue; }
      try {
        await this._createOnePaper(auditId, def, preparedById);
        report.created++;
      } catch (err) {
        report.failed.push(def.code);
        this.logger.error(`[AuditIndex]   ✗ ${def.code} failed: ${String(err)}`);
      }
    }

    // ─── Instantiate PaperLinks from template (knowledge graph) ────────────
    if (templateId) {
      try {
        const tpl = await this.prisma.auditTemplate.findFirst({
          where: { id: templateId, organizationId: auditOrg ?? '__none__' },
          select: { links: true },
        });
        const linkDefs = (tpl?.links ?? []) as unknown as Array<{
          sourceCode: string; targetCode: string;
          sourceField: string; targetField: string;
          mappingType?: 'DIRECT' | 'AGGREGATED' | 'AI_GENERATED';
          description?: string;
        }>;
        if (Array.isArray(linkDefs) && linkDefs.length > 0) {
          await this._instantiatePaperLinks(auditId, linkDefs);
          this.logger.log(`[AuditIndex] Instanciados ${linkDefs.length} PaperLinks desde plantilla`);
        }
      } catch (err) {
        report.linksError = String(err);
        this.logger.error(`[AuditIndex] PaperLinks instantiation failed: ${String(err)}`);
      }
    }

    this.logger.log(`[AuditIndex] Scaffold complete for audit ${auditId}`);
    return report;
  }

  /**
   * Instantiate PaperLinks from template definitions.
   * Maps each {sourceCode, targetCode} pair to actual WorkingPaper.id values
   * for this specific audit. Resolves codes by matching either `paperCode`
   * (preferred — e.g. "PT-A1") or `code` (e.g. "A-02").
   * Skips links where either endpoint cannot be resolved.
   */
  private async _instantiatePaperLinks(
    auditId:  string,
    linkDefs: Array<{
      sourceCode: string; targetCode: string;
      sourceField: string; targetField: string;
      mappingType?: 'DIRECT' | 'AGGREGATED' | 'AI_GENERATED';
      description?: string;
    }>,
  ): Promise<void> {
    const papers = await this.prisma.workingPaper.findMany({
      where:  { auditId },
      select: { id: true, code: true, paperCode: true },
    });

    // Build lookup: any code → paperId (paperCode takes precedence over code)
    const byCode = new Map<string, string>();
    for (const p of papers) {
      byCode.set(p.code, p.id);
      if (p.paperCode) byCode.set(p.paperCode, p.id);
    }

    const toCreate: Array<{
      sourceId: string; targetId: string;
      sourceField: string; targetField: string;
      mappingType: 'DIRECT' | 'AGGREGATED' | 'AI_GENERATED';
      description: string | null; isActive: boolean;
    }> = [];

    let skipped = 0;
    for (const def of linkDefs) {
      const sourceId = byCode.get(def.sourceCode);
      const targetId = byCode.get(def.targetCode);
      if (!sourceId || !targetId) {
        skipped++;
        continue;
      }
      toCreate.push({
        sourceId, targetId,
        sourceField: def.sourceField,
        targetField: def.targetField,
        mappingType: def.mappingType ?? 'DIRECT',
        description: def.description ?? null,
        isActive:    true,
      });
    }

    // `paper_links` tampoco tiene único: se descartan los vínculos que ya existen (un reintento no los duplica).
    const ids = papers.map((p) => p.id);
    const already = ids.length
      ? await this.prisma.paperLink.findMany({ where: { sourceId: { in: ids } }, select: { sourceId: true, targetId: true, sourceField: true, targetField: true } })
      : [];
    const key = (l: { sourceId: string; targetId: string; sourceField: string; targetField: string }) => `${l.sourceId}|${l.targetId}|${l.sourceField}|${l.targetField}`;
    const have = new Set(already.map(key));
    const fresh = toCreate.filter((l) => !have.has(key(l)));

    if (fresh.length > 0) {
      await this.prisma.paperLink.createMany({ data: fresh, skipDuplicates: true });
    }
    if (skipped > 0) {
      this.logger.warn(`[AuditIndex] ${skipped} PaperLinks skipped (codes no resueltos)`);
    }
  }

  /**
   * Retorna los papeles de la plantilla asociada a la auditoría que aún
   * NO han sido creados como WorkingPaper en el proyecto.
   */
  async getAvailableTemplatePapers(
    auditId:        string,
    organizationId: string,
  ): Promise<PaperDef[]> {
    const audit = await this.prisma.audit.findFirst({
      where: { id: auditId, organizationId },
      select: { templateId: true },
    });
    if (!audit?.templateId) return [];

    const template = await this.prisma.auditTemplate.findFirst({
      where: { id: audit.templateId, organizationId },
      select: { papers: true },
    });
    if (!template) return [];

    const allPapers = template.papers as unknown as PaperDef[];

    const existing = await this.prisma.workingPaper.findMany({
      where: { auditId },
      select: { code: true },
    });
    const existingCodes = new Set(existing.map((p) => p.code));

    return allPapers.filter((p) => !existingCodes.has(p.code));
  }

  /**
   * Agrega un papel específico (por código) desde la plantilla del proyecto.
   * Útil cuando se creó la auditoría en modo STRUCTURE_ONLY o para añadir
   * papeles opcionales después del scaffold inicial.
   */
  async addPaperFromTemplate(
    auditId:        string,
    code:           string,
    preparedById:   string,
    organizationId: string,
  ) {
    const audit = await this.prisma.audit.findFirst({
      where: { id: auditId, organizationId },
      select: { templateId: true },
    });
    if (!audit?.templateId) {
      throw new Error('Esta auditoría no tiene plantilla de auditoría asignada');
    }

    const template = await this.prisma.auditTemplate.findFirst({
      where: { id: audit.templateId, organizationId },
      select: { papers: true },
    });
    if (!template) throw new Error('Plantilla no encontrada');

    const allPapers = template.papers as unknown as PaperDef[];
    const def = allPapers.find((p) => p.code === code);
    if (!def) throw new Error(`Papel "${code}" no existe en la plantilla`);

    const existing = await this.prisma.workingPaper.findFirst({
      where: { auditId, code },
    });
    if (existing) throw new Error(`El papel "${code}" ya existe en esta auditoría`);

    const wp = await this._createOnePaper(auditId, def, preparedById);

    // Dejarlo DENTRO de su carpeta del expediente: el árbol solo muestra papeles con carpeta, y sin esto el papel
    // quedaba «agregado pero invisible» (reportado por el usuario, 2026-10-19).
    const folders = await this.prisma.auditFolder.findMany({ where: { auditId }, select: { id: true, ref: true } });
    const folderId = resolveFolderId(def.indexSection, new Map(folders.map((f) => [f.ref, f.id])));
    return folderId ? this.prisma.workingPaper.update({ where: { id: wp.id }, data: { folderId } }) : wp;
  }
}
