import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  Res,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  UploadedFiles,
  Headers,
  Optional,
  ForbiddenException,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { Roles } from '../common/decorators/roles.decorator';
import { parsePaper } from '../pdf/paper';
import { UserRole } from '@prisma/client';
import { assertPublicHttpUrl } from '../common/utils/ssrf.util';
import { FileFieldsInterceptor, FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiConsumes } from '@nestjs/swagger';
import {
  IsString, IsArray, IsOptional,
  ValidateNested, IsObject, IsNotEmpty, ArrayMinSize, ArrayMaxSize,
} from 'class-validator';
import { Type } from 'class-transformer';
import type { Response } from 'express';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser } from '../auth/jwt.strategy';
import { AiService } from './ai.service';
import { PrismaService } from '../prisma/prisma.service';
import { PdfService } from '../pdf/pdf.service';
import { EntitlementsService } from '../billing/entitlements.service';
import { renderCaatsPdfBody } from '../pdf/caats-pdf';
import { visibleAuditWhere } from '../common/utils/investigation-scope.util';

class MessageDto {
  @IsString() role!: string;
  @IsString() content!: string;
}

class ChatDto {
  @IsString() @IsNotEmpty() agentType!: string;
  @IsString() @IsNotEmpty() message!: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => MessageDto)
  history!: MessageDto[];
  @IsOptional() @IsObject() context?: Record<string, unknown>;
}

class MultiYearAnalysisDto {
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(6)
  @IsString({ each: true })
  auditIds!: string[];
}

@ApiTags('AI')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
// Todo el controlador exige Auditor o superior («Solo lectura» puede consultar); cada ruta puede pedir más.
@Roles(UserRole.AUDITOR)
@Controller('ai')
export class AiController {
  constructor(
    private readonly aiService: AiService,
    private readonly prisma: PrismaService,
    private readonly pdfService: PdfService,
    @Optional() private readonly entitlements?: EntitlementsService,
  ) {}

  // ─── Chat ──────────────────────────────────────────────────────────────────
  @Post('chat')
  @ApiOperation({ summary: 'Chat con un agente de IA' })
  async chat(
    @Body() dto: ChatDto,
    @Headers('authorization') authorization: string,
    @CurrentUser() user: AuthUser,
  ) {
    // Plan: el asistente debe estar incluido (con el interruptor en OFF no hace nada).
    await this.entitlements?.assertAssistantAllowed(user.organizationId, dto.agentType);
    return this.aiService.chat(
      dto.agentType,
      dto.message,
      dto.history ?? [],
      dto.context ?? {},
      authorization,
    );
  }

  // ─── Agents list ───────────────────────────────────────────────────────────
  @Get('agents')
  @ApiOperation({ summary: 'Lista de agentes disponibles' })
  async listAgents() {
    return this.aiService.listAgents();
  }

  // ─── CAATs ─────────────────────────────────────────────────────────────────
  @Post('analytics/:type')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Ejecutar análisis CAATs (gl, ap, payroll, benford, anomaly, sod, vendor_master, related_parties, expenses, revenue_cutoff, bid_rigging, ar_aging, fixed_assets, structuring, missing_trader, tax_haven, dte_validation, dte_mh)' })
  async runCaats(
    @Param('type') type:
      | 'gl' | 'ap' | 'payroll' | 'benford' | 'anomaly' | 'sod' | 'vendor_master' | 'related_parties' | 'expenses'
      | 'revenue_cutoff' | 'bid_rigging' | 'ar_aging' | 'fixed_assets' | 'structuring' | 'missing_trader' | 'tax_haven'
      | 'dte_validation' | 'dte_mh' | 'sanctions_screening',
    // Body sin tipar a un DTO con class-validator a propósito — igual patrón
    // que calculateSampling/selectSample más abajo. Un DTO con `records?:
    // unknown[]` (sin @Type()) hacía que class-transformer, con
    // enableImplicitConversion activo en main.ts, convirtiera cada objeto del
    // arreglo en un arreglo VACÍO antes de llegar al servicio — el ai-service
    // recibía `records: [[], [], ...]` y rechazaba todo con 422. No es un bug
    // de esta feature — afectaba CUALQUIER llamada a este endpoint desde el
    // navegador (verificado también con los datos de muestra ya existentes).
    @Body() payload: Record<string, unknown>,
  ) {
    return this.aiService.runCaats(type, payload);
  }

