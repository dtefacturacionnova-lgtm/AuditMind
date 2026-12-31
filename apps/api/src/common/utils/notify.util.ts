// Avisos de la campana cuando a alguien le toca trabajar. Nunca lanzan: el aviso no frena la operación.
import { Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

interface Notice {
  organizationId: string;
  /** Quien hizo la acción: no se le avisa. */
  actorId: string;
  userIds: (string | null | undefined)[];
  type: string;
  title: string;
  body: string;
  entityType: 'audit' | 'finding' | 'workingPaper';
  entityId: string;
}

export async function notifyUsers(prisma: PrismaService, { actorId, userIds, ...aviso }: Notice): Promise<void> {
  try {
    const destinos = [...new Set(userIds)].filter((id): id is string => !!id && id !== actorId);
    if (destinos.length) await prisma.notification.createMany({ data: destinos.map((userId) => ({ ...aviso, userId })) });
  } catch (err) {
    new Logger('Avisos').warn(`No se pudo crear el aviso ${aviso.type}: ${(err as Error).message}`);
  }
}

/** Equipo del encargo (solo ellos: así un encargo en investigación no se filtra). Con `lideres`, solo encargado y supervisor. */
export async function auditTeamIds(prisma: PrismaService, auditId: string, lideres = false): Promise<string[]> {
  try {
    const team = await prisma.auditTeam.findMany({
      where: { auditId, ...(lideres && { role: { in: ['LEAD', 'SUPERVISOR'] } }) }, select: { userId: true },
    });
    return team.map((m) => m.userId);
  } catch {
    return [];
  }
}
