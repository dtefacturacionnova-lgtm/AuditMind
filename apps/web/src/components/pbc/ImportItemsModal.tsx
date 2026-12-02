'use client';

import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2, XCircle } from 'lucide-react';
import { Modal, BTN_PRIMARY, BTN_SECONDARY, Callout } from '@/components/billing/ui';
import { downloadPbcImportTemplate, useAddPbcItems, usePreviewPbcImport } from '@/hooks/usePbcItems';
import type { PbcImportPreview } from '@/hooks/usePbc';
import { PBC_PRIORITY_CONFIG, defaultSelection, errorText, importFileProblem, importableItems } from '@/lib/pbc/items';
import { cn, formatDateUTC } from '@/lib/utils';

/**
 * Importar la lista de requerimientos desde un Excel (.xlsx) en dos pasos: 1) subir el archivo y ver la VISTA PREVIA (el servidor lo revisa de verdad:
 * tipo real, macros, antivirus, filas y fechas; no guarda nada), 2) confirmar las filas válidas. Al confirmar, el servidor vuelve a validar todo.
 * Lo que trae el Excel (títulos, descripciones, mensajes de error por fila) es texto de terceros: se pinta como texto.
 */
export function ImportItemsModal({
  packageId, onClose, onImported,
}: {
  packageId: string;
  onClose: () => void;
  onImported: (created: number) => void;
}) {
  const preview = usePreviewPbcImport(packageId);
  const add = useAddPbcItems(packageId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [data, setData] = useState<PbcImportPreview | null>(null);
  const [fileName, setFileName] = useState('');
  const [localProblem, setLocalProblem] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [formatError, setFormatError] = useState<string | null>(null);

  const capacity = data?.summary.remainingCapacity ?? 0;
  const toSend = useMemo(() => (data ? importableItems(data, selected, capacity) : []), [data, selected, capacity]);
  const overCapacity = !!data && selected.size > capacity;
  const busy = preview.isPending || add.isPending;

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setData(null);
    setFileName(file.name);
    const problem = importFileProblem(file);
    setLocalProblem(problem);
    if (problem) return;
    try {
      const res = await preview.mutateAsync(file);
      setData(res);
      setSelected(defaultSelection(res));
    } catch (err) {
      setError(errorText(err, 'No se pudo revisar el archivo.'));
    }
  };

  const toggle = (row: number) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(row)) n.delete(row); else n.add(row);
    return n;
  });

  const confirm = async () => {
    if (toSend.length === 0 || busy) return;
    setError(null);
    try {
      const res = await add.mutateAsync({ items: toSend, origin: 'IMPORT' });
      onImported(res.created);
      onClose();
    } catch (err) {
      setError(errorText(err, 'No se pudieron importar los requerimientos.'));
    }
  };

  const downloadFormat = async () => {
    setFormatError(null);
    try { await downloadPbcImportTemplate(); } catch (e) { setFormatError(errorText(e, 'No se pudo descargar el formato.')); }
  };

  return (
    <Modal
      title="Importar requerimientos desde Excel" size="lg" onClose={busy ? () => undefined : onClose}
      subtitle="Sube tu lista en un Excel (.xlsx, hasta 2 MB, sin macros). Antes de agregar nada verás qué se entendió de cada fila."
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={inputRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only"
            id="import-file" aria-label="Elegir archivo de Excel"
            onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ''; }}
          />
          <button type="button" onClick={() => inputRef.current?.click()} disabled={busy} className={BTN_PRIMARY}>
            {preview.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />}
            {preview.isPending ? 'Revisando el archivo…' : data ? 'Elegir otro archivo' : 'Elegir archivo'}
          </button>
          <button type="button" onClick={() => void downloadFormat()} className={BTN_SECONDARY}>
            <Download className="h-4 w-4" aria-hidden="true" /> Descargar el formato
          </button>
          {fileName && <span className="min-w-0 truncate text-xs text-gray-600" title={fileName}>{fileName}</span>}
        </div>
        {formatError && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{formatError}</p>}

        {!data && !preview.isPending && !localProblem && !error && (
          <p className="rounded-lg bg-gray-50 px-3 py-2 text-xs leading-relaxed text-gray-600">
            Columnas: <strong>Título</strong> (obligatoria), Código, Sección, Descripción, Prioridad (Alta, Media o Baja) y Fecha límite (dd/mm/aaaa).
            Sin fecha, el requerimiento usa la fecha general del paquete. El archivo no se guarda: solo se lee.
          </p>
        )}

        {localProblem && <Callout tone="critical">{localProblem}</Callout>}
        {error && <Callout tone="critical">{error}</Callout>}

        {data && data.fileErrors.length > 0 && (
          <Callout tone="critical" title="No se puede importar este archivo">
            <ul className="list-disc space-y-0.5 pl-4">{data.fileErrors.map((m, i) => <li key={i}>{m}</li>)}</ul>
          </Callout>
        )}

        {data && data.fileErrors.length === 0 && (
          <>
            {data.warnings.length > 0 && (
              <Callout tone="warning" title="Ten en cuenta">
                <ul className="list-disc space-y-0.5 pl-4">{data.warnings.map((m, i) => <li key={i}>{m}</li>)}</ul>
              </Callout>
            )}

            <p className="text-sm text-gray-700" aria-live="polite">
              Hoja «{data.sheet}»: <strong>{data.summary.total}</strong> {data.summary.total === 1 ? 'fila' : 'filas'},{' '}
              <strong className="text-emerald-700">{data.summary.valid} válidas</strong>
              {data.summary.invalid > 0 && <>, <strong className="text-red-700">{data.summary.invalid} con errores</strong></>}.
              {' '}Caben {capacity} más en el paquete.
            </p>

            {data.rows.length > 0 && (
              <div className="max-h-[40vh] overflow-auto rounded-lg border border-gray-200">
                <table className="w-full min-w-[560px] border-collapse text-left text-xs">
                  <caption className="sr-only">Vista previa de la importación</caption>
                  <thead className="sticky top-0 bg-gray-50 text-gray-500">
                    <tr>
                      <th scope="col" className="w-8 px-2 py-2"><span className="sr-only">Importar</span></th>
                      <th scope="col" className="w-12 px-2 py-2">Fila</th>
                      <th scope="col" className="px-2 py-2">Qué se entendió</th>
                      <th scope="col" className="w-48 px-2 py-2">Avisos</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {data.rows.map((r) => {
                      const bad = r.errors.length > 0 || !r.item;
                      return (
                        <tr key={r.rowNumber} className={cn(bad ? 'bg-red-50/60' : r.warnings.length > 0 ? 'bg-amber-50/60' : '')}>
                          <td className="px-2 py-2">
                            {bad
                              ? <XCircle className="h-4 w-4 text-red-600" aria-label="Fila con errores: no se importa" />
                              : <input type="checkbox" aria-label={`Importar la fila ${r.rowNumber}`} checked={selected.has(r.rowNumber)} onChange={() => toggle(r.rowNumber)} />}
                          </td>
                          <td className="px-2 py-2 font-mono text-gray-600">{r.rowNumber}</td>
                          <td className="px-2 py-2">
                            {r.item ? (
                              <>
                                <p className="break-words font-medium text-gray-800">{r.item.code ? `${r.item.code} · ` : ''}{r.item.title}</p>
                                <p className="text-gray-500">
                                  {r.item.section ? `${r.item.section} · ` : ''}
                                  Prioridad {PBC_PRIORITY_CONFIG[r.item.priority ?? 'MEDIUM'].label.toLowerCase()}
                                  {r.item.dueDate ? ` · vence ${formatDateUTC(`${r.item.dueDate}T00:00:00Z`)}` : ' · fecha general'}
                                </p>
                              </>
                            ) : <span className="text-gray-500">No se pudo leer esta fila.</span>}
                          </td>
                          <td className="px-2 py-2">
                            {r.errors.map((m, i) => <p key={`e${i}`} className="flex items-start gap-1 text-red-700"><XCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" /><span>{m}</span></p>)}
                            {r.warnings.map((m, i) => <p key={`w${i}`} className="flex items-start gap-1 text-amber-800"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" /><span>{m}</span></p>)}
                            {!r.errors.length && !r.warnings.length && <span className="inline-flex items-center gap-1 text-emerald-700"><CheckCircle2 className="h-3 w-3" aria-hidden="true" /> Bien</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {overCapacity && (
              <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Elegiste {selected.size} y en el paquete caben {capacity} más: solo se agregarán las primeras {capacity}.
              </p>
            )}
          </>
        )}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className={BTN_SECONDARY}>Cancelar</button>
          {data && data.fileErrors.length === 0 && (
            <button type="button" onClick={() => void confirm()} disabled={toSend.length === 0 || busy} className={BTN_PRIMARY}>
              {add.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Importar {toSend.length} {toSend.length === 1 ? 'fila válida' : 'filas válidas'}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