  @Post('analytics/:type/archivo')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Ejecutar un análisis CAATs leyendo el archivo completo (CSV/Excel de más de 5,000 filas)' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileFieldsInterceptor(
    [{ name: 'file', maxCount: 1 }, { name: 'reference_file', maxCount: 1 }],
    { limits: { fileSize: 50 * 1024 * 1024, files: 2 } },
  ))
  async runCaatsFile(
    @Param('type') type: string,
    @UploadedFiles() files: { file?: Express.Multer.File[]; reference_file?: Express.Multer.File[] },
    @Body() body: { params?: string },
  ) {
    const file = files?.file?.[0];
    if (!file) throw new BadRequestException('No se subió ningún archivo');
    return this.aiService.runCaatsFile(type, file, files.reference_file?.[0], body?.params ?? '{}');
  }

  @Post('analytics/:type/pdf')
  @ApiOperation({ summary: 'Exportar resultados de un análisis CAATs ya calculado a PDF' })
  async exportCaatsPdf(
    @Param('type') type: string,
    @Body() body: { result: Record<string, unknown>; label: string },
    @Res() res: Response,
    @Query('papel') papel?: string,
  ) {
    const paper = parsePaper(papel);
    const html = this.pdfService.renderBrandedLayout({
      title: `Análisis CAATs — ${body.label}`,
      subtitle: 'Computer-Assisted Audit Techniques — generado con Nova-AudiTech',
      body: renderCaatsPdfBody(type, body.result, body.label),
      cover: true, // portada con el logo oficial
      format: paper,
    });
    const pdf = await this.pdfService.generateFromHtml(html, { printPageNumbers: true, format: paper, footerNote: `Analytics CAATs — ${body.label}` });
    const filename = `nova-auditech_caats_${type}_${new Date().toISOString().slice(0, 10)}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', pdf.length);
    res.send(pdf);
  }

  @Post('parse-file')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Leer un CSV/Excel subido para CAATs — sin normalizar, columnas tal cual vienen' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 50 * 1024 * 1024, files: 1 } }))
  async parseFile(
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { headerRow?: string },
  ) {
    if (!file) throw new Error('No se subió ningún archivo');
    const headerRow = body?.headerRow !== undefined && body.headerRow !== ''
      ? Number(body.headerRow)
      : undefined;
    return this.aiService.parseFile(file.buffer, file.originalname, headerRow);
  }

  // ─── PI.7a — Muestreo estadístico NIA 530 ─────────────────────────────────
  @Post('sampling/calculate/:method')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Calcular tamaño muestra (mus | attribute)' })
  async calculateSampling(
    @Param('method') method: 'mus' | 'attribute',
    @Body() payload: Record<string, unknown>,
  ) {
    return this.aiService.calculateSampling(method, payload);
  }

  @Post('sampling/select')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Seleccionar registros de la muestra (RANDOM | SYSTEMATIC | MUS)' })
  async selectSample(@Body() payload: Record<string, unknown>) {
    return this.aiService.selectSample(payload);
  }

  // ─── Scriptorium — Mejorar hallazgo ──────────────────────────────────────────
  @Post('scriptorium/improve-finding')
  @ApiOperation({ summary: 'Mejorar redacción de un hallazgo con Scriptorium IA' })
  async improveFinding(@Body() body: { finding: Record<string, unknown> }) {
    return this.aiService.improveFinding(body.finding);
  }

  // ─── Scriptorium — Generar hallazgo desde descripción ────────────────────────
  @Post('scriptorium/generate-finding')
  @ApiOperation({ summary: 'Generar hallazgo C-C-C-E-R-R desde descripción breve' })
  async generateFinding(@Body() body: {
    description: string;
    auditTitle?: string;
    auditType?: string;
    severity?: string;
  }) {
    return this.aiService.generateFinding(
      body.description, body.auditTitle, body.auditType, body.severity,
    );
  }

  // ─── Scriptorium — Programa de auditoría ─────────────────────────────────────
  @Post('scriptorium/audit-program')
  @ApiOperation({ summary: 'Generar programa de auditoría con procedimientos NIA' })
  async generateAuditProgram(@Body() body: Record<string, unknown>) {
    return this.aiService.generateAuditProgram(body);
  }

  // ─── Scriptorium — Papel de trabajo ──────────────────────────────────────────
  @Post('scriptorium/working-paper')
  @ApiOperation({ summary: 'Generar borrador de papel de trabajo' })
  async generateWorkingPaper(@Body() body: Record<string, unknown>) {
    return this.aiService.generateWorkingPaper(body);
  }

  // ─── RAG — Subir PDF ─────────────────────────────────────────────────────────
  @Post('rag/ingest/pdf')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Subir PDF normativo al motor RAG (pgvector)' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 50 * 1024 * 1024, files: 1 } }))
  async ingestPdf(
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { docTitle: string; ragBase: string; orgId?: string; subcategory?: string },
    @CurrentUser() user: AuthUser,
  ) {
    if (!file) throw new BadRequestException('No se recibió ningún archivo');
    return this.aiService.ingestPdf(
      file.buffer,
      file.originalname,
      body.docTitle,
      body.ragBase,
      this.ragTargetOrg(user, body.orgId),
      body.subcategory,
    );
  }

  // ─── RAG — Bases de conocimiento ─────────────────────────────────────────────
  @Get('rag/bases')
  @ApiOperation({ summary: 'Listar bases de conocimiento RAG disponibles' })
  async listRagBases() {
    return this.aiService.listRagBases();
  }

  // ─── RAG — Listar documentos ─────────────────────────────────────────────────
  @Get('rag/documents')
  @ApiOperation({ summary: 'Listar documentos en la base de conocimiento RAG' })
  @Roles(UserRole.AUDITOR)
  async listRagDocuments(
    @CurrentUser() user: AuthUser,
    @Query('ragBase') ragBase?: string,
  ) {
    // Siempre la organización del usuario (globales + propios): antes el
    // cliente elegía `orgId` y podía listar los documentos privados de otra.
    return this.aiService.listRagDocuments(user.organizationId, ragBase);
  }

  // ─── RAG — Un documento (polling de estado tras ingesta en segundo plano) ───
  @Get('rag/documents/:docId')
  @ApiOperation({ summary: 'Consultar un documento RAG — usado para hacer polling de status tras ingerir' })
  @Roles(UserRole.AUDITOR)
  async getRagDocument(@Param('docId') docId: string, @CurrentUser() user: AuthUser) {
    return this.assertRagDocAccess(docId, user, 'read');
  }

  // ─── RAG — Activar/desactivar documento sin borrarlo ─────────────────────────
  @Patch('rag/documents/:docId/toggle')
  @ApiOperation({ summary: 'Activar/desactivar un documento RAG (no se borra, deja de usarse en búsquedas)' })
  @Roles(UserRole.ADMIN)
  async toggleRagDocument(@Param('docId') docId: string, @CurrentUser() user: AuthUser) {
    await this.assertRagDocAccess(docId, user, 'write');
    return this.aiService.toggleRagDocument(docId);
  }

  // ─── RAG — Ingerir desde una URL ─────────────────────────────────────────────
  @Post('rag/ingest/url')
  @ApiOperation({ summary: 'Ingerir un documento normativo desde una URL (PDF o HTML)' })
  @Roles(UserRole.ADMIN)
  async ingestRagUrl(
    @Body() body: { url: string; docTitle: string; ragBase: string; orgId?: string; subcategory?: string },
    @CurrentUser() user: AuthUser,
  ) {
    await assertPublicHttpUrl(body.url);
    return this.aiService.ingestRagUrl(
      body.url, body.docTitle, body.ragBase, this.ragTargetOrg(user, body.orgId), body.subcategory,
    );
  }

  // ─── RAG — Qué Especialistas IA usan la base de conocimiento ────────────────
  @Get('rag/agents-with-rag')
  @ApiOperation({ summary: 'Listar qué agentes IA consultan la base de conocimiento RAG' })
  async listAgentsWithRag() {
    return this.aiService.listAgentsWithRag();
  }

  // ─── RAG — Eliminar documento ────────────────────────────────────────────────
  @Delete('rag/documents/:docId')
  @ApiOperation({ summary: 'Eliminar documento de la base de conocimiento RAG' })
  @Roles(UserRole.ADMIN)
  async deleteRagDocument(@Param('docId') docId: string, @CurrentUser() user: AuthUser) {
    await this.assertRagDocAccess(docId, user, 'write');
    return this.aiService.deleteRagDocument(docId);
  }

  // ─── RAG — control de acceso (auditoría de seguridad 2026-10-18) ─────────────
  // Antes estos endpoints no tenían @Roles ni chequeo de propiedad: cualquier
  // usuario podía desactivar o BORRAR documentos de la base normativa GLOBAL
  // (compartida por todas las organizaciones) o de otra organización, y elegir
  // en qué organización (o en la global) ingerir.

  /** Organización destino de una ingesta: la propia; solo SUPER_ADMIN escribe en
   *  la base GLOBAL (sin orgId) o en otra organización explícita. */
  private ragTargetOrg(user: AuthUser, requestedOrgId?: string): string | undefined {
    if (user.role === UserRole.SUPER_ADMIN) return requestedOrgId || undefined;
    return user.organizationId;
  }

  private async assertRagDocAccess(docId: string, user: AuthUser, mode: 'read' | 'write') {
    if (!/^[0-9a-f-]{36}$/i.test(docId)) throw new BadRequestException('Identificador de documento inválido');
    const doc = (await this.aiService.getRagDocument(docId)) as { organization_id?: string | null } | null;
    if (!doc) throw new NotFoundException('Documento no encontrado');
    const orgId = doc.organization_id ?? null;
    if (user.role === UserRole.SUPER_ADMIN) return doc;
    if (orgId === null) {
      // Documento GLOBAL: todos lo leen, solo el SUPER_ADMIN lo modifica.
      if (mode === 'read') return doc;
      throw new ForbiddenException('Los documentos de la base normativa global solo los gestiona el Super Admin.');
    }
    if (orgId !== user.organizationId) throw new NotFoundException('Documento no encontrado');
    return doc;
  }

  // ─── ATLAS — Análisis Multi-Año ──────────────────────────────────────────────
  @Post('multi-year-analysis')
  @ApiOperation({ summary: 'ATLAS: Análisis de inteligencia histórica multi-año (2-6 auditorías)' })
  async multiYearAnalysis(
    @Body() dto: MultiYearAnalysisDto,
    @CurrentUser() user: AuthUser,
  ) {
    // Fetch all audits with their findings from the DB
    // Modo investigación (2026-10-25): una investigación ajena al equipo cuenta como «no pertenece a su organización»
    // (mismo mensaje que una de otra organización; no confirma que existe). Antes sus hallazgos completos iban a la IA.
    const audits = await this.prisma.audit.findMany({
      where: {
        ...visibleAuditWhere(user),
        id: { in: dto.auditIds },
      },
      include: {
        auditEntity: { select: { name: true } },
        findings: {
          select: {
            id: true, title: true, severity: true, status: true,
            condition: true, criteria: true, cause: true,
            effect: true, risk: true, recommendation: true,
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    // Security: ensure all requested IDs were found in the org
    if (audits.length !== dto.auditIds.length) {
      throw new ForbiddenException('Algunas auditorías no pertenecen a su organización');
    }

    // Build the structured payload for the AI service
    const auditPayload = audits.map(a => ({
      id: a.id,
      title: a.title,
      type: a.type,
      subtype: (a as any).subtype ?? undefined,
      startDate: a.startDate ? new Date(a.startDate).getFullYear().toString() : undefined,
      endDate:   a.endDate   ? new Date(a.endDate).getFullYear().toString()   : undefined,
      status: a.status,
      riskLevel: (a as any).riskLevel ?? undefined,
      entityName: (a as any).auditEntity?.name ?? (a as any).entityName ?? a.title,
      scope: a.scope ?? undefined,
      findings: ((a as any).findings as any[]).map((f: any) => ({
        id: f.id,
        title: f.title,
        severity: f.severity,
        status: f.status,
        condition:      f.condition      ?? undefined,
        criteria:       f.criteria       ?? undefined,
        cause:          f.cause          ?? undefined,
        effect:         f.effect         ?? undefined,
        risk:           f.risk           ?? undefined,
        recommendation: f.recommendation ?? undefined,
      })),
    }));

    // Infer entity name from first audit (best available)
    const entityName =
      (audits[0] as any).auditEntity?.name ??
      (audits[0] as any).entityName ??
      audits[0].title;

    // Get org name if available
    const org = await this.prisma.organization.findUnique({
      where: { id: user.organizationId },
      select: { name: true },
    });

    return this.aiService.multiYearAnalysis({
      audits: auditPayload,
      organizationName: org?.name,
      auditEntityName: entityName,
    });
  }
}
