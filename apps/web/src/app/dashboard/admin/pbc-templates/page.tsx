'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Copy, Download, FileSpreadsheet, Loader2, Pencil, Plus, Trash2, BookmarkPlus } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { Callout, Modal, Field, INPUT_CLS, BTN_PRIMARY, BTN_SECONDARY, BTN_SMALL } from '@/components/billing/ui';
import { ConfirmDialog } from '@/components/pbc/ConfirmDialog';
import { useUser } from '@/hooks/useUser';
import { downloadPbcImportTemplate } from '@/hooks/usePbcItems';
import {
  downloadPbcTemplateExport, useCreatePbcTemplate, useDeletePbcTemplate, useDuplicatePbcTemplate, usePbcTemplates, useTogglePbcTemplate,
  type PbcTemplateSummary,
} from '@/hooks/usePbcTemplates';
import { AUDIT_TYPES } from '@/lib/audit-types';
import { PBC_TEMPLATES_HELP } from '@/lib/contextualHelpContent';
import { errorText } from '@/lib/pbc/items';
import { auditTypesLabel } from '@/lib/pbc/templates';
import { formatRelativeTime } from '@/lib/utils';

const typeLabel = (v: string) => AUDIT_TYPES.find((t) => t.value === v)?.label ?? v;

function NewTemplateDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const create = useCreatePbcTemplate();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || create.isPending) return;
    setError(null);
    try {
      const res = await create.mutateAsync({ name: name.trim() });
      onCreated(res.id);
    } catch (err) {
      setError(errorText(err, 'No se pudo crear la plantilla.'));
    }
  };

  return (
    <Modal title="Nueva plantilla en blanco" subtitle="Le pones nombre y luego agregas sus requerimientos, el tipo de auditoría y los subtipos." onClose={create.isPending ? () => undefined : onClose}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <Field label="Nombre *" htmlFor="nt-name">
          <input id="nt-name" required maxLength={150} value={name} onChange={(e) => setName(e.target.value)} className={INPUT_CLS} placeholder="ej. Auditoría financiera — lista inicial" />
        </Field>
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={create.isPending} className={BTN_SECONDARY}>Cancelar</button>
          <button type="submit" disabled={!name.trim() || create.isPending} className={BTN_PRIMARY}>
            {create.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Crear
          </button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Administración de las plantillas de requerimientos de la organización (fase F2; docs/requerimientos-f2-diseno.md §7.3). Cualquier auditor las ve;
 * crear, editar, duplicar, activar y borrar requiere ser Gerente de Auditoría o superior. No hay plantillas «de sistema»: el despacho carga las suyas.
 * Los nombres y descripciones son texto del equipo: se pintan como texto.
 */
export default function PbcTemplatesAdminPage() {
  const router = useRouter();
  const { hasRole } = useUser();
  const canEdit = hasRole(['AUDIT_MANAGER']);
  const list = usePbcTemplates({ includeInactive: true });
  const toggle = useTogglePbcTemplate();
  const duplicate = useDuplicatePbcTemplate();
  const remove = useDeletePbcTemplate();

  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<PbcTemplateSummary | null>(null);
  const [note, setNote] = useState<{ tone: 'success' | 'critical'; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const run = async (id: string, fn: () => Promise<unknown>, okText: string, failText: string) => {
    setBusyId(id);
    setNote(null);
    try {
      await fn();
      setNote({ tone: 'success', text: okText });
    } catch (e) {
      setNote({ tone: 'critical', text: errorText(e, failText) });
    }
    setBusyId(null);
  };

  const templates = list.data ?? [];

  return (
    <div className="flex h-full flex-col">
      <Header title="Plantillas de requerimientos" />

      <div className="flex-1 overflow-auto p-6">
        <div className="mx-auto max-w-5xl space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="max-w-2xl text-sm leading-relaxed text-gray-600">
              Las listas estándar de requerimientos de tu despacho. Al crear un requerimiento para un cliente puedes copiar una de ellas en vez de escribir la lista cada vez.
            </p>
            {canEdit && (
              <button type="button" onClick={() => setCreating(true)} className={BTN_PRIMARY}><Plus className="h-4 w-4" aria-hidden="true" /> Nueva plantilla</button>
            )}
          </div>

          {!canEdit && <Callout tone="info">Tu rol permite ver las plantillas. Para crearlas o editarlas se necesita ser Gerente de Auditoría o superior.</Callout>}
          {note && <Callout tone={note.tone}>{note.text}</Callout>}

          {list.isLoading && (
            <div className="space-y-3" role="status" aria-label="Cargando plantillas">
              {[0, 1, 2].map((i) => <div key={i} className="h-20 animate-pulse rounded-xl bg-gray-100" />)}
            </div>
          )}

          {list.isError && (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-4 text-sm text-red-700">
              {errorText(list.error, 'No se pudieron cargar las plantillas.')}{' '}
              <button type="button" onClick={() => void list.refetch()} className="font-semibold underline">Reintentar</button>
            </div>
          )}

          {!list.isLoading && !list.isError && templates.length === 0 && (
            <div className="rounded-xl border border-dashed border-gray-300 bg-white px-6 py-12 text-center">
              <BookmarkPlus className="mx-auto mb-3 h-9 w-9 text-gray-300" aria-hidden="true" />
              <p className="text-sm font-medium text-gray-700">Tu despacho aún no tiene plantillas de requerimientos.</p>
              <p className="mx-auto mt-1 max-w-xl text-sm leading-relaxed text-gray-500">
                Descarga el formato, llena tu lista estándar por tipo de auditoría e impórtala a un requerimiento (en «Agregar requerimientos › Importar de Excel»); luego
                guárdala como plantilla con «Guardar como plantilla». También puedes crear una en blanco aquí y escribir sus requerimientos.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button type="button" onClick={() => void downloadPbcImportTemplate().catch((e) => setNote({ tone: 'critical', text: errorText(e, 'No se pudo descargar el formato.') }))} className={BTN_SECONDARY}>
                  <FileSpreadsheet className="h-4 w-4" aria-hidden="true" /> Descargar formato
                </button>
                <Link href="/dashboard/pbc" className={BTN_SECONDARY}>Ir a los requerimientos</Link>
                {canEdit && <button type="button" onClick={() => setCreating(true)} className={BTN_PRIMARY}><Plus className="h-4 w-4" aria-hidden="true" /> Crear en blanco</button>}
              </div>
            </div>
          )}

          {templates.length > 0 && (
            <ul className="space-y-3">
              {templates.map((t) => {
                const busy = busyId === t.id;
                return (
                  <li key={t.id} className="rounded-xl border border-gray-200 bg-white p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link href={`/dashboard/admin/pbc-templates/${t.id}`} className="break-words text-sm font-semibold text-gray-900 hover:text-blue-700 hover:underline">{t.name}</Link>
                          <span className={`rounded-[3px] px-2 py-0.5 text-[11px] font-semibold ${t.active ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-600'}`}>
                            {t.active ? 'Activa' : 'Desactivada'}
                          </span>
                        </div>
                        {t.description && <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap break-words text-xs text-gray-500">{t.description}</p>}
                        <p className="mt-1.5 text-xs text-gray-600">
                          <span className="font-medium">Tipos:</span> {auditTypesLabel(t.auditTypes, typeLabel)}
                          {' · '}<span className="font-medium">Subtipos:</span> {t.subtypes.length === 0 ? 'cualquiera' : t.subtypes.join(', ')}
                        </p>
                        <p className="mt-0.5 text-xs text-gray-500">
                          {t.itemCount} {t.itemCount === 1 ? 'requerimiento' : 'requerimientos'} · actualizada {formatRelativeTime(t.updatedAt)}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Link href={`/dashboard/admin/pbc-templates/${t.id}`} className={BTN_SMALL}>
                          <Pencil className="h-3 w-3" aria-hidden="true" /> {canEdit ? 'Editar' : 'Ver'}
                        </Link>
                        <button
                          type="button" disabled={busy} className={BTN_SMALL}
                          onClick={() => void run(t.id, () => downloadPbcTemplateExport(t.id, t.name), 'Se descargó la plantilla en Excel.', 'No se pudo exportar la plantilla.')}
                        >
                          <Download className="h-3 w-3" aria-hidden="true" /> Exportar
                        </button>
                        {canEdit && (
                          <>
                            <button
                              type="button" disabled={busy} className={BTN_SMALL}
                              onClick={() => void run(t.id, () => duplicate.mutateAsync(t.id), `Se duplicó «${t.name}».`, 'No se pudo duplicar la plantilla.')}
                            >
                              <Copy className="h-3 w-3" aria-hidden="true" /> Duplicar
                            </button>
                            <button
                              type="button" disabled={busy} className={BTN_SMALL} aria-pressed={t.active}
                              onClick={() => void run(t.id, () => toggle.mutateAsync({ id: t.id, active: !t.active }), t.active ? `«${t.name}» quedó desactivada: ya no se ofrece al aplicar.` : `«${t.name}» quedó activa.`, 'No se pudo cambiar el estado.')}
                            >
                              {t.active ? 'Desactivar' : 'Activar'}
                            </button>
                            <button type="button" disabled={busy} onClick={() => setDeleting(t)} className={`${BTN_SMALL} text-red-700`}>
                              <Trash2 className="h-3 w-3" aria-hidden="true" /> Borrar
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <details className="rounded-xl border border-gray-100 bg-gray-50 px-4 py-2.5 text-xs text-gray-600">
            <summary className="cursor-pointer font-medium text-gray-700">¿Cómo funcionan las plantillas?</summary>
            <ul className="mt-2 space-y-1.5 pb-1 leading-relaxed">
              {PBC_TEMPLATES_HELP.body.map((line, i) => <li key={i}>{line}</li>)}
            </ul>
          </details>
        </div>
      </div>

      {creating && <NewTemplateDialog onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); router.push(`/dashboard/admin/pbc-templates/${id}`); }} />}
      {deleting && (
        <ConfirmDialog
          title="Borrar la plantilla" tone="danger" confirmLabel="Borrar plantilla" onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await remove.mutateAsync(deleting.id);
            setNote({ tone: 'success', text: `Se borró «${deleting.name}».` });
          }}
        >
          <p>Se borra «{deleting.name}» con sus {deleting.itemCount} {deleting.itemCount === 1 ? 'requerimiento' : 'requerimientos'}. No se puede recuperar.</p>
          <p>Los requerimientos que ya se crearon con ella no cambian: copiaron sus ítems.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
