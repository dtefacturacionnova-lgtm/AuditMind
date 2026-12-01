/* eslint-disable @typescript-eslint/no-explicit-any */
import { ConflictException, ForbiddenException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { copyName, matchTemplate, PbcTemplatesService } from './pbc-templates.service';

const ORG = 'org1';
const OTHER = 'org2';
const user = { id: 'u1', organizationId: ORG, email: 'a@x.com', name: 'Aud', role: 'AUDIT_MANAGER' } as any;
const otherOrgUser = { ...user, id: 'u9', organizationId: OTHER } as any;
const cae = { ...user, id: 'u7', role: 'CAE' } as any;

const DAY = 24 * 3600 * 1000;
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** BD falsa en memoria: solo lo que usa PbcTemplatesService. `$transaction` deshace todo si el callback lanza (como Postgres). */
function fakePrisma() {
  const state = {
    templates: [] as any[],
    items: [] as any[],
    requests: [] as any[],
    pkgItems: [] as any[],
    audits: [] as any[],
  };
  let n = 0;
  const hooks = { failCreateManyItems: false, raceName: null as string | null, lockCalls: 0 };

  const match = (r: any, where: any = {}) =>
    Object.entries(where).every(([k, v]: [string, any]) => {
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('not' in v) return r[k] !== v.not;
        if ('notIn' in v) return !v.notIn.includes(r[k]);
        if ('in' in v) return v.in.includes(r[k]);
        if ('startsWith' in v) return String(r[k]).startsWith(v.startsWith);
        return true;
      }
      return r[k] === v;
    });
  const dup = (orgId: string, name: string, exceptId?: string) => state.templates.some((t) => t.organizationId === orgId && t.name === name && t.id !== exceptId);
  const p2002 = () => Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
  const sortItems = (rows: any[]) => [...rows].sort((a, b) => a.position - b.position || a.createdAt - b.createdAt);
  const proj = (r: any, select?: any) => {
    if (!select) return { ...r };
    const o: any = {};
    for (const k of Object.keys(select)) if (select[k] === true) o[k] = r[k];
    return o;
  };

  const prisma: any = {
    state, hooks,
    audit: {
      findFirst: async ({ where }: any) => state.audits.find((a) => a.id === where.id && a.organizationId === where.organizationId) ?? null,
    },
    pbcRequest: {
      findFirst: async ({ where, select }: any) => { const r = state.requests.find((x) => match(x, where)); return r ? proj(r, select) : null; },
    },
    pbcItem: {
      findMany: async ({ where }: any) => sortItems(state.pkgItems.filter((x) => match(x, where))).map((r) => ({ ...r })),
    },
    pbcTemplate: {
      findFirst: async ({ where, select, include }: any) => {
        const t = state.templates.find((x) => match(x, where));
        if (!t) return null;
        const out: any = proj(t, select);
        if (include?.items) out.items = sortItems(state.items.filter((i) => i.templateId === t.id)).map((i) => proj(i, include.items.select));
        return out;
      },
      findMany: async ({ where, select, include }: any) =>
        state.templates.filter((x) => match(x, where)).sort((a, b) => a.name.localeCompare(b.name)).map((t) => {
          const out: any = proj(t, select);
          if (include?._count) out._count = { items: state.items.filter((i) => i.templateId === t.id).length };
          return out;
        }),
      create: async ({ data, select }: any) => {
        if (dup(data.organizationId, data.name) || hooks.raceName === data.name) throw p2002();
        const t = { id: `t${++n}`, createdAt: new Date(), updatedAt: new Date(), description: null, ...data };
        state.templates.push(t);
        return proj(t, select);
      },
      updateMany: async ({ where, data }: any) => {
        const hit = state.templates.filter((x) => match(x, where));
        if (data.name !== undefined && hit.some((t) => dup(t.organizationId, data.name, t.id))) throw p2002();
        hit.forEach((t) => Object.assign(t, data));
        return { count: hit.length };
      },
      update: async ({ where, data }: any) => { const t = state.templates.find((x) => x.id === where.id)!; Object.assign(t, data); return { ...t }; },
      deleteMany: async ({ where }: any) => {
        const hit = state.templates.filter((x) => match(x, where));
        state.templates = state.templates.filter((x) => !hit.includes(x));
        state.items = state.items.filter((i) => !hit.some((t) => t.id === i.templateId)); // ON DELETE CASCADE
        return { count: hit.length };
      },
    },
    pbcTemplateItem: {
      findMany: async ({ where, select }: any) => state.items.filter((x) => match(x, where)).map((r) => proj(r, select)),
      createMany: async ({ data }: any) => {
        if (hooks.failCreateManyItems) throw new Error('fallo al crear ítems');
        data.forEach((d: any) => state.items.push({ id: `i${++n}`, createdAt: new Date(n), updatedAt: new Date(), description: '', ...d }));
        return { count: data.length };
      },
      updateMany: async ({ where, data }: any) => {
        const hit = state.items.filter((x) => match(x, where));
        hit.forEach((i) => Object.assign(i, data));
        return { count: hit.length };
      },
      deleteMany: async ({ where }: any) => {
        const hit = state.items.filter((x) => match(x, where));
        state.items = state.items.filter((x) => !hit.includes(x));
        return { count: hit.length };
      },
    },
    $queryRaw: async () => { hooks.lockCalls++; return []; },
    $transaction: async (cb: any) => {
      const snapshot = structuredClone({ templates: state.templates, items: state.items });
      try {
        return await cb(prisma);
      } catch (e) {
        state.templates = snapshot.templates;
        state.items = snapshot.items;
        throw e;
      }
    },
  };
  return prisma;
}

