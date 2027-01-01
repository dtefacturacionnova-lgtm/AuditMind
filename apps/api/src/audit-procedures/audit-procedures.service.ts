import {
  Injectable, NotFoundException, ForbiddenException, BadRequestException, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { StorageUsageService } from '../billing/storage-usage.service';
import { UsageService } from '../billing/usage.service';
import { AuthUser } from '../auth/jwt.strategy';
import { assertInvestigationAccess, AUDIT_ACCESS_SELECT } from '../common/utils/investigation-scope.util';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { removeStoragePrefixes } from '../common/storage/storage-prefix.util';
import { generateText, isLlmConfigured } from '../common/llm/llm-client';
import { AiService } from '../ai/ai.service';
import {
  BUDGETS, assessPaperContext, buildPaperBrief, buildRagBlock, clip, frameworkFor, insufficientInstruction, insufficientMessage,
  loadPaperAiInput, parseInsufficient, ragBaseFor, ragQueryFor, usesFinancialAssertions, valueSummary,
} from '../working-papers/paper-ai-context';
import { coverageNote, tableForAi } from '../working-papers/table-for-ai';
import {
  ProcStatus, StepStatus, StepConclusion, TestType, AuditNature, AuditTiming,
} from '@prisma/client';
import { cleanProposal, nextNumber, procedureRef, type ProposedProcedure } from './program-proposal';
import { assertCanSelfReview } from '../common/utils/tenant.util';
import { assertPaperEditable } from '../common/utils/paper-lock.util';

/** De dónde salen los riesgos del encargo para proponer el programa, y cuánto de cada tabla cabe en la consulta. */
const RISK_SOURCES: { paper: string; section: string; label: string; chars: number; isRisk?: boolean }[] = [
  { paper: 'PT-A2', section: 'S1', label: 'Áreas auditadas', chars: 800 },
  { paper: 'PT-A2', section: 'S4', label: 'Score de Riesgo Inherente por área', chars: 800 },
  { paper: 'PT-A2', section: 'S5', label: 'Riesgos específicos identificados', chars: 2500, isRisk: true },
  { paper: 'PT-A2', section: 'S6', label: 'Riesgos significativos', chars: 2000, isRisk: true },
  { paper: 'PT-A2', section: 'S7', label: 'Riesgo de fraude', chars: 1000 },
  { paper: 'PT-A5', section: 'S1', label: 'Matriz RMM por área y aserción', chars: 1500 },
  { paper: 'PT-A5', section: 'S3', label: 'Riesgos significativos consolidados', chars: 1500, isRisk: true },
  { paper: 'PT-FISC-RISK', section: 'S1', label: 'Riesgo inherente de incumplimiento por impuesto', chars: 1500, isRisk: true },
  { paper: 'PT-FISC-RISK', section: 'S3', label: 'Riesgo de incumplimiento significativo', chars: 500 },
  { paper: 'PT-STRAT', section: 'S5', label: 'Enfoque de auditoría por área', chars: 1000 },
];

export interface CreateProcedureDto {
  refNumber:      string;
  description:    string;
  assertions?:    string[];
  significantRisk?: boolean;
  rmmLevel?:      string;
  rmmRiskRef?:    string[];
  wpRef?:         string;
  sortOrder?:     number;
}

export interface UpdateProcedureDto {
  refNumber?:     string;
  description?:   string;
  assertions?:    string[];
  significantRisk?: boolean;
  rmmLevel?:      string;
  rmmRiskRef?:    string[];
  wpRef?:         string;
  conclusionText?: string;
  status?:        ProcStatus;
  sortOrder?:     number;
}

export interface CreateStepDto {
  refNumber:        string;
  description:      string;
  assertions?:      string[];
  testType?:        TestType;
  nature?:          AuditNature;
  timing?:          AuditTiming;
  extent?:          string;
  population?:      string;
  performedByName?: string;
  performedByInitials?: string;
  performedById?:   string;
  datePerformed?:   string;
  reviewedByName?:  string;
  reviewedByInitials?: string;
  reviewedById?:    string;
  dateReviewed?:    string;
  wpRef?:           string;
  resultDescription?: string;
  conclusion?:      StepConclusion;
  exceptionText?:   string;
  exceptionAmount?: number;
  difRef?:          string;
  hoursPlanned?:    number;
  hoursActual?:     number;
  status?:          StepStatus;
  sortOrder?:       number;
}

export interface UpdateStepDto extends Partial<CreateStepDto> {}

@Injectable()
export class AuditProceduresService {
  private readonly logger        = new Logger(AuditProceduresService.name);
  private readonly supabase:     SupabaseClient;

  constructor(
    private readonly prisma:  PrismaService,
    private readonly config:  ConfigService,
    // Opcional: sin él (pruebas que construyen el servicio a mano) las acciones de IA corren sin medirse.
    @Optional() private readonly usage?: UsageService,
    // Opcional: sin él (pruebas que construyen el servicio a mano) no se verifica la cuota del plan.
    @Optional() private readonly storageQuota?: StorageUsageService,
    // Opcional: sin él no se consulta la normativa (RAG) y el resto funciona igual.
    @Optional() private readonly aiService?: AiService,
  ) {
    this.supabase = createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    );
  }

  // ─── Access guards ─────────────────────────────────────────────────────────

  private async assertSectionAccess(sectionId: string, user: AuthUser) {
    const section = await this.prisma.paperSection.findUnique({
      where:   { id: sectionId },
      include: { paper: { include: { audit: { select: AUDIT_ACCESS_SELECT } } } },
    });
    if (!section) throw new NotFoundException('Sección no encontrada');
    if (section.paper.audit.organizationId !== user.organizationId)
      throw new ForbiddenException();
    assertInvestigationAccess(section.paper.audit, user); // modo investigación (2026-10-25)
    return section;
  }

  private async assertProcedureAccess(procedureId: string, user: AuthUser) {
    const proc = await this.prisma.auditProcedure.findUnique({
      where:   { id: procedureId },
      include: {
        section: {
          include: { paper: { include: { audit: { select: AUDIT_ACCESS_SELECT } } } },
        },
      },
    });
    if (!proc) throw new NotFoundException('Procedimiento no encontrado');
    if (proc.section.paper.audit.organizationId !== user.organizationId)
      throw new ForbiddenException();
    assertInvestigationAccess(proc.section.paper.audit, user);
    return proc;
  }

  /**
   * "Realizado por" / "Revisado por" (ISA 230) son firmas: cada quien solo
   * puede registrarse a SÍ MISMO (la UI ya lo hace con "Asignarme"). Antes el
   * id venía libre del cliente — cualquiera podía firmar la revisión a nombre
   * de otro (auditoría de seguridad 2026-10-18). Se acepta reenviar la firma
   * que ya estaba (el formulario manda todo al guardar) o quitarla.
   */
  private assertSignature(
    field: 'performedById' | 'reviewedById',
    next: string | undefined,
    current: string | null | undefined,
    user: AuthUser,
  ) {
    if (next === undefined || next === '' || next === current || next === user.id) return;
    throw new ForbiddenException(
      field === 'reviewedById'
        ? 'Solo puedes registrarte a ti mismo como revisor de la actividad.'
        : 'Solo puedes registrarte a ti mismo como ejecutor de la actividad.',
    );
  }

  /**
   * Nombre, iniciales y fecha de «Realizado por» / «Revisado por». Con una firma propia salen del usuario; el texto libre
   * no vale (antes se podía escribir el nombre de otra persona). Lo que ya estaba guardado se conserva.
   */
  private async datosDeFirma(
    tipo: 'performed' | 'reviewed',
    dto: CreateStepDto | UpdateStepDto,
    actual: { id?: string | null; name?: string | null },
    user: AuthUser,
  ) {
    const id = tipo === 'performed' ? dto.performedById : dto.reviewedById;
    const name = tipo === 'performed' ? dto.performedByName : dto.reviewedByName;
    const fecha = tipo === 'performed' ? dto.datePerformed : dto.dateReviewed;
    const campos = (v: { id: string | null; name: string | null; initials: string | null; date: Date | null }) =>
      tipo === 'performed'
        ? { performedById: v.id, performedByName: v.name, performedByInitials: v.initials, datePerformed: v.date }
        : { reviewedById: v.id, reviewedByName: v.name, reviewedByInitials: v.initials, dateReviewed: v.date };

    if (id === user.id && actual.id !== user.id) {
      const yo = await this.prisma.user.findUnique({ where: { id: user.id }, select: { initials: true } });
      return campos({ id: user.id, name: user.name, initials: yo?.initials ?? null, date: fecha ? new Date(fecha) : new Date() });
    }
    if (id === '' || (id === undefined && name === '')) return campos({ id: null, name: null, initials: null, date: null });
    if (name && name !== actual.name && id !== user.id) {
      throw new ForbiddenException('La firma se registra con «Asignarme»: no se puede escribir el nombre de otra persona.');
    }
    return {};
  }

  private async assertStepAccess(stepId: string, user: AuthUser) {
    const step = await this.prisma.auditStep.findUnique({
      where:   { id: stepId },
      include: {
        procedure: {
          include: {
            section: {
              include: { paper: { include: { audit: { select: AUDIT_ACCESS_SELECT } } } },
            },
          },
        },
      },
    });
    if (!step) throw new NotFoundException('Actividad no encontrada');
    if (step.procedure.section.paper.audit.organizationId !== user.organizationId)
      throw new ForbiddenException();
    assertInvestigationAccess(step.procedure.section.paper.audit, user);
    return step;
  }

  // ─── Procedures CRUD ───────────────────────────────────────────────────────

  async getProcedures(sectionId: string, user: AuthUser) {
    await this.assertSectionAccess(sectionId, user);
    return this.prisma.auditProcedure.findMany({
      where:   { sectionId },
      orderBy: { sortOrder: 'asc' },
      include: {
        steps: { orderBy: { sortOrder: 'asc' }, include: { evidences: true } },
      },
    });
  }

  async createProcedure(sectionId: string, dto: CreateProcedureDto, user: AuthUser) {
    const section = await this.assertSectionAccess(sectionId, user);
    assertPaperEditable(section.paper);
    const count = await this.prisma.auditProcedure.count({ where: { sectionId } });
    return this.prisma.auditProcedure.create({
      data: {
        sectionId,
        refNumber:      dto.refNumber,
        description:    dto.description,
        assertions:     dto.assertions  ?? [],
        significantRisk: dto.significantRisk ?? false,
        rmmLevel:       dto.rmmLevel    ?? null,
        rmmRiskRef:     dto.rmmRiskRef  ?? [],
        wpRef:          dto.wpRef       ?? null,
        sortOrder:      dto.sortOrder   ?? count,
      },
      include: { steps: true },
    });
  }

  async updateProcedure(id: string, dto: UpdateProcedureDto, user: AuthUser) {
    assertPaperEditable((await this.assertProcedureAccess(id, user)).section.paper);
    return this.prisma.auditProcedure.update({
      where: { id },
      data:  {
        ...(dto.refNumber      !== undefined && { refNumber:      dto.refNumber }),
        ...(dto.description    !== undefined && { description:    dto.description }),
        ...(dto.assertions     !== undefined && { assertions:     dto.assertions }),
        ...(dto.significantRisk !== undefined && { significantRisk: dto.significantRisk }),
        ...(dto.rmmLevel       !== undefined && { rmmLevel:       dto.rmmLevel }),
        ...(dto.rmmRiskRef     !== undefined && { rmmRiskRef:     dto.rmmRiskRef }),
        ...(dto.wpRef          !== undefined && { wpRef:          dto.wpRef }),
        ...(dto.conclusionText !== undefined && { conclusionText: dto.conclusionText }),
        ...(dto.status         !== undefined && { status:         dto.status }),
        ...(dto.sortOrder      !== undefined && { sortOrder:      dto.sortOrder }),
      },
      include: { steps: { orderBy: { sortOrder: 'asc' } } },
    });
  }

  async deleteProcedure(id: string, user: AuthUser) {
    const proc = await this.assertProcedureAccess(id, user);
    assertPaperEditable(proc.section.paper);
    // Los archivos de cada paso (y los del procedimiento en el papel) viven en Storage y no se van con la fila: se recogen antes de borrar.
    const steps = await this.prisma.auditStep.findMany({ where: { procedureId: id }, select: { id: true } });
    const deleted = await this.prisma.auditProcedure.delete({ where: { id } });
    await removeStoragePrefixes(this.supabase, [...steps.map((s) => `procedures/steps/${s.id}`), `procedures/${proc.section.paper.id}/${id}`]);
    return deleted;
  }

  // ─── Cross-reference pickers (wpRef / rmmRiskRef) ─────────────────────────

  /** List the other working papers of this section's audit, for the "referenciar papel" picker. */
  async getAuditPapersForSection(sectionId: string, user: AuthUser) {
    const section = await this.assertSectionAccess(sectionId, user);
    const paper = await this.prisma.workingPaper.findUnique({
      where:  { id: section.paperId },
      select: { auditId: true },
    });
    if (!paper) throw new NotFoundException('Papel no encontrado');

    const papers = await this.prisma.workingPaper.findMany({
      where:   { auditId: paper.auditId },
      select:  { id: true, code: true, paperCode: true, title: true },
      orderBy: { code: 'asc' },
    });
    return papers.map(p => ({ id: p.id, code: p.code, paperCode: p.paperCode, title: p.title }));
  }

  /**
   * List risk rows registered in the audit's risk-assessment paper (PT-A2 S5 —
   * "Riesgos Específicos Identificados"), for the "vincular riesgo" picker.
   * Each returned item carries a stable `ref` (paperCode::sectionKey::rowIndex) to
   * store on the procedure — never the risk's own description, which can be edited
   * later without silently breaking the link.
   */
  async getAuditRisksForSection(sectionId: string, user: AuthUser) {
    const section = await this.assertSectionAccess(sectionId, user);
    const paper = await this.prisma.workingPaper.findUnique({
      where:  { id: section.paperId },
      select: { auditId: true },
    });
    if (!paper) throw new NotFoundException('Papel no encontrado');

    const riskPaper = await this.prisma.workingPaper.findFirst({
      where:   { auditId: paper.auditId, paperCode: 'PT-A2' },
      include: { sections: { where: { sectionKey: 'S5' } } },
    });
    const rows = riskPaper?.sections[0]?.value;
    if (!Array.isArray(rows)) return [];

    return (rows as Array<Record<string, unknown>>).map((row, idx) => {
      const entries = Object.entries(row);
      const descEntry = entries.find(([k]) => /descrip|riesgo/i.test(k)) ?? entries[0];
      const areaEntry = entries.find(([k]) => /ciclo|área|area/i.test(k));
      const label = [descEntry?.[1], areaEntry?.[1]].filter(Boolean).join(' — ') || `Fila ${idx + 1}`;
      return { ref: `PT-A2::S5::${idx}`, label: String(label).slice(0, 200) };
    });
  }

  // ─── Steps CRUD ────────────────────────────────────────────────────────────

  async createStep(procedureId: string, dto: CreateStepDto, user: AuthUser) {
    assertPaperEditable((await this.assertProcedureAccess(procedureId, user)).section.paper);
    this.assertSignature('performedById', dto.performedById, null, user);
    this.assertSignature('reviewedById', dto.reviewedById, null, user);
    if (dto.reviewedById === user.id && dto.performedById === user.id) assertCanSelfReview(user.role);
    const firmaEjecucion = await this.datosDeFirma('performed', dto, {}, user);
    const firmaRevision = await this.datosDeFirma('reviewed', dto, {}, user);
    const count = await this.prisma.auditStep.count({ where: { procedureId } });
    return this.prisma.auditStep.create({
      data: {
        procedureId,
        refNumber:        dto.refNumber,
        description:      dto.description,
        assertions:       dto.assertions     ?? [],
        testType:         dto.testType       ?? TestType.DETAIL,
        nature:           dto.nature         ?? AuditNature.INSPECTION,
        timing:           dto.timing         ?? AuditTiming.YEAR_END,
        extent:           dto.extent         ?? null,
        population:       dto.population     ?? null,
        ...firmaEjecucion,
        ...firmaRevision,
        wpRef:            dto.wpRef           ?? null,
        resultDescription: dto.resultDescription ?? null,
        conclusion:       dto.conclusion      ?? StepConclusion.PENDING,
        exceptionText:    dto.exceptionText   ?? null,
        exceptionAmount:  dto.exceptionAmount ?? null,
        difRef:           dto.difRef          ?? null,
        hoursPlanned:     dto.hoursPlanned    ?? null,
        hoursActual:      dto.hoursActual     ?? null,
        status:           dto.status          ?? StepStatus.DRAFT,
        sortOrder:        dto.sortOrder       ?? count,
      },
      include: { evidences: true },
    });
  }

  async updateStep(id: string, dto: UpdateStepDto, user: AuthUser) {
    const existing = await this.assertStepAccess(id, user);
    assertPaperEditable(existing.procedure.section.paper);
    this.assertSignature('performedById', dto.performedById, existing.performedById, user);
    this.assertSignature('reviewedById', dto.reviewedById, existing.reviewedById, user);

    const firmaEjecucion = await this.datosDeFirma('performed', dto, { id: existing.performedById, name: existing.performedByName }, user);
    const firmaRevision = await this.datosDeFirma('reviewed', dto, { id: existing.reviewedById, name: existing.reviewedByName }, user);
    const firmaRevisionNueva = dto.reviewedById === user.id && existing.reviewedById !== user.id;
    if (firmaRevisionNueva && (dto.performedById ?? existing.performedById) === user.id) assertCanSelfReview(user.role);

    // Status machine validation: SUBMITTED requires executor + date
    if (dto.status === StepStatus.SUBMITTED) {
      const name = 'performedByName' in firmaEjecucion ? firmaEjecucion.performedByName : existing.performedByName;
      const date = 'datePerformed' in firmaEjecucion ? firmaEjecucion.datePerformed : existing.datePerformed;
      if (!name || !date) {
        throw new BadRequestException(
          'Para marcar como "En revisión" se requiere el nombre del auditor ejecutor y la fecha de ejecución.',
        );
      }
    }

    const updated = await this.prisma.auditStep.update({
      where: { id },
      data:  {
        ...(dto.refNumber        !== undefined && { refNumber:        dto.refNumber }),
        ...(dto.description      !== undefined && { description:      dto.description }),
        ...(dto.assertions       !== undefined && { assertions:       dto.assertions }),
        ...(dto.testType         !== undefined && { testType:         dto.testType }),
        ...(dto.nature           !== undefined && { nature:           dto.nature }),
        ...(dto.timing           !== undefined && { timing:           dto.timing }),
        ...(dto.extent           !== undefined && { extent:           dto.extent }),
        ...(dto.population       !== undefined && { population:       dto.population }),
        ...firmaEjecucion,
        ...firmaRevision,
        ...(dto.wpRef            !== undefined && { wpRef:            dto.wpRef }),
        ...(dto.resultDescription !== undefined && { resultDescription: dto.resultDescription }),
        ...(dto.conclusion       !== undefined && { conclusion:       dto.conclusion }),
        ...(dto.exceptionText    !== undefined && { exceptionText:    dto.exceptionText }),
        ...(dto.exceptionAmount  !== undefined && { exceptionAmount:  dto.exceptionAmount }),
        ...(dto.difRef           !== undefined && { difRef:           dto.difRef }),
        ...(dto.hoursPlanned     !== undefined && { hoursPlanned:     dto.hoursPlanned }),
        ...(dto.hoursActual      !== undefined && { hoursActual:      dto.hoursActual }),
        ...(dto.status           !== undefined && { status:           dto.status }),
        ...(dto.sortOrder        !== undefined && { sortOrder:        dto.sortOrder }),
      },
      include: { evidences: true },
    });

    // Auto-update parent ProcStatus based on all sibling steps
    await this.syncProcStatus(existing.procedureId);

    return updated;
  }

  async deleteStep(id: string, user: AuthUser) {
    const step = await this.assertStepAccess(id, user);
    assertPaperEditable(step.procedure.section.paper);
    await this.prisma.auditStep.delete({ where: { id } });
    await removeStoragePrefixes(this.supabase, [`procedures/steps/${id}`]); // la evidencia del paso no se va sola con la fila
    await this.syncProcStatus(step.procedureId);
  }

  // ─── Evidence ──────────────────────────────────────────────────────────────

  async createEvidence(
    stepId: string,
    file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    user: AuthUser,
  ) {
    assertPaperEditable((await this.assertStepAccess(stepId, user)).procedure.section.paper);
    await this.storageQuota?.assertCanUpload(user.organizationId, { sizeBytes: file.size ?? file.buffer.length, mimeType: file.mimetype, filename: file.originalname });

    const safeName   = file.originalname.replace(/[^\w.\-]/g, '_');
    const path       = `procedures/steps/${stepId}/${Date.now()}_${safeName}`;

    const { error: upErr } = await this.supabase.storage
      .from('audit-files')
      .upload(path, file.buffer, {
        contentType: file.mimetype || 'application/octet-stream',
        cacheControl: '3600',
        upsert: false,
      });
    if (upErr) throw new BadRequestException(`Error al subir archivo: ${upErr.message}`);

    return this.prisma.stepEvidence.create({
      data: {
        stepId,
        fileName:      file.originalname,
        storageKey:    path,
        mimeType:      file.mimetype,
        size:          file.size,
        uploadedByName: user.email,
        uploadedById:  user.id,
      },
    });
  }

  async deleteEvidence(evidenceId: string, stepId: string, user: AuthUser) {
    assertPaperEditable((await this.assertStepAccess(stepId, user)).procedure.section.paper);

    const evidence = await this.prisma.stepEvidence.findUnique({ where: { id: evidenceId } });
    if (!evidence || evidence.stepId !== stepId) throw new NotFoundException('Evidencia no encontrada');

    await this.supabase.storage.from('audit-files').remove([evidence.storageKey]);
    await this.prisma.stepEvidence.delete({ where: { id: evidenceId } });
    return { deleted: true };
  }

  // ─── AI auto-suggest ───────────────────────────────────────────────────────

  /** Propone un programa; NO crea nada (lo hace `createProgram` con lo que el auditor acepte). */
  async suggestProcedures(sectionId: string, user: AuthUser) {
    const section = await this.assertSectionAccess(sectionId, user);
    assertPaperEditable(section.paper);

    // Contexto del papel donde está la cuadrícula (paper-ai-context.ts). Antes el programa se armaba solo con el nombre de la sección y con
    // un prompt fijo de auditoría financiera aunque el encargo fuera fiscal, PLD o gubernamental.
    const paperInput = await loadPaperAiInput(this.prisma, section.paperId);
    if (!paperInput) throw new NotFoundException('Papel no encontrado');
    const check = assessPaperContext(paperInput);
    if (!check.enough) throw new BadRequestException(insufficientMessage(check.missing));

    if (!isLlmConfigured(this.config)) {
      throw new BadRequestException('IA no configurada: falta OPENROUTER_API_KEY o GEMINI_API_KEY en las variables de entorno.');
    }

    const paper = await this.prisma.workingPaper.findUnique({
      where: { id: section.paperId },
      select: { auditId: true },
    });
    if (!paper) throw new NotFoundException('Papel no encontrado');

    // Los papeles de riesgo que tenga el encargo (RISK_SOURCES); el que no exista o esté vacío no se incluye.
    const siblingPapers = await this.prisma.workingPaper.findMany({
      where:   { auditId: paper.auditId, paperCode: { in: RISK_SOURCES.map((r) => r.paper) } },
      include: { sections: { orderBy: { sortOrder: 'asc' } } },
    });
    const riskBlocks: string[] = [];
    const risks = { considered: 0, total: 0 }; // filas de riesgo enviadas a la IA y registradas en el encargo
    for (const source of RISK_SOURCES) {
      const value = siblingPapers.find(p => p.paperCode === source.paper)?.sections.find(x => x.sectionKey === source.section)?.value;
      const table = tableForAi(value, source.chars);
      const text = table?.text ?? clip(valueSummary(value), 500);
      if (!text) continue;
      const note = table ? coverageNote(table) : '';
      riskBlocks.push(`### ${source.label} (${source.paper} ${source.section})${note ? ` ${note}` : ''}\n${text}`);
      if (table && source.isRisk) { risks.considered += table.used; risks.total += table.total; }
    }

    const auditType = paperInput.audit.type;
    const paperLabel = section.label ?? 'Programa de Auditoría';

    let ragBlock = '';
    const ragBase = ragBaseFor(auditType);
    if (ragBase && this.aiService) {
      const hits = await this.aiService.searchRag(ragQueryFor([paperInput.paper.title, paperLabel]), [ragBase], 3);
      ragBlock = buildRagBlock(hits);
    }

    // Lo que la sección ya tiene, para no repetirlo (solo descripciones recortadas).
    const existing = await this.prisma.auditProcedure.findMany({
      where: { sectionId }, orderBy: { sortOrder: 'asc' }, take: 15, select: { description: true },
    });

    const assertionsRule = usesFinancialAssertions(auditType)
      ? 'Usa aserciones NIA 315 (EXI, VAL, COM, OCC, EXA, COR, CLA).'
      : 'Este encargo NO es de estados financieros: deja "assertions" como [] (no uses aserciones de estados financieros).';

    const prompt = `
Eres un auditor experto en ${frameworkFor(auditType)}. Genera un programa de auditoría estructurado para la sección "${paperLabel}" de ESTE papel de trabajo.

## Ficha del papel y del encargo (el programa debe corresponder a este papel, no a otro):
${buildPaperBrief(paperInput, BUDGETS.estandar)}
${ragBlock ? `
## Normativa recuperada de la base de conocimiento (fuente autorizada; cita artículo o norma SOLO si aparece aquí):
${ragBlock}
` : ''}${riskBlocks.length > 0 ? `
## Contexto de riesgo disponible:
${riskBlocks.join('\n\n')}
` : ''}${existing.length > 0 ? `
## Procedimientos que la sección ya tiene (no los repitas):
${existing.map(e => `- ${clip(e.description ?? '', 90)}`).join('\n')}
` : ''}
## Instrucciones:
Genera entre 3 y 8 procedimientos de auditoría (nivel 1) con sus actividades ejecutables (nivel 2), específicos de ESTE papel.
Cada procedimiento debe tener entre 2 y 5 actividades.
${assertionsRule}
RMM levels: BAJO, MODERADO, ALTO, MUY_ALTO.
${insufficientInstruction(true)}
Responde ÚNICAMENTE con JSON válido, sin texto adicional ni markdown.

JSON schema:
{
  "procedures": [
    {
      "refNumber": "P-01",
      "description": "Descripción del procedimiento (1 oración)",
      "assertions": [],
      "significantRisk": false,
      "rmmLevel": "MODERADO",
      "steps": [
        {
          "refNumber": "P-01.1",
          "description": "Descripción de la actividad ejecutable",
          "assertions": [],
          "testType": "DETAIL",
          "nature": "INSPECTION",
          "timing": "YEAR_END",
          "extent": "<alcance o muestra, p. ej. 100% de las partidas sobre el umbral definido>",
          "population": "<población que cubre el papel>"
        }
      ]
    }
  ]
}

testType values: DETAIL, ANALYTICAL, CONTROL
nature values: INSPECTION, OBSERVATION, INQUIRY, CONFIRMATION, RECALCULATION, REPERFORMANCE, ANALYTICAL
timing values: INTERIM, YEAR_END, ROLLFORWARD
`;

    let insufficientReason: string | null = null;
    let procedures: ProposedProcedure[] = [];

    try {
      const raw = await this.callLlmText(prompt);
      const cleaned = raw.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      const motivo = parseInsufficient(cleaned);
      if (motivo !== null) insufficientReason = motivo;
      else procedures = cleanProposal(JSON.parse(cleaned));
    } catch (e) {
      this.logger.error('AI suggest parse error', e);
      throw new BadRequestException('La IA no pudo generar procedimientos válidos. Intente de nuevo.');
    }

    // La IA dijo que con la ficha no puede proponer algo específico de este papel: se avisa y no se crea nada.
    if (insufficientReason !== null) throw new BadRequestException(insufficientMessage([insufficientReason]));

    if (procedures.length === 0) throw new BadRequestException('La IA no pudo generar procedimientos válidos. Intente de nuevo.');

    return { procedures, risks };
  }

  /** Crea juntos los procedimientos que el auditor aceptó de la propuesta, con la numeración que sigue en la sección. */
  async createProgram(sectionId: string, proposal: ProposedProcedure[], user: AuthUser) {
    const section = await this.assertSectionAccess(sectionId, user);
    assertPaperEditable(section.paper);
    const accepted = cleanProposal({ procedures: proposal });
    if (accepted.length === 0) throw new BadRequestException('Elija al menos un procedimiento.');

    return this.prisma.$transaction(async (tx) => {
      // Dos personas aceptando a la vez no deben recibir el mismo número
      await tx.$queryRaw`SELECT 1 FROM "paper_sections" WHERE "id" = ${sectionId} FOR UPDATE`;
      const existing = await tx.auditProcedure.findMany({ where: { sectionId }, select: { refNumber: true, sortOrder: true } });
      const first = nextNumber(existing.map((p) => p.refNumber));
      const order = Math.max(-1, ...existing.map((p) => p.sortOrder)) + 1;
      const created = [];
      for (const [i, { steps, ...procedure }] of accepted.entries()) {
        const refNumber = procedureRef(first + i);
        created.push(await tx.auditProcedure.create({
          data: {
            ...procedure, sectionId, refNumber, sortOrder: order + i,
            steps: { create: steps.map((step, n) => ({ ...step, refNumber: `${refNumber}.${n + 1}`, sortOrder: n })) },
          },
          include: { steps: { orderBy: { sortOrder: 'asc' }, include: { evidences: true } } },
        }));
      }
      return created;
    }, { timeout: 20_000 });
  }

  // ─── Helpers ───────────────────────────────────────────────────────────────

  private async syncProcStatus(procedureId: string) {
    const steps = await this.prisma.auditStep.findMany({
      where:  { procedureId },
      select: { status: true },
    });

    if (steps.length === 0) return;

    const terminal = [StepStatus.CLEARED, StepStatus.APPROVED] as StepStatus[];
    const active   = [StepStatus.IN_PROGRESS, StepStatus.SUBMITTED, StepStatus.REVIEWED] as StepStatus[];

    let newStatus: ProcStatus;
    if (steps.every(s => terminal.includes(s.status))) {
      newStatus = ProcStatus.COMPLETED;
    } else if (steps.some(s => active.includes(s.status) || terminal.includes(s.status))) {
      newStatus = ProcStatus.IN_PROGRESS;
    } else {
      newStatus = ProcStatus.PENDING;
    }

    await this.prisma.auditProcedure.update({
      where: { id: procedureId },
      data:  { status: newStatus },
    });
  }

  private callLlmText(prompt: string): Promise<string> {
    return generateText(this.config, { messages: [{ role: 'user', content: prompt }], temperature: 0.3, maxTokens: 8192, timeoutMs: 60_000, meter: { usage: this.usage, agent: 'SCRIPTORIUM', weight: 5 } });
  }
}
