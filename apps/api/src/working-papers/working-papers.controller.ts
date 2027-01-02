import {
  Controller, Get, Post, Patch, Delete, Body, Param, Query,
  ParseIntPipe, DefaultValuePipe,
} from '@nestjs/common';
import { IsString, IsIn, IsOptional } from 'class-validator';

class SignOffDto {
  @IsString() @IsIn(['prepare', 'review', 'signoff']) level!: 'prepare' | 'review' | 'signoff';
}

class LinkPbcDto {
  @IsString() pbcId!: string;
}

class LinkPbcRowDto {
  @IsString() pbcId!: string;
  @IsString() sectionKey!: string;
  @IsString() rowId!: string;
}

class AssistSectionDto {
  @IsOptional() @IsString() userPrompt?: string;
}

class RestoreVersionDto {
  @IsOptional() @IsString() reason?: string;
}

class AppendProcedureDto {
  @IsOptional() @IsString() procedure?: string;   // legacy (sugerencias)
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() statement?: string;
  @IsOptional() @IsString() development?: string;
  @IsOptional() @IsString() area?: string;
  @IsOptional() @IsString() niaRef?: string;
}

class UpdateProcedureDto {
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() statement?: string;
  @IsOptional() @IsString() development?: string;
  @IsOptional() @IsString() area?: string;
  @IsOptional() @IsString() niaRef?: string;
}

class ImproveTextDto {
  @IsOptional() @IsString() paperId?: string;   // con paperId el servidor arma el contexto del papel (paper-ai-context.ts)
  @IsString() text!: string;
  @IsOptional() @IsString() fieldType?: string;
  @IsOptional() @IsString() paperTitle?: string;
  @IsOptional() @IsString() paperType?: string;
}

class DraftProcedureDto {
  @IsOptional() @IsString() paperId?: string;   // con paperId el servidor arma el contexto del papel (paper-ai-context.ts)
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() statement?: string;
  @IsOptional() @IsString() paperTitle?: string;
  @IsOptional() @IsString() paperType?: string;
  @IsOptional() @IsString() paperCode?: string;
  @IsOptional() @IsString() auditType?: string;
}
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { WorkingPapersService } from './working-papers.service';
import { CreateWorkingPaperDto, AddCommentDto, AddTickMarkEntryDto } from './dto/create-working-paper.dto';
import { UpdateWorkingPaperDto, UpdateWorkingPaperStatusDto } from './dto/update-working-paper.dto';
import { UpdateSectionValueDto, CreatePaperLinkDto, CreatePaperReferenceDto } from './dto/paper-section.dto';
import { PaperSectionsService } from './paper-sections.service';
import { PaperAiAssistService } from './paper-ai-assist.service';
import { PaperGraphService } from './paper-graph.service';
import { PaperQualityService } from './paper-quality.service';
import { PaperLiveService } from './paper-live.service';
import { CrossAuditLearningService } from './cross-audit-learning.service';
import { PaperReferencesService } from './paper-references.service';
import { PaperVersionsService } from './paper-versions.service';
import { RiskTraceService } from './risk-trace.service';
import { AiService } from '../ai/ai.service';
import { PdfService } from '../pdf/pdf.service';
import { parsePaper } from '../pdf/paper';
import { renderIntegratedReportBody } from '../pdf/control-interno-pdf';
import type { Response } from 'express';
import { Res, UploadedFile, UseInterceptors, NotFoundException, BadRequestException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser } from '../auth/jwt.strategy';
import { UserRole, WorkingPaperStatus } from '@prisma/client';
import { ExcelTemplateEngineService } from './excel-templates/excel-template-engine.service';
import { getExcelTemplate } from './excel-templates/excel-templates.registry';
import { PrismaService } from '../prisma/prisma.service';
import { LocksWithAudit } from '../common/guards/closed-audit.guard';

@ApiTags('Papeles de Trabajo')
@ApiBearerAuth()
@LocksWithAudit({ id: 'paper', entryId: 'tickEntry', commentId: 'comment', linkId: 'pbcLink', auditId: 'audit' })
@Controller('working-papers')
export class WorkingPapersController {
  constructor(
    private readonly service:          WorkingPapersService,
    private readonly sectionsService:  PaperSectionsService,
    private readonly graphService:     PaperGraphService,
    private readonly qualityService:   PaperQualityService,
    private readonly liveService:      PaperLiveService,
    private readonly crossAudit:       CrossAuditLearningService,
    private readonly references:       PaperReferencesService,
    private readonly versionsService:  PaperVersionsService,
    private readonly riskTrace:        RiskTraceService,
    private readonly aiService:        AiService,
    private readonly pdfService:       PdfService,
    private readonly excelEngine:      ExcelTemplateEngineService,
    private readonly prisma:           PrismaService,
    private readonly paperAiAssist:    PaperAiAssistService,
  ) {}

