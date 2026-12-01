/**
 * Lógica pura de las plantillas de requerimientos (fase F2; docs/requerimientos-f2-diseno.md §6.3 y §7.3): filas del editor, validación local,
 * subtipos y etiquetas de coincidencia. Sin React ni red. Los topes son los de la API (`pbc-limits.ts`); la API vuelve a validar todo.
 */
import type { PbcItemPriority } from '@/hooks/usePbc';

export const TEMPLATE_LIMITS = {
  maxItems: 300,
  name: 150,
  description: 2000,
  title: 300,
  itemDescription: 4000,
  section: 120,
  code: 20,
  maxSubtypes: 20,
  maxSubtypeLength: 40,
  minOffsetDays: -365,
  maxOffsetDays: 365,
} as const;

/** Qué tan bien calza una plantilla con el tipo (y subtipo) de la auditoría (`matches` de la API). */
export type TemplateMatch = 'exact' | 'type' | 'generic' | 'other';

export const MATCH_LABEL: Record<TemplateMatch, string> = {
  exact: 'Recomendada para esta auditoría',
  type: 'Del mismo tipo de auditoría',
  generic: 'Para cualquier auditoría',
  other: 'De otro tipo de auditoría',
};

// ─── Filas del editor ─────────────────────────────────────────────────────────
/** Una fila editable. `dueOffsetDays` es texto para poder escribirlo a medias; se valida y se convierte al guardar. */
export interface TemplateRow {
  /** Clave estable de la fila en pantalla (no es el id de la base). */
  key: string;
  /** Id del ítem existente; las filas nuevas no lo tienen. */
  id?: string;
  code: string;
  section: string;
  title: string;
  description: string;
  priority: PbcItemPriority;
  dueOffsetDays: string;
}

let rowCounter = 0;
export const nextRowKey = (): string => `r${++rowCounter}`;

export const newRow = (over: Partial<TemplateRow> = {}): TemplateRow => ({
  key: nextRowKey(), code: '', section: '', title: '', description: '', priority: 'MEDIUM', dueOffsetDays: '', ...over,
});

export interface TemplateItemData {
  id: string;
  code: string | null;
  section: string | null;
  title: string;
  description: string;
  priority: PbcItemPriority;
  dueOffsetDays: number | null;
}

export function rowsFromItems(items: readonly TemplateItemData[]): TemplateRow[] {
  return items.map((i) => newRow({
    id: i.id, code: i.code ?? '', section: i.section ?? '', title: i.title, description: i.description, priority: i.priority,
    dueOffsetDays: i.dueOffsetDays === null ? '' : String(i.dueOffsetDays),
  }));
}

/** Plazo en días: vacío = «la fecha del paquete». Entero entre -365 y 365. Devuelve `undefined` si no vale. */
export function parseOffset(text: string): number | null | undefined {
  const t = text.trim();
  if (t === '') return null;
  if (!/^[+-]?\d+$/.test(t)) return undefined;
  const n = Number(t);
  return n >= TEMPLATE_LIMITS.minOffsetDays && n <= TEMPLATE_LIMITS.maxOffsetDays ? n : undefined;
}

/** Errores de una fila, en español (vacío = la fila está bien). */
export function rowErrors(row: TemplateRow): string[] {
  const out: string[] = [];
  if (!row.title.trim()) out.push('Escribe el título.');
  else if (row.title.trim().length > TEMPLATE_LIMITS.title) out.push(`El título no puede pasar de ${TEMPLATE_LIMITS.title} caracteres.`);
  if (row.code.trim().length > TEMPLATE_LIMITS.code) out.push(`El código no puede pasar de ${TEMPLATE_LIMITS.code} caracteres.`);
  if (row.section.trim().length > TEMPLATE_LIMITS.section) out.push(`La sección no puede pasar de ${TEMPLATE_LIMITS.section} caracteres.`);
  if (row.description.length > TEMPLATE_LIMITS.itemDescription) out.push(`La descripción no puede pasar de ${TEMPLATE_LIMITS.itemDescription} caracteres.`);
  if (parseOffset(row.dueOffsetDays) === undefined) out.push(`El plazo debe ser un número entero de días entre ${TEMPLATE_LIMITS.minOffsetDays} y ${TEMPLATE_LIMITS.maxOffsetDays}.`);
  return out;
}

