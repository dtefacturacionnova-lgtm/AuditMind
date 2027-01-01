/* eslint-disable @typescript-eslint/no-explicit-any */
import { ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { PBC_MAX_ITEMS_PER_PACKAGE } from './pbc-limits';
import { cleanOrThrow, parseIsoDay } from './pbc-items.service';
import { day, dayFromToday } from './testing/fake-pbc-db';
import { Kit, ORG, itemsOf, makeKit, otherOrgUser, pkgOf, seedItem, seedPackage, user } from './testing/pbc-test-kit';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const eventsOf = (kit: Kit, id: string, type?: string) =>
  kit.db.pbcPackageEvent.filter((e) => e.packageId === id && (!type || e.type === type)).sort((a, b) => a.seq - b.seq);
const statusesOf = (kit: Kit, id: string) => itemsOf(kit, id).map((i) => i.status);

describe('texto y fechas de entrada', () => {
  it('cleanOrThrow limpia y traduce el error a 422 con el nombre del campo', () => {
    expect(cleanOrThrow('  hola‮  ', 10, 'El título')).toBe('hola');
    expect(() => cleanOrThrow('x'.repeat(11), 10, 'El título')).toThrow(UnprocessableEntityException);
    expect(() => cleanOrThrow('x'.repeat(11), 10, 'El título')).toThrow(/El título/);
    expect(() => cleanOrThrow('​  ', 10, 'El título', { required: true })).toThrow(/obligatorio/);
    expect(() => cleanOrThrow(42 as any, 10, 'El título')).toThrow(UnprocessableEntityException);
  });

  it('parseIsoDay: solo AAAA-MM-DD reales, día UTC; 31/02, texto libre y números → 422', () => {
    expect(parseIsoDay('2026-04-03', 'f')).toEqual(day('2026-04-03'));
    for (const bad of ['2026-02-31', '03/04/2026', '45000', '2026-4-3', '', 20260403, null]) {
      expect(() => parseIsoDay(bad, 'La fecha')).toThrow(UnprocessableEntityException);
    }
  });
});

describe('acceso: organización e investigación', () => {
  it('otra organización recibe 404 en TODAS las operaciones y nada cambia', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, {}, [{ status: 'SUBMITTED' }]);
    const it0 = items[0].id;
    const calls: Array<() => Promise<unknown>> = [
      () => kit.items.loadPackage(id, otherOrgUser),
      () => kit.items.addItems(id, { items: [{ title: 'x' }] } as any, otherOrgUser),
      () => kit.items.updateItem(id, it0, { title: 'x' } as any, otherOrgUser),
      () => kit.items.reorder(id, [it0], otherOrgUser),
      () => kit.items.deleteItem(id, it0, otherOrgUser),
      () => kit.items.review(id, { itemIds: [it0], decision: 'ACCEPT' }, otherOrgUser),
      () => kit.items.addItemMessage(id, it0, otherOrgUser, 'hola'),
      () => kit.items.applyTemplate(id, 't1', otherOrgUser),
      () => kit.items.updatePackage(id, { title: 'x' } as any, otherOrgUser),
      () => kit.svc.listEvents(id, undefined, otherOrgUser),
      () => kit.svc.notifyClient(id, otherOrgUser),
    ];
    for (const c of calls) await expect(c()).rejects.toBeInstanceOf(NotFoundException);
    expect(itemsOf(kit, id)).toHaveLength(1);
    expect(kit.db.pbcPackageEvent).toHaveLength(0);
  });

  it('modo investigación: fuera del equipo nadie lee ni cambia ítems (403); el equipo y CAE sí', async () => {
    const kit = makeKit({ audit: { isInvestigationMode: true, team: [{ userId: 'u2' }] } });
    const { id, items } = seedPackage(kit, {}, [{ status: 'SUBMITTED' }]);
    const it0 = items[0].id;
    for (const c of [
      () => kit.items.addItems(id, { items: [{ title: 'x' }] } as any, user),
      () => kit.items.review(id, { itemIds: [it0], decision: 'ACCEPT' }, user),
      () => kit.items.deleteItem(id, it0, user),
      () => kit.items.reorder(id, [it0], user),
      () => kit.items.updateItem(id, it0, { priority: 'HIGH' } as any, user),
      () => kit.items.addItemMessage(id, it0, user, 'hola'),
      () => kit.svc.listEvents(id, undefined, user),
    ]) await expect(c()).rejects.toThrow(/modo investigación/);
    expect(statusesOf(kit, id)).toEqual(['SUBMITTED']);

    const member = { ...user, id: 'u2' };
    await expect(kit.items.review(id, { itemIds: [it0], decision: 'ACCEPT' }, member)).resolves.toBeDefined();
    await expect(kit.items.loadPackage(id, { ...user, role: 'CAE' })).resolves.toBeDefined();
  });

  it('un ítem de OTRO paquete de la misma organización → 404 (el ítem se carga siempre con {id, packageId})', async () => {
    const kit = makeKit();
    const a = seedPackage(kit, {}, [{ status: 'SUBMITTED' }]);
    const b = seedPackage(kit, {}, [{ status: 'SUBMITTED' }]);
    const foreign = b.items[0].id;
    await expect(kit.items.updateItem(a.id, foreign, { priority: 'HIGH' } as any, user)).rejects.toBeInstanceOf(NotFoundException);
    await expect(kit.items.deleteItem(a.id, foreign, user)).rejects.toBeInstanceOf(NotFoundException);
    await expect(kit.items.addItemMessage(a.id, foreign, user, 'hola')).rejects.toBeInstanceOf(NotFoundException);
    await expect(kit.items.review(a.id, { itemIds: [foreign], decision: 'ACCEPT' }, user)).rejects.toBeInstanceOf(NotFoundException);
    await expect(kit.items.review(a.id, { itemIds: [a.items[0].id, foreign], decision: 'ACCEPT' }, user)).rejects.toBeInstanceOf(NotFoundException);
    await expect(kit.svc.listEvents(a.id, foreign, user)).rejects.toBeInstanceOf(NotFoundException);
    expect(statusesOf(kit, b.id)).toEqual(['SUBMITTED']);
    expect(statusesOf(kit, a.id)).toEqual(['SUBMITTED']); // la lista con un id ajeno no aceptó el propio: todo o nada
  });
});

