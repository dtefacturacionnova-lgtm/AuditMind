import { FeeSource, FeeType, OrgAuditModality, Prisma } from '@prisma/client';
import { fromCents, toCents } from '../collections/money.util';
import { logCollection, toJson } from '../collections/collections.common';

/**
 * Lo pactado en la propuesta que debe pasar al encargo al aprobarlo (hallazgo de la revisión de Auditoría Externa):
 *  · el equipo propuesto (`Proposal.teamJson`: [{ name, role?, hours? }]) → miembros de la auditoría (AuditTeam) con sus horas presupuestadas;
 *  · el honorario (`Proposal.feeAmount`) → `EngagementFee` (de donde lo leen el devengo y la rentabilidad).
 * IVA: `Proposal.feeAmount` se traslada TAL CUAL porque es NETO (sin IVA). Evidencia: la carta NIA 210 que se genera de esa propuesta dice «Nuestros honorarios
 * profesionales ascienden a <feeAmount>, más los impuestos que correspondan» (engagement-letters.service.ts, numeral 5); `EngagementFee` es «siempre en NETO y en USD»
 * (schema.prisma) y el importar-de-la-propuesta manual (`FeesService.setFee`) ya lo copiaba igual; el IVA vive en cada factura (`ClientInvoice.taxAmount`), no en el honorario.
 * Riesgo conocido: el formulario de la propuesta solo dice «Honorarios» (ProposalTab.tsx), sin «sin IVA»; quien capture un monto con IVA lo sobrestimaría.
 * La materialidad NO se traslada (es juicio del auditor, no un pacto con el cliente).
 *
 * Reglas confirmadas con el usuario (2026-12-05):
 *  · el nombre se casa con un usuario ACTIVO de la organización, exacto sin tildes ni mayúsculas; el que no casa o es ambiguo NO se crea y se avisa (no bloquea);
 *  · todos entran como AUDITOR (el responsable ya es LEAD); el texto libre de `role` no se interpreta;
 *  · la propuesta no trae tarifa por persona: billingRateType queda COST y agreedRatePerHour vacío; solo se cargan las horas (`budgetedHours`);
 *  · el honorario se crea solo si la organización no es de auditoría interna, la propuesta está en USD con monto > 0 y no respalda ya otro honorario.
 */

export interface CarryOverNotes {
  teamCreated: number;
  /** Nombres de la propuesta sin usuario que coincida. */
  teamUnmatched: string[];
  /** Nombres de la propuesta que coinciden con más de un usuario (no se adivina). */
  teamAmbiguous: string[];
  fee: 'CREATED' | 'SKIPPED';
  /** Por qué no se creó el honorario (solo si fee = SKIPPED). */
  feeSkippedReason: string | null;
}

export const normalizeName = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

export interface TeamMatch {
  /** userId → horas presupuestadas (suma si la propuesta lista a la misma persona dos veces); null si no trae horas. */
  members: Map<string, number | null>;
  unmatched: string[];
  ambiguous: string[];
}

/** Casa los miembros de `teamJson` con los usuarios de la organización. Función pura. */
export function matchTeamMembers(teamJson: unknown, users: Array<{ id: string; name: string }>): TeamMatch {
  const byName = new Map<string, string[]>();
  for (const u of users) {
    const key = normalizeName(u.name ?? '');
    if (key) byName.set(key, [...(byName.get(key) ?? []), u.id]);
  }
  const out: TeamMatch = { members: new Map(), unmatched: [], ambiguous: [] };
  if (!Array.isArray(teamJson)) return out;
  for (const raw of teamJson) {
    const name = typeof raw?.name === 'string' ? raw.name.trim() : '';
    if (!name) continue;
    const hits = byName.get(normalizeName(name)) ?? [];
    if (hits.length === 0) { out.unmatched.push(name); continue; }
    if (hits.length > 1) { out.ambiguous.push(name); continue; }
    const hours = typeof raw.hours === 'number' && Number.isFinite(raw.hours) && raw.hours > 0 ? raw.hours : null;
    const prev = out.members.get(hits[0]);
    out.members.set(hits[0], hours === null ? (prev ?? null) : Math.round(((prev ?? 0) + hours) * 100) / 100);
  }
  return out;
}

