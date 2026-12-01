'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle, BellRing, BookmarkPlus, CheckCircle2, ChevronDown, Clock, FileSpreadsheet, Info, ListPlus, Loader2, Pencil, Plus, Upload,
} from 'lucide-react';
import { Callout, BTN_SECONDARY, BTN_PRIMARY } from '@/components/billing/ui';
import { downloadPbcExport, useNotifyPbcClient } from '@/hooks/usePbcItems';
import type { PbcPackageDetail } from '@/hooks/usePbc';
import { daysLeft, dueSentence, errorText, progressSummary } from '@/lib/pbc/items';
import { formatDate, formatDateUTC } from '@/lib/utils';
import { ConfirmDialog } from './ConfirmDialog';
import { PackageStatusBadge, ProgressBar } from './PbcBadges';

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'red' | 'amber' | 'blue' }) {
  const color = value === 0 ? 'text-gray-500' : tone === 'red' ? 'text-red-600' : tone === 'amber' ? 'text-amber-700' : tone === 'blue' ? 'text-blue-700' : 'text-gray-800';
  return (
    <div className="rounded-lg border border-gray-100 bg-gray-50 px-3 py-2">
      <p className={`text-lg font-bold leading-none ${color}`}>{value}</p>
      <p className="mt-1 text-[11px] text-gray-500">{label}</p>
    </div>
  );
}

