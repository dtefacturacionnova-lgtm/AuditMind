/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { PbcService, withoutPortalSecrets } from './pbc.service';
import { sha256Hex } from '../signatures/signature-crypto.util';
import { dayFromToday } from './testing/fake-pbc-db';
import { Kit, ORG, itemsOf, makeKit, otherOrgUser, pkgOf, seedPackage, user } from './testing/pbc-test-kit';

const tokenOf = (url: string) => url.split('#')[1];
const dto = { auditId: 'aud1', title: 'Estados de cuenta', assignedToEmail: 'a@b.com', dueDate: '2030-01-31' } as any;
const auditor = { ...user, role: 'AUDIT_MANAGER' } as any;
const events = (kit: Kit, id: string, type?: string) =>
  kit.db.pbcPackageEvent.filter((e) => e.packageId === id && (!type || e.type === type)).sort((a, b) => a.seq - b.seq);

describe('Portal PBC · el token no se guarda en claro', () => {
  it('crear guarda solo la huella y una copia cifrada, y NO devuelve ni una ni otra', async () => {
    const { svc, db } = makeKit();
    const created: any = await svc.create(dto, user);
    const row = db.pbcRequest[0];
    expect(row.portalTokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.portalTokenEncrypted).toMatch(/^[^.]+\.[^.]+\.[^.]+$/); // iv.tag.datos
    expect('portalToken' in row).toBe(false);
    expect(created.portalTokenHash).toBeUndefined();
    expect(created.portalTokenEncrypted).toBeUndefined();
    expect(JSON.stringify(created)).not.toContain(row.portalTokenHash);
  });

  it('la huella guardada es el sha256 del token del enlace que luego se entrega (y el token no está en la fila)', async () => {
    const { svc, db } = makeKit();
    await svc.create(dto, user);
    const { url } = await svc.getPortalLink(db.pbcRequest[0].id, user);
    const token = tokenOf(url);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(db.pbcRequest[0].portalTokenHash).toBe(sha256Hex(token));
    expect(JSON.stringify(db.pbcRequest[0])).not.toContain(token);
  });

  it('sin ENCRYPTION_KEY no se crea nada (en vez de guardar un token sin copia cifrada)', async () => {
    const { svc, db } = makeKit({ env: {} });
    await expect(svc.create(dto, user)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(db.pbcRequest).toHaveLength(0);
    expect(db.pbcItem).toHaveLength(0);
  });

  it('los listados y el detalle del auditor nunca incluyen los campos del token ni el contador de la bitácora', async () => {
    const { svc, db } = makeKit();
    await svc.create(dto, user);
    const list: any = await svc.findAllForOrg(user);
    const detail: any = await svc.findOneForAuditor(db.pbcRequest[0].id, user);
    const byAudit: any = await svc.findAllForAudit('aud1', user);
    for (const x of [list.data[0], detail, byAudit[0]]) {
      expect(x.portalTokenHash).toBeUndefined();
      expect(x.portalTokenEncrypted).toBeUndefined();
      expect(x.eventSeq).toBeUndefined();
    }
  });

  it('withoutPortalSecrets quita el token, el estado del código por correo y el contador de la bitácora, y nada más', () => {
    expect(withoutPortalSecrets({
      id: 1, title: 't', status: 'PENDING', portalTokenExpiresAt: 'vence', formatVersion: 1, clientDoneAt: null,
      portalTokenHash: 'h', portalTokenEncrypted: 'e', portalOtpHash: 'o', portalOtpExpiresAt: 'x', portalOtpAttempts: 2, portalOtpFailuresHour: 3,
      portalOtpWindowStart: 'w', portalOtpSentCount: 1, portalOtpLastSentAt: 'l', portalLockedUntil: 'u', portalLockCount: 1, eventSeq: 7,
    })).toEqual({ id: 1, title: 't', status: 'PENDING', portalTokenExpiresAt: 'vence', formatVersion: 1, clientDoneAt: null });
  });

  it('el detalle del auditor trae solo el resumen del bloqueo, nunca el estado crudo del código', async () => {
    const { svc, db } = makeKit();
    await svc.create(dto, user);
    Object.assign(db.pbcRequest[0], { portalOtpHash: 'h', portalOtpAttempts: 3, portalLockCount: 3, portalLockedUntil: new Date(Date.now() + 1000) });
    const detail: any = await svc.findOneForAuditor(db.pbcRequest[0].id, user);
    expect(detail.portalLock).toEqual({ permanent: true, until: null });
    for (const f of ['portalOtpHash', 'portalOtpAttempts', 'portalLockCount', 'portalLockedUntil']) expect(detail[f]).toBeUndefined();
  });
});

describe('Portal PBC · rotación del enlace (el acceso con token y código se prueba en pbc-portal.service.spec.ts)', () => {
  async function withLink() {
    const ctx = makeKit();
    await ctx.svc.create(dto, user);
    const id = ctx.db.pbcRequest[0].id;
    const { url } = await ctx.svc.getPortalLink(id, user);
    return { ...ctx, id, token: tokenOf(url) };
  }

  it('regenerar entrega el enlace nuevo UNA vez, cambia la huella y el equipo puede volver a copiarlo', async () => {
    const { svc, db, id, token } = await withLink();
    const before = db.pbcRequest[0].portalTokenHash;
    const r = await svc.regenerateToken(id, user);
    expect(r.portalUrl).toMatch(/^https:\/\/app\.test\/portal#[A-Za-z0-9_-]{43}$/);
    expect(db.pbcRequest[0].portalTokenHash).not.toBe(before);
    expect(db.pbcRequest[0].portalTokenHash).toBe(sha256Hex(tokenOf(r.portalUrl)));
    expect(db.pbcRequest[0].portalTokenHash).not.toBe(sha256Hex(token));
    expect((await svc.getPortalLink(id, user)).url).toBe(r.portalUrl);
  });

  it('regenerar reinicia el código, los contadores y los bloqueos, revoca las sesiones abiertas y deja evento en la bitácora', async () => {
    const { svc, db, id } = await withLink();
    Object.assign(db.pbcRequest[0], {
      portalOtpHash: 'h', portalOtpExpiresAt: new Date(), portalOtpAttempts: 4, portalOtpFailuresHour: 9, portalOtpWindowStart: new Date(),
      portalOtpSentCount: 5, portalOtpLastSentAt: new Date(), portalLockedUntil: new Date(Date.now() + 3600_000), portalLockCount: 3,
    });
    db.pbcPortalSession.push({ id: 's1', requestId: id, revokedAt: null }, { id: 's2', requestId: id, revokedAt: null }, { id: 's3', requestId: 'otra', revokedAt: null });
    await svc.regenerateToken(id, user);
    expect(db.pbcRequest[0]).toMatchObject({
      portalOtpHash: null, portalOtpExpiresAt: null, portalOtpAttempts: 0, portalOtpFailuresHour: 0, portalOtpWindowStart: null,
      portalOtpSentCount: 0, portalOtpLastSentAt: null, portalLockedUntil: null, portalLockCount: 0,
    });
    expect(db.pbcPortalSession.filter((s) => s.requestId === id).every((s) => s.revokedAt)).toBe(true);
    expect(db.pbcPortalSession.find((s) => s.requestId === 'otra')!.revokedAt).toBeNull(); // las de otra solicitud no se tocan
    expect(events({ db } as any, id, 'LINK_REGENERATED')).toHaveLength(1);
  });
});

describe('Portal PBC · el equipo auditor y su organización', () => {
  it('«copiar enlace» y «regenerar» solo funcionan con solicitudes de la propia organización', async () => {
    const { svc, db } = makeKit();
    await svc.create(dto, user);
    const id = db.pbcRequest[0].id;
    await expect(svc.getPortalLink(id, otherOrgUser)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.regenerateToken(id, otherOrgUser)).rejects.toBeInstanceOf(NotFoundException);
    expect(db.pbcRequest[0].portalTokenHash).toBeDefined();
  });

  it('una solicitud sin copia cifrada (o con una ilegible) pide regenerar, no revienta', async () => {
    const { svc, db } = makeKit();
    await svc.create(dto, user);
    const id = db.pbcRequest[0].id;
    db.pbcRequest[0].portalTokenEncrypted = null;
    await expect(svc.getPortalLink(id, user)).rejects.toBeInstanceOf(ConflictException);
    db.pbcRequest[0].portalTokenEncrypted = 'basura.basura.basura';
    await expect(svc.getPortalLink(id, user)).rejects.toBeInstanceOf(ConflictException);
  });

  it('modo investigación: fuera del equipo nadie ve la solicitud, recupera ni regenera el enlace del auditado, ni escribe', async () => {
    const kit = makeKit({ audit: { isInvestigationMode: true, team: [{ userId: 'u2' }] } });
    const { svc, db } = kit;
    const teamMember = { ...user, id: 'u2' };
    await svc.create(dto, teamMember);
    const id = db.pbcRequest[0].id;
    const before = db.pbcRequest[0].portalTokenHash;

    await expect(svc.create(dto, user)).rejects.toThrow(/modo investigación/);
    await expect(svc.findAllForAudit('aud1', user)).rejects.toThrow(/modo investigación/);
    await expect(svc.findOneForAuditor(id, user)).rejects.toThrow(/modo investigación/);
    await expect(svc.getPortalLink(id, user)).rejects.toThrow(/modo investigación/);
    await expect(svc.regenerateToken(id, user)).rejects.toThrow(/modo investigación/);
    await expect(svc.addAuditorMessage(id, user, 'hola')).rejects.toThrow(/modo investigación/);
    await expect(svc.review(id, 'ACCEPTED' as any, undefined, user)).rejects.toThrow(/modo investigación/);
    await expect(svc.getStats('aud1', user)).rejects.toThrow(/modo investigación/);
    await expect(svc.notifyClient(id, user)).rejects.toThrow(/modo investigación/);
    expect(db.pbcRequest[0].portalTokenHash).toBe(before); // el enlace del auditado sigue intacto
    expect(db.pbcMessage).toHaveLength(0);

    // El equipo y CAE sí.
    await expect(svc.getPortalLink(id, teamMember)).resolves.toMatchObject({ url: expect.stringContaining('#') });
    await expect(svc.getPortalLink(id, { ...user, role: 'CAE' })).resolves.toBeDefined();
  });

  it('con otra ENCRYPTION_KEY la copia no se puede descifrar (la BD sola no revela el enlace)', async () => {
    const kit = makeKit();
    await kit.svc.create(dto, user);
    const other = new PbcService(
      kit.prisma, { get: (k: string, d?: string) => (k === 'ENCRYPTION_KEY' ? 'otra-clave' : d) } as any, { portalUrl: (t: string) => t } as any,
      {} as any, kit.notifier, kit.items, kit.events,
    );
    await expect(other.getPortalLink(kit.db.pbcRequest[0].id, user)).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('«Avisar al cliente» con un enlace que ya no sirve', () => {
  it('no manda el correo ni dice que salió si el enlace venció o quedó bloqueado', async () => {
    const { svc, db, notifier } = makeKit();
    const a: any = await svc.create(dto, user);
    notifier.sendInvite.mockClear();
    db.pbcRequest[0].portalTokenExpiresAt = new Date(Date.now() - 1000);
    await expect(svc.notifyClient(a.id, user)).rejects.toThrow(/venció/);
    Object.assign(db.pbcRequest[0], { portalTokenExpiresAt: dayFromToday(30), portalLockCount: 99 });
    await expect(svc.notifyClient(a.id, user)).rejects.toThrow(/bloqueado/);
    expect(notifier.sendInvite).not.toHaveBeenCalled();
  });
});

describe('Portal PBC · avisos (fase F1)', () => {
  it('crear sin pedirlo NO manda la invitación; con sendInvite sí, con el token del enlace y el título de la auditoría', async () => {
    const a = makeKit();
    const r1: any = await a.svc.create(dto, user);
    expect(a.notifier.sendInvite).not.toHaveBeenCalled();
    expect(r1.inviteSent).toBe(false);

    const b = makeKit();
    const r2: any = await b.svc.create({ ...dto, sendInvite: true }, user);
    expect(b.notifier.sendInvite).toHaveBeenCalledTimes(1);
    const [req, token, auditTitle] = b.notifier.sendInvite.mock.calls[0];
    expect(req.requestedToEmail).toBe('a@b.com');
    expect(token).toMatch(/\S{20,}/);
    expect(auditTitle).toBe('Auditoría');
    expect(r2.inviteSent).toBe(true);
    expect(JSON.stringify(r2)).not.toContain(token); // el token no sale en la respuesta
  });

  it('si el correo de la invitación no sale, la solicitud se crea igual y se informa inviteSent=false', async () => {
    const { svc, notifier } = makeKit();
    notifier.sendInvite.mockResolvedValueOnce(false);
    const r: any = await svc.create({ ...dto, sendInvite: true }, user);
    expect(r.id).toBeDefined();
    expect(r.inviteSent).toBe(false);
  });

  it('los avisos al auditado nacen activados salvo que el equipo los desmarque', async () => {
    const { svc, db } = makeKit();
    await svc.create(dto, user);
    await svc.create({ ...dto, clientNoticesEnabled: false }, user);
    expect(db.pbcRequest.map((r) => r.clientNoticesEnabled)).toEqual([true, false]);
  });

  it('una respuesta del equipo avisa al auditado y deja evento; el aviso no cambia lo que devuelve', async () => {
    const { svc, db, notifier } = makeKit();
    const created: any = await svc.create(dto, user);
    const msg = await svc.addAuditorMessage(created.id, auditor, 'Falta la página 3');
    expect(msg).toMatchObject({ content: 'Falta la página 3', isAuditor: true, requestId: created.id });
    expect(msg.itemId ?? null).toBeNull(); // conversación GENERAL
    expect(notifier.notifyClient).toHaveBeenCalledWith(expect.objectContaining({ id: created.id }), 'RESPONSE');
    expect(db.pbcMessage).toHaveLength(1);
    expect(events({ db } as any, created.id, 'MESSAGE_SENT')).toHaveLength(1);
  });

  it('rechazar (ruta vieja, un ítem) avisa al auditado UNA vez; aceptar no avisa', async () => {
    const { svc, notifier, db } = makeKit();
    const a: any = await svc.create(dto, user);
    db.pbcItem.forEach((i) => { i.status = 'SUBMITTED'; });
    db.pbcRequest[0].status = 'SUBMITTED';
    await svc.review(a.id, 'REJECTED' as any, 'Falta firma', auditor);
    expect(notifier.notifyClient).toHaveBeenCalledTimes(1);
    expect(notifier.notifyClient).toHaveBeenCalledWith(expect.objectContaining({ id: a.id }), 'REJECTED');

    const b: any = await svc.create(dto, user);
    notifier.notifyClient.mockClear();
    db.pbcItem.filter((i) => i.packageId === b.id).forEach((i) => { i.status = 'SUBMITTED'; });
    await svc.review(b.id, 'ACCEPTED' as any, 'Todo en orden', auditor);
    expect(notifier.notifyClient).not.toHaveBeenCalled();
  });

  it('rechazar REABRE la solicitud sin repetir hoy una etapa de recordatorio que ya pasó', async () => {
    const { svc, db } = makeKit();
    const in2days = dayFromToday(2).toISOString().slice(0, 10); // faltan ~2 días: ya toca la etapa 2 («3 días antes»)
    const a: any = await svc.create({ ...dto, dueDate: in2days }, user);
    db.pbcItem[0].status = 'SUBMITTED';
    db.pbcRequest[0].status = 'SUBMITTED';
    await svc.review(a.id, 'REJECTED' as any, 'Falta firma', auditor);
    const row = db.pbcRequest.find((r) => r.id === a.id)!;
    expect(row.status).toBe('REJECTED');
    expect(db.pbcItem[0].rejectionReason).toBe('Falta firma');
    expect(row.reminderStage).toBe(2); // hoy ya salió el correo del rechazo; los recordatorios siguen con las etapas que vengan
    expect(row.reminderFailures).toBe(0);
  });
});

describe('F2 · crear el paquete', () => {
  it('sin items ni plantilla: UN ítem con el título, descripción y fecha del paquete, formatVersion 1, evento de creación y ancla en su fecha', async () => {
    const { svc, db } = makeKit();
    const r: any = await svc.create({ ...dto, description: 'Detalle del pedido' }, user);
    expect(db.pbcRequest[0]).toMatchObject({ formatVersion: 1, status: 'PENDING', createdById: 'u1', clientDoneAt: null });
    expect(db.pbcItem).toHaveLength(1);
    expect(db.pbcItem[0]).toMatchObject({ packageId: r.id, title: 'Estados de cuenta', description: 'Detalle del pedido', origin: 'MANUAL', status: 'PENDING', position: 0 });
    expect(db.pbcItem[0].dueDate).toEqual(new Date('2030-01-31'));
    expect(db.pbcRequest[0].reminderAnchor).toEqual(new Date('2030-01-31'));
    expect(r.items).toHaveLength(1);
    expect(r.progress).toMatchObject({ total: 1, accepted: 0, percentAccepted: 0 });
    expect(r.nextDue).toBe(new Date('2030-01-31').toISOString());
    expect(db.pbcPackageEvent.map((e) => `${e.seq}:${e.type}`)).toEqual(['1:PACKAGE_CREATED', '2:ITEM_CREATED']);
  });

  it('items: [] explícito crea un paquete VACÍO (PENDING, sin ancla); el avance es null', async () => {
    const { svc, db } = makeKit();
    const r: any = await svc.create({ ...dto, items: [] }, user);
    expect(db.pbcItem).toHaveLength(0);
    expect(r.status).toBe('PENDING');
    expect(r.progress).toMatchObject({ total: 0, percentAccepted: null });
    expect(r.nextDue).toBeNull();
  });

  it('con items: crea esos ítems limpios, con las fechas propias o la del paquete', async () => {
    const { svc, db } = makeKit();
    const r: any = await svc.create({ ...dto, items: [{ title: 'A‮', section: 'S' }, { title: 'B', dueDate: '2030-01-10', priority: 'HIGH' }] }, user);
    expect(db.pbcItem.map((i) => [i.title, i.section, i.priority, i.dueDate.toISOString().slice(0, 10)])).toEqual([
      ['A', 'S', 'MEDIUM', '2030-01-31'], ['B', null, 'HIGH', '2030-01-10'],
    ]);
    expect(r.nextDue).toBe(new Date('2030-01-10').toISOString()); // la ancla es la fecha más próxima
  });

  it('con templateId: copia los ítems de la plantilla de la organización; después los items explícitos; de otra organización → 404 y no se crea nada', async () => {
    const kit = makeKit({
      seed: {
        pbcTemplate: [{ id: 't1', organizationId: ORG, name: 'F', active: true }, { id: 't2', organizationId: 'org2', name: 'Ajena', active: true }],
        pbcTemplateItem: [{ id: 'ti1', templateId: 't1', position: 0, title: 'De plantilla', dueOffsetDays: null }, { id: 'ti2', templateId: 't2', position: 0, title: 'Ajeno' }],
      },
    });
    await kit.svc.create({ ...dto, templateId: 't1', items: [{ title: 'Extra' }] }, user);
    expect(kit.db.pbcItem.map((i) => [i.title, i.origin, i.templateItemId])).toEqual([['De plantilla', 'TEMPLATE', 'ti1'], ['Extra', 'MANUAL', null]]);
    const before = kit.db.pbcRequest.length;
    await expect(kit.svc.create({ ...dto, templateId: 't2' }, user)).rejects.toBeInstanceOf(NotFoundException);
    expect(kit.db.pbcRequest).toHaveLength(before);
  });

  it('más de 300 ítems → 422 y no se crea ni el paquete', async () => {
    const { svc, db } = makeKit();
    await expect(svc.create({ ...dto, items: Array.from({ length: 301 }, (_, i) => ({ title: `i${i}` })) }, user)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(db.pbcRequest).toHaveLength(0);
  });

  it('un ítem inválido deshace TODO (ni paquete ni eventos) y un título que queda vacío es 422', async () => {
    const { svc, db } = makeKit();
    await expect(svc.create({ ...dto, items: [{ title: 'bien' }, { title: 'x', dueDate: '2026-02-31' }] }, user)).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(svc.create({ ...dto, title: '​' }, user)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(db.pbcRequest).toHaveLength(0);
    expect(db.pbcPackageEvent).toHaveLength(0);
  });

  it('si algo falla dentro de la transacción de creación, no queda el paquete a medias', async () => {
    const kit = makeKit();
    jest.spyOn(kit.items, 'insertItems').mockRejectedValueOnce(new Error('boom'));
    await expect(kit.svc.create(dto, user)).rejects.toThrow('boom');
    expect(kit.db.pbcRequest).toHaveLength(0);
    expect(kit.db.pbcPackageEvent).toHaveLength(0);
  });
});

describe('F2 · listados, detalle y estadísticas', () => {
  it('los listados traen el avance y la próxima fecha de cada paquete, sin la lista de ítems', async () => {
    const kit = makeKit();
    seedPackage(kit, { status: 'PENDING', reminderAnchor: dayFromToday(3) }, [
      { status: 'ACCEPTED' }, { status: 'SUBMITTED' }, { status: 'PENDING', dueDate: dayFromToday(3) }, { status: 'PENDING', dueDate: dayFromToday(-2) },
    ]);
    const org: any = await kit.svc.findAllForOrg(user);
    const audit: any = await kit.svc.findAllForAudit('aud1', user);
    for (const row of [org.data[0], audit[0]]) {
      expect(row.items).toBeUndefined();
      expect(row.progress).toMatchObject({ total: 4, accepted: 1, received: 2, toReview: 1, overdue: 1, percentAccepted: 25 });
      expect(row.nextDue).toBe(dayFromToday(-2).toISOString()); // lo más atrasado, igual que en el detalle; no la fecha de los recordatorios
    }
  });

  it('un paquete de formato 0 aún sin ítems se cuenta como un ítem con el estado del paquete (no «0 de 0»)', async () => {
    const kit = makeKit();
    seedPackage(kit, { formatVersion: 0, status: 'REJECTED' });
    const org: any = await kit.svc.findAllForOrg(user);
    expect(org.data[0].progress).toMatchObject({ total: 1, awaitingClient: 1, percentAccepted: 0 });
  });

  it('el listado de la organización solo trae paquetes de la propia organización y de auditorías visibles', async () => {
    const kit = makeKit({ audit: { isInvestigationMode: true, team: [{ userId: 'u2' }] } });
    seedPackage(kit, {}, [{}]);
    seedPackage(kit, { organizationId: 'org2' }, [{}]);
    expect(((await kit.svc.findAllForOrg(user)) as any).data).toHaveLength(0); // la investigación es de otro equipo
    expect(((await kit.svc.findAllForOrg({ ...user, id: 'u2' })) as any).data).toHaveLength(1);
  });

  it('findOneForAuditor: 404 si no existe, 403 si es de otra organización (como hoy) y un paquete de formato 0 recibe su ítem al abrirlo', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { formatVersion: 0, status: 'REJECTED', rejectionReason: 'Falta firma' });
    await expect(kit.svc.findOneForAuditor('nada', user)).rejects.toBeInstanceOf(NotFoundException);
    await expect(kit.svc.findOneForAuditor(id, otherOrgUser)).rejects.toThrow(/Forbidden/);
    const d: any = await kit.svc.findOneForAuditor(id, user);
    expect(d.items).toHaveLength(1);
    expect(d.items[0]).toMatchObject({ status: 'REJECTED', rejectionCount: 1, rejectionReason: 'Falta firma', origin: 'LEGACY' });
    expect(d.status).toBe('REJECTED');
  });

  it('getStats cuenta ÍTEMS (con «no aplica») y paquetes aparte; «vencidas» por día de El Salvador, solo lo que espera al auditado', async () => {
    const kit = makeKit();
    seedPackage(kit, { status: 'PENDING' }, [
      { status: 'PENDING', dueDate: dayFromToday(-1) }, { status: 'OVERDUE', dueDate: dayFromToday(-5) }, { status: 'REJECTED', dueDate: dayFromToday(-1) },
      { status: 'PENDING', dueDate: dayFromToday(0) }, { status: 'SUBMITTED', dueDate: dayFromToday(-9) }, { status: 'NOT_APPLICABLE', dueDate: dayFromToday(-9) },
    ]);
    seedPackage(kit, { status: 'ACCEPTED' }, [{ status: 'ACCEPTED' }]);
    seedPackage(kit, { organizationId: 'org2', auditId: 'aud1', status: 'PENDING' }, [{ status: 'PENDING', dueDate: dayFromToday(-3) }]); // otra organización
    const s: any = await kit.svc.getStats('aud1', user);
    const by = Object.fromEntries(s.byStatus.map((x: any) => [x.status, x._count.id]));
    expect(by).toEqual({ PENDING: 2, OVERDUE: 1, REJECTED: 1, SUBMITTED: 1, NOT_APPLICABLE: 1, ACCEPTED: 1 });
    expect(s.overdue).toBe(3);
    expect(Object.fromEntries(s.packages.byStatus.map((x: any) => [x.status, x._count.id]))).toEqual({ PENDING: 1, ACCEPTED: 1 });
  });
});

describe('F2 · ruta vieja de revisión (compatibilidad)', () => {
  it('con VARIOS ítems responde 409 y no cambia nada', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { status: 'SUBMITTED' }, [{ status: 'SUBMITTED' }, { status: 'SUBMITTED' }]);
    await expect(kit.svc.review(id, 'ACCEPTED' as any, undefined, auditor)).rejects.toThrow(/varios ítems/);
    expect(itemsOf(kit, id).map((i) => i.status)).toEqual(['SUBMITTED', 'SUBMITTED']);
  });

  it('rechazar sin motivo es 422 (el motivo es lo que ve el auditado); un estado que no es aceptar/rechazar es 400', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { status: 'SUBMITTED' }, [{ status: 'SUBMITTED' }]);
    await expect(kit.svc.review(id, 'REJECTED' as any, undefined, auditor)).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(kit.svc.review(id, 'OVERDUE' as any, 'x', auditor)).rejects.toBeInstanceOf(BadRequestException);
    expect(itemsOf(kit, id)[0].status).toBe('SUBMITTED');
  });

  it('con UN ítem acepta, el paquete queda ACCEPTED y la respuesta es el detalle con sus ítems', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { status: 'SUBMITTED' }, [{ status: 'SUBMITTED' }]);
    const r: any = await kit.svc.review(id, 'ACCEPTED' as any, undefined, auditor);
    expect(r.status).toBe('ACCEPTED');
    expect(r.items[0].status).toBe('ACCEPTED');
    await expect(kit.svc.review(id, 'ACCEPTED' as any, undefined, otherOrgUser)).rejects.toThrow(/Forbidden/);
  });
});

