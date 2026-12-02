/* eslint-disable @typescript-eslint/no-explicit-any */
import { PbcNotifierService, NoticeRequest, summarizeItemStatuses } from './pbc-notifier.service';
import { encryptSecret } from '../common/utils/signing-key.util';

const KEY = 'clave-maestra-de-prueba-0123456789';
const TOKEN = 'tok-secreto-del-enlace';
const MIN = 60 * 1000;

const baseRequest = (o: Partial<NoticeRequest> = {}): NoticeRequest => ({
  id: 'p1', organizationId: 'org1', auditId: 'aud1', title: 'Estados de cuenta', createdById: 'u-creador', requestedToEmail: 'cliente@x.com', requestedToName: 'María',
  clientNoticesEnabled: true, portalTokenEncrypted: encryptSecret(TOKEN, KEY), portalTokenExpiresAt: new Date(Date.now() + 86400000), portalLockCount: 0, ...o,
});

interface Opts {
  lead?: string | null; recent?: number; emailThrows?: boolean; lastNoticeAt?: Date | null; lastRejectAt?: Date | null; invitesToday?: number;
  notificationThrows?: boolean; auditOrg?: string; statuses?: string[]; itemsThrow?: boolean;
}

function setup(env: Record<string, string> = { ENCRYPTION_KEY: KEY, PBC_CLIENT_NOTICES_ENABLED: 'true' }, opts: Opts = {}) {
  const reqUpdates: any[] = [];
  const notifications: any[] = [];
  const state: Record<string, Date | null> = { lastClientNoticeAt: opts.lastNoticeAt ?? null, lastRejectNoticeAt: opts.lastRejectAt ?? null };
  const users: Record<string, any> = {
    'u-creador': { id: 'u-creador', email: 'creador@firma.com', organizationId: 'org1', active: true },
    'u-lider': { id: 'u-lider', email: 'lider@firma.com', organizationId: 'org1', active: true },
    'u-baja': { id: 'u-baja', email: 'baja@firma.com', organizationId: 'org1', active: false },
    'u-otra': { id: 'u-otra', email: 'otra@otra.com', organizationId: 'org2', active: true },
  };
  // El candado de aviso (`pg_advisory_xact_lock`) pone las transacciones en fila: la base falsa las ejecuta de una en una, como lo hace el candado real.
  let chain: Promise<unknown> = Promise.resolve();
  const prisma: any = {
    $queryRaw: jest.fn(async () => []),
    $transaction: (fn: (tx: any) => Promise<unknown>) => { const run = chain.then(() => fn(prisma)); chain = run.catch(() => undefined); return run; },
    // Respeta el filtro: la auditoría solo se encuentra dentro de su organización.
    audit: { findFirst: async ({ where }: any) => (where.organizationId === (opts.auditOrg ?? 'org1') ? { leadAuditorId: opts.lead === undefined ? 'u-lider' : opts.lead } : null) },
    pbcRequest: {
      // Aplica el turno como lo hace la base: solo gana quien encuentra la columna vacía o anterior al corte. La columna es la que el filtro nombra.
      updateMany: async ({ where, data }: any) => {
        const col = Object.keys(where.OR[0])[0];
        const cutoff = where.OR[1][col].lt as Date;
        const free = state[col] === null || state[col]! < cutoff;
        if (free) { Object.assign(state, data); reqUpdates.push(data); }
        return { count: free ? 1 : 0 };
      },
      count: async () => opts.invitesToday ?? 0,
      update: async ({ data }: any) => { reqUpdates.push(data); return data; },
    },
    pbcItem: {
      findMany: async () => { if (opts.itemsThrow) throw new Error('BD caída'); return (opts.statuses ?? ['PENDING']).map((status) => ({ status })); },
      count: async ({ where }: any) => {
        if (opts.itemsThrow) throw new Error('BD caída');
        return (opts.statuses ?? ['PENDING']).filter((s) => where.status.in.includes(s)).length;
      },
    },
    user: {
      findMany: async ({ where }: any) => Object.values(users).filter((u) => where.id.in.includes(u.id) && u.organizationId === where.organizationId && u.active === where.active),
      findUnique: async ({ where }: any) => users[where.id] ?? null,
    },
    organization: { findUnique: async () => ({ name: 'Firma Auditora' }) },
    notification: {
      count: async ({ where }: any) => opts.recent ?? notifications.filter((n) => n.userId === where.userId && n.type === where.type && n.entityId === where.entityId && n.createdAt >= where.createdAt.gte).length,
      create: async ({ data }: any) => { if (opts.notificationThrows) throw new Error('BD caída'); notifications.push({ ...data, createdAt: new Date() }); return data; },
    },
  };
  const sendOk = { sent: true, emailId: 'e1', error: null as string | null };
  const boom = () => { if (opts.emailThrows) throw new Error('resend caído'); return sendOk; };
  const email: any = {
    portalUrl: (t: string) => `https://app.test/portal#${t}`,
    sendPbcTeamNotice: jest.fn(async () => boom()),
    sendPbcTeamDone: jest.fn(async () => boom()),
    sendPbcClientNotice: jest.fn(async () => boom()),
    sendPbcReminder: jest.fn(async () => boom()),
    sendPbcInvite: jest.fn(async () => sendOk),
  };
  const config: any = { get: (k: string, d?: string) => env[k] ?? d };
  return { svc: new PbcNotifierService(prisma, config, email), email, notifications, reqUpdates, state };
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

  it('«DELIVERY» es el mismo aviso que «SUBMITTED» (mismo tipo de campana)', async () => {
    const { svc, notifications, email } = setup();
    await svc.notifyTeam(baseRequest(), 'DELIVERY');
    expect(notifications.map((n) => n.type)).toEqual(['PBC_SUBMITTED', 'PBC_SUBMITTED']);
    expect(email.sendPbcTeamNotice.mock.calls[0][1].action).toBe('entregó requerimientos en');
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

  it('el correo de un mensaje no incluye el contenido: solo título, quién y qué hizo', async () => {
    const { svc, email } = setup();
    await svc.notifyTeam(baseRequest(), 'MESSAGE');
    const arg = email.sendPbcTeamNotice.mock.calls[0][1];
    expect(Object.keys(arg).sort()).toEqual(['action', 'panelPath', 'title', 'who']);
    expect(arg.panelPath).toBe('/dashboard/pbc/p1');
  });

  it('con un aviso reciente del mismo tipo, la campana de un mensaje se crea pero el correo no se repite', async () => {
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
    await expect(svc.notifyTeam(baseRequest(), 'CLIENT_DONE')).resolves.toBeUndefined();
  });
});

describe('Avisos PBC al equipo · entregas agrupadas por paquete (F2)', () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'], now: new Date('2026-12-01T18:00:00Z') }));
  afterEach(() => jest.useRealTimers());

  it('40 entregas seguidas = 1 campana y 1 correo por persona del equipo (no 40)', async () => {
    const { svc, email, notifications } = setup(undefined, { statuses: ['SUBMITTED', 'PENDING'] });
    for (let i = 0; i < 40; i++) await svc.notifyTeam(baseRequest(), 'DELIVERY');
    expect(notifications).toHaveLength(2); // creador + líder
    expect(email.sendPbcTeamNotice).toHaveBeenCalledTimes(2);
  });

  it('40 entregas SIMULTÁNEAS también son 1 campana y 1 correo por persona (el reclamo del turno es atómico)', async () => {
    const { svc, email, notifications } = setup();
    await Promise.all(Array.from({ length: 40 }, () => svc.notifyTeam(baseRequest(), 'SUBMITTED')));
    expect(notifications).toHaveLength(2);
    expect(email.sendPbcTeamNotice).toHaveBeenCalledTimes(2);
  });

  it('pasada la ventana de 10 minutos, la siguiente entrega avisa de nuevo; antes, no', async () => {
    const { svc, email, notifications } = setup(undefined, { lead: 'u-creador' });
    await svc.notifyTeam(baseRequest(), 'SUBMITTED');
    jest.setSystemTime(Date.now() + 9 * MIN);
    await svc.notifyTeam(baseRequest(), 'SUBMITTED');
    expect(email.sendPbcTeamNotice).toHaveBeenCalledTimes(1);
    jest.setSystemTime(Date.now() + 2 * MIN); // 11 min desde el primero
    await svc.notifyTeam(baseRequest(), 'SUBMITTED');
    expect(email.sendPbcTeamNotice).toHaveBeenCalledTimes(2);
    expect(notifications).toHaveLength(2);
  });

  it('la ventana es por paquete: otro paquete avisa aunque el primero acabe de avisar', async () => {
    const { svc, email } = setup(undefined, { lead: 'u-creador' });
    await svc.notifyTeam(baseRequest({ id: 'p1' }), 'SUBMITTED');
    await svc.notifyTeam(baseRequest({ id: 'p2' }), 'SUBMITTED');
    expect(email.sendPbcTeamNotice).toHaveBeenCalledTimes(2);
  });

  it('un mensaje y una entrega no se frenan entre sí (cada tipo tiene su ventana)', async () => {
    const { svc, email } = setup(undefined, { lead: 'u-creador' });
    await svc.notifyTeam(baseRequest(), 'MESSAGE');
    await svc.notifyTeam(baseRequest(), 'SUBMITTED');
    expect(email.sendPbcTeamNotice).toHaveBeenCalledTimes(2);
  });

  it('el correo de la entrega lleva solo números («entregados 2 de 3»), nunca títulos de ítems', async () => {
    const { svc, email } = setup(undefined, { lead: 'u-creador', statuses: ['ACCEPTED', 'SUBMITTED', 'PENDING', 'NOT_APPLICABLE'] });
    await svc.notifyTeam(baseRequest(), 'SUBMITTED');
    const arg = email.sendPbcTeamNotice.mock.calls[0][1];
    expect(arg.counts).toEqual({ total: 3, received: 2, pending: 1 });
    expect(Object.keys(arg).sort()).toEqual(['action', 'counts', 'panelPath', 'title', 'who']);
  });

  it('si no se pueden contar los ítems, el aviso sale igual (sin números)', async () => {
    const { svc, email } = setup(undefined, { lead: 'u-creador', itemsThrow: true });
    await svc.notifyTeam(baseRequest(), 'SUBMITTED');
    expect(email.sendPbcTeamNotice).toHaveBeenCalledTimes(1);
    expect(email.sendPbcTeamNotice.mock.calls[0][1].counts).toBeUndefined();
  });
});