describe('addItems', () => {
  it('agrega al final con posiciones consecutivas, limpia los textos, usa la fecha del paquete y registra un evento por ítem', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { dueDate: day('2030-03-15') }, [{ title: 'Existente', position: 4 }]);
    const r = await kit.items.addItems(id, {
      items: [{ title: ' Balance‮ ', section: 'Contabilidad', code: 'A-1' }, { title: 'Mayor', description: 'Todo el año', priority: 'HIGH', dueDate: '2030-04-01' }],
    }, user);
    expect(r.created).toBe(2);
    expect(r.items[0]).toMatchObject({ title: 'Balance', section: 'Contabilidad', code: 'A-1', position: 5, status: 'PENDING', origin: 'MANUAL', priority: 'MEDIUM' });
    expect(r.items[0].dueDate).toBe(day('2030-03-15').toISOString());
    expect(r.items[1]).toMatchObject({ title: 'Mayor', position: 6, priority: 'HIGH', fileCount: 0, messageCount: 0 });
    expect(r.items[1].dueDate).toBe(day('2030-04-01').toISOString());
    const ev = eventsOf(kit, id, 'ITEM_CREATED');
    expect(ev).toHaveLength(2);
    expect(ev.map((e) => e.seq)).toEqual([1, 2]);
    expect(ev[0].actorKind).toBe('TEAM');
  });

  it('origin IMPORT queda marcado en cada ítem', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit);
    await kit.items.addItems(id, { items: [{ title: 'De Excel' }], origin: 'IMPORT' }, user);
    expect(itemsOf(kit, id)[0].origin).toBe('IMPORT');
  });

  it('topa en 300 ítems por paquete (422) y no inserta nada', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, {}, Array.from({ length: 298 }, (_, i) => ({ title: `i${i}`, position: i })));
    await expect(kit.items.addItems(id, { items: [{ title: 'a' }, { title: 'b' }, { title: 'c' }] }, user)).rejects.toThrow(UnprocessableEntityException);
    expect(itemsOf(kit, id)).toHaveLength(298);
    await expect(kit.items.addItems(id, { items: [{ title: 'a' }, { title: 'b' }] }, user)).resolves.toMatchObject({ created: 2 });
    expect(itemsOf(kit, id)).toHaveLength(PBC_MAX_ITEMS_PER_PACKAGE);
  });

  it('el servicio vuelve a validar: título vacío tras limpiar, prioridad inventada, fecha imposible → 422 y nada se guarda', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit);
    for (const bad of [{ title: '​‮' }, { title: 'x', priority: 'URGENTE' }, { title: 'x', dueDate: '2026-02-31' }, { title: 'x'.repeat(301) }, { title: 'x', section: 's'.repeat(121) }]) {
      await expect(kit.items.addItems(id, { items: [{ title: 'bueno' }, bad as any] }, user)).rejects.toBeInstanceOf(UnprocessableEntityException);
    }
    expect(itemsOf(kit, id)).toHaveLength(0);
  });

  it('un paquete ACCEPTED vuelve a PENDING, pierde acceptedAt y «Terminé»; la ancla queda en la fecha del ítem nuevo', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { status: 'ACCEPTED', acceptedAt: new Date(), clientDoneAt: new Date() }, [{ status: 'ACCEPTED' }]);
    await kit.items.addItems(id, { items: [{ title: 'Faltaba esto', dueDate: iso(dayFromToday(6)) }] }, user);
    expect(pkgOf(kit, id)).toMatchObject({ status: 'PENDING', acceptedAt: null, clientDoneAt: null });
    expect(pkgOf(kit, id).reminderAnchor).toEqual(dayFromToday(6));
  });

  it('si el auditado había dicho «Terminé» con pendientes, agregar ítems lo devuelve a esperar al auditado', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { status: 'SUBMITTED', clientDoneAt: new Date() }, [{ status: 'PENDING' }]);
    await kit.items.addItems(id, { items: [{ title: 'Otro' }] }, user);
    expect(pkgOf(kit, id)).toMatchObject({ status: 'PENDING', clientDoneAt: null });
  });
});

