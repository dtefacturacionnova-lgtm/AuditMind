/* eslint-disable @typescript-eslint/no-explicit-any */
import { PBC_EVENT } from './pbc-events.service';
import { lockPackage } from './pbc-package-lock';
import { makeKit, seedItem, seedPackage } from './testing/pbc-test-kit';

const TEAM = { kind: 'TEAM' as const, userId: 'u1', email: 'a@x.com' };

describe('PbcEventsService · bitácora con seq asignado bajo el candado', () => {
  it('numera 1, 2, 3… por paquete y cada paquete lleva su propia cuenta', async () => {
    const kit = makeKit();
    const a = seedPackage(kit).id;
    const b = seedPackage(kit).id;
    await kit.prisma.$transaction(async (tx: any) => {
      await kit.events.record(tx, a, { type: PBC_EVENT.PACKAGE_UPDATED, actor: TEAM });
      await kit.events.record(tx, a, { type: PBC_EVENT.MESSAGE_SENT, actor: TEAM });
      await kit.events.record(tx, b, { type: PBC_EVENT.PACKAGE_UPDATED, actor: TEAM });
    });
    expect(kit.db.pbcPackageEvent.filter((e) => e.packageId === a).map((e) => e.seq)).toEqual([1, 2]);
    expect(kit.db.pbcPackageEvent.filter((e) => e.packageId === b).map((e) => e.seq)).toEqual([1]);
    expect(kit.db.pbcRequest.find((p) => p.id === a)!.eventSeq).toBe(2);
  });

  it('recordMany reserva números consecutivos y respeta el orden dado', async () => {
    const kit = makeKit();
    const id = seedPackage(kit).id;
    await kit.prisma.$transaction(async (tx: any) => {
      await kit.events.record(tx, id, { type: 'A', actor: TEAM });
      await kit.events.recordMany(tx, id, [{ type: 'B', actor: TEAM }, { type: 'C', actor: TEAM }, { type: 'D', actor: TEAM }]);
    });
    const rows = kit.db.pbcPackageEvent.filter((e) => e.packageId === id).sort((x, y) => x.seq - y.seq);
    expect(rows.map((e) => `${e.seq}:${e.type}`)).toEqual(['1:A', '2:B', '3:C', '4:D']);
  });

  it('50 eventos en 50 transacciones concurrentes: seq 1..50, sin repetidos ni huecos', async () => {
    const kit = makeKit();
    const id = seedPackage(kit).id;
    await Promise.all(Array.from({ length: 50 }, (_, i) => kit.prisma.$transaction(async (tx: any) => {
      await lockPackage(tx, id);
      await kit.events.record(tx, id, { type: PBC_EVENT.FILE_UPLOADED, actor: { kind: 'CLIENT', email: 'c@c.com' }, detail: { n: i } });
    })));
    const seqs = kit.db.pbcPackageEvent.map((e) => e.seq).sort((x, y) => x - y);
    expect(seqs).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });

  it('si la transacción se deshace, el evento Y el contador se deshacen (no quedan huecos)', async () => {
    const kit = makeKit();
    const id = seedPackage(kit).id;
    await expect(kit.prisma.$transaction(async (tx: any) => {
      await kit.events.record(tx, id, { type: 'X', actor: TEAM });
      throw new Error('falló');
    })).rejects.toThrow('falló');
    expect(kit.db.pbcPackageEvent).toHaveLength(0);
    await kit.prisma.$transaction((tx: any) => kit.events.record(tx, id, { type: 'Y', actor: TEAM }));
    expect(kit.db.pbcPackageEvent.map((e) => e.seq)).toEqual([1]);
  });

  it('un evento de un paquete que no existe falla (nunca un evento huérfano)', async () => {
    const kit = makeKit();
    await expect(kit.prisma.$transaction((tx: any) => kit.events.record(tx, 'nada', { type: 'X', actor: TEAM }))).rejects.toThrow(/no existe/);
    expect(kit.db.pbcPackageEvent).toHaveLength(0);
  });

  it('guarda quién, desde dónde y el detalle; un evento sin detalle no escribe detail', async () => {
    const kit = makeKit();
    const id = seedPackage(kit).id;
    await kit.prisma.$transaction(async (tx: any) => {
      await kit.events.record(tx, id, { type: 'CLIENT_DONE', actor: { kind: 'CLIENT', email: 'c@c.com', ip: '203.0.113.7', userAgent: 'Jest' }, detail: { note: 'n' } });
      await kit.events.record(tx, id, { type: 'SYS', actor: { kind: 'SYSTEM' } });
    });
    const [e1, e2] = kit.db.pbcPackageEvent;
    expect(e1).toMatchObject({ actorKind: 'CLIENT', actorEmail: 'c@c.com', ip: '203.0.113.7', userAgent: 'Jest', actorUserId: null, detail: { note: 'n' } });
    expect(e2).toMatchObject({ actorKind: 'SYSTEM', actorEmail: null, detail: null });
  });

  it('list: más reciente primero, filtra por ítem y nunca devuelve eventos de otro paquete', async () => {
    const kit = makeKit();
    const a = seedPackage(kit);
    const item = seedItem(kit, a.id);
    const other = seedPackage(kit).id;
    await kit.prisma.$transaction(async (tx: any) => {
      await kit.events.record(tx, a.id, { type: 'P1', actor: TEAM });
      await kit.events.record(tx, a.id, { type: 'I1', actor: TEAM, itemId: item.id });
      await kit.events.record(tx, a.id, { type: 'I2', actor: TEAM, itemId: item.id });
      await kit.events.record(tx, other, { type: 'OTRO', actor: TEAM });
    });
    expect((await kit.events.list(a.id)).map((e) => e.type)).toEqual(['I2', 'I1', 'P1']);
    expect((await kit.events.list(a.id, item.id)).map((e) => e.type)).toEqual(['I2', 'I1']);
  });
});
