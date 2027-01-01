/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException } from '@nestjs/common';
import { AiService, CAATS_FILE_TYPES, CAATS_TYPES, SAMPLING_METHODS } from './ai.service';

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
    const fileEngines = source.match(/FILE_ENGINES = frozenset\(\{([^}]*)\}/)[1];
    expect([...CAATS_FILE_TYPES].sort()).toEqual([...fileEngines.matchAll(/"([a-z_]+)"/g)].map((m: RegExpMatchArray) => m[1]).sort());
  });

  describe('archivo completo', () => {
    const upload = (name: string, text: string) => ({ originalname: name, buffer: Buffer.from(text) }) as any;

    it.each([...INVALID, 'sanctions_screening', 'dte_validation', 'dte_mh'])('rechaza %j sin llamar al servicio', async (value) => {
      await expect(service.runCaatsFile(value, upload('a.csv', 'a'), undefined, '{}')).rejects.toBeInstanceOf(BadRequestException);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('reenvía los archivos y los parámetros con la clave interna', async () => {
      await service.runCaatsFile('related_parties', upload('mayor.csv', 'a,b'), upload('partes.csv', 'c,d'), '{"header_row":0}');
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('http://ia.test/analytics/related_parties/archivo');
      expect(init.headers).toEqual({ 'x-internal-key': 'clave-de-prueba' }); // el límite del formulario lo pone fetch
      expect(await init.body.get('file').text()).toBe('a,b');
      expect(init.body.get('file').name).toBe('mayor.csv');
      expect(await init.body.get('reference_file').text()).toBe('c,d');
      expect(init.body.get('params')).toBe('{"header_row":0}');
    });

    it('si tarda demasiado recomienda el CSV', async () => {
      fetchMock.mockRejectedValue(Object.assign(new Error('x'), { name: 'TimeoutError' }));
      await expect(service.runCaatsFile('gl', upload('a.xlsx', 'a'), undefined, '{}')).rejects.toThrow('CSV');
    });
  });
});
