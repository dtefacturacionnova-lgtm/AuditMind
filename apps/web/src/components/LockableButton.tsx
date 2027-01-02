'use client';

import { useState, type ButtonHTMLAttributes } from 'react';
import { Lock } from 'lucide-react';
import { useUser } from '@/hooks/useUser';
import { ACTION_ROLES, missingRoleFor, whoCan, type Action } from '@/lib/permissions';

/** Botón que, si el puesto no alcanza, queda con candado y al tocarlo dice quién puede. */
export function LockableButton({ action, children, className, onClick, title, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { action: Action }) {
  const { user } = useUser();
  const [told, setTold] = useState(false);
  const needed = missingRoleFor(user?.role, action);
  if (!needed) return <button type="button" {...rest} title={title} className={className} onClick={onClick}>{children}</button>;
  const why = `Lo hace: ${whoCan(needed)}.`;
  return (
    <span className={`relative ${className?.includes('w-full') ? 'flex' : 'inline-flex'}`}>
      <button type="button" aria-disabled="true" aria-label={rest['aria-label']} title={why} onClick={() => setTold((v) => !v)} onBlur={() => setTold(false)} className={`${className ?? ''} opacity-60`}>
        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
        {children}
      </button>
      {told && <span role="status" className="absolute right-0 top-full z-20 mt-1 w-56 rounded-lg border border-gray-200 bg-white px-3 py-2 text-left text-xs text-gray-700 shadow-lg">{why}</span>}
    </span>
  );
}

/** Para un grupo de botones que entero es de otro puesto. */
export function RoleNote({ action, children }: { action: Action; children: string }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-xs leading-relaxed text-gray-600">
      <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{children} Lo hace: {whoCan(ACTION_ROLES[action])}.</span>
    </p>
  );
}
