import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable } from '@nestjs/common';

/**
 * Freno por usuario en lo que gasta memoria o saldo de IA: sin él, una sola sesión podía repetir llamadas sin límite y afectar a
 * todas las organizaciones (el API es un solo proceso). Los topes son amplios para el uso normal, incluido correr varios motores
 * de análisis seguidos o subir muchos archivos uno tras otro. Las rutas públicas (portal, firma) tienen su propio límite.
 */
export const HEAVY_LIMITS = { ai: 60, pdf: 30, upload: 120 } as const;
export type HeavyKind = keyof typeof HEAVY_LIMITS;
const WINDOW_MS = 60_000;

// El muestreo es cálculo propio, sin modelo de lenguaje: no cuenta como IA.
const AI_PATH = /^\/api\/v1\/ai\/(?!sampling\/)|\/ai-suggest(ions)?$|\/run-ai-tests$|\/ai\/(improve-text|draft-procedure)$/;

export function heavyKind(method: string, path: string, contentType: string | undefined): HeavyKind | null {
  if (method !== 'POST') return null;
  if (path.startsWith('/api/v1/pdf-tools/')) return 'pdf';
  if (AI_PATH.test(path)) return 'ai';
  return contentType?.startsWith('multipart/') ? 'upload' : null;
}

export class UsageWindow {
  private readonly hits = new Map<string, number[]>();

  /** Anota un uso y dice si todavía cabe dentro del tope del último minuto. */
  take(key: string, limit: number, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
    const allowed = recent.length < limit;
    if (allowed) recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 5_000) {
      for (const [k, v] of this.hits) if (v.every((t) => now - t >= WINDOW_MS)) this.hits.delete(k);
    }
    return allowed;
  }
}

@Injectable()
export class HeavyRouteGuard implements CanActivate {
  private readonly usage = new UsageWindow();

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest();
    const userId: string | undefined = req.user?.id;
    if (!userId) return true;
    const kind = heavyKind(req.method, req.path, req.headers['content-type']);
    if (!kind || this.usage.take(`${kind}:${userId}`, HEAVY_LIMITS[kind])) return true;
    throw new HttpException('Demasiadas solicitudes seguidas. Espere un minuto y vuelva a intentarlo.', HttpStatus.TOO_MANY_REQUESTS);
  }
}