function setup() {
  const prisma = fakePrisma();
  return { svc: new PbcTemplatesService(prisma), prisma, state: prisma.state, hooks: prisma.hooks };
}
const item = (title: string, extra: any = {}) => ({ title, ...extra });
const create = (svc: PbcTemplatesService, name: string, extra: any = {}, u = user) => svc.create({ name, ...extra }, u);
const expectStatus = async (p: Promise<unknown>, cls: any, msg?: RegExp) => {
  const e: any = await p.then(() => null, (x) => x);
  expect(e).toBeInstanceOf(cls);
  if (msg) expect(e.message).toMatch(msg);
};

describe('PbcTemplatesService · funciones puras', () => {
  it('matchTemplate: exact / type / generic / other', () => {
    expect(matchTemplate({ auditTypes: [], subtypes: [] }, 'FISCAL')).toBe('generic');
    expect(matchTemplate({ auditTypes: ['FISCAL'], subtypes: [] }, 'FISCAL')).toBe('exact');
    expect(matchTemplate({ auditTypes: ['FISCAL'], subtypes: [] }, 'FISCAL', 'Renta')).toBe('exact'); // sin subtipos = cualquiera
    expect(matchTemplate({ auditTypes: ['FISCAL'], subtypes: ['renta'] }, 'FISCAL', ' RENTA ')).toBe('exact');
    expect(matchTemplate({ auditTypes: ['FISCAL'], subtypes: ['IVA'] }, 'FISCAL', 'Renta')).toBe('type');
    expect(matchTemplate({ auditTypes: ['FISCAL'], subtypes: ['IVA'] }, 'FISCAL')).toBe('exact'); // no se pidió subtipo
    expect(matchTemplate({ auditTypes: ['AML'], subtypes: [] }, 'FISCAL')).toBe('other');
    expect(matchTemplate({ auditTypes: ['AML'], subtypes: [] })).toBe('other');
  });

  it('copyName: sufijos sucesivos y respeta los 150 caracteres', () => {
    expect(copyName('Base', new Set(['Base']))).toBe('Base (copia)');
    expect(copyName('Base', new Set(['Base (copia)']))).toBe('Base (copia 2)');
    expect(copyName('Base', new Set(['Base (copia)', 'Base (copia 2)']))).toBe('Base (copia 3)');
    const long = 'x'.repeat(150);
    const c = copyName(long, new Set([long]))!;
    expect(c.length).toBeLessThanOrEqual(150);
    expect(c.endsWith(' (copia)')).toBe(true);
    const all = new Set<string>([long]);
    for (let i = 0; i < 5; i++) all.add(copyName(long, all)!);
    expect(all.size).toBe(6); // ninguna se repite aunque el nombre base se recorte
    expect([...all].every((x) => x.length <= 150)).toBe(true);
  });
});

