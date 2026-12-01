/**
 * Tamaño de papel de los PDF y de la impresión: **Carta** (8.5 × 11 in) u **Oficio** (8.5 × 13 in). En Latinoamérica no se usa A4 (decisión del usuario,
 * 2026-11-30). La elección vive en el navegador (`localStorage`, clave `nc-paper`), igual que el tema; sin elegir, carta. Los PDF que arma la API reciben
 * `?papel=oficio` (apps/api/src/pdf/paper.ts) y las hojas que se imprimen desde el navegador usan el mismo tamaño en su `@page`.
 * Lógica pura, con pruebas; el hook y el selector están aparte.
 */
export type PaperChoice = 'carta' | 'oficio';

export const PAPER_CHOICES: readonly PaperChoice[] = ['carta', 'oficio'];
export const PAPER_STORAGE_KEY = 'nc-paper';
export const DEFAULT_PAPER: PaperChoice = 'carta';
export const PAPER_LABELS: Readonly<Record<PaperChoice, string>> = { carta: 'Carta', oficio: 'Oficio' };
export const PAPER_SIZES: Readonly<Record<PaperChoice, string>> = { carta: '8.5 × 11 in', oficio: '8.5 × 13 in' };
/** Evento de la ventana que avisa a las pantallas abiertas cuando cambia la elección en esta misma pestaña. */
export const PAPER_CHANGE_EVENT = 'nc-paper-change';

export function parsePaperChoice(value: unknown): PaperChoice {
  return value === 'oficio' ? 'oficio' : DEFAULT_PAPER;
}

export function readPaper(storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): PaperChoice {
  try { return parsePaperChoice(storage?.getItem(PAPER_STORAGE_KEY)); } catch { return DEFAULT_PAPER; }
}

export function storePaper(choice: PaperChoice, storage: Pick<Storage, 'setItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): void {
  try { storage?.setItem(PAPER_STORAGE_KEY, choice); } catch { /* navegador sin almacenamiento: la elección vale solo en esta pestaña */ }
}

/** Agrega `papel=oficio` a la ruta de una descarga de PDF (con o sin parámetros). Con carta no agrega nada: es lo que la API entiende por defecto. */
export function withPaper(path: string, choice: PaperChoice = readPaper()): string {
  if (choice !== 'oficio') return path;
  return `${path}${path.includes('?') ? '&' : '?'}papel=oficio`;
}

/** Valor de `@page { size: … }` para las hojas que se imprimen desde el navegador. */
export function printPageSize(choice: PaperChoice): string {
  return choice === 'oficio' ? '8.5in 13in' : 'Letter';
}
