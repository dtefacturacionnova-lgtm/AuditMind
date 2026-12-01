/* eslint-disable @typescript-eslint/no-explicit-any */
import { PbcNotifierService, NoticeRequest } from './pbc-notifier.service';
import { encryptSecret } from '../common/utils/signing-key.util';

const KEY = 'clave-maestra-de-prueba-0123456789';
const TOKEN = 'tok-secreto-del-enlace';

const baseRequest = (o: Partial<NoticeRequest> = {}): NoticeRequest => ({
  id: 'p1', organizationId: 'org1', auditId: 'aud1', title: 'Estados de cuenta', createdById: 'u-creador', requestedToEmail: 'cliente@x.com', requestedToName: 'María',
  clientNoticesEnabled: true, portalTokenEncrypted: encryptSecret(TOKEN, KEY), portalTokenExpiresAt: new Date(Date.now() + 86400000), portalLockCount: 0, ...o,
});

function setup(env: Record<string, string> = { ENCRYPTION_KEY: KEY, PBC_CLIENT_NOTICES_ENABLED: 'true' }, opts: { lead?: string | null; recent?: number; emailThrows?: boolean } = {}) {
  const notifications: any[] = [];
  const users: Record<string, any> = {
    'u-creador': { id: 'u-creador', email: 'creador@firma.com', organizationId: 'org1', active: true },
    'u-lider': { id: 'u-lider', email: 'lider@firma.com', organizationId: 'org1', active: true },
    'u-baja': { id: 'u-baja', email: 'baja@firma.com', organizationId: 'org1', active: false },
    'u-otra': { id: 'u-otra', email: 'otra@otra.com', organizationId: 'org2', active: true },
  };
  const prisma: any = {
    audit: { findFirst: async () => ({ leadAuditorId: opts.lead === undefined ? 'u-lider' : opts.lead }) },
    user: {
      findMany: async ({ where }: any) => Object.values(users).filter((u) => where.id.in.includes(u.id) && u.organizationId === where.organizationId && u.active === where.active),
      findUnique: async ({ where }: any) => users[where.id] ?? null,
    },
    organization: { findUnique: async () => ({ name: 'Firma Auditora' }) },
    notification: {
      count: async () => opts.recent ?? 0,
      create: async ({ data }: any) => { notifications.push(data); return data; },
    },
  };
  const sendOk = { sent: true, emailId: 'e1', error: null as string | null };
  const email: any = {
    portalUrl: (t: string) => `https://app.test/portal#${t}`,
    sendPbcTeamNotice: jest.fn(async () => { if (opts.emailThrows) throw new Error('resend caído'); return sendOk; }),
    sendPbcClientNotice: jest.fn(async () => { if (opts.emailThrows) throw new Error('resend caído'); return sendOk; }),
    sendPbcReminder: jest.fn(async () => { if (opts.emailThrows) throw new Error('resend caído'); return sendOk; }),
    sendPbcInvite: jest.fn(async () => sendOk),
  };
  const config: any = { get: (k: string, d?: string) => env[k] ?? d };
  return { svc: new PbcNotifierService(prisma, config, email), email, notifications };
}

describe('Avisos PBC al equipo', () => {
  it('avisa al creador y al auditor líder: campana y correo, sin repetir ni incluir inactivos ni de otra organización', async () => {
    const { svc, email, notifications } = setup();
    await svc.notifyTeam(baseRequest(), 'SUBMITTED');
    expect(notifications.map((n) => n.userId).sort()).toEqual(['u-creador', 'u-lider']);
    expect(notifications[0]).toMatchObject({ organizationId: 'org1', type: 'PBC_SUBMITTED', entityType: 'pbcRequest', entityId: 'p1' });
    expect(email.sendPbcTeamNotice).toHaveBeenCalledTimes(2);
    expect(email.sendPbcTeamNotice.mock.calls.map((c: any[]) => c[0]).sort()).toEqual(['creador@firma.com', 'lider@firma.com']);
  });

  it('si el creador es también el líder, recibe un solo aviso', async () => {
    const { svc, notifications } = setup(undefined, { lead: 'u-creador' });
    await svc.notifyTeam(baseRequest(), 'MESSAGE');
    expect(notifications).toHaveLength(1);
  });

  it('no avisa a un usuario dado de baja', async () => {
    const { svc, notifications } = setup(undefined, { lead: 'u-baja' });
    await svc.notifyTeam(baseRequest(), 'MESSAGE');
    expect(notifications.map((n) => n.userId)).toEqual(['u-creador']);
  });

  it('el correo no incluye el contenido: solo título, quién y qué hizo', async () => {
    const { svc, email } = setup();
    await svc.notifyTeam(baseRequest(), 'MESSAGE');
    const arg = email.sendPbcTeamNotice.mock.calls[0][1];
    expect(Object.keys(arg).sort()).toEqual(['action', 'panelPath', 'title', 'who']);
    expect(arg.panelPath).toBe('/dashboard/pbc/p1');
  });

  it('con un aviso reciente del mismo tipo, la campana se crea pero el correo no se repite', async () => {
    const { svc, email, notifications } = setup(undefined, { recent: 1 });
    await svc.notifyTeam(baseRequest(), 'MESSAGE');
    expect(notifications).toHaveLength(2);
    expect(email.sendPbcTeamNotice).not.toHaveBeenCalled();
  });

  it('el aviso al equipo no depende del interruptor de avisos al auditado', async () => {
    const { svc, notifications } = setup({ ENCRYPTION_KEY: KEY });
    await svc.notifyTeam(baseRequest(), 'SUBMITTED');
    expect(notifications.length).toBeGreaterThan(0);
  });

  it('si el correo falla, no lanza error (no rompe la entrega del auditado)', async () => {
    const { svc } = setup(undefined, { emailThrows: true });
    await expect(svc.notifyTeam(baseRequest(), 'SUBMITTED')).resolves.toBeUndefined();
  });
});

