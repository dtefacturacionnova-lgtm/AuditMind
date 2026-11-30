'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '../../../lib/supabase/client';
import { NovaAudiTechLogo } from '@/components/brand/NovaAudiTechLogo';
import { CopyrightNotice } from '@/components/brand/CopyrightNotice';
import { LedgerPage, ncInput, ncLabel, ncPrimary } from '@/components/brand/LedgerPage';


/** Traduce el error de supabase.auth.updateUser a un mensaje que el usuario pueda accionar. */
function describePasswordError(err: { message?: string; code?: string; status?: number; reasons?: string[] }): string {
  const code = err.code ?? '';
  const raw = err.message ?? '';
  const reasons: string[] = err.reasons ?? [];

  if (code === 'weak_password' || reasons.length > 0) {
    const parts: string[] = [];
    if (reasons.includes('length')) parts.push('es demasiado corta');
    if (reasons.includes('characters')) parts.push('debe combinar minúsculas, mayúsculas, números y un símbolo (ej. ! @ # $ %)');
    if (reasons.includes('pwned')) parts.push('aparece en filtraciones de contraseñas conocidas — elige otra distinta');
    return parts.length
      ? `La contraseña no cumple la política de seguridad: ${parts.join('; ')}.`
      : `La contraseña no cumple la política de seguridad. ${raw}`;
  }
  if (code === 'same_password') return 'La nueva contraseña debe ser distinta de la actual.';
  if (code === 'reauthentication_needed' || /reauthenticat/i.test(raw)) {
    return 'Por seguridad necesitas haber iniciado sesión hace poco. Cierra sesión, entra de nuevo con "Enlace mágico" y vuelve a esta pantalla.';
  }
  if (['session_not_found', 'session_expired', 'bad_jwt', 'no_authorization'].includes(code) || err.status === 401) {
    return 'Tu sesión venció. Entra de nuevo con "Enlace mágico" y vuelve a intentarlo.';
  }
  if (code === 'over_request_rate_limit' || err.status === 429) {
    return 'Demasiados intentos seguidos. Espera un minuto e inténtalo de nuevo.';
  }
  if (/failed to fetch|network/i.test(raw)) {
    return 'No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.';
  }
  // Cualquier otro caso: mostrar el motivo real en vez de ocultarlo.
  return `No se pudo guardar la contraseña: ${raw || 'error desconocido'}${code ? ` (${code})` : ''}.`;
}

export default function SetPasswordPage() {
  const router = useRouter();
  const supabase = createClient();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (!data.session) {
        router.replace('/login');
      } else {
        setCheckingSession(false);
      }
    });
  }, [router, supabase]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password.length < 8) {
      setError('La contraseña debe tener al menos 8 caracteres.');
      return;
    }
    if (password !== confirm) {
      setError('Las contraseñas no coinciden.');
      return;
    }

    setLoading(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setLoading(false);

    if (updateError) {
      console.error('[set-password] updateUser falló:', updateError);
      setError(describePasswordError(updateError as { message?: string; code?: string; status?: number; reasons?: string[] }));
      return;
    }

    router.push('/dashboard');
    router.refresh();
  };

  if (checkingSession) return null;

  return (
    <LedgerPage>
      <div className="mb-10"><div className="nc-logo-plate"><NovaAudiTechLogo shape="lockup" ink="color-auto" width={320} /></div></div>

      <div className="border border-nc-line bg-nc-bg p-6">
        <h1 className="mb-1 font-nc-display text-2xl font-semibold leading-tight text-nc-text">Crea tu contraseña</h1>
        <p className="mb-6 text-sm text-nc-muted">
          Define tu contraseña para las próximas veces.
        </p>

        {error && (
          <div role="alert" className="mb-4 flex items-start gap-2 rounded-nc border border-nc-danger bg-nc-panel p-3 text-sm text-nc-danger">
            <svg className="mt-0.5 h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 2.5L14 13H2zM8 6.8v3M8 11.4v.1" />
            </svg>
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="new-password" className={ncLabel}>
              Nueva contraseña
            </label>
            <input
              id="new-password"
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder="Mínimo 8 caracteres"
              required
              minLength={8}
              className={ncInput}
            />
          </div>
          <p className="text-xs text-nc-muted -mt-2">
            Usa al menos 10 caracteres combinando mayúsculas, minúsculas, números y un símbolo.
          </p>
          <div>
            <label htmlFor="confirm-password" className={ncLabel}>
              Confirmar contraseña
            </label>
            <input
              id="confirm-password"
              type="password"
              value={confirm}
              onChange={e => setConfirm(e.target.value)}
              placeholder="Repite la contraseña"
              required
              minLength={8}
              className={ncInput}
            />
          </div>
          <div className="pt-2">
            <button type="submit" disabled={loading} className={ncPrimary}>
              {loading ? 'Guardando...' : 'Guardar y continuar'}
            </button>
          </div>
        </form>
      </div>

      <CopyrightNotice variant="full" className="mt-6 !justify-start" />
    </LedgerPage>
  );
}
