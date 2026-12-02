/**
 * Importar y exportar Excel de los requerimientos del portal PBC (docs/requerimientos-f2-diseno.md §6.5, §9, §11.4; paso P9 de la fase F2).
 * Sin Prisma ni Nest salvo las excepciones HTTP: recibe y devuelve datos planos, para probarlo con archivos reales generados por código.
 *
 * LECTURA (`readImportPreview`), en este orden y TODO antes de entregarle el archivo a ExcelJS:
 *   1. tamaño ≤ 2 MB;
 *   2. firma ZIP y suma de tamaños descomprimidos DECLARADOS ≤ 20 MB (se comprueba antes de descomprimir nada: una bomba de 300 MB nunca se infla);
 *   3. `inspectOffice` (office-file.util): .xls/.xlsm/plantillas, macros, OLE, ActiveX, conexiones, vínculos peligrosos, ZIP manipulado, tamaños y CRC reales;
 *   4. sin vínculos a otros libros (`xl/externalLinks/`) y sin `<!DOCTYPE`/`<!ENTITY` en ninguna parte XML (el archivo no define entidades);
 *   5. antivirus (lo inyecta quien llama con `opts.scan`; falla cerrado);
 *   6. `workbook.xlsx.load` con tiempo máximo y con tope de filas/columnas del propio ExcelJS (`maxRows`/`maxCols`) y sin leer nodos que no se usan.
 * Del libro solo se usa el RESULTADO guardado de cada celda (`sanearValorCelda`): nunca se evalúa una fórmula ni se sigue un hipervínculo. Todo texto pasa
 * por `cleanText`. El archivo no se guarda: vive en memoria lo que dura la llamada.
 *
 * ESCRITURA (`buildExportWorkbook`, `buildImportTemplate`): todo texto es una cadena (jamás `{ formula }`) y pasa por `safeCellText`.
 */
import { UnprocessableEntityException } from '@nestjs/common';
import { Workbook, type Cell, type Row, type Worksheet } from 'exceljs';
import { inflateRawSync } from 'zlib';
import { sanearValorCelda } from '../working-papers/excel-templates/excel-cell-utils';
import type { ExcelAdvertencia } from '../working-papers/excel-templates/excel-template.types';
import { inspectOffice, isZipLike, OFFICE_MIME, readZipDirectory } from './office-file.util';
import { cleanText, PbcTextError, safeCellText } from './pbc-items.util';
import type { PbcItemStatus } from './pbc-items.util';
import { PBC_IMPORT_LIMITS, PBC_MAX_ITEMS_PER_PACKAGE, PBC_TEMPLATE_LIMITS, PBC_TEXT_LIMITS } from './pbc-limits';
import { salvadorDay } from './pbc-reminders.util';

// ── Tipos ────────────────────────────────────────────────────────────────────────────────────────────────────────
export type ImportMode = 'items' | 'template';
export type ImportPriority = 'HIGH' | 'MEDIUM' | 'LOW';

/** Una fila válida. Es la forma de `CreateItemDto` (§6.1); en modo plantilla trae `dueOffsetDays` en vez de `dueDate`. `dueDate` ausente = «la fecha del paquete». */
export interface ImportedItem {
  title: string;
  description?: string;
  section?: string;
  code?: string;
  priority: ImportPriority;
  /** `AAAA-MM-DD`. Solo en modo `items`. */
  dueDate?: string;
  /** Entero −365..365. Solo en modo `template`. */
  dueOffsetDays?: number;
}

export interface ImportPreviewRow {
  /** Número de fila de Excel (la 1 son los encabezados). */
  rowNumber: number;
  /** null si la fila tiene errores. */
  item: ImportedItem | null;
  errors: string[];
  warnings: string[];
}

export interface ImportPreview {
  sheet: string;
  /** Si no está vacío, `rows` viene vacío. */
  fileErrors: string[];
  warnings: string[];
  rows: ImportPreviewRow[];
  summary: { total: number; valid: number; invalid: number; remainingCapacity: number };
}

export interface ImportOptions {
  mode: ImportMode;
  /** Capacidad que le queda al paquete (300 − ítems actuales). En plantillas, 300. */
  remainingCapacity: number;
  /** Reloj inyectable (aviso de fechas pasadas, en día de El Salvador). */
  now: Date;
  /** Antivirus: se llama con el archivo ya revisado y ANTES de abrirlo con ExcelJS. Debe lanzar para rechazar (falla cerrado). */
  scan?: (buffer: Buffer) => Promise<void>;
  /** Solo para pruebas. */
  loadTimeoutMs?: number;
}

