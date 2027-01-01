/* eslint-disable @typescript-eslint/no-explicit-any */
import { AuditTemplatesService, findSystemTemplateMatch } from './audit-templates.service';
import { AML_PLD_LEGACY_TEMPLATE_NAMES, AML_PLD_TEMPLATE_CODE, AML_PLD_TEMPLATE_NAME, EXTERNAL_FINANCIAL_TEMPLATE_CODE } from './system-template-codes';

const OLD_NAME = 'Auditoría AML/Prevención LD (LCDA/NRP-36)';
const user = { id: 'u1', organizationId: 'org1', role: 'CAE' } as any;

/** BD falsa en memoria con lo único que usan `ensureSystemTemplates` y `reseedSystemTemplates`. Respeta el único (organizationId, code) como Postgres. */
function setup(rows: any[] = []) {
  let n = 0;
  const prisma: any = {
    rows,
    auditTemplate: {
      count: async ({ where }: any) => rows.filter((r) => r.organizationId === where.organizationId && r.isSystem === where.isSystem).length,
      findMany: async ({ where }: any) => rows.filter((r) => r.organizationId === where.organizationId && r.isSystem === where.isSystem)
        .map((r) => ({ ...r, code: r.code ?? null })),
      findUnique: async ({ where }: any) => rows.find((r) => r.id === where.id) ?? null,
      findFirst: async ({ where }: any) => rows.find((r) => r.id === where.id) ?? null,
      update: async ({ where, data }: any) => {
        const r = rows.find((x) => x.id === where.id)!;
        if (data.code && rows.some((x) => x.id !== r.id && x.organizationId === r.organizationId && x.code === data.code)) throw new Error('Unique constraint failed on (organizationId, code)');
        Object.assign(r, data);
        return r;
      },
      create: async ({ data }: any) => {
        if (data.code && rows.some((x) => x.organizationId === data.organizationId && x.code === data.code)) throw new Error('Unique constraint failed on (organizationId, code)');
        const r = { id: `new${++n}`, code: null, ...data };
        rows.push(r);
        return r;
      },
    },
  };
  prisma.$transaction = async (fn: any) => fn(prisma);
  const svc = new AuditTemplatesService(prisma, {} as any);
  return { svc, prisma, rows };
}

const amlRows = (rows: any[], org = 'org1') => rows.filter((r) => r.organizationId === org && (r.name === OLD_NAME || r.name === AML_PLD_TEMPLATE_NAME || r.code === AML_PLD_TEMPLATE_CODE));
const legacyRow = (over: Partial<any> = {}) => ({ id: 'old1', organizationId: 'org1', name: OLD_NAME, code: null, isSystem: true, description: 'vieja', auditTypes: ['AML'], papers: [], sections: [], links: null, ...over });