describe('Avisos PBC al equipo · «Terminé este paquete» (F2)', () => {
  it('campana y correo SIEMPRE, con su propia plantilla y sin contenido de la nota', async () => {
    const { svc, email, notifications } = setup(undefined, { statuses: ['ACCEPTED', 'SUBMITTED', 'PENDING'] });
    await svc.notifyTeam(baseRequest(), 'CLIENT_DONE');
    expect(notifications.map((n) => n.type)).toEqual(['PBC_CLIENT_DONE', 'PBC_CLIENT_DONE']);
    expect(email.sendPbcTeamNotice).not.toHaveBeenCalled();
    expect(email.sendPbcTeamDone).toHaveBeenCalledTimes(2);
    const [to, arg] = email.sendPbcTeamDone.mock.calls[0];
    expect(['creador@firma.com', 'lider@firma.com']).toContain(to);
    expect(arg).toEqual({ title: 'Estados de cuenta', who: 'María', panelPath: '/dashboard/pbc/p1', counts: { total: 3, received: 2, pending: 1 } });
  });

  it('no lo frena un aviso reciente de entrega: es un hecho distinto y uno por ciclo', async () => {
    const { svc, email } = setup(undefined, { lead: 'u-creador' });
    await svc.notifyTeam(baseRequest(), 'SUBMITTED');
    await svc.notifyTeam(baseRequest(), 'CLIENT_DONE');
    expect(email.sendPbcTeamDone).toHaveBeenCalledTimes(1);
  });

  it('con un aviso «Terminé» reciente (p. ej. tras un rechazo y un nuevo «Terminé»), avisa otra vez', async () => {
    const { svc, email } = setup(undefined, { lead: 'u-creador', recent: 5 });
    await svc.notifyTeam(baseRequest(), 'CLIENT_DONE');
    expect(email.sendPbcTeamDone).toHaveBeenCalledTimes(1);
  });
});