export interface CarryOverInput {
  organizationId: string;
  auditId: string;
  engagementId: string;
  leadAuditorId: string;
  actorId: string;
  proposal: { id: string; feeAmount: Prisma.Decimal | number | string | null; feeCurrency: string; teamJson: unknown } | null | undefined;
}

/** Traslada equipo y honorario de la propuesta DENTRO de la transacción de aprobación. */
export async function carryOverProposal(tx: Prisma.TransactionClient, input: CarryOverInput): Promise<CarryOverNotes> {
  const notes: CarryOverNotes = { teamCreated: 0, teamUnmatched: [], teamAmbiguous: [], fee: 'SKIPPED', feeSkippedReason: null };
  const { proposal } = input;
  if (!proposal) {
    notes.feeSkippedReason = 'El encargo no tiene propuesta.';
    return notes;
  }

  // ── Equipo ──
  const users = await tx.user.findMany({ where: { organizationId: input.organizationId, active: true }, select: { id: true, name: true } });
  const match = matchTeamMembers(proposal.teamJson, users);
  notes.teamUnmatched = match.unmatched;
  notes.teamAmbiguous = match.ambiguous;
  for (const [userId, hours] of match.members) {
    if (userId === input.leadAuditorId) {
      // El responsable ya está como LEAD: solo se le anotan sus horas.
      if (hours !== null) await tx.auditTeam.update({ where: { auditId_userId: { auditId: input.auditId, userId } }, data: { budgetedHours: hours } });
      continue;
    }
    await tx.auditTeam.upsert({
      where: { auditId_userId: { auditId: input.auditId, userId } },
      create: { auditId: input.auditId, userId, role: 'AUDITOR', budgetedHours: hours },
      update: {},
    });
    notes.teamCreated++;
  }

  // ── Honorario ──
  const skip = (reason: string): CarryOverNotes => { notes.feeSkippedReason = reason; return notes; };
  const org = await tx.organization.findUnique({ where: { id: input.organizationId }, select: { auditModality: true } });
  if (!org || org.auditModality === OrgAuditModality.INTERNAL) return skip('La organización es de auditoría interna: no maneja honorarios.');
  if (proposal.feeAmount === null || proposal.feeAmount === undefined) return skip('La propuesta no tiene honorario.');
  if (proposal.feeCurrency !== 'USD') return skip(`La propuesta está en ${proposal.feeCurrency}: el honorario se captura a mano en USD.`);
  const cents = toCents(proposal.feeAmount);
  if (cents <= 0) return skip('El honorario de la propuesta no es mayor que cero.');
  if (await tx.engagementFee.findUnique({ where: { engagementId: input.engagementId }, select: { id: true } })) return skip('El encargo ya tiene honorario.');
  if (await tx.engagementFee.findFirst({ where: { proposalId: proposal.id }, select: { id: true } })) {
    return skip('Esa propuesta ya se usó como honorario de otro encargo: capture el honorario a mano en Cobranza.');
  }
  const fee = await tx.engagementFee.create({
    data: {
      organizationId: input.organizationId, engagementId: input.engagementId, feeType: FeeType.FIXED,
      totalAmount: fromCents(cents), source: FeeSource.PROPOSAL, proposalId: proposal.id, createdById: input.actorId,
    },
  });
  await logCollection(tx, {
    organizationId: input.organizationId, entityType: 'ENGAGEMENT_FEE', entityId: fee.id, action: 'FEE_SET', actorId: input.actorId,
    before: null, after: toJson(fee), note: 'Honorario importado de la propuesta al aprobar el encargo.',
  });
  notes.fee = 'CREATED';
  return notes;
}
