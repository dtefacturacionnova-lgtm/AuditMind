/* eslint-disable @typescript-eslint/no-explicit-any */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';
import { PublicThrottlerGuard } from '../signatures/public-throttle';
import { PbcController } from './pbc.controller';
import { PbcPortalController } from './pbc-portal.controller';
import { PbcService } from './pbc.service';
import { PbcItemsService } from './pbc-items.service';
import { PbcExcelService } from './pbc-excel.service';
import { PbcPortalService } from './pbc-portal.service';

const TOKEN = 'T'.repeat(43);
const SESSION = 'S'.repeat(43);
const XFF = { 'x-forwarded-for': '203.0.113.7' };

function mockService() {
  const fn = (name: string) => jest.fn(async (..._a: any[]) => ({ ok: name }));
  return {
    // lado del auditado (PbcPortalService)
    getCover: fn('getCover'), sendOtp: fn('sendOtp'), verifyOtp: fn('verifyOtp'), getRequest: fn('getRequest'),
    addMessage: fn('addMessage'), submit: fn('submit'), uploadFile: fn('uploadFile'), removeFile: fn('removeFile'),
    // F2 (paquetes e ítems)
    addItemMessage: fn('addItemMessage'), deliver: fn('deliver'), done: fn('done'), uploadItemFile: fn('uploadItemFile'),
    // lado del equipo (PbcService)
    getPortalLink: fn('getPortalLink'), regenerateToken: fn('regenerateToken'),
    downloadFile: jest.fn(async (id: string, ..._a: any[]) => (id === 'x1'
      ? { name: 'Balance 2026.xlsx', data: Buffer.from('PK-excel'), contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
      : { name: 'Estados de cuenta Ñ.pdf', data: Buffer.from('%PDF-1.7 prueba'), contentType: 'application/pdf' })),
  };
}

async function startApp(limit = 1000) {
  const svc = mockService();
  const moduleRef = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit }])],
    controllers: [PbcPortalController, PbcController],
    providers: [PublicThrottlerGuard, { provide: PbcService, useValue: svc }, { provide: PbcItemsService, useValue: {} }, { provide: PbcExcelService, useValue: {} }, { provide: PbcPortalService, useValue: svc }],
  }).compile();
  const app: INestApplication = moduleRef.createNestApplication();
  app.getHttpAdapter().getInstance().set('trust proxy', 'loopback'); // idéntico a main.ts
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
  app.setGlobalPrefix('api/v1');
  await app.listen(0, '127.0.0.1');
  const base = (await app.getUrl()).replace('[::1]', '127.0.0.1') + '/api/v1';
  return { app, svc, base };
}

const call = (url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) =>
  fetch(url, { method: init.method ?? 'GET', headers: { 'content-type': 'application/json', ...init.headers }, body: init.body === undefined ? undefined : JSON.stringify(init.body) });

