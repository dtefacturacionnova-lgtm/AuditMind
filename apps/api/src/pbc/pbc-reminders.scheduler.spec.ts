/* eslint-disable @typescript-eslint/no-explicit-any */
import { MAX_REMINDER_ATTEMPTS, PbcRemindersScheduler } from './pbc-reminders.scheduler';
import { planReminderAnchor } from './pbc-items.util';
import { reminderStageFor, daysLeft } from './pbc-reminders.util';

const NOW = new Date('2026-12-01T18:00:00Z'); // 1 de diciembre, mediodía en El Salvador (dentro del horario de envío)
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600 * 1000);
const at = (iso: string) => new Date(iso);

/** Un PAQUETE (`pbc_requests`): el estado está derivado de sus ítems y la fecha que manda es `reminderAnchor`. */
type Row = {
  id: string; status: string; reminderAnchor: Date | null; clientDoneAt: Date | null; clientNoticesEnabled: boolean; reminderStage: number; lastReminderAt: Date | null;
  reminderFailures: number; portalTokenEncrypted: string | null; createdAt: Date; items?: Array<{ status: string; dueDate: Date }>;
};
const row = (o: Partial<Row> & { id: string }): Row => ({
  status: 'PENDING', reminderAnchor: day('2026-12-04'), clientDoneAt: null, clientNoticesEnabled: true, reminderStage: 0, lastReminderAt: null, reminderFailures: 0,
  portalTokenEncrypted: 'x', createdAt: hoursAgo(72), ...o,
});

type Outcome = 'SENT' | 'SKIPPED' | 'FAILED';
interface Opts {
  enabled?: boolean; outcome?: Outcome | ((id: string) => Outcome); pending?: Record<string, number>; countThrows?: boolean; overdueCount?: number;
  /** Se ejecuta justo DESPUÉS de leer los paquetes: simula que el equipo cambió algo entre la consulta y el reclamo. */
  afterFind?: (rows: Row[]) => void;
}

/** BD falsa que SÍ aplica el filtro (estado derivado, «Terminé», avisos, etapa, enlace, antigüedad, rango del ancla, paginación por id y `take`). */
function setup(rows: Row[], opts: Opts = {}) {
  const sent: Array<{ id: string; left: number; pending?: number }> = [];
  const prisma: any = {
    pbcRequest: {
      findMany: async ({ where, take, orderBy }: any) => {
        expect(orderBy).toEqual({ id: 'asc' });
        if (where.items) { // avance de la fecha de referencia
          return rows.filter((r) => r.id > where.id.gt && r.reminderStage === where.reminderStage && where.status.in.includes(r.status) && !r.clientDoneAt
            && r.items?.some((i) => where.items.some.status.in.includes(i.status) && i.dueDate >= where.items.some.dueDate.gte)).map((r) => ({ ...r }));
        }
        const found = rows
          .filter((r) => r.id > where.id.gt && where.status.in.includes(r.status) && r.clientDoneAt === where.clientDoneAt
            && r.clientNoticesEnabled === where.clientNoticesEnabled && r.reminderStage < where.reminderStage.lt
            && r.portalTokenEncrypted !== null && r.createdAt <= where.createdAt.lte
            && r.reminderAnchor !== null && r.reminderAnchor >= where.reminderAnchor.gte && r.reminderAnchor <= where.reminderAnchor.lte)
          .sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, take).map((r) => ({ ...r })); // copias, como Prisma
        opts.afterFind?.(rows);
        return found;
      },
      updateMany: async ({ where, data }: any) => {
        const hit = rows.filter((r) => r.id === where.id
          && (where.reminderStage !== undefined ? r.reminderStage === where.reminderStage : true)
          && (where.reminderAnchor !== undefined ? r.reminderAnchor?.getTime() === where.reminderAnchor?.getTime() : true)
          && (where.clientDoneAt !== undefined ? r.clientDoneAt === where.clientDoneAt : true)
          && (where.status?.in ? where.status.in.includes(r.status) : true));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      },
    },
    pbcItem: {
      count: async ({ where }: any) => { if (opts.countThrows) throw new Error('BD caída'); return opts.pending?.[where.packageId] ?? 1; },
    },
  };
  const outcomeOf = (id: string): Outcome => (typeof opts.outcome === 'function' ? opts.outcome(id) : opts.outcome ?? 'SENT');
  const notifier: any = {
    clientNoticesEnabled: () => opts.enabled ?? true,
    sendReminder: jest.fn(async (r: Row, left: number, pending?: number) => { const o = outcomeOf(r.id); if (o === 'SENT') sent.push({ id: r.id, left, pending }); return o; }),
  };
  const items: any = { markOverdueDue: jest.fn(async () => opts.overdueCount ?? 0) };
  return { sched: new PbcRemindersScheduler(prisma, notifier, items), rows, sent, notifier, items, prisma };
}