// ── Mensajes y utilidades ────────────────────────────────────────────────────────────────────────────────────────
const FIX_HINT = 'Guárdalo como un Excel (.xlsx) normal, sin macros ni vínculos a otros libros, y vuelve a subirlo.';
const reject = (message: string) => new UnprocessableEntityException(message);
const MAX_CELL_RAW_CHARS = 32_768; // máximo de una celda de Excel: algo más largo no es un texto de requerimiento
const MAX_COLUMNS = 200; // ExcelJS lanza si una fila trae más celdas
const MAX_SHEET_ROWS = 5_000; // filas que ExcelJS acepta leer (con o sin datos); los datos reales se limitan aparte a PBC_IMPORT_LIMITS.maxRows
const IGNORED_NODES = ['dataValidations', 'conditionalFormatting', 'hyperlinks', 'drawing', 'picture', 'legacyDrawing', 'legacyDrawingHF', 'tableParts', 'extLst'];

/** Nombre del archivo para mostrarlo en un mensaje: sin caracteres de control y corto. */
function shownName(name: string): string {
  return String(name ?? '').replace(/[\u0000-\u001F\u007F-\u009F‪-‮⁦-⁩]/g, '').slice(0, 80) || 'archivo';
}

const stripAccents = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Encabezado comparable: minúsculas, sin tildes, sin signos ni espacios dobles. «Fecha límite» → `fecha limite`; «N.°» → `n`. */
export function normalizeHeader(s: string): string {
  return stripAccents(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// ── Defensas previas a ExcelJS (pasos 1 a 4) ─────────────────────────────────────────────────────────────────────
/**
 * Revisa el archivo SIN abrirlo con ExcelJS. Lanza 422 con un mensaje que dice qué hacer. Pasos 1 a 4 de §6.5 (el 5, el antivirus, lo hace quien llama).
 * Asíncrona porque `inspectOffice` verifica cada entrada en flujo.
 */
export async function inspectImportFile(buf: Buffer, filename: string): Promise<void> {
  const name = shownName(filename);
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw reject('El archivo está vacío.');
  if (buf.length > PBC_IMPORT_LIMITS.maxFileBytes) {
    throw reject(`El archivo pesa más de ${PBC_IMPORT_LIMITS.maxFileBytes / 1024 / 1024} MB. Quita filas o columnas que no necesites y vuelve a subirlo.`);
  }
  // Más estricto que el 200 MB general: se mide con lo DECLARADO por el directorio central (ya validado) antes de que nadie descomprima nada.
  if (isZipLike(buf)) {
    const declared = readZipDirectory(buf).reduce((n, e) => n + e.size, 0);
    if (declared > PBC_IMPORT_LIMITS.maxUncompressedBytes) {
      throw reject(`El archivo, descomprimido, supera los ${PBC_IMPORT_LIMITS.maxUncompressedBytes / 1024 / 1024} MB. ${FIX_HINT}`);
    }
  }
  const info = await inspectOffice(buf, name); // .xls, macros, OLE, vínculos peligrosos, ZIP manipulado, tamaños y CRC reales
  if (info.kind !== 'xlsx') throw reject(`«${name}» no es un Excel (.xlsx). ${FIX_HINT}`);

  // Ya con tamaños y CRC verificados es seguro inflar cada parte XML para buscar lo que ExcelJS no revisa.
  for (const e of readZipDirectory(buf)) {
    if (/^xl\/externalLinks\//i.test(e.name)) {
      throw reject(`«${name}» tiene vínculos a otros libros y no se acepta. En Excel: Datos → Editar vínculos → Romper vínculo, guarda y vuelve a subirlo.`);
    }
    if (!/\.(xml|rels|vml)$/i.test(e.name)) continue;
    const raw = buf.subarray(e.dataStart, e.dataStart + e.compSize);
    const text = (e.method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: e.size + 1 })).toString('latin1');
    if (/<!(DOCTYPE|ENTITY)/i.test(text)) {
      throw reject(`«${name}» define entidades o tipos de documento propios en su contenido y no se acepta. ${FIX_HINT}`);
    }
  }
}

