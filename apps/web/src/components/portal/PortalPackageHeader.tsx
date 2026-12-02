'use client';

import { CheckCircle2, Clock } from 'lucide-react';
import type { PortalItem, PortalPackage } from '@/lib/portal-api';
import { PACKAGE_STATUS, daysLeft, packageProgress, plural } from '@/lib/portal/package';
import { formatDate, formatDateUTC } from '@/lib/utils';
import { Alert } from '@/components/signature/ui';
import { Badge, PlainText } from './shared';

/** Encabezado del paquete: auditoría, título, instrucciones generales, estado, fecha general y avance. */
export function PortalPackageHeader({ pkg, items, now }: { pkg: PortalPackage; items: PortalItem[]; now: Date }) {
  const st = PACKAGE_STATUS[pkg.status];
  const pr = packageProgress(items, now);
  const locked = pkg.status === 'ACCEPTED';
  const overdue = !locked && daysLeft(pkg.dueDate, now) < 0;
  const received = pr.applicable === 0 ? 0 : Math.floor((pr.received * 100) / pr.applicable);

  return (
    <div className="bg-nc-panel rounded-nc border border-nc-line p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-nc-muted font-medium uppercase tracking-wide mb-1">{pkg.audit?.title ?? 'Auditoría'}</p>
          <h1 className="text-xl font-bold text-nc-text leading-tight break-words">{pkg.title}</h1>
          {pkg.description && <PlainText className="text-sm text-nc-muted mt-2 leading-relaxed">{pkg.description}</PlainText>}
        </div>
        <Badge tone={st.tone}>{st.label}</Badge>
      </div>

      <div className="mt-4 flex flex-wrap gap-4 text-xs text-nc-muted">
        <div className="flex items-center gap-1.5">
          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
          <span>
            Fecha límite general:{' '}
            <span className={overdue ? 'text-nc-danger font-semibold' : 'text-nc-text font-medium'}>
              {formatDateUTC(pkg.dueDate)}{overdue && ' (vencida)'}
            </span>
          </span>
        </div>
        {pkg.submittedAt && (
          <div className="flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-nc-success" aria-hidden="true" />
            <span>Enviada el <span className="text-nc-text font-medium">{formatDate(pkg.submittedAt)}</span></span>
          </div>
        )}
      </div>

      {/* El avance solo dice algo con varios requerimientos. Aceptado = hecho; entregado = ya en manos del equipo. */}
      {pr.total >= 2 && (
        <div className="mt-5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-xs text-nc-muted">
            <span>
              Entregaste <span className="font-semibold text-nc-text">{pr.received}</span> de {pr.applicable} · Aceptados <span className="font-semibold text-nc-text">{pr.accepted}</span>
            </span>
            {pr.percentAccepted !== null && <span>{pr.percentAccepted} % aceptado</span>}
          </div>
          <div
            className="relative mt-1.5 h-2 overflow-hidden rounded-full bg-nc-line" role="progressbar"
            aria-label="Avance del paquete" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pr.percentAccepted ?? 0}
            aria-valuetext={`${pr.accepted} aceptados y ${pr.received} entregados de ${pr.applicable}`}
          >
            <div className="absolute inset-y-0 left-0 bg-nc-accent/40" style={{ width: `${received}%` }} />
            <div className="absolute inset-y-0 left-0 bg-nc-success" style={{ width: `${pr.percentAccepted ?? 0}%` }} />
          </div>
        </div>
      )}
    </div>
  );
}

/** Avisos de arriba: lo que cambió de estado y lo que hay que atender primero. */
export function PortalBanners({ pkg, items, now }: { pkg: PortalPackage; items: PortalItem[]; now: Date }) {
  const pr = packageProgress(items, now);
  const single = pr.total <= 1;
  const rejectedItem = items.find((i) => i.status === 'REJECTED');
  const out: React.ReactNode[] = [];

  if (pkg.status === 'ACCEPTED') {
    out.push(
      <Alert key="accepted" tone="green">
        <p className="font-semibold">{single ? '¡Solicitud aceptada!' : '¡Todo aceptado!'}</p>
        <p className="mt-0.5 text-xs text-nc-muted">
          El equipo auditor ha revisado y aceptado {single ? 'tu respuesta' : 'todo lo que entregaste'}{pkg.acceptedAt ? ` el ${formatDate(pkg.acceptedAt)}` : ''}. No se requieren acciones adicionales.
        </p>
      </Alert>,
    );
  } else {
    if (pr.needsFixes > 0) {
      out.push(
        <Alert key="fixes" tone="red">
          {single ? (
            <>
              <p className="font-semibold">Tu respuesta no fue aceptada — se requiere corrección</p>
              {(rejectedItem?.rejectionReason || pkg.rejectionReason) && <PlainText className="mt-0.5 text-sm">{(rejectedItem?.rejectionReason || pkg.rejectionReason) as string}</PlainText>}
              <p className="mt-1 text-xs text-nc-muted">Corrige lo indicado, adjunta lo que falte y vuelve a entregar más abajo. Si tienes dudas, escríbele al equipo en la conversación.</p>
            </>
          ) : (
            <>
              <p className="font-semibold">{plural(pr.needsFixes, 'requerimiento necesita', 'requerimientos necesitan')} ajustes</p>
              <p className="mt-0.5 text-xs text-nc-muted">Ábrelos en «Pendientes»: cada uno dice qué corregir. Lo que ya entregaste se conserva.</p>
            </>
          )}
        </Alert>,
      );
    }
    if (!single && pr.overdue > 0) {
      out.push(
        <Alert key="overdue" tone="amber">
          <p className="font-semibold">{plural(pr.overdue, 'requerimiento vencido', 'requerimientos vencidos')}</p>
          <p className="mt-0.5 text-xs text-nc-muted">Entrégalos cuanto antes o escríbele al equipo si necesitas más tiempo.</p>
        </Alert>,
      );
    }
    if (pkg.clientDoneAt) {
      out.push(
        <Alert key="done" tone="blue">
          <p className="font-semibold">Avisaste que terminaste el {formatDate(pkg.clientDoneAt)}</p>
          <p className="mt-0.5 text-xs text-nc-muted">El equipo auditor revisará lo entregado. Si algo necesita ajustes o falta, te lo indicará aquí.</p>
        </Alert>,
      );
    } else if (pkg.status === 'SUBMITTED') {
      out.push(
        <Alert key="submitted" tone="blue">
          <p className="font-semibold">Respuesta enviada</p>
          <p className="mt-0.5 text-xs text-nc-muted">
            Tu respuesta fue enviada{pkg.submittedAt ? ` el ${formatDate(pkg.submittedAt)}` : ''}. El equipo auditor la está revisando. Puedes seguir enviando mensajes si necesitas agregar información.
          </p>
        </Alert>,
      );
    }
  }
  return out.length ? <div className="space-y-3">{out}</div> : null;
}
