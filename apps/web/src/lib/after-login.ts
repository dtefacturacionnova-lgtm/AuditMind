import { DEFAULT_AFTER_LOGIN, safeAfterLoginPath } from './safe-redirect';
import type { FlagStorage } from './password-reset-flag';

/**
 * Volver al lugar después de iniciar sesión: el enlace de un correo o una sesión vencida llevan a `/login?next=…` y, al entrar, a esa pantalla.
 * Solo rutas internas del panel (`safeAfterLoginPath`).
 */
export function loginPath(target: string | null | undefined): string {
  const next = safeAfterLoginPath(target);
  return next === DEFAULT_AFTER_LOGIN ? '/login' : `/login?next=${encodeURIComponent(next)}`;
}

/** La pantalla actual, para volver a ella. */
export function loginPathFromHere(): string {
  return typeof window === 'undefined' ? '/login' : loginPath(window.location.pathname + window.location.search);
}

/**
 * Con el enlace mágico se vuelve por el correo. El destino se guarda en este navegador y no en la dirección de retorno, porque la lista de
 * direcciones permitidas de Supabase puede no aceptar parámetros (igual que `password-reset-flag.ts`).
 */
const KEY = 'auditmind_after_login';
const TTL_MS = 60 * 60 * 1000;

function browserStorage(): FlagStorage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function rememberAfterLogin(target: string | null | undefined, storage: FlagStorage | null = browserStorage(), now = Date.now()): void {
  const next = safeAfterLoginPath(target);
  try {
    if (next === DEFAULT_AFTER_LOGIN) storage?.removeItem(KEY);
    else storage?.setItem(KEY, JSON.stringify({ next, at: now }));
  } catch { /* sin almacenamiento: entra al tablero */ }
}

/** Se usa una sola vez y vale una hora, lo mismo que el enlace. */
export function consumeAfterLogin(storage: FlagStorage | null = browserStorage(), now = Date.now()): string {
  try {
    const raw = storage?.getItem(KEY) ?? null;
    storage?.removeItem(KEY);
    if (!raw) return DEFAULT_AFTER_LOGIN;
    const { next, at } = JSON.parse(raw) as { next?: string; at?: number };
    return typeof at === 'number' && now >= at && now - at <= TTL_MS ? safeAfterLoginPath(next) : DEFAULT_AFTER_LOGIN;
  } catch {
    return DEFAULT_AFTER_LOGIN;
  }
}