describe('applyTemplate', () => {
  function withTemplate(over: Record<string, any> = {}, tItems: Array<Record<string, any>> = []) {
    const kit = makeKit({
      seed: {
        pbcTemplate: [{ id: 't1', organizationId: ORG, name: 'Fiscal', active: true, createdById: 'u1', ...over }],
        pbcTemplateItem: tItems.map((x, i) => ({ id: `ti${i}`, templateId: 't1', position: i, title: `P${i}`, ...x })),
      },
    });
    return kit;
  }

  it('copia los ítems con origen TEMPLATE, su templateItemId, fecha = paquete + plazo, sin ir antes de hoy, a continuación de los existentes', async () => {
    const kit = withTemplate({}, [
      { title: 'Balance', section: 'Contabilidad', code: 'C1', priority: 'HIGH', description: 'Auditado', dueOffsetDays: -3 },
      { title: 'Mayor', dueOffsetDays: null },
      { title: 'Muy antiguo', dueOffsetDays: -365 },
    ]);
    const { id } = seedPackage(kit, { dueDate: dayFromToday(20) }, [{ title: 'Previo', position: 0 }]);
    const r = await kit.items.applyTemplate(id, 't1', user);
    expect(r).toEqual({ created: 3 });
    const rows = itemsOf(kit, id).filter((i) => i.origin === 'TEMPLATE').sort((a, b) => a.position - b.position);
    expect(rows.map((i) => i.title)).toEqual(['Balance', 'Mayor', 'Muy antiguo']);
    expect(rows.map((i) => i.position)).toEqual([1, 2, 3]);
    expect(rows[0]).toMatchObject({ section: 'Contabilidad', code: 'C1', priority: 'HIGH', description: 'Auditado', templateItemId: 'ti0' });
    expect(rows[0].dueDate).toEqual(dayFromToday(17));
    expect(rows[1].dueDate).toEqual(dayFromToday(20));
    expect(rows[2].dueDate).toEqual(dayFromToday(0)); // recortado a hoy
  });

  it('una plantilla de OTRA organización o inactiva → 404; no se copia nada', async () => {
    const kit = withTemplate({ organizationId: 'org2' }, [{ title: 'X' }]);
    const { id } = seedPackage(kit);
    await expect(kit.items.applyTemplate(id, 't1', user)).rejects.toThrow(/Plantilla no encontrada/);
    kit.db.pbcTemplate[0].organizationId = ORG;
    kit.db.pbcTemplate[0].active = false;
    await expect(kit.items.applyTemplate(id, 't1', user)).rejects.toBeInstanceOf(NotFoundException);
    await expect(kit.items.applyTemplate(id, 'no-existe', user)).rejects.toBeInstanceOf(NotFoundException);
    expect(itemsOf(kit, id)).toHaveLength(0);
  });

  it('respeta el tope de 300 ítems (422) y es una COPIA: editar la plantilla después no cambia el paquete', async () => {
    const kit = withTemplate({}, [{ title: 'A' }, { title: 'B' }]);
    const full = seedPackage(kit, {}, Array.from({ length: 299 }, (_, i) => ({ position: i })));
    await expect(kit.items.applyTemplate(full.id, 't1', user)).rejects.toBeInstanceOf(UnprocessableEntityException);
    const { id } = seedPackage(kit);
    await kit.items.applyTemplate(id, 't1', user);
    kit.db.pbcTemplateItem[0].title = 'Cambiado';
    expect(itemsOf(kit, id).map((i) => i.title).sort()).toEqual(['A', 'B']);
  });

  it('una plantilla sin ítems no crea nada ni rompe', async () => {
    const kit = withTemplate();
    const { id } = seedPackage(kit);
    expect(await kit.items.applyTemplate(id, 't1', user)).toEqual({ created: 0 });
  });
});

describe('updateItem', () => {
  it('antes de la primera entrega se edita el contenido; deja evento con lo que cambió y limpia los textos', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, {}, [{ title: 'Viejo', section: 'S', code: 'C' }]);
    const v = await kit.items.updateItem(id, items[0].id, { title: ' Nuevo​ ', description: 'Detalle', section: '', code: 'Z', priority: 'LOW' }, user);
    expect(v).toMatchObject({ title: 'Nuevo', description: 'Detalle', section: null, code: 'Z', priority: 'LOW' });
    const [e] = eventsOf(kit, id, 'ITEM_UPDATED');
    expect(e.itemId).toBe(items[0].id);
    expect(Object.keys(e.detail.changes).sort()).toEqual(['code', 'description', 'priority', 'section', 'title']);
  });

  it('un ítem entregado: no se reescribe lo pedido (409) pero la fecha y la prioridad sí; reenviar el MISMO texto no es un cambio', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, {}, [{ title: 'Entregado', status: 'SUBMITTED' }]);
    await expect(kit.items.updateItem(id, items[0].id, { title: 'Otro título' }, user)).rejects.toBeInstanceOf(ConflictException);
    await expect(kit.items.updateItem(id, items[0].id, { description: 'nueva' }, user)).rejects.toBeInstanceOf(ConflictException);
    await expect(kit.items.updateItem(id, items[0].id, { title: 'Entregado', priority: 'HIGH', dueDate: iso(dayFromToday(30)) }, user)).resolves.toMatchObject({ priority: 'HIGH' });
    expect(itemsOf(kit, id)[0].title).toBe('Entregado');
    expect(itemsOf(kit, id)[0].dueDate).toEqual(dayFromToday(30));
  });

  it('un ítem cerrado (aceptado o no aplica) no cambia ni de fecha ni de prioridad', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, {}, [{ status: 'ACCEPTED' }, { status: 'NOT_APPLICABLE' }]);
    for (const it of items) {
      await expect(kit.items.updateItem(id, it.id, { priority: 'HIGH' }, user)).rejects.toBeInstanceOf(ConflictException);
      await expect(kit.items.updateItem(id, it.id, { dueDate: '2031-01-01' }, user)).rejects.toBeInstanceOf(ConflictException);
    }
  });

  it('mover la fecha de un ítem vencido a hoy o después lo devuelve a PENDING y el paquete se recalcula; a una fecha pasada, sigue vencido', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, { status: 'OVERDUE' }, [{ status: 'OVERDUE', dueDate: dayFromToday(-5) }]);
    await kit.items.updateItem(id, items[0].id, { dueDate: iso(dayFromToday(-2)) }, user);
    expect(itemsOf(kit, id)[0].status).toBe('OVERDUE');
    await kit.items.updateItem(id, items[0].id, { dueDate: iso(dayFromToday(0)) }, user);
    expect(itemsOf(kit, id)[0].status).toBe('PENDING');
    expect(pkgOf(kit, id).status).toBe('PENDING');
    expect(pkgOf(kit, id).reminderAnchor).toEqual(dayFromToday(0));
  });

  it('sin cambios reales no escribe ni deja evento', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, {}, [{ title: 'Igual', priority: 'MEDIUM' }]);
    await kit.items.updateItem(id, items[0].id, { title: 'Igual', priority: 'MEDIUM' }, user);
    expect(kit.db.pbcPackageEvent).toHaveLength(0);
  });

  it('título que queda vacío o prioridad inválida → 422', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, {}, [{}]);
    await expect(kit.items.updateItem(id, items[0].id, { title: '​' }, user)).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(kit.items.updateItem(id, items[0].id, { priority: 'X' as any }, user)).rejects.toBeInstanceOf(UnprocessableEntityException);
  });
});

