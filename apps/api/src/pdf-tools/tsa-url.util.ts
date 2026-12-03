import { BadRequestException } from '@nestjs/common';
import { isIP } from 'net';
import { isPublicHost } from '../common/utils/ssrf.util';

/**
 * Autoridades de sello de tiempo (RFC 3161) permitidas. Revisión de seguridad 2026-12-03: la dirección de la autoridad llega a Stirling-PDF, que la
 * contacta desde el servidor; una dirección elegida por alguien (o mal escrita en la configuración) podía apuntar a la red interna o a los metadatos
 * del servidor (SSRF). Ahora solo se admite una lista cerrada de direcciones EXACTAS:
 *
 *  - las integradas aquí (DigiCert solo ofrece HTTP; Sectigo ofrece HTTP y HTTPS), y
 *  - las que el administrador pone en SIGNATURE_TSA_URLS (configuración del servidor, no de un usuario).
 *
 * Y toda dirección, esté en la lista o no, debe pasar la forma (http/https, sin usuario ni contraseña, sin parámetros, nombre de dominio con punto,
 * nunca una IP) y resolver SOLO a direcciones públicas (nada de loopback, redes privadas ni link-local 169.254.x.x). Las redirecciones no se siguen:
 * Stirling-PDF las desactiva (`setInstanceFollowRedirects(false)`, comprobado en su código) y además mantiene su propia lista cerrada.
 */
export const BUILTIN_TSA_URLS: readonly string[] = [
  'http://timestamp.digicert.com', // DigiCert no ofrece HTTPS (el puerto 443 no responde, comprobado 2026-12-02): queda de respaldo
  'https://timestamp.sectigo.com',
  'http://timestamp.sectigo.com',
];

/** La autoridad por omisión (la de siempre) para quien no indica ninguna: la firma de papeles. */
export const DEFAULT_TSA_URL = 'http://timestamp.digicert.com';

/** Forma canónica de una dirección de autoridad, o null si no tiene una forma aceptable. */
export function normalizeTsaUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (u.search || u.hash) return null;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || isIP(host.replace(/%.*$/, '')) !== 0) return null;          // ninguna IP, ni siquiera pública: solo nombres
  if (!host.includes('.')) return null;                                    // «localhost», nombres internos de una sola palabra
  if (host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.lan')) return null;
  const path = u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '');
  return `${u.protocol}//${u.host.toLowerCase()}${path}`;
}

/** Lee la lista del administrador (SIGNATURE_TSA_URLS, separada por comas). Las entradas con forma inaceptable se descartan. */
export function parseConfiguredTsaUrls(raw: string | undefined | null): string[] {
  return String(raw ?? '').split(',').map((s) => s.trim()).filter(Boolean).map(normalizeTsaUrl).filter((x): x is string => x !== null);
}

/**
 * Comprueba la dirección y devuelve su forma canónica (la que se le pasa a Stirling). Lanza 400 si no es una autoridad permitida o si resuelve a una
 * dirección no pública.
 */
export async function assertAllowedTsaUrl(url: unknown, configured: readonly string[] = []): Promise<string> {
  const canon = normalizeTsaUrl(url);
  if (!canon) throw new BadRequestException('La dirección de la autoridad de sello de tiempo no es válida.');
  const allowed = new Set<string>([...BUILTIN_TSA_URLS, ...configured].map((u) => normalizeTsaUrl(u)).filter((x): x is string => x !== null));
  if (!allowed.has(canon)) throw new BadRequestException('Esa autoridad de sello de tiempo no está en la lista autorizada del servidor.');
  if (!(await isPublicHost(new URL(canon).hostname))) {
    throw new BadRequestException('La autoridad de sello de tiempo resuelve a una dirección interna o privada: no se permite.');
  }
  return canon;
}
