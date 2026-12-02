/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException } from '@nestjs/common';
import { PdfToolsController } from './pdf-tools.controller';

/**
 * POST /pdf-tools/timestamp: la autoridad de sello de tiempo la fija el servidor. Antes el campo `tsaUrl` del cuerpo llegaba tal cual a Stirling-PDF,
 * que contactaba cualquier dirección que mandara un usuario con sesión (incluidos servidores internos). Revisión de privacidad 2026-12-02.
 */
function setup() {
  const pdf = Buffer.from('%PDF-1.7 sellado');
  const service: any = { timestampPdf: jest.fn(async () => pdf) };
  const controller = new PdfToolsController(service, {} as any);
  const headers: Record<string, unknown> = {};
  const res: any = { setHeader: (k: string, v: unknown) => { headers[k] = v; }, send: jest.fn() };
  const file: any = { buffer: Buffer.from('%PDF-1.7 original'), originalname: 'informe.pdf' };
  return { controller, service, res, headers, file, pdf };
}

describe('POST /pdf-tools/timestamp: sin autoridad elegida por el usuario', () => {
  it('sin tsaUrl: sella con la autoridad del servidor (no se le pasa ninguna dirección al servicio) y devuelve el PDF', async () => {
    const { controller, service, res, file, pdf, headers } = setup();
    await controller.timestampPdf(file, {}, res);
    expect(service.timestampPdf).toHaveBeenCalledTimes(1);
    expect(service.timestampPdf.mock.calls[0]).toEqual([file.buffer, 'informe.pdf']); // sin tercer argumento
    expect(res.send).toHaveBeenCalledWith(pdf);
    expect(headers['Content-Disposition']).toBe('attachment; filename="informe_timestamp.pdf"');
  });

  it.each([
    ['una dirección pública', 'http://tsa.ejemplo.com'],
    ['un servidor interno (SSRF)', 'http://127.0.0.1:8003/rag/search'],
    ['el servicio de metadatos de la nube', 'http://169.254.169.254/latest/meta-data/'],
    ['un valor que no es texto', { a: 1 }],
    ['un número', 0],
  ])('con tsaUrl = %s: responde 400 y NO llama al servicio (Stirling nunca contacta esa dirección)', async (_n, value) => {
    const { controller, service, res, file } = setup();
    await expect(controller.timestampPdf(file, { tsaUrl: value }, res)).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.timestampPdf(file, { tsaUrl: value }, res)).rejects.toThrow(/tsaUrl/);
    expect(service.timestampPdf).not.toHaveBeenCalled();
    expect(res.send).not.toHaveBeenCalled();
  });

  it('un campo vacío (lo que manda un formulario sin llenar) se trata como ausente', async () => {
    for (const tsaUrl of ['', null, undefined]) {
      const { controller, service, res, file } = setup();
      await controller.timestampPdf(file, { tsaUrl }, res);
      expect(service.timestampPdf).toHaveBeenCalledWith(file.buffer, 'informe.pdf');
    }
  });

  it('sin archivo: 400 y no se llama al servicio', async () => {
    const { controller, service, res } = setup();
    await expect(controller.timestampPdf(undefined as any, {}, res)).rejects.toBeInstanceOf(BadRequestException);
    expect(service.timestampPdf).not.toHaveBeenCalled();
  });
});
