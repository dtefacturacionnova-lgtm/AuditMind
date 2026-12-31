/**
 * Valor de una columna de una tabla de papel. La pantalla guarda el encabezado abreviado («Diferencia» en vez de «Diferencia ($)»)
 * y algunas tablas ya guardadas traen la ayuda pegada al último encabezado («Estado. # AJE con formato…»).
 * Devuelve el primer valor **no vacío** entre los nombres pedidos.
 */
export function celda(row: Record<string, unknown>, ...nombres: string[]): string {
  const texto = (v: unknown): string => (v == null ? '' : String(v)).trim();
  for (const nombre of nombres) {
    const corto = nombre.split('(')[0].trim();
    for (const clave of Object.keys(row)) {
      if (clave === nombre || clave === corto || clave.startsWith(`${nombre}. `) || clave.startsWith(`${corto} (`)) {
        const valor = texto(row[clave]);
        if (valor) return valor;
      }
    }
  }
  return '';
}
