/* eslint-disable @typescript-eslint/no-explicit-any */
import { MAX_REMINDER_ATTEMPTS, PbcRemindersScheduler } from './pbc-reminders.scheduler';

const NOW = new Date('2026-12-01T18:00:00Z'); // 1 de diciembre, mediodía en El Salvador (dentro del horario de envío)
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600 * 1000);
const at = (iso: string) => new Date(iso);

type Row = {
  id: string; status: string; dueDate: Date; clientNoticesEnabled: boolean; reminderStage: number; lastReminderAt: Date | null; reminderFailures: number;
  portalTokenEncrypted: string | null; createdAt: Date; submittedAt: Date | null;
};
const row = (o: Partial<Row> & { id: string }): Row => ({
  status: 'PENDING', dueDate: day('2026-12-04'), clientNoticesEnabled: true, reminderStage: 0, lastReminderAt: null, reminderFailures: 0,
  portalTokenEncrypted: 'x', createdAt: hoursAgo(72), submittedAt: null, ...o,
});

/** BD falsa que SÍ aplica el filtro (estado, entrega, avisos, etapa, enlace, antigüedad, rango de fechas, paginación por id y `take`). */
function setup(rows: Row[], opts: { enabled?: boolean; outcome?: 'SENT' | 'SKIPPED' | 'FAILED' | ((id: string) => 'SENT' | 'SKIPPED' | 'FAILED') } = {}) {
  const sent: Array<{ id: string; left: number }> = [];
  const prisma: any = {
    pbcRequest: {
      findMany: async ({ where, take, orderBy }: any) => {
        expect(orderBy).toEqual({ id: 'asc' });
        return rows
          .filter((r) => r.id > where.id.gt && where.OR.some((c: any) => (c.status.in ? c.status.in.includes(r.status) : c.status === r.status) && (c.submittedAt === undefined || r.submittedAt === c.submittedAt))
            && r.clientNoticesEnabled === where.clientNoticesEnabled && r.reminderStage < where.reminderStage.lt
            && r.portalTokenEncrypted !== null && r.createdAt <= where.createdAt.lte && r.dueDate >= where.dueDate.gte && r.dueDate <= where.dueDate.lte)
          .sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, take).map((r) => ({ ...r })); // copias, como Prisma
      },
      updateMany: async ({ where, data }: any) => {
        const hit = rows.filter((r) => (where.id ? r.id === where.id : true) && (where.reminderStage !== undefined ? r.reminderStage === where.reminderStage : true)
          && (where.status ? r.status === where.status : true) && (where.dueDate?.lt ? r.dueDate < where.dueDate.lt : true));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      },
    },
  };
  const outcomeOf = (id: string) => (typeof opts.outcome === 'function' ? opts.outcome(id) : opts.outcome ?? 'SENT');
  const notifier: any = {
    clientNoticesEnabled: () => opts.enabled ?? true,
    sendReminder: jest.fn(async (r: Row, left: number) => { const o = outcomeOf(r.id); if (o === 'SENT') sent.push({ id: r.id, left }); return o; }),
  };
  return { sched: new PbcRemindersScheduler(prisma, notifier), rows, sent, notifier };
}