describe('reorder', () => {
  it('asigna posiciones 0..n-1 en el orden dado', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, {}, [{ title: 'A' }, { title: 'B' }, { title: 'C' }]);
    await kit.items.reorder(id, [items[2].id, items[0].id, items[1].id], user);
    const by = Object.fromEntries(itemsOf(kit, id).map((i) => [i.title, i.position]));
    expect(by).toEqual({ C: 0, A: 1, B: 2 });
    expect(eventsOf(kit, id, 'ITEMS_REORDERED')).toHaveLength(1);
  });

  it('faltan, sobran, se repiten o son de otro paquete → 422 y el orden no cambia', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, {}, [{ title: 'A' }, { title: 'B' }]);
    const other = seedPackage(kit, {}, [{ title: 'Z' }]).items[0].id;
    for (const ids of [[items[0].id], [items[0].id, items[1].id, other], [items[0].id, items[0].id], [items[0].id, other]]) {
      await expect(kit.items.reorder(id, ids, user)).rejects.toBeInstanceOf(UnprocessableEntityException);
    }
    expect(itemsOf(kit, id).map((i) => i.position)).toEqual([0, 1]);
  });
});

describe('deleteItem', () => {
  it('borra uno pendiente sin rastro; deja el evento con título y código; el paquete se recalcula', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, { status: 'PENDING' }, [{ title: 'Sobra', code: 'X1' }, { status: 'ACCEPTED' }]);
    await expect(kit.items.deleteItem(id, items[0].id, user)).resolves.toEqual({ deleted: true });
    expect(itemsOf(kit, id)).toHaveLength(1);
    const [e] = eventsOf(kit, id, 'ITEM_DELETED');
    expect(e).toMatchObject({ itemId: null, detail: { itemId: items[0].id, title: 'Sobra', code: 'X1' } });
    expect(pkgOf(kit, id).status).toBe('ACCEPTED'); // lo único que queda está aceptado
  });

  it('con archivos (de cualquier ronda) o con mensajes → 409 y no se borra', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, {}, [{ title: 'ConArchivo' }, { title: 'ConMensaje' }]);
    kit.db.pbcFile.push({ id: 'f1', requestId: id, itemId: items[0].id, round: 0 });
    kit.db.pbcMessage.push({ id: 'm1', requestId: id, itemId: items[1].id, content: 'hola' });
    for (const it of items) await expect(kit.items.deleteItem(id, it.id, user)).rejects.toBeInstanceOf(ConflictException);
    expect(itemsOf(kit, id)).toHaveLength(2);
  });

  it('un ítem entregado, aceptado o rechazado no se borra (409)', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, {}, [{ status: 'SUBMITTED' }, { status: 'ACCEPTED' }, { status: 'REJECTED' }, { status: 'NOT_APPLICABLE' }]);
    for (const it of items) await expect(kit.items.deleteItem(id, it.id, user)).rejects.toBeInstanceOf(ConflictException);
    expect(itemsOf(kit, id)).toHaveLength(4);
  });

  it('borrar el último ítem de un paquete de formato 0 lo pasa a formato 1 (si no, el autocurado le recrearía el ítem)', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { formatVersion: 0, status: 'PENDING' });
    await kit.items.ensureLegacyItems(id);
    const legacy = itemsOf(kit, id)[0];
    await kit.items.deleteItem(id, legacy.id, user);
    expect(pkgOf(kit, id).formatVersion).toBe(1);
    await kit.items.ensureLegacyItems(id);
    expect(itemsOf(kit, id)).toHaveLength(0);
  });
});

