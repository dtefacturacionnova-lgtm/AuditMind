import { auditTeamIds, notifyUsers } from '../common/utils/notify.util';
import {
  Injectable, NotFoundException, ForbiddenException, BadRequestException, ConflictException, Optional } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { mezclarContenido } from './content-merge';
import { assertInOrg, assertCanSelfReview } from '../common/utils/tenant.util';
import { assertInvestigationAccess, AUDIT_ACCESS_SELECT, INVESTIGATION_SELECT, visibleAuditWhere } from '../common/utils/investigation-scope.util';
import { searchTerm } from '../common/utils/list-search.util';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from '../prisma/prisma.service';
import { StorageUsageService } from '../billing/storage-usage.service';
import {
  CreateWorkingPaperDto, AddCommentDto, AddTickMarkEntryDto,
} from './dto/create-working-paper.dto';
import { UpdateWorkingPaperDto, UpdateWorkingPaperStatusDto } from './dto/update-working-paper.dto';
import { AuthUser } from '../auth/jwt.strategy';
import { WorkingPaperStatus, UserRole, TickMark, WpKind, SyncStatus, Prisma, SignatureDocumentType } from '@prisma/client';
import { PaperGraphService } from './paper-graph.service';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { removeStoragePrefixes } from '../common/storage/storage-prefix.util';
import { PAPER_CATALOGUE, ALLOWED_CODES_BY_AUDIT_TYPE } from './paper-catalogue';
import { PaperVersionsService } from './paper-versions.service';
import { PdfService } from '../pdf/pdf.service';
import type { PaperFormat } from '../pdf/paper';
import { renderWorkingPaperBody } from '../pdf/pdf-templates';
import { PAPER_TEMPLATES } from './paper-templates';
import { PdfToolsService } from '../pdf-tools/pdf-tools.service';
import { SigningIdentityService } from '../pdf-tools/signing-identity.service';
import { assertEqrCompleted, TRIGGER_DONE_STATUSES } from '../qaip/eqr-gate';
import { assertCanFinalize, assertCanMarkReviewed, assertCanSign, assertPaperDeletable, assertPaperEditable, assertStatusChange } from '../common/utils/paper-lock.util';
import { estadosDeFiltro } from './paper-status';
import { BALANCE_CHANGED_MESSAGE, classificationOutdated } from './balance-drift';
import { PaperConsolidationService } from './paper-consolidation.service';

async function generateWpCode(
  prisma: PrismaService,
  auditId: string,
  indexSection: string,
): Promise<string> {
  // NO se puede confiar en `count + 1`: un papel legado/huérfano fuera de
  // secuencia dentro de la misma indexSection (ej. un "B-10" viejo sin
  // relación con la plantilla actual) hace que el conteo total ya no
  // coincida con el siguiente número realmente libre, y el código generado
  // termina colisionando con uno ya existente (reproducido en vivo — ver
  // Fix #27 en memoria de proyecto). En su lugar, se toma el mayor número
  // de secuencia YA USADO entre los códigos existentes con el patrón
  // "INDEXSECTION-NN" y se genera el siguiente — nunca puede colisionar,
  // sin importar qué huecos haya.
  const existing = await prisma.workingPaper.findMany({
    where:  { auditId, indexSection },
    select: { code: true },
  });
  const prefix = `${indexSection}-`;
  const maxSeq = existing.reduce((max, { code }) => {
    if (!code.startsWith(prefix)) return max;
    const n = Number(code.slice(prefix.length));
    return Number.isInteger(n) && n > max ? n : max;
  }, 0);
  return `${indexSection}-${String(maxSeq + 1).padStart(2, '0')}`;
}

