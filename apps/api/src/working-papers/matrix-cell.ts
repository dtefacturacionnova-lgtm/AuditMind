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

/** Encabezado con el que esa tabla ya guarda la columna (completo o abreviado); sin filas, como lo guarda la pantalla. */
export function columnaEn(row: Record<string, unknown>, nombre: string): string {
  const corto = (s: string) => s.split('(')[0].trim();
  const opciones = /\(([^)]+)\)$/.exec(nombre)?.[1].split('/').map((s) => s.trim()).filter(Boolean) ?? [];
  const completo = opciones.length >= 2 && opciones.length <= 6 && opciones.every((o) => o.length <= 14 && !/[.,;:]/.test(o));
  return Object.keys(row).find((k) => k === nombre) ?? Object.keys(row).find((k) => corto(k) === corto(nombre)) ?? (completo ? nombre : corto(nombre) || nombre);
}