describe('review · decisiones del equipo', () => {
  const rev = (kit: Kit, id: string, itemIds: string[], decision: any, extra: Record<string, any> = {}) =>
    kit.items.review(id, { itemIds, decision, ...extra }, user);

  it('ACCEPT: ítem entregado → ACCEPTED con quién y cuándo; sin correo; evento; el paquete se acepta cuando todo está cerrado', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, { status: 'SUBMITTED' }, [{ status: 'SUBMITTED' }, { status: 'ACCEPTED' }]);
    const detail = await rev(kit, id, [items[0].id], 'ACCEPT');
    expect(itemsOf(kit, id)[0]).toMatchObject({ status: 'ACCEPTED', reviewedById: 'u1' });
    expect(itemsOf(kit, id)[0].acceptedAt).toBeInstanceOf(Date);
    expect(pkgOf(kit, id)).toMatchObject({ status: 'ACCEPTED' });
    expect(detail.status).toBe('ACCEPTED');
    expect(detail.items[0].reviewedBy).toEqual({ id: 'u1', name: 'Aud' });
    expect(kit.notifier.notifyClient).not.toHaveBeenCalled();
    expect(eventsOf(kit, id, 'ITEM_ACCEPTED')).toHaveLength(1);
  });

  it('doble clic: el segundo ACCEPT recibe 409, queda UN evento y acceptedAt no se mueve', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, { status: 'SUBMITTED' }, [{ status: 'SUBMITTED' }, { status: 'SUBMITTED' }]);
    const rs = await Promise.allSettled([rev(kit, id, [items[0].id], 'ACCEPT'), rev(kit, id, [items[0].id], 'ACCEPT')]);
    expect(rs.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((rs.find((r) => r.status === 'rejected') as any).reason).toBeInstanceOf(ConflictException);
    expect(eventsOf(kit, id, 'ITEM_ACCEPTED')).toHaveLength(1);
  });

  it('el equipo no acepta ni rechaza lo que no se entregó (D7), ni reabre lo que está abierto', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, {}, [{ status: 'PENDING', title: 'Pend' }, { status: 'OVERDUE' }, { status: 'REJECTED' }]);
    for (const it of items) {
      await expect(rev(kit, id, [it.id], 'ACCEPT')).rejects.toBeInstanceOf(ConflictException);
      await expect(rev(kit, id, [it.id], 'REJECT', { reason: 'x' })).rejects.toBeInstanceOf(ConflictException);
      await expect(rev(kit, id, [it.id], 'REOPEN', { reason: 'x' })).rejects.toBeInstanceOf(ConflictException);
    }
    expect(statusesOf(kit, id)).toEqual(['PENDING', 'OVERDUE', 'REJECTED']);
  });

  it('todo o nada: si UNO no admite la decisión, ninguno cambia y el 409 lista los títulos que fallaron', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, { status: 'SUBMITTED' }, [
      { status: 'SUBMITTED', title: 'Uno' }, { status: 'SUBMITTED', title: 'Dos' }, { status: 'PENDING', title: 'Tres sin entregar' },
    ]);
    await expect(rev(kit, id, items.map((i) => i.id), 'ACCEPT')).rejects.toThrow(/«Tres sin entregar»/);
    expect(statusesOf(kit, id)).toEqual(['SUBMITTED', 'SUBMITTED', 'PENDING']);
    expect(kit.db.pbcPackageEvent).toHaveLength(0);
  });

  it('REJECT: exige motivo; sube la ronda, guarda el motivo, deja el mensaje en el hilo del ítem, apaga «Terminé» y manda UN correo', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, { status: 'SUBMITTED', clientDoneAt: new Date() }, [{ status: 'SUBMITTED', rejectionCount: 1 }, { status: 'ACCEPTED' }]);
    await expect(rev(kit, id, [items[0].id], 'REJECT')).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(rev(kit, id, [items[0].id], 'REJECT', { reason: '   ' })).rejects.toThrow(/motivo/);
    expect(statusesOf(kit, id)[0]).toBe('SUBMITTED');

    await rev(kit, id, [items[0].id], 'REJECT', { reason: 'Falta la firma del gerente' });
    expect(itemsOf(kit, id)[0]).toMatchObject({ status: 'REJECTED', rejectionCount: 2, rejectionReason: 'Falta la firma del gerente' });
    expect(pkgOf(kit, id)).toMatchObject({ status: 'REJECTED', clientDoneAt: null });
    expect(kit.db.pbcMessage).toHaveLength(1);
    expect(kit.db.pbcMessage[0]).toMatchObject({ requestId: id, itemId: items[0].id, isAuditor: true, senderEmail: 'a@x.com' });
    expect(kit.db.pbcMessage[0].content).toContain('Falta la firma del gerente');
    expect(kit.notifier.notifyClient).toHaveBeenCalledTimes(1);
    expect(kit.notifier.notifyClient).toHaveBeenCalledWith(expect.objectContaining({ id }), 'REJECTED');
    expect(eventsOf(kit, id, 'ITEM_REJECTED')[0].detail).toMatchObject({ from: 'SUBMITTED', to: 'REJECTED', round: 2 });
  });

  it('rechazo masivo de 15 ítems: 15 cambios, 15 mensajes, 15 eventos con seq consecutivos y UN solo correo', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, { status: 'SUBMITTED' }, Array.from({ length: 15 }, (_, i) => ({ status: 'SUBMITTED', title: `I${i}`, position: i })));
    await rev(kit, id, items.map((i) => i.id), 'REJECT', { reason: 'Todos con la misma observación' });
    expect(statusesOf(kit, id).every((s) => s === 'REJECTED')).toBe(true);
    expect(kit.db.pbcMessage).toHaveLength(15);
    const ev = eventsOf(kit, id, 'ITEM_REJECTED');
    expect(ev.map((e) => e.seq)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    expect(kit.notifier.notifyClient).toHaveBeenCalledTimes(1);
  });

  it('REJECT con nueva fecha: la cambia; no puede ser pasada ni usarse con otra decisión', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, { status: 'SUBMITTED' }, [{ status: 'SUBMITTED', dueDate: dayFromToday(-4) }]);
    await expect(rev(kit, id, [items[0].id], 'REJECT', { reason: 'x', newDueDate: iso(dayFromToday(-1)) })).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(rev(kit, id, [items[0].id], 'ACCEPT', { newDueDate: iso(dayFromToday(3)) })).rejects.toBeInstanceOf(UnprocessableEntityException);
    await rev(kit, id, [items[0].id], 'REJECT', { reason: 'x', newDueDate: iso(dayFromToday(3)) });
    expect(itemsOf(kit, id)[0].dueDate).toEqual(dayFromToday(3));
    expect(pkgOf(kit, id).reminderAnchor).toEqual(dayFromToday(3));
  });

  it('REJECT reinicia la etapa de recordatorio a la de HOY sin repetir una etapa que ya pasó', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, { status: 'SUBMITTED', reminderStage: 0, reminderFailures: 2 }, [{ status: 'SUBMITTED', dueDate: dayFromToday(2) }]);
    await rev(kit, id, [items[0].id], 'REJECT', { reason: 'x' });
    expect(pkgOf(kit, id)).toMatchObject({ reminderStage: 2, reminderFailures: 0, reminderAnchor: dayFromToday(2) });
  });

  it('NOT_APPLICABLE: motivo obligatorio, desde cualquier estado abierto; sin correo; todo «no aplica» → paquete ACCEPTED', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, {}, [{ status: 'PENDING' }, { status: 'SUBMITTED' }, { status: 'REJECTED' }]);
    await expect(rev(kit, id, [items[0].id], 'NOT_APPLICABLE')).rejects.toBeInstanceOf(UnprocessableEntityException);
    await rev(kit, id, items.map((i) => i.id), 'NOT_APPLICABLE', { reason: 'La empresa no tiene sucursales' });
    expect(statusesOf(kit, id)).toEqual(['NOT_APPLICABLE', 'NOT_APPLICABLE', 'NOT_APPLICABLE']);
    expect(itemsOf(kit, id)[0].notApplicableReason).toBe('La empresa no tiene sucursales');
    expect(pkgOf(kit, id).status).toBe('ACCEPTED');
    expect(kit.notifier.notifyClient).not.toHaveBeenCalled();
  });

  it('REOPEN de un ACEPTADO = pedir corrección (REJECTED, ronda nueva, correo, acceptedAt fuera); el paquete sale de ACCEPTED', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, { status: 'ACCEPTED', acceptedAt: new Date() }, [{ status: 'ACCEPTED', acceptedAt: new Date() }]);
    await expect(rev(kit, id, [items[0].id], 'REOPEN')).rejects.toBeInstanceOf(UnprocessableEntityException);
    await rev(kit, id, [items[0].id], 'REOPEN', { reason: 'Se detectó un error en el saldo' });
    expect(itemsOf(kit, id)[0]).toMatchObject({ status: 'REJECTED', rejectionCount: 1, acceptedAt: null, rejectionReason: 'Se detectó un error en el saldo' });
    expect(pkgOf(kit, id)).toMatchObject({ status: 'REJECTED', acceptedAt: null });
    expect(kit.notifier.notifyClient).toHaveBeenCalledTimes(1);
    expect(eventsOf(kit, id, 'ITEM_REOPENED')).toHaveLength(1);
  });

  it('REOPEN de un «no aplica»: vuelve a PENDING (u OVERDUE si su fecha ya pasó), borra el motivo, sin correo', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, { status: 'ACCEPTED' }, [
      { status: 'NOT_APPLICABLE', notApplicableReason: 'x', dueDate: dayFromToday(5) }, { status: 'NOT_APPLICABLE', notApplicableReason: 'y', dueDate: dayFromToday(-3) },
    ]);
    await rev(kit, id, items.map((i) => i.id), 'REOPEN', { reason: 'Sí aplica' });
    expect(statusesOf(kit, id)).toEqual(['PENDING', 'OVERDUE']);
    expect(itemsOf(kit, id).map((i) => i.notApplicableReason)).toEqual([null, null]);
    expect(pkgOf(kit, id).status).toBe('OVERDUE');
    expect(kit.notifier.notifyClient).not.toHaveBeenCalled();
  });

  it('ids repetidos o una lista vacía no aceptan dos veces ni pasan', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, { status: 'SUBMITTED' }, [{ status: 'SUBMITTED' }]);
    await expect(rev(kit, id, [], 'ACCEPT')).rejects.toBeInstanceOf(UnprocessableEntityException);
    await rev(kit, id, [items[0].id, items[0].id], 'ACCEPT');
    expect(eventsOf(kit, id, 'ITEM_ACCEPTED')).toHaveLength(1);
  });

  it('compatibilidad (single): con UN ítem lo revisa; con dos → 409 «revisa cada uno»; sin ítems de formato 1 → 409', async () => {
    const kit = makeKit();
    const one = seedPackage(kit, { status: 'SUBMITTED' }, [{ status: 'SUBMITTED' }]);
    await kit.items.review(one.id, { decision: 'ACCEPT' }, user, { single: true });
    expect(statusesOf(kit, one.id)).toEqual(['ACCEPTED']);

    const two = seedPackage(kit, { status: 'SUBMITTED' }, [{ status: 'SUBMITTED' }, { status: 'SUBMITTED' }]);
    await expect(kit.items.review(two.id, { decision: 'ACCEPT' }, user, { single: true })).rejects.toThrow(/varios ítems/);
    expect(statusesOf(kit, two.id)).toEqual(['SUBMITTED', 'SUBMITTED']);
  });

  it('compatibilidad con un paquete de formato 0 sin ítems: el autocurado lo crea y se puede revisar', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { formatVersion: 0, status: 'SUBMITTED', submittedAt: new Date() });
    await kit.items.review(id, { decision: 'ACCEPT' }, user, { single: true });
    expect(itemsOf(kit, id)).toHaveLength(1);
    expect(statusesOf(kit, id)).toEqual(['ACCEPTED']);
    expect(pkgOf(kit, id).status).toBe('ACCEPTED');
  });

  it('la respuesta es el PackageDetail ya recalculado, sin secretos del portal', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, { status: 'SUBMITTED', portalTokenEncrypted: 'iv.tag.datos', portalOtpHash: 'h' }, [{ status: 'SUBMITTED' }]);
    const d: any = await rev(kit, id, [items[0].id], 'ACCEPT');
    expect(d.items).toHaveLength(1);
    expect(d.progress).toMatchObject({ total: 1, accepted: 1, percentAccepted: 100 });
    for (const f of ['portalTokenHash', 'portalTokenEncrypted', 'portalOtpHash', 'eventSeq']) expect(d[f]).toBeUndefined();
  });
});

