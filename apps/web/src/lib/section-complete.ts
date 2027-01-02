// Regla única de «sección completa». Hay una copia idéntica en la API (working-papers/section-complete.ts) y en la web
// (lib/section-complete.ts); section-complete.spec.ts falla si dejan de ser iguales.

export interface SectionState {
  fieldType: string;
  value: unknown;
  /** Solo para el cuadro de procedimientos, que se guarda aparte: ver `isProgramDone`. */
  gridDone?: boolean;
  linkedFrom?: { keyColumns: string[] } | null;
}

const isBlank = (v: unknown): boolean =>
  v === null || v === undefined || (typeof v === 'string' && !v.replace(/<[^>]*>|&nbsp;/g, '').trim());

/** ¿Hay algo escrito? Las claves internas y las columnas que se llenan desde otra tabla no cuentan. */
function hasContent(v: unknown, ignore: readonly string[] = []): boolean {
  if (Array.isArray(v)) return v.some((x) => hasContent(x, ignore));
  if (v && typeof v === 'object') return Object.entries(v).some(([k, x]) => !k.startsWith('_') && k !== 'id' && !ignore.includes(k) && hasContent(x));
  return v !== false && !isBlank(v);
}

function parsed(v: unknown): unknown {
  if (typeof v !== 'string' || !/^\s*[[{]/.test(v)) return v;
  try { return JSON.parse(v); } catch { return v; }
}

export function isSectionComplete(s: SectionState): boolean {
  const v = parsed(s.value);
  switch (s.fieldType) {
    case 'PROCEDURE_GRID': return !!s.gridDone;
    case 'BOOLEAN':        return typeof v === 'boolean' || v === 'true' || v === 'false';
    case 'NUMBER':
    case 'CURRENCY':
    case 'PERCENTAGE':     return !isBlank(v) && Number.isFinite(Number(String(v).replace(/[$,%\s]/g, '')));
    case 'CHECKLIST': {
      const items = (v as { items?: { value?: string }[] } | null)?.items;
      return Array.isArray(items) && items.length > 0 && items.every((i) => !isBlank(i.value));
    }
    default: return hasContent(v, s.linkedFrom?.keyColumns);
  }
}

/** Un programa está terminado cuando tiene procedimientos y cada uno no aplica, está completado o tiene todas sus actividades concluidas. */
export function isProgramDone(procedures: { status: string; steps: { conclusion: string }[] }[]): boolean {
  return procedures.length > 0 && procedures.every((p) =>
    p.status === 'NA' || p.status === 'COMPLETED' || (p.steps.length > 0 && p.steps.every((s) => s.conclusion !== 'PENDING')));
}
