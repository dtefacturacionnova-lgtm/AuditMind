/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException } from '@nestjs/common';
import { AiService, CAATS_TYPES, SAMPLING_METHODS } from './ai.service';

/**
 * El tipo de análisis y el método de muestreo llegan de la URL del cliente y forman parte de la ruta hacia el servicio de IA,
 * que se llama con la clave interna.
 */
describe('Rutas hacia el servicio de IA', () => {
  const realFetch = global.fetch;
  let fetchMock: jest.Mock;
  let service: AiService;

  beforeEach(() => {
    fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    global.fetch = fetchMock as any;
    service = Object.create(AiService.prototype);
    Object.assign(service, { aiServiceUrl: 'http://ia.test', internalKey: 'clave-de-prueba' });
  });
  afterAll(() => { global.fetch = realFetch; });

  const INVALID = ['..\\rag\\ingest\\url', '../rag/search', '%2e%2e%2frag', 'gl/../../rag/search', 'GL', '', 'constructor'];

  it.each(INVALID)('rechaza %j sin llamar al servicio', async (value) => {
    await expect(service.runCaats(value as any, {})).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.calculateSampling(value as any, {})).rejects.toBeInstanceOf(BadRequestException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('deja pasar los valores conocidos', async () => {
    for (const type of CAATS_TYPES) await service.runCaats(type as any, {});
    for (const method of SAMPLING_METHODS) await service.calculateSampling(method as any, {});
    expect(fetchMock).toHaveBeenCalledTimes(CAATS_TYPES.size + SAMPLING_METHODS.size);
  });

  it('la lista cubre todas las rutas de CAATs que ofrece el servicio de IA', () => {
    const source = require('fs').readFileSync(require('path').join(__dirname, '../../../ai-service/app/routers/analytics.py'), 'utf8');
    const routes = [...source.matchAll(/@router\.post\("\/([a-z_]+)"\)/g)].map((m) => m[1]);
    expect([...CAATS_TYPES].sort()).toEqual(routes.sort());
  });
});