/** `workbook.xlsx.load` con tiempo máximo. OJO: el tiempo máximo deja de ESPERAR, no detiene la CPU de un archivo patológico (riesgo residual de §9.1). */
async function loadWorkbook(buffer: Buffer, timeoutMs: number): Promise<Workbook> {
  const workbook = new Workbook();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, rej) => {
    timer = setTimeout(() => rej(reject('El archivo tardó demasiado en procesarse. Quita hojas, filas o columnas que no necesites y vuelve a subirlo.')), timeoutMs);
  });
  try {
    // exceljs redeclara `Buffer` en su .d.ts y choca con el de @types/node: desajuste conocido de sus tipos, se resuelve con este cast puntual.
    const loading = workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0], {
      maxRows: MAX_SHEET_ROWS,
      maxCols: MAX_COLUMNS,
      ignoreNodes: IGNORED_NODES,
    } as never);
    loading.catch(() => undefined); // si gana el tiempo máximo, un fallo posterior no debe quedar sin atender
    await Promise.race([loading, timeout]);
  } catch (e) {
    if (e instanceof UnprocessableEntityException) throw e;
    if (/exceeded/i.test((e as Error)?.message ?? '')) throw new TooBigError();
    throw reject(`No se pudo leer el archivo: verifica que sea un .xlsx válido y no esté dañado. ${FIX_HINT}`);
  } finally {
    if (timer) clearTimeout(timer);
  }
  return workbook;
}

class TooBigError extends Error {}

// ── Lectura de celdas ────────────────────────────────────────────────────────────────────────────────────────────
type Primitive = string | number | boolean | Date | null;

/** Valor de una celda como primitivo confiable. Una celda combinada (la que NO es la superior izquierda) cuenta como vacía. */
function readCell(cell: Cell, address: string, problems: ExcelAdvertencia[]): { value: Primitive; merged: boolean; formulaError: boolean } {
  const merged = cell.isMerged && cell.master && cell.master.address !== cell.address;
  if (merged) return { value: null, merged: true, formulaError: false };
  const before = problems.length;
  const value = sanearValorCelda(cell.value, 'importacion', address, problems);
  const formulaError = problems.length > before && /error/i.test(problems[problems.length - 1].mensaje);
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) return { value: null, merged: false, formulaError };
  return { value, merged: false, formulaError };
}

/** `'=…` (el apóstrofo que antepone `safeCellText` al exportar) se devuelve a su texto original: así lo exportado se puede volver a importar. */
const unescapeExportedText = (s: string) => (/^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s);

const isBlank = (v: Primitive) => v === null || (typeof v === 'string' && cleanBlank(v) === '');
function cleanBlank(s: string): string {
  try {
    return cleanText(s.length > MAX_CELL_RAW_CHARS ? 'x' : s, MAX_CELL_RAW_CHARS);
  } catch {
    return 'x'; // demasiado largo: no está vacío
  }
}

type FieldResult<T> = { ok: true; value: T | undefined } | { ok: false; error: string };

function textField(raw: Primitive, label: string, max: number): FieldResult<string> {
  if (raw === null) return { ok: true, value: undefined };
  if (raw instanceof Date) return { ok: false, error: `${label}: la celda tiene una fecha donde se esperaba texto. Dale formato de texto a la celda.` };
  if (typeof raw === 'boolean') return { ok: false, error: `${label}: la celda tiene un valor lógico (VERDADERO/FALSO) donde se esperaba texto.` };
  const s = typeof raw === 'number' ? (Number.isFinite(raw) ? String(raw) : '') : raw;
  if (s.length > MAX_CELL_RAW_CHARS) return { ok: false, error: `${label}: el texto es demasiado largo (máximo ${max} caracteres).` };
  try {
    const clean = cleanText(unescapeExportedText(s), max);
    return { ok: true, value: clean === '' ? undefined : clean };
  } catch (e) {
    if (e instanceof PbcTextError) return { ok: false, error: `${label}: ${e.message}` };
    throw e;
  }
}

const PRIORITIES: Record<string, ImportPriority> = {
  alta: 'HIGH', a: 'HIGH', high: 'HIGH',
  media: 'MEDIUM', m: 'MEDIUM', medium: 'MEDIUM',
  baja: 'LOW', b: 'LOW', low: 'LOW',
};

function priorityField(raw: Primitive): FieldResult<ImportPriority> {
  if (raw === null || (typeof raw === 'string' && cleanBlank(raw) === '')) return { ok: true, value: undefined };
  const key = typeof raw === 'string' ? normalizeHeader(raw) : '';
  const p = PRIORITIES[key];
  return p ? { ok: true, value: p } : { ok: false, error: 'Prioridad: escribe Alta, Media o Baja (o déjala vacía para Media).' };
}

const DATE_HELP = 'Escribe la fecha como dd/mm/aaaa.';
const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

