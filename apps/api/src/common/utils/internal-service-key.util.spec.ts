import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import path from 'path';
import { readInternalServiceKey } from './internal-service-key.util';

const cfg = (value: unknown) => ({ get: <T = string>(k: string) => (k === 'AI_SERVICE_INTERNAL_KEY' ? (value as T) : undefined) });
const mkLogger = () => { const errors: string[] = []; return { errors, error: (m: string) => { errors.push(m); } }; };

describe('clave interna API ↔ servicio de IA: sin valor por defecto', () => {
  it('con la variable definida devuelve su valor (sin espacios) y no registra nada', () => {
    const log = mkLogger();
    expect(readInternalServiceKey(cfg('  una-clave-de-prueba  '), log, 'X')).toBe('una-clave-de-prueba');
    expect(log.errors).toHaveLength(0);
  });

  it.each([[undefined], [null], [''], ['   ']])('con la variable ausente o vacía (%p) devuelve vacío —nunca un valor por defecto— y deja un error visible', (value) => {
    const log = mkLogger();
    expect(readInternalServiceKey(cfg(value), log, 'AiService')).toBe('');
    expect(log.errors).toHaveLength(1);
    expect(log.errors[0]).toMatch(/AiService/);
    expect(log.errors[0]).toMatch(/AI_SERVICE_INTERNAL_KEY/);
    expect(log.errors[0]).toMatch(/401/); // dice qué va a pasar: el servicio de IA rechazará las llamadas
  });

  it.each([['undefined'], ['null'], ['None'], ['  UNDEFINED ']])('el TEXTO «%s» (variable ausente mal pasada por un gestor de procesos) no es una clave: queda vacío y deja un error visible', (value) => {
    const log = mkLogger();
    expect(readInternalServiceKey(cfg(value), log, 'X')).toBe('');
    expect(log.errors).toHaveLength(1);
  });

  it('el mensaje de error no contiene ninguna clave', () => {
    const log = mkLogger();
    readInternalServiceKey(cfg(''), log, 'X');
    expect(log.errors[0]).not.toMatch(/[0-9a-f]{32}/i);
  });
});

/**
 * Guarda: ningún archivo del repo vuelve a traer un valor por defecto de la clave interna. En la revisión de privacidad (2026-12-02) se vio que
 * producción usaba EXACTAMENTE el valor escrito en el código/repositorio; se rotó y se quitaron los valores por defecto.
 */
