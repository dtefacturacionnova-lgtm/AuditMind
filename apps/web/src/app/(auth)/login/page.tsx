'use client';

import { useEffect, useState } from 'react';
import { createClient } from '../../../lib/supabase/client';
import { markPasswordReset } from '@/lib/password-reset-flag';
import { isUnknownUserError, magicLinkOptions } from '@/lib/magic-link';
import { NovaCriterioLogo } from '@/components/brand/NovaCriterioLogo';
import { useRouter } from 'next/navigation';

/*
 * Acceso. Rediseño Nova Criterio (fase 1, lámina P1 «Acceso»): SOLO CAMBIA EL ASPECTO. Los tres modos (contraseña, enlace mágico y recuperar
 * contraseña), sus validaciones, sus mensajes, el envío del correo y la navegación al entrar son exactamente los de antes.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-nc-text';
const LABEL = 'mb-1 block text-[11px] font-medium text-nc-muted';
const INPUT = `h-10 w-full rounded-nc border border-nc-muted bg-nc-panel px-3 text-sm text-nc-text placeholder:text-nc-muted focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-nc-text`;
const PRIMARY = `flex h-10 items-center justify-center gap-2 rounded-nc border border-nc-accent bg-nc-accent px-5 text-sm font-semibold text-nc-on-accent hover:border-nc-accent-hover hover:bg-nc-accent-hover disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`;
const TEXT_BUTTON = `h-8 border-b border-nc-muted text-sm font-medium text-nc-text hover:border-nc-text ${FOCUS}`;

/** Papel rayado de cuaderno contable: reglas de 1 px cada 40 px y, desde pantallas anchas, la doble raya vertical del diseño. */
function Ledger({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="relative min-h-screen bg-nc-bg text-nc-text"
      style={{ backgroundImage: 'repeating-linear-gradient(to bottom, transparent 0, transparent 39px, var(--nc-line) 39px, var(--nc-line) 40px)' }}
    >
      <div aria-hidden="true" className="absolute inset-y-0 left-[640px] hidden border-l border-nc-line-strong lg:block" />
      <div aria-hidden="true" className="absolute inset-y-0 left-[644px] hidden border-l border-nc-line-strong lg:block" />
      <div className="relative mx-auto w-full max-w-[440px] px-4 pb-12 pt-10 lg:mx-0 lg:ml-24 lg:px-0">{children}</div>
    </div>
  );
}

