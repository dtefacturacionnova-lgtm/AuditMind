/* eslint-disable @typescript-eslint/no-explicit-any */
import { ConflictException, NotFoundException, UnauthorizedException, UnprocessableEntityException } from '@nestjs/common';
import { PORTAL_ITEM_SELECT, PORTAL_SELECT } from './pbc-portal.service';
import { PORTAL_FILE_SELECT } from './pbc-files.service';
import { INFO, makePortalKit } from './testing/pbc-portal-kit';
import { dayFromToday } from './testing/fake-pbc-db';

/**
 * Portal PBC · lo que el auditado hace con los REQUERIMIENTOS de su paquete (docs/requerimientos-f2-diseno.md §5.1, §5.2 y §6.4; paso P5): ver, subir,
 * entregar, «Terminé este paquete», mensajes y las rutas de compatibilidad. El `PbcPortalService` y el `PbcFilesService` REALES sobre la base falsa en memoria
 * del kit (transacciones en fila, deshechas si algo lanza); la concurrencia contra Postgres: pbc-portal-items.integration.spec.ts.
 */
const CLIENT = 'c@cliente.com';

function setup(over: Record<string, any> = {}, items: Array<Record<string, any>> = [{ id: 'it1', title: 'Estados de cuenta' }]) {
  const k = makePortalKit();
  const o = k.openPackage(over, items);
  const api = {
    get: () => k.portal.getRequest(o.token, o.sessionToken) as Promise<any>,
    upload: (itemId: string, name = 'estados.pdf', bytes = 500) => k.portal.uploadItemFile(o.token, o.sessionToken, itemId, k.pdf(name, bytes), INFO),
    uploadGeneral: (name = 'general.pdf') => k.portal.uploadFile(o.token, o.sessionToken, k.pdf(name, 500), INFO),
    deliver: (itemId: string, note?: string) => k.portal.deliver(o.token, o.sessionToken, itemId, note, INFO),
    done: (note?: string) => k.portal.done(o.token, o.sessionToken, note, INFO),
    submit: (notes?: string) => k.portal.submit(o.token, o.sessionToken, notes, INFO),
    message: (content: string, fileIds?: string[]) => k.portal.addMessage(o.token, o.sessionToken, content, fileIds, INFO),
    itemMessage: (itemId: string, content: string, fileIds?: string[]) => k.portal.addItemMessage(o.token, o.sessionToken, itemId, content, fileIds, INFO),
    remove: (fileId: string) => k.portal.removeFile(o.token, o.sessionToken, fileId, INFO),
  };
  const item = (id: string) => k.db.pbcItem.find((i) => i.id === id)!;
  const pkg = () => k.db.pbcRequest.find((p) => p.id === o.id)!;
  const file = (id: string) => k.db.pbcFile.find((f) => f.id === id)!;
  const events = (type?: string) => k.eventsOf(o.id).filter((e) => !type || e.type === type);
  const team = (kind: string) => k.notifier.notifyTeam.mock.calls.filter((c: any[]) => c[1] === kind);
  return { k, o, ...api, item, pkg, file, events, team };
}
type Setup = ReturnType<typeof setup>;