describe('F2 · marcar vencidas, avisar al cliente y bitácora', () => {
  it('el botón manual usa el mismo criterio que la tarea automática: solo ítems PENDING, por día de El Salvador, solo de su organización', async () => {
    const kit = makeKit();
    const mine = seedPackage(kit, {}, [{ dueDate: dayFromToday(-1) }, { dueDate: dayFromToday(0) }, { dueDate: dayFromToday(-1), status: 'SUBMITTED' }]);
    const foreign = seedPackage(kit, { organizationId: 'org2' }, [{ dueDate: dayFromToday(-1) }]);
    expect(await kit.svc.markOverdue({ ...user, role: 'AUDIT_MANAGER' } as any)).toEqual({ updated: 1 });
    expect(itemsOf(kit, mine.id).map((i) => i.status)).toEqual(['OVERDUE', 'PENDING', 'SUBMITTED']);
    expect(itemsOf(kit, foreign.id)[0].status).toBe('PENDING');
    expect(events(kit, mine.id, 'ITEM_OVERDUE')[0]).toMatchObject({ actorKind: 'TEAM', actorUserId: 'u1' });
  });

  it('modo investigación: el botón manual no toca los paquetes de una investigación ajena', async () => {
    const kit = makeKit({ audit: { isInvestigationMode: true, team: [{ userId: 'u2' }] } });
    const p = seedPackage(kit, {}, [{ dueDate: dayFromToday(-1) }]);
    expect(await kit.svc.markOverdue({ ...user, role: 'AUDIT_MANAGER' } as any)).toEqual({ updated: 0 });
    expect(itemsOf(kit, p.id)[0].status).toBe('PENDING');
    expect(await kit.svc.markOverdue({ ...user, id: 'u2', role: 'AUDIT_MANAGER' } as any)).toEqual({ updated: 1 });
  });

  it('informa si los correos automáticos al auditado están encendidos en el servidor', () => {
    const { svc, notifier } = makeKit();
    notifier.clientNoticesEnabled.mockReturnValue(true);
    expect(svc.getNoticesStatus()).toEqual({ clientNoticesEnabled: true });
    notifier.clientNoticesEnabled.mockReturnValue(false);
    expect(svc.getNoticesStatus()).toEqual({ clientNoticesEnabled: false });
  });

  async function created(kit: Kit) {
    const r: any = await kit.svc.create(dto, user);
    return r.id as string;
  }

  it('«Avisar al cliente»: reenvía el enlace vigente con la plantilla de invitación y deja evento solo si salió', async () => {
    const kit = makeKit();
    const id = await created(kit);
    const { url } = await kit.svc.getPortalLink(id, user);
    await expect(kit.svc.notifyClient(id, user)).resolves.toEqual({ sent: true });
    const [pkg, token, auditTitle] = kit.notifier.sendInvite.mock.calls[0];
    expect(pkg.id).toBe(id);
    expect(token).toBe(tokenOf(url));
    expect(auditTitle).toBe('Auditoría');
    expect(events(kit, id, 'CLIENT_NOTIFIED')).toHaveLength(1);

    kit.notifier.sendInvite.mockResolvedValueOnce(false); // tope diario o correo caído
    await expect(kit.svc.notifyClient(id, user)).resolves.toEqual({ sent: false });
    expect(events(kit, id, 'CLIENT_NOTIFIED')).toHaveLength(1);
  });

  it('«Avisar al cliente»: 409 si nada espera al auditado o si el enlace no se puede recuperar', async () => {
    const kit = makeKit();
    const id = await created(kit);
    kit.db.pbcItem.forEach((i) => { i.status = 'SUBMITTED'; });
    await expect(kit.svc.notifyClient(id, user)).rejects.toBeInstanceOf(ConflictException);
    kit.db.pbcItem.forEach((i) => { i.status = 'PENDING'; });
    kit.db.pbcRequest[0].portalTokenEncrypted = null;
    await expect(kit.svc.notifyClient(id, user)).rejects.toThrow(/Regenerar enlace/);
    expect(kit.notifier.sendInvite).not.toHaveBeenCalled();
  });

  it('listEvents: devuelve la bitácora del paquete; el filtro por ítem de otro paquete → 404', async () => {
    const kit = makeKit();
    const id = await created(kit);
    const other = seedPackage(kit, {}, [{}]);
    const list = await kit.svc.listEvents(id, undefined, user);
    expect(list.map((e: any) => e.type)).toEqual(['ITEM_CREATED', 'PACKAGE_CREATED']);
    await expect(kit.svc.listEvents(id, other.items[0].id, user)).rejects.toBeInstanceOf(NotFoundException);
    await expect(kit.svc.listEvents(other.id, undefined, otherOrgUser)).rejects.toBeInstanceOf(NotFoundException);
    expect(pkgOf(kit, id).eventSeq).toBe(2);
  });
});