describe('Plantilla AML: nombre nuevo, code estable y alias del nombre anterior', () => {
  it('el nombre visible ya no cita la ley derogada ni un número de decreto no verificado, y queda dentro de las 150 posiciones de la columna', () => {
    expect(AML_PLD_TEMPLATE_NAME).toBe('Auditoría AML/Prevención de LD/FT/FP');
    expect(AML_PLD_TEMPLATE_NAME).not.toMatch(/LCDA|NRP-?36|Decreto|\d{3}\/\d{4}/);
    expect(AML_PLD_TEMPLATE_NAME.length).toBeLessThanOrEqual(150);
    expect(AML_PLD_LEGACY_TEMPLATE_NAMES).toEqual([OLD_NAME]); // el alias es EXACTAMENTE el nombre que hoy tienen las 3 organizaciones
  });

  it('una organización nueva recibe la plantilla con el nombre nuevo y su code, y ninguna con el nombre viejo', async () => {
    const { svc, rows } = setup();
    await svc.ensureSystemTemplates('org1', 'u1');
    const aml = rows.filter((r) => r.name === AML_PLD_TEMPLATE_NAME);
    expect(aml).toHaveLength(1);
    expect(aml[0].code).toBe(AML_PLD_TEMPLATE_CODE);
    expect(aml[0].auditTypes).toEqual(['AML']);
    expect(rows.some((r) => r.name === OLD_NAME)).toBe(false);
  });

  it('los títulos de los papeles de la plantilla AML no atribuyen artículos a NRP-36 («NRP-36 Art. N», «Arts. 1-80»): esa atribución no está verificada. Las citas a artículos de la ley vigente sí se conservan', async () => {
    const { svc, rows } = setup();
    await svc.ensureSystemTemplates('org1', 'u1');
    const titles = (rows.find((r) => r.name === AML_PLD_TEMPLATE_NAME)!.papers as Array<{ title: string }>).map((p) => p.title);
    expect(titles.length).toBe(27);
    for (const t of titles) {
      expect(t).not.toMatch(/NRP-?36[^)]*\bArts?\.\s*\d/); // artículos atribuidos a NRP-36
      expect(t).not.toMatch(/Cumplimiento Integral Arts/);
      expect(t).not.toMatch(/LCDA/);
    }
    expect(titles.some((t) => /NRP-36/.test(t))).toBe(true); // se conserva el nombre de la norma, solo se quitan los artículos
  });

  it('el reseed RENOMBRA la fila vieja conservando su id, le pone el code y NO crea un duplicado', async () => {
    const { svc, rows } = setup([legacyRow()]);
    const res = await svc.reseedSystemTemplates(user);
    const aml = amlRows(rows);
    expect(aml).toHaveLength(1); // sin duplicado
    expect(aml[0].id).toBe('old1'); // mismo id: las auditorías creadas desde ella siguen enlazadas
    expect(aml[0].name).toBe(AML_PLD_TEMPLATE_NAME);
    expect(aml[0].code).toBe(AML_PLD_TEMPLATE_CODE);
    expect(aml[0].description).not.toBe('vieja'); // y se actualizó con el catálogo vigente
    expect(rows.some((r) => r.name === OLD_NAME)).toBe(false);
    expect(res.updated).toBeGreaterThanOrEqual(1);
  });

  it('el reseed es idempotente: una segunda pasada no cambia nada ni crea filas', async () => {
    const { svc, rows } = setup([legacyRow()]);
    await svc.reseedSystemTemplates(user);
    const snapshot = JSON.stringify(rows);
    const count = rows.length;
    await svc.reseedSystemTemplates(user);
    expect(rows).toHaveLength(count);
    expect(JSON.stringify(rows)).toBe(snapshot);
  });

  it('si el SQL de una sola vez ya renombró la fila (nombre y code), el reseed la reconoce por el code', async () => {
    const { svc, rows } = setup([legacyRow({ name: AML_PLD_TEMPLATE_NAME, code: AML_PLD_TEMPLATE_CODE })]);
    await svc.reseedSystemTemplates(user);
    expect(amlRows(rows)).toHaveLength(1);
    expect(amlRows(rows)[0].id).toBe('old1');
  });

  it('una fila con el code pero con otro nombre se empareja por el code y toma el nombre del catálogo', async () => {
    const { svc, rows } = setup([legacyRow({ name: 'Nombre intermedio', code: AML_PLD_TEMPLATE_CODE })]);
    await svc.reseedSystemTemplates(user);
    expect(rows.filter((r) => r.code === AML_PLD_TEMPLATE_CODE)).toHaveLength(1);
    expect(rows.find((r) => r.id === 'old1')!.name).toBe(AML_PLD_TEMPLATE_NAME);
  });

  it('cada organización se resuelve por separado: el code es único por organización, no global', async () => {
    const { svc, rows } = setup([legacyRow(), legacyRow({ id: 'old2', organizationId: 'org2' })]);
    await svc.reseedSystemTemplates(user); // org1
    await svc.reseedSystemTemplates({ ...user, organizationId: 'org2' });
    expect(rows.find((r) => r.id === 'old1')!.code).toBe(AML_PLD_TEMPLATE_CODE);
    expect(rows.find((r) => r.id === 'old2')!.code).toBe(AML_PLD_TEMPLATE_CODE);
    expect(amlRows(rows, 'org1')).toHaveLength(1);
    expect(amlRows(rows, 'org2')).toHaveLength(1);
  });

  it('el reseed no toca las demás plantillas de sistema ni su code (la de Financiera conserva el suyo)', async () => {
    const { svc, rows } = setup([legacyRow()]);
    await svc.reseedSystemTemplates(user);
    const fin = rows.find((r) => r.code === EXTERNAL_FINANCIAL_TEMPLATE_CODE);
    expect(fin).toBeDefined();
    expect(rows.filter((r) => r.code === EXTERNAL_FINANCIAL_TEMPLATE_CODE)).toHaveLength(1);
  });
});