function Spinner() {
  return (
    <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24" aria-hidden="true">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
    </svg>
  );
}

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [magicLinkSent, setMagicLinkSent] = useState(false);
  const [tab, setTab] = useState<'password' | 'magic' | 'forgot'>('password');
  const [sentKind, setSentKind] = useState<'magic' | 'reset'>('magic');
  const router = useRouter();
  const supabase = createClient();

  // El callback manda aquí cuando el enlace venció, ya se usó o se abrió en otro navegador.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('error') === 'auth_callback_failed') {
      setError('El enlace venció, ya se usó o lo abriste en otro navegador distinto al que lo pidió. Pide uno nuevo.');
    }
  }, []);

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setError('Credenciales inválidas. Verifica tu email y contraseña.');
    } else {
      router.push('/dashboard');
      router.refresh();
    }
    setLoading(false);
  };

  const handleMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    // Solo entra quien ya tiene cuenta: no se crean cuentas desde aquí. Un correo sin cuenta se trata igual que un envío normal (no se revela cuáles existen).
    const { error } = await supabase.auth.signInWithOtp({ email, options: magicLinkOptions(window.location.origin) });
    if (error && !isUnknownUserError(error)) {
      setError(/rate limit|too many/i.test(error.message) ? 'Demasiados intentos seguidos. Espera unos minutos e inténtalo de nuevo.' : 'No se pudo enviar el enlace. Verifica el email.');
    } else {
      setSentKind('magic');
      setMagicLinkSent(true);
    }
    setLoading(false);
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    // La marca le avisa al callback que la visita que viene es una recuperación (ver lib/password-reset-flag.ts).
    markPasswordReset();
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/auth/callback` });
    if (error) {
      setError(/rate limit|too many/i.test(error.message) ? 'Demasiados intentos seguidos. Espera unos minutos e inténtalo de nuevo.' : 'No se pudo enviar el enlace. Inténtalo de nuevo en unos minutos.');
    } else {
      setSentKind('reset');
      setMagicLinkSent(true);
    }
    setLoading(false);
  };

  if (magicLinkSent) {
    return (
      <Ledger>
        <div className="mb-10"><NovaCriterioLogo variant="lockup" size={56} /></div>
        <div className="border border-nc-line bg-nc-bg p-6">
          <h2 className="mb-2 font-nc-display text-xl font-semibold text-nc-text">Revisa tu correo</h2>
          <p className="text-sm text-nc-muted">
            {sentKind === 'reset'
              ? <>Si <strong className="text-nc-text">{email}</strong> está registrado, te enviamos un enlace para crear una nueva contraseña. Ábrelo en este mismo navegador; vale por una hora.</>
              : <>Si <strong className="text-nc-text">{email}</strong> tiene una cuenta, le enviamos un enlace de acceso. Úsalo para ingresar al sistema (ábrelo en este mismo navegador).</>}
          </p>
          <button
            onClick={() => { setMagicLinkSent(false); setTab('password'); }}
            className={`mt-6 ${TEXT_BUTTON}`}
          >
            {sentKind === 'reset' ? 'Volver a iniciar sesión' : 'Usar otro método'}
          </button>
        </div>
      </Ledger>
    );
  }

  return (
    <Ledger>
      <div className="mb-10"><NovaCriterioLogo variant="lockup" size={56} /></div>

      <div className="border border-nc-line bg-nc-bg p-6">
        <h1 className="mb-5 font-nc-display text-2xl font-semibold leading-tight text-nc-text">{tab === 'forgot' ? 'Recuperar contraseña' : 'Iniciar sesión'}</h1>

        {/* Tabs */}
        <div className="mb-6 flex gap-6 border-b border-nc-line">
          <button
            onClick={() => setTab('password')}
            className={`-mb-px border-b-2 pb-2 text-sm ${FOCUS} ${tab === 'password' ? 'border-nc-text font-semibold text-nc-text' : 'border-transparent text-nc-muted hover:text-nc-text'}`}
          >
            Contraseña
          </button>
          <button
            onClick={() => setTab('magic')}
            className={`-mb-px border-b-2 pb-2 text-sm ${FOCUS} ${tab === 'magic' ? 'border-nc-text font-semibold text-nc-text' : 'border-transparent text-nc-muted hover:text-nc-text'}`}
          >
            Enlace mágico
          </button>
        </div>

        {error && (
          <div role="alert" className="mb-4 flex items-start gap-2 rounded-nc border border-nc-danger bg-nc-panel p-3 text-sm text-nc-danger">
            <svg className="mt-0.5 h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 2.5L14 13H2zM8 6.8v3M8 11.4v.1" />
            </svg>
            <span>{error}</span>
          </div>
        )}

        {tab === 'password' ? (
          <form onSubmit={handlePasswordLogin} className="space-y-4">
            <div>
              <label htmlFor="login-email" className={LABEL}>
                Correo electrónico
              </label>
              <input
                id="login-email"
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="tu@empresa.com"
                required
                className={INPUT}
              />
            </div>
            <div>
              <label htmlFor="login-password" className={LABEL}>
                Contraseña
              </label>
              <input
                id="login-password"
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="••••••••"
                required
                className={INPUT}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button type="submit" disabled={loading} className={PRIMARY}>
                {loading ? (
                  <>
                    <Spinner />
                    Ingresando...
                  </>
                ) : 'Ingresar'}
              </button>
              <button type="button" onClick={() => { setError(null); setTab('forgot'); }} className={TEXT_BUTTON}>
                ¿Olvidaste tu contraseña?
              </button>
            </div>
          </form>
        ) : tab === 'forgot' ? (
          <form onSubmit={handleForgot} className="space-y-4">
            <div>
              <label htmlFor="login-email" className={LABEL}>
                Correo electrónico
              </label>
              <input
                id="login-email"
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="tu@empresa.com"
                required
                className={INPUT}
              />
            </div>
            <p className="text-xs text-nc-muted">
              Te enviaremos un enlace para crear una nueva contraseña. Ábrelo en este mismo navegador.
            </p>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button type="submit" disabled={loading} className={PRIMARY}>
                {loading ? 'Enviando...' : 'Enviar enlace para crear contraseña'}
              </button>
              <button type="button" onClick={() => { setError(null); setTab('password'); }} className={TEXT_BUTTON}>
                Volver a iniciar sesión
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleMagicLink} className="space-y-4">
            <div>
              <label htmlFor="login-email" className={LABEL}>
                Correo electrónico
              </label>
              <input
                id="login-email"
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="tu@empresa.com"
                required
                className={INPUT}
              />
            </div>
            <p className="text-xs text-nc-muted">
              Te enviaremos un enlace seguro de un solo uso a tu correo registrado.
            </p>
            <div className="pt-2">
              <button type="submit" disabled={loading} className={PRIMARY}>
                {loading ? 'Enviando...' : 'Enviar enlace de acceso'}
              </button>
            </div>
          </form>
        )}
      </div>

      <p className="mt-6 text-xs text-nc-muted">
        Nova Criterio © 2026 · Todos los derechos reservados
      </p>
    </Ledger>
  );
}
