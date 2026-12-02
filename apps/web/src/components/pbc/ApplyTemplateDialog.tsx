'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { Modal, BTN_PRIMARY, BTN_SECONDARY } from '@/components/billing/ui';
import { useAudit } from '@/hooks/useAudits';
import { useApplyPbcTemplate } from '@/hooks/usePbcItems';
import { usePbcTemplates, type PbcTemplateSummary } from '@/hooks/usePbcTemplates';
import { errorText } from '@/lib/pbc/items';
import { MATCH_LABEL, type TemplateMatch } from '@/lib/pbc/templates';
import { cn } from '@/lib/utils';

const ORDER: TemplateMatch[] = ['exact', 'type', 'generic', 'other'];

/**
 * Copia al paquete los ítems de una plantilla de la organización. Las que calzan con el tipo y subtipo de la auditoría salen primero (el servidor ya las
 * ordena así). Es una COPIA: editar la plantilla después no cambia lo ya agregado. Los vencimientos salen de la fecha general más el plazo de cada ítem.
 */
export function ApplyTemplateDialog({
  packageId, auditId, remainingCapacity, onClose, onApplied,
}: {
  packageId: string;
  auditId: string;
  remainingCapacity: number;
  onClose: () => void;
  onApplied: (created: number) => void;
}) {
  const audit = useAudit(auditId);
  const templates = usePbcTemplates({ auditType: audit.data?.type, subtype: audit.data?.subtype }, !!audit.data || audit.isError);
  const apply = useApplyPbcTemplate(packageId);
  const [chosen, setChosen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const groups = useMemo(() => {
    const by = new Map<TemplateMatch, PbcTemplateSummary[]>();
    for (const t of templates.data ?? []) by.set(t.matches, [...(by.get(t.matches) ?? []), t]);
    return ORDER.filter((m) => by.has(m)).map((m) => ({ match: m, list: by.get(m) ?? [] }));
  }, [templates.data]);

  const selected = (templates.data ?? []).find((t) => t.id === chosen) ?? null;
  const tooMany = !!selected && selected.itemCount > remainingCapacity;
  const empty = !!selected && selected.itemCount === 0;
  const canSubmit = !!selected && !tooMany && !empty && !apply.isPending;

  const submit = async () => {
    if (!selected || !canSubmit) return;
    setError(null);
    try {
      const res = await apply.mutateAsync(selected.id);
      onApplied(res.created);
      onClose();
    } catch (err) {
      setError(errorText(err, 'No se pudo aplicar la plantilla.'));
    }
  };

  return (
    <Modal
      title="Aplicar una plantilla" size="lg" onClose={apply.isPending ? () => undefined : onClose}
      subtitle="Se copian sus requerimientos al paquete. Cambiar la plantilla después no modifica lo que ya agregaste."
    >
      {(templates.isLoading || audit.isLoading) && (
        <p className="flex items-center gap-2 py-6 text-sm text-gray-500" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Cargando plantillas…</p>
      )}
      {templates.isError && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {errorText(templates.error, 'No se pudieron cargar las plantillas.')}{' '}
          <button type="button" onClick={() => void templates.refetch()} className="font-semibold underline">Reintentar</button>
        </p>
      )}

      {templates.data && templates.data.length === 0 && (
        <div className="rounded-xl border border-dashed border-gray-300 px-4 py-6 text-center text-sm text-gray-600">
          <p>Tu despacho todavía no tiene plantillas activas.</p>
          <p className="mt-1">
            Cárgalas en <Link href="/dashboard/admin/pbc-templates" className="font-semibold text-blue-700 underline">Plantillas de requerimientos</Link>
            , o importa tu lista en Excel a este paquete.
          </p>
        </div>
      )}

      {groups.length > 0 && (
        <div className="max-h-[50vh] space-y-4 overflow-y-auto pr-1">
          {groups.map((g) => (
            <fieldset key={g.match}>
              <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-600">{MATCH_LABEL[g.match]}</legend>
              <div className="space-y-1.5">
                {g.list.map((t) => (
                  <label
                    key={t.id}
                    className={cn(
                      'flex cursor-pointer items-start gap-3 rounded-lg border px-3.5 py-2.5 transition-colors',
                      chosen === t.id ? 'border-blue-300 bg-blue-50/60' : 'border-gray-200 bg-white hover:bg-gray-50',
                    )}
                  >
                    <input type="radio" name="pbc-template" checked={chosen === t.id} onChange={() => setChosen(t.id)} className="mt-1" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-gray-900">{t.name}</span>
                      <span className="block text-xs text-gray-600">{t.itemCount} {t.itemCount === 1 ? 'requerimiento' : 'requerimientos'}</span>
                      {t.description && <span className="mt-0.5 block line-clamp-2 whitespace-pre-wrap text-xs text-gray-500">{t.description}</span>}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
      )}

      {tooMany && <p role="alert" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">Esta plantilla trae {selected?.itemCount} y en el paquete caben {remainingCapacity} más (máximo 300).</p>}
      {empty && <p role="alert" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">Esta plantilla no tiene requerimientos todavía.</p>}
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}

      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={onClose} disabled={apply.isPending} className={BTN_SECONDARY}>Cancelar</button>
        <button type="button" onClick={() => void submit()} disabled={!canSubmit} className={BTN_PRIMARY}>
          {apply.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {selected && !tooMany && !empty ? `Agregar ${selected.itemCount} ${selected.itemCount === 1 ? 'requerimiento' : 'requerimientos'}` : 'Aplicar plantilla'}
        </button>
      </div>
    </Modal>
  );
}