describe('findSystemTemplateMatch · orden de emparejamiento', () => {
  const seed = { name: 'Nuevo', code: 'COD', legacyNames: ['Viejo', 'Más viejo'] };
  it('code primero, luego el nombre actual, luego los alias en orden; sin coincidencia → undefined', () => {
    const a = { name: 'Otro', code: 'COD' };
    const b = { name: 'Nuevo', code: null };
    const c = { name: 'Viejo', code: null };
    const d = { name: 'Más viejo', code: null };
    expect(findSystemTemplateMatch([b, c, a], seed)).toBe(a);
    expect(findSystemTemplateMatch([c, b], seed)).toBe(b);
    expect(findSystemTemplateMatch([d, c], seed)).toBe(c);
    expect(findSystemTemplateMatch([d], seed)).toBe(d);
    expect(findSystemTemplateMatch([{ name: 'Nada', code: null }], seed)).toBeUndefined();
  });
  it('una plantilla sin code ni alias se empareja solo por nombre, como siempre', () => {
    const x = { name: 'Auditoría Interna (NOGAI/IIA 2025)', code: null };
    expect(findSystemTemplateMatch([x], { name: x.name })).toBe(x);
    expect(findSystemTemplateMatch([x], { name: 'Otra' })).toBeUndefined();
  });
});

describe('Restaurar plantillas: avisa antes y guarda copia', () => {
  it('no toca las que siguen iguales al catálogo, aunque la base devuelva las claves en otro orden', async () => {
    const { svc, rows } = setup();
    await svc.ensureSystemTemplates('org1', 'u1');
    const flip = (v: any): any => Array.isArray(v) ? v.map(flip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, flip(x)])) : v;
    rows.forEach((r) => { r.papers = flip(r.papers); r.sections = flip(r.sections); });
    const total = rows.length;
    expect(await svc.previewReseed(user)).toEqual({ modified: [], missing: [], unchanged: total });
    expect(await svc.reseedSystemTemplates(user)).toEqual({ updated: 0, created: 0, copies: [] });
    expect(rows).toHaveLength(total);
  });

  it('la editada se anuncia, se copia completa con fecha y luego vuelve al catálogo', async () => {
    const { svc, rows } = setup();
    await svc.ensureSystemTemplates('org1', 'u1');
    const edited = rows[0];
    const original = edited.papers;
    edited.papers = [{ code: 'X-1', title: 'Papel propio' }];
    expect((await svc.previewReseed(user)).modified).toEqual([edited.name]);

    const res = await svc.reseedSystemTemplates(user);
    expect(res).toMatchObject({ updated: 1, created: 0 });
    const copy = rows.find((r) => r.name === res.copies[0])!;
    expect(copy.name).toMatch(/\(copia del \d{4}-\d{2}-\d{2}\)$/);
    expect(copy).toMatchObject({ isSystem: false, isDefault: false, code: null, papers: [{ code: 'X-1', title: 'Papel propio' }], sections: edited.sections });
    expect(edited.papers).toEqual(original);
    expect((await svc.reseedSystemTemplates(user)).copies).toEqual([]); // repetir no vuelve a copiar
  });

  it('«Duplicar» copia también las carpetas y los enlaces entre papeles', async () => {
    const { svc, rows } = setup([legacyRow({ sections: [{ ref: 'A', name: 'Planeación' }], links: [{ sourceCode: 'A', targetCode: 'B' }], name: 'N'.repeat(150) })]);
    const copy: any = await svc.duplicate('old1', user);
    expect(copy).toMatchObject({ isSystem: false, sections: rows[0].sections, links: rows[0].links });
    expect(copy.name.length).toBeLessThanOrEqual(150);
    expect(copy.name).toMatch(/\(copia\)$/);
  });
});
