/**
 * «Insertar en el papel» del COSO IA: qué secciones del PT-COSO toca la inserción y cuáles
 * ya tienen contenido del auditor. La IA solo propone; sin confirmación no se pisa nada.
 */

export interface CosoInsertTarget {
  /** Clave de la sección del papel (S1_EVAL … S5_EVAL, S6, S7, S8, S9). */
  key: string;
  /** Nombre que ve el auditor. */
  label: string;
  /** La sección ya trae algo escrito o elegido por el auditor. */
  hasContent: boolean;
}

export type CosoInsertMode = 'empty' | 'all';

export const COSO_INSERT_SECTIONS: { key: string; label: string }[] = [
  { key: 'S1_EVAL', label: 'Evaluación — Entorno de Control' },
  { key: 'S2_EVAL', label: 'Evaluación — Evaluación de Riesgos' },
  { key: 'S3_EVAL', label: 'Evaluación — Actividades de Control' },
  { key: 'S4_EVAL', label: 'Evaluación — Información y Comunicación' },
  { key: 'S5_EVAL', label: 'Evaluación — Actividades de Monitoreo' },
  { key: 'S6',      label: 'Evaluación global del SCI' },
  { key: 'S7',      label: 'Implicación en el enfoque de auditoría' },
  { key: 'S8',      label: 'Deficiencias comunicables a la gerencia' },
  { key: 'S9',      label: 'Conclusión del auditor' },
];

/** ¿Hay algo escrito? Texto no vacío, opción elegida o una tabla con al menos una celda llena (la columna «#» y las claves internas «_» no cuentan). */
export function sectionHasContent(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (typeof value === 'number' || typeof value === 'boolean') return true;
  if (Array.isArray(value)) return value.some(row => sectionHasContent(row));
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).some(([k, v]) => k !== '#' && !k.startsWith('_') && sectionHasContent(v));
  }
  return false;
}

export function planCosoInsert(sections: { sectionKey: string; value?: unknown }[] | undefined): CosoInsertTarget[] {
  const byKey = new Map((sections ?? []).map(s => [s.sectionKey, s.value]));
  return COSO_INSERT_SECTIONS.map(t => ({ ...t, hasContent: sectionHasContent(byKey.get(t.key)) }));
}

/** Claves que se escribirán: «empty» respeta lo que ya escribió el auditor; «all» reemplaza todo. */
export function keysToWrite(targets: CosoInsertTarget[], mode: CosoInsertMode): string[] {
  return targets.filter(t => mode === 'all' || !t.hasContent).map(t => t.key);
}
