/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException } from '@nestjs/common';
import * as ssrf from '../common/utils/ssrf.util';
import { PdfToolsService } from './pdf-tools.service';
import { BUILTIN_TSA_URLS, DEFAULT_TSA_URL, assertAllowedTsaUrl, normalizeTsaUrl, parseConfiguredTsaUrls } from './tsa-url.util';

/**
 * Sello de tiempo (revisión de seguridad 2026-12-03): la dirección de la autoridad solo puede ser una de una lista cerrada, con forma válida y que
 * resuelva a IP públicas. Una dirección de usuario o un error de configuración no puede llevar al servidor a la red interna ni a los metadatos del VPS.
 */
const PUBLIC = jest.spyOn(ssrf, 'isPublicHost');
beforeEach(() => { PUBLIC.mockReset(); PUBLIC.mockResolvedValue(true); });
afterAll(() => PUBLIC.mockRestore());

describe('normalizeTsaUrl: solo direcciones con forma aceptable', () => {
  it('acepta http/https con nombre de dominio y las deja en forma canónica', () => {
    expect(normalizeTsaUrl('http://timestamp.digicert.com')).toBe('http://timestamp.digicert.com');
    expect(normalizeTsaUrl('  HTTPS://Timestamp.Sectigo.com/ ')).toBe('https://timestamp.sectigo.com');
    expect(normalizeTsaUrl('https://tsa.ejemplo.com:8443/tsr/')).toBe('https://tsa.ejemplo.com:8443/tsr');
  });
  it.each([
    ['IP privada 10.x', 'http://10.0.0.5/tsa'],
    ['IP privada 192.168.x', 'http://192.168.1.10'],
    ['IP privada 172.16.x', 'http://172.16.0.1/'],
    ['loopback 127.0.0.1', 'http://127.0.0.1:8090/api/v1/security/timestamp-pdf'],
    ['loopback localhost', 'http://localhost:4003/'],
    ['IPv6 loopback', 'http://[::1]:8003/'],
    ['IPv6 mapeada', 'http://[::ffff:127.0.0.1]/'],
    ['link-local / metadatos de la nube', 'http://169.254.169.254/latest/meta-data/'],
    ['IP pública (solo se admiten nombres)', 'http://8.8.8.8/'],
    ['IP decimal disfrazada', 'http://2130706433/'],
    ['IP en hexadecimal', 'http://0x7f000001/'],
    ['nombre interno de una palabra', 'http://stirling/'],
    ['nombre interno de Google', 'http://metadata.google.internal/computeMetadata/v1/'],
    ['.local', 'http://impresora.local/'],
    ['con usuario y contraseña', 'https://usuario:clave@timestamp.sectigo.com/'],
    ['con parámetros', 'https://timestamp.sectigo.com/?x=1'],
    ['file:', 'file:///etc/passwd'],
    ['ftp:', 'ftp://timestamp.digicert.com/'],
    ['gopher:', 'gopher://timestamp.digicert.com/'],
    ['sin esquema', 'timestamp.digicert.com'],
    ['vacía', ''],
  ])('rechaza %s', (_n, url) => expect(normalizeTsaUrl(url)).toBeNull());
  it('rechaza lo que no es texto', () => {
    for (const v of [null, undefined, 42, {}, ['http://timestamp.digicert.com']]) expect(normalizeTsaUrl(v)).toBeNull();
  });
});

