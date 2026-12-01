/**
 * Tamaño de papel de los PDF. En Latinoamérica se imprime en **carta** u **oficio**, no en A4 (decisión del usuario, 2026-11-30).
 * Carta: 8.5 × 11 in. Oficio: 8.5 × 13 in (no es el «Legal» de 8.5 × 14 de EE. UU.: lo confirmó el usuario).
 * La web lo manda como `?papel=oficio` (preferencia guardada en el navegador); cualquier otro valor o ninguno es carta.
 */
export type PaperFormat = 'Letter' | 'Oficio';

export const PAPER_FORMATS: readonly PaperFormat[] = ['Letter', 'Oficio'];

/** Medidas en pulgadas. */
export const PAPER_IN: Readonly<Record<PaperFormat, { width: number; height: number }>> = {
  Letter: { width: 8.5, height: 11 },
  Oficio: { width: 8.5, height: 13 },
};

/** Valor del parámetro `papel` de la dirección → formato. Solo «oficio» (sin importar mayúsculas) cambia el valor por defecto. */
export function parsePaper(value: unknown): PaperFormat {
  return typeof value === 'string' && value.trim().toLowerCase() === 'oficio' ? 'Oficio' : 'Letter';
}

/** Para `@page { size: … }` y para Puppeteer: las pulgadas exactas de cada formato. */
export function pageSizeCss(format: PaperFormat): string {
  return format === 'Letter' ? 'Letter' : `${PAPER_IN.Oficio.width}in ${PAPER_IN.Oficio.height}in`;
}

const MM_PER_IN = 25.4;
/** Márgenes verticales de todo PDF (superior 22 mm + inferior 20 mm) y holgura que evita una segunda página casi vacía tras la portada. */
const MARGINS_MM = 22 + 20;
const COVER_SLACK_MM = 7;

/** Alto de la portada en mm: el alto útil de la página menos una holgura. Carta 230 mm; oficio 280 mm. */
export function coverHeightMm(format: PaperFormat): number {
  return Math.floor(PAPER_IN[format].height * MM_PER_IN - MARGINS_MM - COVER_SLACK_MM);
}
