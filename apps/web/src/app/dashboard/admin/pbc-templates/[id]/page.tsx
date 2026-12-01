'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { AlertTriangle, ArrowDown, ArrowUp, ChevronLeft, Copy, Download, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { Callout, Field, INPUT_CLS, BTN_PRIMARY, BTN_SECONDARY, BTN_SMALL } from '@/components/billing/ui';
import { ConfirmDialog } from '@/components/pbc/ConfirmDialog';
import { useUser } from '@/hooks/useUser';
import {
  downloadPbcTemplateExport, useDeletePbcTemplate, useDuplicatePbcTemplate, usePbcTemplate, useReplacePbcTemplateItems, useUpdatePbcTemplate,
} from '@/hooks/usePbcTemplates';
import type { PbcItemPriority } from '@/hooks/usePbc';
import { AUDIT_TYPES, AUDIT_SUBTYPES } from '@/lib/audit-types';
import { PBC_PRIORITY_CONFIG, PRIORITIES, errorText } from '@/lib/pbc/items';
import {
  TEMPLATE_LIMITS, moveRow, newRow, parseSubtypes, rowsChanged, rowsFromItems, rowsToPayload, subtypesToText, validateRows, type TemplateRow,
} from '@/lib/pbc/templates';

interface MetaState {
  name: string;
  description: string;
  auditTypes: string[];
  subtypesText: string;
  active: boolean;
}

/**
 * Editor de una plantilla de requerimientos: sus datos (nombre, tipos de auditoría, subtipos, activa) y su lista de ítems. «Guardar requerimientos» manda la
 * lista completa en una transacción: el orden de las filas es el de la plantilla. Gerente de Auditoría o más edita; el resto la ve sin poder cambiarla.
 * Todo texto es del equipo del despacho y se pinta como texto.
 */
