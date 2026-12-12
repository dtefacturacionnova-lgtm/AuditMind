import 'reflect-metadata';
import { UserRole } from '@prisma/client';
import { AiService } from './ai.service';
import { AiController } from './ai.controller';
import { ROLES_KEY } from '../common/decorators/roles.decorator';

/**
 * Chat del asistente: la organización que llega al servicio de IA sale del token del usuario, y el chat exige rol de auditor o superior.
 */
describe('Chat del asistente de IA', () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; });

  function servicio() {
    const config = { get: (_k: string, d?: unknown) => d } as any;
    return new AiService(config, {} as any);
  }

  it('manda al servicio de IA la organización recibida, el agente en mayúsculas y el encabezado de clave interna', async () => {
    const llamadas: Array<{ url: string; init: any }> = [];
    global.fetch = jest.fn(async (url: any, init: any) => {
      llamadas.push({ url: String(url), init });
      return { ok: true, json: async () => ({ content: 'ok', model: 'm', input_tokens: 1, output_tokens: 1 }) } as any;
    }) as any;

    await servicio().chat('minerva', 'Hola', [], { auditTitle: 'X' }, 'Bearer t', 'org-123');

    expect(llamadas).toHaveLength(1);
    const cuerpo = JSON.parse(llamadas[0].init.body);
    expect(cuerpo.organization_id).toBe('org-123');
    expect(cuerpo.agent_type).toBe('MINERVA');
    expect(cuerpo.messages.at(-1)).toEqual({ role: 'user', content: 'Hola' });
    expect(llamadas[0].init.headers).toHaveProperty('x-internal-key');
  });

  it('un organization_id metido en el contexto del navegador no reemplaza al del token', async () => {
    let cuerpo: any;
    global.fetch = jest.fn(async (_u: any, init: any) => {
      cuerpo = JSON.parse(init.body);
      return { ok: true, json: async () => ({ content: 'ok', model: 'm', input_tokens: 1, output_tokens: 1 }) } as any;
    }) as any;

    await servicio().chat('MINERVA', 'Hola', [], { organization_id: 'otra-org' }, 'Bearer t', 'org-del-token');

    expect(cuerpo.organization_id).toBe('org-del-token');
  });

  it('POST /ai/chat declara el rol mínimo de auditor', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, AiController.prototype.chat);
    expect(roles).toEqual([UserRole.AUDITOR]);
  });
});