describe('addItemMessage', () => {
  it('guarda el mensaje en el hilo del ítem, deja evento y avisa al auditado; limpia el texto', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, {}, [{}]);
    const m = await kit.items.addItemMessage(id, items[0].id, user, '  Revisa la página 3‮ ');
    expect(m).toMatchObject({ requestId: id, itemId: items[0].id, isAuditor: true, content: 'Revisa la página 3' });
    expect(eventsOf(kit, id, 'MESSAGE_SENT')[0]).toMatchObject({ itemId: items[0].id, actorKind: 'TEAM' });
    expect(kit.notifier.notifyClient).toHaveBeenCalledWith(expect.objectContaining({ id }), 'RESPONSE');
  });

  it('mensaje vacío → 422 y no se guarda nada', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, {}, [{}]);
    await expect(kit.items.addItemMessage(id, items[0].id, user, ' ​ ')).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(kit.db.pbcMessage).toHaveLength(0);
  });
});

describe('markOverdueDue', () => {
  const NOW = new Date();

  it('pasa a OVERDUE solo los ítems PENDING cuyo día límite ya terminó; el paquete se recalcula y queda un evento SYSTEM por ítem', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { status: 'PENDING' }, [
      { status: 'PENDING', dueDate: dayFromToday(-2) }, { status: 'PENDING', dueDate: dayFromToday(-1) },
      { status: 'PENDING', dueDate: dayFromToday(0) }, { status: 'PENDING', dueDate: dayFromToday(3) },
      { status: 'SUBMITTED', dueDate: dayFromToday(-9) }, { status: 'REJECTED', dueDate: dayFromToday(-9) }, { status: 'ACCEPTED', dueDate: dayFromToday(-9) },
    ]);
    const n = await kit.items.markOverdueDue(NOW);
    expect(n).toBe(2);
    expect(statusesOf(kit, id)).toEqual(['OVERDUE', 'OVERDUE', 'PENDING', 'PENDING', 'SUBMITTED', 'REJECTED', 'ACCEPTED']);
    expect(pkgOf(kit, id).status).toBe('REJECTED'); // hay un REJECTED: la regla 4 va antes que «vencido» (regla 6)
    const ev = eventsOf(kit, id, 'ITEM_OVERDUE');
    expect(ev).toHaveLength(2);
    expect(ev.every((e) => e.actorKind === 'SYSTEM')).toBe(true);
  });

  it('es idempotente: la segunda vuelta no cambia nada ni duplica eventos', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, {}, [{ dueDate: dayFromToday(-3) }]);
    await kit.items.markOverdueDue(NOW);
    expect(await kit.items.markOverdueDue(NOW)).toBe(0);
    expect(eventsOf(kit, id, 'ITEM_OVERDUE')).toHaveLength(1);
  });

  it('un paquete cuyo auditado entregó entre la consulta y el candado no se marca vencido (se vuelve a mirar bajo el candado)', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, {}, [{ dueDate: dayFromToday(-3) }, { dueDate: dayFromToday(-3) }]);
    // Entre la consulta y la transacción el auditado entrega el primero.
    const real = kit.prisma.pbcItem.findMany;
    let first = true;
    kit.prisma.pbcItem.findMany = async (args: any) => {
      const rows = await real(args);
      if (first && args?.select?.packageId) { first = false; items[0].status = 'SUBMITTED'; }
      return rows;
    };
    const n = await kit.items.markOverdueDue(NOW);
    expect(n).toBe(1);
    expect(statusesOf(kit, id)).toEqual(['SUBMITTED', 'OVERDUE']);
  });

  it('con `scope` solo toca lo de esa organización (botón manual) y registra al usuario como actor', async () => {
    const kit = makeKit();
    const mine = seedPackage(kit, {}, [{ dueDate: dayFromToday(-3) }]);
    const foreign = seedPackage(kit, { organizationId: 'org2' }, [{ dueDate: dayFromToday(-3) }]);
    const n = await kit.items.markOverdueDue(NOW, { scope: { package: { organizationId: ORG } }, actor: { kind: 'TEAM', userId: 'u1', email: 'a@x.com' } });
    expect(n).toBe(1);
    expect(statusesOf(kit, mine.id)).toEqual(['OVERDUE']);
    expect(statusesOf(kit, foreign.id)).toEqual(['PENDING']);
    expect(eventsOf(kit, mine.id, 'ITEM_OVERDUE')[0]).toMatchObject({ actorKind: 'TEAM', actorUserId: 'u1' });
  });

  it('un fallo en un paquete no detiene los demás', async () => {
    const kit = makeKit();
    const bad = seedPackage(kit, {}, [{ dueDate: dayFromToday(-3) }]);
    const ok = seedPackage(kit, {}, [{ dueDate: dayFromToday(-3) }]);
    const realRecord = kit.events.recordMany.bind(kit.events);
    jest.spyOn(kit.events, 'recordMany').mockImplementation(async (tx: any, pid: string, evs: any) => {
      if (pid === bad.id) throw new Error('boom');
      return realRecord(tx, pid, evs);
    });
    jest.spyOn((kit.items as any).logger, 'error').mockImplementation(() => undefined);
    expect(await kit.items.markOverdueDue(NOW)).toBe(1);
    expect(statusesOf(kit, bad.id)).toEqual(['PENDING']); // su transacción se deshizo
    expect(statusesOf(kit, ok.id)).toEqual(['OVERDUE']);
  });
});

