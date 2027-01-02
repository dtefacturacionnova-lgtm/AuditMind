import {
  Controller, Get, Post, Patch, Delete, Body, Param,
  Query, ParseIntPipe, DefaultValuePipe,
  UseInterceptors, UploadedFile, BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { IsString, IsOptional, IsArray, ValidateNested, IsNumber, Min } from 'class-validator';
import { StrictBoolean } from '../common/validators/strict-boolean.decorator';
import { Type } from 'class-transformer';

class RollForwardDto {
  @IsString() title!: string;
  @IsOptional() @IsString() startDate?: string;
  @IsOptional() @IsString() endDate?: string;
  @IsOptional() @StrictBoolean() carryOpenFindings?: boolean;
}

class TbAccountDto {
  @IsString() code!: string;
  @IsString() name!: string;
  @IsNumber() @Min(0) debit!: number;
  @IsNumber() @Min(0) credit!: number;
  @IsNumber() balance!: number;
}

class ImportTrialBalanceDto {
  @IsString() filename!: string;
  @IsString() periodLabel!: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => TbAccountDto) accounts!: TbAccountDto[];
}

class LinkTbDto {
  @IsString() paperId!: string;
  @IsArray() @IsString({ each: true }) accountCodes!: string[];
  @IsOptional() @IsString() note?: string;
}
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { AuditsService } from './audits.service';
import { CreateAuditDto } from './dto/create-audit.dto';
import { UpdateAuditDto, UpdateAuditStatusDto } from './dto/update-audit.dto';
import { UpdateTeamMemberRateDto } from './dto/team-rate.dto';
import { IssueReportDto } from './dto/issue-report.dto';
import { AddTeamMemberDto, UpdateTeamMemberDto } from './dto/team.dto';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser } from '../auth/jwt.strategy';
import { UserRole } from '@prisma/client';
import { LocksWithAudit, StaysOpenAfterClose } from '../common/guards/closed-audit.guard';

@ApiTags('Auditorías')
@ApiBearerAuth()
@LocksWithAudit({ id: 'audit', tbId: 'trialBalance' })
@Controller('audits')
export class AuditsController {
  constructor(private readonly service: AuditsService) {}

  @Post()
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Crear nueva auditoría' })
  create(@Body() dto: CreateAuditDto, @CurrentUser() user: AuthUser) {
    return this.service.create(dto, user);
  }

  @Get()
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Listar auditorías' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'search', required: false, type: String })
  @ApiQuery({ name: 'status', required: false, type: String })
  @ApiQuery({ name: 'type',    required: false, type: String })
  @ApiQuery({ name: 'subtype', required: false, type: String })
  @ApiQuery({ name: 'mine', required: false, type: String, description: '1: solo las que dirijo o en cuyo equipo estoy' })
  findAll(
    @CurrentUser() user: AuthUser,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit: number,
    @Query('search')  search?:  string,
    @Query('status')  status?:  string,
    @Query('type')    type?:    string,
    @Query('subtype') subtype?: string,
    @Query('mine')    mine?:    string,
  ) {
    return this.service.findAll(user, page, limit, search, status, type, subtype, mine === '1');
  }

