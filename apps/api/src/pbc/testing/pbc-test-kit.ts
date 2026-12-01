/* eslint-disable @typescript-eslint/no-explicit-any */
import { PbcItemsService } from '../pbc-items.service';
import { PbcEventsService } from '../pbc-events.service';
import { PbcService } from '../pbc.service';
import { createFakePbcDb, dayFromToday } from './fake-pbc-db';

export const KEY = 'clave-maestra-de-prueba-0123456789';
export const ORG = 'org1';
export const AUDIT = 'aud1';
export const user = { id: 'u1', organizationId: ORG, email: 'a@x.com', name: 'Aud', role: 'AUDITOR', supabaseUserId: 's1', aiAssistantPersonality: '' } as any;
export const otherOrgUser = { ...user, id: 'u9', organizationId: 'org2' } as any;

/** Servicios reales conectados a la base falsa. `notifier` es un doble que registra las llamadas. */
export function makeKit(opts: { audit?: { isInvestigationMode: boolean; team: Array<{ userId: string }> }; env?: Record<string, string>; seed?: Record<string, any[]> } = {}) {
  const prisma = createFakePbcDb({
    audit: [{ id: AUDIT, organizationId: ORG, title: 'Auditoría', ...(opts.audit ?? {}) }],
    user: [{ id: 'u1', organizationId: ORG, name: 'Aud', email: 'a@x.com' }],
    ...(opts.seed ?? {}),
  });
  const events = new PbcEventsService(prisma);
  const notifier: any = {
    notifyClient: jest.fn().mockResolvedValue(true), notifyTeam: jest.fn(), sendInvite: jest.fn().mockResolvedValue(true),
    clientNoticesEnabled: jest.fn().mockReturnValue(true),
  };
  const items = new PbcItemsService(prisma, events, notifier);
  const env = opts.env ?? { ENCRYPTION_KEY: KEY };
  const config: any = { get: (k: string, d?: string) => env[k] ?? d };
  const email: any = { portalUrl: (t: string) => `https://app.test/portal#${t}` };
  const files: any = { readSafeCopy: jest.fn() };
  const svc = new PbcService(prisma, config, email, files, notifier, items, events);
  return { prisma, db: prisma.db as Record<string, any[]>, events, notifier, items, svc, files };
}
export type Kit = ReturnType<typeof makeKit>;

let seq = 0;
/** Paquete de formato 1 (con ítems opcionales) directo en la base falsa. */
export function seedPackage(kit: Kit, over: Record<string, any> = {}, itemSpecs: Array<Record<string, any>> = []) {
  const id = over.id ?? `pk${++seq}`;
  kit.db.pbcRequest.push({
    id, auditId: AUDIT, organizationId: ORG, title: 'Paquete', description: '', requestedToEmail: 'c@cliente.com', requestedToName: 'Cli',
    dueDate: dayFromToday(10), status: 'PENDING', formatVersion: 1, createdById: 'u1', createdAt: new Date(), updatedAt: new Date(),
    portalTokenHash: `h${id}`, portalTokenEncrypted: null, portalTokenExpiresAt: dayFromToday(60),
    fileUrls: [], portalOtpAttempts: 0, portalOtpFailuresHour: 0, portalOtpSentCount: 0, portalLockCount: 0, eventSeq: 0, reminderStage: 0, reminderFailures: 0,
    clientNoticesEnabled: true, clientDoneAt: null, reminderAnchor: null, submittedAt: null, acceptedAt: null, rejectionReason: null, ...over,
  });
  const rows = itemSpecs.map((s, i) => seedItem(kit, id, { position: i, ...s }));
  return { id, items: rows };
}

export function seedItem(kit: Kit, packageId: string, over: Record<string, any> = {}) {
  const row = {
    id: over.id ?? `it${++seq}`, packageId, position: 0, code: null, section: null, title: `Ítem ${seq}`, description: '', priority: 'MEDIUM',
    dueDate: dayFromToday(10), status: 'PENDING', origin: 'MANUAL', templateItemId: null, submittedAt: null, submittedByEmail: null, acceptedAt: null,
    reviewedAt: null, reviewedById: null, rejectionReason: null, rejectionCount: 0, notApplicableReason: null, createdById: 'u1',
    createdAt: new Date(), updatedAt: new Date(), ...over,
  };
  kit.db.pbcItem.push(row);
  return row;
}

export const itemsOf = (kit: Kit, packageId: string) => kit.db.pbcItem.filter((i) => i.packageId === packageId);
export const pkgOf = (kit: Kit, id: string) => kit.db.pbcRequest.find((p) => p.id === id)!;