/** `AAAA-MM-DD` solo si es una fecha REAL de calendario en un rango razonable. Nunca `new Date(texto)` (lección #37: invierte día y mes). */
function isoIfRealDate(y: number, m: number, d: number): string | null {
  if (y < MIN_YEAR || y > MAX_YEAR) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/**
 * Fecha límite de una celda: celda de fecha de Excel (ExcelJS la entrega en UTC; se toman los componentes UTC, igual en cualquier zona del servidor), o texto
 * `dd/mm/aaaa` (también con `-` o `.`) o `aaaa-mm-dd`. Un número suelto es error (¿serie de Excel sin formato de fecha? ¿un año?): no se adivina.
 */
export function parseImportDate(raw: Primitive): { iso: string } | { error: string } {
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return { error: `Fecha límite: fecha no válida. ${DATE_HELP}` };
    const iso = isoIfRealDate(raw.getUTCFullYear(), raw.getUTCMonth() + 1, raw.getUTCDate());
    return iso ? { iso } : { error: `Fecha límite: el año debe estar entre ${MIN_YEAR} y ${MAX_YEAR}. ${DATE_HELP}` };
  }
  if (typeof raw === 'number' || typeof raw === 'boolean') return { error: `Fecha límite: ${DATE_HELP} (la celda tiene un número, no una fecha)` };
  const s = (raw ?? '').trim();
  if (s.length > 40) return { error: `Fecha límite: no es una fecha. ${DATE_HELP}` };
  const ymd = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  const iso = ymd ? isoIfRealDate(+ymd[1], +ymd[2], +ymd[3]) : dmy ? isoIfRealDate(+dmy[3], +dmy[2], +dmy[1]) : null;
  return iso ? { iso } : { error: `Fecha límite: «${s.replace(/[^\d/.\-A-Za-z ]/g, '').slice(0, 20)}» no es una fecha válida. ${DATE_HELP}` };
}

function dueDaysField(raw: Primitive): FieldResult<number> {
  const { minDueOffsetDays: min, maxDueOffsetDays: max } = PBC_TEMPLATE_LIMITS;
  if (raw === null || (typeof raw === 'string' && cleanBlank(raw) === '')) return { ok: true, value: undefined };
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^[+-]?\d{1,4}$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  if (!Number.isInteger(n) || n < min || n > max) return { ok: false, error: `Plazo (días): escribe un número entero entre ${min} y ${max}.` };
  return { ok: true, value: n };
}

// ── Encabezados ──────────────────────────────────────────────────────────────────────────────────────────────────
type Field = 'code' | 'section' | 'title' | 'description' | 'priority' | 'dueDate' | 'dueDays';

const HEADER_NAMES: Record<Field, string[]> = {
  code: ['codigo', 'n', 'no', 'numero', 'ref', 'referencia'],
  section: ['seccion', 'area', 'rubro'],
  title: ['titulo', 'requerimiento', 'documento', 'solicitud'],
  description: ['descripcion', 'detalle', 'instrucciones'],
  priority: ['prioridad'],
  dueDate: ['fecha limite', 'fecha', 'vence', 'vencimiento'],
  dueDays: ['plazo', 'plazo dias', 'dias'],
};
const FIELD_LABEL: Record<Field, string> = {
  code: 'Código', section: 'Sección', title: 'Título', description: 'Descripción', priority: 'Prioridad', dueDate: 'Fecha límite', dueDays: 'Plazo (días)',
};

const fieldFor = (normalized: string, mode: ImportMode): Field | null => {
  for (const f of Object.keys(HEADER_NAMES) as Field[]) {
    if (mode === 'items' && f === 'dueDays') continue; // «Plazo (días)» es solo de plantillas
    if (mode === 'template' && f === 'dueDate') continue; // y la fecha es solo de ítems
    if (HEADER_NAMES[f].includes(normalized)) return f;
  }
  return null;
};

/** Texto de un encabezado ya limpio y corto, para mostrarlo en un aviso. */
function shownHeader(raw: Primitive): string {
  const s = raw instanceof Date ? 'fecha' : String(raw ?? '');
  try {
    return cleanText(s.slice(0, 200), 200).slice(0, 40);
  } catch {
    return '(ilegible)';
  }
}

// ── Vista previa ─────────────────────────────────────────────────────────────────────────────────────────────────
const emptyPreview = (sheet: string, remainingCapacity: number, fileErrors: string[], warnings: string[] = [], total = 0): ImportPreview => ({
  sheet, fileErrors, warnings, rows: [], summary: { total, valid: 0, invalid: 0, remainingCapacity },
});

