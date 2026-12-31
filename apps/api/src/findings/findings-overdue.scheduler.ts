import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { FindingStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { FindingsService } from './findings.service';

/**
 * Pasa a «Vencido» los hallazgos con plazo cumplido y sube su nivel de escalamiento. Apagada salvo FINDINGS_OVERDUE_ENABLED=true:
 * la primera corrida cambia de golpe todos los que ya estaban vencidos, y el ambiente local comparte la base con producción.
 */
@Injectable()
export class FindingsOverdueScheduler {
  private readonly logger = new Logger(FindingsOverdueScheduler.name);
  private running = false;

  constructor(private readonly prisma: PrismaService, private readonly findings: FindingsService) {}

  @Cron('30 13 * * *', { name: 'findings-overdue' }) // 07:30 en El Salvador
  async run(now = new Date()): Promise<number> {
    if (process.env.FINDINGS_OVERDUE_ENABLED !== 'true' || this.running) return 0;
    this.running = true;
    try {
      const orgs = await this.prisma.finding.findMany({
        where: { status: { in: [FindingStatus.IN_PROGRESS, FindingStatus.OVERDUE] }, dueDate: { lt: now } },
        distinct: ['organizationId'],
        select: { organizationId: true },
      });
      let total = 0;
      for (const { organizationId } of orgs) total += (await this.findings.processOverdueEscalation(organizationId, now)).processed;
      if (total > 0) this.logger.log(`Hallazgos vencidos actualizados: ${total}`);
      return total;
    } catch (err) {
      this.logger.error(`Tarea de hallazgos vencidos falló: ${(err as Error).message}`);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
