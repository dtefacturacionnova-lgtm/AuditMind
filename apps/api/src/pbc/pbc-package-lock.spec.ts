/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { NotFoundException } from '@nestjs/common';
import { PBC_TX_OPTIONS, ensureLegacyItem, legacyItemId, lockPackage, recomputePackage } from './pbc-package-lock';
import { dayFromToday } from './testing/fake-pbc-db';
import { itemsOf, makeKit, pkgOf, seedItem, seedPackage } from './testing/pbc-test-kit';

const NOW = new Date();

describe('lockPackage · candado y autocurado de paquetes de formato 0', () => {
  it('devuelve el paquete y NO crea ítems en uno de formato 1', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, {}, []);
    const pkg = await kit.prisma.$transaction((tx: any) => lockPackage(tx, id));
    expect(pkg.id).toBe(id);
    expect(itemsOf(kit, id)).toHaveLength(0);
  });

  it('un paquete que no existe → 404 (no un error de Prisma)', async () => {
    const kit = makeKit();
    await expect(kit.prisma.$transaction((tx: any) => lockPackage(tx, 'nada'))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('formato 0 sin ítems: crea el ítem LEGACY con id determinista y el estado del paquete (REJECTED → rechazo 1) y le cuelga sus archivos', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, {
      formatVersion: 0, status: 'REJECTED', title: 'Estados de cuenta', description: 'Los de 2025', rejectionReason: 'Falta la firma',
      submittedAt: new Date('2026-11-01T10:00:00Z'), requestedToEmail: 'juan@cliente.com',
    });
    kit.db.pbcFile.push({ id: 'f1', requestId: id, itemId: null, round: 0 }, { id: 'f2', requestId: 'otro', itemId: null, round: 0 });
    await kit.prisma.$transaction((tx: any) => lockPackage(tx, id));

    const [item] = itemsOf(kit, id);
    expect(itemsOf(kit, id)).toHaveLength(1);
    expect(item).toMatchObject({
      id: legacyItemId(id), title: 'Estados de cuenta', description: 'Los de 2025', status: 'REJECTED', origin: 'LEGACY',
      rejectionCount: 1, rejectionReason: 'Falta la firma', submittedByEmail: 'juan@cliente.com', priority: 'MEDIUM', position: 0,
    });
    expect(item.dueDate).toEqual(pkgOf(kit, id).dueDate);
    expect(kit.db.pbcFile.find((f) => f.id === 'f1')!.itemId).toBe(item.id);
    expect(kit.db.pbcFile.find((f) => f.id === 'f2')!.itemId).toBeNull(); // archivos de otro paquete: intactos
  });

  it('es idempotente: volver a bloquear no duplica el ítem ni lo recrea', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { formatVersion: 0, status: 'PENDING' });
    await kit.prisma.$transaction((tx: any) => lockPackage(tx, id));
    await kit.prisma.$transaction((tx: any) => lockPackage(tx, id));
    expect(itemsOf(kit, id)).toHaveLength(1);
  });

  it('un paquete de formato 0 que YA tiene ítems no recibe otro (el relleno del SQL ya lo hizo)', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { formatVersion: 0 }, [{ title: 'Ya existe' }]);
    await kit.prisma.$transaction((tx: any) => ensureLegacyItem(tx, pkgOf(kit, id)));
    expect(itemsOf(kit, id)).toHaveLength(1);
    expect(itemsOf(kit, id)[0].title).toBe('Ya existe');
  });

  it('un título de más de 300 caracteres se recorta para el ítem (el paquete conserva el completo)', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { formatVersion: 0, title: 'T'.repeat(500) });
    await kit.prisma.$transaction((tx: any) => lockPackage(tx, id));
    expect(itemsOf(kit, id)[0].title).toHaveLength(300);
    expect(pkgOf(kit, id).title).toHaveLength(500);
  });

  it('las opciones de transacción son las del portal (30 s / 10 s)', async () => {
    expect(PBC_TX_OPTIONS).toEqual({ timeout: 30_000, maxWait: 10_000 });
  });
});