/** Hoja a leer: «Requerimientos» (sin importar mayúsculas) si está VISIBLE; si no, la primera visible. Las ocultas jamás se leen. */
function pickSheet(workbook: Workbook): { sheet: Worksheet | null; warnings: string[] } {
  const all = workbook.worksheets;
  const visible = all.filter((w) => w.state === 'visible');
  const chosen = visible.find((w) => normalizeHeader(w.name) === 'requerimientos') ?? visible[0] ?? null;
  const warnings: string[] = [];
  for (const w of all) {
    if (w === chosen) continue;
    warnings.push(w.state === 'visible' ? `Se ignoró la hoja «${shownHeader(w.name)}».` : `Se ignoró la hoja oculta «${shownHeader(w.name)}».`);
  }
  return { sheet: chosen, warnings };
}

/**
 * Vista previa de una importación: aplica TODAS las defensas de §6.5 y valida fila por fila. No guarda nada. Lanza 422 si el archivo se rechaza por
 * seguridad o no se puede leer; los problemas del CONTENIDO (falta «Título», encabezado repetido, más de 500 filas) vuelven en `fileErrors`.
 */
export async function readImportPreview(buffer: Buffer, filename: string, opts: ImportOptions): Promise<ImportPreview> {
  const { mode, now } = opts;
  const remainingCapacity = Math.max(0, opts.remainingCapacity);
  await inspectImportFile(buffer, filename);
  if (opts.scan) await opts.scan(buffer);

  let workbook: Workbook;
  try {
    workbook = await loadWorkbook(buffer, opts.loadTimeoutMs ?? PBC_IMPORT_LIMITS.loadTimeoutMs);
  } catch (e) {
    if (e instanceof TooBigError) {
      return emptyPreview('', remainingCapacity, [`El archivo tiene demasiadas filas o columnas (más de ${MAX_SHEET_ROWS} filas o ${MAX_COLUMNS} columnas). Quita las que no uses.`]);
    }
    throw e;
  }

  const { sheet: ws, warnings } = pickSheet(workbook);
  if (!ws) return emptyPreview('', remainingCapacity, ['El archivo no tiene ninguna hoja visible.'], warnings);
  const sheetName = shownHeader(ws.name);

  // ── Encabezados: fila 1 ──
  const problems: ExcelAdvertencia[] = [];
  const fileErrors: string[] = [];
  const columns = new Map<Field, number>();
  const known = new Set<number>();
  const headerRow = ws.getRow(1);
  let anyHeader = false;
  headerRow.eachCell({ includeEmpty: false }, (cell, col) => {
    const { value } = readCell(cell, `${col}`, problems);
    if (isBlank(value)) return;
    anyHeader = true;
    const text = value instanceof Date ? '' : String(value);
    const field = fieldFor(normalizeHeader(text), mode);
    if (!field) {
      warnings.push(
        mode === 'template' && HEADER_NAMES.dueDate.includes(normalizeHeader(text))
          ? `Se ignoró la columna «${shownHeader(value)}»: en plantillas el plazo se escribe en «Plazo (días)».`
          : `Se ignoró la columna «${shownHeader(value)}».`,
      );
      return;
    }
    if (columns.has(field)) {
      fileErrors.push(`El encabezado «${FIELD_LABEL[field]}» está repetido (columnas ${columns.get(field)} y ${col}). Deja una sola columna con ese nombre.`);
      return;
    }
    columns.set(field, col);
    known.add(col);
  });
  if (!anyHeader) fileErrors.push('La fila 1 debe tener los encabezados de las columnas (Título es obligatorio).');
  else if (!columns.has('title')) fileErrors.push('Falta la columna «Título» en la fila 1. Es la única obligatoria.');
  if (fileErrors.length) return emptyPreview(sheetName, remainingCapacity, fileErrors, warnings);

  // ── Filas ──
  const rows: ImportPreviewRow[] = [];
  let withData = 0;
  let tooMany = false;
  let mergedSeen = false;
  let headerlessData = false;
  ws.eachRow({ includeEmpty: false }, (row: Row, rowNumber: number) => {
    if (rowNumber === 1 || tooMany) return;
    const values = new Map<number, Primitive>();
    let formulaErrorAt: string | null = null;
    let hasData = false;
    row.eachCell({ includeEmpty: false }, (cell, col) => {
      const read = readCell(cell, cell.address, problems);
      if (read.merged) { mergedSeen = true; return; }
      if (read.formulaError && formulaErrorAt === null) formulaErrorAt = cell.address;
      values.set(col, read.value);
      if (!isBlank(read.value)) {
        hasData = true;
        if (!known.has(col) && !headerRow.getCell(col).value) headerlessData = true;
      }
    });
    if (!hasData && formulaErrorAt === null) return; // fila totalmente vacía
    if (++withData > PBC_IMPORT_LIMITS.maxRows) { tooMany = true; return; }

    const errors: string[] = [];
    const rowWarnings: string[] = [];
    if (formulaErrorAt) errors.push(`La celda ${formulaErrorAt} tiene un error de fórmula (#REF!, #N/A…). Reemplázala por su valor.`);
    const get = (f: Field): Primitive => (columns.has(f) ? values.get(columns.get(f) as number) ?? null : null);
    const item: Partial<ImportedItem> = {};

    const title = textField(get('title'), 'Título', PBC_TEXT_LIMITS.title);
    if (!title.ok) errors.push(title.error);
    else if (!title.value) errors.push('Título: es obligatorio.');
    else item.title = title.value;

    for (const [f, max, key] of [
      ['code', PBC_TEXT_LIMITS.code, 'code'], ['section', PBC_TEXT_LIMITS.section, 'section'], ['description', PBC_TEXT_LIMITS.description, 'description'],
    ] as const) {
      if (!columns.has(f)) continue;
      const r = textField(get(f), FIELD_LABEL[f], max);
      if (!r.ok) errors.push(r.error);
      else if (r.value) item[key] = r.value;
    }

    const pr = priorityField(get('priority'));
    if (!pr.ok) errors.push(pr.error);
    else item.priority = pr.value ?? 'MEDIUM';

    if (mode === 'items' && columns.has('dueDate') && !isBlank(get('dueDate'))) {
      const d = parseImportDate(get('dueDate'));
      if ('error' in d) errors.push(d.error);
      else {
        item.dueDate = d.iso;
        if (d.iso < salvadorDay(now)) rowWarnings.push('La fecha límite ya pasó: el requerimiento nacerá vencido.');
      }
    }
    if (mode === 'template' && columns.has('dueDays')) {
      const d = dueDaysField(get('dueDays'));
      if (!d.ok) errors.push(d.error);
      else if (d.value !== undefined) item.dueOffsetDays = d.value;
    }

    rows.push({ rowNumber, item: errors.length ? null : (item as ImportedItem), errors, warnings: rowWarnings });
  });

  if (tooMany) {
    return emptyPreview(sheetName, remainingCapacity, [`El archivo tiene más de ${PBC_IMPORT_LIMITS.maxRows} filas con datos. Divídelo en varios archivos.`], warnings, withData);
  }
  if (mergedSeen) warnings.push('Hay celdas combinadas: solo se leyó la celda superior izquierda de cada una. Desombínalas para que cada fila tenga sus propios datos.');
  if (headerlessData) warnings.push('Hay columnas con datos y sin encabezado en la fila 1: se ignoraron.');
  if (rows.length === 0) warnings.push('El archivo no tiene filas con datos debajo de los encabezados.');

  const valid = rows.filter((r) => r.item).length;
  if (valid > remainingCapacity) {
    warnings.push(`Este paquete solo admite ${remainingCapacity} requerimientos más (máximo ${PBC_MAX_ITEMS_PER_PACKAGE} por paquete) y el archivo trae ${valid} válidos: elige cuáles agregar.`);
  }
  return { sheet: sheetName, fileErrors: [], warnings, rows, summary: { total: rows.length, valid, invalid: rows.length - valid, remainingCapacity } };
}

