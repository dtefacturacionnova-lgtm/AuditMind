'use client';
import { useState } from 'react';
import { Plus, Pencil, Trash2, Loader2, Power } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  useJobPositions, useCreateJobPosition, useUpdateJobPosition, useDeleteJobPosition,
  useCostCenters, useCreateCostCenter, useUpdateCostCenter, useDeleteCostCenter,
  type JobPositionConfig, type CostCenterConfig,
} from '@/hooks/useCatalogs';

/**
 * Cargos y centros de costo (catálogos de la organización). Solo etiquetan y agrupan: no cambian ninguna fórmula de costeo.
 * Un elemento en uso no se borra (el servidor responde 409): se desactiva y deja de ofrecerse, pero el histórico lo conserva.
 */

type Kind = 'job-position' | 'cost-center';
type Item = JobPositionConfig | CostCenterConfig;

const COPY: Record<Kind, { title: string; subtitle: string; add: string; modalNew: string; modalEdit: string; empty: string; nameHint: string }> = {
  'job-position': {
    title: 'Cargos',
    subtitle: 'Se asignan a cada persona y a su perfil de costeo anual. Cámbialos a la medida de tu firma.',
    add: 'Agregar cargo',
    modalNew: 'Nuevo cargo',
    modalEdit: 'Editar cargo',
    empty: 'No hay cargos configurados',
    nameHint: 'Ej.: Supervisor(a) de Auditoría',
  },
  'cost-center': {
    title: 'Centros de costo',
    subtitle: 'Sin centro de costo los reportes de horas y costos no se pueden clasificar por línea de servicio.',
    add: 'Agregar centro',
    modalNew: 'Nuevo centro de costo',
    modalEdit: 'Editar centro de costo',
    empty: 'No hay centros de costo configurados',
    nameHint: 'Ej.: Auditoría Externa',
  },
};

interface FormData { code: string; name: string; sortOrder: number }

