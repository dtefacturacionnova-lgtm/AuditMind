import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/jwt.strategy';
import { visibleAuditWhere } from '../common/utils/investigation-scope.util';
import { buildClassificationReport, ClassificationReport } from './classification-report.util';

/** Horas y costos del año por centro de costo y por cargo. Revela costos por persona agregados: mismo nivel de acceso que la rentabilidad (CAE o superior). */
@Injectable()
export class ClassificationReportService {
  constructor(private readonly prisma: PrismaService) {}

  async byClassification(year: number | undefined, user: AuthUser): Promise<ClassificationReport> {
    if (!year || !Number.isInteger(year) || year < 2000 || year > 2100) throw new BadRequestException('El parámetro "year" es requerido (año de 4 dígitos).');
    const org = user.organizationId;
    const from = new Date(Date.UTC(year, 0, 1));
    const to = new Date(Date.UTC(year + 1, 0, 1));
    const [entries, profiles, people, costCenters, jobPositions] = await Promise.all([
      this.prisma.timeEntry.findMany({
        where: {
          organizationId: org, workDate: { gte: from, lt: to },
          // Modo investigación: las horas de investigaciones ajenas al equipo del usuario no se cuentan ni se nombran (igual que el resto de tableros).
          OR: [{ auditId: null }, { audit: visibleAuditWhere(user) }],
        },
        select: { userId: true, hours: true, category: true, workDate: true, closedAt: true, costRateSnapshot: true },
      }),
      this.prisma.userCostProfile.findMany({ where: { organizationId: org, year }, select: { userId: true, year: true, costRatePerHour: true, jobPositionId: true, costCenterId: true } }),
      this.prisma.user.findMany({ where: { organizationId: org }, select: { id: true, jobPositionId: true, costCenterId: true } }),
      this.prisma.costCenter.findMany({ where: { organizationId: org }, select: { id: true, code: true, name: true } }),
      this.prisma.jobPosition.findMany({ where: { organizationId: org }, select: { id: true, name: true } }),
    ]);
    return buildClassificationReport({ year, entries, profiles, people, costCenters, jobPositions });
  }
}