describe('Portal PBC público · token en cabecera, validación y límite por IP', () => {
  let app: INestApplication; let svc: ReturnType<typeof mockService>; let base: string;
  beforeAll(async () => { ({ app, svc, base } = await startApp()); });
  afterAll(async () => { await app.close(); });
  beforeEach(() => jest.clearAllMocks());

  it('lee el token de la CABECERA X-Portal-Token y responde sin caché', async () => {
    const res = await call(`${base}/pbc-portal`, { headers: { 'x-portal-token': TOKEN, ...XFF } });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(svc.getCover).toHaveBeenCalledWith(TOKEN);
  });

  it('GET /pbc-portal ya NO entrega la solicitud: solo la portada; la solicitud exige token y sesión en cabeceras', async () => {
    await call(`${base}/pbc-portal`, { headers: { 'x-portal-token': TOKEN, 'x-portal-session': SESSION, ...XFF } });
    expect(svc.getRequest).not.toHaveBeenCalled();
    const res = await call(`${base}/pbc-portal/request`, { headers: { 'x-portal-token': TOKEN, 'x-portal-session': SESSION, ...XFF } });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(svc.getRequest).toHaveBeenCalledWith(TOKEN, SESSION);
    // sin la cabecera de sesión el servicio la recibe vacía (y responde 401)
    await call(`${base}/pbc-portal/request`, { headers: { 'x-portal-token': TOKEN, ...XFF } });
    expect(svc.getRequest).toHaveBeenLastCalledWith(TOKEN, undefined);
  });

  it('el token y la sesión NUNCA se aceptan por la ruta ni por la query (las rutas viejas ya no existen)', async () => {
    await call(`${base}/pbc-portal?token=${TOKEN}&session=${SESSION}`, { headers: XFF });
    expect(svc.getCover).toHaveBeenCalledWith(undefined);
    await call(`${base}/pbc-portal/request?token=${TOKEN}&session=${SESSION}`, { headers: XFF });
    expect(svc.getRequest).toHaveBeenCalledWith(undefined, undefined);
    for (const path of [`/pbc/portal/${TOKEN}`, `/pbc/portal/${TOKEN}/message`, `/pbc-portal/${TOKEN}`]) {
      const res = await call(`${base}${path}`, { method: path.endsWith('message') ? 'POST' : 'GET', headers: XFF, body: path.endsWith('message') ? { content: 'x' } : undefined });
      expect(res.status).toBe(404);
    }
    expect(svc.addMessage).not.toHaveBeenCalled();
  });

  it('enviar el código: toma el token de la cabecera, no necesita cuerpo y responde sin caché', async () => {
    const res = await call(`${base}/pbc-portal/otp/send`, { method: 'POST', headers: { 'x-portal-token': TOKEN, ...XFF }, body: {} });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(svc.sendOtp).toHaveBeenCalledWith(TOKEN, expect.objectContaining({ ip: expect.any(String) }));
  });

  it('verificar el código: exige exactamente 6 dígitos y no acepta campos de más', async () => {
    const h = { 'x-portal-token': TOKEN, ...XFF };
    const verify = (body: unknown) => call(`${base}/pbc-portal/otp/verify`, { method: 'POST', headers: h, body });
    expect((await verify({ code: '123456' })).status).toBe(200);
    expect(svc.verifyOtp).toHaveBeenCalledWith(TOKEN, '123456', expect.anything());
    for (const bad of [{}, { code: '12345' }, { code: '1234567' }, { code: 'abcdef' }, { code: '12 456' }, { code: '123456', extra: 1 }]) {
      expect((await verify(bad)).status).toBe(400);
    }
    expect(svc.verifyOtp).toHaveBeenCalledTimes(1);
  });

  it('mensaje y envío: toman token y sesión de las cabeceras y validan el cuerpo (largo, tipos, campos de más)', async () => {
    const h = { 'x-portal-token': TOKEN, 'x-portal-session': SESSION, ...XFF };
    expect((await call(`${base}/pbc-portal/message`, { method: 'POST', headers: h, body: { content: 'Hola', fileIds: ['f1'] } })).status).toBe(201);
    expect(svc.addMessage).toHaveBeenCalledWith(TOKEN, SESSION, 'Hola', ['f1'], expect.objectContaining({ ip: expect.any(String) }));
    expect((await call(`${base}/pbc-portal/message`, { method: 'POST', headers: h, body: { content: '' } })).status).toBe(400);
    expect((await call(`${base}/pbc-portal/message`, { method: 'POST', headers: h, body: { content: 'x'.repeat(5001) } })).status).toBe(400);
    expect((await call(`${base}/pbc-portal/message`, { method: 'POST', headers: h, body: { content: 'ok', fileIds: new Array(21).fill('a') } })).status).toBe(400);
    expect((await call(`${base}/pbc-portal/message`, { method: 'POST', headers: h, body: { content: 'ok', fileIds: ['x'.repeat(65)] } })).status).toBe(400);
    expect((await call(`${base}/pbc-portal/message`, { method: 'POST', headers: h, body: { content: 'ok', organizationId: 'otra' } })).status).toBe(400);
    expect(svc.addMessage).toHaveBeenCalledTimes(1);

    expect((await call(`${base}/pbc-portal/submit`, { method: 'POST', headers: h, body: { auditeeNotes: 'listo' } })).status).toBe(201);
    expect(svc.submit).toHaveBeenCalledWith(TOKEN, SESSION, 'listo', expect.objectContaining({ ip: expect.any(String) }));
    expect((await call(`${base}/pbc-portal/submit`, { method: 'POST', headers: h, body: { auditeeNotes: 'x'.repeat(5001) } })).status).toBe(400);
  });

  it('ya no se aceptan nombres ni enlaces escritos a mano como adjuntos: attachmentUrls y fileUrls se rechazan (los archivos se suben y se nombran por id)', async () => {
    const h = { 'x-portal-token': TOKEN, 'x-portal-session': SESSION, ...XFF };
    expect((await call(`${base}/pbc-portal/message`, { method: 'POST', headers: h, body: { content: 'Hola', attachmentUrls: ['https://sitio.malo/x.pdf'] } })).status).toBe(400);
    expect((await call(`${base}/pbc-portal/submit`, { method: 'POST', headers: h, body: { auditeeNotes: 'listo', fileUrls: ['libro.pdf'] } })).status).toBe(400);
    expect(svc.addMessage).not.toHaveBeenCalled();
    expect(svc.submit).not.toHaveBeenCalled();
  });

  it('subir un archivo: multipart con token y sesión en cabeceras, 201 sin caché; quitarlo pasa el id; un archivo mayor de 10 MB se rechaza antes de llegar al servicio', async () => {
    const h = { 'x-portal-token': TOKEN, 'x-portal-session': SESSION, ...XFF };
    const send = (bytes: number) => {
      const form = new FormData();
      form.append('file', new Blob([Buffer.alloc(bytes, 1)], { type: 'application/pdf' }), 'estados.pdf');
      return fetch(`${base}/pbc-portal/files`, { method: 'POST', headers: h, body: form });
    };
    const ok = await send(1024);
    expect(ok.status).toBe(201);
    expect(ok.headers.get('cache-control')).toBe('no-store');
    expect(svc.uploadFile).toHaveBeenCalledTimes(1);
    const [token, session, file] = svc.uploadFile.mock.calls[0];
    expect([token, session, file.originalname, file.buffer.length]).toEqual([TOKEN, SESSION, 'estados.pdf', 1024]);

    // Un POST con campos de texto de más no llega al servicio (Multer los limita: no se llena la memoria antes de validar el enlace)
    const withFields = new FormData();
    withFields.append('file', new Blob([Buffer.alloc(10, 1)]), 'a.pdf');
    withFields.append('extra', 'x');
    expect((await fetch(`${base}/pbc-portal/files`, { method: 'POST', headers: h, body: withFields })).status).toBeGreaterThanOrEqual(400);
    expect(svc.uploadFile).toHaveBeenCalledTimes(1);

    expect((await send(11 * 1024 * 1024)).status).toBe(413);
    expect(svc.uploadFile).toHaveBeenCalledTimes(1);

    const del = await call(`${base}/pbc-portal/files/f1`, { method: 'DELETE', headers: h });
    expect(del.status).toBe(200);
    expect(del.headers.get('cache-control')).toBe('no-store');
    expect(svc.removeFile).toHaveBeenCalledWith(TOKEN, SESSION, 'f1', expect.objectContaining({ ip: expect.any(String) }));
  });

  it('la descarga de un archivo entregado es del equipo (no pública), va como adjunto con el nombre protegido y no se cachea', async () => {
    const res = await call(`${base}/pbc/files/f1/download`, { headers: XFF });
    expect(res.status).toBe(200);
    expect(svc.downloadFile).toHaveBeenCalledWith('f1', undefined); // sin usuario: los guards de la app real lo exigen
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const disposition = res.headers.get('content-disposition') ?? '';
    expect(disposition).toBe("attachment; filename=\"Estados de cuenta _.pdf\"; filename*=UTF-8''Estados%20de%20cuenta%20%C3%91.pdf");
    expect(await res.text()).toBe('%PDF-1.7 prueba');

    // Excel o Word revisado: se entrega tal cual, con su extensión y su tipo, siempre como adjunto
    const xl = await call(`${base}/pbc/files/x1/download`, { headers: XFF });
    expect(xl.status).toBe(200);
    expect(xl.headers.get('content-type')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(xl.headers.get('content-disposition')).toBe("attachment; filename=\"Balance 2026.xlsx\"; filename*=UTF-8''Balance%202026.xlsx");
  });

  it('las rutas del portal son públicas y las del equipo (copiar y regenerar enlace) NO', () => {
    const isPublic = (cls: any, method: string) => Reflect.getMetadata(IS_PUBLIC_KEY, cls.prototype[method]) === true;
    for (const m of ['getCover', 'sendOtp', 'verifyOtp', 'getRequest', 'addMessage', 'submit', 'uploadFile', 'removeFile', 'addItemMessage', 'deliver', 'done', 'uploadItemFile']) {
      expect(isPublic(PbcPortalController, m)).toBe(true);
    }
    for (const m of ['getPortalLink', 'regenerateToken', 'findOne', 'create', 'downloadFile']) expect(isPublic(PbcController, m)).toBe(false);
  });

  it('copiar y regenerar el enlace no se cachean', async () => {
    for (const [method, path] of [['GET', '/pbc/p1/portal-link'], ['POST', '/pbc/p1/regenerate-token']] as const) {
      const res = await call(`${base}${path}`, { method, headers: XFF, body: method === 'POST' ? {} : undefined });
      expect(res.status).toBeLessThan(300);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });
});

describe('Portal PBC público · rutas de requerimientos (F2)', () => {
  let app: INestApplication; let svc: ReturnType<typeof mockService>; let base: string;
  beforeAll(async () => { ({ app, svc, base } = await startApp()); });
  afterAll(async () => { await app.close(); });
  beforeEach(() => jest.clearAllMocks());
  const h = { 'x-portal-token': TOKEN, 'x-portal-session': SESSION, ...XFF };
  const post = (path: string, body: unknown, headers: Record<string, string> = h) => call(`${base}/pbc-portal${path}`, { method: 'POST', headers, body });

  it('entregar un requerimiento: el id va en la RUTA, token y sesión en cabeceras, la nota se valida (≤ 2000, sin campos de más) y no se cachea', async () => {
    const res = await post('/items/it-1/deliver', { note: 'Adjunto el balance' });
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(svc.deliver).toHaveBeenCalledWith(TOKEN, SESSION, 'it-1', 'Adjunto el balance', expect.objectContaining({ ip: expect.any(String) }));
    expect((await post('/items/it-1/deliver', {})).status).toBe(201); // la nota es opcional (el servicio exige archivo o nota)
    expect(svc.deliver).toHaveBeenLastCalledWith(TOKEN, SESSION, 'it-1', undefined, expect.anything());
    expect((await post('/items/it-1/deliver', { note: 'x'.repeat(2001) })).status).toBe(400);
    expect((await post('/items/it-1/deliver', { note: 'ok', status: 'ACCEPTED' })).status).toBe(400); // no se puede mandar un estado
    expect((await post('/items/it-1/deliver', { note: 'ok', packageId: 'otro' })).status).toBe(400);
    expect(svc.deliver).toHaveBeenCalledTimes(2); // (un número en vez de texto lo convierte la conversión implícita global del ValidationPipe: no es validación de este DTO)
  });

  it('«Terminé este paquete»: nota opcional ≤ 2000, sin campos de más, sin caché', async () => {
    const res = await post('/done', { note: 'Falta el contrato: lo firma el gerente el viernes' });
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(svc.done).toHaveBeenCalledWith(TOKEN, SESSION, 'Falta el contrato: lo firma el gerente el viernes', expect.anything());
    expect((await post('/done', {})).status).toBe(201);
    expect((await post('/done', { note: 'x'.repeat(2001) })).status).toBe(400);
    expect((await post('/done', { note: 'ok', clientDoneAt: '2026-01-01' })).status).toBe(400);
    expect(svc.done).toHaveBeenCalledTimes(2);
  });

  it('mensaje en el hilo de un requerimiento: mismo cuerpo que el general, el id de la ruta llega al servicio', async () => {
    expect((await post('/items/it-2/messages', { content: 'Hola', fileIds: ['f1'] })).status).toBe(201);
    expect(svc.addItemMessage).toHaveBeenCalledWith(TOKEN, SESSION, 'it-2', 'Hola', ['f1'], expect.anything());
    expect((await post('/items/it-2/messages', { content: '' })).status).toBe(400);
    expect((await post('/items/it-2/messages', { content: 'x'.repeat(5001) })).status).toBe(400);
    expect((await post('/items/it-2/messages', { content: 'ok', itemId: 'otro' })).status).toBe(400);
    expect((await post('/items/it-2/messages', { content: 'ok', attachmentUrls: ['https://malo.example/x.pdf'] })).status).toBe(400);
    expect(svc.addItemMessage).toHaveBeenCalledTimes(1);
  });

  it('subir a un requerimiento: multipart con el id en la ruta, 201 sin caché, un archivo de más de 10 MB o con campos de texto de más no llega al servicio', async () => {
    const send = (bytes: number, withField = false) => {
      const form = new FormData();
      form.append('file', new Blob([Buffer.alloc(bytes, 1)], { type: 'application/pdf' }), 'estados.pdf');
      if (withField) form.append('itemId', 'otro-item');
      return fetch(`${base}/pbc-portal/items/it-3/files`, { method: 'POST', headers: h, body: form });
    };
    const ok = await send(1024);
    expect(ok.status).toBe(201);
    expect(ok.headers.get('cache-control')).toBe('no-store');
    expect(svc.uploadItemFile).toHaveBeenCalledTimes(1);
    const [token, session, itemId, file, info] = svc.uploadItemFile.mock.calls[0];
    expect([token, session, itemId, file.originalname, file.buffer.length]).toEqual([TOKEN, SESSION, 'it-3', 'estados.pdf', 1024]);
    expect(info).toMatchObject({ ip: expect.any(String) });
    expect((await send(10, true)).status).toBeGreaterThanOrEqual(400); // el id del requerimiento NUNCA viaja en el cuerpo
    expect((await send(11 * 1024 * 1024)).status).toBe(413);
    expect(svc.uploadItemFile).toHaveBeenCalledTimes(1);
    expect(svc.uploadFile).not.toHaveBeenCalled(); // la ruta de compatibilidad es otra
  });

  it('el token y la sesión tampoco se aceptan por la ruta ni la query en las rutas nuevas', async () => {
    await call(`${base}/pbc-portal/items/it-1/deliver?token=${TOKEN}&session=${SESSION}`, { method: 'POST', headers: XFF, body: {} });
    expect(svc.deliver).toHaveBeenCalledWith(undefined, undefined, 'it-1', undefined, expect.anything());
    expect((await call(`${base}/pbc-portal/${TOKEN}/items/it-1/deliver`, { method: 'POST', headers: XFF, body: {} })).status).toBe(404);
  });

  it('las rutas nuevas son solo POST (un GET a deliver o done no existe)', async () => {
    expect((await call(`${base}/pbc-portal/items/it-1/deliver`, { headers: h })).status).toBe(404);
    expect((await call(`${base}/pbc-portal/done`, { headers: h })).status).toBe(404);
  });
});

describe('Portal PBC público · límites propios del portal (F2)', () => {
  it('las subidas tienen su propio tope de 30 por minuto por IP (el de la firma sigue en 10) y cada ruta cuenta aparte', async () => {
    const { app, base } = await startApp();
    try {
      const h = { 'x-portal-token': TOKEN, 'x-portal-session': SESSION, 'x-forwarded-for': '198.51.100.40' };
      const send = (path: string) => {
        const form = new FormData();
        form.append('file', new Blob([Buffer.alloc(8, 1)], { type: 'application/pdf' }), 'a.pdf');
        return fetch(`${base}/pbc-portal${path}`, { method: 'POST', headers: h, body: form });
      };
      for (let i = 0; i < 30; i++) expect((await send('/items/it-1/files')).status).toBe(201);
      expect((await send('/items/it-1/files')).status).toBe(429);
      expect((await send('/files')).status).toBe(201); // la ruta de compatibilidad lleva su propio contador
    } finally {
      await app.close();
    }
  });
});

describe('Portal PBC público · límite de intentos por IP', () => {
  it('bloquea con 429 al pasar las 30 lecturas por minuto de una IP, sin afectar a otra', async () => {
    const { app, base } = await startApp();
    try {
      const ip = (n: string) => ({ 'x-portal-token': TOKEN, 'x-forwarded-for': n });
      for (let i = 0; i < 30; i++) expect((await call(`${base}/pbc-portal`, { headers: ip('198.51.100.9') })).status).toBe(200);
      const blocked = await call(`${base}/pbc-portal`, { headers: ip('198.51.100.9') });
      expect(blocked.status).toBe(429);
      expect((await blocked.json()).message).toMatch(/Demasiadas solicitudes/);
      // otra IP en la misma ventana sigue pasando
      expect((await call(`${base}/pbc-portal`, { headers: ip('198.51.100.10') })).status).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('enviar códigos tiene su tope (10 por hora por IP) y verificarlos el suyo (20 por hora)', async () => {
    const { app, base } = await startApp();
    try {
      const h = { 'x-portal-token': TOKEN, 'x-forwarded-for': '198.51.100.30' };
      for (let i = 0; i < 10; i++) expect((await call(`${base}/pbc-portal/otp/send`, { method: 'POST', headers: h, body: {} })).status).toBe(200);
      expect((await call(`${base}/pbc-portal/otp/send`, { method: 'POST', headers: h, body: {} })).status).toBe(429);
      const v = { 'x-portal-token': TOKEN, 'x-forwarded-for': '198.51.100.31' };
      for (let i = 0; i < 20; i++) expect((await call(`${base}/pbc-portal/otp/verify`, { method: 'POST', headers: v, body: { code: '123456' } })).status).toBe(200);
      expect((await call(`${base}/pbc-portal/otp/verify`, { method: 'POST', headers: v, body: { code: '123456' } })).status).toBe(429);
    } finally {
      await app.close();
    }
  });

  it('las escrituras (mensaje y envío) tienen su propio tope de 10 por minuto', async () => {
    const { app, base } = await startApp();
    try {
      const h = { 'x-portal-token': TOKEN, 'x-forwarded-for': '198.51.100.20' };
      for (let i = 0; i < 10; i++) expect((await call(`${base}/pbc-portal/message`, { method: 'POST', headers: h, body: { content: 'hola' } })).status).toBe(201);
      expect((await call(`${base}/pbc-portal/message`, { method: 'POST', headers: h, body: { content: 'hola' } })).status).toBe(429);
    } finally {
      await app.close();
    }
  });
});