function StaffModal({
  kind, initial, onClose, onSave, isPending, error,
}: {
  kind: Kind;
  initial?: Item;
  onClose: () => void;
  onSave: (data: FormData) => void;
  isPending: boolean;
  error: string;
}) {
  const withCode = kind === 'cost-center';
  const [form, setForm] = useState<FormData>({
    code: initial && 'code' in initial ? initial.code : '',
    name: initial?.name ?? '',
    sortOrder: initial?.sortOrder ?? 0,
  });
  const copy = COPY[kind];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md">
        <div className="px-6 py-5 border-b">
          <h3 className="text-base font-semibold text-gray-900">{initial ? copy.modalEdit : copy.modalNew}</h3>
        </div>
        <div className="px-6 py-5 space-y-4">
          {withCode && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Código *</label>
              <input
                className="w-full border rounded-lg px-3 py-2 text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={form.code}
                maxLength={20}
                onChange={e => setForm(f => ({ ...f, code: e.target.value.toUpperCase().replace(/\s/g, '-') }))}
                placeholder="AUD-EXT"
              />
              <p className="mt-1 text-[11px] text-gray-400">Corto y estable: letras, números, punto, guion y guion bajo.</p>
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Nombre *</label>
            <input
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={form.name}
              maxLength={80}
              onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
              placeholder={copy.nameHint}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Orden de aparición</label>
            <input
              type="number" min={0}
              className="w-24 border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={form.sortOrder}
              onChange={e => setForm(f => ({ ...f, sortOrder: Math.max(0, Math.trunc(Number(e.target.value) || 0)) }))}
            />
          </div>
          {error && <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
        </div>
        <div className="px-6 py-4 border-t flex gap-2 justify-end">
          <button onClick={onClose} disabled={isPending} className="px-4 py-2 text-sm rounded-lg border hover:bg-gray-50 transition-colors">Cancelar</button>
          <button
            onClick={() => onSave(form)}
            disabled={form.name.trim().length < 2 || (withCode && !form.code.trim()) || isPending}
            className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2 transition-colors"
          >
            {isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {isPending ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function StaffCatalogPanel({ kind }: { kind: Kind }) {
  const copy = COPY[kind];
  const isCenter = kind === 'cost-center';

  const positions = useJobPositions(true);
  const centers = useCostCenters(true);
  const query = isCenter ? centers : positions;
  const items: Item[] = (query.data ?? []) as Item[];

  const createPos = useCreateJobPosition();
  const updatePos = useUpdateJobPosition();
  const deletePos = useDeleteJobPosition();
  const createCen = useCreateCostCenter();
  const updateCen = useUpdateCostCenter();
  const deleteCen = useDeleteCostCenter();

  const [modal, setModal] = useState<{ mode: 'create' } | { mode: 'edit'; item: Item } | null>(null);
  const [error, setError] = useState('');
  const [rowError, setRowError] = useState('');

  const savePending = isCenter ? createCen.isPending || updateCen.isPending : createPos.isPending || updatePos.isPending;
  const deletePending = isCenter ? deleteCen.isPending : deletePos.isPending;
  const msg = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

  function save(data: FormData) {
    setError('');
    const onError = (e: unknown) => setError(msg(e, 'No se pudo guardar'));
    const onSuccess = () => setModal(null);
    if (!modal) return;
    if (isCenter) {
      const body = { code: data.code.trim(), name: data.name.trim(), sortOrder: data.sortOrder };
      if (modal.mode === 'create') createCen.mutate(body, { onSuccess, onError });
      else updateCen.mutate({ id: modal.item.id, data: body }, { onSuccess, onError });
    } else {
      const body = { name: data.name.trim(), sortOrder: data.sortOrder };
      if (modal.mode === 'create') createPos.mutate(body, { onSuccess, onError });
      else updatePos.mutate({ id: modal.item.id, data: body }, { onSuccess, onError });
    }
  }

  function toggleActive(item: Item) {
    setRowError('');
    const onError = (e: unknown) => setRowError(msg(e, 'No se pudo cambiar el estado'));
    if (isCenter) updateCen.mutate({ id: item.id, data: { active: !item.active } }, { onError });
    else updatePos.mutate({ id: item.id, data: { active: !item.active } }, { onError });
  }

  function remove(item: Item) {
    if (!confirm(`¿Eliminar "${item.name}"? Si ya está en uso el sistema no lo borra: en ese caso desactívalo.`)) return;
    setRowError('');
    const onError = (e: unknown) => setRowError(msg(e, 'No se pudo eliminar'));
    if (isCenter) deleteCen.mutate(item.id, { onError });
    else deletePos.mutate(item.id, { onError });
  }

  return (
    <div>
      <div className="flex justify-between items-center mb-4 gap-3">
        <div>
          <h2 className="text-base font-semibold text-gray-800">{copy.title}</h2>
          <p className="text-xs text-gray-500 mt-0.5">{copy.subtitle}</p>
        </div>
        <button
          onClick={() => { setError(''); setModal({ mode: 'create' }); }}
          className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 transition-colors shrink-0"
        >
          <Plus className="w-4 h-4" /> {copy.add}
        </button>
      </div>

      {rowError && <p className="mb-3 text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{rowError}</p>}

      {query.isLoading ? (
        <div className="flex items-center justify-center py-12 gap-2 text-gray-400"><Loader2 className="w-5 h-5 animate-spin" /> Cargando…</div>
      ) : (
        <div className="bg-white rounded-xl border divide-y">
          {items.map(item => {
            const used = item._count?.users ?? 0;
            return (
              <div key={item.id} className={cn('flex items-center gap-4 px-4 py-3 hover:bg-gray-50 transition-colors', !item.active && 'opacity-60')}>
                {'code' in item && <span className="font-mono text-xs font-bold text-gray-500 bg-gray-100 px-2 py-0.5 rounded w-24 text-center shrink-0 truncate" title={item.code}>{item.code}</span>}
                <span className="text-sm text-gray-800 flex-1 min-w-0 truncate">{item.name}</span>
                <span className="text-xs text-gray-400 shrink-0">{used} {used === 1 ? 'persona' : 'personas'}</span>
                {!item.active && <span className="px-2 py-0.5 rounded-[3px] text-xs font-medium bg-gray-100 text-gray-500 shrink-0">Desactivado</span>}
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => { setError(''); setModal({ mode: 'edit', item }); }}
                    className="p-1.5 rounded-lg hover:bg-blue-50 text-gray-400 hover:text-blue-600 transition-colors" title="Editar"
                  ><Pencil className="w-4 h-4" /></button>
                  <button
                    onClick={() => toggleActive(item)}
                    className="p-1.5 rounded-lg hover:bg-amber-50 text-gray-400 hover:text-amber-600 transition-colors"
                    title={item.active ? 'Desactivar (deja de ofrecerse)' : 'Activar'}
                  ><Power className="w-4 h-4" /></button>
                  <button
                    onClick={() => remove(item)} disabled={deletePending}
                    className="p-1.5 rounded-lg hover:bg-red-50 text-gray-400 hover:text-red-600 disabled:opacity-40 transition-colors" title="Eliminar"
                  ><Trash2 className="w-4 h-4" /></button>
                </div>
              </div>
            );
          })}
          {items.length === 0 && <div className="text-center py-10 text-gray-400 text-sm">{copy.empty}</div>}
        </div>
      )}

      {modal && (
        <StaffModal
          kind={kind}
          initial={modal.mode === 'edit' ? modal.item : undefined}
          onClose={() => setModal(null)}
          onSave={save}
          isPending={savePending}
          error={error}
        />
      )}
    </div>
  );
}
