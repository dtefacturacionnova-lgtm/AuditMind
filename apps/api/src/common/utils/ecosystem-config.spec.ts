import * as fs from 'fs';
import * as path from 'path';

// Se evalúa el archivo real de PM2 con un entorno, una carpeta y un .env ficticios: así se prueban los tres casos sin servidor.
const RUTA = path.resolve(__dirname, '../../../../../ecosystem.config.cjs');

function cargar(env: Record<string, string> = {}, carpeta = '/home/deploy/auditmind', delDotenv: Record<string, string> = {}) {
  const modulo = { exports: {} as { apps: any[] } };
  const requerir = (nombre: string) => {
    if (nombre === 'dotenv') return { config: () => ({ parsed: delDotenv }) };
    if (nombre === 'path') return path.posix;
    throw new Error(`ecosystem.config.cjs pide «${nombre}»: agréguelo a esta prueba`);
  };
  new Function('require', 'module', '__dirname', 'process', fs.readFileSync(RUTA, 'utf8'))(requerir, modulo, carpeta, { env: { ...delDotenv, ...env } });
  const por = (sufijo: string) => modulo.exports.apps.find((a) => a.name.endsWith(sufijo))!;
  return { apps: modulo.exports.apps, web: por('-web'), api: por('-api'), ai: por('-ai') };
}

const DOTENV = { DATABASE_URL: 'postgresql://u:c@db.invalid:5432/x', JWT_SECRET: 'ficticio', NEXT_PUBLIC_X: 'publica' };

describe('ecosystem.config.cjs', () => {
  it('desde la carpeta de siempre da los mismos nombres, rutas y puertos de hoy', () => {
    const { apps, web, api, ai } = cargar({}, '/home/deploy/auditmind', DOTENV);
    expect(apps.map((a) => a.name)).toEqual(['auditmind-web', 'auditmind-api', 'auditmind-ai']);
    expect([web.cwd, api.cwd, ai.cwd]).toEqual([
      '/home/deploy/auditmind/apps/web',
      '/home/deploy/auditmind/apps/api',
      '/home/deploy/auditmind/apps/ai-service',
    ]);
    expect(web.args).toBe('start -H 127.0.0.1 -p 3008');
    expect(api.env.PORT).toBe(4003);
    expect(api.env.AI_SERVICE_URL).toBe('http://127.0.0.1:8003');
    expect(api.env.DATABASE_URL).toContain('connection_limit=8');
    expect(api.env.SCHEDULED_TASKS_ENABLED).toBe('');
    expect(ai.args).toBe('main:app --host 127.0.0.1 --port 8003 --workers 2');
    expect(apps.map((a) => a.autorestart)).toEqual([true, true, true]);
    expect(api.kill_timeout).toBe(15000);
  });

  it('desde una versión apunta al enlace auditmind-current, no a la carpeta de la versión', () => {
    const { web, api, ai } = cargar({}, '/home/deploy/auditmind-releases/20270110-0230-ab12cd3', DOTENV);
    expect(web.cwd).toBe('/home/deploy/auditmind-current/apps/web');
    expect(api.cwd).toBe('/home/deploy/auditmind-current/apps/api');
    expect(ai.cwd).toBe('/home/deploy/auditmind-current/apps/ai-service');
  });

  it('la candidata usa su propia carpeta, otros puertos y nombres, y no trabaja como producción', () => {
    const carpeta = '/home/deploy/auditmind-releases/20270110-0230-ab12cd3';
    const conTodoEncendido = { ...DOTENV, SCHEDULED_TASKS_ENABLED: 'true', BILLING_REMINDERS_ENABLED: 'true', PBC_CLIENT_NOTICES_ENABLED: 'true' };
    const { apps, web, api, ai } = cargar({ AUDITMIND_CANDIDATA: '1' }, carpeta, conTodoEncendido);
    expect(apps.map((a) => a.name)).toEqual(['auditmind-cand-web', 'auditmind-cand-api', 'auditmind-cand-ai']);
    expect(api.cwd).toBe(`${carpeta}/apps/api`);
    expect(web.args).toBe('start -H 127.0.0.1 -p 3018');
    expect(api.env.PORT).toBe(4013);
    expect(api.env.AI_SERVICE_URL).toBe('http://127.0.0.1:8013');
    expect(api.env.DATABASE_URL).toContain('connection_limit=2');
    expect(api.env.SCHEDULED_TASKS_ENABLED).toBe('false');
    expect(api.env.BILLING_REMINDERS_ENABLED).toBe('false');
    expect(api.env.EGRESS_METER_ENABLED).toBe('false');
    expect(api.env.PBC_CLIENT_NOTICES_ENABLED).toBe('');
    expect(ai.args).toBe('main:app --host 127.0.0.1 --port 8013 --workers 1');
    expect(apps.map((a) => a.autorestart)).toEqual([false, false, false]);
  });

  it('AUDITMIND_BASE manda sobre la carpeta del archivo', () => {
    expect(cargar({ AUDITMIND_BASE: '/tmp/ensayo' }).api.cwd).toBe('/tmp/ensayo/apps/api');
  });

  it.each([{}, { AUDITMIND_CANDIDATA: '1' }])('la web no recibe claves del .env (%o)', (env) => {
    const { web } = cargar(env as Record<string, string>, '/home/deploy/auditmind', DOTENV);
    expect(web.env.DATABASE_URL).toBe('');
    expect(web.env.JWT_SECRET).toBe('');
  });
});
