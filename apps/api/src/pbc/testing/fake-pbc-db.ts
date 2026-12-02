/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Base de datos FALSA en memoria para las pruebas de los paquetes e ítems del portal PBC (fase F2). Solo implementa lo que usan `PbcService`,
 * `PbcItemsService`, `PbcEventsService` y `pbc-package-lock.ts`. Lo que SÍ imita (porque las pruebas dependen de ello):
 *  - `$transaction` ejecuta las transacciones de una en una (como el candado de fila) y las DESHACE si la función lanza;
 *  - `$queryRaw` de `SELECT … FOR UPDATE` (sin efecto: la serialización ya la da `$transaction`) y del `UPDATE … "eventSeq"` de la bitácora;
 *  - `where` con igualdad, `in`, `notIn`, `lt/lte/gt/gte`, `not`, `AND/OR`, `some` y filtros por relación (`package`, `audit`, `request`, `team`);
 *  - `select`/`include` (incluido `_count`), `orderBy`, `take`/`skip`, `createMany({ skipDuplicates })`, `updateMany` con `increment` y `groupBy`.
 * Lo que NO imita: claves foráneas, únicos ni restricciones CHECK. Eso lo prueba el spec de integración contra Postgres real (paso P13).
 */
type Row = Record<string, any>;

const RELATIONS: Record<string, Record<string, { model: string; many: boolean; match: (parent: Row, child: Row) => boolean }>> = {
  pbcRequest: {
    audit:    { model: 'audit', many: false, match: (p, c) => c.id === p.auditId },
    messages: { model: 'pbcMessage', many: true, match: (p, c) => c.requestId === p.id },
    items:    { model: 'pbcItem', many: true, match: (p, c) => c.packageId === p.id },
    files:    { model: 'pbcFile', many: true, match: (p, c) => c.requestId === p.id },
    events:   { model: 'pbcPackageEvent', many: true, match: (p, c) => c.packageId === p.id },
  },
  pbcItem: {
    package:  { model: 'pbcRequest', many: false, match: (p, c) => c.id === p.packageId },
    files:    { model: 'pbcFile', many: true, match: (p, c) => c.itemId === p.id },
    messages: { model: 'pbcMessage', many: true, match: (p, c) => c.itemId === p.id },
  },
  pbcFile: { request: { model: 'pbcRequest', many: false, match: (p, c) => c.id === p.requestId } },
  pbcTemplate: { items: { model: 'pbcTemplateItem', many: true, match: (p, c) => c.templateId === p.id } },
};

const DEFAULTS: Record<string, () => Row> = {
  pbcRequest: () => ({
    status: 'PENDING', formatVersion: 0, eventSeq: 0, reminderStage: 0, reminderFailures: 0, clientNoticesEnabled: true, fileUrls: [],
    portalOtpAttempts: 0, portalOtpFailuresHour: 0, portalOtpSentCount: 0, portalLockCount: 0, clientDoneAt: null, reminderAnchor: null,
    submittedAt: null, acceptedAt: null, rejectionReason: null, requestedToName: null, templateId: null, lastClientNoticeAt: null, lastRejectNoticeAt: null,
    portalOtpHash: null, portalOtpExpiresAt: null, portalOtpWindowStart: null, portalOtpLastSentAt: null, portalLockedUntil: null, inviteSentAt: null, lastReminderAt: null,
  }),
  pbcItem: () => ({
    position: 0, code: null, section: null, description: '', priority: 'MEDIUM', status: 'PENDING', origin: 'MANUAL', templateItemId: null, submittedAt: null,
    submittedByEmail: null, acceptedAt: null, reviewedAt: null, reviewedById: null, rejectionReason: null, rejectionCount: 0, notApplicableReason: null,
  }),
  pbcMessage: () => ({ senderName: null, isAuditor: false, attachmentUrls: [], itemId: null }),
  pbcFile: () => ({ messageId: null, itemId: null, round: 0, submitted: false, scanStatus: 'CLEAN' }),
  pbcPackageEvent: () => ({ itemId: null, actorUserId: null, actorEmail: null, ip: null, userAgent: null, detail: null }),
  pbcTemplate: () => ({ active: true, description: null, auditTypes: [], subtypes: [] }),
  pbcTemplateItem: () => ({ position: 0, code: null, section: null, description: '', priority: 'MEDIUM', dueOffsetDays: null }),
  pbcPortalSession: () => ({ revokedAt: null }),
  audit: () => ({ isInvestigationMode: false, team: [], leadAuditorId: null }),
  user: () => ({ active: true }),
};

const isDate = (v: unknown): v is Date => v instanceof Date;
const norm = (v: unknown) => (isDate(v) ? v.getTime() : v);
const same = (a: unknown, b: unknown) => norm(a) === norm(b);