describe('Avisos PBC al auditado', () => {
  it('manda «tienes una respuesta» con el enlace de la solicitud y sin contenido', async () => {
    const { svc, email } = setup();
    expect(await svc.notifyClient(baseRequest(), 'RESPONSE')).toBe(true);
    const [to, arg] = email.sendPbcClientNotice.mock.calls[0];
    expect(to).toBe('cliente@x.com');
    expect(arg).toMatchObject({ orgName: 'Firma Auditora', title: 'Estados de cuenta', kind: 'RESPONSE', portalUrl: `https://app.test/portal#${TOKEN}`, replyTo: 'creador@firma.com' });
  });

  it('con el interruptor general apagado, no manda nada', async () => {
    const { svc, email } = setup({ ENCRYPTION_KEY: KEY });
    expect(await svc.notifyClient(baseRequest(), 'RESPONSE')).toBe(false);
    expect(email.sendPbcClientNotice).not.toHaveBeenCalled();
  });

  it('si el equipo excluyó la solicitud, no manda nada', async () => {
    const { svc, email } = setup();
    expect(await svc.notifyClient(baseRequest({ clientNoticesEnabled: false }), 'REJECTED')).toBe(false);
    expect(email.sendPbcClientNotice).not.toHaveBeenCalled();
  });

  it('no manda un enlace muerto: vencido o bloqueado para siempre', async () => {
    const { svc, email } = setup();
    expect(await svc.notifyClient(baseRequest({ portalTokenExpiresAt: new Date(Date.now() - 1000) }), 'RESPONSE')).toBe(false);
    expect(await svc.notifyClient(baseRequest({ portalLockCount: 99 }), 'RESPONSE')).toBe(false);
    expect(await svc.notifyClient(baseRequest({ portalTokenEncrypted: null }), 'RESPONSE')).toBe(false);
    expect(email.sendPbcClientNotice).not.toHaveBeenCalled();
  });

  it('una copia cifrada con otra clave no rompe: simplemente no se manda', async () => {
    const { svc } = setup({ ENCRYPTION_KEY: 'otra-clave-distinta-0123456789ab', PBC_CLIENT_NOTICES_ENABLED: 'true' });
    expect(await svc.notifyClient(baseRequest(), 'RESPONSE')).toBe(false);
  });

  it('si el correo falla, devuelve false y no lanza', async () => {
    const { svc } = setup(undefined, { emailThrows: true });
    expect(await svc.notifyClient(baseRequest(), 'RESPONSE')).toBe(false);
  });

  it('el recordatorio dice cuándo vence y marca si ya venció', async () => {
    const { svc, email } = setup();
    await svc.sendReminder(baseRequest(), 3);
    await svc.sendReminder(baseRequest(), -3);
    expect(email.sendPbcReminder.mock.calls[0][1]).toMatchObject({ when: 'vence en 3 días', overdue: false });
    expect(email.sendPbcReminder.mock.calls[1][1]).toMatchObject({ when: 'venció hace 3 días', overdue: true });
  });

  it('la invitación explícita sale aunque el interruptor de avisos automáticos esté apagado', async () => {
    const { svc, email } = setup({ ENCRYPTION_KEY: KEY });
    expect(await svc.sendInvite(baseRequest(), TOKEN, 'Auditoría 2026')).toBe(true);
    expect(email.sendPbcInvite.mock.calls[0][1]).toMatchObject({ auditTitle: 'Auditoría 2026', requestCount: 1, portalUrl: `https://app.test/portal#${TOKEN}` });
  });
});