  @Get(':id')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Obtener auditoría con detalle completo' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.findOne(id, user);
  }

  @Get(':id/progress')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Progreso de la auditoría' })
  getProgress(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.getProgress(id, user);
  }

  @Get(':id/budget-report')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Presupuesto vs. Real por persona (AuditTeam.budgetedHours vs. TimeEntry real)' })
  getBudgetReport(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.getBudgetReport(id, user);
  }

  @Patch(':id')
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Actualizar auditoría' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateAuditDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.update(id, dto, user);
  }

  @Patch(':id/report-issuance')
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Emitir el informe: fecha y calificación' })
  issueReport(
    @Param('id') id: string,
    @Body() dto: IssueReportDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.issueReport(id, dto, user);
  }

  @Get(':id/reopenings')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Reaperturas de la auditoría, con su motivo' })
  findReopenings(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.findReopenings(id, user);
  }

  @StaysOpenAfterClose()
  @Patch(':id/status')
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Cambiar estado de auditoría con validación de transición' })
  updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateAuditStatusDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.updateStatus(id, dto, user);
  }

  // ─── Equipo del encargo — alta, baja y cambio de rol ───────────────────────────
  @StaysOpenAfterClose()
  @Post(':id/team')
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Agregar un miembro al equipo del encargo' })
  addTeamMember(@Param('id') id: string, @Body() dto: AddTeamMemberDto, @CurrentUser() user: AuthUser) {
    return this.service.addTeamMember(id, dto, user);
  }

  @StaysOpenAfterClose()
  @Patch(':id/team/:memberId')
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Cambiar el rol y/o las horas presupuestadas de un miembro del equipo' })
  updateTeamMember(
    @Param('id') id: string,
    @Param('memberId') memberId: string,
    @Body() dto: UpdateTeamMemberDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.updateTeamMember(id, memberId, dto, user);
  }

  @StaysOpenAfterClose()
  @Delete(':id/team/:memberId')
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Quitar un miembro del equipo del encargo' })
  removeTeamMember(@Param('id') id: string, @Param('memberId') memberId: string, @CurrentUser() user: AuthUser) {
    return this.service.removeTeamMember(id, memberId, user);
  }

  // ─── Equipo del encargo — tarifa pactada con el cliente ────────────────────────
  @Get(':id/team/:memberId/rate-options')
  @Roles(UserRole.CAE)
  @ApiOperation({ summary: 'Las 4 tarifas seleccionables (Costo/Venta 1/2/3) para un miembro del equipo, con su monto en $' })
  getTeamMemberRateOptions(
    @Param('id') id: string,
    @Param('memberId') memberId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.getTeamMemberRateOptions(id, memberId, user);
  }

  @StaysOpenAfterClose()
  @Patch(':id/team/:memberId/rate')
  @Roles(UserRole.CAE)
  @ApiOperation({ summary: 'Asignar qué tarifa se pactó con el cliente para este miembro (congela el monto en $)' })
  updateTeamMemberRate(
    @Param('id') id: string,
    @Param('memberId') memberId: string,
    @Body() dto: UpdateTeamMemberRateDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.updateTeamMemberRate(id, memberId, dto, user);
  }

  // ─── F6.1 Roll-forward ────────────────────────────────────────────────────────
  @StaysOpenAfterClose()
  @Post(':id/roll-forward')
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'F6.1 — Roll-forward: crea nueva auditoría copiando estructura de la anterior' })
  rollForward(
    @Param('id') id: string,
    @Body() dto: RollForwardDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.rollForward(id, dto, user);
  }

  // ─── F6.7 Trial Balance ───────────────────────────────────────────────────────
  @Post(':id/trial-balance')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'F6.7 — Importar balance de comprobación CSV (parsed client-side)' })
  importTrialBalance(
    @Param('id') id: string,
    @Body() dto: ImportTrialBalanceDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.importTrialBalance(id, dto, user);
  }

  @Get(':id/trial-balance')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'F6.7 — Listar balances de comprobación de una auditoría' })
  listTrialBalances(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.listTrialBalances(id, user);
  }

  @Get('trial-balance/:tbId')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'F6.7 — Obtener balance de comprobación completo con cuentas' })
  getTrialBalance(@Param('tbId') tbId: string, @CurrentUser() user: AuthUser) {
    return this.service.getTrialBalance(tbId, user);
  }

  @Post('trial-balance/:tbId/link')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'F6.7 — Vincular cuentas del balance a un papel de trabajo' })
  linkTrialBalance(
    @Param('tbId') tbId: string,
    @Body() dto: LinkTbDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.linkTrialBalanceToPaper(tbId, dto.paperId, dto.accountCodes, dto.note, user);
  }

  @Delete('trial-balance/:tbId')
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'F6.7 — Eliminar balance de comprobación' })
  deleteTrialBalance(@Param('tbId') tbId: string, @CurrentUser() user: AuthUser) {
    return this.service.deleteTrialBalance(tbId, user);
  }

  // ─── PI.7b — Benford analysis sobre Trial Balance ─────────────────────────
  @Post('trial-balance/:tbId/benford')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'PI.7b — Ejecutar análisis de Ley de Benford sobre los saldos del TB' })
  runBenfordOnTrialBalance(@Param('tbId') tbId: string, @CurrentUser() user: AuthUser) {
    return this.service.runBenfordOnTrialBalance(tbId, user);
  }

  @Post('trial-balance/:tbId/benford/finding')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'PI.7b — Crear el borrador de hallazgo del último análisis Benford (a pedido del auditor)' })
  createBenfordFinding(@Param('tbId') tbId: string, @CurrentUser() user: AuthUser) {
    return this.service.createBenfordFinding(tbId, user);
  }

  @Get('trial-balance/:tbId/benford')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'PI.7b — Obtener el último resultado Benford persistido' })
  getBenfordResult(@Param('tbId') tbId: string, @CurrentUser() user: AuthUser) {
    return this.service.getBenfordResult(tbId, user);
  }

  // ─── PI.7d — AI Tests Orchestrator ────────────────────────────────────────
  @Post(':id/run-ai-tests')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'PI.7d — Ejecutar todas las pruebas IA disponibles sobre esta auditoría' })
  runAiTests(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.runAiTests(id, user);
  }

  @Get(':id/ai-tests-report')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'PI.7d — Obtener el último reporte de pruebas IA persistido' })
  getAiTestsReport(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.getAiTestsReport(id, user);
  }

  // ─── Papeles disponibles desde plantilla ─────────────────────────────────────

  @Get(':id/available-template-papers')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Lista los papeles de la plantilla que aún no se han creado en la auditoría' })
  getAvailableTemplatePapers(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.getAvailableTemplatePapers(id, user);
  }

  @Post(':id/add-template-paper')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Agrega un papel específico desde la plantilla al expediente' })
  addTemplatePaper(
    @Param('id') id: string,
    @Body() body: { code: string },
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.addPaperFromTemplate(id, body.code, user);
  }

  @Post(':id/expediente/reintentar-armado')
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Reintenta el armado del expediente (papeles y carpetas) de una auditoría cuyo armado falló. Idempotente: no duplica papeles.' })
  retryScaffold(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.retryScaffold(id, user);
  }

  // ─── Documentos de soporte — Auditorías Imprevistas ──────────────────────────

  @Get(':id/request-documents')
  @Roles(UserRole.AUDITOR)
  @ApiOperation({ summary: 'Listar documentos de soporte de la solicitud imprevista' })
  listRequestDocuments(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.listRequestDocuments(id, user);
  }

  @Post(':id/request-documents')
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({
    summary: 'Subir documento de soporte para auditoría imprevista',
    description: 'multipart/form-data: campo "file" (PDF/Word/Excel/imagen). Campo opcional "description".',
  })
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 50 * 1024 * 1024, files: 1 } }))
  async addRequestDocument(
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('description') description: string | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    if (!file) throw new BadRequestException('Campo "file" requerido');
    return this.service.addRequestDocument(id, file, description, user);
  }

  @Delete(':id/request-documents/:docId')
  @Roles(UserRole.AUDIT_MANAGER)
  @ApiOperation({ summary: 'Eliminar documento de soporte de la solicitud imprevista' })
  removeRequestDocument(
    @Param('id') id: string,
    @Param('docId') docId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.removeRequestDocument(id, docId, user);
  }
}