const includeFull = (user: Pick<AuthUser, 'id' | 'role' | 'organizationId'>) => ({
  preparedBy:  { select: { id: true, name: true, avatarUrl: true } },
  reviewedBy:  { select: { id: true, name: true, avatarUrl: true } },
  signedOffBy: { select: { id: true, name: true, avatarUrl: true } },
  findings:    { select: { id: true, title: true, severity: true, status: true } },
  tickEntries: { orderBy: { createdAt: 'asc' as const } },
  comments:    { orderBy: { createdAt: 'asc' as const } },
  // ─── Intelligent Papers ─────────────────────────────────────────────────
  sections:     { orderBy: { sortOrder: 'asc' as const } },
  // Modo investigación (2026-10-25): solo vínculos hacia papeles de auditorías que este usuario puede ver.
  sourceLinks:  {
    where: { target: { audit: visibleAuditWhere(user) } },
    include: {
      target: {
        select: { id: true, code: true, title: true, wpKind: true, syncStatus: true },
      },
    },
  },
  targetLinks:  {
    where: { source: { audit: visibleAuditWhere(user) } },
    include: {
      source: {
        select: { id: true, code: true, title: true, wpKind: true, syncStatus: true },
      },
    },
  },
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lista = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** Columnas de un papel en las listas: sin el contenido, la narrativa ni los informes, que solo se leen al abrirlo. */
const HEAVY_PAPER_FIELDS = ['content', 'narrative', 'qualityReport', 'tickMarks', 'crossReferences'];
const LIST_PAPER_FIELDS = Object.fromEntries(
  Object.values(Prisma.WorkingPaperScalarFieldEnum).filter((f) => !HEAVY_PAPER_FIELDS.includes(f)).map((f) => [f, true]),
) as Prisma.WorkingPaperSelect;
const MAX_PAGE_SIZE = 100;

@Injectable()
export class WorkingPapersService {
  private readonly supabaseAdmin: SupabaseClient;

  constructor(
    private readonly prisma:        PrismaService,
    private readonly paperGraph:    PaperGraphService,
    private readonly eventEmitter:  EventEmitter2,
    private readonly paperVersions: PaperVersionsService,
    private readonly pdfService:    PdfService,
    private readonly pdfTools:      PdfToolsService,
    private readonly signingIdentity: SigningIdentityService,
    // Opcional: sin él (pruebas que construyen el servicio a mano) no se verifica la cuota del plan.
    @Optional() private readonly storageQuota?: StorageUsageService,
  ) {
    this.supabaseAdmin = createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    );
  }

  private async assertAuditAccess(auditId: string, user: AuthUser) {
    const audit = await this.prisma.audit.findFirst({
      where: { id: auditId, organizationId: user.organizationId },
      include: { team: { select: { userId: true } } },
    });
    if (!audit) throw new NotFoundException('Auditoría no encontrada');

    if (audit.isInvestigationMode) {
      const onTeam      = audit.team.some((m) => m.userId === user.id);
      const privileged  = ([UserRole.CAE, UserRole.ADMIN, UserRole.SUPER_ADMIN] as string[]).includes(user.role);
      if (!onTeam && !privileged) throw new ForbiddenException('Acceso restringido — modo investigación');
    }

    return audit;
  }

  // ─── CRUD ────────────────────────────────────────────────────────────────────

  async create(dto: CreateWorkingPaperDto, user: AuthUser) {
    await this.assertAuditAccess(dto.auditId, user);
    // La carpeta debe ser de ESTE encargo y el revisor de la organización
    // (auditoría de seguridad 2026-10-18 — antes se aceptaba cualquier id).
    await assertInOrg(this.prisma.auditFolder, dto.folderId, { auditId: dto.auditId }, 'La carpeta');
    await assertInOrg(this.prisma.user, dto.reviewerId, { organizationId: user.organizationId }, 'El revisor');
    // Quien prepara el papel (el que lo crea) no puede quedar como su propio revisor salvo cargo superior.
    if (dto.reviewerId && dto.reviewerId === user.id) assertCanSelfReview(user.role);

    // Resolve indexSection from folderId if not provided explicitly
    let indexSection = dto.indexSection;
    if (dto.folderId && !indexSection) {
      const folder = await this.prisma.auditFolder.findFirst({
        where:  { id: dto.folderId, auditId: dto.auditId },
        select: { ref: true },
      });
      if (folder) indexSection = folder.ref;
    }
    if (!indexSection) indexSection = 'A';

    const code = dto.code ?? await generateWpCode(this.prisma, dto.auditId, indexSection);

    return this.prisma.workingPaper.create({
      data: {
        code,
        title:          dto.title,
        type:           dto.type,
        indexSection,
        auditId:        dto.auditId,
        folderId:       dto.folderId ?? null,
        wpKind:         dto.wpKind   ?? undefined,
        paperCode:      dto.paperCode ?? null,
        preparedById:   user.id,
        reviewedById:   dto.reviewerId,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        content:        (dto.content ?? {}) as any,
        conclusion:     dto.conclusion,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        tickMarks:      (dto.tickMarks ?? []) as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        crossReferences:(dto.crossReferences ?? []) as any,
        aiAssisted:     dto.aiAssisted ?? false,
        status:         WorkingPaperStatus.NOT_STARTED,
        version:        1,
      },
      include: includeFull(user),
    });
  }

  getCatalogue(auditType?: string) {
    if (!auditType) return PAPER_CATALOGUE;
    const allowed = new Set(ALLOWED_CODES_BY_AUDIT_TYPE[auditType] ?? []);
    if (allowed.size === 0) return PAPER_CATALOGUE;
    return PAPER_CATALOGUE.filter(p => allowed.has(p.code));
  }

  async findAllForAudit(auditId: string, user: AuthUser) {
    await this.assertAuditAccess(auditId, user);
    return this.prisma.workingPaper.findMany({
      where:   { auditId },
      orderBy: [{ indexSection: 'asc' }, { code: 'asc' }],
      select: {
        ...LIST_PAPER_FIELDS,
        preparedBy: { select: { id: true, name: true, avatarUrl: true } },
        reviewedBy: { select: { id: true, name: true, avatarUrl: true } },
        _count:     { select: { findings: true, comments: true, tickEntries: true } },
      },
    });
  }

  async findAllForOrg(
    user: AuthUser,
    page     = 1,
    limit    = 30,
    status?: string, // uno o varios separados por coma
    auditId?: string,
    search?: string,
    mine = false,
  ) {
    limit = Math.min(Math.max(limit, 1), MAX_PAGE_SIZE);
    page = Math.max(page, 1);
    const estados = estadosDeFiltro(status);
    const term = searchTerm(search);
    const scope = {
      audit: visibleAuditWhere(user), // sin las auditorías en modo investigación ajenas a su equipo
      ...(auditId && { auditId }),
      AND: [
        ...(term ? [{ OR: [{ title: term }, { code: term }, { audit: { title: term } }] }] : []),
        ...(mine ? [{ OR: [{ preparedById: user.id }, { reviewedById: user.id }] }] : []),
      ],
    };
    const where = { ...scope, ...(estados.length > 0 && { status: { in: estados } }) };

    const [data, total, groups] = await Promise.all([
      this.prisma.workingPaper.findMany({
        where,
        skip:    (page - 1) * limit,
        take:    limit,
        orderBy: [{ auditId: 'asc' }, { indexSection: 'asc' }, { code: 'asc' }],
        select: {
          ...LIST_PAPER_FIELDS,
          audit:      { select: { id: true, title: true } },
          preparedBy: { select: { id: true, name: true } },
          reviewedBy: { select: { id: true, name: true } },
          _count:     { select: { findings: true, tickEntries: true } },
        },
      }),
      this.prisma.workingPaper.count({ where }),
      // Contadores de la cabecera: sin el filtro de estado, para que no queden en cero al filtrar
      this.prisma.workingPaper.groupBy({ by: ['status'], where: scope, _count: { _all: true } }),
    ]);

    const byStatus = Object.fromEntries(groups.map((g) => [g.status, g._count._all]));
    return { data, meta: { total, page, totalPages: Math.ceil(total / limit), byStatus } };
  }

  async findOne(id: string, user: AuthUser) {
    const wp = await this.prisma.workingPaper.findUnique({
      where:   { id },
      include: {
        ...includeFull(user),
        audit: {
          select: {
            id: true, title: true, type: true, scope: true, status: true,
            organizationId: true,
            isInvestigationMode: true,
            requiresEqr: true,
            auditPeriodStart: true,
            auditPeriodEnd: true,
            team:         { select: { userId: true } },
            auditEntity:  { select: { name: true } },
            organization: { select: { name: true, logoUrl: true } },
          },
        },
      },
    });
    if (!wp) throw new NotFoundException('Papel de trabajo no encontrado');
    if (wp.audit.organizationId !== user.organizationId) throw new ForbiddenException();
    // Modo investigación: el papel (y todo lo que pasa por findOne) solo para el equipo, CAE, ADMIN y SUPER_ADMIN
    // (revisión de seguridad F5b, 2026-10-19: antes bastaba con ser de la organización).
    assertInvestigationAccess(wp.audit, user);
    return wp;
  }

  // ─── Procedimientos enriquecidos del papel ─────────────────────────────────
  /**
   * Estructura de un procedimiento (content.procedures[]):
   *   { id, title, statement, development, area, niaRef, addedAt }
   * - title: título corto (negrita)
   * - statement: enunciado del procedimiento (qué se hace)
   * - development: desarrollo / ejecución (lo que el auditor documenta)
   */
  async appendProcedure(
    id: string,
    dto: { procedure?: string; title?: string; statement?: string; development?: string; area?: string; niaRef?: string },
    user: AuthUser,
  ) {
    await this.findEditable(id, user);

    // Compatibilidad: si llega 'procedure' (legacy de sugerencias), lo mapeamos a statement
    const statement = dto.statement ?? dto.procedure ?? '';
    const title = dto.title ?? (dto.area ? `${dto.area}` : 'Procedimiento');

    return this.editarContenido(id, content => {
      const procedures = lista(content.procedures);
      // Evitar duplicados exactos por statement
      const exists = procedures.some(p => (p.statement ?? p.procedure) === statement);
      if (!exists && statement.trim()) {
        procedures.push({
          id:          `proc_${procedures.length + 1}_${Date.now().toString(36)}`,
          title,
          statement,
          development: dto.development ?? '',
          area:        dto.area ?? 'General',
          niaRef:      dto.niaRef,
          addedAt:     new Date().toISOString(),
        });
      }
      content.procedures = procedures;
      return { added: !exists, total: procedures.length, procedures };
    });
  }

  /** Actualizar campos de un procedimiento existente (title/statement/development). */
  async updateProcedure(
    id: string,
    procedureId: string,
    dto: { title?: string; statement?: string; development?: string; area?: string; niaRef?: string },
    user: AuthUser,
  ) {
    await this.findEditable(id, user);
    return this.editarContenido(id, content => {
      const procedures = lista(content.procedures);
      const proc = procedures.find(p => p.id === procedureId);
      if (!proc) throw new NotFoundException('Procedimiento no encontrado');
      Object.assign(proc, {
        ...(dto.title       !== undefined && { title:       dto.title }),
        ...(dto.statement   !== undefined && { statement:   dto.statement }),
        ...(dto.development !== undefined && { development: dto.development }),
        ...(dto.area        !== undefined && { area:        dto.area }),
        ...(dto.niaRef      !== undefined && { niaRef:      dto.niaRef }),
        updatedAt: new Date().toISOString(),
      });
      content.procedures = procedures;
      return proc;
    });
  }

  async removeProcedure(id: string, procedureId: string, user: AuthUser) {
    await this.findEditable(id, user);
    return this.editarContenido(id, content => {
      const procedures = lista(content.procedures);
      const filtered = procedures.filter(p => p.id !== procedureId);
      content.procedures = filtered;
      return { removed: filtered.length < procedures.length, total: filtered.length };
    });
  }

  // ─── Helpers para el PDF (revisión) ────────────────────────────────────────
  async getUserName(userId: string): Promise<string | null> {
    const u = await this.prisma.user.findUnique({
      where: { id: userId }, select: { name: true },
    });
    return u?.name ?? null;
  }

  async getPbcLinksForPdf(paperId: string): Promise<Array<{ code: string; title: string; status: string }>> {
    const links = await this.prisma.pbcPaperLink.findMany({
      where:   { paperId, pbc: { audit: { workingPapers: { some: { id: paperId } } } } }, // solo solicitudes del mismo encargo
      include: { pbc: { select: { id: true, title: true, status: true } } },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return links.map((l: any) => ({
      code:   l.pbc?.id?.slice(0, 8) ?? '',
      title:  l.pbc?.title ?? '',
      status: l.pbc?.status ?? '',
    }));
  }

  // ─── Preprocesamiento automático de PDFs adjuntos (2026-08-24) ───────────────
  // Se aplica en TODO punto de entrada de archivos (secciones, procedimientos,
  // evidencia documental, cédula analítica), para cualquier tipo de auditoría
  // — no solo Fiscal. Orden: sanitizar (quita JS/adjuntos ocultos, defensa
  // contra PDFs maliciosos de terceros) → OCR con ocrType=skip-text (Stirling
  // decide página por página, solo rellena las que no tienen capa de texto,
  // no toca las que ya la tienen) → compactar (evidencia pesada, se hace al
  // final para que el tamaño resultante refleje ya el resto de los cambios).
  // Mejor esfuerzo silencioso: si Stirling-PDF falla, se sube el archivo
  // original tal cual en vez de bloquear la subida por esto.
  private async preprocessUploadedFile(
    file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
  ): Promise<{ buffer: Buffer; originalname: string; mimetype: string; size: number }> {
    if (file.mimetype !== 'application/pdf') return file;
    try {
      const sanitized = await this.pdfTools.sanitizePdf(file.buffer, file.originalname);
      const ocred = await this.pdfTools.ocrPdf(sanitized, file.originalname, 'spa', 'skip-text');
      const compressed = await this.pdfTools.compressPdf(ocred, file.originalname);
      return { ...file, buffer: compressed, size: compressed.length };
    } catch (e) {
      console.error(`[attachments] Preprocesamiento (sanitizar/OCR/compactar) falló para ${file.originalname}, se sube el original:`, e);
      return file;
    }
  }

  /**
   * Guarda un adjunto de evidencia. Lo recibido se conserva intacto (con su huella SHA-256): la copia con OCR y compresión es solo
   * de trabajo, así un PDF con firma digital no pierde su validez en el expediente.
   */
  private async subirAdjunto(
    carpeta: string,
    original: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    user: AuthUser,
  ) {
    const copia = await this.preprocessUploadedFile(original);
    const cambiado = !copia.buffer.equals(original.buffer);
    await this.storageQuota?.assertCanUpload(user.organizationId, {
      sizeBytes: copia.buffer.length + (cambiado ? original.buffer.length : 0), mimeType: original.mimetype, filename: original.originalname,
    });

    const nombre = `${Date.now()}_${original.originalname.replace(/[^\w.\-]/g, '_')}`;
    const subir = async (path: string, buffer: Buffer) => {
      const { error } = await this.supabaseAdmin.storage.from('audit-files').upload(path, buffer, {
        contentType: original.mimetype || 'application/octet-stream', cacheControl: '3600', upsert: false,
      });
      if (error) throw new BadRequestException(`Error al subir archivo: ${error.message}`);
      return this.supabaseAdmin.storage.from('audit-files').getPublicUrl(path).data.publicUrl;
    };
    const originalUrl = cambiado ? await subir(`${carpeta}/originales/${nombre}`, original.buffer) : undefined;
    const url = await subir(`${carpeta}/${nombre}`, copia.buffer);

    return {
      id:           `att_${Date.now().toString(36)}`,
      filename:     original.originalname,
      url,
      mimeType:     original.mimetype,
      size:         copia.buffer.length,
      uploadedAt:   new Date().toISOString(),
      uploadedById: user.id,
      sha256:       createHash('sha256').update(original.buffer).digest('hex'),
      ...(originalUrl && { originalUrl, originalSize: original.buffer.length }),
    };
  }

  // ─── Adjuntar archivo de soporte a una SECCIÓN ─────────────────────────────
  async attachToSection(
    paperId: string,
    sectionKey: string,
    file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    user: AuthUser,
  ) {
    await this.findEditable(paperId, user); // access guard

    const section = await this.prisma.paperSection.findFirst({
      where: { paperId, sectionKey },
    });
    if (!section) throw new NotFoundException('Sección no encontrada');

    const attachment = await this.subirAdjunto(`sections/${paperId}/${sectionKey}`, file, user);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const attachments = Array.isArray(section.attachments) ? (section.attachments as any[]) : [];
    attachments.push(attachment);

    await this.prisma.paperSection.update({
      where: { id: section.id },
      data:  { attachments: attachments as Prisma.InputJsonValue },
    });
    return attachment;
  }

  async removeSectionAttachment(paperId: string, sectionKey: string, attachmentId: string, user: AuthUser) {
    await this.findEditable(paperId, user);
    const section = await this.prisma.paperSection.findFirst({ where: { paperId, sectionKey } });
    if (!section) throw new NotFoundException('Sección no encontrada');

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const attachments = (Array.isArray(section.attachments) ? (section.attachments as any[]) : [])
      .filter(a => a.id !== attachmentId);

    await this.prisma.paperSection.update({
      where: { id: section.id },
      data:  { attachments: attachments as Prisma.InputJsonValue },
    });
    return { removed: true };
  }

  // ─── F3: Adjuntar archivo de soporte a un procedimiento ────────────────────
  async attachToProcedure(
    id: string,
    procedureId: string,
    file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    user: AuthUser,
  ) {
    const wp = await this.findEditable(id, user);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const content = (wp.content ?? {}) as Record<string, any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const procedures: any[] = Array.isArray(content.procedures) ? content.procedures : [];
    const idx = procedures.findIndex(p => p.id === procedureId);
    if (idx === -1) throw new NotFoundException('Procedimiento no encontrado');

    const attachment = await this.subirAdjunto(`procedures/${id}/${procedureId}`, file, user);
    // Se relee al escribir: la subida tarda y mientras tanto el papel pudo cambiar.
    await this.editarContenido(id, actual => {
      const lista_ = lista(actual.procedures);
      const proc = lista_.find(p => p.id === procedureId);
      if (!proc) throw new NotFoundException('Procedimiento no encontrado');
      proc.attachments = [...(proc.attachments ?? []), attachment];
      actual.procedures = lista_;
    });

    return attachment;
  }

  async removeAttachment(id: string, procedureId: string, attachmentId: string, user: AuthUser) {
    await this.findEditable(id, user);
    return this.editarContenido(id, content => {
      const procedures = lista(content.procedures);
      const proc = procedures.find(p => p.id === procedureId);
      if (!proc) throw new NotFoundException('Procedimiento no encontrado');
      proc.attachments = (proc.attachments ?? []).filter((a: { id: string }) => a.id !== attachmentId);
      content.procedures = procedures;
      return { removed: true };
    });
  }

  // ─── F4: Evidencia documental (STANDARD papers) ────────────────────────────
  async attachToDocumentEvidence(
    paperId: string,
    rowId: string,
    file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    user: AuthUser,
  ) {
    await this.findEditable(paperId, user);
    const attachment = await this.subirAdjunto(`docevidence/${paperId}/${rowId}`, file, user);
    await this.editarContenido(paperId, content => {
      const rows = lista(content.documentEvidence);
      let row = rows.find(r => r.id === rowId);
      if (!row) {
        row = { id: rowId, name: '', description: '', reviewedBy: '', attachments: [] };
        rows.push(row);
      }
      row.attachments = [...(row.attachments ?? []), attachment];
      content.documentEvidence = rows;
    });
    return attachment;
  }

  async removeDocumentEvidenceAttachment(
    paperId: string,
    rowId: string,
    attachmentId: string,
    user: AuthUser,
  ) {
    await this.findEditable(paperId, user);
    return this.editarContenido(paperId, content => {
      const rows = lista(content.documentEvidence);
      const row = rows.find(r => r.id === rowId);
      if (!row) throw new NotFoundException('Fila de evidencia no encontrada');
      row.attachments = (row.attachments ?? []).filter((a: { id: string }) => a.id !== attachmentId);
      content.documentEvidence = rows;
      return { removed: true };
    });
  }

  // ─── F5: Analítica de cuentas (ACCOUNT_SCHEDULE) — adjuntos por fila ────────
  async attachToAccountSchedule(
    paperId: string,
    rowId: string,
    file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    user: AuthUser,
  ) {
    await this.findEditable(paperId, user);
    const attachment = await this.subirAdjunto(`acct-schedule/${paperId}/${rowId}`, file, user);

    await this.editarContenido(paperId, content => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const acctEvidence: Record<string, any> = content.accountScheduleEvidence ?? {};
      const rowEvidence = acctEvidence[rowId] ?? { attachments: [] };
      rowEvidence.attachments = [...(rowEvidence.attachments ?? []), attachment];
      acctEvidence[rowId] = rowEvidence;
      content.accountScheduleEvidence = acctEvidence;
    });
    return attachment;
  }

  async removeAccountScheduleAttachment(
    paperId: string,
    rowId: string,
    attachmentId: string,
    user: AuthUser,
  ) {
    await this.findEditable(paperId, user);
    return this.editarContenido(paperId, content => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const acctEvidence: Record<string, any> = content.accountScheduleEvidence ?? {};
      const rowEvidence = acctEvidence[rowId];
      if (!rowEvidence) throw new NotFoundException('Fila de cédula analítica no encontrada');
      rowEvidence.attachments = (rowEvidence.attachments ?? []).filter((a: { id: string }) => a.id !== attachmentId);
      content.accountScheduleEvidence = acctEvidence;
      return { removed: true };
    });
  }

  // ─── TB Accounts: Devuelve cuentas clasificadas del B-00 para importar ──────

  async getTbAccountsForPaper(paperId: string, user: AuthUser) {
    const paper = await this.prisma.workingPaper.findUnique({
      where:   { id: paperId },
      include: { audit: { select: { id: true, organizationId: true, ...INVESTIGATION_SELECT } } },
    });
    if (!paper) throw new NotFoundException('Papel no encontrado');
    if (paper.audit.organizationId !== user.organizationId) throw new ForbiddenException();
    assertInvestigationAccess(paper.audit, user); // modo investigación (2026-10-25): todas las cuentas con saldo actual y anterior

    const b00 = await this.prisma.workingPaper.findFirst({
      where:  { auditId: paper.audit.id, paperCode: 'PT-FIN-B00' },
      select: { id: true },
    });
    if (!b00) return { accounts: [], message: 'No hay Balance de Comprobación en B-00' };

    const b00Sections = await this.prisma.paperSection.findMany({
      where:  { paperId: b00.id, sectionKey: { in: ['S1', 'S2'] } },
      select: { sectionKey: true, value: true },
    });
    const s2 = b00Sections.find(s => s.sectionKey === 'S2');
    if (!s2?.value) return { accounts: [], message: 'B-00 aún no tiene clasificación guardada' };
    if (classificationOutdated(b00Sections)) return { accounts: [], message: BALANCE_CHANGED_MESSAGE };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows: any[] = Array.isArray(s2.value) ? s2.value : [];
    return {
      accounts: rows.map((r) => ({
        cuenta:         String(r.cuenta ?? ''),
        descripcion:    String(r.descripcion ?? ''),
        saldo_actual:   Number(r.saldo_actual ?? 0),
        saldo_anterior: Number(r.saldo_anterior ?? 0),
        sub_sumaria:    String(r.sub_sumaria ?? ''),
        grupo:          String(r.grupo ?? ''),
      })),
      message: `${rows.length} cuentas disponibles desde B-00`,
    };
  }

  // ─── F3: Referencias cruzadas — vincular procedimiento con otro papel ──────
  async addCrossRefToProcedure(
    id: string,
    procedureId: string,
    targetPaperId: string,
    user: AuthUser,
  ) {
    const wp = await this.findEditable(id, user);

    const target = await this.prisma.workingPaper.findFirst({
      where:   { id: targetPaperId, auditId: wp.auditId },
      select:  { id: true, code: true, paperCode: true, title: true },
    });
    if (!target) throw new NotFoundException('Papel destino no encontrado en esta auditoría');

    return this.editarContenido(id, content => {
      const procedures = lista(content.procedures);
      const proc = procedures.find(p => p.id === procedureId);
      if (!proc) throw new NotFoundException('Procedimiento no encontrado');
      const crossRefs = proc.crossRefs ?? [];
      if (!crossRefs.some((r: { paperId: string }) => r.paperId === target.id)) {
        crossRefs.push({ paperId: target.id, code: target.paperCode ?? target.code, title: target.title });
      }
      proc.crossRefs = crossRefs;
      content.procedures = procedures;
      return crossRefs;
    });
  }

  async removeCrossRefFromProcedure(id: string, procedureId: string, targetPaperId: string, user: AuthUser) {
    await this.findEditable(id, user);
    return this.editarContenido(id, content => {
      const procedures = lista(content.procedures);
      const proc = procedures.find(p => p.id === procedureId);
      if (!proc) throw new NotFoundException('Procedimiento no encontrado');
      proc.crossRefs = (proc.crossRefs ?? []).filter((r: { paperId: string }) => r.paperId !== targetPaperId);
      content.procedures = procedures;
      return { removed: true };
    });
  }

  /** Cambia `content` releyéndolo con la fila bloqueada: dos cambios a la vez no se borran entre sí. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private editarContenido<T>(id: string, cambiar: (content: Record<string, any>) => T): Promise<T> {
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 FROM "working_papers" WHERE "id" = ${id} FOR UPDATE`;
      const actual = await tx.workingPaper.findUnique({ where: { id }, select: { content: true } });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const content = { ...((actual?.content ?? {}) as Record<string, any>) };
      const resultado = cambiar(content);
      await tx.workingPaper.update({ where: { id }, data: { content: content as Prisma.InputJsonValue } });
      return resultado;
    });
  }

  /** findOne + rechazo si el papel está firmado o cerrado. Para toda operación que cambie su contenido. */
  private async findEditable(id: string, user: AuthUser) {
    const wp = await this.findOne(id, user);
    assertPaperEditable(wp);
    return wp;
  }

  async update(id: string, dto: UpdateWorkingPaperDto, user: AuthUser) {
    const wp = await this.findEditable(id, user);

    if (dto.reviewerId) {
      await assertInOrg(this.prisma.user, dto.reviewerId, { organizationId: user.organizationId }, 'El revisor');
      if (dto.reviewerId === wp.preparedById) {
        const reviewerRole = dto.reviewerId === user.id
          ? user.role
          : (await this.prisma.user.findUnique({ where: { id: dto.reviewerId }, select: { role: true } }))?.role ?? 'READ_ONLY';
        assertCanSelfReview(reviewerRole);
      }
    }

    // Snapshot version before updating
    await this.prisma.workingPaperVersion.create({
      data: {
        paperId:   id,
        version:   wp.version,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        content:   wp.content as any,
        changedBy: user.id,
        diff:      {},
      },
    });

    // El contenido se mezcla sobre lo guardado (leído con la fila bloqueada): solo cambian las claves enviadas.
    const updated = await this.prisma.$transaction(async tx => {
    let content: Record<string, unknown> | undefined;
    if (dto.content !== undefined) {
      await tx.$queryRaw`SELECT 1 FROM "working_papers" WHERE "id" = ${id} FOR UPDATE`;
      const actual = await tx.workingPaper.findUnique({ where: { id }, select: { content: true } });
      content = mezclarContenido((actual?.content ?? {}) as Record<string, unknown>, dto.content as Record<string, unknown>);
    }
    return tx.workingPaper.update({
      where: { id },
      data:  {
        ...(dto.title      !== undefined && { title: dto.title }),
        ...(dto.ref        !== undefined && { ref: dto.ref }),
        ...(content !== undefined && { content: content as Prisma.InputJsonValue }),
        ...(dto.conclusion !== undefined && { conclusion: dto.conclusion }),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ...(dto.tickMarks  !== undefined && { tickMarks: dto.tickMarks as any }),
        ...(dto.crossReferences !== undefined && {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          crossReferences: dto.crossReferences as any,
        }),
        ...(dto.reviewerId  !== undefined && { reviewedById: dto.reviewerId }),
        ...(dto.aiAssisted  !== undefined && { aiAssisted: dto.aiAssisted }),
        version: { increment: 1 },
      },
      include: includeFull(user),
    });
    });

    // Propagate content changes to downstream graph dependents
    if (dto.content !== undefined) {
      await this.paperGraph.onSectionUpdated(id, 'content', updated.content);
    }

    return updated;
  }

  async updateStatus(id: string, dto: UpdateWorkingPaperStatusDto, user: AuthUser) {
    const wp = await this.findOne(id, user);

    const reopening = assertStatusChange(wp, dto.status, user.role, dto.reviewNotes);
    assertCanFinalize(dto.status, user.role);
    assertCanMarkReviewed(dto.status, user.role);

    if (dto.status === WorkingPaperStatus.APPROVED) {
      const approverRoles: string[] = [UserRole.AUDIT_MANAGER, UserRole.CAE, UserRole.SENIOR_AUDITOR];
      const canApprove = wp.reviewedById === user.id || approverRoles.includes(user.role);
      if (!canApprove) throw new ForbiddenException('Solo el revisor asignado o un gerente puede aprobar este papel');
      // Aun siendo el revisor asignado, un auditor no aprueba lo que él mismo preparó.
      if (wp.preparedById === user.id) assertCanSelfReview(user.role);
    }

    // Misma compuerta EQR que la firma: este endpoint dejaba marcar el papel disparador como emitido (APPROVED/SIGNED_OFF/CLOSED/ARCHIVED, estados
    // que el devengo, el Comité y QAIP cuentan como «informe emitido») sin pasar por la EQR.
    if (wp.isCompletionTrigger && TRIGGER_DONE_STATUSES.has(dto.status)) {
      await assertEqrCompleted(this.prisma, { id: wp.auditId, requiresEqr: wp.audit.requiresEqr });
    }

    // La reapertura deja constancia en los comentarios de quién había firmado, porque la firma final se anula.
    let previousSignature = '';
    if (reopening && wp.signedOffAt) {
      const signer = wp.signedOffById
        ? await this.prisma.user.findFirst({ where: { id: wp.signedOffById, organizationId: user.organizationId }, select: { name: true } })
        : null;
      previousSignature = ` (firma final anulada: ${signer?.name ?? 'sin nombre'}, ${wp.signedOffAt.toISOString().slice(0, 10)})`;
    }
    const comment = reopening ? `Reapertura del papel${previousSignature}: ${dto.reviewNotes}` : dto.reviewNotes;
    if (comment) {
      await this.prisma.workingPaperComment.create({
        data: { paperId: id, authorId: user.id, content: comment },
      });
    }

    // F6.4 Set retention date when paper is closed (7 years default)
    const retentionData = dto.status === WorkingPaperStatus.CLOSED
      ? { retentionUntil: new Date(Date.now() + 7 * 365.25 * 24 * 3600 * 1000) }
      : {};

    const firma = dto.status === WorkingPaperStatus.SIGNED_OFF && !wp.signedOffAt;

    const updated = await this.prisma.workingPaper.update({
      where:   { id },
      data:    {
        status: dto.status,
        ...retentionData,
        ...(firma && { signedOffById: user.id, signedOffAt: new Date() }),
        ...(reopening && { signedOffById: null, signedOffAt: null, signedOffPdfPath: null }),
      },
      include: includeFull(user),
    });
    await this.avisarCambioDePapel(wp, dto.status, user);
    if (!firma) return updated;

    const signedOffPdfPath = await this.signAndStorePaperPdf(id, wp.auditId, 'signoff', user);
    return signedOffPdfPath
      ? this.prisma.workingPaper.update({ where: { id }, data: { signedOffPdfPath }, include: includeFull(user) })
      : updated;
  }

  /** Enviado a revisión: a quien lo revisa. Devuelto con observaciones: a quien lo preparó. */
  private async avisarCambioDePapel(
    wp: { id: string; auditId: string; code: string; title: string; status: WorkingPaperStatus; preparedById: string | null; reviewedById: string | null },
    nuevo: WorkingPaperStatus | undefined,
    user: AuthUser,
  ): Promise<void> {
    if (!nuevo || nuevo === wp.status) return;
    const aRevision = nuevo === WorkingPaperStatus.PENDING_REVIEW;
    if (!aRevision && nuevo !== WorkingPaperStatus.RETURNED) return;
    const userIds = aRevision
      ? (wp.reviewedById ? [wp.reviewedById] : await auditTeamIds(this.prisma, wp.auditId, true))
      : [wp.preparedById];
    await notifyUsers(this.prisma, {
      organizationId: user.organizationId, actorId: user.id, userIds,
      type: aRevision ? 'PAPER_TO_REVIEW' : 'PAPER_RETURNED',
      title: aRevision ? 'Papel por revisar' : 'Te devolvieron un papel con observaciones',
      body: `${wp.code} ${wp.title}`, entityType: 'workingPaper', entityId: wp.id,
    });
  }

  async remove(id: string, user: AuthUser): Promise<{ deleted: boolean }> {
    const wp = await this.prisma.workingPaper.findFirst({
      where: { id, audit: { organizationId: user.organizationId } },
      select: { id: true, status: true, signedOffAt: true, retentionUntil: true, audit: { select: INVESTIGATION_SELECT } },
    });
    if (!wp) throw new NotFoundException('Papel de trabajo no encontrado');
    assertInvestigationAccess(wp.audit, user);
    assertPaperDeletable(wp);
    // Las actas enviadas a firma (firmadas, rechazadas o revocadas) son evidencia: sin el papel nadie podría verlas.
    const signatureHistory = await this.prisma.signatureRequest.count({
      where: { organizationId: user.organizationId, documentType: SignatureDocumentType.INTERVIEW_RECORD, targetId: id },
    });
    if (signatureHistory > 0) {
      throw new ConflictException('Este papel tiene actas enviadas a firma electrónica y se conserva como evidencia: no se puede eliminar.');
    }

    // All child records (PaperSection, WorkingPaperVersion, WorkingPaperComment,
    // TickMarkEntry, PaperLink) have onDelete: Cascade — one delete suffices.
    await this.prisma.workingPaper.delete({ where: { id } });
    // Borrar las filas no borra los archivos de Storage del papel (secciones, evidencia, cédulas contables y procedimientos): quedaban
    // carpetas sin dueño. Best-effort: si falla, el barrido de huérfanos (scripts/storage-orphans.ts) lo encuentra.
    await removeStoragePrefixes(this.supabaseAdmin, [`sections/${id}`, `docevidence/${id}`, `acct-schedule/${id}`, `procedures/${id}`]);
    return { deleted: true };
  }

  async getIndex(auditId: string, user: AuthUser) {
    await this.assertAuditAccess(auditId, user);
    const papers = await this.prisma.workingPaper.findMany({
      where:   { auditId },
      orderBy: [{ indexSection: 'asc' }, { code: 'asc' }],
      select:  {
        id: true, code: true, title: true, type: true,
        indexSection: true, status: true, aiAssisted: true, version: true,
        preparedBy: { select: { id: true, name: true } },
        reviewedBy: { select: { id: true, name: true } },
        _count: { select: { findings: true, tickEntries: true, comments: true } },
      },
    });

    return papers.reduce<Record<string, typeof papers>>((acc, wp) => {
      acc[wp.indexSection] = acc[wp.indexSection] ?? [];
      acc[wp.indexSection].push(wp);
      return acc;
    }, {});
  }

  // ─── Tick mark entries ────────────────────────────────────────────────────────

  async addTickMarkEntry(
    id: string,
    dto: AddTickMarkEntryDto,
    user: AuthUser,
  ) {
    await this.findEditable(id, user); // access check

    return this.prisma.tickMarkEntry.create({
      data: {
        paperId:   id,
        fieldPath: dto.fieldPath,
        tickMark:  dto.tickMark,
        note:      dto.note,
        createdBy: user.id,
      },
    });
  }

  async removeTickMarkEntry(entryId: string, user: AuthUser) {
    const entry = await this.prisma.tickMarkEntry.findUnique({
      where:   { id: entryId },
      include: { paper: { include: { audit: { select: AUDIT_ACCESS_SELECT } } } },
    });
    if (!entry) throw new NotFoundException('Marca de auditoría no encontrada');
    if (entry.paper.audit.organizationId !== user.organizationId) throw new ForbiddenException();
    assertInvestigationAccess(entry.paper.audit, user);

    assertPaperEditable(entry.paper);

    await this.prisma.tickMarkEntry.delete({ where: { id: entryId } });
    return { deleted: true };
  }

  // ─── Comments ────────────────────────────────────────────────────────────────

  async addComment(id: string, dto: AddCommentDto, user: AuthUser) {
    await this.findOne(id, user); // access check

    return this.prisma.workingPaperComment.create({
      data: { paperId: id, authorId: user.id, content: dto.content },
    });
  }

  async resolveComment(commentId: string, user: AuthUser) {
    const comment = await this.prisma.workingPaperComment.findUnique({
      where:   { id: commentId },
      include: { paper: { include: { audit: { select: AUDIT_ACCESS_SELECT } } } },
    });
    if (!comment) throw new NotFoundException('Comentario no encontrado');
    if (comment.paper.audit.organizationId !== user.organizationId) throw new ForbiddenException();
    assertInvestigationAccess(comment.paper.audit, user);

    return this.prisma.workingPaperComment.update({
      where: { id: commentId },
      data:  { resolved: true, resolvedBy: user.id },
    });
  }

  // ─── Version history ──────────────────────────────────────────────────────────

  async getVersionHistory(id: string, user: AuthUser) {
    await this.findOne(id, user); // access check

    return this.prisma.workingPaperVersion.findMany({
      where:   { paperId: id },
      orderBy: { version: 'desc' },
      select:  {
        id: true, version: true, changedAt: true, changedBy: true,
      },
    });
  }

  // ─── F6.6 Checkout / collaborative lock ──────────────────────────────────────

  private readonly CHECKOUT_TTL_MS = 30 * 60 * 1000; // 30 minutes

  async checkout(id: string, user: AuthUser) {
    const wp = await this.findEditable(id, user);

    const now = new Date();

    // Check if someone else has it checked out and the lock hasn't expired
    if (
      wp.checkedOutById &&
      wp.checkedOutById !== user.id &&
      wp.checkedOutAt &&
      now.getTime() - new Date(wp.checkedOutAt).getTime() < this.CHECKOUT_TTL_MS
    ) {
      return {
        success:     false,
        lockedBy:    wp.checkedOutById,
        lockedAt:    wp.checkedOutAt,
        expiresAt:   new Date(new Date(wp.checkedOutAt).getTime() + this.CHECKOUT_TTL_MS),
      };
    }

    await this.prisma.workingPaper.update({
      where: { id },
      data:  { checkedOutById: user.id, checkedOutAt: now },
    });

    return { success: true, checkedOutById: user.id, checkedOutAt: now };
  }

  async checkin(id: string, user: AuthUser) {
    const wp = await this.findOne(id, user);

    // Only the current holder or a manager can release the lock
    const canRelease =
      wp.checkedOutById === user.id ||
      ([UserRole.CAE, UserRole.AUDIT_MANAGER, UserRole.ADMIN, UserRole.SUPER_ADMIN] as string[]).includes(user.role);

    if (!canRelease) {
      throw new ForbiddenException('Solo el usuario que abrió el papel puede liberarlo');
    }

    await this.prisma.workingPaper.update({
      where: { id },
      data:  { checkedOutById: null, checkedOutAt: null },
    });

    return { success: true };
  }

  // ─── Generación del PDF completo de un papel (reutilizable) ──────────────────
  // Extraído del endpoint GET :id/pdf (antes vivía inline en el controller) para
  // poder generar el mismo PDF también desde signOff() al momento de firmar —
  // ver eslint-disable-next-line comments heredados del código original.
  async generatePaperPdf(id: string, user: AuthUser, paper: PaperFormat = 'Letter'): Promise<{ buffer: Buffer; filename: string }> {
    const wp = await this.findOne(id, user);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = wp as any;

    const versions = await this.paperVersions.listVersions(id, user).catch(() => []);
    const pbcLinks = await this.getPbcLinksForPdf(id).catch(() => []);
    const signedOffName = w.signedOffById
      ? await this.getUserName(w.signedOffById).catch(() => null)
      : null;

    const tplByKey = new Map(
      (PAPER_TEMPLATES[w.paperCode ?? ''] ?? []).map(t => [t.sectionKey, t]),
    );

    // El programa de auditoría vive en sus propias tablas: sin esto la sección salía «Sin completar».
    const program = (w.sections ?? []).some((s: Record<string, unknown>) => s.fieldType === 'PROCEDURE_GRID')
      ? await this.prisma.auditProcedure.findMany({
        where:   { section: { paperId: id } },
        orderBy: { sortOrder: 'asc' },
        include: { steps: { orderBy: { sortOrder: 'asc' }, include: { evidences: { select: { fileName: true } } } } },
      })
      : [];

    const fieldEvidence = await this.prisma.fieldEvidence.findMany({
      where:   { paperId: id },
      include: { findings: true },
      orderBy: { capturedAt: 'desc' },
    }).catch(() => []);

    const body = renderWorkingPaperBody({
      paper: {
        code:         w.code,
        paperCode:    w.paperCode,
        title:        w.title,
        type:         w.type,
        wpKind:       w.wpKind,
        status:       w.status,
        indexSection: w.indexSection,
        qualityScore: w.qualityScore,
        conclusion:   w.conclusion,
        narrative:    w.narrative,
        preparedBy:   w.preparedBy ? { name: w.preparedBy.name } : null,
        reviewedBy:   w.reviewedBy ? { name: w.reviewedBy.name } : null,
        preparedAt:   w.preparedAt?.toISOString?.() ?? null,
        reviewedAt:   w.reviewedAt?.toISOString?.() ?? null,
        version:      w.version,
        audit:        { title: w.audit?.title ?? '' },
        sections:     (w.sections ?? []).map((s: Record<string, unknown>) => ({
          sectionKey: s.sectionKey, label: s.label, value: s.value, fieldType: s.fieldType,
          tab: tplByKey.get(s.sectionKey as string)?.tab ?? null,
          attachments: Array.isArray(s.attachments) ? s.attachments : [],
          procedures: program.filter(p => p.sectionId === s.id),
        })),
        content:      w.content,
        sourceLinks:  (w.sourceLinks ?? []).map((l: Record<string, any>) => ({
          targetCode: l.target?.code, targetTitle: l.target?.title,
          sourceField: l.sourceField, targetField: l.targetField, mappingType: l.mappingType,
        })),
        targetLinks:  (w.targetLinks ?? []).map((l: Record<string, any>) => ({
          sourceCode: l.source?.code, sourceTitle: l.source?.title,
          sourceField: l.sourceField, targetField: l.targetField, mappingType: l.mappingType,
        })),
        comments:     (w.comments ?? []).map((c: Record<string, any>) => ({
          content: c.content, createdAt: c.createdAt?.toISOString?.() ?? null, resolved: c.resolved,
        })),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        versions:     (versions as any[]).map(v => ({
          version: v.version, changedAt: v.changedAt, changedBy: v.changedBy,
          reason: v.reason, wordCount: v.wordCount,
        })),
        qualityReport: w.qualityReport ?? null,
        signOff: {
          preparedByName:  w.preparedBy?.name ?? null,
          preparedAt:      w.preparedAt?.toISOString?.() ?? null,
          reviewedByName:  w.reviewedBy?.name ?? null,
          reviewedAt:      w.reviewedAt?.toISOString?.() ?? null,
          signedOffByName: signedOffName,
          signedOffAt:     w.signedOffAt?.toISOString?.() ?? null,
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        pbcLinks: (pbcLinks as any[]).map(p => ({ code: p.code, title: p.title, status: p.status })),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        fieldEvidence: (fieldEvidence as any[]).map(e => ({
          kind: e.kind, status: e.status, capturedAt: e.capturedAt?.toISOString?.() ?? null,
          capturedByName: e.capturedByName, lugar: e.lugar, descripcion: e.descripcion,
          consentimiento: e.consentimiento, filename: e.filename,
          textoOriginal: e.textoOriginal, transcript: e.transcript, anotaciones: e.anotaciones,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          findings: (e.findings as any[] ?? []).map((f: any) => ({
            tipo: f.tipo, descripcion: f.descripcion, citaTextual: f.citaTextual,
            fuenteRef: f.fuenteRef, nivelRiesgo: f.nivelRiesgo, disposition: f.disposition,
          })),
        })),
      },
    });

    const footerNote = [
      w.paperCode ?? w.code,
      w.audit?.title,
      w.preparedBy?.name ? `Elaborado por: ${w.preparedBy.name}` : null,
    ].filter(Boolean).join(' — ');

    const buffer = await this.pdfService.generateBranded({
      title:    `${w.paperCode ?? w.code} — ${w.title}`,
      subtitle: `Papel de Trabajo · ${w.audit?.title ?? ''}`,
      body,
      options:  { printPageNumbers: true, format: paper, footerNote },
    });

    const filename = `nova-auditech_papel_${(w.paperCode ?? w.code ?? id).replace(/[^\w-]/g, '_')}.pdf`;
    return { buffer, filename };
  }

  // ─── Firma digital del PDF del papel al momento del sign-off ─────────────────
  // Sello de integridad interno (certificado autofirmado por Nova-AudiTech, ver
  // SigningIdentityService) — NO bloquea el sign-off si Stirling-PDF no está
  // disponible: la metadata de aprobación (que ya existía antes de esto) es lo
  // esencial, la firma visual es un enriquecimiento sobre eso.
  private async signAndStorePaperPdf(
    id: string,
    auditId: string,
    level: 'prepare' | 'review' | 'signoff',
    user: AuthUser,
  ): Promise<string | null> {
    try {
      const { buffer, filename } = await this.generatePaperPdf(id, user);
      const identity = await this.signingIdentity.getOrCreateIdentity(user.id);
      const signedPdf = await this.pdfTools.signPdf(
        buffer,
        filename,
        { privateKeyPem: Buffer.from(identity.privateKeyPem), certPem: Buffer.from(identity.certPem), password: '' },
        {
          name:     user.name,
          reason:   level === 'prepare' ? 'Preparación de papel de trabajo'
                  : level === 'review'  ? 'Revisión de papel de trabajo'
                  :                       'Aprobación final de papel de trabajo',
          location: 'Nova-AudiTech',
          showSignature: true,
          showLogo: false,
        },
      );

      // Timestamp RFC 3161 — mejor esfuerzo independiente del cert-sign de
      // arriba: si el TSA externo (DigiCert) falla, se sube igual el PDF ya
      // firmado sin sello de tiempo, no se descarta ese trabajo por esto.
      let finalPdf = signedPdf;
      try {
        finalPdf = await this.pdfTools.timestampPdf(signedPdf, filename);
      } catch (e) {
        console.error(`[signOff] Timestamp RFC 3161 falló para ${id} (nivel ${level}), se sube sin sello de tiempo:`, e);
      }

      const path = `signed-papers/${auditId}/${id}/${level}_${Date.now()}.pdf`;
      const { error: upErr } = await this.supabaseAdmin.storage
        .from('audit-files')
        .upload(path, finalPdf, { contentType: 'application/pdf', cacheControl: '3600', upsert: false });
      if (upErr) throw new Error(upErr.message);
      return path;
    } catch (e) {
      // No relanzar: el sign-off en sí (metadata) ya se guardó y es lo que
      // importa para el flujo de auditoría — la firma visual es un plus.
      console.error(`[signOff] No se pudo generar/firmar el PDF del papel ${id} (nivel ${level}):`, e);
      return null;
    }
  }

  // ─── F6.2 Sign-off matrix ─────────────────────────────────────────────────────

  async signOff(
    id: string,
    level: 'prepare' | 'review' | 'signoff',
    user: AuthUser,
  ) {
    const wp = await this.findOne(id, user);
    assertCanSign(wp, level, user);

    if (level === 'review' || level === 'signoff') {
      const managerRoles: string[] = [
        UserRole.AUDIT_MANAGER, UserRole.CAE, UserRole.SENIOR_AUDITOR,
        UserRole.ADMIN, UserRole.SUPER_ADMIN,
      ];
      if (!managerRoles.includes(user.role)) {
        throw new ForbiddenException('Solo gerentes o revisores pueden firmar en este nivel');
      }
    }

    if (level === 'signoff') {
      const signOffRoles: string[] = [UserRole.CAE, UserRole.AUDIT_MANAGER, UserRole.ADMIN, UserRole.SUPER_ADMIN];
      if (!signOffRoles.includes(user.role)) {
        throw new ForbiddenException('Solo el CAE o Gerente de Auditoría pueden realizar la firma final');
      }

      // ─── QAIP V3 — gate de Revisión de Calidad del Encargo (NIGC 2) ───────
      // Solo aplica al papel disparador del cierre del encargo (Interna: E-03/
      // PT-INFORME-FINAL; Externa Financiera v1.0: E-02) y solo cuando el encargo
      // fue marcado como que requiere EQR — para todo lo demás es exactamente el
      // comportamiento de siempre (requiresEqr default false = no-op).
      if (wp.isCompletionTrigger) await assertEqrCompleted(this.prisma, { id: wp.auditId, requiresEqr: wp.audit.requiresEqr });
    }

    const data: Record<string, unknown> =
      level === 'prepare'  ? { preparedById:  user.id, preparedAt:  new Date() } :
      level === 'review'   ? { reviewedById:  user.id, reviewedAt:  new Date() } :
                             {
                               signedOffById: user.id, signedOffAt: new Date(),
                               // La firma final deja el papel aprobado (salvo que ya esté cerrado o archivado).
                               ...(wp.status !== WorkingPaperStatus.CLOSED && wp.status !== WorkingPaperStatus.ARCHIVED
                                 && { status: WorkingPaperStatus.SIGNED_OFF }),
                             };

    const updated = await this.prisma.workingPaper.update({
      where:   { id },
      data:    data as any,
      include: includeFull(user),
    });
    await this.avisarCambioDePapel(wp, (data as { status?: WorkingPaperStatus }).status, user);

    // Firma digital del PDF — mejor esfuerzo, no bloquea el sign-off (ver
    // signAndStorePaperPdf). Corre después del update de metadata para que el
    // PDF generado ya refleje quién/cuándo firmó en este nivel.
    const pdfPath = await this.signAndStorePaperPdf(id, wp.auditId, level, user);
    if (pdfPath) {
      const pdfField = level === 'prepare' ? 'preparedPdfPath' : level === 'review' ? 'reviewedPdfPath' : 'signedOffPdfPath';
      return this.prisma.workingPaper.update({
        where:   { id },
        data:    { [pdfField]: pdfPath } as any,
        include: includeFull(user),
      });
    }

    return updated;
  }

  /** URL firmada (5 min) para descargar el PDF firmado de un nivel de sign-off —
   * mismo patrón que FieldEvidenceService.obtenerUrlMedia, nunca se persiste. */
  async getSignedPdfUrl(id: string, level: 'prepare' | 'review' | 'signoff', user: AuthUser): Promise<string> {
    const wp = await this.findOne(id, user);
    const path = level === 'prepare' ? (wp as any).preparedPdfPath
      : level === 'review' ? (wp as any).reviewedPdfPath
      : (wp as any).signedOffPdfPath;
    if (!path) throw new NotFoundException('No hay PDF firmado para este nivel todavía');

    const { data, error } = await this.supabaseAdmin.storage
      .from('audit-files')
      .createSignedUrl(path, 300);
    if (error || !data) throw new BadRequestException(error?.message ?? 'No se pudo generar la URL del PDF firmado');
    return data.signedUrl;
  }

  async getSignOffMatrix(auditId: string, user: AuthUser) {
    await this.assertAuditAccess(auditId, user);
    return this.prisma.workingPaper.findMany({
      where:   { auditId },
      orderBy: [{ indexSection: 'asc' }, { code: 'asc' }],
      select: {
        id: true, code: true, indexSection: true, title: true, status: true, type: true,
        preparedById: true, preparedAt:  true, preparedPdfPath: true,
        reviewedById: true, reviewedAt:  true, reviewedPdfPath: true,
        signedOffById: true, signedOffAt: true, signedOffPdfPath: true,
        preparedBy:   { select: { id: true, name: true } },
        reviewedBy:   { select: { id: true, name: true } },
        signedOffBy:  { select: { id: true, name: true } },
        qualityScore: true,
        _count: { select: { comments: true } },
      },
    });
  }

  // ─── F6.3 PBC ↔ Workpaper links ──────────────────────────────────────────────
  // F2 (paso P10, decisión D10): SIN cambios funcionales. `PbcPaperLink.pbcId` apunta a `pbc_requests.id`, que desde F2 es el PAQUETE: el vínculo
  // papel↔solicitud es a nivel paquete (el vínculo por ítem queda para F3, docs/requerimientos-f2-diseno.md §13). Aquí no se cuenta nada: solo se
  // listan los paquetes de la misma auditoría y se vinculan/desvinculan por id, con `status` = estado derivado del paquete. Un paquete nuevo
  // (formato 1) guarda sus archivos en `pbc_files` y ya no escribe `fileUrls` (queda en [] para él): esta lista no los muestra; los muestra el portal PBC.

  async getPbcLinks(paperId: string, user: AuthUser) {
    const wp = await this.findOne(paperId, user);
    // Return all PBC requests for the same audit, marking which are linked
    const [linked, allPbc] = await Promise.all([
      this.prisma.pbcPaperLink.findMany({
        where:   { paperId, pbc: { auditId: wp.auditId } }, // modo investigación: nunca una solicitud de otra auditoría
        include: {
          pbc: {
            select: {
              id: true, title: true, description: true,
              requestedToEmail: true, status: true, fileUrls: true, submittedAt: true,
            },
          },
        },
      }),
      this.prisma.pbcRequest.findMany({
        where: { auditId: wp.auditId },
        select: {
          id: true, title: true, description: true,
          requestedToEmail: true, status: true, fileUrls: true, submittedAt: true,
        },
      }),
    ]);

    const linkedIds = new Set(linked.map(l => l.pbcId));
    return {
      linkedItems: linked,
      availableItems: allPbc.filter(p => !linkedIds.has(p.id)),
    };
  }

  async linkPbc(paperId: string, pbcId: string, user: AuthUser) {
    const wp = await this.findEditable(paperId, user);
    // La solicitud PBC debe ser de la MISMA auditoría que el papel: vincular una de otra (por ejemplo una investigación)
    // y luego listar los vínculos entregaba sus datos y archivos.
    const pbc = await this.prisma.pbcRequest.findFirst({
      where: { id: pbcId, auditId: wp.auditId, audit: { organizationId: user.organizationId } },
    });
    if (!pbc) throw new NotFoundException('Solicitud PBC no encontrada');

    return this.prisma.pbcPaperLink.upsert({
      where:  { pbcId_paperId_sectionKey_rowId: { pbcId, paperId, sectionKey: '', rowId: '' } },
      create: { pbcId, paperId, createdById: user.id },
      update: {},
    });
  }

  async unlinkPbc(linkId: string, user: AuthUser) {
    const link = await this.prisma.pbcPaperLink.findUnique({
      where:   { id: linkId },
      include: { paper: { include: { audit: { select: AUDIT_ACCESS_SELECT } } } },
    });
    if (!link) throw new NotFoundException('Vínculo no encontrado');
    if (link.paper.audit.organizationId !== user.organizationId) throw new ForbiddenException();
    assertInvestigationAccess(link.paper.audit, user);

    assertPaperEditable(link.paper);

    await this.prisma.pbcPaperLink.delete({ where: { id: linkId } });
    return { deleted: true };
  }

  // ─── PBC vinculado a una FILA específica (no todo el papel) ─────────────────
  // Mismo modelo (PbcPaperLink), solo que sectionKey/rowId dejan de ser "" —
  // así se puede decir "esta solicitud PBC es la que cierra ESTE hallazgo
  // puntual" en vez de solo "este papel tiene evidencia PBC en algún lado".

  async getPbcLinksForRow(paperId: string, sectionKey: string, rowId: string, user: AuthUser) {
    const wp = await this.findOne(paperId, user);
    const [linked, allPbc] = await Promise.all([
      this.prisma.pbcPaperLink.findMany({
        where:   { paperId, sectionKey, rowId, pbc: { auditId: wp.auditId } },
        include: {
          pbc: {
            select: { id: true, title: true, description: true, status: true, submittedAt: true },
          },
        },
      }),
      this.prisma.pbcRequest.findMany({
        where:  { auditId: wp.auditId },
        select: { id: true, title: true, description: true, status: true, submittedAt: true },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const linkedIds = new Set(linked.map(l => l.pbcId));
    return {
      linkedItems: linked,
      availableItems: allPbc.filter(p => !linkedIds.has(p.id)),
    };
  }

  async linkPbcToRow(paperId: string, sectionKey: string, rowId: string, pbcId: string, user: AuthUser) {
    const wp = await this.findEditable(paperId, user);
    const pbc = await this.prisma.pbcRequest.findFirst({
      where: { id: pbcId, auditId: wp.auditId, audit: { organizationId: user.organizationId } },
    });
    if (!pbc) throw new NotFoundException('Solicitud PBC no encontrada');
    if (!sectionKey || !rowId) throw new BadRequestException('sectionKey y rowId son requeridos para vincular por fila');

    return this.prisma.pbcPaperLink.upsert({
      where:  { pbcId_paperId_sectionKey_rowId: { pbcId, paperId, sectionKey, rowId } },
      create: { pbcId, paperId, sectionKey, rowId, createdById: user.id },
      update: {},
    });
  }

  // ─── Master paper consolidation ───────────────────────────────────────────

  /**
   * Trigger AI consolidation of a MASTER paper.
   *
   * 1. Validates wpKind === MASTER.
   * 2. Sets syncStatus = REGENERATING (returned immediately to caller).
   * 3. Discovers source papers:
   *      a) Via explicit PaperLinks (targetId = this paper, isActive = true)
   *      b) Fallback: finds PT-A1, PT-A2, PT-A4 by paperCode in the same audit
   * 4. Emits `paper.consolidate` event — PaperConsolidationService handles it
   *    asynchronously: calls Gemini, updates sections, marks SYNCED.
   */
  async consolidateMasterPaper(id: string, user: AuthUser, mode: 'overwrite' | 'merge' = 'merge') {
    const wp = await this.findEditable(id, user);

    if (wp.wpKind !== WpKind.MASTER) {
      throw new BadRequestException(
        'Solo los papeles MASTER pueden ser consolidados mediante este endpoint',
      );
    }

    // Estos maestros no tienen consolidación con IA: aceptarla los dejaría «Al día» sin haber leído ni cambiado nada.
    const code = wp.paperCode ?? null;
    if (!/^PT-FIN-B0[1-6]$/.test(code ?? '') && !PaperConsolidationService.GENERIC_CONSOLIDATION_CODES.has(code)) {
      throw new BadRequestException(
        'Este papel no se consolida con IA. Sus datos se traen con el botón «Propagar» o «Consolidar» de cada sección; después, confirme las secciones marcadas.',
      );
    }

    // La consolidación corre aparte y no puede avisar: lo que la impediría se revisa aquí.
    if (/^PT-FIN-B0[1-6]$/.test(wp.paperCode ?? '')) {
      const b00 = await this.prisma.workingPaper.findFirst({
        where:   { auditId: wp.auditId, paperCode: 'PT-FIN-B00' },
        include: { sections: { where: { sectionKey: { in: ['S1', 'S2'] } } } },
      });
      if (classificationOutdated(b00?.sections ?? [])) throw new BadRequestException(BALANCE_CHANGED_MESSAGE);
    }

    // 1. Set REGENERATING immediately so the UI reacts
    await this.prisma.workingPaper.update({
      where: { id },
      data:  { syncStatus: SyncStatus.REGENERATING },
    });

    // 2a. Collect upstream papers via explicit PaperLinks
    const links = await this.prisma.paperLink.findMany({
      // Solo fuentes de la MISMA auditoría: un vínculo a un papel de otra auditoría copiaría su contenido a este papel.
      where:   { targetId: id, isActive: true, source: { auditId: wp.auditId } },
      include: {
        source: {
          select: {
            id: true, code: true, title: true, paperCode: true,
            sections: { orderBy: { sortOrder: 'asc' } },
          },
        },
      },
    });

    let sourcePapers = links.map(l => ({
      paperId:   l.source.id,
      paperCode: l.source.paperCode,
      title:     l.source.title,
      sections:  l.source.sections as Array<{
        sectionKey: string; label: string; value: unknown;
        aiHint: string | null; isAutoFilled: boolean; sortOrder: number;
      }>,
    }));

    // 2b. Fallback: auto-discover source papers in the same audit if no PaperLinks
    // were instantiated. PT-FIN-A3-KC = entendimiento del cliente ("Auditoría
    // Financiera Externa v1.0"); PT-A1 kept for older templates that still use it.
    if (sourcePapers.length === 0) {
      const discovered = await this.prisma.workingPaper.findMany({
        where: {
          auditId:   wp.auditId,
          // PT-FISC-RISK/PT-FISC-MAT: equivalentes fiscales de PT-A2 (riesgo)/PT-A4
          // (materialidad) — solo existen en encargos con plantilla Fiscal, nunca
          // coexisten con PT-A4/PT-A5/PT-COSO/PT-MRCI de la plantilla Financiera.
          paperCode: { in: ['PT-FIN-A3-KC', 'PT-A1', 'PT-A2', 'PT-A4', 'PT-A5', 'PT-COSO', 'PT-MRCI', 'PT-FISC-RISK', 'PT-FISC-MAT'] },
        },
        include: { sections: { orderBy: { sortOrder: 'asc' } } },
      });
      sourcePapers = discovered.map(p => ({
        paperId:   p.id,
        paperCode: p.paperCode,
        title:     p.title,
        sections:  p.sections as Array<{
          sectionKey: string; label: string; value: unknown;
          aiHint: string | null; isAutoFilled: boolean; sortOrder: number;
        }>,
      }));
    }

    // 3. Emit event — fire-and-forget; PaperConsolidationService handles the AI work
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const auditTitle = String((wp as any).audit?.title ?? 'Sin título');
    this.eventEmitter.emit('paper.consolidate', {
      paperId:    id,
      paperCode:  wp.paperCode,
      auditId:    wp.auditId,
      auditTitle,
      sourceData: sourcePapers,
      // PI.5 — track who triggered the consolidation for version history
      userId:     user.id,
      reason:     wp.syncStatus === 'STALE' ? 'Re-consolidación tras cambios en fuentes' : 'Consolidación inicial',
      mode,
    });

    return {
      paperId:           id,
      paperCode:         wp.paperCode,
      syncStatus:        SyncStatus.REGENERATING,
      sourcePapersFound: sourcePapers.length,
      message:           sourcePapers.length > 0
        ? `Consolidación IA iniciada con ${sourcePapers.length} fuente(s). El estado cambiará a "Al día" en segundos.`
        : 'Consolidación iniciada sin fuentes vinculadas — se generará contenido base. Vincule PT-A1, PT-A2 y PT-A4 para una consolidación completa.',
    };
  }
}