/** Menú «Agregar»: uno a uno, desde una plantilla o importando un Excel. Se cierra con Escape, con un clic fuera o al elegir. */
function AddMenu({ onManual, onTemplate, onImport }: { onManual: () => void; onTemplate: () => void; onImport: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  const pick = (fn: () => void) => () => { setOpen(false); fn(); };
  const item = 'flex w-full items-start gap-2 px-3 py-2 text-left text-sm text-gray-800 hover:bg-gray-50';
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} className={BTN_PRIMARY}>
        <Plus className="h-4 w-4" aria-hidden="true" /> Agregar requerimientos <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-1 w-72 overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg">
          <button role="menuitem" type="button" onClick={pick(onManual)} className={item}>
            <ListPlus className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" />
            <span><span className="block font-medium">Uno a uno</span><span className="block text-xs text-gray-500">Escribe uno o varios a mano.</span></span>
          </button>
          <button role="menuitem" type="button" onClick={pick(onTemplate)} className={item}>
            <BookmarkPlus className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" />
            <span><span className="block font-medium">Desde una plantilla</span><span className="block text-xs text-gray-500">Copia la lista estándar de tu despacho.</span></span>
          </button>
          <button role="menuitem" type="button" onClick={pick(onImport)} className={item}>
            <Upload className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" />
            <span><span className="block font-medium">Importar de Excel</span><span className="block text-xs text-gray-500">Sube tu lista y revísala antes de agregarla.</span></span>
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Encabezado del tablero: título, a quién se pidió, estado derivado del paquete, avance (aceptado y recibido), próximo vencimiento y las acciones del
 * paquete. «Avisar al cliente» manda un correo: pide confirmación dentro de la página. El título y los nombres son texto del equipo: se pintan como texto.
 */
export function PackageHeader({
  pkg, now, canWrite, canManage, onAddManual, onApplyTemplate, onImport, onEdit, onSaveTemplate,
}: {
  pkg: PbcPackageDetail;
  now: Date;
  canWrite: boolean;
  canManage: boolean;
  onAddManual: () => void;
  onApplyTemplate: () => void;
  onImport: () => void;
  onEdit: () => void;
  onSaveTemplate: () => void;
}) {
  const notify = useNotifyPbcClient(pkg.id);
  const [confirmNotify, setConfirmNotify] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [note, setNote] = useState<{ tone: 'success' | 'critical'; text: string } | null>(null);

  const p = pkg.progress;
  const summary = progressSummary(p);
  const nextLeft = pkg.nextDue ? daysLeft(pkg.nextDue, now) : null;
  const locked = !!pkg.portalLock;

  const exportExcel = async () => {
    setExporting(true);
    setNote(null);
    try { await downloadPbcExport(pkg.id, pkg.title); } catch (e) { setNote({ tone: 'critical', text: errorText(e, 'No se pudo exportar a Excel.') }); }
    setExporting(false);
  };

  return (
    <section className="space-y-4 rounded-xl border border-gray-200 bg-white p-5" aria-labelledby="pbc-package-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 id="pbc-package-title" className="break-words text-lg font-semibold text-gray-900">{pkg.title}</h1>
            <PackageStatusBadge status={pkg.status} />
          </div>
          <p className="mt-1 text-sm text-gray-600">
            Para <span className="font-medium text-gray-800">{pkg.requestedToName ?? pkg.requestedToEmail}</span>
            {pkg.requestedToName && <span className="text-gray-500"> · {pkg.requestedToEmail}</span>}
            {pkg.audit && (<> · <Link href={`/dashboard/audits/${pkg.audit.id}`} className="text-blue-700 hover:underline">{pkg.audit.title}</Link></>)}
          </p>
          <p className="mt-0.5 text-xs text-gray-500">Fecha general: {formatDateUTC(pkg.dueDate)}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canWrite && (
            <button
              type="button" onClick={() => setConfirmNotify(true)} disabled={p.awaitingClient === 0 || notify.isPending}
              title={p.awaitingClient === 0 ? 'No hay requerimientos pendientes: no hay nada que avisar.' : 'Reenviar al cliente el correo con el enlace del portal'}
              className={BTN_SECONDARY}
            >
              <BellRing className="h-4 w-4" aria-hidden="true" /> Avisar al cliente
            </button>
          )}
          <button type="button" onClick={() => void exportExcel()} disabled={exporting || p.total === 0} className={BTN_SECONDARY} title={p.total === 0 ? 'No hay requerimientos que exportar.' : undefined}>
            {exporting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />} Exportar Excel
          </button>
          {canWrite && <button type="button" onClick={onEdit} className={BTN_SECONDARY}><Pencil className="h-4 w-4" aria-hidden="true" /> Editar</button>}
          {canManage && (
            <button type="button" onClick={onSaveTemplate} disabled={p.total === 0} className={BTN_SECONDARY} title={p.total === 0 ? 'Agrega requerimientos primero.' : undefined}>
              <BookmarkPlus className="h-4 w-4" aria-hidden="true" /> Guardar como plantilla
            </button>
          )}
          {canWrite && <AddMenu onManual={onAddManual} onTemplate={onApplyTemplate} onImport={onImport} />}
        </div>
      </div>

      <div>
        <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="text-sm font-semibold text-gray-800">{summary.main}</p>
          {summary.secondary && <p className="text-xs text-gray-600">{summary.secondary}</p>}
        </div>
        <ProgressBar progress={p} />
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Por revisar" value={p.toReview} tone="blue" />
        <Stat label="Esperan al cliente" value={p.awaitingClient} />
        <Stat label="Vencen esta semana" value={p.dueThisWeek} tone="amber" />
        <Stat label="Atrasados" value={p.overdue} tone="red" />
      </div>

      {pkg.nextDue && nextLeft !== null && (
        <p className="flex items-center gap-1.5 text-xs text-gray-600">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          Próximo vencimiento de lo que espera al cliente: <strong className={nextLeft < 0 ? 'text-red-600' : 'text-gray-800'}>{formatDateUTC(pkg.nextDue)}</strong> ({dueSentence(nextLeft).toLowerCase()}).
        </p>
      )}

      <div className="space-y-2">
        {pkg.status === 'ACCEPTED' && (
          <Callout tone="success" title="Todo aceptado">
            {pkg.acceptedAt ? `Quedó aceptado el ${formatDate(pkg.acceptedAt)}. ` : ''}El portal del cliente queda de solo lectura. Si agregas un requerimiento, el paquete se reabre.
          </Callout>
        )}
        {pkg.clientDoneAt && pkg.status !== 'ACCEPTED' && (
          <Callout tone="info" title="El cliente avisó que terminó">
            Pulsó «Terminé este paquete» el {formatDate(pkg.clientDoneAt)}. Revisa lo entregado; si pides ajustes, reabres algo o agregas requerimientos, el aviso se limpia y tendrá que volver a decirlo.
          </Callout>
        )}
        {locked && (
          <Callout tone="warning" title={pkg.portalLock?.permanent ? 'El enlace del portal quedó bloqueado' : 'El enlace del portal está bloqueado por ahora'}>
            {pkg.portalLock?.permanent
              ? 'Hubo demasiados intentos fallidos con el código. Regenera el enlace para que el cliente pueda volver a entrar.'
              : `Hubo varios intentos fallidos con el código. Se desbloquea ${pkg.portalLock?.until ? `el ${formatDate(pkg.portalLock.until)}` : 'más tarde'}, o regenera el enlace.`}
          </Callout>
        )}
        {pkg.formatVersion === 0 && pkg.items.length === 1 && (
          <p className="flex items-start gap-1.5 text-xs text-gray-500">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Esta solicitud se creó antes de que existieran los paquetes: es un solo requerimiento. Puedes agregarle más.
          </p>
        )}
        {p.overdue > 0 && (
          <p className="flex items-center gap-1.5 text-xs font-medium text-red-600">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            {p.overdue} {p.overdue === 1 ? 'requerimiento atrasado' : 'requerimientos atrasados'} (esperan al cliente y ya pasó su fecha).
          </p>
        )}
        {note && <Callout tone={note.tone}>{note.text}</Callout>}
      </div>

      {confirmNotify && (
        <ConfirmDialog
          title="Avisar al cliente por correo" confirmLabel="Enviar correo" onClose={() => setConfirmNotify(false)}
          onConfirm={async () => {
            const res = await notify.mutateAsync();
            if (!res.sent) {
              throw new Error('El correo no salió: puede que los avisos estén apagados en el servidor o que la organización llegara al tope diario de correos. Copia el enlace y envíalo tú.');
            }
            setNote({ tone: 'success', text: `Se envió el correo a ${pkg.requestedToEmail}.` });
          }}
        >
          <p>
            Se reenvía a <strong>{pkg.requestedToEmail}</strong> el correo con el enlace del portal. Le avisa que tiene {p.awaitingClient}{' '}
            {p.awaitingClient === 1 ? 'requerimiento pendiente' : 'requerimientos pendientes'}. No lleva el contenido ni los nombres de los requerimientos.
          </p>
          <p className="flex items-start gap-1.5 text-xs text-gray-500"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /> Cuenta para el tope diario de correos de la organización.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