describe('Avisos PBC · aislamiento y fallos', () => {
  it('una auditoría de otra organización no aporta líder (el filtro por organización se aplica de verdad)', async () => {
    const { svc, notifications } = setup(undefined, { auditOrg: 'org-ajena' });
    await svc.notifyTeam(baseRequest(), 'MESSAGE');
    expect(notifications.map((n) => n.userId)).toEqual(['u-creador']); // sin auditoría visible, solo el creador
  });

  it('un líder de otra organización no recibe nada aunque aparezca como líder', async () => {
    const { svc, notifications, email } = setup(undefined, { lead: 'u-otra' });
    await svc.notifyTeam(baseRequest(), 'SUBMITTED');
    expect(notifications.map((n) => n.userId)).toEqual(['u-creador']);
    expect(email.sendPbcTeamNotice.mock.calls.map((c: any[]) => c[0])).toEqual(['creador@firma.com']);
  });

  it('si falla la base al crear la campana, no lanza (no rompe la entrega del auditado)', async () => {
    const { svc } = setup(undefined, { notificationThrows: true });
    await expect(svc.notifyTeam(baseRequest(), 'SUBMITTED')).resolves.toBeUndefined();
    await expect(svc.notifyTeam(baseRequest(), 'CLIENT_DONE')).resolves.toBeUndefined();
  });

  it('un fallo con un usuario del equipo no impide avisar a los demás', async () => {
    const { svc, email } = setup();
    email.sendPbcTeamNotice.mockRejectedValueOnce(new Error('resend caído'));
    await svc.notifyTeam(baseRequest(), 'SUBMITTED');
    expect(email.sendPbcTeamNotice).toHaveBeenCalledTimes(2);
  });
});

