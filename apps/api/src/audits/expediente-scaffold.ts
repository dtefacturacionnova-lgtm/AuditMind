import { Logger } from '@nestjs/common';
import { AuditType, ScaffoldStatus } from '@prisma/client';
import { AuthUser } from '../auth/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';
import { AuditIndexService, ScaffoldReport } from './audit-index.service';
import { AuditFoldersService } from '../audit-folders/audit-folders.service';

const logger = new Logger('ExpedienteScaffold');

/** Un armado PENDING más viejo que esto se considera caído (el proceso murió a mitad): se puede reintentar. */
export const SCAFFOLD_STALE_MS = 10 * 60 * 1000;

const MAX_ERROR_LENGTH = 500;
const clip = (s: string) => (s.length > MAX_ERROR_LENGTH ? `${s.slice(0, MAX_ERROR_LENGTH - 1)}…` : s);

export interface ScaffoldDeps {
  prisma: PrismaService;
  auditIndex: Pick<AuditIndexService, 'scaffold'>;
  auditFolders: Pick<AuditFoldersService, 'initializeFromAuditTemplateSections'>;
}

export interface ScaffoldRun {
  auditId: string;
  auditType: AuditType;
  user: AuthUser;
  templateId?: string | null;
  scaffoldMode?: 'FULL' | 'STRUCTURE_ONLY';
  /** Carpetas por plantilla: solo cuando hay plantilla (igual que AuditsService.create). */
  initFolders?: boolean;
}

/** Texto legible de lo que falló, a partir del reporte de papeles. */
export function describeScaffoldFailure(report: ScaffoldReport | undefined | null): string | null {
  if (!report) return null;
  const parts: string[] = [];
  if (report.failed.length) parts.push(`No se pudieron crear ${report.failed.length} papel(es): ${report.failed.slice(0, 12).join(', ')}${report.failed.length > 12 ? '…' : ''}`);
  if (report.linksError) parts.push(`No se instanciaron los vínculos entre papeles: ${report.linksError}`);
  return parts.length ? parts.join('. ') : null;
}

/**
 * Arma el expediente (papeles + carpetas) de una auditoría Y deja constancia del resultado en `Audit.scaffoldStatus` (OK | FAILED + scaffoldError).
 * Nunca lanza: el armado corre en segundo plano y un error aquí no debe tumbar al que lo llamó ni quedar como rechazo sin atender.
 * Es seguro repetirlo: `scaffold` salta los papeles que ya existen y `initializeFromAuditTemplateSections` es idempotente (y atómica).
 */
export async function runExpedienteScaffold(deps: ScaffoldDeps, run: ScaffoldRun): Promise<{ status: ScaffoldStatus; error: string | null }> {
  const { prisma, auditIndex, auditFolders } = deps;
  let error: string | null = null;
  try {
    const report = await auditIndex.scaffold(run.auditId, run.auditType, run.user.id, run.templateId ?? undefined, run.scaffoldMode);
    if (run.initFolders ?? !!run.templateId) await auditFolders.initializeFromAuditTemplateSections(run.auditId, run.user);
    error = describeScaffoldFailure(report);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
    logger.error(`El armado del expediente falló para la auditoría ${run.auditId}`, err instanceof Error ? err.stack : String(err));
  }
  const status: ScaffoldStatus = error ? ScaffoldStatus.FAILED : ScaffoldStatus.OK;
  try {
    await prisma.audit.update({
      where: { id: run.auditId },
      data: { scaffoldStatus: status, scaffoldError: error ? clip(error) : null, scaffoldAt: new Date() },
    });
  } catch (err) {
    // No se pudo ni anotar el resultado (p. ej. la auditoría se borró): queda el log.
    logger.error(`No se pudo guardar el estado del armado de ${run.auditId}: ${String(err)}`);
  }
  return { status, error };
}