describe('PbcTemplatesService · crear y limpiar texto', () => {
  it('crea con ítems en el orden recibido, prioridad por defecto MEDIUM y organización/creador del usuario', async () => {
    const { svc, state } = setup();
    const t: any = await create(svc, 'Auditoría fiscal ISR', {
      description: 'Lista estándar', auditTypes: ['FISCAL', 'FISCAL'], subtypes: ['Renta', 'renta', ' IVA '],
      items: [item('Balance general', { section: 'Estados', code: 'A1', dueOffsetDays: -5, priority: 'HIGH' }), item('Libros de IVA')],
    });
    expect(t.organizationId).toBe(ORG);
    expect(t.createdById).toBe('u1');
    expect(t.auditTypes).toEqual(['FISCAL']);           // sin repetir
    expect(t.subtypes).toEqual(['Renta', 'IVA']);       // sin repetir (sin distinguir mayúsculas) y recortados
    expect(t.itemCount).toBe(2);
    expect(t.items.map((i: any) => [i.title, i.position, i.priority, i.dueOffsetDays])).toEqual([
      ['Balance general', 0, 'HIGH', -5], ['Libros de IVA', 1, 'MEDIUM', null],
    ]);
    expect(state.templates).toHaveLength(1);
  });

  it('una plantilla en blanco es válida', async () => {
    const { svc } = setup();
    const t: any = await create(svc, 'Vacía');
    expect(t.itemCount).toBe(0);
    expect(t.auditTypes).toEqual([]);
  });

  it('limpia el texto con cleanText: marcas de dirección, control, NFC y espacios', async () => {
    const { svc } = setup();
    const t: any = await create(svc, '  Plan‮ ninja  ', { description: 'a\u0000b​c', items: [item('‮título\u0007 ok ', { code: ' C-1‏ ', section: ' Sec⁦ ' })] });
    expect(t.name).toBe('Plan ninja');
    expect(t.description).toBe('abc');
    expect(t.items[0]).toMatchObject({ title: 'título ok', code: 'C-1', section: 'Sec' });
  });

  it('un título que queda vacío tras limpiar, o demasiado largo, es 422 con el número de ítem', async () => {
    const { svc, state } = setup();
    await expectStatus(create(svc, 'A', { items: [item('ok'), item(' ​ ')] }), UnprocessableEntityException, /Ítem 2/);
    await expectStatus(create(svc, 'B', { items: [item('x'.repeat(301))] }), UnprocessableEntityException, /Ítem 1 \(título\)/);
    await expectStatus(create(svc, 'C', { items: [item('ok', { code: 'c'.repeat(21) })] }), UnprocessableEntityException, /código/);
    await expectStatus(create(svc, '​'), UnprocessableEntityException, /nombre/i);
    await expectStatus(create(svc, 'n'.repeat(151)), UnprocessableEntityException);
    expect(state.templates).toHaveLength(0);
    expect(state.items).toHaveLength(0);
  });

  it('más de 300 ítems → 422; plazo fuera de rango o no entero → 422; ids de ítem en el alta → 422', async () => {
    const { svc } = setup();
    await expectStatus(create(svc, 'M', { items: Array.from({ length: 301 }, (_, i) => item(`i${i}`)) }), UnprocessableEntityException, /300/);
    await expectStatus(create(svc, 'M2', { items: [item('a', { dueOffsetDays: 366 })] }), UnprocessableEntityException, /plazo/);
    await expectStatus(create(svc, 'M3', { items: [item('a', { dueOffsetDays: -366 })] }), UnprocessableEntityException);
    await expectStatus(create(svc, 'M4', { items: [item('a', { dueOffsetDays: 1.5 })] }), UnprocessableEntityException);
    await expectStatus(create(svc, 'M5', { items: [item('a', { id: 'x' })] }), UnprocessableEntityException, /ids/);
    const ok: any = await create(svc, 'M6', { items: Array.from({ length: 300 }, (_, i) => item(`i${i}`, { dueOffsetDays: i % 2 ? 365 : -365 })) });
    expect(ok.itemCount).toBe(300);
  });

  it('el nombre es único POR ORGANIZACIÓN: repetido → 409; otra organización puede usar el mismo', async () => {
    const { svc } = setup();
    await create(svc, 'Plantilla X');
    await expectStatus(create(svc, 'Plantilla X'), ConflictException, /ya existe/i);
    await expectStatus(create(svc, ' Plantilla X '), ConflictException); // se compara ya limpio
    const other: any = await create(svc, 'Plantilla X', {}, otherOrgUser);
    expect(other.organizationId).toBe(OTHER);
  });

  it('carrera: si la base rechaza el nombre (P2002) tras la comprobación previa, responde 409 y no deja nada a medias', async () => {
    const { svc, state, hooks } = setup();
    hooks.raceName = 'Carrera';
    await expectStatus(create(svc, 'Carrera', { items: [item('a')] }), ConflictException, /ya existe/i);
    expect(state.templates).toHaveLength(0);
    expect(state.items).toHaveLength(0);
  });

  it('si falla la creación de los ítems, la plantilla tampoco queda (una transacción)', async () => {
    const { svc, state, hooks } = setup();
    hooks.failCreateManyItems = true;
    await expect(create(svc, 'T', { items: [item('a')] })).rejects.toThrow('fallo al crear ítems');
    expect(state.templates).toHaveLength(0);
  });
});