// ── Escritura ────────────────────────────────────────────────────────────────────────────────────────────────────
const STATUS_ES: Record<PbcItemStatus, string> = {
  PENDING: 'Pendiente',
  SUBMITTED: 'Entregado (por revisar)',
  ACCEPTED: 'Aceptado',
  REJECTED: 'Necesita ajustes',
  OVERDUE: 'Vencido',
  NOT_APPLICABLE: 'No aplica',
};
const PRIORITY_ES: Record<ImportPriority, string> = { HIGH: 'Alta', MEDIUM: 'Media', LOW: 'Baja' };

/** `dd/mm/aaaa HH:mm` en hora de El Salvador (texto: así no depende de la zona del que abra el archivo). */
export function formatSalvadorDateTime(d: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/El_Salvador', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d);
  const p = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
  return `${p('day')}/${p('month')}/${p('year')} ${p('hour')}:${p('minute')}`;
}

export interface ExportItemRow {
  code: string | null;
  section: string | null;
  title: string;
  description: string;
  priority: ImportPriority;
  dueDate: Date;
  status: PbcItemStatus;
  submittedAt: Date | null;
  /** Archivos de las entregas (`submitted = true`). */
  deliveredFileCount: number;
  acceptedAt: Date | null;
  /** Motivo del rechazo o del «no aplica». */
  reason: string | null;
}

