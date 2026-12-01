/* eslint-disable @typescript-eslint/no-explicit-any */
import { PbcRemindersScheduler } from './pbc-reminders.scheduler';

const NOW = new Date('2026-12-01T18:00:00Z'); // 1 de diciembre, mediodía en El Salvador
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600 * 1000);

type Row = { id: string; status: string; dueDate: Date; clientNoticesEnabled: boolean; reminderStage: number; lastReminderAt: Date | null; portalTokenEncrypted: string | null; createdAt: Date };
const row = (o: Partial<Row> & { id: string }): Row => ({ status: 'PENDING', dueDate: day('2026-12-04'), clientNoticesEnabled: true, reminderStage: 0, lastReminderAt: null, portalTokenEncrypted: 'x', createdAt: hoursAgo(72), ...o });

/** BD falsa: solo el filtro que usa el scheduler (estado, avisos, etapa, enlace, antigüedad y fecha). */
function setup(rows: Row[], opts: { enabled?: boolean; sendOk?: boolean } = {}) {
  const sent: Array<{ id: string; left: number }> = [];
  const prisma: any = {
    pbcRequest: {
      findMany: async ({ where }: any) => rows.filter((r) =>
        where.status.in.includes(r.status) && r.clientNoticesEnabled === where.clientNoticesEnabled && r.reminderStage < where.reminderStage.lt
        && r.portalTokenEncrypted !== null && r.createdAt <= where.createdAt.lte && r.dueDate >= where.dueDate.gte),
      updateMany: async ({ where, data }: any) => {
        const hit = rows.filter((r) => (where.id ? r.id === where.id : true) && (where.reminderStage !== undefined ? r.reminderStage === where.reminderStage : true)
          && (where.status ? r.status === where.status : true) && (where.dueDate?.lt ? r.dueDate < where.dueDate.lt : true));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      },
    },
  };
  const notifier: any = {
    clientNoticesEnabled: () => opts.enabled ?? true,
    sendReminder: jest.fn(async (r: Row, left: number) => { if (opts.sendOk === false) return false; sent.push({ id: r.id, left }); return true; }),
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
    await sched.sendReminders(new Date('2026-12-08T18:00:00Z')); // nunca se corrió antes: salta a la etapa 3
    expect(sent.map((s) => s.left)).toEqual([0]);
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

  it('solo recuerda solicitudes pendientes o vencidas (no entregadas, aceptadas ni rechazadas)', async () => {
    const { sched, sent } = setup([
      row({ id: 'sub', status: 'SUBMITTED' }), row({ id: 'acc', status: 'ACCEPTED' }), row({ id: 'rej', status: 'REJECTED' }),
      row({ id: 'pen' }), row({ id: 'ven', status: 'OVERDUE', dueDate: day('2026-11-28') }),
    ]);
    await sched.sendReminders(NOW);
    expect(sent.map((s) => s.id).sort()).toEqual(['pen', 'ven']);
  });

  it('si el correo no sale, devuelve la etapa para reintentar y no cuenta el envío', async () => {
    const { sched, rows } = setup([row({ id: 'a', reminderStage: 1, lastReminderAt: hoursAgo(100) })], { sendOk: false });
    expect(await sched.sendReminders(NOW)).toBe(0);
    expect(rows[0].reminderStage).toBe(1);
    expect(rows[0].lastReminderAt).toEqual(hoursAgo(100));
  });

  it('dos corridas a la vez no mandan el mismo recordatorio dos veces (la etapa se reclama de forma condicional)', async () => {
    const { sched, sent } = setup([row({ id: 'a' })]);
    await Promise.all([sched.sendReminders(NOW), sched.sendReminders(NOW)]);
    expect(sent).toHaveLength(1);
  });

  it('la guardia de la tarea programada evita corridas superpuestas', async () => {
    const { sched, notifier } = setup([row({ id: 'a' })]);
    let release!: () => void;
    notifier.sendReminder.mockImplementationOnce(() => new Promise((res) => { release = () => res(true); }));
    const first = sched.reminders();
    await new Promise((r) => setImmediate(r));
    expect(await sched.reminders()).toBe(0); // la segunda ve que la primera sigue corriendo
    release();
    await first;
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
