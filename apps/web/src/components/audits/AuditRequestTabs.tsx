'use client';

import Link from 'next/link';
import { BadgeCheck, ChevronRight, Plus, Upload } from 'lucide-react';
import { usePbcRequestsForAudit, PBC_STATUS_CONFIG } from '@/hooks/usePbc';
import {
  useConfirmationsForAudit, CONFIRMATION_STATUS_CONFIG, CONFIRMATION_TYPE_CONFIG, formatAmount,
} from '@/hooks/useConfirmations';
import { formatDate } from '@/lib/utils';

/**
 * Pestañas PBC y Confirmaciones de la auditoría: el listado va dentro de la propia auditoría. «Nueva…» abre el formulario del módulo con esta auditoría
 * ya puesta (`?auditId=…&nueva=1`) y cada fila lleva al detalle, donde se copia el enlace, se envía o se concilia.
 */
function TabShell({ title, newHref, newLabel, moduleHref, moduleLabel, children }: {
  title: string; newHref: string; newLabel: string; moduleHref: string; moduleLabel: string; children: React.ReactNode;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">{title}</h3>
        <div className="flex items-center gap-3">
          <Link href={moduleHref} className="text-sm text-gray-500 hover:underline">{moduleLabel}</Link>
          <Link
            href={newHref}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-nc-accent text-white rounded-lg text-sm font-medium hover:bg-nc-accent-hover transition-colors"
          >
            <Plus className="h-4 w-4" />
            {newLabel}
          </Link>
        </div>
      </div>
      {children}
    </div>
  );
}

function Skeleton() {
  return (
    <div className="space-y-3">
      {[0, 1, 2].map(i => <div key={i} className="h-16 bg-gray-100 rounded-xl animate-pulse" />)}
    </div>
  );
}

function Empty({ icon: Icon, text }: { icon: React.ElementType; text: string }) {
  return (
    <div className="text-center py-12">
      <div className="w-14 h-14 rounded-2xl bg-gray-100 flex items-center justify-center mx-auto mb-4">
        <Icon className="h-7 w-7 text-gray-400" />
      </div>
      <p className="text-sm text-gray-500">{text}</p>
    </div>
  );
}

const ROW = 'flex items-center gap-3 bg-gray-50 hover:bg-blue-50/40 border border-gray-200 hover:border-nc-text/20 rounded-xl px-4 py-3 transition-colors';

export function PbcAuditTab({ auditId }: { auditId: string }) {
  const { data, isLoading, isError } = usePbcRequestsForAudit(auditId);
  const requests = data ?? [];
  const base = `/dashboard/pbc?auditId=${auditId}`;
  return (
    <TabShell title="Portal de Clientes (PBC)" newHref={`${base}&nueva=1`} newLabel="Nueva solicitud" moduleHref={base} moduleLabel="Ver en módulo PBC">
      {isLoading && <Skeleton />}
      {isError && <p className="text-sm text-red-600">No se pudieron cargar las solicitudes PBC.</p>}
      {!isLoading && !isError && requests.length === 0 && <Empty icon={Upload} text="No hay solicitudes PBC en esta auditoría" />}
      {requests.length > 0 && (
        <div className="space-y-2">
          {requests.map(req => {
            const st = PBC_STATUS_CONFIG[req.status];
            const vencida = req.status !== 'ACCEPTED' && req.status !== 'REJECTED' && new Date(req.dueDate) < new Date();
            return (
              <Link key={req.id} href={`/dashboard/pbc/${req.id}`} className={`${ROW} group`}>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-gray-800 truncate">{req.title}</p>
                  <p className="text-xs text-gray-400 truncate">{req.requestedToName ? `${req.requestedToName} · ` : ''}{req.requestedToEmail}</p>
                </div>
                <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[3px] text-xs font-semibold border flex-shrink-0 ${st.bg} ${st.color}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                  {st.label}
                </span>
                <span className={`text-xs flex-shrink-0 ${vencida ? 'text-red-600 font-semibold' : 'text-gray-500'}`}>Vence {formatDate(req.dueDate)}</span>
                <ChevronRight className="h-4 w-4 text-gray-300 group-hover:text-gray-500 flex-shrink-0" />
              </Link>
            );
          })}
        </div>
      )}
    </TabShell>
  );
}

export function ConfirmationsAuditTab({ auditId }: { auditId: string }) {
  const { data, isLoading, isError } = useConfirmationsForAudit(auditId);
  const confirmations = data ?? [];
  const base = `/dashboard/confirmations?auditId=${auditId}`;
  return (
    <TabShell title="Confirmaciones externas" newHref={`${base}&nueva=1`} newLabel="Nueva confirmación" moduleHref={base} moduleLabel="Ver en módulo de Confirmaciones">
      {isLoading && <Skeleton />}
      {isError && <p className="text-sm text-red-600">No se pudieron cargar las confirmaciones.</p>}
      {!isLoading && !isError && confirmations.length === 0 && <Empty icon={BadgeCheck} text="No hay confirmaciones externas en esta auditoría" />}
      {confirmations.length > 0 && (
        <div className="space-y-2">
          {confirmations.map(conf => {
            const st = CONFIRMATION_STATUS_CONFIG[conf.status];
            const type = CONFIRMATION_TYPE_CONFIG[conf.type];
            const hasDiff = conf.difference != null && Number(conf.difference) > 0;
            return (
              <Link key={conf.id} href={`/dashboard/confirmations/${conf.id}`} className={`${ROW} group`}>
                <span className="text-base flex-shrink-0">{type.icon}</span>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-gray-800 truncate">{conf.respondentName}</p>
                  <p className="text-xs text-gray-400 truncate">{type.label}{conf.accountRef ? ` · ${conf.accountRef}` : ''}</p>
                </div>
                <span className="text-sm font-mono text-gray-700 flex-shrink-0">{formatAmount(conf.amount)}</span>
                {hasDiff && <span className="text-xs font-mono text-red-600 flex-shrink-0">Dif. {formatAmount(Number(conf.difference))}</span>}
                <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[3px] text-xs font-semibold flex-shrink-0 ${st.bg} ${st.color}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                  {st.label}
                </span>
                <ChevronRight className="h-4 w-4 text-gray-300 group-hover:text-gray-500 flex-shrink-0" />
              </Link>
            );
          })}
        </div>
      )}
    </TabShell>
  );
}
