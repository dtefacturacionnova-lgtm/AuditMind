/**
 * ¿Deben correr las tareas programadas (recordatorios, purgas, sellado de firmas)?
 * `SCHEDULED_TASKS_ENABLED=false` gana SIEMPRE: la versión candidata de un despliegue usa la base real con NODE_ENV=production
 * y no puede repetir los envíos de la versión activa. Sin ese «false», corren en producción o con `=true` (pruebas en local).
 */
export function tareasProgramadasActivas(env: NodeJS.ProcessEnv = process.env): boolean {
  const interruptor = (env.SCHEDULED_TASKS_ENABLED ?? '').trim().toLowerCase();
  if (interruptor === 'false') return false;
  return interruptor === 'true' || env.NODE_ENV === 'production';
}