describe('Portal PBC · ver el paquete', () => {
  it('trae los requerimientos con su estado, los archivos y mensajes por requerimiento, el avance y TODOS los campos de antes (una página vieja sigue pintando)', async () => {
    const h = setup({ clientDoneAt: null }, [{ id: 'a', title: 'Balance', status: 'SUBMITTED' }, { id: 'b', title: 'Mayor', status: 'PENDING' }, { id: 'c', title: 'Cartera', status: 'ACCEPTED' }]);
    h.k.db.pbcFile.push({ id: 'fa', requestId: h.o.id, itemId: 'a', round: 0, originalName: 'balance.pdf', sizeBytes: 10, messageId: null, submitted: true, createdAt: new Date() });
    h.k.db.pbcFile.push({ id: 'fg', requestId: h.o.id, itemId: null, round: 0, originalName: 'general.pdf', sizeBytes: 10, messageId: null, submitted: false, createdAt: new Date() });
    h.k.db.pbcMessage.push({ id: 'm1', requestId: h.o.id, itemId: 'a', senderEmail: CLIENT, senderName: 'Cli', isAuditor: false, content: 'va el balance', createdAt: new Date() });
    h.k.db.pbcMessage.push({ id: 'm2', requestId: h.o.id, itemId: null, senderEmail: 'a@x.com', senderName: 'Aud', isAuditor: true, content: 'hola', createdAt: new Date() });

    const res = await h.get();
    expect(res.items.map((i: any) => [i.id, i.status])).toEqual([['a', 'SUBMITTED'], ['b', 'PENDING'], ['c', 'ACCEPTED']]);
    expect(res.files.map((f: any) => [f.id, f.itemId, f.round])).toEqual([['fa', 'a', 0], ['fg', null, 0]]);
    expect(res.messages.map((m: any) => [m.id, m.itemId])).toEqual([['m1', 'a'], ['m2', null]]);
    expect(res.progress).toMatchObject({ total: 3, accepted: 1, received: 2, toReview: 1, awaitingClient: 1, percentAccepted: 33, percentReceived: 66 });
    expect(res.clientDoneAt).toBeNull();
    for (const field of ['id', 'title', 'description', 'status', 'dueDate', 'submittedAt', 'acceptedAt', 'rejectionReason', 'requestedToName', 'fileUrls', 'portalTokenExpiresAt', 'files', 'audit', 'messages']) {
      expect(res).toHaveProperty(field);
    }
    expect(res.audit).toEqual({ title: 'Auditoría' });
  });

  it('LISTA BLANCA: ni el requerimiento ni el paquete ni los archivos ni los mensajes dejan ver datos internos, huellas, rutas ni secretos del enlace', async () => {
    const h = setup({}, [{ id: 'a', status: 'REJECTED', rejectionCount: 1, rejectionReason: 'Falta la firma', reviewedById: 'u1', origin: 'TEMPLATE', templateItemId: 'tpl-secreto' }]);
    h.k.db.pbcFile.push({
      id: 'fa', requestId: h.o.id, itemId: 'a', round: 0, originalName: 'balance.pdf', sizeBytes: 10, messageId: null, submitted: true, createdAt: new Date(),
      safePath: 'pbc-requests/aud1/x/safe.pdf', quarantinePath: 'pbc-requests/aud1/x/q.pdf', originalSha256: 'o'.repeat(64), safeSha256: 's'.repeat(64), uploadedByEmail: CLIENT, ip: '1.2.3.4',
    });
    const res = await h.get();
    expect(Object.keys(res.items[0]).sort()).toEqual(Object.keys(PORTAL_ITEM_SELECT).sort());
    expect(Object.keys(res.files[0]).sort()).toEqual(Object.keys(PORTAL_FILE_SELECT).sort());
    expect(Object.keys(res).sort()).toEqual([...Object.keys(PORTAL_SELECT), 'progress'].sort());
    const text = JSON.stringify(res);
    for (const secret of [
      'reviewedById', 'createdById', 'templateItemId', 'tpl-secreto', '"origin"', 'portalTokenHash', 'portalTokenEncrypted', 'portalOtp', 'portalLock', 'eventSeq', 'organizationId',
      'requestedToEmail', CLIENT, 'safePath', 'quarantinePath', 'Sha256', '"ip"', '1.2.3.4', 'uploadedByEmail', 'reminder', 'inviteSentAt',
    ]) expect(text).not.toContain(secret);
    expect(res.items[0].rejectionReason).toBe('Falta la firma'); // lo que SÍ puede ver el auditado
  });

  it('el auditado ve SOLO los requerimientos de SU paquete', async () => {
    const h = setup({}, [{ id: 'mio', title: 'Mío' }]);
    h.k.openPackage({}, [{ id: 'ajeno', title: 'Del vecino' }]);
    h.k.db.pbcFile.push({ id: 'fx', requestId: 'otro', itemId: 'ajeno', round: 0, originalName: 'x.pdf', sizeBytes: 1, messageId: null, submitted: false, createdAt: new Date() });
    const res = await h.get();
    expect(res.items.map((i: any) => i.id)).toEqual(['mio']);
    expect(res.files).toHaveLength(0);
    expect(JSON.stringify(res)).not.toContain('Del vecino');
  });

  it('con la sesión de OTRO paquete responde 401 aunque el token sea válido', async () => {
    const h = setup();
    const other = h.k.openPackage({}, [{ id: 'x' }]);
    await expect(h.k.portal.getRequest(h.o.token, other.sessionToken)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('un paquete anterior a F2 (formato 0) sin ítems recibe su ítem único al leerlo, con su estado y sus archivos, sin duplicarlo en la segunda lectura', async () => {
    const h = setup({ formatVersion: 0, status: 'REJECTED', title: 'Estados de cuenta 2025', description: 'Envíe los estados', rejectionReason: 'Falta la firma', submittedAt: new Date() }, []);
    h.k.db.pbcFile.push({ id: 'fv', requestId: h.o.id, itemId: null, round: 0, originalName: 'viejo.pdf', sizeBytes: 10, messageId: null, submitted: true, createdAt: new Date() });
    const first = await h.get();
    expect(first.items).toHaveLength(1);
    expect(first.items[0]).toMatchObject({ id: `pbci_${h.o.id}`, title: 'Estados de cuenta 2025', status: 'REJECTED', rejectionCount: 1, rejectionReason: 'Falta la firma' });
    expect(first.files[0].itemId).toBe(`pbci_${h.o.id}`);
    expect((await h.get()).items).toHaveLength(1);
    expect(h.k.db.pbcItem.filter((i) => i.packageId === h.o.id)).toHaveLength(1);
  });
});

describe('Portal PBC · subir archivos', () => {
  it('sube a UN requerimiento: la fila queda con su itemId y la ronda; el archivo no se entrega hasta «Entregar»', async () => {
    const h = setup({}, [{ id: 'a', status: 'REJECTED', rejectionCount: 2 }, { id: 'b' }]);
    const row = await h.upload('a', 'balance.pdf');
    expect(row).toMatchObject({ itemId: 'a', round: 2, submitted: false, originalName: 'balance.pdf' });
    expect(h.file(row.id)).toMatchObject({ requestId: h.o.id, itemId: 'a', uploadedByEmail: CLIENT, ip: INFO.ip });
    expect(h.item('a').status).toBe('REJECTED'); // subir NO cambia el estado
    expect(h.events('FILE_UPLOADED')).toHaveLength(1);
  });

  it('un requerimiento de OTRO paquete es 404 (el id se busca con el paquete del token): no se escanea, no se guarda nada', async () => {
    const h = setup();
    const other = h.k.openPackage({}, [{ id: 'ajeno' }]);
    await expect(h.upload('ajeno')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.upload('no-existe')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.upload('x'.repeat(65))).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.upload('')).rejects.toBeInstanceOf(NotFoundException);
    expect(h.k.attachments.acceptStandalone).not.toHaveBeenCalled();
    expect(h.k.db.pbcFile).toHaveLength(0);
    expect(other.items).toHaveLength(1);
  });

  it('un requerimiento aceptado o «no aplica», o un paquete aceptado, responde 409 ANTES de gastar el antivirus', async () => {
    for (const status of ['ACCEPTED', 'NOT_APPLICABLE']) {
      const h = setup({}, [{ id: 'a', status }, { id: 'b' }]);
      await expect(h.upload('a')).rejects.toBeInstanceOf(ConflictException);
      expect(h.k.attachments.acceptStandalone).not.toHaveBeenCalled();
    }
    const closed = setup({ status: 'ACCEPTED' }, [{ id: 'a', status: 'ACCEPTED' }]);
    await expect(closed.upload('a')).rejects.toThrow(/ya fue aceptada/);
    await expect(closed.uploadGeneral()).rejects.toThrow(/ya fue aceptada/);
  });

  it('sin archivo responde 400', async () => {
    const h = setup();
    await expect(h.k.portal.uploadItemFile(h.o.token, h.o.sessionToken, 'it1', undefined, INFO)).rejects.toMatchObject({ status: 400 });
    await expect(h.k.portal.uploadFile(h.o.token, h.o.sessionToken, undefined, INFO)).rejects.toMatchObject({ status: 400 });
  });

  it('COMPATIBILIDAD `POST files`: paquete de formato 1 → conversación general; formato 0 con UN requerimiento → ese requerimiento; formato 0 con varios → general', async () => {
    const modern = setup({}, [{ id: 'a' }]);
    expect((await modern.uploadGeneral()).itemId).toBeNull();

    const legacy = setup({ formatVersion: 0 }, [{ id: 'unico' }]);
    expect((await legacy.uploadGeneral()).itemId).toBe('unico');

    const grown = setup({ formatVersion: 0 }, [{ id: 'unico' }, { id: 'agregado' }]);
    expect((await grown.uploadGeneral()).itemId).toBeNull();

    const empty = setup({ formatVersion: 0, status: 'PENDING' }, []); // sin ítems: el autocurado le crea el suyo y la subida va a él
    expect((await empty.uploadGeneral()).itemId).toBe(`pbci_${empty.o.id}`);
  });

  it('quitar un archivo pendiente: solo de SU paquete, deja el evento FILE_REMOVED con quién y desde dónde; uno ya entregado no se quita', async () => {
    const h = setup({}, [{ id: 'a' }, { id: 'b' }]);
    const a = await h.upload('a', 'a.pdf'); const b = await h.upload('b', 'b.pdf');
    h.file(b.id).submitted = true;
    const other = setup();
    await expect(other.k.portal.removeFile(other.o.token, other.o.sessionToken, a.id, INFO)).resolves.toEqual({ removed: false }); // un id de OTRO paquete
    await expect(h.remove(b.id)).resolves.toEqual({ removed: false });
    await expect(h.remove(a.id)).resolves.toEqual({ removed: true });
    expect(h.events('FILE_REMOVED')).toHaveLength(1);
    expect(h.events('FILE_REMOVED')[0]).toMatchObject({ itemId: 'a', actorKind: 'CLIENT', actorEmail: CLIENT, ip: INFO.ip });
  });
});

describe('Portal PBC · entregar un requerimiento', () => {
  it('sus archivos pendientes pasan a la entrega, el requerimiento queda ENTREGADO con quién y cuándo, deja su evento y el equipo recibe UN aviso DELIVERY', async () => {
    const h = setup({}, [{ id: 'a' }, { id: 'b' }]);
    const f1 = await h.upload('a', 'a1.pdf'); const f2 = await h.upload('a', 'a2.pdf'); const other = await h.upload('b', 'b.pdf');
    const res = await h.deliver('a');
    expect(h.file(f1.id)).toMatchObject({ submitted: true, messageId: null, round: 0 });
    expect(h.file(f2.id).submitted).toBe(true);
    expect(h.file(other.id).submitted).toBe(false); // el de otro requerimiento no se toca
    expect(h.item('a')).toMatchObject({ status: 'SUBMITTED', submittedByEmail: CLIENT });
    expect(h.item('a').submittedAt).toBeInstanceOf(Date);
    expect(h.item('b').status).toBe('PENDING');
    expect(h.pkg().status).toBe('PENDING'); // todavía le falta «b» al auditado
    const ev = h.events('ITEM_DELIVERED');
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ itemId: 'a', actorKind: 'CLIENT', actorEmail: CLIENT, ip: INFO.ip, detail: { from: 'PENDING', files: 2, note: false, round: 0 } });
    expect(h.team('DELIVERY')).toHaveLength(1);
    expect(h.team('DELIVERY')[0][0]).toMatchObject({ id: h.o.id });
    expect((res as any).items.find((i: any) => i.id === 'a').status).toBe('SUBMITTED'); // responde la vista fresca
    expect(res.progress).toMatchObject({ received: 1, awaitingClient: 1 });
  });

  it('al entregar el último requerimiento que esperaba al auditado, el paquete pasa a ENTREGADO (derivado, en la misma transacción) con su fecha', async () => {
    const h = setup({}, [{ id: 'a' }, { id: 'b', status: 'ACCEPTED' }]);
    await h.upload('a');
    await h.deliver('a');
    expect(h.pkg().status).toBe('SUBMITTED');
    expect(h.pkg().submittedAt).toBeInstanceOf(Date);
    expect(h.pkg().reminderAnchor).toBeNull(); // nada espera ya al auditado: sin recordatorios
  });

  it('con solo una NOTA (sin archivos) también se entrega: la nota queda en el hilo del requerimiento', async () => {
    const h = setup();
    await h.deliver('it1', 'No aplica este año: ver carta del gerente');
    expect(h.item('it1').status).toBe('SUBMITTED');
    const msg = h.k.db.pbcMessage.find((m) => m.requestId === h.o.id)!;
    expect(msg).toMatchObject({ itemId: 'it1', isAuditor: false, senderEmail: CLIENT, content: '📎 Respuesta enviada: No aplica este año: ver carta del gerente' });
    expect(h.events('ITEM_DELIVERED')[0].detail).toMatchObject({ files: 0, note: true });
  });

  it('con archivos y nota, los archivos sin mensaje cuelgan del mensaje de la nota; los que ya colgaban de un mensaje del hilo siguen en el suyo', async () => {
    const h = setup();
    const a = await h.upload('it1', 'a.pdf'); const b = await h.upload('it1', 'b.pdf');
    await h.itemMessage('it1', 'Aquí va el primero', [a.id]);
    await h.deliver('it1', 'Y este es el resto');
    const hilo = h.k.db.pbcMessage.filter((m) => m.itemId === 'it1');
    expect(hilo.map((m) => m.content)).toEqual(['Aquí va el primero', '📎 Respuesta enviada: Y este es el resto']);
    expect(h.file(a.id)).toMatchObject({ messageId: hilo[0].id, submitted: true });
    expect(h.file(b.id)).toMatchObject({ messageId: hilo[1].id, submitted: true });
  });

  it('sin archivos pendientes ni nota responde 422 y NO cambia nada (ni estado, ni evento, ni aviso)', async () => {
    const h = setup();
    await expect(h.deliver('it1')).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(h.deliver('it1', '   ')).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(h.deliver('it1', '​‮')).rejects.toBeInstanceOf(UnprocessableEntityException); // solo caracteres invisibles
    expect(h.item('it1').status).toBe('PENDING');
    expect(h.events()).toHaveLength(0);
    expect(h.k.notifier.notifyTeam).not.toHaveBeenCalled();
  });

  it('un requerimiento RECHAZADO se vuelve a entregar: lo nuevo es de la ronda siguiente y el motivo anterior queda visible', async () => {
    const h = setup({ status: 'REJECTED' }, [{ id: 'a', status: 'REJECTED', rejectionCount: 1, rejectionReason: 'Falta la firma' }]);
    const f = await h.upload('a', 'corregido.pdf');
    expect(f.round).toBe(1);
    await h.deliver('a', 'Con la firma');
    expect(h.item('a')).toMatchObject({ status: 'SUBMITTED', rejectionCount: 1, rejectionReason: 'Falta la firma' });
    expect(h.file(f.id)).toMatchObject({ submitted: true, round: 1 });
    expect(h.pkg().status).toBe('SUBMITTED');
    expect(h.events('ITEM_DELIVERED')[0].detail).toMatchObject({ from: 'REJECTED', round: 1 });
  });

  it('un requerimiento VENCIDO se puede entregar (pasa de OVERDUE a entregado) y uno ya ENTREGADO admite más archivos (se agregan a la entrega)', async () => {
    const h = setup({}, [{ id: 'v', status: 'OVERDUE' }, { id: 's', status: 'SUBMITTED', submittedAt: new Date(Date.now() - 86_400_000) }]);
    await h.deliver('v', 'Disculpas por el retraso');
    expect(h.item('v').status).toBe('SUBMITTED');
    await h.upload('s', 'extra.pdf');
    await h.deliver('s');
    expect(h.item('s').status).toBe('SUBMITTED');
    expect(h.item('s').submittedAt.getTime()).toBeGreaterThan(Date.now() - 60_000); // la fecha de la ÚLTIMA entrega
    expect(h.team('DELIVERY')).toHaveLength(2);
  });

  it('sobre un requerimiento ACEPTADO o «no aplica» responde 409; sobre un paquete aceptado también; y no cambia nada', async () => {
    for (const status of ['ACCEPTED', 'NOT_APPLICABLE']) {
      const h = setup({}, [{ id: 'a', status }, { id: 'b' }]);
      await expect(h.deliver('a', 'otra vez')).rejects.toBeInstanceOf(ConflictException);
      expect(h.item('a').status).toBe(status);
      expect(h.events()).toHaveLength(0);
      expect(h.k.notifier.notifyTeam).not.toHaveBeenCalled();
    }
    const closed = setup({ status: 'ACCEPTED' }, [{ id: 'a', status: 'ACCEPTED' }]);
    await expect(closed.deliver('a', 'tarde')).rejects.toThrow(/ya fue aceptada/);
  });

  it('un requerimiento de OTRO paquete es 404 y no se toca nada de ese paquete', async () => {
    const h = setup();
    const other = h.k.openPackage({}, [{ id: 'ajeno' }]);
    await expect(h.deliver('ajeno', 'hola')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.deliver('no-existe', 'hola')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.deliver('x'.repeat(65), 'hola')).rejects.toBeInstanceOf(NotFoundException);
    expect(h.k.db.pbcItem.find((i) => i.id === 'ajeno')!.status).toBe('PENDING');
    expect(h.k.db.pbcMessage).toHaveLength(0);
    expect(h.k.eventsOf(other.id)).toHaveLength(0);
  });

  it('el texto del auditado se limpia: sin caracteres de dirección ni de control; una nota de más de 2000 caracteres se rechaza (no se trunca)', async () => {
    const h = setup();
    await expect(h.deliver('it1', 'x'.repeat(2001))).rejects.toBeInstanceOf(UnprocessableEntityException);
    await h.deliver('it1', 'doc‮gnp.exe\u0007 listo');
    expect(h.k.db.pbcMessage[0].content).toBe('📎 Respuesta enviada: docgnp.exe listo');
  });

  it('el cambio de estado se RECLAMA con count === 1: si otro lo cambió justo entonces, 409 y la transacción se deshace (archivos, nota, evento y aviso)', async () => {
    const h = setup();
    const f = await h.upload('it1');
    const real = h.k.prisma.pbcItem.updateMany;
    h.k.prisma.pbcItem.updateMany = async (args: any) => (args.data?.status === 'SUBMITTED' ? { count: 0 } : real(args));
    await expect(h.deliver('it1', 'nota')).rejects.toBeInstanceOf(ConflictException);
    h.k.prisma.pbcItem.updateMany = real;
    expect(h.file(f.id).submitted).toBe(false);
    expect(h.k.db.pbcMessage).toHaveLength(0);
    expect(h.events('ITEM_DELIVERED')).toHaveLength(0);
    expect(h.k.notifier.notifyTeam).not.toHaveBeenCalled();
    expect(h.item('it1').status).toBe('PENDING');
  });

  it('si la sesión se revoca (o el enlace se regenera) entre la autorización y el candado, la entrega se rechaza con 401 y no cambia nada', async () => {
    const h = setup();
    const f = await h.upload('it1');
    const real = h.k.prisma.pbcPortalSession.findUnique;
    h.k.prisma.pbcPortalSession.findUnique = async (args: any) => { const r = await real(args); if (args.where.tokenHash) h.o.session.revokedAt = new Date(); return r; };
    await expect(h.deliver('it1', 'nota')).rejects.toBeInstanceOf(UnauthorizedException);
    h.k.prisma.pbcPortalSession.findUnique = real;
    expect(h.file(f.id).submitted).toBe(false);
    expect(h.item('it1').status).toBe('PENDING');
    expect(h.k.notifier.notifyTeam).not.toHaveBeenCalled();
  });

  it('COMPATIBILIDAD `POST submit`: con UN requerimiento entrega ese con las notas; con varios, 409 «Actualiza la página»; sin nada que entregar, 422', async () => {
    const one = setup();
    await one.upload('it1');
    await one.submit('listo');
    expect(one.item('it1').status).toBe('SUBMITTED');
    expect(one.pkg().status).toBe('SUBMITTED');
    expect(one.team('DELIVERY')).toHaveLength(1);

    const many = setup({}, [{ id: 'a' }, { id: 'b' }]);
    await many.upload('a');
    await expect(many.submit('listo')).rejects.toThrow(/Actualiza la página/);
    await expect(many.submit('listo')).rejects.toBeInstanceOf(ConflictException);
    expect(many.item('a').status).toBe('PENDING');
    expect(many.k.notifier.notifyTeam).not.toHaveBeenCalled();

    const empty = setup();
    await expect(empty.submit()).rejects.toBeInstanceOf(UnprocessableEntityException);

    const none = setup({}, []);
    await expect(none.submit('x')).rejects.toBeInstanceOf(ConflictException); // un paquete formato 1 sin ítems: nada que entregar
  });

  it('COMPATIBILIDAD `POST submit`: la nota de la página vieja admite hasta 5000 caracteres (como antes) y más se rechaza', async () => {
    const h = setup();
    await h.submit('n'.repeat(5000));
    const h2 = setup();
    await expect(h2.submit('n'.repeat(5001))).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('COMPATIBILIDAD: un paquete anterior a F2 (formato 0) con su ítem único, tal como lo dejó la página vieja (sube y envía), se entrega', async () => {
    const h = setup({ formatVersion: 0, status: 'REJECTED', rejectionReason: 'Falta firma' }, []);
    const f = await h.uploadGeneral('corregido.pdf'); // sube con la ruta vieja: el autocurado crea el ítem y el archivo cuelga de él
    expect(f.itemId).toBe(`pbci_${h.o.id}`);
    await h.submit('Corregido');
    expect(h.item(`pbci_${h.o.id}`)).toMatchObject({ status: 'SUBMITTED', rejectionCount: 1 });
    expect(h.pkg().status).toBe('SUBMITTED');
    expect(h.file(f.id)).toMatchObject({ submitted: true, round: 1 });
  });
});

describe('Portal PBC · «Terminé este paquete»', () => {
  it('con requerimientos que aún esperan algo, la nota es OBLIGATORIA; con ella, el paquete pasa a entregado, queda su mensaje general, su evento y UN aviso CLIENT_DONE', async () => {
    const h = setup({}, [{ id: 'a' }, { id: 'b', status: 'SUBMITTED' }]);
    await expect(h.done()).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(h.done('  ​ ')).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(h.pkg().clientDoneAt).toBeNull();
    expect(h.k.notifier.notifyTeam).not.toHaveBeenCalled();

    const res = await h.done('Falta el contrato: lo firma el gerente el viernes');
    expect(h.pkg().clientDoneAt).toBeInstanceOf(Date);
    expect(h.pkg().status).toBe('SUBMITTED'); // le toca al equipo
    expect(res.clientDoneAt).toBeTruthy();
    const msg = h.k.db.pbcMessage.find((m) => m.requestId === h.o.id)!;
    expect(msg).toMatchObject({ itemId: null, isAuditor: false, senderEmail: CLIENT, content: '✅ Terminé este paquete. Falta el contrato: lo firma el gerente el viernes' });
    expect(h.events('CLIENT_DONE')).toHaveLength(1);
    expect(h.events('CLIENT_DONE')[0]).toMatchObject({ itemId: null, actorKind: 'CLIENT', actorEmail: CLIENT, ip: INFO.ip, detail: { pendingItems: 1, note: true } });
    expect(h.team('CLIENT_DONE')).toHaveLength(1);
    expect(h.team('CLIENT_DONE')[0][0]).toMatchObject({ id: h.o.id });
    expect(h.item('a').status).toBe('PENDING'); // «Terminé» no toca los requerimientos
  });

  it('sin nada pendiente (todo entregado o aceptado) no hace falta nota y no se crea mensaje', async () => {
    const h = setup({}, [{ id: 'a', status: 'SUBMITTED' }, { id: 'b', status: 'ACCEPTED' }]);
    await h.done();
    expect(h.pkg().clientDoneAt).toBeInstanceOf(Date);
    expect(h.k.db.pbcMessage).toHaveLength(0);
    expect(h.team('CLIENT_DONE')).toHaveLength(1);
  });

  it('una nota de más de 2000 caracteres se rechaza', async () => {
    const h = setup();
    await expect(h.done('x'.repeat(2001))).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('dos veces seguidas: la segunda es 409 «Ya avisaste que terminaste» y NO manda un segundo aviso; el reclamo vale también en paralelo', async () => {
    const h = setup({}, [{ id: 'a' }]);
    await h.done('Falta todo');
    await expect(h.done('otra vez')).rejects.toThrow(/Ya avisaste que terminaste/);
    expect(h.team('CLIENT_DONE')).toHaveLength(1);

    const p = setup({}, [{ id: 'a' }]);
    const rs = await Promise.allSettled([p.done('A'), p.done('B'), p.done('C')]);
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(rs.filter((r) => r.status === 'rejected').every((r: any) => r.reason instanceof ConflictException)).toBe(true);
    expect(p.team('CLIENT_DONE')).toHaveLength(1);
    expect(p.events('CLIENT_DONE')).toHaveLength(1);
    expect(p.k.db.pbcMessage).toHaveLength(1);
  });

  it('«terminé» se RECLAMA con count === 1: si otra petición ya lo marcó justo entonces, 409 y no se avisa ni se deja mensaje', async () => {
    const h = setup();
    const real = h.k.prisma.pbcRequest.updateMany;
    h.k.prisma.pbcRequest.updateMany = async (args: any) => (args.data?.clientDoneAt ? { count: 0 } : real(args));
    await expect(h.done('Falta todo')).rejects.toBeInstanceOf(ConflictException);
    h.k.prisma.pbcRequest.updateMany = real;
    expect(h.pkg().clientDoneAt).toBeNull();
    expect(h.k.db.pbcMessage).toHaveLength(0);
    expect(h.events('CLIENT_DONE')).toHaveLength(0);
    expect(h.k.notifier.notifyTeam).not.toHaveBeenCalled();
  });

  it('un paquete vacío no tiene nada que terminar (409) y uno aceptado es de solo lectura (409); en ninguno cambia nada', async () => {
    const empty = setup({}, []);
    await expect(empty.done('nada')).rejects.toThrow(/aún no tiene requerimientos/);
    const closed = setup({ status: 'ACCEPTED' }, [{ id: 'a', status: 'ACCEPTED' }]);
    await expect(closed.done()).rejects.toThrow(/ya fue aceptada/);
    for (const h of [empty, closed]) {
      expect(h.pkg().clientDoneAt).toBeNull();
      expect(h.k.notifier.notifyTeam).not.toHaveBeenCalled();
      expect(h.events()).toHaveLength(0);
    }
  });

  it('el candado vuelve a comprobar la sesión: revocada entre la autorización y el candado → 401 y «terminé» no se registra', async () => {
    const h = setup();
    const real = h.k.prisma.pbcPortalSession.findUnique;
    h.k.prisma.pbcPortalSession.findUnique = async (args: any) => { const r = await real(args); if (args.where.tokenHash) h.o.session.revokedAt = new Date(); return r; };
    await expect(h.done('nota')).rejects.toBeInstanceOf(UnauthorizedException);
    h.k.prisma.pbcPortalSession.findUnique = real;
    expect(h.pkg().clientDoneAt).toBeNull();
  });
});

describe('Portal PBC · mensajes', () => {
  it('en la conversación GENERAL: sin requerimiento, el equipo recibe UN aviso MESSAGE, queda su evento y la respuesta no trae datos de más', async () => {
    const h = setup();
    const g = await h.uploadGeneral();
    const msg: any = await h.message('Hola, una pregunta general', [g.id]);
    expect(msg).toMatchObject({ itemId: null, isAuditor: false, senderName: 'Cli', content: 'Hola, una pregunta general' });
    expect(Object.keys(msg).sort()).toEqual(['attachmentUrls', 'content', 'createdAt', 'id', 'isAuditor', 'itemId', 'senderName']);
    expect(h.file(g.id).messageId).toBe(msg.id);
    expect(h.events('MESSAGE_SENT')[0]).toMatchObject({ itemId: null, actorKind: 'CLIENT', detail: { scope: 'GENERAL', files: 1 } });
    expect(h.team('MESSAGE')).toHaveLength(1);
  });

  it('general con `fileIds`: solo archivos pendientes GENERALES; el de un requerimiento se rechaza (422) y el mensaje no queda', async () => {
    const h = setup({}, [{ id: 'a' }]);
    const f = await h.upload('a');
    await expect(h.message('con un archivo de un requerimiento', [f.id])).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(h.k.db.pbcMessage).toHaveLength(0);
    expect(h.file(f.id).messageId).toBeNull();
    expect(h.k.notifier.notifyTeam).not.toHaveBeenCalled();
  });

  it('paquete anterior a F2: el mensaje general SÍ puede llevar el archivo que la página vieja subió al ítem único', async () => {
    const h = setup({ formatVersion: 0 }, [{ id: 'unico' }]);
    const f = await h.uploadGeneral();
    expect(f.itemId).toBe('unico');
    const msg: any = await h.message('Adjunto', [f.id]);
    expect(h.file(f.id).messageId).toBe(msg.id);
  });

  it('en el hilo de UN requerimiento: queda con su itemId, cuelgan los archivos de ESE requerimiento y el de otro (o el general) se rechaza sin dejar nada', async () => {
    const h = setup({}, [{ id: 'a' }, { id: 'b' }]);
    const fa = await h.upload('a', 'a.pdf'); const fb = await h.upload('b', 'b.pdf'); const fg = await h.uploadGeneral();
    const ok: any = await h.itemMessage('a', 'Va el archivo', [fa.id]);
    expect(ok).toMatchObject({ itemId: 'a', content: 'Va el archivo' });
    expect(h.file(fa.id).messageId).toBe(ok.id);
    expect(h.file(fa.id).submitted).toBe(false); // el mensaje no entrega el requerimiento
    expect(h.item('a').status).toBe('PENDING');
    expect(h.events('MESSAGE_SENT')[0]).toMatchObject({ itemId: 'a', detail: { scope: 'ITEM', files: 1 } });
    for (const wrong of [fb.id, fg.id, 'no-existe']) {
      await expect(h.itemMessage('a', 'con un archivo equivocado', [wrong])).rejects.toBeInstanceOf(UnprocessableEntityException);
    }
    expect(h.k.db.pbcMessage).toHaveLength(1);
    expect(h.team('MESSAGE')).toHaveLength(1);
  });

  it('el requerimiento de OTRO paquete es 404 (no se crea el mensaje ni se avisa); un id demasiado largo, también', async () => {
    const h = setup();
    h.k.openPackage({}, [{ id: 'ajeno' }]);
    await expect(h.itemMessage('ajeno', 'hola')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.itemMessage('x'.repeat(65), 'hola')).rejects.toBeInstanceOf(NotFoundException);
    expect(h.k.db.pbcMessage).toHaveLength(0);
    expect(h.k.notifier.notifyTeam).not.toHaveBeenCalled();
  });

  it('el texto se limpia (sin caracteres de dirección) y un mensaje que queda vacío se rechaza', async () => {
    const h = setup();
    const msg: any = await h.message('hola‮ mundo\u0000');
    expect(msg.content).toBe('hola mundo');
    await expect(h.message('​‏')).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(h.itemMessage('it1', ' ‮ ')).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('un paquete aceptado ya no acepta mensajes (409), ni en el hilo ni en lo general, y no se avisa al equipo', async () => {
    const h = setup({ status: 'ACCEPTED' }, [{ id: 'a', status: 'ACCEPTED' }]);
    await expect(h.message('tarde')).rejects.toThrow(/ya fue aceptada/);
    await expect(h.itemMessage('a', 'tarde')).rejects.toThrow(/ya fue aceptada/);
    expect(h.k.db.pbcMessage).toHaveLength(0);
    expect(h.k.notifier.notifyTeam).not.toHaveBeenCalled();
  });

  it('si el equipo acepta el paquete justo entre la autorización y el candado, el mensaje se rechaza y no se crea nada (se vuelve a comprobar bajo el candado)', async () => {
    const h = setup();
    const f = await h.uploadGeneral();
    const real = h.k.prisma.pbcRequest.findUnique;
    h.k.prisma.pbcRequest.findUnique = async (args: any) => { const r = await real(args); if (r && args.where.id && !args.select) r.status = 'ACCEPTED'; return r; };
    await expect(h.message('tarde', [f.id])).rejects.toThrow(/ya fue aceptada/);
    h.k.prisma.pbcRequest.findUnique = real;
    expect(h.k.db.pbcMessage).toHaveLength(0);
    expect(h.file(f.id).messageId).toBeNull();
  });

  it('sin sesión (ausente, de otro paquete o revocada) responde 401 en TODAS las rutas nuevas y no toca nada', async () => {
    const h = setup();
    const other = h.k.openPackage({}, [{ id: 'z' }]);
    const calls = (s: unknown) => [
      () => h.k.portal.deliver(h.o.token, s, 'it1', 'hola', INFO), () => h.k.portal.done(h.o.token, s, 'hola', INFO),
      () => h.k.portal.addItemMessage(h.o.token, s, 'it1', 'hola', undefined, INFO), () => h.k.portal.uploadItemFile(h.o.token, s, 'it1', h.k.pdf(), INFO),
      () => h.k.portal.removeFile(h.o.token, s, 'f1', INFO), () => h.k.portal.submit(h.o.token, s, 'hola', INFO),
    ];
    for (const s of [undefined, '', 'corto', other.sessionToken]) {
      for (const run of calls(s)) await expect(run()).rejects.toBeInstanceOf(UnauthorizedException);
    }
    expect(h.item('it1').status).toBe('PENDING');
    expect(h.k.db.pbcMessage).toHaveLength(0);
    expect(h.k.db.pbcFile).toHaveLength(0);
    expect(h.k.attachments.acceptStandalone).not.toHaveBeenCalled();
  });
});

describe('Portal PBC · bitácora: el orden lo da seq', () => {
  it('subir, mensaje, entregar y terminé dejan eventos con seq 1..n consecutivos y el actor correcto', async () => {
    const h = setup({}, [{ id: 'a' }]);
    await h.upload('a'); await h.itemMessage('a', 'va'); await h.deliver('a'); await h.done();
    const evs: any[] = h.events();
    expect(evs.map((e) => e.type)).toEqual(['FILE_UPLOADED', 'MESSAGE_SENT', 'ITEM_DELIVERED', 'CLIENT_DONE']);
    expect(evs.map((e) => e.seq)).toEqual([1, 2, 3, 4]);
    expect(evs.every((e) => e.actorKind === 'CLIENT' && e.actorEmail === CLIENT)).toBe(true);
    expect(h.pkg().eventSeq).toBe(4);
  });
});

void dayFromToday;