export default function PbcTemplateEditorPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const router = useRouter();
  const { hasRole } = useUser();
  const canEdit = hasRole(['AUDIT_MANAGER']);
  const { data, isLoading, isError, error, refetch } = usePbcTemplate(id);
  const updateMeta = useUpdatePbcTemplate(id);
  const replaceItems = useReplacePbcTemplateItems(id);
  const duplicate = useDuplicatePbcTemplate();
  const remove = useDeletePbcTemplate();

  const [meta, setMeta] = useState<MetaState | null>(null);
  const [rows, setRows] = useState<TemplateRow[] | null>(null);
  const [baseline, setBaseline] = useState<TemplateRow[]>([]);
  const [note, setNote] = useState<{ tone: 'success' | 'critical'; text: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const loadedFor = useRef<string | null>(null);

  // Se carga una sola vez por plantilla: guardar los datos no pisa lo que se está escribiendo en la lista, y viceversa.
  useEffect(() => {
    if (!data || loadedFor.current === data.id) return;
    loadedFor.current = data.id;
    setMeta({ name: data.name, description: data.description ?? '', auditTypes: data.auditTypes, subtypesText: subtypesToText(data.subtypes), active: data.active });
    const initial = rowsFromItems(data.items);
    setRows(initial);
    setBaseline(initial);
  }, [data]);

  const itemsDirty = !!rows && rowsChanged(baseline, rows);
  const subtypes = meta ? parseSubtypes(meta.subtypesText) : { subtypes: [], error: null };
  const metaDirty = !!data && !!meta && (
    meta.name.trim() !== data.name || meta.description !== (data.description ?? '') || meta.active !== data.active
    || [...meta.auditTypes].sort().join() !== [...data.auditTypes].sort().join() || subtypes.subtypes.join('\u0001') !== data.subtypes.join('\u0001')
  );

  // Avisa si se intenta salir con cambios sin guardar (cerrar la pestaña o recargar).
  useEffect(() => {
    if (!itemsDirty && !metaDirty) return;
    const onUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [itemsDirty, metaDirty]);

  if (isLoading) {
    return (
      <div className="flex h-full flex-col">
        <Header breadcrumbs={[{ label: 'Plantillas de requerimientos', href: '/dashboard/admin/pbc-templates' }, { label: '…' }]} />
        <div className="flex-1 p-6" role="status" aria-label="Cargando la plantilla">
          <div className="mx-auto max-w-4xl animate-pulse space-y-4"><div className="h-40 rounded-xl bg-gray-100" /><div className="h-64 rounded-xl bg-gray-100" /></div>
        </div>
      </div>
    );
  }

  if (isError || !data || !meta || !rows) {
    return (
      <div className="flex h-full flex-col">
        <Header breadcrumbs={[{ label: 'Plantillas de requerimientos', href: '/dashboard/admin/pbc-templates' }, { label: 'No disponible' }]} />
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <AlertTriangle className="h-8 w-8 text-red-500" aria-hidden="true" />
          <p className="text-sm font-semibold text-gray-800">No se pudo cargar la plantilla</p>
          <p className="max-w-md text-xs text-gray-600">{errorText(error, 'Puede que no exista o que sea de otra organización.')}</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => void refetch()} className={BTN_SECONDARY}>Reintentar</button>
            <Link href="/dashboard/admin/pbc-templates" className={BTN_SECONDARY}><ChevronLeft className="h-4 w-4" aria-hidden="true" /> Volver</Link>
          </div>
        </div>
      </div>
    );
  }

  const errors = validateRows(rows);
  const canSaveItems = canEdit && itemsDirty && errors.size === 0 && !replaceItems.isPending;
  const patchRow = (key: string, p: Partial<TemplateRow>) => setRows((rs) => (rs ?? []).map((r) => (r.key === key ? { ...r, ...p } : r)));

  const saveMeta = async () => {
    if (!metaDirty || !meta.name.trim() || subtypes.error) return;
    setNote(null);
    try {
      await updateMeta.mutateAsync({
        name: meta.name.trim(),
        description: meta.description.trim() === '' ? null : meta.description,
        auditTypes: meta.auditTypes,
        subtypes: subtypes.subtypes,
        active: meta.active,
      });
      setNote({ tone: 'success', text: 'Se guardaron los datos de la plantilla.' });
    } catch (e) {
      setNote({ tone: 'critical', text: errorText(e, 'No se pudieron guardar los datos.') });
    }
  };

  const saveItems = async () => {
    if (!canSaveItems) return;
    setNote(null);
    try {
      const res = await replaceItems.mutateAsync(rowsToPayload(rows));
      const fresh = rowsFromItems(res.items);
      setRows(fresh);
      setBaseline(fresh);
      setNote({ tone: 'success', text: `Se guardaron los ${res.items.length} requerimientos de la plantilla.` });
    } catch (e) {
      setNote({ tone: 'critical', text: errorText(e, 'No se pudieron guardar los requerimientos.') });
    }
  };

  const toggleType = (value: string, on: boolean) =>
    setMeta((m) => (m ? { ...m, auditTypes: on ? [...m.auditTypes, value] : m.auditTypes.filter((t) => t !== value) } : m));
  const subtypeHints = [...new Set(meta.auditTypes.flatMap((t) => (AUDIT_SUBTYPES[t] ?? []).map((s) => s.label)))];

  return (
    <div className="flex h-full flex-col">
      <Header breadcrumbs={[{ label: 'Plantillas de requerimientos', href: '/dashboard/admin/pbc-templates' }, { label: data.name }]} />

      <div className="flex-1 overflow-auto p-6">
        <div className="mx-auto max-w-4xl space-y-5">
          {!canEdit && <Callout tone="info">Tu rol permite ver esta plantilla. Para editarla se necesita ser Gerente de Auditoría o superior.</Callout>}
          {note && <Callout tone={note.tone}>{note.text}</Callout>}

          <section className="space-y-4 rounded-xl border border-gray-200 bg-white p-5" aria-labelledby="pt-meta">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="pt-meta" className="text-base font-semibold text-gray-900">Datos de la plantilla</h2>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={BTN_SMALL} onClick={() => void downloadPbcTemplateExport(id, data.name).catch((e) => setNote({ tone: 'critical', text: errorText(e, 'No se pudo exportar.') }))}>
                  <Download className="h-3 w-3" aria-hidden="true" /> Exportar
                </button>
                {canEdit && (
                  <>
                    <button
                      type="button" className={BTN_SMALL} disabled={duplicate.isPending || itemsDirty || metaDirty}
                      title={itemsDirty || metaDirty ? 'Guarda los cambios antes de duplicar.' : undefined}
                      onClick={() => void duplicate.mutateAsync(id).then((c) => router.push(`/dashboard/admin/pbc-templates/${c.id}`)).catch((e) => setNote({ tone: 'critical', text: errorText(e, 'No se pudo duplicar.') }))}
                    >
                      <Copy className="h-3 w-3" aria-hidden="true" /> Duplicar
                    </button>
                    <button type="button" className={`${BTN_SMALL} text-red-700`} onClick={() => setDeleting(true)}><Trash2 className="h-3 w-3" aria-hidden="true" /> Borrar</button>
                  </>
                )}
              </div>
            </div>

            <Field label="Nombre *" htmlFor="pt-name">
              <input id="pt-name" required maxLength={TEMPLATE_LIMITS.name} disabled={!canEdit} value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} className={INPUT_CLS} />
            </Field>
            <Field label="Descripción" htmlFor="pt-desc">
              <textarea id="pt-desc" rows={2} maxLength={TEMPLATE_LIMITS.description} disabled={!canEdit} value={meta.description} onChange={(e) => setMeta({ ...meta, description: e.target.value })} className={`${INPUT_CLS} resize-none`} />
            </Field>

            <fieldset>
              <legend className="text-sm font-semibold text-gray-800">Tipos de auditoría</legend>
              <p className="mb-2 text-xs text-gray-600">Sin marcar ninguno, la plantilla sirve para cualquier tipo de auditoría. Las que calzan con la auditoría salen primero al aplicarlas.</p>
              <div className="grid max-h-56 gap-1 overflow-y-auto rounded-lg border border-gray-200 p-2 sm:grid-cols-2">
                {AUDIT_TYPES.map((t) => (
                  <label key={t.value} className="flex items-start gap-2 rounded px-2 py-1 text-xs text-gray-800 hover:bg-gray-50">
                    <input type="checkbox" disabled={!canEdit} checked={meta.auditTypes.includes(t.value)} onChange={(e) => toggleType(t.value, e.target.checked)} className="mt-0.5" />
                    <span>{t.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <Field
              label="Subtipos" htmlFor="pt-subtypes" error={subtypes.error ?? undefined}
              help={`Sepáralos con comas; vacío = cualquier subtipo.${subtypeHints.length > 0 ? ` Los de los tipos elegidos son, por ejemplo: ${subtypeHints.slice(0, 8).join(', ')}.` : ''}`}
            >
              <input id="pt-subtypes" disabled={!canEdit} value={meta.subtypesText} onChange={(e) => setMeta({ ...meta, subtypesText: e.target.value })} className={INPUT_CLS} aria-invalid={!!subtypes.error} />
            </Field>

            <label className="flex items-start gap-2 text-sm text-gray-800">
              <input type="checkbox" disabled={!canEdit} checked={meta.active} onChange={(e) => setMeta({ ...meta, active: e.target.checked })} className="mt-0.5" />
              <span>Activa<span className="block text-xs text-gray-500">Una plantilla desactivada no se ofrece al crear ni al aplicar a un requerimiento.</span></span>
            </label>

            {canEdit && (
              <div className="flex justify-end">
                <button type="button" onClick={() => void saveMeta()} disabled={!metaDirty || !meta.name.trim() || !!subtypes.error || updateMeta.isPending} className={BTN_PRIMARY}>
                  {updateMeta.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />} Guardar datos
                </button>
              </div>
            )}
          </section>

          <section className="space-y-3" aria-labelledby="pt-items">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 id="pt-items" className="text-base font-semibold text-gray-900">Requerimientos ({rows.length})</h2>
                <p className="text-xs text-gray-600">El orden de esta lista es el de la plantilla. El plazo es en días respecto de la fecha general del requerimiento (negativo = antes; vacío = esa misma fecha).</p>
              </div>
              {canEdit && (
                <div className="flex items-center gap-2">
                  {itemsDirty && <span className="text-xs font-medium text-amber-700">Cambios sin guardar</span>}
                  <button type="button" onClick={() => setRows([...rows, newRow()])} disabled={rows.length >= TEMPLATE_LIMITS.maxItems} className={BTN_SECONDARY}>
                    <Plus className="h-4 w-4" aria-hidden="true" /> Agregar fila
                  </button>
                  <button type="button" onClick={() => void saveItems()} disabled={!canSaveItems} className={BTN_PRIMARY} title={errors.size > 0 ? 'Corrige las filas marcadas.' : undefined}>
                    {replaceItems.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />} Guardar requerimientos
                  </button>
                </div>
              )}
            </div>

            {rows.length === 0 ? (
              <div className="rounded-xl border border-dashed border-gray-300 bg-white px-6 py-10 text-center text-sm text-gray-500">
                Esta plantilla todavía no tiene requerimientos.{canEdit ? ' Agrega la primera fila.' : ''}
              </div>
            ) : (
              <ol className="space-y-3">
                {rows.map((r, idx) => {
                  const rowErrs = errors.get(r.key);
                  return (
                    <li key={r.key} className={`rounded-xl border bg-white p-3 ${rowErrs ? 'border-red-300' : 'border-gray-200'}`}>
                      <div className="mb-2 flex items-center justify-between">
                        <span className="font-mono text-xs text-gray-500">#{idx + 1}</span>
                        {canEdit && (
                          <div className="flex items-center gap-0.5">
                            <button type="button" disabled={idx === 0} onClick={() => setRows(moveRow(rows, r.key, -1))} aria-label={`Subir el requerimiento ${idx + 1}`} className="rounded p-1 text-gray-500 hover:bg-gray-100 disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" aria-hidden="true" /></button>
                            <button type="button" disabled={idx === rows.length - 1} onClick={() => setRows(moveRow(rows, r.key, 1))} aria-label={`Bajar el requerimiento ${idx + 1}`} className="rounded p-1 text-gray-500 hover:bg-gray-100 disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" aria-hidden="true" /></button>
                            <button type="button" onClick={() => setRows(rows.filter((x) => x.key !== r.key))} aria-label={`Quitar el requerimiento ${idx + 1}`} className="rounded p-1 text-gray-500 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /></button>
                          </div>
                        )}
                      </div>
                      <div className="grid grid-cols-12 gap-2">
                        <div className="col-span-4 sm:col-span-2">
                          <label htmlFor={`r-code-${r.key}`} className="mb-0.5 block text-[11px] font-medium text-gray-600">Código</label>
                          <input id={`r-code-${r.key}`} disabled={!canEdit} maxLength={TEMPLATE_LIMITS.code} value={r.code} onChange={(e) => patchRow(r.key, { code: e.target.value })} className={INPUT_CLS} />
                        </div>
                        <div className="col-span-8 sm:col-span-4">
                          <label htmlFor={`r-section-${r.key}`} className="mb-0.5 block text-[11px] font-medium text-gray-600">Sección</label>
                          <input id={`r-section-${r.key}`} disabled={!canEdit} maxLength={TEMPLATE_LIMITS.section} value={r.section} onChange={(e) => patchRow(r.key, { section: e.target.value })} className={INPUT_CLS} />
                        </div>
                        <div className="col-span-12 sm:col-span-6">
                          <label htmlFor={`r-title-${r.key}`} className="mb-0.5 block text-[11px] font-medium text-gray-600">Título *</label>
                          <input id={`r-title-${r.key}`} disabled={!canEdit} maxLength={TEMPLATE_LIMITS.title} value={r.title} onChange={(e) => patchRow(r.key, { title: e.target.value })} className={INPUT_CLS} aria-invalid={!!rowErrs} />
                        </div>
                        <div className="col-span-6 sm:col-span-3">
                          <label htmlFor={`r-prio-${r.key}`} className="mb-0.5 block text-[11px] font-medium text-gray-600">Prioridad</label>
                          <select id={`r-prio-${r.key}`} disabled={!canEdit} value={r.priority} onChange={(e) => patchRow(r.key, { priority: e.target.value as PbcItemPriority })} className={INPUT_CLS}>
                            {PRIORITIES.map((p) => <option key={p} value={p}>{PBC_PRIORITY_CONFIG[p].label}</option>)}
                          </select>
                        </div>
                        <div className="col-span-6 sm:col-span-3">
                          <label htmlFor={`r-off-${r.key}`} className="mb-0.5 block text-[11px] font-medium text-gray-600">Plazo (días)</label>
                          <input id={`r-off-${r.key}`} disabled={!canEdit} inputMode="numeric" placeholder="fecha general" value={r.dueOffsetDays} onChange={(e) => patchRow(r.key, { dueOffsetDays: e.target.value })} className={INPUT_CLS} />
                        </div>
                        <div className="col-span-12 sm:col-span-6">
                          <label htmlFor={`r-desc-${r.key}`} className="mb-0.5 block text-[11px] font-medium text-gray-600">Descripción</label>
                          <textarea id={`r-desc-${r.key}`} rows={2} disabled={!canEdit} maxLength={TEMPLATE_LIMITS.itemDescription} value={r.description} onChange={(e) => patchRow(r.key, { description: e.target.value })} className={`${INPUT_CLS} resize-none`} />
                        </div>
                      </div>
                      {rowErrs && (
                        <ul role="alert" className="mt-2 space-y-0.5 text-xs text-red-700">{rowErrs.map((m, i) => <li key={i}>{m}</li>)}</ul>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}

            {canEdit && rows.length >= TEMPLATE_LIMITS.maxItems && <p className="text-xs text-amber-800">Una plantilla admite hasta {TEMPLATE_LIMITS.maxItems} requerimientos.</p>}
          </section>
        </div>
      </div>

      {deleting && (
        <ConfirmDialog
          title="Borrar la plantilla" tone="danger" confirmLabel="Borrar plantilla" onClose={() => setDeleting(false)}
          onConfirm={async () => {
            await remove.mutateAsync(id);
            router.push('/dashboard/admin/pbc-templates');
          }}
        >
          <p>Se borra «{data.name}» con sus {data.items.length} requerimientos. No se puede recuperar.</p>
          <p>Los requerimientos que ya se crearon con ella no cambian: copiaron sus ítems.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