describe('updatePackage', () => {
  it('por defecto mueve la fecha de los ítems abiertos que tenían la fecha vieja; no toca los cerrados ni los que tenían otra', async () => {
    const kit = makeKit();
    const old = dayFromToday(5);
    const { id } = seedPackage(kit, { dueDate: old }, [
      { dueDate: old }, { dueDate: old, status: 'SUBMITTED' }, { dueDate: old, status: 'ACCEPTED' }, { dueDate: dayFromToday(9) },
    ]);
    const d: any = await kit.items.updatePackage(id, { dueDate: iso(dayFromToday(20)) }, user);
    expect(pkgOf(kit, id).dueDate).toEqual(dayFromToday(20));
    expect(itemsOf(kit, id).map((i) => i.dueDate)).toEqual([dayFromToday(20), dayFromToday(20), old, dayFromToday(9)]);
    expect(d.nextDue).toBe(dayFromToday(9).toISOString());
    expect(eventsOf(kit, id, 'PACKAGE_UPDATED')).toHaveLength(1);
  });

  it('PACKAGE_ONLY solo cambia la del paquete; ALL_OPEN_ITEMS mueve todos los no cerrados; un vencido que recibe fecha futura vuelve a PENDING', async () => {
    const kit = makeKit();
    const old = dayFromToday(-5);
    const a = seedPackage(kit, { dueDate: old }, [{ dueDate: old, status: 'OVERDUE' }]);
    await kit.items.updatePackage(a.id, { dueDate: iso(dayFromToday(7)), dueDateScope: 'PACKAGE_ONLY' }, user);
    expect(itemsOf(kit, a.id)[0]).toMatchObject({ dueDate: old, status: 'OVERDUE' });

    const b = seedPackage(kit, { dueDate: old }, [{ dueDate: old, status: 'OVERDUE' }, { dueDate: dayFromToday(1), status: 'PENDING' }, { dueDate: old, status: 'NOT_APPLICABLE' }]);
    await kit.items.updatePackage(b.id, { dueDate: iso(dayFromToday(7)), dueDateScope: 'ALL_OPEN_ITEMS' }, user);
    expect(itemsOf(kit, b.id).map((i) => [i.status, iso(i.dueDate)])).toEqual([['PENDING', iso(dayFromToday(7))], ['PENDING', iso(dayFromToday(7))], ['NOT_APPLICABLE', iso(old)]]);
    expect(pkgOf(kit, b.id).status).toBe('PENDING');
  });

  it('título y descripción se limpian; título vacío → 422; sin cambios reales no deja evento', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { title: 'Viejo' }, [{}]);
    await expect(kit.items.updatePackage(id, { title: '​' }, user)).rejects.toBeInstanceOf(UnprocessableEntityException);
    await kit.items.updatePackage(id, { title: ' Nuevo‮ ', description: 'Instrucciones' }, user);
    expect(pkgOf(kit, id)).toMatchObject({ title: 'Nuevo', description: 'Instrucciones' });
    await kit.items.updatePackage(id, { title: 'Nuevo' }, user);
    expect(eventsOf(kit, id, 'PACKAGE_UPDATED')).toHaveLength(1);
  });

  it('mover la fecha extiende el enlace del cliente a 30 días después de la más lejana, y adelantarla no lo acorta', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { portalTokenExpiresAt: dayFromToday(30) }, [{}]);
    await kit.items.updatePackage(id, { dueDate: iso(dayFromToday(200)) }, user);
    expect(pkgOf(kit, id).portalTokenExpiresAt).toEqual(dayFromToday(230));
    await kit.items.updatePackage(id, { dueDate: iso(dayFromToday(10)) }, user);
    expect(pkgOf(kit, id).portalTokenExpiresAt).toEqual(dayFromToday(230));
  });
});