describe('PbcTemplatesService · listar y consultar', () => {
  async function seed(svc: PbcTemplatesService) {
    await create(svc, 'Zeta genérica', { items: [item('a')] });
    await create(svc, 'Beta AML', { auditTypes: ['AML'] });
    await create(svc, 'Alfa fiscal IVA', { auditTypes: ['FISCAL'], subtypes: ['IVA'] });
    await create(svc, 'Gamma fiscal renta', { auditTypes: ['FISCAL'], subtypes: ['Renta'] });
    await create(svc, 'Delta fiscal', { auditTypes: ['FISCAL'] });
    await create(svc, 'Apagada', { auditTypes: ['FISCAL'] });
    await svc.update((await svc.list(user, { includeInactive: true })).find((t) => t.name === 'Apagada')!.id, { active: false }, user);
    await create(svc, 'Ajena', { auditTypes: ['FISCAL'] }, otherOrgUser);
  }

  it('solo plantillas de la organización y activas por defecto; con itemCount', async () => {
    const { svc } = setup();
    await seed(svc);
    const rows = await svc.list(user);
    expect(rows.map((r) => r.name)).not.toContain('Ajena');
    expect(rows.map((r) => r.name)).not.toContain('Apagada');
    expect(rows.find((r) => r.name === 'Zeta genérica')!.itemCount).toBe(1);
    const all = await svc.list(user, { includeInactive: true });
    expect(all.map((r) => r.name)).toContain('Apagada');
    expect(all.map((r) => r.name)).not.toContain('Ajena');
  });

  it('orden: coincidentes (tipo y subtipo) → mismo tipo → genéricas → resto; por nombre dentro de cada grupo', async () => {
    const { svc } = setup();
    await seed(svc);
    const rows = await svc.list(user, { auditType: 'FISCAL' as any, subtype: 'Renta' });
    expect(rows.map((r) => [r.name, r.matches])).toEqual([
      ['Delta fiscal', 'exact'], ['Gamma fiscal renta', 'exact'],   // Delta: sin subtipos = cualquiera
      ['Alfa fiscal IVA', 'type'],
      ['Zeta genérica', 'generic'],
      ['Beta AML', 'other'],
    ]);
  });

  it('findOne: ítems ordenados por posición; otra organización → 404', async () => {
    const { svc } = setup();
    const t: any = await create(svc, 'P', { items: [item('uno'), item('dos'), item('tres')] });
    const got: any = await svc.findOne(t.id, user);
    expect(got.items.map((i: any) => i.title)).toEqual(['uno', 'dos', 'tres']);
    await expectStatus(svc.findOne(t.id, otherOrgUser), NotFoundException);
    await expectStatus(svc.findOne('no-existe', user), NotFoundException);
  });
});

describe('PbcTemplatesService · modificar metadatos', () => {
  it('cambia nombre, descripción, tipos, subtipos y active; description null/vacía la borra', async () => {
    const { svc } = setup();
    const t: any = await create(svc, 'Orig', { description: 'd', auditTypes: ['AML'] });
    const u: any = await svc.update(t.id, { name: ' Nuevo ', description: '', auditTypes: ['FISCAL', 'IT'] as any, subtypes: ['x'], active: false }, user);
    expect(u).toMatchObject({ name: 'Nuevo', description: null, auditTypes: ['FISCAL', 'IT'], subtypes: ['x'], active: false });
    const v: any = await svc.update(t.id, { description: 'otra' }, user);
    expect(v.description).toBe('otra');
    expect(v.name).toBe('Nuevo'); // lo que no viene no cambia
    const w: any = await svc.update(t.id, { description: null }, user);
    expect(w.description).toBeNull();
  });

  it('renombrar a un nombre ya usado → 409; conservar el propio nombre no choca consigo misma', async () => {
    const { svc } = setup();
    await create(svc, 'A');
    const b: any = await create(svc, 'B');
    await expectStatus(svc.update(b.id, { name: 'A' }, user), ConflictException);
    await expect(svc.update(b.id, { name: 'B' }, user)).resolves.toBeTruthy();
  });

  it('otra organización → 404 y no modifica nada', async () => {
    const { svc, state } = setup();
    const t: any = await create(svc, 'A');
    await expectStatus(svc.update(t.id, { name: 'Hack', active: false }, otherOrgUser), NotFoundException);
    expect(state.templates[0]).toMatchObject({ name: 'A', active: true });
  });
});

