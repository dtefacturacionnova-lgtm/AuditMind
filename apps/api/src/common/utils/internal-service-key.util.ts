/**
 * Clave interna que la API manda en `x-internal-key` al servicio de IA (variable `AI_SERVICE_INTERNAL_KEY`).
 *
 * SIN valor por defecto, a propósito: antes cada servicio traía un valor escrito en el código y producción terminó usando ese mismo valor, que
 * estaba en el repositorio (revisión de privacidad, 2026-12-02). Si la variable falta, se registra un error visible y la clave queda vacía: el
 * servicio de IA rechaza toda petición sin clave (401), es decir, falla CERRADO en vez de aceptar un valor público.
 */
export function readInternalServiceKey(
  config: { get<T = string>(key: string): T | undefined },
  logger: { error(message: string): void },
  who: string,
): string {
  const raw = (config.get<string>('AI_SERVICE_INTERNAL_KEY') ?? '').trim();
  // Un gestor de procesos mal configurado puede pasar la variable ausente como el TEXTO «undefined» o «null»: eso no es una clave.
  const key = ['undefined', 'null', 'none'].includes(raw.toLowerCase()) ? '' : raw;
  if (!key) {
    logger.error(`[${who}] AI_SERVICE_INTERNAL_KEY no está configurada: las llamadas al servicio de IA serán rechazadas (401) hasta que se defina.`);
  }
  return key;
}
