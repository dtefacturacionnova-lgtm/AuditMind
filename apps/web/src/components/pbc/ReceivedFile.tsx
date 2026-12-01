'use client';

import { useState } from 'react';
import { Download, Paperclip } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { formatBytes } from '@/lib/signature/helpers';
import { isOriginalDelivery, receivedFileName } from '@/lib/portal/files';
import { cn } from '@/lib/utils';
import type { PbcFileInfo } from '@/hooks/usePbc';

/**
 * Archivo entregado por el auditado. Descarga de la COPIA LIMPIA (PDF reconstruido; el original que mandó el cliente queda en cuarentena y no se sirve) o, si
 * es Excel o Word, del archivo original ya revisado (sin macros, objetos incrustados ni vínculos externos; ver apps/api/src/pbc/office-file.util.ts).
 * La descarga pasa por la API con la sesión del equipo; no hay enlaces públicos ni firmados. El nombre del archivo lo escribió el cliente: se pinta SIEMPRE como
 * texto (nunca como enlace ni HTML).
 */
export function ReceivedFile({ file, light }: { file: PbcFileInfo; light?: boolean }) {
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');
  const download = async () => {
    setState('busy');
    try {
      await apiClient.downloadFile(`/pbc/files/${encodeURIComponent(file.id)}/download`, receivedFileName(file.originalName, file.detectedType));
      setState('idle');
    } catch {
      setState('error');
    }
  };
  return (
    <div className={cn('flex flex-wrap items-center gap-1.5 text-xs', light ? 'text-nc-on-accent' : 'text-gray-600')}>
      <Paperclip className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="min-w-0 max-w-full truncate" title={file.originalName}>{file.originalName}</span>
      <span className="shrink-0 opacity-80">· {formatBytes(file.sizeBytes)}</span>
      <button
        type="button"
        onClick={() => void download()}
        disabled={state === 'busy'}
        title={isOriginalDelivery(file.detectedType)
          ? 'Descargar el archivo original, revisado con antivirus y sin macros. Ábrelo en Vista protegida.'
          : 'Descargar la copia limpia (PDF) revisada con antivirus'}
        className="ml-auto inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 underline-offset-2 hover:underline disabled:opacity-60"
      >
        <Download className="h-3 w-3" aria-hidden="true" />
        {state === 'busy' ? 'Descargando…' : state === 'error' ? 'Reintentar' : 'Descargar'}
      </button>
      {state === 'error' && <span role="alert" className="text-red-600">No se pudo descargar.</span>}
    </div>
  );
}
