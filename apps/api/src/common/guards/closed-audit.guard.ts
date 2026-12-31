import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuditStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

/** Cómo llegar desde un registro hasta su auditoría: [modelo de Prisma, relaciones hasta la auditoría]. */
export const CAMINO_A_LA_AUDITORIA = {
  audit:        ['audit', []],
  paper:        ['workingPaper', ['audit']],
  section:      ['paperSection', ['paper', 'audit']],
  procedure:    ['auditProcedure', ['section', 'paper', 'audit']],
  step:         ['auditStep', ['procedure', 'section', 'paper', 'audit']],
  comment:      ['workingPaperComment', ['paper', 'audit']],
  tickEntry:    ['tickMarkEntry', ['paper', 'audit']],
  pbcLink:      ['pbcPaperLink', ['paper', 'audit']],
  folder:       ['auditFolder', ['audit']],
  phase:        ['auditPhase', ['audit']],
  visit:        ['auditVisit', ['audit']],
  trialBalance: ['trialBalance', ['audit']],
  finding:      ['finding', ['audit']],
  confirmation: ['externalConfirmation', ['audit']],
} as const;

export type TipoRegistro = keyof typeof CAMINO_A_LA_AUDITORIA;

const BLOQUEA = 'locksWithAudit';
const SIGUE_ABIERTO = 'staysOpenAfterClose';

/**
 * Las rutas de este controlador que escriben quedan bloqueadas cuando la auditoría está cerrada. El mapa dice qué identifica cada
 * parámetro de la ruta; `body.auditId` (las altas) se revisa siempre.
 */
export const LocksWithAudit = (params: Record<string, TipoRegistro> = {}) => SetMetadata(BLOQUEA, params);

/** Excepción: seguimiento de recomendaciones y lo que no toca el expediente. */
export const StaysOpenAfterClose = () => SetMetadata(SIGUE_ABIERTO, true);

export const MENSAJE_AUDITORIA_CERRADA =
  'La auditoría está cerrada: sus papeles, hallazgos y evidencias no se pueden modificar. Un gerente o superior puede reabrirla indicando el motivo.';

@Injectable()
export class ClosedAuditGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;

    const targets = [context.getHandler(), context.getClass()];
    const mapa = this.reflector.getAllAndOverride<Record<string, TipoRegistro>>(BLOQUEA, targets);
    if (!mapa || this.reflector.getAllAndOverride<boolean>(SIGUE_ABIERTO, targets) || !req.user) return true;

    // Se revisan TODOS los ids presentes: si la ruta trae una auditoría abierta y una carpeta de otra cerrada, manda la cerrada.
    const ids: Array<[TipoRegistro, unknown]> = Object.entries(mapa).map(([param, tipo]) => [tipo, req.params?.[param]]);
    ids.push(['audit', req.body?.auditId]);

    for (const [tipo, id] of ids) {
      if (typeof id !== 'string' || !id) continue;
      if ((await this.estado(tipo, id, req.user.organizationId)) === AuditStatus.CLOSED) {
        throw new ForbiddenException(MENSAJE_AUDITORIA_CERRADA);
      }
    }
    return true;
  }

  /** Estado de la auditoría del registro; `undefined` si no es de la organización (el servicio responde el 404). */
  private async estado(tipo: TipoRegistro, id: string, organizationId: string): Promise<AuditStatus | undefined> {
    const [modelo, relaciones] = CAMINO_A_LA_AUDITORIA[tipo] as readonly [string, readonly string[]];
    let where: object = { organizationId };
    let select: object = { status: true };
    for (const relacion of [...relaciones].reverse()) {
      where = { [relacion]: where };
      select = { [relacion]: { select } };
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let fila: any = await (this.prisma as any)[modelo].findFirst({ where: { id, ...where }, select });
    for (const relacion of relaciones) fila = fila?.[relacion];
    return fila?.status;
  }
}
