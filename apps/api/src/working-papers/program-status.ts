import { PrismaService } from '../prisma/prisma.service';
import { isProgramDone } from './section-complete';

/** Estado de los cuadros de procedimientos de un papel: se guardan en su propia tabla, no en el valor de la sección. */
export async function programStatus(
  prisma: Pick<PrismaService, 'auditProcedure'>, sections: { id: string; fieldType: string }[],
): Promise<Map<string, { done: boolean; summary: string }>> {
  const ids = sections.filter((s) => s.fieldType === 'PROCEDURE_GRID').map((s) => s.id);
  if (!ids.length) return new Map();
  const rows = await prisma.auditProcedure.findMany({
    where: { sectionId: { in: ids } }, select: { sectionId: true, description: true, status: true, steps: { select: { conclusion: true } } },
  });
  return new Map(ids.map((id) => {
    const list = rows.filter((r) => r.sectionId === id);
    const steps = list.flatMap((p) => p.steps);
    const closed = steps.filter((s) => s.conclusion !== 'PENDING').length;
    return [id, {
      done: isProgramDone(list),
      summary: list.length ? `${list.length} procedimientos; ${closed} de ${steps.length} actividades concluidas. ${list.map((p) => p.description).join(' | ')}` : '',
    }];
  }));
}