  // ─── Listados ─────────────────────────────────────────────────────────────────

  @Post()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Crear papel de trabajo' })
  create(@Body() dto: CreateWorkingPaperDto, @CurrentUser() user: AuthUser) {
    return this.service.create(dto, user);
  }

  @Get('org')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Listar papeles de trabajo de la organización' })
  @ApiQuery({ name: 'auditId', required: false })
  @ApiQuery({ name: 'status',  required: false, enum: WorkingPaperStatus })
  @ApiQuery({ name: 'page',    required: false, type: Number })
  @ApiQuery({ name: 'limit',   required: false, type: Number })
  findAllForOrg(
    @CurrentUser() user: AuthUser,
    @Query('auditId') auditId?: string,
    @Query('status')  status?: string,
    @Query('page',  new DefaultValuePipe(1),  ParseIntPipe) page: number = 1,
    @Query('limit', new DefaultValuePipe(30), ParseIntPipe) limit: number = 30,
    @Query('search') search?: string,
    @Query('mine') mine?: string,
  ) {
    return this.service.findAllForOrg(user, page, limit, status, auditId, search, mine === '1');
  }

  @Get('by-audit/:auditId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Listar todos los papeles de una auditoría' })
  findAllForAudit(@Param('auditId') auditId: string, @CurrentUser() user: AuthUser) {
    return this.service.findAllForAudit(auditId, user);
  }

  @Get('index/:auditId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Índice de papeles agrupado por sección (A/B/C/D/E/AD)' })
  getIndex(@Param('auditId') auditId: string, @CurrentUser() user: AuthUser) {
    return this.service.getIndex(auditId, user);
  }

  @Get('audit-materialidad/:auditId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Obtener MG/ME/UAE del papel PT-A4 para una auditoría (para semáforo B-00 S6)' })
  getMaterialidad(@Param('auditId') auditId: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.getMaterialidadByAudit(auditId, user);
  }

  @Get('audit-sampling-execution/:auditId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Obtener la última ejecución del panel de muestreo real (PT-A4 S_EJE) para importar ítems en PT-NIA530 S5' })
  getSamplingExecution(@Param('auditId') auditId: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.getSamplingExecutionByAudit(auditId, user);
  }

  @Get('catalogue')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Catálogo de plantillas de papeles disponibles, opcionalmente filtrado por tipo de auditoría' })
  @ApiQuery({ name: 'auditType', required: false })
  getCatalogue(@Query('auditType') auditType?: string) {
    return this.service.getCatalogue(auditType);
  }

  // ─── Fase 6a Control Interno: Ficha de Riesgo (trace de solo lectura) ────────

  @Get('risk-trace/:auditId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Ficha de Riesgo — traza un riesgo/área a través de PT-A2/A5/A3/NIA530/MRCI/NIA265/COSO y el flujograma. Ancla: paperId+sectionKey+rowIndex (fila clicada) o ?area= (área completa). Solo lectura.' })
  @ApiQuery({ name: 'paperId',    required: false, description: 'Papel ancla (la fila donde el usuario hizo clic)' })
  @ApiQuery({ name: 'sectionKey', required: false })
  @ApiQuery({ name: 'rowIndex',   required: false, type: Number })
  @ApiQuery({ name: 'area',       required: false, description: 'Alternativa: trazar un área completa sin fila específica' })
  getRiskTrace(
    @Param('auditId') auditId: string,
    @CurrentUser() user: AuthUser,
    @Query('paperId')    paperId?: string,
    @Query('sectionKey') sectionKey?: string,
    @Query('rowIndex')   rowIndex?: string,
    @Query('area')       area?: string,
  ) {
    const idx = rowIndex !== undefined && rowIndex !== '' ? parseInt(rowIndex, 10) : undefined;
    if (rowIndex !== undefined && rowIndex !== '' && !Number.isInteger(idx)) {
      throw new BadRequestException('rowIndex debe ser un entero');
    }
    return this.riskTrace.getTrace(auditId, user, { paperId, sectionKey, rowIndex: idx, area });
  }

  @Get('control-interno-summary/:auditId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Cockpit "Control Interno" — stepper con badges por etapa y lista de riesgos clicables (solo lectura, sin modelo nuevo)' })
  getControlInternoSummary(@Param('auditId') auditId: string, @CurrentUser() user: AuthUser) {
    return this.riskTrace.getSummary(auditId, user);
  }

  @Get('control-interno-report/:auditId/pdf')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Descargar el Reporte Integrado de Control Interno (flujograma + controles + mapa de calor + conclusión + recomendaciones) en PDF' })
  async getControlInternoReportPdf(
    @Param('auditId') auditId: string,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('papel') papel?: string,
  ) {
    const data = await this.riskTrace.getIntegratedReportData(auditId, user);
    const body = renderIntegratedReportBody(data);
    const pdf = await this.pdfService.generateBranded({
      title:    'Reporte Integrado de Control Interno',
      subtitle: data.entityName,
      body,
      options:  { printPageNumbers: true, format: parsePaper(papel), cover: true, footerNote: `Control Interno — ${data.auditTitle}` },
    });

    const filename = `nova-auditech_control_interno_${auditId.slice(0, 8)}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', pdf.length);
    res.send(pdf);
  }

  // ─── Paper CRUD ───────────────────────────────────────────────────────────────

  @Get(':id')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Obtener papel de trabajo completo con tick marks, comentarios y hallazgos' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.findOne(id, user);
  }

  @Patch(':id')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Actualizar contenido del papel (guarda snapshot de versión anterior)' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateWorkingPaperDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.update(id, dto, user);
  }

  @Patch(':id/status')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Cambiar estado del papel (DRAFT → IN_REVIEW → APPROVED → FINAL)' })
  updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateWorkingPaperStatusDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.updateStatus(id, dto, user);
  }

  @Delete(':id')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Eliminar papel de trabajo (cascada: secciones, versiones, comentarios, marcas)' })
  remove(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.remove(id, user);
  }

  // ─── Tick marks ───────────────────────────────────────────────────────────────

  @Post(':id/tick-marks')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Agregar marca de auditoría a un papel' })
  addTickMark(
    @Param('id') id: string,
    @Body() dto: AddTickMarkEntryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.addTickMarkEntry(id, dto, user);
  }

  @Delete('tick-marks/:entryId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Eliminar marca de auditoría' })
  removeTickMark(@Param('entryId') entryId: string, @CurrentUser() user: AuthUser) {
    return this.service.removeTickMarkEntry(entryId, user);
  }

  // ─── Comments ────────────────────────────────────────────────────────────────

  @Post(':id/comments')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Agregar comentario de revisión' })
  addComment(
    @Param('id') id: string,
    @Body() dto: AddCommentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.addComment(id, dto, user);
  }

  @Patch('comments/:commentId/resolve')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Marcar comentario como resuelto' })
  resolveComment(@Param('commentId') commentId: string, @CurrentUser() user: AuthUser) {
    return this.service.resolveComment(commentId, user);
  }

  // ─── PI.5 — Version history MASTER ────────────────────────────────────────

  @Get(':id/versions')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'PI.5 — Historial de versiones con metadata (autor, razón, conteo cambios)' })
  listVersions(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.versionsService.listVersions(id, user);
  }

  @Get(':id/versions/compare')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'PI.5 — Diff word-level entre dos versiones (to=0 → versión actual del papel)' })
  compareVersions(
    @Param('id') id: string,
    @Query('from') from: string,
    @Query('to')   to:   string,
    @CurrentUser() user: AuthUser,
  ) {
    const fromN = parseInt(from, 10);
    const toN   = parseInt(to,   10);
    return this.versionsService.compareVersions(id, fromN, toN, user);
  }

  @Get(':id/versions/:versionId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'PI.5 — Obtener snapshot completo de una versión' })
  getVersion(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.versionsService.getVersion(id, versionId, user);
  }

  @Post(':id/versions/:versionId/restore')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'PI.5 — Restaurar el papel a un snapshot anterior (crea nueva versión)' })
  restoreVersion(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Body() dto: RestoreVersionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.versionsService.restoreVersion(id, versionId, dto.reason, user);
  }

  // ─── Intelligent Papers: Sections ─────────────────────────────────────────

  @Get(':id/sections')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Obtener todas las secciones de un papel inteligente (ordenadas por sortOrder)' })
  getSections(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.getSections(id, user);
  }

  @Patch(':id/sections/:sectionKey')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Actualizar el valor de una sección (dispara propagación al grafo)' })
  updateSection(
    @Param('id')         id:         string,
    @Param('sectionKey') sectionKey: string,
    @Body()              dto:        UpdateSectionValueDto,
    @CurrentUser()       user:       AuthUser,
  ) {
    return this.sectionsService.updateSection(id, sectionKey, dto.value, user);
  }

  @Post(':id/propagate-trial-balance')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Propagar totales de B-00 S2 (Clasificador) a cédulas sumarias B-01..B-06 (determinista, sin IA)' })
  propagateTrialBalance(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.propagateTrialBalance(id, user);
  }

  @Post(':id/propagate-ajustes')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Propagar AJEs aceptados de B-08 S4 y PT-ADJ-RECLASIF S1 al Libro de AJEs B-09 S1 (determinista, sin IA)' })
  propagateAjustes(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.propagateAjustes(id, user);
  }

  @Post(':id/propagate-financial-analysis')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Propagar saldos de 3 períodos de B-00 S2 (Clasificador) al Análisis Horizontal B-07 S1 (determinista, sin IA)' })
  propagateFinancialAnalysis(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.propagateFinancialAnalysis(id, user);
  }

  @Post(':id/propagate-diferencias')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Consolidar diferencias de PT-FIN-C-SUST/PT-NIA570/PT-NIA550 (y PT-FIN-C-NORM legacy) y recalcular semáforo en B-08 S1/S2/S3 (determinista, sin IA)' })
  propagateDiferencias(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.propagateDiferencias(id, user);
  }

  @Post(':id/propagate-control-deficiencias')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Consolidar deficiencias de control desde PT-A3 S4 y PT-ITGC S1-S4 en PT-NIA265 S1 (determinista, sin IA)' })
  propagateControlDeficiencias(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.propagateControlDeficiencias(id, user);
  }

  @Post(':id/propagate-confirmaciones')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Consolidar Confirmaciones Externas (NIA 505) conciliadas/sin respuesta en Diferencias Identificadas de PT-FIN-C-SUST S1 (determinista, sin IA)' })
  propagateConfirmaciones(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.propagateConfirmaciones(id, user);
  }

  @Post(':id/propagate-nia530-to-mrci')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Propagar CONTROL_NO_EFECTIVO de PT-NIA530 S4 (Atributos) hacia PT-MRCI S1 — Operando Efectivamente + Riesgo Residual (determinista, sin IA)' })
  propagateNia530ToMrci(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.propagateNia530ToMrci(id, user);
  }

  @Post(':id/propagate-segregacion-to-mrci')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Propagar incompatibilidades de PT-A3 S10 (Segregación de Funciones) hacia PT-MRCI S1 como riesgos nuevos (determinista, sin IA)' })
  propagateSegregacionToMrci(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.propagateSegregacionToMrci(id, user);
  }

  @Post(':id/propagate-riesgos-to-mrci')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Propagar riesgos de PT-A2 S5/S6 (+ Cuenta/Aserción/RI de PT-A5 S1 si el encargo lo tiene) hacia PT-MRCI S1 — filas nuevas y enriquecimiento de existentes (determinista, sin IA)' })
  propagateRiesgosToMrci(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.propagateRiesgosToMrci(id, user);
  }

  @Post(':id/propagate-equipo-to-memo')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Propagar el equipo realmente asignado al encargo (AuditTeam) hacia PT-MEMO S6 — filas nuevas ADD-only, horas por fase quedan en blanco para el auditor (determinista, sin IA)' })
  propagateEquipoToMemo(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.propagateEquipoToMemo(id, user);
  }

  @Post(':id/recalculate-coso-component-analysis')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Recalcular conteos de deficiencias por componente COSO en PT-NIA265 S2 a partir de S1 (determinista, preserva juicio del auditor)' })
  recalculateCosoComponentAnalysis(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.recalculateCosoComponentAnalysis(id, user);
  }

  @Post(':id/propagate-hallazgos-to-findings')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Sincronizar los hallazgos de PT-HALL S1 con la tabla Finding que alimenta el contador del dashboard' })
  propagateHallazgosToFindings(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.propagateHallazgosToFindings(id, user);
  }

  @Post(':id/recalculate-sampling-evaluation')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Recalcular PT-NIA530 S4 (extrapolación MUS: MLE/Precisión Básica/UEL, semáforo) a partir de los ítems examinados en S5' })
  recalculateSamplingEvaluation(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.recalculateSamplingEvaluation(id, user);
  }

  @Post(':id/seed-substantive-procedures')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Cargar procedimientos sugeridos de la biblioteca sustantiva en PT-FIN-C-SUST S3, sin pisar filas existentes' })
  seedSubstantiveProcedures(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.seedSubstantiveProcedures(id, user);
  }

  @Post(':id/seed-coso-questions/:sectionKey')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Cargar preguntas sugeridas de la biblioteca COSO en la sección indicada de PT-COSO (S1-S5), sin pisar filas existentes' })
  seedCosoQuestions(
    @Param('id') id: string,
    @Param('sectionKey') sectionKey: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.sectionsService.seedCosoQuestions(id, sectionKey, user);
  }

  @Post(':id/sections/init/:templateKey')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Inicializar secciones de un papel desde una plantilla (PT-A1, PT-A2, PT-A4, PT-MEMO, PT-PROG)' })
  initFromTemplate(
    @Param('id')          id:          string,
    @Param('templateKey') templateKey: string,
    @CurrentUser()        user:        AuthUser,
  ) {
    return this.sectionsService.initFromTemplate(id, templateKey, user);
  }

  @Post(':id/sections/blank')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Pasar a papel de texto libre un papel inteligente que no tiene formato ni secciones' })
  useAsBlankPaper(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.useAsBlankPaper(id, user);
  }

  @Get(':id/sections/:sectionKey/source')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Proponer el valor de una sección a partir de su papel de origen (no escribe)' })
  pullFromSource(@Param('id') id: string, @Param('sectionKey') sectionKey: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.pullFromSource(id, sectionKey, user);
  }

  // ─── PI.3: AI assistant por sección ──────────────────────────────────────
  @Post(':id/sections/:sectionKey/assist')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'PI.3 — Pedir a la IA una sugerencia para una sección específica (no sobreescribe el valor)' })
  assistSection(
    @Param('id')         id:         string,
    @Param('sectionKey') sectionKey: string,
    @Body()              dto:        AssistSectionDto,
    @CurrentUser()       user:       AuthUser,
  ) {
    return this.sectionsService.assistSection(id, sectionKey, user, dto.userPrompt);
  }

  // ─── PI.7c: COSO 2013 auto-assessment ────────────────────────────────────
  @Post(':id/coso-assess')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'PI.7c — Generar evaluación COSO 2013 con IA usando contexto del expediente' })
  runCosoAssess(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.runCosoAssess(id, user);
  }

  // ─── PI.2: Cascade invalidation por sección ──────────────────────────────
  @Get(':id/stale-sections')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'PI.2 — Listar las secciones desactualizadas de un papel (con razón y timestamp)' })
  getStaleSections(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.sectionsService.getStaleSections(id, user);
  }

  @Post(':id/sections/:sectionKey/confirm')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'PI.2 — Confirmar que la sección sigue vigente (limpia flag isStale sin cambiar el valor)' })
  confirmSection(
    @Param('id')         id:         string,
    @Param('sectionKey') sectionKey: string,
    @CurrentUser()       user:       AuthUser,
  ) {
    return this.sectionsService.confirmSection(id, sectionKey, user);
  }

  // ─── Intelligent Papers: Graph ────────────────────────────────────────────

  @Get(':id/graph')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Vista del grafo de conocimiento para un papel (fuentes + dependientes)' })
  getGraph(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.graphService.getGraphForPaper(id, user);
  }

  @Get('audit-graph/:auditId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'PI.4 — Grafo completo de papeles + links para toda una auditoría' })
  getAuditGraph(@Param('auditId') auditId: string, @CurrentUser() user: AuthUser) {
    return this.graphService.getAuditGraph(auditId, user);
  }

  @Post(':id/links')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Crear un vínculo de datos entre dos papeles' })
  createLink(
    @Param('id')   id:   string,
    @Body()        dto:  CreatePaperLinkDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.graphService.createLink(id, dto, user);
  }

  // ─── Intelligent Papers: Master consolidation ─────────────────────────────

  @Post(':id/consolidate')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Disparar consolidación IA de un papel MASTER (pone en REGENERATING, emite evento al módulo AI)' })
  consolidate(
    @Param('id') id: string,
    @Body() body: { mode?: 'overwrite' | 'merge' },
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.consolidateMasterPaper(id, user, body?.mode ?? 'merge');
  }

  // ─── Sprint 3: Semantic quality gate ──────────────────────────────────────

  @Post(':id/quality-check')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Ejecutar gate de calidad semántica con IA sobre un papel inteligente' })
  runQualityCheck(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.qualityService.runQualityCheck(id, user);
  }

  // ─── Sprint 3: LIVE paper dashboard ───────────────────────────────────────

  @Get(':id/live-stats')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Estadísticas en tiempo real para un papel LIVE (papeles, hallazgos, presupuesto, equipo)' })
  getLiveStats(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.liveService.getLiveStats(id, user);
  }

  // ─── Sprint 3: Cross-audit learning ───────────────────────────────────────

  @Post('by-audit/:auditId/ai-suggestions')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Generar sugerencias de procedimientos IA (opcionalmente contextualizadas a un papel)' })
  generateAiSuggestions(
    @Param('auditId') auditId: string,
    @Body() body: { paperId?: string; expand?: boolean },
    @CurrentUser() user: AuthUser,
  ) {
    // expand: true = pedir a la IA que AMPLÍE lo que ya trae la biblioteca del papel (sin eso, con biblioteca no se gasta IA).
    return this.crossAudit.generateSuggestions(auditId, user, body?.paperId, body?.expand === true);
  }

  // ─── Aplicar un procedimiento sugerido al papel actual ─────────────────────
  @Post(':id/append-procedure')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Agregar un procedimiento (de las sugerencias IA) a la sección de procedimientos del papel' })
  appendProcedure(
    @Param('id') id: string,
    @Body() dto: AppendProcedureDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.appendProcedure(id, dto, user);
  }

  @Patch(':id/procedures/:procedureId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Actualizar campos de un procedimiento (title/statement/development)' })
  updateProcedure(
    @Param('id') id: string,
    @Param('procedureId') procedureId: string,
    @Body() dto: UpdateProcedureDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.updateProcedure(id, procedureId, dto, user);
  }

  @Delete(':id/procedures/:procedureId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Quitar un procedimiento del papel' })
  removeProcedure(
    @Param('id') id: string,
    @Param('procedureId') procedureId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.removeProcedure(id, procedureId, user);
  }

  // ─── Adjuntar archivo de soporte a una SECCIÓN ─────────────────────────────
  @Post(':id/sections/:sectionKey/attachments')
  @Roles(UserRole.AUDITOR)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Subir un documento de soporte a una sección (máx 25MB)' })
  attachToSection(
    @Param('id') id: string,
    @Param('sectionKey') sectionKey: string,
    @UploadedFile() file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    @CurrentUser() user: AuthUser,
  ) {
    if (!file) throw new Error('No se recibió archivo');
    return this.service.attachToSection(id, sectionKey, file, user);
  }

  @Delete(':id/sections/:sectionKey/attachments/:attachmentId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Quitar un documento de soporte de una sección' })
  removeSectionAttachment(
    @Param('id') id: string,
    @Param('sectionKey') sectionKey: string,
    @Param('attachmentId') attachmentId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.removeSectionAttachment(id, sectionKey, attachmentId, user);
  }

  // ─── F3: Adjuntar archivo de soporte a un procedimiento ────────────────────
  @Post(':id/procedures/:procedureId/attachments')
  @Roles(UserRole.AUDITOR)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Subir un documento de soporte a un procedimiento (máx 25MB)' })
  attachToProcedure(
    @Param('id') id: string,
    @Param('procedureId') procedureId: string,
    @UploadedFile() file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    @CurrentUser() user: AuthUser,
  ) {
    if (!file) throw new Error('No se recibió archivo');
    return this.service.attachToProcedure(id, procedureId, file, user);
  }

  @Delete(':id/procedures/:procedureId/attachments/:attachmentId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Quitar un documento de soporte de un procedimiento' })
  removeAttachment(
    @Param('id') id: string,
    @Param('procedureId') procedureId: string,
    @Param('attachmentId') attachmentId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.removeAttachment(id, procedureId, attachmentId, user);
  }

  // ─── F4: Evidencia documental (STANDARD papers) ────────────────────────────
  @Post(':id/document-evidence/:rowId/attachments')
  @Roles(UserRole.AUDITOR)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Subir un archivo de evidencia a una fila de documento (máx 25MB)' })
  attachToDocumentEvidence(
    @Param('id') id: string,
    @Param('rowId') rowId: string,
    @UploadedFile() file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    @CurrentUser() user: AuthUser,
  ) {
    if (!file) throw new Error('No se recibió archivo');
    return this.service.attachToDocumentEvidence(id, rowId, file, user);
  }

  @Delete(':id/document-evidence/:rowId/attachments/:attachmentId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Quitar un archivo de evidencia de una fila de documento' })
  removeDocumentEvidenceAttachment(
    @Param('id') id: string,
    @Param('rowId') rowId: string,
    @Param('attachmentId') attachmentId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.removeDocumentEvidenceAttachment(id, rowId, attachmentId, user);
  }

  // ─── F5b: Obtener cuentas del TB de B-00 para importar a la analítica ───────
  @Get(':id/tb-accounts')
  @Roles(UserRole.AUDITOR, UserRole.SENIOR_AUDITOR, UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Devuelve cuentas clasificadas del B-00 para importar a la analítica' })
  getTbAccountsForPaper(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.getTbAccountsForPaper(id, user);
  }

  // ─── F5: Analítica de cuentas (ACCOUNT_SCHEDULE) ─────────────────────────
  @Post(':id/account-schedule/:rowId/attachments')
  @Roles(UserRole.AUDITOR)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Subir adjunto a una fila de cédula analítica (ACCOUNT_SCHEDULE, máx 25MB)' })
  attachToAccountSchedule(
    @Param('id') id: string,
    @Param('rowId') rowId: string,
    @UploadedFile() file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    @CurrentUser() user: AuthUser,
  ) {
    if (!file) throw new Error('No se recibió archivo');
    return this.service.attachToAccountSchedule(id, rowId, file, user);
  }

  @Delete(':id/account-schedule/:rowId/attachments/:attachmentId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Quitar adjunto de una fila de cédula analítica' })
  removeAccountScheduleAttachment(
    @Param('id') id: string,
    @Param('rowId') rowId: string,
    @Param('attachmentId') attachmentId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.removeAccountScheduleAttachment(id, rowId, attachmentId, user);
  }

  // ─── F3: Referencias cruzadas — vincular procedimiento con otro papel ──────
  @Post(':id/procedures/:procedureId/cross-refs')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Vincular un procedimiento con otro papel de trabajo (referencia cruzada)' })
  addCrossRef(
    @Param('id') id: string,
    @Param('procedureId') procedureId: string,
    @Body() body: { targetPaperId: string },
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.addCrossRefToProcedure(id, procedureId, body.targetPaperId, user);
  }

  @Delete(':id/procedures/:procedureId/cross-refs/:targetPaperId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Quitar una referencia cruzada de un procedimiento' })
  removeCrossRef(
    @Param('id') id: string,
    @Param('procedureId') procedureId: string,
    @Param('targetPaperId') targetPaperId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.removeCrossRefFromProcedure(id, procedureId, targetPaperId, user);
  }

  // ─── IA: mejorar redacción de un texto de procedimiento ────────────────────
  @Post('ai/improve-text')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Mejorar la redacción de un texto (título/enunciado/desarrollo) con IA' })
  improveText(@Body() body: ImproveTextDto, @CurrentUser() user: AuthUser) {
    return this.paperAiAssist.improveText(body, user);
  }

  // ─── IA: generar desarrollo de un procedimiento ────────────────────────────
  @Post('ai/draft-procedure')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Generar el desarrollo de un procedimiento con IA (desde título + enunciado)' })
  draftProcedure(@Body() body: DraftProcedureDto, @CurrentUser() user: AuthUser) {
    return this.paperAiAssist.draftProcedure(body, user);
  }

  // ─── PDF profesional del papel de trabajo ──────────────────────────────────
  @Get(':id/pdf')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Descargar el papel de trabajo completo en PDF profesional' })
  async getPaperPdf(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('papel') papel?: string,
  ) {
    const { buffer, filename } = await this.service.generatePaperPdf(id, user, parsePaper(papel));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', buffer.length);
    res.send(buffer);
  }

  // ─── Sello de integridad — PDF firmado digitalmente por nivel de sign-off ────
  // Generado automáticamente en signOff() (WorkingPapersService) — este
  // endpoint solo entrega la URL firmada de descarga (5 min), nunca se
  // persiste. Certificado autofirmado interno, no firma con validez legal
  // externa — ver signing-identity.service.ts.
  @Get(':id/signed-pdf/:level')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'URL de descarga del PDF firmado digitalmente para un nivel de sign-off (prepare/review/signoff)' })
  async getSignedPdfUrl(
    @Param('id') id: string,
    @Param('level') level: 'prepare' | 'review' | 'signoff',
    @CurrentUser() user: AuthUser,
  ) {
    const url = await this.service.getSignedPdfUrl(id, level, user);
    return { url };
  }

  // ─── EXC-03: Plantillas Excel semiautomáticas (zonas libres + controladas) ─
  // Ver docs/integracion-excel-plantillas-inteligentes.md §3. El motor nunca
  // escribe directo a la BD — enruta todo por PaperSectionsService.updateSection,
  // que ya valida organización/rol en cada llamada (ver §3.1.3, control #4).
  @Get(':id/excel-template/:key')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Descargar una plantilla Excel del papel con datos del encargo ya pre-llenados' })
  async downloadExcelTemplate(
    @Param('id') id: string,
    @Param('key') key: string,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('areaKey') areaKey?: string,
  ) {
    const def = getExcelTemplate(key);
    if (!def) throw new NotFoundException(`Plantilla Excel '${key}' no existe`);

    // areaKey viaja sellado en el manifiesto del archivo y el motor lo restaura
    // al importar — necesario para papeles compartidos por área (C-01..C-12).
    const { buffer, resultado } = await this.excelEngine.generar(def, id, user, areaKey || undefined);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${resultado.nombreArchivo}"`);
    res.setHeader('Content-Length', buffer.length);
    res.send(buffer);
  }

  @Post(':id/excel-template/:key/import')
  @Roles(UserRole.AUDITOR)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Subir una plantilla Excel completada y enrutar los datos a las secciones correspondientes' })
  async importExcelTemplate(
    @Param('id') id: string,
    @Param('key') key: string,
    @UploadedFile() file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    @CurrentUser() user: AuthUser,
  ) {
    const def = getExcelTemplate(key);
    if (!def) throw new NotFoundException(`Plantilla Excel '${key}' no existe`);
    if (!file) throw new BadRequestException('No se recibió archivo');
    if (!/\.xlsx$/i.test(file.originalname)) {
      throw new BadRequestException('Solo se aceptan archivos .xlsx');
    }
    return this.excelEngine.leer(def, id, user, file.buffer);
  }

  // ─── EXC-24/25/26: Plantilla Excel genérica ("trabajar fuera de línea") ────
  // A diferencia de las 6 plantillas de negocio de arriba (una clave fija por
  // plantilla, resuelta contra el registro estático), esta construye el layout
  // en tiempo de ejecución a partir de las secciones que el auditor elija —
  // ver excel-generic-template.service.ts y §5.5 del documento de diseño.
  @Get(':id/excel-generic')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Descargar una plantilla Excel genérica con las secciones elegidas del papel, para trabajar fuera de línea' })
  async downloadExcelGenerico(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('sections') sections?: string,
  ) {
    const sectionKeys = (sections ?? '').split(',').map(s => s.trim()).filter(Boolean);
    if (sectionKeys.length === 0) {
      throw new BadRequestException('Debe indicar al menos una sección en ?sections=S1,S2,...');
    }
    const { buffer, resultado, omitidas } = await this.excelEngine.generarGenerica(id, sectionKeys, user);
    if (omitidas.length > 0) {
      res.setHeader('X-AuditMind-Omitidas', encodeURIComponent(JSON.stringify(omitidas)));
    }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${resultado.nombreArchivo}"`);
    res.setHeader('Content-Length', buffer.length);
    res.send(buffer);
  }

  @Post(':id/excel-generic/import')
  @Roles(UserRole.AUDITOR)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Subir una plantilla Excel genérica completada y enrutar los datos a las secciones correspondientes' })
  async importExcelGenerico(
    @Param('id') id: string,
    @UploadedFile() file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    @CurrentUser() user: AuthUser,
  ) {
    if (!file) throw new BadRequestException('No se recibió archivo');
    if (!/\.xlsx$/i.test(file.originalname)) {
      throw new BadRequestException('Solo se aceptan archivos .xlsx');
    }
    return this.excelEngine.leerGenerica(id, user, file.buffer);
  }

  // ─── Gap 3: @mention references ───────────────────────────────────────────

  @Get('mention-index/:auditId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Índice de papeles+secciones para el autocomplete @mention (por auditoría)' })
  getMentionIndex(@Param('auditId') auditId: string, @CurrentUser() user: AuthUser) {
    return this.references.getMentionIndex(auditId, user);
  }

  @Get(':id/references')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Listar referencias @mention que parten de este papel' })
  getReferences(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.references.getReferencesForPaper(id, user);
  }

  @Post(':id/references')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Registrar una referencia @mention desde una sección de este papel' })
  createReference(
    @Param('id')   id:   string,
    @Body()        dto:  CreatePaperReferenceDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.references.createReference(id, dto, user);
  }

  // ─── F6.6 Checkout / collaborative lock ──────────────────────────────────────

  @Post(':id/checkout')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'F6.6 — Marcar papel de trabajo como "abierto para edición" por el usuario actual' })
  checkout(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.checkout(id, user);
  }

  @Post(':id/checkin')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'F6.6 — Liberar el lock de edición del papel de trabajo' })
  checkin(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.checkin(id, user);
  }

  // ─── F6.2 Sign-off matrix ─────────────────────────────────────────────────────

  @Post(':id/sign')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'F6.2 — Firmar papel de trabajo (prepare | review | signoff)' })
  signOff(
    @Param('id')   id:   string,
    @Body()        dto:  SignOffDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.signOff(id, dto.level, user);
  }

  @Get('sign-off-matrix/:auditId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'F6.2 — Matriz de firmas de todos los papeles de una auditoría' })
  getSignOffMatrix(@Param('auditId') auditId: string, @CurrentUser() user: AuthUser) {
    return this.service.getSignOffMatrix(auditId, user);
  }

  // ─── F6.3 PBC ↔ Workpaper links ──────────────────────────────────────────────

  @Get(':id/pbc-links')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'F6.3 — Listar solicitudes PBC vinculadas y disponibles para un papel' })
  getPbcLinks(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.getPbcLinks(id, user);
  }

  @Post(':id/pbc-links')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'F6.3 — Vincular una solicitud PBC a este papel de trabajo' })
  linkPbc(
    @Param('id')   id:   string,
    @Body()        dto:  LinkPbcDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.linkPbc(id, dto.pbcId, user);
  }

  @Delete('pbc-links/:linkId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'F6.3 — Desvincular solicitud PBC de papel de trabajo' })
  unlinkPbc(@Param('linkId') linkId: string, @CurrentUser() user: AuthUser) {
    return this.service.unlinkPbc(linkId, user);
  }

  // ─── PBC vinculado a una fila específica de una sección MATRIX ─────────────

  @Get(':id/pbc-links/:sectionKey/:rowId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Listar solicitudes PBC vinculadas y disponibles para UNA FILA de una sección MATRIX' })
  getPbcLinksForRow(
    @Param('id')         id:         string,
    @Param('sectionKey') sectionKey: string,
    @Param('rowId')      rowId:      string,
    @CurrentUser()        user:      AuthUser,
  ) {
    return this.service.getPbcLinksForRow(id, sectionKey, rowId, user);
  }

  @Post(':id/pbc-links-row')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Vincular una solicitud PBC a una fila específica (no todo el papel)' })
  linkPbcToRow(
    @Param('id')   id:   string,
    @Body()        dto:  LinkPbcRowDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.linkPbcToRow(id, dto.sectionKey, dto.rowId, dto.pbcId, user);
  }
}
