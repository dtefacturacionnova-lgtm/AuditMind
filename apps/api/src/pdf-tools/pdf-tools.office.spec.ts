/* eslint-disable @typescript-eslint/no-explicit-any */
import { HttpException } from '@nestjs/common';
import { PdfToolsService } from './pdf-tools.service';

/** Conversión de Word/Excel/PowerPoint a PDF para la vista previa de papeles: errores claros y con el tope de tiempo de quien llama. */
describe('PdfToolsService.convertOfficeToPdf', () => {
  const svc = new PdfToolsService({ get: (_k: string, d?: string) => d ?? 'http://stirling.test' } as any);
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; jest.restoreAllMocks(); });

  const reply = (body: string | Buffer, status = 200) => ({ ok: status < 400, status, text: async () => String(body), arrayBuffer: async () => Buffer.from(body) } as any);

  it('entrega el PDF que devuelve Stirling y llama a la ruta de conversión con el tope de tiempo pedido', async () => {
    const f = jest.fn(async () => reply('%PDF-1.7 ficticio'));
    global.fetch = f as any;
    const out = await svc.convertOfficeToPdf(Buffer.from('x'), 'a.docx', 'application/msword', 5000);
    expect(out.subarray(0, 5).toString()).toBe('%PDF-');
    const [url, init] = f.mock.calls[0] as any;
    expect(url).toMatch(/\/api\/v1\/convert\/file\/pdf$/);
    expect(init.method).toBe('POST');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.body.get('fileInput').name).toBe('a.docx');
  });

  it('se pasa del tiempo → 504 con un mensaje que manda a descargar', async () => {
    global.fetch = (jest.fn(async () => { const e = new Error('tiempo'); e.name = 'TimeoutError'; throw e; }) as any);
    await expect(svc.convertOfficeToPdf(Buffer.from('x'), 'a.docx', '', 10)).rejects.toMatchObject({ status: 504 });
    await expect(svc.convertOfficeToPdf(Buffer.from('x'), 'a.docx', '', 10)).rejects.toThrow(/Descarga el archivo/);
  });

  it('Stirling caído → 502; Stirling con error → 502 sin repetir su detalle interno', async () => {
    global.fetch = (jest.fn(async () => { throw new Error('ECONNREFUSED'); }) as any);
    await expect(svc.convertOfficeToPdf(Buffer.from('x'), 'a.docx', '', 10)).rejects.toMatchObject({ status: 502 });
    global.fetch = (jest.fn(async () => reply('java.lang.NullPointerException en /opt/stirling/…', 500)) as any);
    const err = await svc.convertOfficeToPdf(Buffer.from('x'), 'a.docx', '', 10).catch((e) => e as HttpException);
    expect((err as HttpException).getStatus()).toBe(502);
    expect(JSON.stringify((err as HttpException).getResponse())).not.toMatch(/NullPointer|stirling\//i);
  });

  it('si lo que vuelve no es un PDF → 502', async () => {
    global.fetch = (jest.fn(async () => reply('<html>error</html>')) as any);
    await expect(svc.convertOfficeToPdf(Buffer.from('x'), 'a.docx', '', 10)).rejects.toMatchObject({ status: 502 });
  });
});
