/* eslint-disable @typescript-eslint/no-explicit-any */
import { ArgumentMetadata, ExecutionContext, ForbiddenException, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { PbcTemplatesController } from './pbc-templates.controller';
import {
  CreatePbcTemplateDto, ListPbcTemplatesQueryDto, ReplaceTemplateItemsDto, TemplateFromPackageDto, UpdatePbcTemplateDto,
} from './dto/pbc-templates.dto';

const user = { id: 'u1', organizationId: 'org1', email: 'a@x.com', name: 'A', role: 'AUDIT_MANAGER' } as any;

/** El mismo ValidationPipe global de main.ts. */
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } });
const run = (value: unknown, metatype: any, type: ArgumentMetadata['type'] = 'body') => pipe.transform(value, { type, metatype });
const rejects = async (value: unknown, metatype: any, type: ArgumentMetadata['type'] = 'body') => {
  const e: any = await run(value, metatype, type).then(() => null, (x) => x);
  expect(e?.getStatus?.()).toBe(400);
  return e;
};

describe('PbcTemplatesController · roles', () => {
  const reflector = new Reflector();
  const guard = new RolesGuard(reflector);
  const proto = PbcTemplatesController.prototype as any;
  const rolesOf = (m: string) => Reflect.getMetadata(ROLES_KEY, proto[m]) as string[];

  it('leer: Auditor; escribir: Gerente de auditoría', () => {
    for (const m of ['list', 'findOne', 'exportXlsx']) expect(rolesOf(m)).toEqual(['AUDITOR']);
    for (const m of ['create', 'fromPackage', 'update', 'replaceItems', 'duplicate', 'remove']) expect(rolesOf(m)).toEqual(['AUDIT_MANAGER']);
  });

  it('ninguna ruta queda sin rol (todas exigen sesión y rol)', () => {
    const methods = Object.getOwnPropertyNames(proto).filter((k) => k !== 'constructor' && typeof proto[k] === 'function');
    expect(methods.length).toBeGreaterThanOrEqual(9);
    for (const m of methods) expect(rolesOf(m)?.length).toBeGreaterThan(0);
  });

  function ctx(method: string, handler: string, role: string): ExecutionContext {
    return {
      getHandler: () => proto[handler],
      getClass: () => PbcTemplatesController,
      switchToHttp: () => ({ getRequest: () => ({ method, user: { ...user, role } }) }),
    } as any;
  }

  it('Solo lectura puede GET pero recibe 403 en escrituras; un Auditor no escribe; un Gerente sí', () => {
    expect(guard.canActivate(ctx('GET', 'list', 'READ_ONLY'))).toBe(true);
    expect(guard.canActivate(ctx('GET', 'exportXlsx', 'READ_ONLY'))).toBe(true);
    for (const h of ['create', 'update', 'replaceItems', 'duplicate', 'remove', 'fromPackage']) {
      expect(() => guard.canActivate(ctx('POST', h, 'READ_ONLY'))).toThrow(ForbiddenException);
      expect(() => guard.canActivate(ctx('POST', h, 'AUDITOR'))).toThrow(ForbiddenException);
      expect(() => guard.canActivate(ctx('POST', h, 'SENIOR_AUDITOR'))).toThrow(ForbiddenException);
      expect(guard.canActivate(ctx('POST', h, 'AUDIT_MANAGER'))).toBe(true);
    }
    expect(() => guard.canActivate(ctx('GET', 'list', 'AUDITEE'))).toThrow(ForbiddenException);
  });
});