describe('Scheduler PBC · recordatorios', () => {
  it('manda el de 3 días y no lo repite en la corrida siguiente', async () => {
    const { sched, rows, sent } = setup([row({ id: 'a', dueDate: day('2026-12-04') })]);
    expect(await sched.sendReminders(NOW)).toBe(1);
    expect(sent).toEqual([{ id: 'a', left: 3 }]);
    expect(rows[0].reminderStage).toBe(2);
    expect(await sched.sendReminders(new Date(NOW.getTime() + 3600 * 1000))).toBe(0);
    expect(sent).toHaveLength(1);
  });

  it('recorre las cuatro etapas, una por día clave', async () => {
    const { sched, sent } = setup([row({ id: 'a', dueDate: day('2026-12-08') })]);
    for (const d of ['2026-12-01', '2026-12-05', '2026-12-08', '2026-12-11']) await sched.sendReminders(new Date(`${d}T18:00:00Z`));
    expect(sent.map((s) => s.left)).toEqual([7, 3, 0, -3]);
  });

  it('con el sistema caído varios días manda solo el que corresponde hoy, no los atrasados', async () => {
    const { sched, sent } = setup([row({ id: 'a', dueDate: day('2026-12-08') })]);
    await sched.sendReminders(new Date('2026-12-08T18:00:00Z'));
    expect(sent.map((s) => s.left)).toEqual([0]);
  });

  it('solo sale en horario de oficina de El Salvador (8:00 a 16:59), no a medianoche ni de madrugada', async () => {
    // 2026-12-04 06:25 UTC = 00:25 del 4 de dic en El Salvador: la etapa «vence hoy» ya cambió, pero el correo espera.
    const { sched, sent } = setup([row({ id: 'a', dueDate: day('2026-12-04') })]);
    expect(await sched.sendReminders(at('2026-12-04T06:25:00Z'))).toBe(0);
    expect(await sched.sendReminders(at('2026-12-04T13:59:00Z'))).toBe(0); // 7:59 local
    expect(sent).toHaveLength(0);
    expect(await sched.sendReminders(at('2026-12-04T14:00:00Z'))).toBe(1); // 8:00 local
    const late = setup([row({ id: 'b', dueDate: day('2026-12-04') })]);
    expect(await late.sched.sendReminders(at('2026-12-04T23:00:00Z'))).toBe(0); // 17:00 local: ya pasó el horario
  });

  it('no recuerda una solicitud recién creada (el equipo acaba de mandar el enlace)', async () => {
    const { sched, sent } = setup([row({ id: 'a', createdAt: hoursAgo(2) })]);
    expect(await sched.sendReminders(NOW)).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it('respeta la exclusión por solicitud y el interruptor general', async () => {
    const off = setup([row({ id: 'a', clientNoticesEnabled: false })]);
    expect(await off.sched.sendReminders(NOW)).toBe(0);
    const global = setup([row({ id: 'b' })], { enabled: false });
    expect(await global.sched.sendReminders(NOW)).toBe(0);
    expect(global.notifier.sendReminder).not.toHaveBeenCalled();
  });

  it('recuerda pendientes, vencidas y RECHAZADAS (el rechazo reabre la solicitud), y nunca a quien ya entregó ni a una aceptada', async () => {
    const { sched, sent } = setup([
      row({ id: 'sub', status: 'SUBMITTED' }), row({ id: 'acc', status: 'ACCEPTED' }), row({ id: 'rej', status: 'REJECTED', submittedAt: hoursAgo(30) }),
      row({ id: 'entregada-vencida', status: 'OVERDUE', dueDate: day('2026-11-28'), submittedAt: hoursAgo(10) }),
      row({ id: 'pen' }), row({ id: 'ven', status: 'OVERDUE', dueDate: day('2026-11-28') }),
    ]);
    await sched.sendReminders(NOW);
    expect(sent.map((s) => s.id).sort()).toEqual(['pen', 'rej', 'ven']);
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

  it('si no corresponde enviar (sin enlace vigente) la etapa queda reclamada y no se reintenta cada hora', async () => {
    const { sched, rows, notifier } = setup([row({ id: 'a' })], { outcome: 'SKIPPED' });
    await sched.sendReminders(NOW);
    await sched.sendReminders(new Date(NOW.getTime() + 3600 * 1000));
    expect(notifier.sendReminder).toHaveBeenCalledTimes(1);
    expect(rows[0].reminderStage).toBe(2);
  });

  it('una solicitud que ya recibió su etapa y espera la siguiente no acapara el lote: se procesan más de 200 filas', async () => {
    // 300 que esperan (etapa 2 ya enviada, vencen en 3 días) con ids menores + 5 con trabajo pendiente con ids mayores.
    const waiting = Array.from({ length: 300 }, (_, i) => row({ id: `a${String(i).padStart(4, '0')}`, reminderStage: 2, dueDate: day('2026-12-04') }));
    const todo = Array.from({ length: 5 }, (_, i) => row({ id: `z${i}`, dueDate: day('2026-12-04') }));
    const { sched, sent } = setup([...waiting, ...todo]);
    expect(await sched.sendReminders(NOW)).toBe(5);
    expect(sent.map((s) => s.id).sort()).toEqual(['z0', 'z1', 'z2', 'z3', 'z4']);
  });

  it('solo considera solicitudes entre 8 días antes y 60 días después del vencimiento', async () => {
    const { sched, sent } = setup([row({ id: 'lejos', dueDate: day('2026-12-20') }), row({ id: 'vieja', status: 'OVERDUE', dueDate: day('2026-09-01') }), row({ id: 'justa', dueDate: day('2026-12-08') })]);
    await sched.sendReminders(NOW);
    expect(sent.map((s) => s.id)).toEqual(['justa']);
  });

  it('dos corridas a la vez no mandan el mismo recordatorio dos veces (la etapa se reclama de forma condicional)', async () => {
    const { sched, sent } = setup([row({ id: 'a' })]);
    await Promise.all([sched.sendReminders(NOW), sched.sendReminders(NOW)]);
    expect(sent).toHaveLength(1);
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
  it('pasa a «vencida» las pendientes cuya fecha ya terminó, y solo esas', async () => {
    const { sched, rows } = setup([
      row({ id: 'ayer', dueDate: day('2026-11-30') }),
      row({ id: 'hoy', dueDate: day('2026-12-01') }),
      row({ id: 'mañana', dueDate: day('2026-12-02') }),
      row({ id: 'entregada', status: 'SUBMITTED', dueDate: day('2026-11-20') }),
      row({ id: 'aceptada', status: 'ACCEPTED', dueDate: day('2026-11-20') }),
    ]);
    expect(await sched.markOverdueDue(NOW)).toBe(1);
    const st = Object.fromEntries(rows.map((r) => [r.id, r.status]));
    expect(st).toEqual({ ayer: 'OVERDUE', hoy: 'PENDING', mañana: 'PENDING', entregada: 'SUBMITTED', aceptada: 'ACCEPTED' });
  });
});