describe('PbcTemplatesService · PUT items (reemplazo completo)', () => {
  it('actualiza los que traen id, crea los nuevos, borra los que faltan y reordena', async () => {
    const { svc, state, hooks } = setup();
    const t: any = await create(svc, 'P', { items: [item('A'), item('B'), item('C')] });
    const [a, b, c] = t.items;
    const out: any = await svc.replaceItems(t.id, {
      items: [item('Nuevo 1'), item('C editado', { id: c.id, dueOffsetDays: 7, priority: 'LOW', section: 'S' }), item('A igual', { id: a.id })],
    }, user);
    expect(out.items.map((i: any) => i.title)).toEqual(['Nuevo 1', 'C editado', 'A igual']);
    expect(out.items.map((i: any) => i.position)).toEqual([0, 1, 2]);
    expect(out.items[1]).toMatchObject({ id: c.id, dueOffsetDays: 7, priority: 'LOW', section: 'S' });
    expect(out.items[2].id).toBe(a.id);
    expect(out.items.some((i: any) => i.id === b.id)).toBe(false);
    expect(state.items).toHaveLength(3);
    expect(hooks.lockCalls).toBe(1); // tomó el candado de la fila de la plantilla
  });

  it('lista vacía borra todos los ítems', async () => {
    const { svc, state } = setup();
    const t: any = await create(svc, 'P', { items: [item('A'), item('B')] });
    const out: any = await svc.replaceItems(t.id, { items: [] }, user);
    expect(out.itemCount).toBe(0);
    expect(state.items).toHaveLength(0);
  });

  it('un id que no es de ESTA plantilla (otra plantilla o de otra organización) → 422 y no cambia nada', async () => {
    const { svc, state } = setup();
    const mine: any = await create(svc, 'Mía', { items: [item('A'), item('B')] });
    const same: any = await create(svc, 'Misma org', { items: [item('Z')] });
    const theirs: any = await create(svc, 'Ajena', { items: [item('Secreto')] }, otherOrgUser);
    const before = structuredClone(state.items);
    await expectStatus(svc.replaceItems(mine.id, { items: [item('x', { id: same.items[0].id })] }, user), UnprocessableEntityException, /no pertenece/);
    await expectStatus(svc.replaceItems(mine.id, { items: [item('x', { id: theirs.items[0].id })] }, user), UnprocessableEntityException, /no pertenece/);
    await expectStatus(svc.replaceItems(mine.id, { items: [item('x', { id: 'inventado' })] }, user), UnprocessableEntityException);
    expect(state.items).toEqual(before); // el borrado de «los que faltan» tampoco ocurrió
  });

  it('ids repetidos en la lista → 422', async () => {
    const { svc } = setup();
    const t: any = await create(svc, 'P', { items: [item('A')] });
    const id = t.items[0].id;
    await expectStatus(svc.replaceItems(t.id, { items: [item('A', { id }), item('A2', { id })] }, user), UnprocessableEntityException, /repetido/);
  });

  it('otra organización → 404 y no toca los ítems', async () => {
    const { svc, state } = setup();
    const t: any = await create(svc, 'P', { items: [item('A')] });
    await expectStatus(svc.replaceItems(t.id, { items: [] }, otherOrgUser), NotFoundException);
    expect(state.items).toHaveLength(1);
  });

  it('es una transacción: si falla al crear los nuevos, los ítems borrados y editados vuelven como estaban', async () => {
    const { svc, state, hooks } = setup();
    const t: any = await create(svc, 'P', { items: [item('A'), item('B')] });
    const before = structuredClone(state.items);
    hooks.failCreateManyItems = true;
    await expect(svc.replaceItems(t.id, { items: [item('A editado', { id: t.items[0].id }), item('Nuevo')] }, user)).rejects.toThrow('fallo al crear ítems');
    expect(state.items).toEqual(before);
  });

  it('valida el texto de cada ítem (422) antes de tocar nada', async () => {
    const { svc, state } = setup();
    const t: any = await create(svc, 'P', { items: [item('A')] });
    const before = structuredClone(state.items);
    await expectStatus(svc.replaceItems(t.id, { items: [item(' ​ ')] }, user), UnprocessableEntityException);
    await expectStatus(svc.replaceItems(t.id, { items: Array.from({ length: 301 }, (_, i) => item(`x${i}`)) }, user), UnprocessableEntityException);
    expect(state.items).toEqual(before);
  });
});