describe('PbcTemplatesController · rutas y respuesta', () => {
  it('prefijo, métodos y caminos de §6.3', () => {
    const proto = PbcTemplatesController.prototype as any;
    const path = (m: string) => Reflect.getMetadata('path', proto[m]);
    const verb = (m: string) => Reflect.getMetadata('method', proto[m]); // RequestMethod: GET 0, POST 1, PUT 2, DELETE 3, PATCH 4
    expect(Reflect.getMetadata('path', PbcTemplatesController)).toBe('pbc-templates');
    expect([path('list'), verb('list')]).toEqual(['/', 0]);
    expect([path('create'), verb('create')]).toEqual(['/', 1]);
    expect([path('fromPackage'), verb('fromPackage')]).toEqual(['from-package/:packageId', 1]);
    expect([path('findOne'), verb('findOne')]).toEqual([':id', 0]);
    expect([path('update'), verb('update')]).toEqual([':id', 4]);
    expect([path('replaceItems'), verb('replaceItems')]).toEqual([':id/items', 2]);
    expect([path('duplicate'), verb('duplicate')]).toEqual([':id/duplicate', 1]);
    expect([path('exportXlsx'), verb('exportXlsx')]).toEqual([':id/export', 0]);
    expect([path('remove'), verb('remove')]).toEqual([':id', 3]);
  });

  it('delega en el servicio con el usuario autenticado', async () => {
    const service: any = Object.fromEntries(['list', 'create', 'createFromPackage', 'findOne', 'update', 'replaceItems', 'duplicate', 'remove'].map((k) => [k, jest.fn().mockResolvedValue(k)]));
    const c = new PbcTemplatesController(service);
    const q = { auditType: 'FISCAL' } as any;
    await c.list(q, user); expect(service.list).toHaveBeenCalledWith(user, q);
    const dto = { name: 'x' } as any;
    await c.create(dto, user); expect(service.create).toHaveBeenCalledWith(dto, user);
    await c.fromPackage('pk1', dto, user); expect(service.createFromPackage).toHaveBeenCalledWith('pk1', dto, user);
    await c.findOne('t1', user); expect(service.findOne).toHaveBeenCalledWith('t1', user);
    await c.update('t1', dto, user); expect(service.update).toHaveBeenCalledWith('t1', dto, user);
    await c.replaceItems('t1', { items: [] }, user); expect(service.replaceItems).toHaveBeenCalledWith('t1', { items: [] }, user);
    await c.duplicate('t1', user); expect(service.duplicate).toHaveBeenCalledWith('t1', user);
    await c.remove('t1', user); expect(service.remove).toHaveBeenCalledWith('t1', user);
  });

  it('export: .xlsx como adjunto con nombre seguro y sin caché (la cabecera Cache-Control está declarada)', async () => {
    const buffer = Buffer.from('PK');
    const service: any = { exportXlsx: jest.fn().mockResolvedValue({ filename: 'Plantilla_ñ"x.xlsx', buffer }) };
    const file: any = await new PbcTemplatesController(service).exportXlsx('t1', user);
    expect(service.exportXlsx).toHaveBeenCalledWith('t1', user);
    const headers = file.getHeaders();
    expect(headers.type).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(headers.disposition).toContain('attachment;');
    expect(headers.disposition).toContain(`filename="Plantilla___x.xlsx"`); // ñ y " → _ ; sin comillas ni no-ASCII en la versión simple
    expect(headers.disposition).toContain("filename*=UTF-8''");
    expect(headers.length).toBe(2);
    const cache = Reflect.getMetadata('__headers__', (PbcTemplatesController.prototype as any).exportXlsx);
    expect(cache).toEqual([{ name: 'Cache-Control', value: 'private, no-store' }]);
  });
});