describe('Avisos PBC al auditado', () => {
  it('manda «tienes una respuesta» con el enlace del paquete y sin contenido', async () => {
    const { svc, email } = setup();
    expect(await svc.notifyClient(baseRequest(), 'RESPONSE')).toBe(true);
    const [to, arg] = email.sendPbcClientNotice.mock.calls[0];
    expect(to).toBe('cliente@x.com');
    expect(arg).toMatchObject({ orgName: 'Firma Auditora', title: 'Estados de cuenta', kind: 'RESPONSE', portalUrl: `https://app.test/portal#${TOKEN}`, replyTo: 'creador@firma.com' });
  });

  it('con el interruptor general apagado, no manda nada', async () => {
    const { svc, email } = setup({ ENCRYPTION_KEY: KEY });
    expect(await svc.notifyClient(baseRequest(), 'RESPONSE')).toBe(false);
    expect(await svc.notifyClient(baseRequest(), 'REJECTED')).toBe(false);
    expect(email.sendPbcClientNotice).not.toHaveBeenCalled();
  });

  it('si el equipo excluyó el paquete, no manda nada', async () => {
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
    expect(await svc.notifyClient(baseRequest(), 'REJECTED')).toBe(false);
  });

  it('el recordatorio dice cuándo vence y marca si ya venció', async () => {
    const { svc, email } = setup();
    expect(await svc.sendReminder(baseRequest(), 3)).toBe('SENT');
    await svc.sendReminder(baseRequest(), -3);
    expect(email.sendPbcReminder.mock.calls[0][1]).toMatchObject({ when: 'vence en 3 días', overdue: false });
    expect(email.sendPbcReminder.mock.calls[1][1]).toMatchObject({ when: 'venció hace 3 días', overdue: true });
  });

  it('el recordatorio lleva cuántos requerimientos esperan (F2) y sin el dato sale como siempre', async () => {
    const { svc, email } = setup();
    await svc.sendReminder(baseRequest(), 3, 7);
    await svc.sendReminder(baseRequest(), 3);
    expect(email.sendPbcReminder.mock.calls[0][1]).toMatchObject({ pendingCount: 7 });
    expect('pendingCount' in email.sendPbcReminder.mock.calls[1][1]).toBe(false);
  });

  it('distingue «no correspondía enviar» (SKIPPED) de «debía salir y falló» (FAILED)', async () => {
    expect(await setup({ ENCRYPTION_KEY: KEY }).svc.sendReminder(baseRequest(), 3)).toBe('SKIPPED'); //                interruptor apagado
    expect(await setup().svc.sendReminder(baseRequest({ clientNoticesEnabled: false }), 3)).toBe('SKIPPED'); //        paquete excluido
    expect(await setup().svc.sendReminder(baseRequest({ portalLockCount: 99 }), 3)).toBe('SKIPPED'); //                enlace muerto
    expect(await setup(undefined, { emailThrows: true }).svc.sendReminder(baseRequest(), 3)).toBe('FAILED'); //        el correo falló
  });

  it('un segundo aviso de respuesta dentro de 10 minutos no manda otro correo; pasado ese tiempo, sí', async () => {
    const a = setup();
    expect(await a.svc.notifyClient(baseRequest(), 'RESPONSE')).toBe(true);
    expect(await a.svc.notifyClient(baseRequest(), 'RESPONSE')).toBe(false);
    expect(a.email.sendPbcClientNotice).toHaveBeenCalledTimes(1);
    // El RECHAZO tiene su propio turno: una respuesta enviada minutos antes no se lo traga (decisión 7 de F1).
    expect(await a.svc.notifyClient(baseRequest(), 'REJECTED')).toBe(true);
    expect(a.email.sendPbcClientNotice).toHaveBeenCalledTimes(2);
    expect(a.email.sendPbcClientNotice.mock.calls[1][1]).toMatchObject({ kind: 'REJECTED' });
    // Y tras el rechazo, una respuesta inmediata vuelve a esperar sus 10 minutos.
    expect(await a.svc.notifyClient(baseRequest(), 'RESPONSE')).toBe(false);
    const b = setup(undefined, { lastNoticeAt: new Date(Date.now() - 11 * MIN) });
    expect(await b.svc.notifyClient(baseRequest(), 'RESPONSE')).toBe(true);
  });

  it('no avisa «tienes una respuesta» sobre un paquete ya aceptado (el portal no deja contestar)', async () => {
    const { svc, email } = setup();
    expect(await svc.notifyClient(baseRequest({ status: 'ACCEPTED' as any }), 'RESPONSE')).toBe(false);
    expect(email.sendPbcClientNotice).not.toHaveBeenCalled();
  });

  it('la invitación tiene tope diario por organización y deja constancia de cuándo salió', async () => {
    const ok = setup(undefined, { invitesToday: 49 });
    expect(await ok.svc.sendInvite(baseRequest(), TOKEN, 'A')).toBe(true);
    expect(ok.reqUpdates.some((u) => u.inviteSentAt instanceof Date)).toBe(true);
    const capped = setup(undefined, { invitesToday: 50 });
    expect(await capped.svc.sendInvite(baseRequest(), TOKEN, 'A')).toBe(false);
    expect(capped.email.sendPbcInvite).not.toHaveBeenCalled();
  });

  it('la invitación explícita sale aunque el interruptor de avisos automáticos esté apagado', async () => {
    const { svc, email } = setup({ ENCRYPTION_KEY: KEY });
    expect(await svc.sendInvite(baseRequest(), TOKEN, 'Auditoría 2026')).toBe(true);
    expect(email.sendPbcInvite.mock.calls[0][1]).toMatchObject({ auditTitle: 'Auditoría 2026', requestCount: 1, portalUrl: `https://app.test/portal#${TOKEN}` });
  });

  it('la invitación cuenta los requerimientos que de verdad esperan al auditado (no los aceptados ni los «no aplica»)', async () => {
    const { svc, email } = setup(undefined, { statuses: ['PENDING', 'OVERDUE', 'REJECTED', 'SUBMITTED', 'ACCEPTED', 'NOT_APPLICABLE', 'PENDING'] });
    await svc.sendInvite(baseRequest(), TOKEN, 'A');
    expect(email.sendPbcInvite.mock.calls[0][1].requestCount).toBe(4);
  });

  it('si no se pueden contar, la invitación sale igual con la cantidad en 0 (el correo no promete un número)', async () => {
    const { svc, email } = setup(undefined, { itemsThrow: true });
    expect(await svc.sendInvite(baseRequest(), TOKEN, 'A')).toBe(true);
    expect(email.sendPbcInvite.mock.calls[0][1].requestCount).toBe(0);
  });
});