describe('PbcTemplatesService · duplicar y borrar', () => {
  it('duplica con «(copia)», luego «(copia 2)»; copia los ítems con la misma posición; la copia nace activa y es independiente', async () => {
    const { svc, state } = setup();
    const t: any = await create(svc, 'Base', { description: 'd', auditTypes: ['FISCAL'], subtypes: ['IVA'], items: [item('A', { dueOffsetDays: 3 }), item('B', { section: 'S', priority: 'HIGH' })] });
    await svc.update(t.id, { active: false }, user);
    const c1: any = await svc.duplicate(t.id, user);
    const c2: any = await svc.duplicate(t.id, user);
    expect(c1.name).toBe('Base (copia)');
    expect(c2.name).toBe('Base (copia 2)');
    expect(c1).toMatchObject({ description: 'd', auditTypes: ['FISCAL'], subtypes: ['IVA'], active: true, createdById: 'u1' });
    expect(c1.items.map((i: any) => [i.title, i.position, i.dueOffsetDays, i.priority, i.section])).toEqual([['A', 0, 3, 'MEDIUM', null], ['B', 1, null, 'HIGH', 'S']]);
    expect(c1.items.every((i: any) => !t.items.some((o: any) => o.id === i.id))).toBe(true); // ítems nuevos, no compartidos
    expect(state.templates).toHaveLength(3);
  });

  it('otra organización → 404; la copia es de quien duplica', async () => {
    const { svc, state } = setup();
    const t: any = await create(svc, 'Base', { items: [item('A')] });
    await expectStatus(svc.duplicate(t.id, otherOrgUser), NotFoundException);
    expect(state.templates).toHaveLength(1);
  });

  it('borra de verdad (con sus ítems); otra organización → 404 y no borra; repetir → 404', async () => {
    const { svc, state } = setup();
    const t: any = await create(svc, 'Base', { items: [item('A')] });
    await expectStatus(svc.remove(t.id, otherOrgUser), NotFoundException);
    expect(state.templates).toHaveLength(1);
    await expect(svc.remove(t.id, user)).resolves.toEqual({ deleted: true });
    expect(state.templates).toHaveLength(0);
    expect(state.items).toHaveLength(0);
    await expectStatus(svc.remove(t.id, user), NotFoundException);
  });
});