describe('Scheduler PBC · recordatorios por paquete', () => {
  it('manda el de 3 días y no lo repite en la corrida siguiente', async () => {
    const { sched, rows, sent } = setup([row({ id: 'a', reminderAnchor: day('2026-12-04') })]);
    expect(await sched.sendReminders(NOW)).toBe(1);
    expect(sent).toEqual([{ id: 'a', left: 3, pending: 1 }]);
    expect(rows[0].reminderStage).toBe(2);
    expect(await sched.sendReminders(new Date(NOW.getTime() + 3600 * 1000))).toBe(0);
    expect(sent).toHaveLength(1);
  });

  it('recorre las cuatro etapas, una por día clave', async () => {
    const { sched, sent } = setup([row({ id: 'a', reminderAnchor: day('2026-12-08') })]);
    for (const d of ['2026-12-01', '2026-12-05', '2026-12-08', '2026-12-11']) await sched.sendReminders(new Date(`${d}T18:00:00Z`));
    expect(sent.map((s) => s.left)).toEqual([7, 3, 0, -3]);
  });

  it('un requerimiento atrasado no apaga los recordatorios de los que vencen después, y sale un solo correo por día', async () => {
    const items = [{ status: 'OVERDUE', dueDate: day('2026-12-05') }, { status: 'PENDING', dueDate: day('2026-12-10') }, { status: 'PENDING', dueDate: day('2026-12-30') }];
    const { sched, sent, rows } = setup([row({ id: 'a', reminderAnchor: day('2026-12-05'), items })]);
    const dias: string[] = [];
    for (let d = 1; d <= 31; d++) {
      const fecha = `2026-12-${String(d).padStart(2, '0')}`;
      const antes = sent.length;
      for (const h of ['15', '17', '20']) await sched.sendReminders(new Date(`${fecha}T${h}:00:00Z`));
      expect(sent.length - antes).toBeLessThanOrEqual(1);
      if (sent.length > antes) dias.push(fecha.slice(8));
    }
    expect(dias).toEqual(['01', '02', '05', '08', '10', '13', '23', '27', '30']);
    expect(rows[0].reminderAnchor).toEqual(day('2026-12-30'));
  });

  it('con el sistema caído varios días manda solo el que corresponde hoy, no los atrasados', async () => {
    const { sched, sent } = setup([row({ id: 'a', reminderAnchor: day('2026-12-08') })]);
    await sched.sendReminders(new Date('2026-12-08T18:00:00Z'));
    expect(sent.map((s) => s.left)).toEqual([0]);
  });

  it('solo sale en horario de oficina de El Salvador (8:00 a 16:59), no a medianoche ni de madrugada', async () => {
    // 2026-12-04 06:25 UTC = 00:25 del 4 de dic en El Salvador: la etapa «vence hoy» ya cambió, pero el correo espera.
    const { sched, sent } = setup([row({ id: 'a', reminderAnchor: day('2026-12-04') })]);
    expect(await sched.sendReminders(at('2026-12-04T06:25:00Z'))).toBe(0);
    expect(await sched.sendReminders(at('2026-12-04T13:59:00Z'))).toBe(0); // 7:59 local
    expect(sent).toHaveLength(0);
    expect(await sched.sendReminders(at('2026-12-04T14:00:00Z'))).toBe(1); // 8:00 local
    const late = setup([row({ id: 'b', reminderAnchor: day('2026-12-04') })]);
    expect(await late.sched.sendReminders(at('2026-12-04T23:00:00Z'))).toBe(0); // 17:00 local: ya pasó el horario
  });

  it('no recuerda un paquete recién creado (el equipo acaba de mandar el enlace)', async () => {
    const { sched, sent } = setup([row({ id: 'a', createdAt: hoursAgo(2) })]);
    expect(await sched.sendReminders(NOW)).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it('respeta la exclusión por paquete y el interruptor general', async () => {
    const off = setup([row({ id: 'a', clientNoticesEnabled: false })]);
    expect(await off.sched.sendReminders(NOW)).toBe(0);
    const global = setup([row({ id: 'b' })], { enabled: false });
    expect(await global.sched.sendReminders(NOW)).toBe(0);
    expect(global.notifier.sendReminder).not.toHaveBeenCalled();
  });

  it('recuerda paquetes pendientes, vencidos y RECHAZADOS, y nunca a quien ya entregó todo (SUBMITTED) ni a uno aceptado', async () => {
    const { sched, sent } = setup([
      row({ id: 'sub', status: 'SUBMITTED' }), row({ id: 'acc', status: 'ACCEPTED' }), row({ id: 'rej', status: 'REJECTED' }),
      row({ id: 'pen' }), row({ id: 'ven', status: 'OVERDUE', reminderAnchor: day('2026-11-28') }),
    ]);
    await sched.sendReminders(NOW);
    expect(sent.map((s) => s.id).sort()).toEqual(['pen', 'rej', 'ven']);
  });

  it('un paquete sin ancla (nada espera al auditado) no recibe recordatorios', async () => {
    const { sched, sent } = setup([row({ id: 'sin', reminderAnchor: null })]);
    expect(await sched.sendReminders(NOW)).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it('«Terminé este paquete» pausa los recordatorios hasta que el equipo rechace, reabra o agregue algo (D2)', async () => {
    const { sched, rows, sent } = setup([row({ id: 'a', clientDoneAt: hoursAgo(5) })]);
    expect(await sched.sendReminders(NOW)).toBe(0);
    expect(await sched.sendReminders(new Date(NOW.getTime() + 3600 * 1000))).toBe(0);
    expect(rows[0].reminderStage).toBe(0); // ni siquiera se reclamó la etapa
    // El equipo rechaza: `recomputePackage` borra `clientDoneAt` y fija la etapa de HOY (no se repite una etapa que ya pasó).
    Object.assign(rows[0], { clientDoneAt: null, status: 'REJECTED', ...planReminderAnchor({ currentAnchor: rows[0].reminderAnchor, next: rows[0].reminderAnchor, now: NOW, resetStageToToday: true }) });
    expect(rows[0].reminderStage).toBe(2);
    expect(await sched.sendReminders(NOW)).toBe(0); // hoy ya cuenta como etapa pasada
    expect(await sched.sendReminders(at('2026-12-04T18:00:00Z'))).toBe(1); // la siguiente etapa (vence hoy) sí sale
    expect(sent).toHaveLength(1);
  });

  it('cuando «Terminé» se cancela y el paquete vuelve a esperar, los recordatorios se reanudan', async () => {
    const { sched, rows, sent } = setup([row({ id: 'a', clientDoneAt: hoursAgo(5), reminderStage: 0, reminderAnchor: day('2026-12-04') })]);
    expect(await sched.sendReminders(NOW)).toBe(0);
    rows[0].clientDoneAt = null; // reabrir sin tocar la etapa (el equipo agregó un ítem sin cambiar el ancla)
    expect(await sched.sendReminders(NOW)).toBe(1);
    expect(sent).toHaveLength(1);
  });

  it('el correo recibe cuántos requerimientos esperan al auditado en ese paquete', async () => {
    const { sched, sent } = setup([row({ id: 'a' }), row({ id: 'b' })], { pending: { a: 12, b: 1 } });
    await sched.sendReminders(NOW);
    expect(sent.map((s) => [s.id, s.pending])).toEqual([['a', 12], ['b', 1]]);
  });

  it('si no se pueden contar los pendientes, el recordatorio sale igual (sin número)', async () => {
    const { sched, sent } = setup([row({ id: 'a' })], { countThrows: true });
    expect(await sched.sendReminders(NOW)).toBe(1);
    expect(sent[0].pending).toBeUndefined();
  });

  it('si el correo falla devuelve la etapa y reintenta; a los 3 intentos fallidos se rinde y no insiste cada hora', async () => {
    const { sched, rows, notifier } = setup([row({ id: 'a', reminderStage: 1, lastReminderAt: hoursAgo(100) })], { outcome: 'FAILED' });
    for (let i = 1; i < MAX_REMINDER_ATTEMPTS; i++) {
      expect(await sched.sendReminders(new Date(NOW.getTime() + i * 3600 * 1000))).toBe(0);
      expect(rows[0].reminderStage).toBe(1); // devuelta: se reintenta
      expect(rows[0].reminderFailures).toBe(i);
      expect(rows[0].lastReminderAt).toEqual(hoursAgo(100));
    }
    await sched.sendReminders(new Date(NOW.getTime() + 3 * 3600 * 1000)); // el último intento: se da por perdido
    expect(rows[0].reminderStage).toBe(2); // la etapa queda reclamada
    const calls = notifier.sendReminder.mock.calls.length;
    expect(calls).toBe(MAX_REMINDER_ATTEMPTS);
    await sched.sendReminders(new Date(NOW.getTime() + 4 * 3600 * 1000));
    expect(notifier.sendReminder.mock.calls.length).toBe(calls); // ya no insiste
  });

  it('si el correo falla y el equipo movió el ancla mientras tanto, NO se pisa la etapa que el recálculo fijó', async () => {
    const rows = [row({ id: 'a', reminderAnchor: day('2026-12-04'), reminderStage: 1 })];
    const { sched, notifier } = setup(rows, { outcome: 'FAILED' });
    notifier.sendReminder.mockImplementationOnce(async (r: Row) => {
      // Entre el reclamo y el envío fallido, el equipo agregó un ítem más próximo: el recálculo movió el ancla y fijó la etapa de hoy.
      Object.assign(rows[0], planReminderAnchor({ currentAnchor: rows[0].reminderAnchor, next: day('2026-12-02'), now: NOW }));
      expect(r.id).toBe('a');
      return 'FAILED';
    });
    await sched.sendReminders(NOW);
    expect(rows[0].reminderAnchor).toEqual(day('2026-12-02'));
    expect(rows[0].reminderStage).toBe(reminderStageFor(daysLeft(day('2026-12-02'), NOW))); // 2: la de hoy, no la «devuelta» (1)
    expect(rows[0].reminderFailures).toBe(0);
  });

  it('si no corresponde enviar (sin enlace vigente) la etapa queda reclamada y no se reintenta cada hora', async () => {
    const { sched, rows, notifier } = setup([row({ id: 'a' })], { outcome: 'SKIPPED' });
    await sched.sendReminders(NOW);
    await sched.sendReminders(new Date(NOW.getTime() + 3600 * 1000));
    expect(notifier.sendReminder).toHaveBeenCalledTimes(1);
    expect(rows[0].reminderStage).toBe(2);
  });

  it('un paquete que ya recibió su etapa y espera la siguiente no acapara el lote: se procesan más de 200 filas', async () => {
    // 300 que esperan (etapa 2 ya enviada, vencen en 3 días) con ids menores + 5 con trabajo pendiente con ids mayores.
    const waiting = Array.from({ length: 300 }, (_, i) => row({ id: `a${String(i).padStart(4, '0')}`, reminderStage: 2, reminderAnchor: day('2026-12-04') }));
    const todo = Array.from({ length: 5 }, (_, i) => row({ id: `z${i}`, reminderAnchor: day('2026-12-04') }));
    const { sched, sent } = setup([...waiting, ...todo]);
    expect(await sched.sendReminders(NOW)).toBe(5);
    expect(sent.map((s) => s.id).sort()).toEqual(['z0', 'z1', 'z2', 'z3', 'z4']);
  });

  it('solo considera paquetes con ancla entre 8 días antes y 60 días después', async () => {
    const { sched, sent } = setup([
      row({ id: 'lejos', reminderAnchor: day('2026-12-20') }), row({ id: 'vieja', status: 'OVERDUE', reminderAnchor: day('2026-09-01') }), row({ id: 'justa', reminderAnchor: day('2026-12-08') }),
    ]);
    await sched.sendReminders(NOW);
    expect(sent.map((s) => s.id)).toEqual(['justa']);
  });

  it('dos corridas a la vez no mandan el mismo recordatorio dos veces (la etapa se reclama de forma condicional)', async () => {
    const { sched, sent } = setup([row({ id: 'a' })]);
    await Promise.all([sched.sendReminders(NOW), sched.sendReminders(NOW)]);
    expect(sent).toHaveLength(1);
  });

  it('si el equipo cambia el paquete entre la consulta y el reclamo (ancla nueva), la etapa calculada con el ancla vieja no se reclama ni se envía', async () => {
    const rows = [row({ id: 'a', reminderAnchor: day('2026-12-04'), reminderStage: 0 })];
    // El ancla nueva (19 días) deja la etapa en 0, igual que antes: el reclamo solo puede fallar por la condición del ANCLA (no por la de la etapa).
    const { sched, notifier } = setup(rows, {
      afterFind: (all) => { Object.assign(all[0], planReminderAnchor({ currentAnchor: all[0].reminderAnchor, next: day('2026-12-20'), now: NOW })); },
    });
    expect(await sched.sendReminders(NOW)).toBe(0);
    expect(notifier.sendReminder).not.toHaveBeenCalled();
    expect(rows[0].reminderAnchor).toEqual(day('2026-12-20'));
    expect(rows[0].reminderStage).toBe(0); // la que fijó el recálculo, intacta
  });

  it('si el auditado pulsa «Terminé» entre la consulta y el reclamo, no se le manda el recordatorio', async () => {
    const rows = [row({ id: 'a' })];
    const { sched, notifier } = setup(rows, { afterFind: (all) => { all[0].clientDoneAt = NOW; } });
    expect(await sched.sendReminders(NOW)).toBe(0);
    expect(notifier.sendReminder).not.toHaveBeenCalled();
    expect(rows[0].reminderStage).toBe(0);
  });

  it('cuando el ancla cambia (el equipo agregó o aceptó algo) NO se repite una etapa ya pasada: se manda la siguiente cuando toca', async () => {
    const rows = [row({ id: 'a', reminderAnchor: day('2026-12-04') })];
    const { sched, sent } = setup(rows);
    await sched.sendReminders(NOW); // etapa 2 (3 días)
    expect(sent.map((s) => s.left)).toEqual([3]);
    // El equipo acepta lo más próximo: el ancla pasa al 8 (7 días). El recálculo fija la etapa de hoy (1): no se manda el «7 días» encima del de «3 días».
    Object.assign(rows[0], planReminderAnchor({ currentAnchor: rows[0].reminderAnchor, next: day('2026-12-08'), now: NOW }));
    expect(rows[0]).toMatchObject({ reminderAnchor: day('2026-12-08'), reminderStage: 1 });
    expect(await sched.sendReminders(NOW)).toBe(0);
    expect(await sched.sendReminders(at('2026-12-04T18:00:00Z'))).toBe(0); // 4 días antes: aún etapa 1
    expect(await sched.sendReminders(at('2026-12-05T18:00:00Z'))).toBe(1); // 3 días antes del 8: etapa 2, una sola vez
    expect(await sched.sendReminders(at('2026-12-05T20:00:00Z'))).toBe(0);
    expect(sent.map((s) => s.left)).toEqual([3, 3]);
  });

  it('cuando llega un ítem con fecha más próxima, el ancla se adelanta y tampoco repite la etapa de hoy', async () => {
    const rows = [row({ id: 'a', reminderAnchor: day('2026-12-08'), reminderStage: 1 })];
    const { sched, sent } = setup(rows);
    Object.assign(rows[0], planReminderAnchor({ currentAnchor: rows[0].reminderAnchor, next: day('2026-12-04'), now: NOW }));
    expect(rows[0]).toMatchObject({ reminderAnchor: day('2026-12-04'), reminderStage: 2 });
    expect(await sched.sendReminders(NOW)).toBe(0); // hoy ya cuenta la etapa de 3 días como pasada
    expect(await sched.sendReminders(at('2026-12-04T18:00:00Z'))).toBe(1); // el día del vencimiento sí
    expect(sent.map((s) => s.left)).toEqual([0]);
  });

  it('la guardia de la tarea programada evita corridas superpuestas', async () => {
    const { sched, notifier } = setup([row({ id: 'a' })]);
    let release!: () => void;
    notifier.sendReminder.mockImplementationOnce(() => new Promise((res) => { release = () => res('SENT'); }));
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'], now: NOW });
    try {
      const first = sched.reminders();
      await new Promise((r) => setImmediate(r));
      expect(await sched.reminders()).toBe(0); // la segunda ve que la primera sigue corriendo
      release();
      await first;
    } finally { jest.useRealTimers(); }
  });
});

describe('Scheduler PBC · vencidas', () => {
  it('delega en PbcItemsService.markOverdueDue (ÍTEMS, un paquete por transacción) y devuelve cuántos cambiaron', async () => {
    const { sched, items } = setup([], { overdueCount: 7 });
    expect(await sched.markOverdueDue(NOW)).toBe(7);
    expect(items.markOverdueDue).toHaveBeenCalledTimes(1);
    expect(items.markOverdueDue.mock.calls[0][0]).toEqual(NOW);
  });

  it('ya NO escribe el estado de pbc_requests (solo el recálculo bajo candado lo hace)', async () => {
    const { sched, prisma } = setup([row({ id: 'a', reminderAnchor: day('2026-11-20') })]);
    const spy = jest.spyOn(prisma.pbcRequest, 'updateMany');
    await sched.markOverdueDue(NOW);
    expect(spy).not.toHaveBeenCalled();
  });

  it('la tarea de vencidas corre aunque los avisos por correo estén apagados (es un cambio de estado, no un mensaje)', async () => {
    const { sched, items } = setup([], { enabled: false, overdueCount: 2 });
    expect(await sched.markOverdue()).toBe(2);
    expect(items.markOverdueDue).toHaveBeenCalledTimes(1);
  });

  it('un error de la tarea no la rompe: devuelve 0 y la guardia se libera para la hora siguiente', async () => {
    const { sched, items } = setup([]);
    items.markOverdueDue.mockRejectedValueOnce(new Error('BD caída'));
    expect(await sched.markOverdue()).toBe(0);
    items.markOverdueDue.mockResolvedValueOnce(3);
    expect(await sched.markOverdue()).toBe(3);
  });

  it('la guardia evita dos corridas de vencidas superpuestas', async () => {
    const { sched, items } = setup([]);
    let release!: (n: number) => void;
    items.markOverdueDue.mockImplementationOnce(() => new Promise<number>((res) => { release = res; }));
    const first = sched.markOverdue();
    await new Promise((r) => setImmediate(r));
    expect(await sched.markOverdue()).toBe(0);
    release(4);
    expect(await first).toBe(4);
    expect(items.markOverdueDue).toHaveBeenCalledTimes(1);
  });
});
