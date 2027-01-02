import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { StepConclusion } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/jwt.strategy';
import { assertInvestigationAccess, AUDIT_ACCESS_SELECT } from '../common/utils/investigation-scope.util';
import { assertPaperEditable, isPaperLocked } from '../common/utils/paper-lock.util';
import { columnaEn } from './matrix-cell';
import { PaperSectionsService } from './paper-sections.service';

/** Tablas de diferencias que reciben una excepción (sección S1). B-08 no: se consolida desde estas. */
const TARGETS: Record<string, (d: Difference) => Record<string, string>> = {
  'PT-FIN-C-SUST': (d) => ({
    'N°': d.number, 'Área/Cuenta': d.area, 'Descripción de la diferencia': d.description, 'Diferencia ($)': d.amount,
    'Naturaleza (Error/Estimación/Fraude/No ajustable)': 'Error', 'Proponer AJE (Sí/No/Pendiente)': 'Pendiente',
  }),
  'PT-DIFS': (d) => ({
    '#': d.number, 'Descripción del error': d.description, 'Cuenta afectada': d.area, 'Ref. PT origen': d.origin,
    'Tipo (Factual / Por estimación / Proyectado)': 'Factual', 'Monto neto': d.amount,
  }),
};

interface Difference { number: string; area: string; description: string; amount: string; origin: string }
export interface RegisterDifference { paperId: string; area: string; description: string; amount: number }

@Injectable()
export class ExceptionTransferService {
  constructor(private readonly prisma: PrismaService, private readonly sections: PaperSectionsService) {}

  private async step(stepId: string, user: AuthUser) {
    const step = await this.prisma.auditStep.findUnique({
      where: { id: stepId },
      include: { procedure: { include: { section: { include: { paper: { include: { audit: { select: AUDIT_ACCESS_SELECT } } } } } } } },
    });
    if (!step) throw new NotFoundException('Actividad no encontrada');
    const paper = step.procedure.section.paper;
    if (paper.audit.organizationId !== user.organizationId) throw new ForbiddenException();
    assertInvestigationAccess(paper.audit, user);
    if (step.conclusion !== StepConclusion.EXCEPTION) throw new BadRequestException('La actividad no está concluida como excepción.');
    return { step, paper };
  }

  /** Lo que se necesita para prellenar la diferencia o el hallazgo. No escribe nada. */
  async getException(stepId: string, user: AuthUser) {
    const { step, paper } = await this.step(stepId, user);
    const papers = await this.prisma.workingPaper.findMany({
      where: { auditId: paper.auditId, paperCode: { in: Object.keys(TARGETS) } },
      orderBy: { code: 'asc' },
    });
    const destinations = papers.filter((p) => !isPaperLocked(p)).map((p) => ({ id: p.id, code: p.code, title: p.title }));
    return {
      auditId: paper.auditId, paperId: paper.id, stepRef: step.refNumber,
      description: [step.exceptionText, step.resultDescription].find((t) => t?.trim()) ?? step.description,
      amount: step.exceptionAmount === null ? null : Number(step.exceptionAmount),
      difRef: step.difRef, destinations,
      suggestedId: destinations.find((d) => d.code === step.wpRef)?.id ?? (destinations.length === 1 ? destinations[0].id : null),
    };
  }

  /** Agrega la fila que el auditor confirmó y deja la referencia en la actividad. Las filas que ya estaban no cambian. */
  async registerDifference(stepId: string, dto: RegisterDifference, user: AuthUser) {
    const { step, paper } = await this.step(stepId, user);
    assertPaperEditable(paper);
    const target = await this.prisma.workingPaper.findFirst({
      where: { id: dto.paperId, auditId: paper.auditId, paperCode: { in: Object.keys(TARGETS) } },
      include: { sections: { where: { sectionKey: 'S1' } } },
    });
    if (!target) throw new BadRequestException('El papel elegido no recibe diferencias o no es de este encargo.');

    const value = target.sections[0]?.value;
    const rows = (Array.isArray(value) ? value : []) as Record<string, unknown>[];
    if (rows.some((r) => r['_exceptionStepId'] === stepId)) throw new BadRequestException(`Esta excepción ya está registrada en ${target.code}.`);

    const fields = TARGETS[target.paperCode!]({
      number: String(rows.length + 1), area: dto.area, description: dto.description, amount: dto.amount.toFixed(2), origin: `${paper.code} ${step.refNumber}`,
    });
    // La tabla guarda sus encabezados completos o abreviados según quién la llenó: se usan los que ya tiene.
    const row: Record<string, unknown> = { _exceptionStepId: stepId };
    for (const [k, v] of Object.entries(fields)) row[columnaEn(rows[0] ?? {}, k)] = v;

    await this.sections.updateSection(target.id, 'S1', [...rows, row], user);
    const difRef = `${target.code}, fila ${rows.length + 1}`;
    await this.prisma.auditStep.update({ where: { id: stepId }, data: { difRef, exceptionAmount: dto.amount } });
    return { difRef, amount: dto.amount };
  }
}