/** Errores de todas las filas por clave de fila. Solo trae las que tienen errores. */
export function validateRows(rows: readonly TemplateRow[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const r of rows) {
    const e = rowErrors(r);
    if (e.length > 0) out.set(r.key, e);
  }
  return out;
}

export interface TemplateItemPayload {
  id?: string;
  code?: string;
  section?: string;
  title: string;
  description: string;
  priority: PbcItemPriority;
  dueOffsetDays: number | null;
}

/** Lista para `PUT /pbc-templates/:id/items` (o para crear): el orden de las filas es el orden de la plantilla. Supone que `validateRows` no dio errores. */
export function rowsToPayload(rows: readonly TemplateRow[]): TemplateItemPayload[] {
  return rows.map((r) => ({
    ...(r.id ? { id: r.id } : {}),
    ...(r.code.trim() ? { code: r.code.trim() } : {}),
    ...(r.section.trim() ? { section: r.section.trim() } : {}),
    title: r.title.trim(),
    description: r.description,
    priority: r.priority,
    dueOffsetDays: parseOffset(r.dueOffsetDays) ?? null,
  }));
}

/** Mueve la fila `key` una posición (-1 arriba, +1 abajo). Devuelve la misma lista si ya está en el extremo. */
export function moveRow<T extends { key: string }>(rows: readonly T[], key: string, dir: -1 | 1): T[] {
  const i = rows.findIndex((r) => r.key === key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= rows.length) return [...rows];
  const out = [...rows];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** ¿Hay cambios sin guardar en las filas respecto de lo que trajo el servidor? */
export function rowsChanged(original: readonly TemplateRow[], current: readonly TemplateRow[]): boolean {
  if (original.length !== current.length) return true;
  const sig = (r: TemplateRow) => [r.id ?? '', r.code, r.section, r.title, r.description, r.priority, r.dueOffsetDays].join('\u0001');
  return original.some((r, i) => sig(r) !== sig(current[i]));
}

// ─── Subtipos ─────────────────────────────────────────────────────────────────
/** «a, b ,, A» → ['a', 'b']: sin vacíos ni repetidos (sin distinguir mayúsculas), hasta 20 de 40 caracteres. Devuelve también lo que sobró. */
export function parseSubtypes(text: string): { subtypes: string[]; error: string | null } {
  const seen = new Set<string>();
  const subtypes: string[] = [];
  for (const raw of text.split(/[,;\n]/)) {
    const s = raw.trim();
    if (!s) continue;
    const k = s.toLocaleLowerCase('es');
    if (seen.has(k)) continue;
    seen.add(k);
    subtypes.push(s);
  }
  const tooLong = subtypes.find((s) => s.length > TEMPLATE_LIMITS.maxSubtypeLength);
  if (tooLong) return { subtypes, error: `Cada subtipo admite hasta ${TEMPLATE_LIMITS.maxSubtypeLength} caracteres («${tooLong.slice(0, 20)}…»).` };
  if (subtypes.length > TEMPLATE_LIMITS.maxSubtypes) return { subtypes, error: `Máximo ${TEMPLATE_LIMITS.maxSubtypes} subtipos.` };
  return { subtypes, error: null };
}

export const subtypesToText = (subtypes: readonly string[]): string => subtypes.join(', ');

/** Resumen de los tipos de una plantilla para la lista: «Cualquier tipo» o las etiquetas del catálogo. */
export function auditTypesLabel(types: readonly string[], labelOf: (value: string) => string): string {
  return types.length === 0 ? 'Cualquier tipo' : types.map(labelOf).join(' · ');
}