describe('PbcTemplatesService · guardar un paquete como plantilla (from-package)', () => {
  function withPackage(state: any, opts: { investigation?: boolean; team?: string[]; org?: string } = {}) {
    state.audits.push({ id: 'aud1', organizationId: opts.org ?? ORG, isInvestigationMode: !!opts.investigation, team: (opts.team ?? []).map((userId) => ({ userId })) });
    state.requests.push({ id: 'pk1', organizationId: opts.org ?? ORG, auditId: 'aud1', dueDate: day('2026-06-30') });
    const mk = (id: string, position: number, due: string, extra: any = {}) =>
      state.pkgItems.push({ id, packageId: 'pk1', position, createdAt: new Date(position), code: null, section: null, description: '', priority: 'MEDIUM', dueDate: day(due), title: id, ...extra });
    mk('Estados', 1, '2026-06-30', { section: 'Fin', code: 'E1', description: 'Balance', priority: 'HIGH' });
    mk('Anticipado', 0, '2026-06-20');
    mk('Lejano', 2, '2028-06-30');   // +731 días: fuera de rango → sin plazo
    mk('Pasado', 3, '2026-06-30');
  }

  it('copia los ítems en orden con plazo relativo a la fecha del paquete; sin tipos ni subtipos; respeta el rango', async () => {
    const { svc, state } = setup();
    withPackage(state);
    const t: any = await svc.createFromPackage('pk1', { name: ' Mi lista ' }, user);
    expect(t).toMatchObject({ name: 'Mi lista', auditTypes: [], subtypes: [], active: true, organizationId: ORG });
    expect(t.items.map((i: any) => [i.title, i.position, i.dueOffsetDays])).toEqual([
      ['Anticipado', 0, -10], ['Estados', 1, 0], ['Lejano', 2, null], ['Pasado', 3, 0],
    ]);
    expect(t.items[1]).toMatchObject({ section: 'Fin', code: 'E1', description: 'Balance', priority: 'HIGH' });
    expect(DAY).toBeGreaterThan(0);
  });

  it('paquete de otra organización → 404; inexistente → 404', async () => {
    const { svc, state } = setup();
    withPackage(state, { org: OTHER });
    await expectStatus(svc.createFromPackage('pk1', { name: 'X' }, user), NotFoundException);
    await expectStatus(svc.createFromPackage('nope', { name: 'X' }, user), NotFoundException);
    expect(state.templates).toHaveLength(0);
  });

  it('modo investigación: fuera del equipo → 404 (no 403); del equipo y CAE sí pueden', async () => {
    const { svc, state } = setup();
    withPackage(state, { investigation: true, team: ['u2'] });
    const err: any = await svc.createFromPackage('pk1', { name: 'X' }, user).then(() => null, (e) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect(err).not.toBeInstanceOf(ForbiddenException);
    expect(state.templates).toHaveLength(0);
    await expect(svc.createFromPackage('pk1', { name: 'Del equipo' }, { ...user, id: 'u2' })).resolves.toBeTruthy();
    await expect(svc.createFromPackage('pk1', { name: 'CAE' }, cae)).resolves.toBeTruthy();
  });

  it('paquete sin ítems → 422; nombre repetido → 409; nombre vacío → 422', async () => {
    const { svc, state } = setup();
    withPackage(state);
    state.pkgItems.length = 0;
    await expectStatus(svc.createFromPackage('pk1', { name: 'X' }, user), UnprocessableEntityException, /ítems/);
    withPackage(state); // vuelve a agregar auditoría, solicitud (duplicadas en la doble) e ítems
    await create(svc, 'Existe');
    await expectStatus(svc.createFromPackage('pk1', { name: 'Existe' }, user), ConflictException);
    await expectStatus(svc.createFromPackage('pk1', { name: ' ​ ' }, user), UnprocessableEntityException);
  });
});

describe('PbcTemplatesService · exportar a Excel', () => {
  async function read(buffer: Buffer) {
    const wb = new Workbook();
    await wb.xlsx.load(buffer as any);
    return wb;
  }

  it('hoja «Requerimientos» con los encabezados de la importación + plazo; texto sospechoso de fórmula se neutraliza', async () => {
    const { svc } = setup();
    const t: any = await create(svc, 'Lista: ISR/2026 ñandú', {
      items: [item('=HYPERLINK("http://x")', { description: '+cmd|calc', code: '@a', section: '-x', priority: 'HIGH', dueOffsetDays: -3 }), item('Normal')],
    });
    const { filename, buffer } = await svc.exportXlsx(t.id, user);
    expect(filename).toMatch(/^Plantilla_Lista-ISR-2026-nandu_\d{4}-\d{2}-\d{2}\.xlsx$/);
    const ws = (await read(buffer)).getWorksheet('Requerimientos')!;
    expect((ws.getRow(1).values as any[]).slice(1)).toEqual(['Código', 'Sección', 'Título', 'Descripción', 'Prioridad', 'Plazo (días)']);
    const r2 = ws.getRow(2);
    expect(r2.getCell(1).value).toBe("'@a");
    expect(r2.getCell(2).value).toBe("'-x");
    expect(r2.getCell(3).value).toBe(`'=HYPERLINK("http://x")`); // cadena, nunca fórmula
    expect(typeof r2.getCell(3).value).toBe('string');
    expect(r2.getCell(4).value).toBe("'+cmd|calc");
    expect(r2.getCell(5).value).toBe('Alta');
    expect(r2.getCell(6).value).toBe(-3);
    expect(ws.getRow(3).getCell(3).value).toBe('Normal');
    expect(ws.getRow(3).getCell(5).value).toBe('Media');
  });

  it('otra organización → 404', async () => {
    const { svc } = setup();
    const t: any = await create(svc, 'P');
    await expectStatus(svc.exportXlsx(t.id, otherOrgUser), NotFoundException);
  });
});
