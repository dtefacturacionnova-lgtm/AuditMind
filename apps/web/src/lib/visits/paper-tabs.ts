/**
 * Pestañas de un papel inteligente (lógica pura, para poder probar que la pestaña «Visitas» NO cambia nada donde no corresponde).
 * Regla de diseño (docs/visitas-auditoria-financiera-propuesta.md §8.3): un papel sin visitas se ve EXACTAMENTE como antes.
 */

export const VISITS_TAB = 'Visitas';
export const VISITS_PAPER_CODE = 'PT-FIN-B00';

/**
 * Las pestañas que se muestran: las que declaran las secciones del papel, en su orden, y —solo en B-00, solo si el papel ya tiene pestañas y
 * solo si el tipo de encargo admite visitas— «Visitas» al final.
 */
export function paperTabs(opts: { paperCode: string | null | undefined; sectionTabs: string[]; visitsSupported: boolean | undefined }): string[] {
  const show = opts.paperCode === VISITS_PAPER_CODE && opts.sectionTabs.length > 0 && opts.visitsSupported === true;
  return show ? [...opts.sectionTabs, VISITS_TAB] : opts.sectionTabs;
}

/** La pestaña activa: la elegida si existe; si no, la primera. Con una sola pestaña (o ninguna) no hay barra de pestañas y se muestra todo. */
export function effectiveTab(tabs: string[], active: string | null | undefined): string | null {
  return tabs.length > 1 ? (active && tabs.includes(active) ? active : tabs[0]) : null;
}
