import { Logger } from '@nestjs/common';
import type { SignatureRequest } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const TITULO = { signed: 'Documento firmado', declined: 'Firma rechazada', expired: 'Firma vencida sin respuesta' };

/** Aviso en la campana al equipo del encargo y a quien pidió la firma. Nunca lanza: el aviso no frena la firma. */
export async function ringSignatureBell(prisma: PrismaService, r: SignatureRequest, kind: keyof typeof TITULO): Promise<void> {
  try {
    const team = r.auditId
      ? await prisma.auditTeam.findMany({ where: { auditId: r.auditId, audit: { organizationId: r.organizationId } }, select: { userId: true } })
      : [];
    const destino = r.documentType === 'EXTERNAL_CONFIRMATION' ? { entityType: 'confirmation', entityId: r.targetId }
      : r.documentType === 'INTERVIEW_RECORD' ? { entityType: 'workingPaper', entityId: r.targetId }
      : r.auditId ? { entityType: 'audit', entityId: r.auditId } : {};
    await prisma.notification.createMany({
      data: [...new Set([r.createdById, ...team.map((t) => t.userId)])].map((userId) => ({
        organizationId: r.organizationId, userId, type: `SIGNATURE_${kind.toUpperCase()}`,
        title: TITULO[kind], body: `«${r.title}» — ${r.signerName}`, ...destino,
      })),
    });
  } catch (err) {
    new Logger('SignatureBell').warn(`No se pudo crear el aviso de la firma ${r.id}: ${(err as Error).message}`);
  }
}
