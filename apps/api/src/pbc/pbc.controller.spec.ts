/* eslint-disable @typescript-eslint/no-explicit-any */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { RolesGuard } from '../common/guards/roles.guard';
import { PbcController } from './pbc.controller';
import { PbcService } from './pbc.service';
import { PbcItemsService } from './pbc-items.service';
import { PbcExcelService } from './pbc-excel.service';
import { ThrottlerModule } from '@nestjs/throttler';
import { PublicThrottlerGuard } from '../signatures/public-throttle';

/**
 * Rutas del equipo de la fase F2 (docs/requerimientos-f2-diseno.md §6.2) con peticiones HTTP REALES contra un Nest levantado en la prueba, con el MISMO
 * ValidationPipe global de main.ts (whitelist, forbidNonWhitelisted, conversión implícita) y el guardián de roles. Los servicios son dobles: aquí se
 * prueba el contrato HTTP (rutas, roles, validación de entrada y a qué servicio y con qué argumentos se llama); la lógica la prueban sus propios specs.
 */
const USER = { id: 'u1', organizationId: 'org1', email: 'a@x.com', name: 'Aud' };

function mocks() {
  const fn = (name: string) => jest.fn(async (..._a: any[]) => ({ ok: name }));
  const service = {
    create: fn('create'), findAllForOrg: fn('findAllForOrg'), findAllForAudit: fn('findAllForAudit'), findOneForAuditor: fn('findOneForAuditor'),
    getStats: fn('getStats'), getNoticesStatus: jest.fn(() => ({ clientNoticesEnabled: false })), addAuditorMessage: fn('addAuditorMessage'),
    review: fn('review'), getPortalLink: fn('getPortalLink'), regenerateToken: fn('regenerateToken'), markOverdue: fn('markOverdue'),
    notifyClient: fn('notifyClient'), listEvents: fn('listEvents'), downloadFile: fn('downloadFile'),
  };
  const items = {
    updatePackage: fn('updatePackage'), addItems: fn('addItems'), reorder: fn('reorder'), review: fn('itemsReview'), updateItem: fn('updateItem'),
    deleteItem: fn('deleteItem'), addItemMessage: fn('addItemMessage'), applyTemplate: fn('applyTemplate'),
  };
  const xlsx = (name: string) => ({ name, data: Buffer.from('PK-contenido'), contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const excel = {
    emptyTemplate: jest.fn(async () => xlsx('Formato_requerimientos.xlsx')), export: jest.fn(async () => xlsx('Requerimientos_p1.xlsx')),
    preview: jest.fn(async () => ({ rows: [], fileErrors: [] })),
  };
  return { service, items, excel };
}

describe('PbcController · rutas del equipo (F2)', () => {
  let app: INestApplication; let base: string; let m: ReturnType<typeof mocks>;

  beforeAll(async () => {
    m = mocks();
    const mod = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 1000 }])],
      controllers: [PbcController],
      providers: [PublicThrottlerGuard, { provide: PbcService, useValue: m.service }, { provide: PbcItemsService, useValue: m.items }, { provide: PbcExcelService, useValue: m.excel }, { provide: APP_GUARD, useClass: RolesGuard }],
    }).compile();
    app = mod.createNestApplication();
    app.use((req: any, _res: any, next: () => void) => { req.user = req.headers['x-test-role'] ? { ...USER, role: req.headers['x-test-role'] } : undefined; next(); });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.setGlobalPrefix('api/v1');
    await app.listen(0, '127.0.0.1');
    base = (await app.getUrl()).replace('[::1]', '127.0.0.1') + '/api/v1/pbc';
  });
  afterAll(async () => { await app?.close(); });
  beforeEach(() => jest.clearAllMocks());

  const call = async (method: string, path: string, body?: unknown, role: string | null = 'AUDITOR') => {
    const res = await fetch(`${base}${path}`, {
      method, headers: { 'content-type': 'application/json', ...(role ? { 'x-test-role': role } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  };

  it('cada ruta nueva llama al servicio correcto con el id, el cuerpo validado y el usuario', async () => {
    const cases: Array<[string, string, unknown, jest.Mock, unknown[]]> = [
      ['PATCH', '/p1', { title: 'Nuevo', dueDate: '2030-05-01', dueDateScope: 'ALL_OPEN_ITEMS' }, m.items.updatePackage, ['p1', { title: 'Nuevo', dueDate: '2030-05-01', dueDateScope: 'ALL_OPEN_ITEMS' }, expect.objectContaining({ id: 'u1' })]],
      ['POST', '/p1/items', { items: [{ title: 'A', priority: 'HIGH', dueDate: '2030-05-01' }], origin: 'IMPORT' }, m.items.addItems, ['p1', expect.objectContaining({ origin: 'IMPORT' }), expect.objectContaining({ id: 'u1' })]],
      ['PUT', '/p1/items/order', { itemIds: ['b', 'a'] }, m.items.reorder, ['p1', ['b', 'a'], expect.objectContaining({ id: 'u1' })]],
      ['POST', '/p1/items/review', { itemIds: ['a', 'b'], decision: 'REJECT', reason: 'Falta', newDueDate: '2030-06-01' }, m.items.review, ['p1', expect.objectContaining({ decision: 'REJECT', itemIds: ['a', 'b'] }), expect.objectContaining({ id: 'u1' })]],
      ['PATCH', '/p1/items/i1', { title: 'Otro', priority: 'LOW' }, m.items.updateItem, ['p1', 'i1', { title: 'Otro', priority: 'LOW' }, expect.objectContaining({ id: 'u1' })]],
      ['DELETE', '/p1/items/i1', undefined, m.items.deleteItem, ['p1', 'i1', expect.objectContaining({ id: 'u1' })]],
      ['POST', '/p1/items/i1/messages', { content: 'Hola' }, m.items.addItemMessage, ['p1', 'i1', expect.objectContaining({ id: 'u1' }), 'Hola']],
      ['POST', '/p1/apply-template', { templateId: 't1' }, m.items.applyTemplate, ['p1', 't1', expect.objectContaining({ id: 'u1' })]],
      ['POST', '/p1/notify-client', undefined, m.service.notifyClient, ['p1', expect.objectContaining({ id: 'u1' })]],
    ];
    for (const [method, path, body, mock, args] of cases) {
      const r = await call(method, path, body);
      expect({ route: `${method} ${path}`, status: r.status }).toEqual({ route: `${method} ${path}`, status: method === 'POST' ? 201 : 200 });
      expect(mock).toHaveBeenCalledTimes(1);
      expect(mock.mock.calls[0]).toEqual(args);
      mock.mockClear();
    }
  });

  it('GET :id/events pasa el filtro por ítem (y lo omite si viene vacío)', async () => {
    await call('GET', '/p1/events?itemId=i9');
    expect(m.service.listEvents).toHaveBeenLastCalledWith('p1', 'i9', expect.objectContaining({ id: 'u1' }));
    await call('GET', '/p1/events');
    expect(m.service.listEvents).toHaveBeenLastCalledWith('p1', undefined, expect.objectContaining({ id: 'u1' }));
  });

  it('la ruta de revisión vieja sigue y el id `order`/`review` no se confunde con un itemId', async () => {
    await call('PATCH', '/p1/review', { status: 'ACCEPTED', notes: 'ok' });
    expect(m.service.review).toHaveBeenCalledWith('p1', 'ACCEPTED', 'ok', expect.objectContaining({ id: 'u1' }));
    await call('PUT', '/p1/items/order', { itemIds: ['x'] });
    expect(m.items.updateItem).not.toHaveBeenCalled();
    expect(m.items.reorder).toHaveBeenCalledTimes(1);
  });

  it('roles: sin sesión 403; READ_ONLY solo GET; AUDITOR no marca vencidas (AUDIT_MANAGER sí)', async () => {
    expect((await call('GET', '/p1/events', undefined, null)).status).toBe(403);
    expect((await call('GET', '/p1/events', undefined, 'READ_ONLY')).status).toBe(200);
    for (const [method, path, body] of [
      ['PATCH', '/p1', { title: 'x' }], ['POST', '/p1/items', { items: [{ title: 'x' }] }], ['PUT', '/p1/items/order', { itemIds: ['a'] }],
      ['POST', '/p1/items/review', { itemIds: ['a'], decision: 'ACCEPT' }], ['PATCH', '/p1/items/i1', { title: 'x' }], ['DELETE', '/p1/items/i1', undefined],
      ['POST', '/p1/items/i1/messages', { content: 'x' }], ['POST', '/p1/apply-template', { templateId: 't' }], ['POST', '/p1/notify-client', undefined],
    ] as Array<[string, string, unknown]>) {
      expect({ route: `${method} ${path}`, status: (await call(method, path, body, 'READ_ONLY')).status }).toEqual({ route: `${method} ${path}`, status: 403 });
    }
    expect((await call('POST', '/admin/mark-overdue', undefined, 'AUDITOR')).status).toBe(403);
    expect((await call('POST', '/admin/mark-overdue', undefined, 'AUDIT_MANAGER')).status).toBe(201);
    expect(m.items.addItems).not.toHaveBeenCalled();
  });

  it('validación de entrada: fechas imposibles, ids repetidos, listas vacías o demasiado largas, decisiones inventadas y campos de más → 400 y no se llama al servicio', async () => {
    const tooMany = Array.from({ length: 301 }, (_, i) => ({ title: `i${i}` }));
    const bad: Array<[string, string, unknown]> = [
      ['POST', '/p1/items', { items: [] }],
      ['POST', '/p1/items', { items: tooMany }],
      ['POST', '/p1/items', { items: [{ title: 'x', dueDate: '2026-02-31' }] }],
      ['POST', '/p1/items', { items: [{ title: 'x', dueDate: '03/04/2026' }] }],
      ['POST', '/p1/items', { items: [{ title: 'x', priority: 'URGENTE' }] }],
      ['POST', '/p1/items', { items: [{ title: '' }] }],
      ['POST', '/p1/items', { items: [{ title: 'x'.repeat(301) }] }],
      ['POST', '/p1/items', { items: [{ title: 'x', status: 'ACCEPTED' }] }], // no se puede forzar el estado
      ['POST', '/p1/items', { items: [{ title: 'x' }], origin: 'LEGACY' }],
      ['POST', '/p1/items', { items: [{ title: 'x' }], origin: 'TEMPLATE' }],
      ['PUT', '/p1/items/order', { itemIds: [] }],
      ['PUT', '/p1/items/order', { itemIds: ['a', 'a'] }],
      ['PUT', '/p1/items/order', { itemIds: ['x'.repeat(65)] }],
      ['POST', '/p1/items/review', { itemIds: ['a'], decision: 'DELETE' }],
      ['POST', '/p1/items/review', { itemIds: [], decision: 'ACCEPT' }],
      ['POST', '/p1/items/review', { itemIds: ['a', 'a'], decision: 'ACCEPT' }],
      ['POST', '/p1/items/review', { itemIds: ['a'], decision: 'REJECT', reason: 'x'.repeat(2001) }],
      ['POST', '/p1/items/review', { itemIds: ['a'], decision: 'REJECT', newDueDate: 'mañana' }],
      ['PATCH', '/p1', { dueDateScope: 'TODO' }],
      ['PATCH', '/p1', { title: '' }],
      ['PATCH', '/p1', { formatVersion: 0 }],
      ['PATCH', '/p1/items/i1', { status: 'ACCEPTED' }],
      ['PATCH', '/p1/items/i1', { dueDate: '2026-13-01' }],
      ['POST', '/p1/items/i1/messages', { content: '' }],
      ['POST', '/p1/items/i1/messages', { content: 'x', attachmentUrls: ['http://malo'] }],
      ['POST', '/p1/apply-template', {}],
    ];
    for (const [method, path, body] of bad) {
      const r = await call(method, path, body);
      expect({ route: `${method} ${path} ${JSON.stringify(body).slice(0, 60)}`, status: r.status }).toEqual({ route: `${method} ${path} ${JSON.stringify(body).slice(0, 60)}`, status: 400 });
    }
    for (const mock of Object.values(m.items)) expect(mock).not.toHaveBeenCalled();
  });

  it('exactamente 300 ítems pasan la validación (el tope es 300, no 299)', async () => {
    const r = await call('POST', '/p1/items', { items: Array.from({ length: 300 }, (_, i) => ({ title: `i${i}` })) });
    expect(r.status).toBe(201);
  });

  it('crear: el DTO ampliado acepta items y templateId; los booleanos son estrictos («false» como texto es 400, lección #40); más de 300 → 400', async () => {
    const dto = { auditId: 'a1', title: 'T', assignedToEmail: 'c@c.com', dueDate: '2030-01-31' };
    expect((await call('POST', '', { ...dto, items: [{ title: 'A' }], templateId: 't1', sendInvite: true })).status).toBe(201);
    expect(m.service.create).toHaveBeenLastCalledWith(expect.objectContaining({ items: [expect.objectContaining({ title: 'A' })], templateId: 't1' }), expect.anything());
    expect((await call('POST', '', { ...dto, items: [] })).status).toBe(201);
    expect(m.service.create).toHaveBeenLastCalledWith(expect.objectContaining({ items: [] }), expect.anything());
    expect((await call('POST', '', { ...dto, sendInvite: 'sí' })).status).toBe(400);
    expect((await call('POST', '', { ...dto, items: Array.from({ length: 301 }, (_, i) => ({ title: `i${i}` })) })).status).toBe(400);
    expect((await call('POST', '', { ...dto, items: [{ title: 'x', dueDate: 'no' }] })).status).toBe(400);
    expect((await call('POST', '', { ...dto, title: 'x'.repeat(301) })).status).toBe(400);
  });

  describe('Excel (P9): rutas cableadas', () => {
    const raw = (method: string, path: string, init: RequestInit = {}, role: string | null = 'AUDITOR') =>
      fetch(`${base}${path}`, { method, ...init, headers: { ...(init.headers as Record<string, string> ?? {}), ...(role ? { 'x-test-role': role } : {}) } });

    it('GET import-template entrega el formato vacío como adjunto sin caché, y «import-template» NO se lee como un id de paquete', async () => {
      const r = await raw('GET', '/import-template');
      expect(r.status).toBe(200);
      expect(r.headers.get('content-disposition')).toMatch(/^attachment; filename="Formato_requerimientos\.xlsx"/);
      expect(r.headers.get('cache-control')).toMatch(/no-store/);
      expect(m.excel.emptyTemplate).toHaveBeenCalledTimes(1);
      expect(m.service.findOneForAuditor).not.toHaveBeenCalled();
    });

    it('GET :id/export llama al servicio con el id y el usuario, y entrega el .xlsx como adjunto sin caché', async () => {
      const r = await raw('GET', '/p1/export');
      expect(r.status).toBe(200);
      expect(r.headers.get('content-disposition')).toMatch(/^attachment; filename="Requerimientos_p1\.xlsx"/);
      expect(r.headers.get('cache-control')).toMatch(/no-store/);
      expect(m.excel.export).toHaveBeenCalledWith('p1', expect.objectContaining({ id: 'u1' }));
    });

    it('POST items/import/preview recibe el archivo multipart y lo pasa al servicio; sin archivo lo pasa vacío (el servicio responde 422)', async () => {
      const fd = new FormData();
      fd.append('file', new Blob([Buffer.from('PK-x')], { type: 'application/octet-stream' }), 'lista.xlsx');
      const ok = await raw('POST', '/p1/items/import/preview', { body: fd });
      expect(ok.status).toBe(201);
      const [id, file, user] = m.excel.preview.mock.calls[0] as unknown as [string, { originalname: string; buffer: Buffer }, { id: string }];
      expect(id).toBe('p1');
      expect(file.originalname).toBe('lista.xlsx');
      expect(Buffer.isBuffer(file.buffer)).toBe(true);
      expect(user.id).toBe('u1');
      m.excel.preview.mockClear();
      await raw('POST', '/p1/items/import/preview', { body: new FormData() });
      expect(m.excel.preview).toHaveBeenCalledWith('p1', undefined, expect.anything());
    });

    it('un archivo de más de 2 MB lo corta Multer (413) antes de llegar al servicio', async () => {
      const fd = new FormData();
      fd.append('file', new Blob([Buffer.alloc(3 * 1024 * 1024, 1)]), 'grande.xlsx');
      const r = await raw('POST', '/p1/items/import/preview', { body: fd });
      expect(r.status).toBe(413);
      expect(m.excel.preview).not.toHaveBeenCalled();
    });

    it('sin sesión ninguna de las tres rutas responde 200/201', async () => {
      const a = await raw('GET', '/import-template', {}, null);
      const b = await raw('GET', '/p1/export', {}, null);
      const fd = new FormData(); fd.append('file', new Blob([Buffer.from('x')]), 'a.xlsx');
      const c = await raw('POST', '/p1/items/import/preview', { body: fd }, null);
      for (const r of [a, b, c]) expect([200, 201]).not.toContain(r.status);
      expect(m.excel.emptyTemplate).not.toHaveBeenCalled();
      expect(m.excel.export).not.toHaveBeenCalled();
      expect(m.excel.preview).not.toHaveBeenCalled();
    });
  });
});
