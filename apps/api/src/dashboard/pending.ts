// Guía del auditor: qué falta y a quién le toca, con reglas fijas sobre datos que ya se guardan. Solo lectura; sugiere y enlaza, nunca impide.
import { AuditStatus, FindingStatus, PbcItemStatus, ScaffoldStatus, WorkingPaperStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/jwt.strategy';
import { ROLE_HIERARCHY } from '../common/guards/roles.guard';
import { visibleAuditWhere } from '../common/utils/investigation-scope.util';
import { overdueCutoff } from '../pbc/pbc-reminders.util';
import { overdueActionWhere } from '../common/utils/finding-status.util';
import { PAPELES_TERMINADOS } from '../working-papers/paper-status';

export interface Pending {
  key: string;
  /** 1 = atender ya, 2 = le toca, 3 = en curso. */
  urgency: 1 | 2 | 3;
  title: string;
  detail: string;
  href: string;
}

const SIN_ACTIVIDAD: AuditStatus[] = [AuditStatus.CLOSED, AuditStatus.CANCELLED, AuditStatus.DEFERRED];
const MAXIMO = 50;

export async function findPending(prisma: PrismaService, user: AuthUser, auditId?: string, now = new Date()) {
  const nivel = ROLE_HIERARCHY[user.role] ?? 0;
  const gerente = nivel >= ROLE_HIERARCHY.AUDIT_MANAGER;
  const revisor = nivel >= ROLE_HIERARCHY.SENIOR_AUDITOR;
  const alcance = auditId ? { id: auditId } : { OR: [{ leadAuditorId: user.id }, { team: { some: { userId: user.id } } }] };
  const visibles = { AND: [visibleAuditWhere(user), alcance] };
  const abiertas = { AND: [visibles, { status: { notIn: SIN_ACTIVIDAD } }] };
  const corte = overdueCutoff(now);
  const encargo = { select: { id: true, title: true } } as const;
  const papel = { select: { id: true, code: true, title: true, audit: encargo }, orderBy: { updatedAt: 'desc' as const }, take: MAXIMO };

  const [auditorias, observados, porRevisar, enCurso, hallazgos, acciones, documentos] = await Promise.all([
    gerente
      ? prisma.audit.findMany({
          where: { AND: [abiertas, { OR: [{ scaffoldStatus: ScaffoldStatus.FAILED }, { team: { none: {} } }] }] },
          select: { id: true, title: true, scaffoldStatus: true }, take: MAXIMO,
        })
      : [],
    prisma.workingPaper.findMany({ where: { audit: abiertas, status: WorkingPaperStatus.RETURNED, preparedById: user.id }, ...papel }),
    revisor
      ? prisma.workingPaper.findMany({
          where: { audit: abiertas, status: { in: [WorkingPaperStatus.PENDING_REVIEW, WorkingPaperStatus.IN_REVIEW] }, preparedById: { not: user.id } },
          ...papel,
        })
      : [],
    prisma.workingPaper.findMany({
      where: { audit: abiertas, status: { in: [WorkingPaperStatus.IN_PROGRESS, WorkingPaperStatus.DRAFT] }, preparedById: user.id }, ...papel,
    }),
    gerente
      ? prisma.finding.findMany({
          where: { audit: visibles, OR: [{ status: FindingStatus.IN_REVIEW }, { status: FindingStatus.APPROVED, responsibleId: null }] },
          select: { id: true, title: true, status: true, audit: encargo }, take: MAXIMO,
        })
      : [],
    prisma.findingAction.findMany({
      where: {
        ...overdueActionWhere(user.organizationId, visibles, now),
        ...(gerente ? {} : { responsibleId: user.id }),
      },
      select: { id: true, description: true, finding: { select: { id: true, title: true } } }, take: MAXIMO,
    }),
    prisma.pbcItem.findMany({
      where: {
        package: { audit: abiertas, ...(gerente && auditId ? {} : { createdById: user.id }) },
        OR: [
          { status: PbcItemStatus.SUBMITTED },
          { status: { in: [PbcItemStatus.PENDING, PbcItemStatus.REJECTED, PbcItemStatus.OVERDUE] }, dueDate: { lt: corte } },
        ],
      },
      select: { status: true, package: { select: { id: true, title: true } } }, take: 500,
    }),
  ]);

  const items: Pending[] = [];
  const nombre = (p: { code: string; title: string }) => `${p.code} ${p.title}`;
  for (const a of auditorias) {
    const fallo = a.scaffoldStatus === ScaffoldStatus.FAILED;
    items.push({
      key: `audit-${a.id}`, urgency: 1, detail: a.title, href: `/dashboard/audits/${a.id}`,
      title: fallo ? 'El expediente no se armó completo' : 'El encargo no tiene equipo asignado',
    });
  }
  for (const p of observados) {
    items.push({ key: `wp-${p.id}`, urgency: 1, title: `Corrige el papel observado ${nombre(p)}`, detail: p.audit.title, href: `/dashboard/working-papers/${p.id}` });
  }
  for (const p of porRevisar) {
    items.push({ key: `wp-${p.id}`, urgency: 2, title: `Revisa el papel ${nombre(p)}`, detail: p.audit.title, href: `/dashboard/working-papers/${p.id}` });
  }
  for (const h of hallazgos) {
    const revision = h.status === FindingStatus.IN_REVIEW;
    items.push({
      key: `finding-${h.id}`, urgency: 2, detail: h.audit.title, href: `/dashboard/findings/${h.id}`,
      title: revision ? `Revisa el hallazgo «${h.title}»` : `Asigna responsable a «${h.title}»`,
    });
  }
  for (const a of acciones) {
    items.push({ key: `action-${a.id}`, urgency: 1, title: `Acción vencida: ${a.description}`, detail: a.finding.title, href: `/dashboard/findings/${a.finding.id}` });
  }

  const solicitudes = new Map<string, { title: string; entregados: number; vencidos: number }>();
  for (const d of documentos) {
    const s = solicitudes.get(d.package.id) ?? { title: d.package.title, entregados: 0, vencidos: 0 };
    if (d.status === PbcItemStatus.SUBMITTED) s.entregados++;
    else s.vencidos++;
    solicitudes.set(d.package.id, s);
  }
  for (const [id, s] of solicitudes) {
    const href = `/dashboard/pbc/${id}`;
    if (s.entregados) items.push({ key: `pbc-in-${id}`, urgency: 2, title: `Documentos del cliente por revisar: ${s.entregados}`, detail: s.title, href });
    if (s.vencidos) items.push({ key: `pbc-late-${id}`, urgency: 1, title: `Documentos que el cliente no ha entregado a tiempo: ${s.vencidos}`, detail: s.title, href });
  }
  for (const p of enCurso) {
    items.push({ key: `wp-${p.id}`, urgency: 3, title: `Continúa el papel ${nombre(p)}`, detail: p.audit.title, href: `/dashboard/working-papers/${p.id}` });
  }

  // El avance del encargo: papeles aprobados entre todos sus papeles.
  let progress: { done: number; total: number } | undefined;
  if (auditId) {
    const where = { audit: visibles };
    const [total, done] = await Promise.all([
      prisma.workingPaper.count({ where }),
      prisma.workingPaper.count({ where: { ...where, status: { in: PAPELES_TERMINADOS } } }),
    ]);
    progress = { total, done };
  }

  items.sort((a, b) => a.urgency - b.urgency);
  // Orden fijo (encargo y código) para revisar en cadena: que aprobar uno no revuelva los demás.
  const reviews = porRevisar
    .map((p) => ({ id: p.id, code: p.code, title: p.title, auditId: p.audit.id, auditTitle: p.audit.title }))
    .sort((a, b) => a.auditTitle.localeCompare(b.auditTitle, 'es') || a.auditId.localeCompare(b.auditId) || a.code.localeCompare(b.code, 'es', { numeric: true }));
  return { total: items.length, items: items.slice(0, MAXIMO), reviews, ...(progress && { progress }) };
}