describe('assertAllowedTsaUrl: lista cerrada + dirección pública', () => {
  it('acepta las integradas y devuelve la forma canónica', async () => {
    for (const u of BUILTIN_TSA_URLS) await expect(assertAllowedTsaUrl(u)).resolves.toBe(u);
    expect(BUILTIN_TSA_URLS).toContain(DEFAULT_TSA_URL);
    expect(DEFAULT_TSA_URL.startsWith('http://')).toBe(true); // DigiCert no ofrece HTTPS
  });
  it('acepta las del administrador (SIGNATURE_TSA_URLS) y rechaza cualquier otra aunque tenga buena forma', async () => {
    const cfg = parseConfiguredTsaUrls('https://tsa.ejemplo.com/tsr , http://timestamp.digicert.com');
    await expect(assertAllowedTsaUrl('https://tsa.ejemplo.com/tsr', cfg)).resolves.toBe('https://tsa.ejemplo.com/tsr');
    await expect(assertAllowedTsaUrl('https://tsa.ejemplo.com/tsr')).rejects.toThrow(/no está en la lista/); // sin la lista del administrador
    await expect(assertAllowedTsaUrl('https://tsa.ejemplo.com/otra-ruta', cfg)).rejects.toThrow(/no está en la lista/);
    await expect(assertAllowedTsaUrl('https://atacante.example.org', cfg)).rejects.toBeInstanceOf(BadRequestException);
  });
  it.each([
    ['10.0.0.5'], ['127.0.0.1'], ['169.254.169.254'], ['192.168.0.1'], ['[::1]'], ['localhost'], ['metadata.google.internal'],
  ])('una IP o nombre interno (%s) se rechaza AUNQUE el administrador lo ponga en su lista', async (host) => {
    const cfg = parseConfiguredTsaUrls(`http://${host}/tsa`);
    expect(cfg).toEqual([]); // ni siquiera entra en la lista
    await expect(assertAllowedTsaUrl(`http://${host}/tsa`, cfg)).rejects.toBeInstanceOf(BadRequestException);
    expect(PUBLIC).not.toHaveBeenCalled(); // se corta por la forma, antes de resolver nada
  });
  it('un nombre de la lista que resuelve a una dirección interna se rechaza (DNS apuntando adentro)', async () => {
    PUBLIC.mockResolvedValue(false);
    await expect(assertAllowedTsaUrl('http://timestamp.digicert.com')).rejects.toThrow(/interna o privada/);
    expect(PUBLIC).toHaveBeenCalledWith('timestamp.digicert.com');
  });
  it('rechaza esquemas ajenos y direcciones con usuario, aunque el host esté en la lista', async () => {
    for (const u of ['ftp://timestamp.digicert.com', 'https://x:y@timestamp.sectigo.com', 'http://timestamp.digicert.com/?a=b', 'file:///etc/passwd']) {
      await expect(assertAllowedTsaUrl(u)).rejects.toBeInstanceOf(BadRequestException);
    }
  });
});

describe('parseConfiguredTsaUrls', () => {
  it('lee la lista separada por comas, ignora vacíos y entradas inaceptables', () => {
    expect(parseConfiguredTsaUrls('https://timestamp.sectigo.com,http://timestamp.digicert.com')).toEqual(['https://timestamp.sectigo.com', 'http://timestamp.digicert.com']);
    expect(parseConfiguredTsaUrls(' , ,http://127.0.0.1/x, https://ok.example.com ')).toEqual(['https://ok.example.com']);
    expect(parseConfiguredTsaUrls(undefined)).toEqual([]);
    expect(parseConfiguredTsaUrls('')).toEqual([]);
  });
});

describe('PdfToolsService.timestampPdf: nada sale hacia una dirección no autorizada', () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; });
  const make = (env: Record<string, string> = {}) => new PdfToolsService({ get: (k: string, d?: string) => env[k] ?? d ?? 'http://stirling.test' } as any);
  const okFetch = () => jest.fn(async (..._a: any[]) => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/pdf' }), arrayBuffer: async () => Buffer.from('%PDF-1.7') }) as any);

  it('una dirección interna o de metadatos NO llega a Stirling (no se hace ninguna petición)', async () => {
    const f = okFetch(); global.fetch = f as any;
    for (const u of ['http://169.254.169.254/latest/meta-data/', 'http://127.0.0.1:8003/', 'http://10.0.0.1/', 'https://atacante.example.org/tsa', 'http://localhost:4003']) {
      await expect(make().timestampPdf(Buffer.from('x'), 'a.pdf', u)).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(f).not.toHaveBeenCalled();
  });
  it('sin dirección usa DigiCert (como siempre) y le pasa a Stirling la forma canónica', async () => {
    const f = okFetch(); global.fetch = f as any;
    await make().timestampPdf(Buffer.from('x'), 'a.pdf');
    const body = (f.mock.calls[0] as any)[1].body as FormData;
    expect(body.get('tsaUrl')).toBe('http://timestamp.digicert.com');
  });
  it('acepta Sectigo por HTTPS y la lista del administrador (la de producción)', async () => {
    const f = okFetch(); global.fetch = f as any;
    const svc = make({ SIGNATURE_TSA_URLS: 'https://timestamp.sectigo.com,http://timestamp.digicert.com' });
    await svc.timestampPdf(Buffer.from('x'), 'a.pdf', 'https://timestamp.sectigo.com');
    await svc.timestampPdf(Buffer.from('x'), 'a.pdf', 'http://timestamp.digicert.com');
    expect(f).toHaveBeenCalledTimes(2);
  });
});
