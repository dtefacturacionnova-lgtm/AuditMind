/** Un vínculo guarda sus secciones como «S1», «S1.a» o «S2,S4»: se compara la sección exacta («S1» no reacciona a S10). */
export function linkSections(field: string): string[] {
  return field.split(',').map(f => f.trim().split('.')[0]).filter(Boolean);
}
