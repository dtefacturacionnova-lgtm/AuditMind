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
    expect(svc.addMessage).toHaveBeenCalledWith(TOKEN, SESSION, 'Hola', ['f1']);
    expect((await call(`${base}/pbc-portal/message`, { method: 'POST', headers: h, body: { content: '' } })).status).toBe(400);
    expect((await call(`${base}/pbc-portal/message`, { method: 'POST', headers: h, body: { content: 'x'.repeat(5001) } })).status).toBe(400);
    expect((await call(`${base}/pbc-portal/message`, { method: 'POST', headers: h, body: { content: 'ok', fileIds: new Array(21).fill('a') } })).status).toBe(400);
    expect((await call(`${base}/pbc-portal/message`, { method: 'POST', headers: h, body: { content: 'ok', fileIds: ['x'.repeat(65)] } })).status).toBe(400);
    expect((await call(`${base}/pbc-portal/message`, { method: 'POST', headers: h, body: { content: 'ok', organizationId: 'otra' } })).status).toBe(400);
    expect(svc.addMessage).toHaveBeenCalledTimes(1);

    expect((await call(`${base}/pbc-portal/submit`, { method: 'POST', headers: h, body: { auditeeNotes: 'listo' } })).status).toBe(201);
    expect(svc.submit).toHaveBeenCalledWith(TOKEN, SESSION, 'listo');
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
    expect(svc.removeFile).toHaveBeenCalledWith(TOKEN, SESSION, 'f1');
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
    for (const m of ['getCover', 'sendOtp', 'verifyOtp', 'getRequest', 'addMessage', 'submit', 'uploadFile', 'removeFile']) expect(isPublic(PbcPortalController, m)).toBe(true);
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
