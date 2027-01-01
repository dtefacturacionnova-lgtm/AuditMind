import { apiClient } from './api-client';
import { withCoverage, type AnalysisId, type ParsedFile } from './caats-fields';

/** Filas que el servicio analiza cuando recibe el archivo (`MAX_ANALYSIS_ROWS` en connectors.py). */
export const MAX_ANALYSIS_ROWS = 100_000;
/** nginx corta el envío a los 50 MB contando los dos archivos; se deja margen para el resto del formulario. */
const MAX_SEND_BYTES = 49 * 1024 * 1024;
/** Comparar miles de nombres contra las listas de sanciones pasa del tiempo máximo: ese motor sigue con las filas de la pantalla. */
const SCREEN_ROWS_ONLY: AnalysisId[] = ['sanctions_screening', 'dte_validation'];

type Dataset = Partial<Pick<ParsedFile, 'totalRows' | 'truncated' | 'headerRowIndex'>> & { rows: Record<string, unknown>[] };

export interface CaatsSource {
  data: Dataset;
  file?: File | null;
}

/** El navegador recibe solo las primeras filas de un archivo grande: en ese caso se manda el archivo para que se analice entero. */
export function sendsWholeFile(engine: AnalysisId, main: CaatsSource, reference?: CaatsSource | null, always = false): boolean {
  if (SCREEN_ROWS_ONLY.includes(engine)) return false;
  const sources = reference ? [main, reference] : [main];
  if (!always && !sources.some(s => s.data.truncated)) return false;
  if (sources.some(s => !s.file)) return false;
  return sources.reduce((sum, s) => sum + s.file!.size, 0) <= MAX_SEND_BYTES;
}

/** Aclaración junto al nombre del archivo cuando la pantalla no tiene todas las filas. */
export function rowsNote(engine: AnalysisId | null | '', main: CaatsSource): string {
  const { truncated, totalRows = 0, rows } = main.data;
  if (!truncated) return '';
  const n = (x: number) => x.toLocaleString('es-SV');
  if (!engine || !sendsWholeFile(engine, main)) return ` (de ${n(totalRows)} totales — se usarán solo las primeras ${n(rows.length)})`;
  return totalRows > MAX_ANALYSIS_ROWS
    ? ` a la vista; se analizarán las primeras ${n(MAX_ANALYSIS_ROWS)} de ${n(totalRows)}`
    : ` a la vista; se analizarán las ${n(totalRows)} del archivo`;
}

/**
 * Ejecuta un motor tabular con las filas de la pantalla o, si no están todas, con el archivo completo. Con `fullExceptions` devuelve todas las
 * excepciones y siempre prefiere el archivo, porque solo así se sabe la fila de cada una.
 */
export async function runCaatsAnalysis(params: {
  engine: AnalysisId;
  payload: unknown;
  main: CaatsSource;
  reference?: CaatsSource | null;
  benfordColumn?: string;
  fullExceptions?: boolean;
}): Promise<Record<string, unknown>> {
  const { engine, main, reference, benfordColumn, fullExceptions = false } = params;
  const payload = fullExceptions ? { ...(params.payload as Record<string, unknown>), full_exceptions: true } : params.payload;
  if (!sendsWholeFile(engine, main, reference, fullExceptions)) {
    const result = await apiClient.post<Record<string, unknown>>(`/ai/analytics/${engine}`, payload);
    return withCoverage(result, main.data, reference?.data);
  }

  const { records: _records, reference_records: _reference, amounts: _amounts, ...rest } = payload as Record<string, unknown>;
  const form = new FormData();
  form.append('file', main.file!);
  if (reference) form.append('reference_file', reference.file!);
  form.append('params', JSON.stringify({
    ...rest,
    header_row: main.data.headerRowIndex,
    ...(reference ? { reference_header_row: reference.data.headerRowIndex } : {}),
    ...(engine === 'benford' ? { amount_column: benfordColumn } : {}),
  }));
  return apiClient.postForm<Record<string, unknown>>(`/ai/analytics/${engine}/archivo`, form);
}
