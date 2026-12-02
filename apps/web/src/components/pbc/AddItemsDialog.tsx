'use client';

import { useState } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { Modal, Field, INPUT_CLS, BTN_PRIMARY, BTN_SECONDARY, BTN_SMALL } from '@/components/billing/ui';
import { useAddPbcItems } from '@/hooks/usePbcItems';
import type { PbcItemInput, PbcItemPriority } from '@/hooks/usePbc';
import { PBC_PRIORITY_CONFIG, PRIORITIES, errorText } from '@/lib/pbc/items';

interface Row {
  key: number;
  title: string;
  code: string;
  section: string;
  description: string;
  priority: PbcItemPriority;
  dueDate: string;
}

const blank = (key: number): Row => ({ key, title: '', code: '', section: '', description: '', priority: 'MEDIUM', dueDate: '' });
const isEmpty = (r: Row) => !r.title.trim() && !r.code.trim() && !r.section.trim() && !r.description.trim() && !r.dueDate;

/** Filas con algo escrito → ítems para la API (campos vacíos no se mandan; sin fecha = la general del paquete). */
function rowsToItems(rows: readonly Row[]): PbcItemInput[] {
  return rows.filter((r) => !isEmpty(r)).map((r) => ({
    title: r.title.trim(),
    ...(r.description.trim() ? { description: r.description.trim() } : {}),
    ...(r.section.trim() ? { section: r.section.trim() } : {}),
    ...(r.code.trim() ? { code: r.code.trim() } : {}),
    priority: r.priority,
    ...(r.dueDate ? { dueDate: r.dueDate } : {}),
  }));
}

/** Alta manual de varios requerimientos a la vez. El servidor vuelve a limpiar y validar cada texto. */
export function AddItemsDialog({
  packageId, packageDueLabel, remainingCapacity, onClose, onAdded,
}: {
  packageId: string;
  /** Fecha general del paquete ya formateada: es la que se usa cuando una fila no trae fecha. */
  packageDueLabel: string;
  remainingCapacity: number;
  onClose: () => void;
  onAdded: (created: number) => void;
}) {
  const add = useAddPbcItems(packageId);
  const [rows, setRows] = useState<Row[]>([blank(1)]);
  const [nextKey, setNextKey] = useState(2);
  const [error, setError] = useState<string | null>(null);

  const filled = rows.filter((r) => !isEmpty(r));
  const missingTitle = filled.some((r) => !r.title.trim());
  const over = filled.length > remainingCapacity;
  const canSubmit = filled.length > 0 && !missingTitle && !over && !add.isPending;

  const patch = (key: number, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setError(null);
    try {
      const res = await add.mutateAsync({ items: rowsToItems(rows), origin: 'MANUAL' });
      onAdded(res.created);
      onClose();
    } catch (err) {
      setError(errorText(err, 'No se pudieron agregar los requerimientos.'));
    }
  };

  return (
    <Modal
      title="Agregar requerimientos" size="lg" onClose={add.isPending ? () => undefined : onClose}
      subtitle={`Escribe uno o varios. Los que no lleven fecha usan la fecha general del paquete (${packageDueLabel}). Caben ${remainingCapacity} más en este paquete.`}
    >
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <div className="max-h-[55vh] space-y-3 overflow-y-auto pr-1">
          {rows.map((r, idx) => (
            <fieldset key={r.key} className="space-y-3 rounded-xl border border-gray-200 bg-gray-50 p-3">
              <legend className="px-1 text-xs font-semibold text-gray-600">Requerimiento {idx + 1}</legend>
              <Field label="Título *" htmlFor={`add-title-${r.key}`}>
                <input id={`add-title-${r.key}`} maxLength={300} value={r.title} onChange={(e) => patch(r.key, { title: e.target.value })} className={INPUT_CLS} placeholder="ej. Estados financieros auditados 2025" />
              </Field>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Field label="Código" htmlFor={`add-code-${r.key}`}>
                  <input id={`add-code-${r.key}`} maxLength={20} value={r.code} onChange={(e) => patch(r.key, { code: e.target.value })} className={INPUT_CLS} />
                </Field>
                <Field label="Sección" htmlFor={`add-section-${r.key}`}>
                  <input id={`add-section-${r.key}`} maxLength={120} value={r.section} onChange={(e) => patch(r.key, { section: e.target.value })} className={INPUT_CLS} />
                </Field>
                <Field label="Prioridad" htmlFor={`add-prio-${r.key}`}>
                  <select id={`add-prio-${r.key}`} value={r.priority} onChange={(e) => patch(r.key, { priority: e.target.value as PbcItemPriority })} className={INPUT_CLS}>
                    {PRIORITIES.map((p) => <option key={p} value={p}>{PBC_PRIORITY_CONFIG[p].label}</option>)}
                  </select>
                </Field>
                <Field label="Fecha límite" htmlFor={`add-date-${r.key}`}>
                  <input id={`add-date-${r.key}`} type="date" value={r.dueDate} onChange={(e) => patch(r.key, { dueDate: e.target.value })} className={INPUT_CLS} />
                </Field>
              </div>
              <Field label="Detalle de lo que se pide" htmlFor={`add-desc-${r.key}`}>
                <textarea id={`add-desc-${r.key}`} rows={2} maxLength={4000} value={r.description} onChange={(e) => patch(r.key, { description: e.target.value })} className={`${INPUT_CLS} resize-none`} />
              </Field>
              {rows.length > 1 && (
                <div className="flex justify-end">
                  <button type="button" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-red-600">
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Quitar esta fila
                  </button>
                </div>
              )}
            </fieldset>
          ))}
        </div>

        <button type="button" onClick={() => { setRows((rs) => [...rs, blank(nextKey)]); setNextKey((k) => k + 1); }} className={BTN_SMALL}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Otra fila
        </button>

        {missingTitle && <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">Hay filas con datos pero sin título: escríbelo o quita la fila.</p>}
        {over && <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">Escribiste {filled.length} y en este paquete caben {remainingCapacity} más (máximo 300 por paquete).</p>}
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={add.isPending} className={BTN_SECONDARY}>Cancelar</button>
          <button type="submit" disabled={!canSubmit} className={BTN_PRIMARY}>
            {add.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Agregar {filled.length > 0 ? filled.length : ''} {filled.length === 1 ? 'requerimiento' : 'requerimientos'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
