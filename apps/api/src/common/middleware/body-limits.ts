import { json, urlencoded } from 'express';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { UsageWindow } from '../guards/heavy-route.guard';

// Límite del cuerpo de las peticiones. Express trae 100 KB por defecto, que es poco para el CAATs «Validación DTE»: el navegador
// manda el JSON completo de cada documento (≈5-15 KB cada uno) y un lote real de unos cientos ya lo supera (413 «request entity
// too large»). Se sube SOLO para esa ruta y SOLO si la petición trae un token de sesión con forma de JWT; el resto de la API
// conserva los 100 KB. Es una barrera de forma, no de autenticación: quien valida el token es JwtAuthGuard, que corre después
// de leer el cuerpo. Detrás está nginx (client_max_body_size 50M).

export const DEFAULT_BODY_LIMIT = '100kb';
export const ANALYTICS_BODY_LIMIT = '25mb';
export const ANALYTICS_PATH = '/api/v1/ai/analytics';
// Balanzas y tablas de un papel: viajan como JSON y con unas 850 cuentas ya pasaban de 100 KB.
export const SHEET_BODY_LIMIT = '5mb';
const SHEET_PATHS = [
  /^\/api\/v1\/audits\/[^/]+\/trial-balance$/,
  /^\/api\/v1\/audits\/visits\/[^/]+\/trial-balance$/,
  /^\/api\/v1\/working-papers\/[^/]+\/sections\/[^/]+$/,
];

const BEARER_JWT = /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/;

/** ¿Es el guardado de una balanza o de una sección de papel, con token? */
export function allowsSheetBody(req: Pick<Request, 'path' | 'headers'>): boolean {
  const auth = req.headers.authorization;
  if (typeof auth !== 'string' || !BEARER_JWT.test(auth)) return false;
  return SHEET_PATHS.some((p) => p.test(req.path));
}

/** ¿Esta petición puede mandar un cuerpo grande? Ruta de análisis CAATs + token con forma de JWT. */
export function allowsLargeBody(req: Pick<Request, 'path' | 'headers'>): boolean {
  const auth = req.headers.authorization;
  if (typeof auth !== 'string' || !BEARER_JWT.test(auth)) return false;
  return req.path === ANALYTICS_PATH || req.path.startsWith(`${ANALYTICS_PATH}/`);
}

/**
 * El token solo se comprueba después de leer el cuerpo, así que los cuerpos grandes tienen además un tope de cuántos se leen a la
 * vez y cuántos por minuto desde una misma dirección: sin él, varias peticiones a la vez con un token falso llenaban la memoria.
 * nginx recibe el cuerpo entero antes de pasarlo, así que una subida lenta no ocupa un turno.
 */
export const LARGE_BODY_THRESHOLD = 1024 * 1024;
export const LARGE_BODY_CONCURRENT = 8;
export const LARGE_BODY_PER_MINUTE = 60;

export function limitLargeBodies(reader: RequestHandler): RequestHandler {
  let active = 0;
  const window = new UsageWindow();
  return (req, res, next) => {
    if (!(Number(req.headers['content-length'] ?? Infinity) > LARGE_BODY_THRESHOLD)) return reader(req, res, next);
    if (active >= LARGE_BODY_CONCURRENT || !window.take(req.ip ?? '', LARGE_BODY_PER_MINUTE)) {
      res.status(429).json({ statusCode: 429, message: 'El servidor está procesando varios envíos grandes. Intente de nuevo en un momento.' });
      return;
    }
    active++;
    res.once('close', () => { active--; });
    return reader(req, res, next);
  };
}

/**
 * Registra los lectores de cuerpo en lugar de los que Nest trae por defecto (hay que crear la app con `bodyParser: false`).
 * El lector grande va primero: al dejar el cuerpo ya leído, el lector normal de 100 KB lo salta (body-parser ignora lo ya leído).
 */
export function applyBodyParsers(app: { use: (...handlers: RequestHandler[]) => unknown }): void {
  const large = limitLargeBodies(json({ limit: ANALYTICS_BODY_LIMIT }));
  app.use((req: Request, res: Response, next: NextFunction) => (allowsLargeBody(req) ? large(req, res, next) : next()));
  const sheet = limitLargeBodies(json({ limit: SHEET_BODY_LIMIT }));
  app.use((req: Request, res: Response, next: NextFunction) => (allowsSheetBody(req) ? sheet(req, res, next) : next()));
  app.use(json({ limit: DEFAULT_BODY_LIMIT }));
  app.use(urlencoded({ extended: true, limit: DEFAULT_BODY_LIMIT }));
}