describe('Avisos PBC al auditado · rechazos por paquete (F2)', () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'], now: new Date('2026-12-01T18:00:00Z') }));
  afterEach(() => jest.useRealTimers());

  it('un rechazo masivo es UN correo (quien lo llama avisa una vez) y el que lo repite dentro de 10 minutos no manda otro', async () => {
    const { svc, email } = setup(undefined, { statuses: Array.from({ length: 15 }, () => 'REJECTED') });
    expect(await svc.notifyClient(baseRequest(), 'REJECTED')).toBe(true);
    expect(await svc.notifyClient(baseRequest(), 'REJECTED')).toBe(false);
    expect(email.sendPbcClientNotice).toHaveBeenCalledTimes(1);
    expect(email.sendPbcClientNotice.mock.calls[0][1]).toMatchObject({ kind: 'REJECTED', rejectedCount: 15 });
    jest.setSystemTime(Date.now() + 11 * MIN);
    expect(await svc.notifyClient(baseRequest(), 'REJECTED')).toBe(true);
    expect(email.sendPbcClientNotice).toHaveBeenCalledTimes(2);
  });

  it('dos rechazos simultáneos mandan un solo correo (el turno se reclama de forma condicional)', async () => {
    const { svc, email } = setup(undefined, { statuses: ['REJECTED'] });
    const res = await Promise.all([svc.notifyClient(baseRequest(), 'REJECTED'), svc.notifyClient(baseRequest(), 'REJECTED')]);
    expect(res.filter(Boolean)).toHaveLength(1);
    expect(email.sendPbcClientNotice).toHaveBeenCalledTimes(1);
  });

  it('una respuesta y 2 minutos después un rechazo = 2 correos (el rechazo tiene su propia columna)', async () => {
    const { svc, email, state } = setup(undefined, { statuses: ['REJECTED', 'PENDING'] });
    expect(await svc.notifyClient(baseRequest(), 'RESPONSE')).toBe(true);
    jest.setSystemTime(Date.now() + 2 * MIN);
    expect(await svc.notifyClient(baseRequest(), 'REJECTED')).toBe(true);
    expect(email.sendPbcClientNotice.mock.calls.map((c: any[]) => c[1].kind)).toEqual(['RESPONSE', 'REJECTED']);
    expect(state.lastRejectNoticeAt).toBeInstanceOf(Date);
  });

  it('un rechazo y 2 minutos después una respuesta = 1 correo (el rechazo ya avisó; la respuesta espera su turno)', async () => {
    const { svc, email } = setup(undefined, { statuses: ['REJECTED'] });
    expect(await svc.notifyClient(baseRequest(), 'REJECTED')).toBe(true);
    jest.setSystemTime(Date.now() + 2 * MIN);
    expect(await svc.notifyClient(baseRequest(), 'RESPONSE')).toBe(false);
    expect(email.sendPbcClientNotice).toHaveBeenCalledTimes(1);
  });

  it('el rechazo sale aunque una respuesta se haya enviado hace un minuto (no se frena por el turno de las respuestas)', async () => {
    const { svc, email } = setup(undefined, { lastNoticeAt: new Date(Date.now() - 1 * MIN), statuses: ['REJECTED'] });
    expect(await svc.notifyClient(baseRequest(), 'REJECTED')).toBe(true);
    expect(email.sendPbcClientNotice).toHaveBeenCalledTimes(1);
  });

  it('respeta el interruptor y la exclusión también para el rechazo (no reclama el turno si no va a enviar)', async () => {
    const off = setup({ ENCRYPTION_KEY: KEY });
    expect(await off.svc.notifyClient(baseRequest(), 'REJECTED')).toBe(false);
    expect(off.state.lastRejectNoticeAt).toBeNull();
    const excluded = setup();
    expect(await excluded.svc.notifyClient(baseRequest({ clientNoticesEnabled: false }), 'REJECTED')).toBe(false);
    expect(excluded.state.lastRejectNoticeAt).toBeNull();
  });

  it('si no se pueden contar los ítems, el rechazo sale igual (con «algunos»)', async () => {
    const { svc, email } = setup(undefined, { itemsThrow: true });
    expect(await svc.notifyClient(baseRequest(), 'REJECTED')).toBe(true);
    expect('rejectedCount' in email.sendPbcClientNotice.mock.calls[0][1]).toBe(false);
  });
});

describe('summarizeItemStatuses', () => {
  it('los «no aplica» salen del total; «recibido» = entregado + aceptado; «pendiente» = pendiente + vencido + rechazado', () => {
    expect(summarizeItemStatuses(['ACCEPTED', 'SUBMITTED', 'PENDING', 'OVERDUE', 'REJECTED', 'NOT_APPLICABLE'])).toEqual({ total: 5, received: 2, pending: 3, rejected: 1 });
  });
  it('sin nada que contar devuelve null (no se imprime «0 de 0»)', () => {
    expect(summarizeItemStatuses([])).toBeNull();
    expect(summarizeItemStatuses(['NOT_APPLICABLE'])).toBeNull();
  });
});
