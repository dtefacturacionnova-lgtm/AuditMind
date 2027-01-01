'use client';

import { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { AlertTriangle, BookmarkPlus, ChevronLeft, FileSpreadsheet, ListPlus, Loader2, Paperclip, X } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { Callout, BTN_PRIMARY, BTN_SECONDARY, BTN_SMALL } from '@/components/billing/ui';
import { usePbcNoticesStatus, useAddAuditorMessage, usePbcRequest } from '@/hooks/usePbc';
import type { PbcItemView, PbcReviewDecision } from '@/hooks/usePbc';
import { useUser } from '@/hooks/useUser';
import { useDeletePbcItem, usePbcEvents, useReorderPbcItems, useReviewPbcItems } from '@/hooks/usePbcItems';
import { PBC_BOARD_HELP } from '@/lib/contextualHelpContent';
import { canDeleteItem, countByFilter, errorText, filterItems, generalMessages, type ItemFilter } from '@/lib/pbc/items';
import { formatDateUTC } from '@/lib/utils';
import { AddItemsDialog } from '@/components/pbc/AddItemsDialog';
import { ApplyTemplateDialog } from '@/components/pbc/ApplyTemplateDialog';
import { BulkActionsBar } from '@/components/pbc/BulkActionsBar';
import { ConfirmDialog } from '@/components/pbc/ConfirmDialog';
import { ConversationPanel } from '@/components/pbc/ConversationPanel';
import { EventsList } from '@/components/pbc/EventsList';
import { ImportItemsModal } from '@/components/pbc/ImportItemsModal';
import { ItemPanel } from '@/components/pbc/ItemPanel';
import { ItemsTable } from '@/components/pbc/ItemsTable';
import { BulkDateDialog, EditPackageDialog, SaveAsTemplateDialog } from '@/components/pbc/PackageDialogs';
import { PackageFilters } from '@/components/pbc/PackageFilters';
import { PackageHeader } from '@/components/pbc/PackageHeader';
import { PortalLinkCard } from '@/components/pbc/PortalLinkCard';
import { ReviewDialog } from '@/components/pbc/ReviewDialog';

type Dialog =
  | { kind: 'add' }
  | { kind: 'template' }
  | { kind: 'import' }
  | { kind: 'edit' }
  | { kind: 'saveTemplate' }
  | { kind: 'review'; decision: PbcReviewDecision; ids: string[] }
  | { kind: 'acceptMany'; ids: string[] }
  | { kind: 'delete'; ids: string[] }
  | { kind: 'date'; ids: string[] };

const MAX_ITEMS = 300;

const DONE_TEXT: Record<PbcReviewDecision, (n: number, sinCorreo?: boolean) => string> = {
  ACCEPT: (n) => `${n === 1 ? 'Requerimiento aceptado' : `${n} requerimientos aceptados`}.`,
  REJECT: (n, sinCorreo) => `${n === 1 ? 'Se pidieron ajustes en el requerimiento' : `Se pidieron ajustes en ${n} requerimientos`}. ${
    sinCorreo ? 'No se envió correo (avisos apagados): avísale al cliente.' : 'Se intentará avisar al cliente por correo.'}`,
  NOT_APPLICABLE: (n) => `${n === 1 ? 'Requerimiento marcado' : `${n} requerimientos marcados`} como «no aplica».`,
  REOPEN: (n) => `${n === 1 ? 'Requerimiento reabierto' : `${n} requerimientos reabiertos`}.`,
};

function Board() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const search = useSearchParams();
  const noticesStatus = usePbcNoticesStatus(true);
  const { data: pkg, isLoading, isError, error, refetch } = usePbcRequest(id);
  const { hasRole } = useUser();
  const canWrite = hasRole(['AUDITOR']);
  const canManage = hasRole(['AUDIT_MANAGER']);

  const review = useReviewPbcItems(id);
  const del = useDeletePbcItem(id);
  const reorder = useReorderPbcItems(id);
  const addMessage = useAddAuditorMessage();

  const [filter, setFilter] = useState<ItemFilter>('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(search.get('importar') === '1' ? { kind: 'import' } : null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'critical'; text: string } | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const events = usePbcEvents(id, undefined, showHistory);

  // «Hoy» se vuelve a leer cuando llegan datos nuevos: el semáforo de fechas no se queda con el reloj de cuando se abrió la página.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(() => new Date(), [pkg]);

  const items = useMemo(() => pkg?.items ?? [], [pkg]);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const visible = useMemo(() => filterItems(items, { filter, search: query }, now), [items, filter, query, now]);
  const counts = useMemo(() => countByFilter(items, now), [items, now]);
  const selectedItems = items.filter((i) => selected.has(i.id));
  const openItem = openId ? byId.get(openId) ?? null : null;
  const dialogItems = (ids: string[]) => ids.map((x) => byId.get(x)).filter((x): x is PbcItemView => !!x);

  const toggle = (itemId: string) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(itemId)) n.delete(itemId); else n.add(itemId);
    return n;
  });
  const toggleMany = (ids: string[], on: boolean) => setSelected((s) => {
    const n = new Set(s);
    for (const x of ids) { if (on) n.add(x); else n.delete(x); }
    return n;
  });
  const close = () => setDialog(null);

  /** Aceptar uno va directo; aceptar varios pide confirmación; el resto abre su diálogo con motivo. */
  const decide = (decision: PbcReviewDecision, targets: PbcItemView[]) => {
    const ids = targets.map((t) => t.id);
    if (decision === 'ACCEPT') {
      if (review.isPending) return;
      if (ids.length > 1) { setDialog({ kind: 'acceptMany', ids }); return; }
      void runReview(decision, ids, {}).catch((e) => setNotice({ tone: 'critical', text: errorText(e, 'No se pudo aceptar el requerimiento.') }));
      return;
    }
    setDialog({ kind: 'review', decision, ids });
  };

  const runReview = async (decision: PbcReviewDecision, ids: string[], extra: { reason?: string; newDueDate?: string }) => {
    await review.mutateAsync({ itemIds: ids, decision, ...extra });
    setSelected((s) => { const n = new Set(s); ids.forEach((x) => n.delete(x)); return n; });
    setNotice({ tone: 'success', text: DONE_TEXT[decision](ids.length, noticesStatus.data?.clientNoticesEnabled === false) });
  };

  const runDelete = async (ids: string[]) => {
    const targets = dialogItems(ids).filter(canDeleteItem);
    const failed: string[] = [];
    let first = '';
    for (const t of targets) {
      try {
        await del.mutateAsync(t.id);
      } catch (e) {
        failed.push(t.title);
        if (!first) first = errorText(e, '');
      }
    }
    const deleted = targets.length - failed.length;
    setSelected((s) => { const n = new Set(s); ids.forEach((x) => n.delete(x)); return n; });
    if (openId && ids.includes(openId)) setOpenId(null);
    if (failed.length > 0) {
      throw new Error(`Se eliminaron ${deleted} y no se pudieron eliminar ${failed.length}${first ? `: ${first}` : '.'}`);
    }
    setNotice({ tone: 'success', text: deleted === 1 ? 'Requerimiento eliminado.' : `${deleted} requerimientos eliminados.` });
  };

  const onReorder = (ids: string[]) => {
    reorder.mutate(ids, { onError: (e) => setNotice({ tone: 'critical', text: errorText(e, 'No se pudo cambiar el orden.') }) });
  };

  if (isLoading) {
    return (
      <div className="flex h-full flex-col">
        <Header breadcrumbs={[{ label: 'Portal PBC', href: '/dashboard/pbc' }, { label: '…' }]} />
        <div className="flex-1 overflow-auto p-6" role="status" aria-label="Cargando el requerimiento">
          <div className="mx-auto max-w-6xl animate-pulse space-y-5">
            <div className="h-44 rounded-xl bg-gray-100" />
            <div className="h-8 w-2/3 rounded bg-gray-100" />
            <div className="h-72 rounded-xl bg-gray-100" />
          </div>
        </div>
      </div>
    );
  }

  if (isError || !pkg) {
    return (
      <div className="flex h-full flex-col">
        <Header breadcrumbs={[{ label: 'Portal PBC', href: '/dashboard/pbc' }, { label: 'No disponible' }]} />
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <AlertTriangle className="h-8 w-8 text-red-500" aria-hidden="true" />
          <p className="text-sm font-semibold text-gray-800">No se pudo cargar el requerimiento</p>
          <p className="max-w-md text-xs text-gray-600">{errorText(error, 'Puede que no exista o que no tengas acceso a esta auditoría.')}</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => void refetch()} className={BTN_SECONDARY}>Reintentar</button>
            <Link href="/dashboard/pbc" className={BTN_SECONDARY}><ChevronLeft className="h-4 w-4" aria-hidden="true" /> Volver al listado</Link>
          </div>
        </div>
      </div>
    );
  }

  const remaining = Math.max(0, MAX_ITEMS - items.length);
  const filtering = filter !== 'all' || query.trim() !== '';
  const legacyNames = Array.isArray(pkg.fileUrls) ? (pkg.fileUrls as string[]) : [];
  const generalThread = generalMessages(pkg.messages);
  const closedPackage = pkg.status === 'ACCEPTED';

  return (
    <div className="flex h-full flex-col">
      <Header breadcrumbs={[{ label: 'Portal PBC', href: '/dashboard/pbc' }, { label: pkg.title }]} />

      <div className="flex-1 overflow-auto p-6">
        <div className="mx-auto max-w-6xl space-y-5">
          {notice && (
            <div className="flex items-start gap-2">
              <Callout tone={notice.tone} className="flex-1">{notice.text}</Callout>
              <button type="button" onClick={() => setNotice(null)} aria-label="Cerrar aviso" className="rounded p-1 text-gray-500 hover:bg-gray-100"><X className="h-4 w-4" aria-hidden="true" /></button>
            </div>
          )}

          <PackageHeader
            pkg={pkg} now={now} canWrite={canWrite} canManage={canManage}
            onAddManual={() => setDialog({ kind: 'add' })} onApplyTemplate={() => setDialog({ kind: 'template' })} onImport={() => setDialog({ kind: 'import' })}
            onEdit={() => setDialog({ kind: 'edit' })} onSaveTemplate={() => setDialog({ kind: 'saveTemplate' })}
          />

          <div className="grid gap-5 lg:grid-cols-3">
            <div className="space-y-4 lg:col-span-2">
              {items.length === 0 ? (
                <div className="rounded-xl border border-dashed border-gray-300 bg-white px-6 py-12 text-center">
                  <ListPlus className="mx-auto mb-3 h-9 w-9 text-gray-300" aria-hidden="true" />
                  <p className="text-sm font-medium text-gray-700">Este requerimiento aún no tiene ítems.</p>
                  <p className="mx-auto mt-1 max-w-md text-sm text-gray-500">
                    Agrégalos desde una plantilla, importa tu lista en Excel o agrégalos uno a uno.
                  </p>
                  {canWrite && (
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                      <button type="button" onClick={() => setDialog({ kind: 'template' })} className={BTN_SECONDARY}><BookmarkPlus className="h-4 w-4" aria-hidden="true" /> Desde una plantilla</button>
                      <button type="button" onClick={() => setDialog({ kind: 'import' })} className={BTN_SECONDARY}><FileSpreadsheet className="h-4 w-4" aria-hidden="true" /> Importar de Excel</button>
                      <button type="button" onClick={() => setDialog({ kind: 'add' })} className={BTN_PRIMARY}><ListPlus className="h-4 w-4" aria-hidden="true" /> Uno a uno</button>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <PackageFilters filter={filter} onFilter={setFilter} counts={counts} search={query} onSearch={setQuery} />
                  {visible.length === 0 ? (
                    <div className="rounded-xl border border-gray-200 bg-white px-6 py-10 text-center">
                      <p className="text-sm text-gray-600">Ningún requerimiento coincide con el filtro.</p>
                      <button type="button" onClick={() => { setFilter('all'); setQuery(''); }} className={`${BTN_SMALL} mt-3`}>Quitar filtros</button>
                    </div>
                  ) : (
                    <ItemsTable
                      items={visible} allItems={items} selected={selected} onToggle={toggle} onToggleMany={toggleMany}
                      onOpen={setOpenId} openId={openId} now={now}
                      canReorder={canWrite && !filtering} reorderBusy={reorder.isPending} onReorder={onReorder}
                    />
                  )}
                  {canWrite && selectedItems.length > 0 && (
                    <BulkActionsBar
                      selected={selectedItems} busy={review.isPending || del.isPending} onClear={() => setSelected(new Set())}
                      onDecision={(d) => decide(d, selectedItems)}
                      onChangeDate={() => setDialog({ kind: 'date', ids: selectedItems.map((i) => i.id) })}
                      onDelete={() => setDialog({ kind: 'delete', ids: selectedItems.map((i) => i.id) })}
                    />
                  )}
                  {!canWrite && <p className="text-xs text-gray-500">Tu rol solo permite leer: no puedes aceptar, rechazar ni cambiar requerimientos.</p>}
                </>
              )}

              <ConversationPanel
                title="Conversación general"
                messages={generalThread}
                files={pkg.files ?? []}
                canWrite={canWrite && !closedPackage}
                readOnlyNote={closedPackage ? 'El paquete está aceptado: la conversación quedó cerrada.' : 'Tu rol solo permite leer.'}
                placeholder="Escribe un mensaje al auditado… (Enter para enviar)"
                emptyHint="Escribe un mensaje al auditado. La conversación de cada requerimiento está en su panel."
                onSend={(content) => addMessage.mutateAsync({ id, content })}
              />
            </div>

            <aside className="space-y-4">
              <PortalLinkCard packageId={id} canWrite={canWrite} expiresAt={pkg.portalTokenExpiresAt} />

              {pkg.description && (
                <div className="rounded-xl border border-gray-200 bg-white p-4">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-700">Instrucciones generales</p>
                  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-600">{pkg.description}</p>
                </div>
              )}

              {legacyNames.length > 0 && (
                <div className="rounded-xl border border-gray-200 bg-white p-4">
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-700">Nombres de envíos anteriores</p>
                  <p className="mb-2 text-[11px] text-gray-500">Solo el nombre: el portal anterior no guardaba el archivo. Pídelo de nuevo al auditado.</p>
                  <ul className="space-y-1">
                    {legacyNames.map((name, i) => (
                      <li key={i} className="flex items-center gap-2 text-xs text-gray-500">
                        <Paperclip className="h-3 w-3 shrink-0 text-gray-300" aria-hidden="true" />
                        <span className="break-all">{name}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="rounded-xl border border-gray-200 bg-white p-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wide text-gray-700">Bitácora del paquete</p>
                  <button type="button" onClick={() => setShowHistory((v) => !v)} aria-expanded={showHistory} className={BTN_SMALL}>{showHistory ? 'Ocultar' : 'Ver'}</button>
                </div>
                {showHistory && (
                  <div className="mt-3 max-h-96 overflow-y-auto pr-1">
                    <EventsList events={events.data} loading={events.isLoading} error={events.error} onRetry={() => void events.refetch()} />
                  </div>
                )}
              </div>
            </aside>
          </div>

          <details className="rounded-xl border border-gray-100 bg-gray-50 px-4 py-2.5 text-xs text-gray-600">
            <summary className="cursor-pointer font-medium text-gray-700">{PBC_BOARD_HELP.title}: ¿cómo funciona?</summary>
            <ul className="mt-2 space-y-1.5 pb-1 leading-relaxed">
              {PBC_BOARD_HELP.body.map((line, i) => <li key={i}>{line}</li>)}
            </ul>
          </details>
        </div>
      </div>

      {openItem && (
        <ItemPanel
          pkg={pkg} item={openItem} canWrite={canWrite} busy={review.isPending || del.isPending} now={now} onClose={() => setOpenId(null)}
          onDecision={decide}
          onDelete={(it) => setDialog({ kind: 'delete', ids: [it.id] })}
        />
      )}

      {dialog?.kind === 'add' && (
        <AddItemsDialog
          packageId={id} packageDueLabel={formatDateUTC(pkg.dueDate)} remainingCapacity={remaining} onClose={close}
          onAdded={(n) => setNotice({ tone: 'success', text: `${n === 1 ? 'Se agregó 1 requerimiento' : `Se agregaron ${n} requerimientos`}.` })}
        />
      )}
      {dialog?.kind === 'template' && (
        <ApplyTemplateDialog
          packageId={id} auditId={pkg.auditId} remainingCapacity={remaining} onClose={close}
          onApplied={(n) => setNotice({ tone: 'success', text: `Se copiaron ${n} ${n === 1 ? 'requerimiento' : 'requerimientos'} de la plantilla.` })}
        />
      )}
      {dialog?.kind === 'import' && (
        <ImportItemsModal
          packageId={id} onClose={close}
          onImported={(n) => setNotice({ tone: 'success', text: `Se importaron ${n} ${n === 1 ? 'requerimiento' : 'requerimientos'} desde Excel.` })}
        />
      )}
      {dialog?.kind === 'edit' && (
        <EditPackageDialog pkg={pkg} onClose={close} onSaved={() => setNotice({ tone: 'success', text: 'Se guardaron los cambios del paquete.' })} />
      )}
      {dialog?.kind === 'saveTemplate' && <SaveAsTemplateDialog pkg={pkg} onClose={close} />}

      {dialog?.kind === 'review' && (
        <ReviewDialog
          decision={dialog.decision} items={dialogItems(dialog.ids)} onClose={close}
          onSubmit={(extra) => runReview(dialog.decision, dialog.ids, extra)}
        />
      )}
      {dialog?.kind === 'acceptMany' && (
        <ConfirmDialog
          title={`Aceptar ${dialog.ids.length} requerimientos`} confirmLabel={`Aceptar ${dialog.ids.length}`} onClose={close}
          onConfirm={() => runReview('ACCEPT', dialog.ids, {})}
        >
          <p>Quedan aceptados y cuentan como hechos en el avance. No se le manda correo al cliente. Si alguno ya no está entregado, no se acepta ninguno.</p>
        </ConfirmDialog>
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          title={dialog.ids.length === 1 ? 'Eliminar el requerimiento' : `Eliminar ${dialog.ids.length} requerimientos`} tone="danger"
          confirmLabel="Eliminar" onClose={close} onConfirm={() => runDelete(dialog.ids)}
        >
          <p>Se eliminan del paquete y no se pueden recuperar. Solo se pueden eliminar los que siguen sin entregar y sin archivos ni mensajes; el movimiento queda en la bitácora.</p>
          <ul className="max-h-40 space-y-0.5 overflow-y-auto rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-700">
            {dialogItems(dialog.ids).slice(0, 12).map((i) => <li key={i.id} className="truncate">{i.title}</li>)}
            {dialog.ids.length > 12 && <li className="text-gray-500">y {dialog.ids.length - 12} más…</li>}
          </ul>
        </ConfirmDialog>
      )}
      {dialog?.kind === 'date' && (
        <BulkDateDialog
          packageId={id} items={dialogItems(dialog.ids)} onClose={close}
          onDone={() => { setSelected(new Set()); setNotice({ tone: 'success', text: 'Se cambió la fecha límite.' }); }}
        />
      )}

      {(review.isPending || del.isPending) && (
        <div className="pointer-events-none fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-gray-900 px-4 py-2 text-xs text-white shadow-lg" role="status">
          <Loader2 className="mr-1.5 inline h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Guardando…
        </div>
      )}
    </div>
  );
}

export default function PbcDetailPage() {
  return (
    <Suspense fallback={null}>
      <Board />
    </Suspense>
  );
}