describe('PbcTemplatesController · validación de los DTOs (el ValidationPipe real)', () => {
  const okItem = { title: 'Balance' };

  it('alta: acepta el mínimo y los opcionales; rechaza campos desconocidos y tipos mal formados', async () => {
    await expect(run({ name: 'A' }, CreatePbcTemplateDto)).resolves.toBeInstanceOf(CreatePbcTemplateDto);
    const ok: any = await run({ name: 'A', description: 'd', auditTypes: ['FISCAL', 'AML'], subtypes: ['x'], items: [{ ...okItem, priority: 'HIGH', dueOffsetDays: -365 }] }, CreatePbcTemplateDto);
    expect(ok.items[0].dueOffsetDays).toBe(-365);
    await rejects({ name: 'A', basura: 1 }, CreatePbcTemplateDto);
    await rejects({}, CreatePbcTemplateDto);
    await rejects({ name: '' }, CreatePbcTemplateDto);
    await rejects({ name: 'n'.repeat(151) }, CreatePbcTemplateDto);
    await rejects({ name: 'A', auditTypes: ['NO_EXISTE'] }, CreatePbcTemplateDto);
    await rejects({ name: 'A', auditTypes: Array(17).fill('FISCAL') }, CreatePbcTemplateDto);
    await rejects({ name: 'A', subtypes: Array(21).fill('x') }, CreatePbcTemplateDto);
    await rejects({ name: 'A', subtypes: ['x'.repeat(41)] }, CreatePbcTemplateDto);
    await rejects({ name: 'A', items: [{ ...okItem, extra: 1 }] }, CreatePbcTemplateDto);
    await rejects({ name: 'A', items: [{ ...okItem, priority: 'URGENTE' }] }, CreatePbcTemplateDto);
    await rejects({ name: 'A', items: [{ ...okItem, dueOffsetDays: 366 }] }, CreatePbcTemplateDto);
    await rejects({ name: 'A', items: [{ ...okItem, dueOffsetDays: -366 }] }, CreatePbcTemplateDto);
    await rejects({ name: 'A', items: [{ ...okItem, dueOffsetDays: 1.5 }] }, CreatePbcTemplateDto);
    await rejects({ name: 'A', items: [{ title: '' }] }, CreatePbcTemplateDto);
    await rejects({ name: 'A', items: [{ title: 'x'.repeat(301) }] }, CreatePbcTemplateDto);
    await rejects({ name: 'A', items: [{ ...okItem, description: 'x'.repeat(4001) }] }, CreatePbcTemplateDto);
    await rejects({ name: 'A', items: Array.from({ length: 301 }, () => okItem) }, CreatePbcTemplateDto);
  });

  it('PATCH: `active` es booleano ESTRICTO ("false" no se vuelve true; "sí" se rechaza)', async () => {
    expect(((await run({ active: false }, UpdatePbcTemplateDto)) as any).active).toBe(false);
    expect(((await run({ active: 'false' }, UpdatePbcTemplateDto)) as any).active).toBe(false);
    expect(((await run({ active: 'true' }, UpdatePbcTemplateDto)) as any).active).toBe(true);
    await rejects({ active: 'sí' }, UpdatePbcTemplateDto);
    await rejects({ active: 1 }, UpdatePbcTemplateDto);
    await rejects({ name: '' }, UpdatePbcTemplateDto);
    await rejects({ items: [] }, UpdatePbcTemplateDto); // los ítems solo por PUT
  });

  it('PUT items: exige la lista; acepta ids de ítems existentes; tope de 300', async () => {
    await expect(run({ items: [] }, ReplaceTemplateItemsDto)).resolves.toBeTruthy();
    const ok: any = await run({ items: [{ id: 'abc', title: 'a' }] }, ReplaceTemplateItemsDto);
    expect(ok.items[0].id).toBe('abc');
    await rejects({}, ReplaceTemplateItemsDto);
    await rejects({ items: [{ id: 'x'.repeat(65), title: 'a' }] }, ReplaceTemplateItemsDto);
    await rejects({ items: Array.from({ length: 301 }, () => ({ title: 'a' })) }, ReplaceTemplateItemsDto);
  });

  it('from-package: nombre obligatorio', async () => {
    await expect(run({ name: 'Mi lista' }, TemplateFromPackageDto)).resolves.toBeTruthy();
    await rejects({}, TemplateFromPackageDto);
    await rejects({ name: 'x', otro: 1 }, TemplateFromPackageDto);
  });

  it('consulta: auditType válido, includeInactive estricto, nada más', async () => {
    const q: any = await run({ auditType: 'FISCAL', subtype: 'Renta', includeInactive: 'true' }, ListPbcTemplatesQueryDto, 'query');
    expect(q).toMatchObject({ auditType: 'FISCAL', subtype: 'Renta', includeInactive: true });
    expect(((await run({ includeInactive: 'false' }, ListPbcTemplatesQueryDto, 'query')) as any).includeInactive).toBe(false);
    await rejects({ auditType: 'NO_EXISTE' }, ListPbcTemplatesQueryDto, 'query');
    await rejects({ includeInactive: 'quizás' }, ListPbcTemplatesQueryDto, 'query');
    await rejects({ organizationId: 'otra' }, ListPbcTemplatesQueryDto, 'query'); // la organización nunca viene del cliente
  });
});