export interface ExportPackageData {
  title: string;
  auditTitle: string;
  requestedTo: string;
  packageDueDate: Date;
  /** `percentAccepted`/`percentReceived` de `packageProgress` (null = paquete sin ítems). */
  percentAccepted: number | null;
  percentReceived: number | null;
  exportedAt: Date;
  exportedBy: string;
  items: ExportItemRow[];
}

/** Los 6 encabezados de importación, en su orden: el archivo exportado se puede volver a importar. */
const IMPORT_HEADERS = ['Código', 'Sección', 'Título', 'Descripción', 'Prioridad', 'Fecha límite'] as const;
const DATE_FMT = 'dd/mm/yyyy';
const BOLD = { bold: true } as const;

/** Escribe un texto como CADENA y con la defensa de inyección de fórmulas. Único punto por donde sale texto a una celda. */
const text = (v: string | null | undefined) => safeCellText(v);

/** Nombre del archivo exportado: `Requerimientos_<titulo-sin-tildes-ni-signos, máx. 60>_<AAAA-MM-DD>.xlsx` (día de El Salvador). */
export function exportFileName(title: string, now: Date): string {
  const slug = stripAccents(String(title ?? ''))
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return `Requerimientos_${slug || 'paquete'}_${salvadorDay(now)}.xlsx`;
}

/** Valor de `Content-Disposition` de una descarga (mismo formato que `downloadFile` de pbc.controller.ts). */
export function attachmentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export const XLSX_CONTENT_TYPE = OFFICE_MIME.xlsx;

function newWorkbook(): Workbook {
  const wb = new Workbook();
  wb.creator = 'Nova AudiTech';
  wb.created = new Date();
  return wb;
}

const toBuffer = async (wb: Workbook): Promise<Buffer> => Buffer.from(await wb.xlsx.writeBuffer());

/** Exportación de un paquete: hoja «Requerimientos» (importable de nuevo) y hoja «Resumen». */
export async function buildExportWorkbook(data: ExportPackageData): Promise<Buffer> {
  const wb = newWorkbook();
  const ws = wb.addWorksheet('Requerimientos');
  const headers = [...IMPORT_HEADERS, 'Estado', 'Entregado el', 'Archivos entregados', 'Aceptado el', 'Motivo'];
  ws.columns = headers.map((header, i) => ({ header, key: `c${i}`, width: [12, 22, 48, 60, 11, 14, 24, 18, 12, 18, 40][i] }));
  ws.getRow(1).font = BOLD;
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
  ws.getColumn(1).numFmt = '@'; // el código «3-1» no debe volverse fecha si lo editan
  for (const it of data.items) {
    const row = ws.addRow([
      text(it.code), text(it.section), text(it.title), text(it.description), PRIORITY_ES[it.priority], it.dueDate,
      STATUS_ES[it.status], it.submittedAt ? text(formatSalvadorDateTime(it.submittedAt)) : '', it.deliveredFileCount,
      it.acceptedAt ? text(formatSalvadorDateTime(it.acceptedAt)) : '', text(it.reason),
    ]);
    row.getCell(6).numFmt = DATE_FMT;
    row.getCell(3).alignment = { wrapText: true, vertical: 'top' };
    row.getCell(4).alignment = { wrapText: true, vertical: 'top' };
    row.getCell(11).alignment = { wrapText: true, vertical: 'top' };
  }

  const rs = wb.addWorksheet('Resumen');
  rs.columns = [{ width: 28 }, { width: 70 }];
  const pct = (n: number | null) => (n === null ? 'Sin requerimientos' : `${n} %`);
  const lines: Array<[string, string | Date]> = [
    ['Paquete', text(data.title)],
    ['Auditoría', text(data.auditTitle)],
    ['Solicitado a', text(data.requestedTo)],
    ['Fecha general', data.packageDueDate],
    ['Requerimientos', String(data.items.length)],
    ['Avance (aceptado)', pct(data.percentAccepted)],
    ['Recibido (aceptado + entregado)', pct(data.percentReceived)],
    ['Exportado el (hora de El Salvador)', text(formatSalvadorDateTime(data.exportedAt))],
    ['Exportado por', text(data.exportedBy)],
  ];
  for (const [k, v] of lines) {
    const r = rs.addRow([k, v]);
    r.getCell(1).font = BOLD;
    if (v instanceof Date) r.getCell(2).numFmt = DATE_FMT;
    r.getCell(2).alignment = { horizontal: 'left', wrapText: true };
  }
  return toBuffer(wb);
}