describe('guarda: la clave interna no tiene valor por defecto escrito en el código', () => {
  const walk = (dir: string, out: string[] = []): string[] => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === 'dist') continue;
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full, out);
      else if (/\.ts$/.test(name) && !/\.spec\.ts$/.test(name)) out.push(full);
    }
    return out;
  };
  const SRC = path.join(__dirname, '..', '..'); // apps/api/src

  it('ningún .ts de la API pasa un segundo argumento (valor por defecto) a config.get de AI_SERVICE_INTERNAL_KEY', () => {
    const offenders = walk(SRC).filter((f) => /AI_SERVICE_INTERNAL_KEY['"`]\s*,\s*['"`][^'"`]/.test(readFileSync(f, 'utf-8')));
    expect(offenders.map((f) => path.relative(SRC, f))).toEqual([]);
  });

  it('los tres servicios que hablan con el servicio de IA leen la clave con el ayudante que no tiene valor por defecto', () => {
    for (const f of ['ai/ai.service.ts', 'data-sources/data-sources.service.ts', 'watchlists/watchlists.service.ts']) {
      const src = readFileSync(path.join(SRC, f), 'utf-8');
      expect(src).toContain('readInternalServiceKey(this.config, this.logger');
      expect(src).not.toMatch(/get<string>\(\s*'AI_SERVICE_INTERNAL_KEY'/);
    }
  });

  it("ecosystem.config.cjs pasa la clave con `|| ''` (ausente = vacía, nunca el texto «undefined») a la API y al servicio de IA", () => {
    const eco = readFileSync(path.join(SRC, '..', '..', '..', 'ecosystem.config.cjs'), 'utf-8');
    expect(eco).toMatch(/AI_SERVICE_INTERNAL_KEY:\s*e\.AI_SERVICE_INTERNAL_KEY \|\| ''/);
    expect(eco).toMatch(/INTERNAL_API_KEY:\s*e\.AI_SERVICE_INTERNAL_KEY \|\| ''/);
    expect(eco).toMatch(/INTERNAL_API_KEY_PREVIOUS:\s*e\.AI_SERVICE_INTERNAL_KEY_PREVIOUS \|\| ''/);
    // La web y el servicio de IA no usan AI_SERVICE_INTERNAL_KEY: se vacía en su bloque para que no sobreviva la clave vieja heredada del demonio de PM2.
    expect(eco.match(/AI_SERVICE_INTERNAL_KEY:\s*'',/g)).toHaveLength(2);
  });

  it('TODA llamada de la API al servicio de IA lleva la cabecera x-internal-key (el servicio de IA la exige en todas sus rutas salvo /health)', () => {
    const sin: string[] = [];
    for (const f of walk(SRC)) {
      const lines = readFileSync(f, 'utf-8').split('\n');
      lines.forEach((l, i) => {
        if (/fetch\(\s*`\$\{this\.(aiServiceUrl|aiUrl)\}/.test(l)) {
          const block = lines.slice(i, i + 8).join('\n');
          if (!block.includes('x-internal-key') && !/\/health/.test(l)) sin.push(`${path.relative(SRC, f)}:${i + 1}`);
        }
      });
    }
    expect(sin).toEqual([]);
  });

  it('los scripts de rotación y de verificación existen, nunca imprimen una clave y la rotación restaura el .env si falla un paso', () => {
    const dir = path.join(SRC, '..', '..', '..', 'deploy');
    const rot = readFileSync(path.join(dir, 'rotar-clave-interna.sh'), 'utf-8');
    const ver = readFileSync(path.join(dir, 'verificar-clave-interna.sh'), 'utf-8');
    expect(rot).toMatch(/^set -euo pipefail/m);
    expect(rot).toMatch(/trap restaurar ERR/);
    expect(rot).toContain('AI_SERVICE_INTERNAL_KEY_PREVIOUS');
    expect(rot.indexOf('--only auditmind-ai')).toBeLessThan(rot.indexOf('--only auditmind-api')); // primero la IA acepta las dos, después la API cambia
    expect(rot).toMatch(/poner AI_SERVICE_INTERNAL_KEY_PREVIOUS ""/); // y al final se quita la anterior
    expect(rot).toMatch(/if \[ "\$\(id -u\)" = "0" \]/); // nunca como root
    for (const [nombre, src] of [['rotar', rot], ['verificar', ver]] as const) {
      const imprime = src.split('\n').filter((l) => /^\s*(echo|printf)\b/.test(l) && !/printf '%s' "\$\{?\w+\}?" \|/.test(l) && /\$\{?(OLD|NEW|K|A|I|P|V|ENV_API)\b/.test(l.replace(/"\$\(huella[^)]*\)"/g, '')));
      expect({ nombre, imprime }).toEqual({ nombre, imprime: [] });
    }
  });

  it('el script de instalación del VPS no escribe un valor fijo y genera una clave aleatoria', () => {
    const script = path.join(SRC, '..', '..', '..', 'deploy', 'vps-setup.sh');
    if (!existsSync(script)) return; // la API puede probarse sin el resto del repositorio
    const src = readFileSync(script, 'utf-8');
    expect(src).not.toMatch(/^AI_SERVICE_INTERNAL_KEY=\S/m); // en la plantilla queda vacía
    expect(src).toMatch(/openssl rand -hex 24/); // y se genera sola al instalar
  });
});