describe('recomputePackage · estado, marcas de tiempo y ancla de recordatorios', () => {
  const run = (kit: any, id: string, opts?: any) => kit.prisma.$transaction((tx: any) => recomputePackage(tx, id, NOW, opts));

  it('deriva el estado de los ítems y fija submittedAt al pasar a SUBMITTED', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { status: 'PENDING' }, [{ status: 'SUBMITTED' }, { status: 'ACCEPTED' }]);
    const r = await run(kit, id);
    expect(r).toEqual({ previousStatus: 'PENDING', status: 'SUBMITTED', changed: true });
    expect(pkgOf(kit, id).status).toBe('SUBMITTED');
    expect(pkgOf(kit, id).submittedAt).toEqual(NOW);
  });

  it('todo cerrado → ACCEPTED con acceptedAt; si luego algo se reabre, acceptedAt vuelve a null', async () => {
    const kit = makeKit();
    const { id, items } = seedPackage(kit, { status: 'SUBMITTED' }, [{ status: 'ACCEPTED' }, { status: 'NOT_APPLICABLE' }]);
    await run(kit, id);
    expect(pkgOf(kit, id)).toMatchObject({ status: 'ACCEPTED', acceptedAt: NOW });
    items[0].status = 'REJECTED';
    await run(kit, id);
    expect(pkgOf(kit, id)).toMatchObject({ status: 'REJECTED', acceptedAt: null });
  });

  it('paquete vacío → PENDING y sin ancla; con un ítem pendiente fija la ancla en su fecha SIN tocar la etapa', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, {}, []);
    await run(kit, id);
    expect(pkgOf(kit, id)).toMatchObject({ status: 'PENDING', reminderAnchor: null });

    const due = dayFromToday(5);
    seedItem(kit, id, { dueDate: due });
    pkgOf(kit, id).reminderStage = 0;
    await run(kit, id);
    expect(pkgOf(kit, id).reminderAnchor).toEqual(due);
    expect(pkgOf(kit, id).reminderStage).toBe(0);
  });

  it('si la fecha más próxima cambia de día, la etapa pasa a la de HOY y los fallos a 0 (no se repite una etapa ya pasada)', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { reminderAnchor: dayFromToday(30), reminderStage: 0, reminderFailures: 2 }, [{ dueDate: dayFromToday(2) }]);
    await run(kit, id);
    expect(pkgOf(kit, id)).toMatchObject({ reminderAnchor: dayFromToday(2), reminderStage: 2, reminderFailures: 0 });
  });

  it('nada espera al auditado → ancla null y la etapa queda como estaba', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { reminderAnchor: dayFromToday(2), reminderStage: 2 }, [{ status: 'SUBMITTED' }]);
    await run(kit, id);
    expect(pkgOf(kit, id)).toMatchObject({ reminderAnchor: null, reminderStage: 2 });
  });

  it('resetStageToToday (rechazo/reabrir): recalcula la etapa contra la ancla vigente aunque la ancla no cambie', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { reminderAnchor: dayFromToday(2), reminderStage: 0, reminderFailures: 3 }, [{ status: 'REJECTED', dueDate: dayFromToday(2) }]);
    await run(kit, id, { resetStageToToday: true });
    expect(pkgOf(kit, id)).toMatchObject({ reminderStage: 2, reminderFailures: 0 });
  });

  it('clearClientDone apaga «Terminé» en el MISMO update y el estado se deriva sin él', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { status: 'SUBMITTED', clientDoneAt: new Date() }, [{ status: 'PENDING' }]);
    const r = await run(kit, id, { clearClientDone: true });
    expect(pkgOf(kit, id).clientDoneAt).toBeNull();
    expect(r.status).toBe('PENDING');
  });

  it('con «Terminé» activo y sin ocultarlo, el paquete queda en SUBMITTED aunque haya pendientes (regla 3)', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { status: 'PENDING', clientDoneAt: new Date() }, [{ status: 'PENDING' }]);
    expect((await run(kit, id)).status).toBe('SUBMITTED');
  });

  it('si nada cambia no escribe nada', async () => {
    const kit = makeKit();
    const { id } = seedPackage(kit, { status: 'PENDING', reminderAnchor: dayFromToday(10) }, [{ dueDate: dayFromToday(10) }]);
    const spy = jest.spyOn(kit.prisma.pbcRequest, 'update');
    const r = await run(kit, id);
    expect(r.changed).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });
});

/** Cuerpo (entre paréntesis balanceados) de cada llamada que empieza con `start`. */
function callBodies(src: string, start: RegExp): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(start)) {
    let depth = 1; let i = (m.index ?? 0) + m[0].length;
    const from = i;
    for (; i < src.length && depth > 0; i++) { if (src[i] === '(') depth++; else if (src[i] === ')') depth--; }
    out.push(src.slice(from, i - 1));
  }
  return out;
}

describe('regla de diseño §13.1: solo `recomputePackage` escribe `pbc_requests.status`', () => {
  it('ningún archivo de producción de este módulo escribe el estado del paquete con update/updateMany (salvo el valor inicial al crear)', () => {
    const dir = __dirname;
    // Los de los pasos P5/P6/P7 (portal, archivos, avisos) los vigilan sus propias pruebas; aquí, lo que construye P4.
    const mine = ['pbc.service.ts', 'pbc-items.service.ts', 'pbc-events.service.ts'];
    for (const f of mine) {
      const src = readFileSync(join(dir, f), 'utf8');
      for (const body of callBodies(src, /pbcRequest\.(?:update|updateMany)\(/g)) {
        expect({ file: f, writesStatus: /status\s*:/.test(body) }).toEqual({ file: f, writesStatus: false });
      }
    }
    expect(readdirSync(dir).includes('pbc-package-lock.ts')).toBe(true);
  });
});
