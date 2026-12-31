'use client';

import { useAuditReopenings } from '@/hooks/useAudits';

/** Aviso de auditoría cerrada y bitácora de reaperturas. */
export function ClosedAuditNotice({ auditId, closed }: { auditId: string; closed: boolean }) {
  const { data: reaperturas = [] } = useAuditReopenings(auditId);
  if (!closed && reaperturas.length === 0) return null;

  return (
    <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
      {closed && (
        <p>
          <strong>Auditoría cerrada.</strong> Sus papeles, hallazgos y evidencias están bloqueados. El seguimiento de recomendaciones y la
          cobranza siguen disponibles. Un gerente o superior puede reabrirla desde «Cambiar Estado», indicando el motivo.
        </p>
      )}
      {reaperturas.length > 0 && (
        <ul className={`space-y-1 text-xs ${closed ? 'mt-2' : ''}`}>
          {reaperturas.map(r => (
            <li key={r.id}>
              Reabierta el {new Date(r.createdAt).toLocaleDateString('es-SV')} por {r.reopenedBy}: {r.reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