export function createFakePbcDb(initial: Partial<Record<string, Row[]>> = {}) {
  const db: Record<string, Row[]> = {
    audit: [], user: [], pbcRequest: [], pbcItem: [], pbcMessage: [], pbcFile: [], pbcPackageEvent: [], pbcTemplate: [], pbcTemplateItem: [], pbcPortalSession: [],
  };
  for (const [k, rows] of Object.entries(initial)) db[k] = (rows ?? []).map((r) => ({ ...(DEFAULTS[k]?.() ?? {}), ...r }));
  let n = 0;
  const nextId = (model: string) => `${model}_${++n}`;

  function matches(model: string, row: Row, where: Row = {}): boolean {
    return Object.entries(where).every(([key, cond]) => {
      if (cond === undefined) return true;
      if (key === 'AND') return (Array.isArray(cond) ? cond : [cond]).every((w: Row) => matches(model, row, w));
      if (key === 'OR') return (cond as Row[]).some((w) => matches(model, row, w));
      if (key === 'NOT') return !(Array.isArray(cond) ? cond : [cond]).some((w: Row) => matches(model, row, w));
      const rel = RELATIONS[model]?.[key];
      if (rel) {
        const kids = db[rel.model].filter((c) => rel.match(row, c));
        if (rel.many) return cond.some ? kids.some((c) => matches(rel.model, c, cond.some)) : true;
        return kids.length > 0 && matches(rel.model, kids[0], cond);
      }
      if (model === 'audit' && key === 'team') return (row.team ?? []).some((m: Row) => matches('team', m, cond.some));
      const v = row[key];
      if (cond === null || typeof cond !== 'object' || isDate(cond) || Array.isArray(cond)) return same(v, cond);
      return Object.entries(cond).every(([op, arg]) => {
        switch (op) {
          case 'equals': return same(v, arg);
          case 'in': return (arg as unknown[]).some((x) => same(v, x));
          case 'notIn': return !(arg as unknown[]).some((x) => same(v, x));
          case 'not': return !same(v, arg);
          case 'lt': return v != null && (norm(v) as number) < (norm(arg) as number);
          case 'lte': return v != null && (norm(v) as number) <= (norm(arg) as number);
          case 'gt': return v != null && (norm(v) as number) > (norm(arg) as number);
          case 'gte': return v != null && (norm(v) as number) >= (norm(arg) as number);
          default: throw new Error(`fake-pbc-db: operador no soportado «${op}»`);
        }
      });
    });
  }

  function sorted(rows: Row[], orderBy?: Row | Row[]): Row[] {
    if (!orderBy) return rows;
    const keys = (Array.isArray(orderBy) ? orderBy : [orderBy]).map((o) => Object.entries(o)[0] as [string, 'asc' | 'desc']);
    return [...rows].sort((a, b) => {
      for (const [k, dir] of keys) {
        const x = norm(a[k]) as any; const y = norm(b[k]) as any;
        if (x === y) continue;
        const r = x == null ? -1 : y == null ? 1 : x < y ? -1 : 1;
        return dir === 'desc' ? -r : r;
      }
      return 0;
    });
  }

  function project(model: string, row: Row, opts: { select?: Row; include?: Row } = {}): Row {
    const out: Row = opts.select ? {} : { ...row };
    const wanted = opts.select ?? opts.include ?? {};
    for (const [key, arg] of Object.entries(wanted)) {
      if (key === '_count') {
        const counts: Row = {};
        for (const rel of Object.keys((arg as Row).select)) {
          const r = RELATIONS[model][rel];
          counts[rel] = db[r.model].filter((c) => r.match(row, c)).length;
        }
        out._count = counts;
        continue;
      }
      const rel = RELATIONS[model]?.[key];
      if (rel && arg) {
        const sub = arg === true ? {} : (arg as Row);
        let kids = db[rel.model].filter((c) => rel.match(row, c));
        kids = sorted(kids, sub.orderBy);
        if (sub.take) kids = kids.slice(0, sub.take);
        const shaped = kids.map((c) => project(rel.model, c, { select: sub.select, include: sub.include }));
        out[key] = rel.many ? shaped : shaped[0] ?? null;
      } else if (opts.select && arg) out[key] = row[key]; // true, o un select anidado de un campo que no es relación (p. ej. `team`)
    }
    return out;
  }

  function applyData(row: Row, data: Row) {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && !isDate(v) && !Array.isArray(v) && 'increment' in v) row[k] = (row[k] ?? 0) + (v as any).increment;
      else if (v !== undefined) row[k] = v;
    }
    row.updatedAt = new Date();
  }

  const select = (model: string) => db[model];

  function delegate(model: string): Row {
    const find = (args: Row = {}) => {
      let rows = sorted(select(model).filter((r) => matches(model, r, args.where)), args.orderBy);
      if (args.skip) rows = rows.slice(args.skip);
      if (args.take) rows = rows.slice(0, args.take);
      return rows.map((r) => project(model, r, args));
    };
    const insert = (data: Row): Row => {
      const row: Row = { id: nextId(model), createdAt: new Date(), updatedAt: new Date(), ...(DEFAULTS[model]?.() ?? {}), ...data };
      select(model).push(row);
      return row;
    };
    return {
      findMany: async (args?: Row) => find(args),
      findFirst: async (args?: Row) => find({ ...args, take: 1 })[0] ?? null,
      findFirstOrThrow: async (args?: Row) => { const r = find({ ...args, take: 1 })[0]; if (!r) throw new Error('No encontrado'); return r; },
      findUnique: async (args: Row) => find({ ...args, take: 1 })[0] ?? null,
      findUniqueOrThrow: async (args: Row) => { const r = find({ ...args, take: 1 })[0]; if (!r) throw new Error('No encontrado'); return r; },
      count: async (args: Row = {}) => select(model).filter((r) => matches(model, r, args.where)).length,
      create: async (args: Row) => project(model, insert(args.data), args),
      createMany: async ({ data, skipDuplicates }: Row) => {
        let count = 0;
        for (const d of data as Row[]) {
          if (skipDuplicates && d.id && select(model).some((r) => r.id === d.id)) continue;
          insert(d); count++;
        }
        return { count };
      },
      update: async (args: Row) => {
        const row = select(model).find((r) => matches(model, r, args.where));
        if (!row) throw new Error('No encontrado');
        applyData(row, args.data);
        return project(model, row, args);
      },
      updateMany: async ({ where, data }: Row) => {
        const hit = select(model).filter((r) => matches(model, r, where));
        hit.forEach((r) => applyData(r, data));
        return { count: hit.length };
      },
      deleteMany: async ({ where }: Row = {}) => {
        const keep = select(model).filter((r) => !matches(model, r, where));
        const count = select(model).length - keep.length;
        db[model] = keep;
        return { count };
      },
      groupBy: async ({ by, where, _count }: Row) => {
        const groups = new Map<string, Row>();
        for (const r of select(model).filter((x) => matches(model, x, where))) {
          const key = by.map((b: string) => String(r[b])).join('|');
          const g = groups.get(key) ?? { ...Object.fromEntries(by.map((b: string) => [b, r[b]])), _count: { id: 0 } };
          g._count.id += _count ? 1 : 0;
          groups.set(key, g);
        }
        return [...groups.values()];
      },
    };
  }

  const delegates = Object.fromEntries(Object.keys(db).map((m) => [m, delegate(m)]));

  async function queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
    const sql = strings.join('?');
    if (/FOR UPDATE/.test(sql)) return [];
    if (/UPDATE pbc_requests SET "eventSeq"/.test(sql)) {
      const [by, id] = values as [number, string];
      const row = db.pbcRequest.find((r) => r.id === id);
      if (!row) return [];
      row.eventSeq += by;
      return [{ eventSeq: row.eventSeq }];
    }
    throw new Error(`fake-pbc-db: SQL no soportado: ${sql}`);
  }

  let chain: Promise<unknown> = Promise.resolve();
  const tx: Row = { ...delegates, $queryRaw: queryRaw, $transaction: async (cb: (t: Row) => Promise<unknown>) => cb(tx) };
  const root: Row = {
    ...delegates,
    db,
    $queryRaw: queryRaw,
    /** Una transacción a la vez; si la función lanza, la base vuelve a como estaba al empezar. */
    $transaction: (cb: (t: Row) => Promise<unknown>) => {
      const run = async () => {
        const snapshot = structuredClone(db);
        try { return await cb(tx); } catch (err) {
          for (const k of Object.keys(db)) db[k] = snapshot[k];
          throw err;
        }
      };
      const result = chain.then(run, run);
      chain = result.catch(() => undefined);
      return result;
    },
  };
  // Los delegados de `root` y `tx` leen siempre `db[model]` (se reasigna al deshacer): ver `select()`.
  return root as any;
}

/** Fecha `AAAA-MM-DD` a las 00:00 UTC, como `dueDate` en la base. */
export const day = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);

/** Día de hoy en El Salvador desplazado `n` días (fecha de calendario, 00:00 UTC). */
export function dayFromToday(n: number): Date {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/El_Salvador', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return new Date(Date.parse(`${today}T00:00:00Z`) + n * 24 * 3600 * 1000);
}
