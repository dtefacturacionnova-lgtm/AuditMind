'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { Modal, Field, INPUT_CLS, BTN_PRIMARY, BTN_SECONDARY } from '@/components/billing/ui';
import { useUpdatePbcItem, useUpdatePbcPackage, type UpdatePackageData } from '@/hooks/usePbcItems';
import { useCreatePbcTemplateFromPackage } from '@/hooks/usePbcTemplates';
import type { PbcItemView, PbcPackageDetail } from '@/hooks/usePbc';
import { errorText } from '@/lib/pbc/items';

type Scope = NonNullable<UpdatePackageData['dueDateScope']>;

const SCOPE_LABEL: Record<Scope, string> = {
  ITEMS_WITH_OLD_DATE: 'Solo a los requerimientos que tenían la fecha general anterior (recomendado)',
  ALL_OPEN_ITEMS: 'A todos los que no están aceptados ni marcados «no aplica»',
  PACKAGE_ONLY: 'Solo a la fecha general: cada requerimiento conserva la suya',
};

/** Editar los datos generales del paquete: título, instrucciones generales y fecha general (con a quiénes se la pasa). */
export function EditPackageDialog({ pkg, onClose, onSaved }: { pkg: PbcPackageDetail; onClose: () => void; onSaved: () => void }) {
  const update = useUpdatePbcPackage(pkg.id);
  const [title, setTitle] = useState(pkg.title);
  const [description, setDescription] = useState(pkg.description ?? '');
  const [dueDate, setDueDate] = useState(pkg.dueDate.slice(0, 10));
  const [scope, setScope] = useState<Scope>('ITEMS_WITH_OLD_DATE');
  const [error, setError] = useState<string | null>(null);

  const dateChanged = dueDate !== pkg.dueDate.slice(0, 10);
  const changed = title.trim() !== pkg.title || description !== (pkg.description ?? '') || dateChanged;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!changed || update.isPending) return;
    setError(null);
    const data: UpdatePackageData = {
      ...(title.trim() !== pkg.title ? { title: title.trim() } : {}),
      ...(description !== (pkg.description ?? '') ? { description } : {}),
      ...(dateChanged ? { dueDate, dueDateScope: scope } : {}),
    };
    try {
      await update.mutateAsync(data);
      onSaved();
      onClose();
    } catch (err) {
      setError(errorText(err, 'No se pudo guardar el cambio.'));
    }
  };

  return (
    <Modal title="Editar el requerimiento" onClose={update.isPending ? () => undefined : onClose}>
      <form onSubmit={(e) => void submit(e)} className="mt-3 space-y-4">
        <Field label="Título *" htmlFor="ep-title">
          <input id="ep-title" required maxLength={300} value={title} onChange={(e) => setTitle(e.target.value)} className={INPUT_CLS} />
        </Field>
        <Field label="Instrucciones generales" htmlFor="ep-desc">
          <textarea id="ep-desc" rows={3} maxLength={4000} value={description} onChange={(e) => setDescription(e.target.value)} className={`${INPUT_CLS} resize-none`} />
        </Field>
        <Field
          label="Fecha general *" htmlFor="ep-date"
          help="El enlace del cliente se extiende solo: sirve hasta 30 días después de la fecha más lejana."
        >
          <input id="ep-date" type="date" required value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={INPUT_CLS} />
        </Field>
        {dateChanged && (
          <Field label="¿A qué requerimientos se la pasas?" htmlFor="ep-scope">
            <select id="ep-scope" value={scope} onChange={(e) => setScope(e.target.value as Scope)} className={INPUT_CLS}>
              {(Object.keys(SCOPE_LABEL) as Scope[]).map((k) => <option key={k} value={k}>{SCOPE_LABEL[k]}</option>)}
            </select>
          </Field>
        )}
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={update.isPending} className={BTN_SECONDARY}>Cancelar</button>
          <button type="submit" disabled={!changed || update.isPending} className={BTN_PRIMARY}>
            {update.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Guardar
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** «Guardar como plantilla» (Gerente de Auditoría o más): copia los ítems del paquete a una plantilla nueva de la organización. */
export function SaveAsTemplateDialog({ pkg, onClose }: { pkg: PbcPackageDetail; onClose: () => void }) {
  const create = useCreatePbcTemplateFromPackage();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [savedName, setSavedName] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || create.isPending) return;
    setError(null);
    try {
      const res = await create.mutateAsync({ packageId: pkg.id, name: name.trim() });
      setSavedName(res.name);
    } catch (err) {
      setError(errorText(err, 'No se pudo guardar la plantilla.'));
    }
  };

  if (savedName) {
    return (
      <Modal title="Plantilla guardada" onClose={onClose}>
        <p className="mt-2 text-sm text-gray-700">
          Se guardó «{savedName}» con los {pkg.items.length} requerimientos de este paquete (sin fechas: solo el plazo respecto de la fecha general).
          Nace para cualquier tipo de auditoría; ajústala en <Link href="/dashboard/admin/pbc-templates" className="font-semibold text-blue-700 underline">Plantillas de requerimientos</Link>.
        </p>
        <div className="mt-5 flex justify-end"><button type="button" onClick={onClose} className={BTN_PRIMARY}>Entendido</button></div>
      </Modal>
    );
  }

  return (
    <Modal
      title="Guardar como plantilla" onClose={create.isPending ? () => undefined : onClose}
      subtitle="Copia los requerimientos de este paquete (título, descripción, sección, código, prioridad y plazo) para reutilizarlos en otros."
    >
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <Field label="Nombre de la plantilla *" htmlFor="st-name">
          <input id="st-name" required maxLength={150} value={name} onChange={(e) => setName(e.target.value)} className={INPUT_CLS} placeholder="ej. Auditoría financiera — lista inicial" />
        </Field>
        {pkg.items.length === 0 && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">Este paquete todavía no tiene requerimientos que guardar.</p>}
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={create.isPending} className={BTN_SECONDARY}>Cancelar</button>
          <button type="submit" disabled={!name.trim() || pkg.items.length === 0 || create.isPending} className={BTN_PRIMARY}>
            {create.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Guardar plantilla
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Cambiar la fecha límite de varios requerimientos: una petición por ítem (no hay ruta masiva). Si alguno falla, se dice cuántos y por qué. */
export function BulkDateDialog({
  packageId, items, onClose, onDone,
}: { packageId: string; items: PbcItemView[]; onClose: () => void; onDone: () => void }) {
  const update = useUpdatePbcItem(packageId);
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!date || busy) return;
    setBusy(true);
    setError(null);
    const failed: string[] = [];
    let firstError = '';
    for (const it of items) {
      try {
        await update.mutateAsync({ itemId: it.id, data: { dueDate: date } });
      } catch (err) {
        failed.push(it.title);
        if (!firstError) firstError = errorText(err, '');
      }
    }
    setBusy(false);
    if (failed.length === 0) { onDone(); onClose(); return; }
    setError(`No se pudo cambiar la fecha de ${failed.length} de ${items.length}${firstError ? `: ${firstError}` : '.'} Los demás sí se cambiaron.`);
  };

  return (
    <Modal
      title={items.length === 1 ? 'Cambiar la fecha límite' : `Cambiar la fecha límite de ${items.length} requerimientos`} onClose={busy ? () => undefined : onClose}
      subtitle="Un requerimiento vencido que reciba una fecha de hoy o futura vuelve a pendiente."
    >
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <Field label="Nueva fecha límite *" htmlFor="bd-date">
          <input id="bd-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} className={INPUT_CLS} />
        </Field>
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className={BTN_SECONDARY}>{error ? 'Cerrar' : 'Cancelar'}</button>
          <button type="submit" disabled={!date || busy} className={BTN_PRIMARY}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Cambiar fecha
          </button>
        </div>
      </form>
    </Modal>
  );
}
