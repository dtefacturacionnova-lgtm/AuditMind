/** Salud real: la base responde y el servicio de IA contesta. Es una ruta pública: solo sí o no, sin detalles internos. */
export async function checkHealth(
  prisma: { $queryRaw: (q: TemplateStringsArray) => PromiseLike<unknown> },
  aiServiceUrl: string | undefined,
  timeoutMs = 3000,
): Promise<{ db: boolean; ai: boolean }> {
  const conTope = (tarea: PromiseLike<unknown>) => new Promise<boolean>((resolve) => {
    const t = setTimeout(() => resolve(false), timeoutMs);
    tarea.then(() => { clearTimeout(t); resolve(true); }, () => { clearTimeout(t); resolve(false); });
  });
  const ai = aiServiceUrl
    ? fetch(`${aiServiceUrl}/health`, { signal: AbortSignal.timeout(timeoutMs) }).then((r) => { if (!r.ok) throw new Error(); })
    : Promise.reject(new Error());
  const [db, ia] = await Promise.all([conTope(prisma.$queryRaw`SELECT 1`), conTope(ai)]);
  return { db, ai: ia };
}