/** Formato vacío de importación: «Requerimientos» (solo encabezados) e «Instrucciones». Sin filas de ejemplo: las instrucciones explican el formato, no el contenido. */
export async function buildImportTemplate(mode: ImportMode = 'items'): Promise<Buffer> {
  const wb = newWorkbook();
  const ws = wb.addWorksheet('Requerimientos');
  const last = mode === 'template' ? 'Plazo (días)' : 'Fecha límite';
  const headers = [...IMPORT_HEADERS.slice(0, 5), last];
  ws.columns = headers.map((header, i) => ({ header, key: `c${i}`, width: [12, 22, 48, 60, 11, 14][i] }));
  ws.getRow(1).font = BOLD;
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  const lastRow = PBC_IMPORT_LIMITS.maxRows + 1;
  ws.getColumn(1).numFmt = '@';
  if (mode === 'items') ws.getColumn(6).numFmt = DATE_FMT;
  for (let r = 2; r <= lastRow; r++) {
    ws.getCell(r, 5).dataValidation = { type: 'list', allowBlank: true, formulae: ['"Alta,Media,Baja"'], showErrorMessage: true, errorTitle: 'Prioridad', error: 'Elige Alta, Media o Baja.' };
  }

  const ins = wb.addWorksheet('Instrucciones');
  ins.columns = [{ width: 22 }, { width: 16 }, { width: 100 }];
  const rows: Array<[string, string, string]> = [
    ['Columna', '¿Obligatoria?', 'Qué escribir'],
    ['Código', 'No', `Un número o referencia propia, de hasta ${PBC_TEXT_LIMITS.code} caracteres (por ejemplo 1.1).`],
    ['Sección', 'No', `Para agrupar los requerimientos (por ejemplo Bancos). Hasta ${PBC_TEXT_LIMITS.section} caracteres.`],
    ['Título', 'Sí', `Lo que se le pide al cliente. De 1 a ${PBC_TEXT_LIMITS.title} caracteres.`],
    ['Descripción', 'No', `Instrucciones para el cliente: periodo, formato, quién lo tiene. Hasta ${PBC_TEXT_LIMITS.description} caracteres.`],
    ['Prioridad', 'No', 'Alta, Media o Baja. Si la dejas vacía se toma Media.'],
    mode === 'template'
      ? ['Plazo (días)', 'No', `Días a partir de la fecha del paquete en que vence este requerimiento: un número entero entre ${PBC_TEMPLATE_LIMITS.minDueOffsetDays} y ${PBC_TEMPLATE_LIMITS.maxDueOffsetDays}. Vacío = la fecha del paquete.`]
      : ['Fecha límite', 'No', 'Escríbela como dd/mm/aaaa (por ejemplo 15/03/2027) o aaaa-mm-dd. Si la dejas vacía se usa la fecha general del paquete. Una fecha que ya pasó se acepta, pero el requerimiento nacerá vencido.'],
    ['', '', ''],
    ['Reglas generales', '', ''],
    ['', '', 'Los encabezados van en la fila 1 de la hoja «Requerimientos» (si no existe esa hoja se lee la primera hoja visible). Las demás hojas se ignoran.'],
    ['', '', `Máximo ${PBC_IMPORT_LIMITS.maxRows} filas con datos, ${PBC_IMPORT_LIMITS.maxFileBytes / 1024 / 1024} MB y ${PBC_MAX_ITEMS_PER_PACKAGE} requerimientos por paquete. Las filas totalmente vacías se saltan.`],
    ['', '', 'Solo se lee el valor que muestra cada celda: las fórmulas, los vínculos y las macros no se ejecutan. El archivo debe ser .xlsx (no .xls, .xlsm ni .csv) y no estar protegido con contraseña.'],
    ['', '', 'Las columnas con otros nombres (por ejemplo Estado) se ignoran: puedes volver a subir un archivo exportado por el sistema.'],
    ['', '', 'Antes de agregar nada verás una vista previa con los errores fila por fila; no se guarda hasta que la confirmes.'],
  ];
  for (const r of rows) ins.addRow(r.map((c) => text(c)));
  ins.getRow(1).font = BOLD;
  ins.getRow(9).font = BOLD;
  for (const r of ins.getRows(1, ins.rowCount) ?? []) r.getCell(3).alignment = { wrapText: true, vertical: 'top' };
  return toBuffer(wb);
}