describe('loadDetail', () => {
  it('devuelve ítems en orden, conteos de archivos y mensajes, archivos con itemId/ronda, avance y próximo vencimiento; sin secretos', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, { portalTokenEncrypted: 'x', portalOtpHash: 'y', portalLockCount: 1 }, [
      { title: 'B', position: 1, status: 'ACCEPTED', reviewedById: 'u1' }, { title: 'A', position: 0, dueDate: dayFromToday(3) },
    ]);
    kit.db.pbcFile.push({ id: 'f1', requestId: id, itemId: items[1].id, round: 0, originalName: 'a.pdf', createdAt: new Date() });
    kit.db.pbcFile.push({ id: 'f2', requestId: id, itemId: items[1].id, round: 1, originalName: 'b.pdf', createdAt: new Date() });
    kit.db.pbcMessage.push({ id: 'm1', requestId: id, itemId: items[1].id, content: 'x', createdAt: new Date() });
    const d: any = await kit.items.loadDetail(id);
    expect(d.items.map((i: any) => i.title)).toEqual(['A', 'B']);
    expect(d.items[0]).toMatchObject({ fileCount: 2, messageCount: 1, reviewedBy: null });
    expect(d.items[1].reviewedBy).toEqual({ id: 'u1', name: 'Aud' });
    expect(d.files.map((f: any) => f.round)).toEqual([0, 1]);
    expect(d.progress).toMatchObject({ total: 2, accepted: 1, percentAccepted: 50 });
    expect(d.nextDue).toBe(dayFromToday(3).toISOString());
    expect(d.portalLock).toBeNull();
    for (const f of ['portalTokenEncrypted', 'portalOtpHash', 'portalLockCount', 'portalTokenHash', 'eventSeq']) expect(d[f]).toBeUndefined();
  });
});
