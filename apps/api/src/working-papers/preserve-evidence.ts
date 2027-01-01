/**
 * Restaurar una versión devuelve textos y cifras, no la evidencia: los documentos adjuntos se quedan como están hoy, y no se
 * elimina ninguna fila que tenga uno aunque la versión restaurada todavía no la tuviera.
 */
type Fila = Record<string, unknown>;

const CAMPOS_ADJUNTOS = ['attachments', '_attachments'] as const;

const esFila = (v: unknown): v is Fila => !!v && typeof v === 'object' && !Array.isArray(v);
const idDe = (f: Fila) => (f['_id'] ?? f['id']) as unknown;

const tieneAdjuntos = (f: Fila) => CAMPOS_ADJUNTOS.some((c) => {
  const v = f[c];
  return Array.isArray(v) ? v.length > 0 : typeof v === 'string' && v.trim() !== '' && v.trim() !== '[]';
});

const datos = (f: Fila) => JSON.stringify(
  Object.keys(f).filter((k) => !k.startsWith('_') && k !== 'id' && k !== 'attachments').sort().map((k) => [k, f[k]]),
);

export function conservarAdjuntosEnFilas(actual: unknown, restaurado: unknown): unknown {
  if (!Array.isArray(actual)) return restaurado;
  const vigentes = actual.filter(esFila);
  if (!Array.isArray(restaurado)) {
    const conSoporte = vigentes.filter(tieneAdjuntos);
    if (!conSoporte.length) return restaurado;
    return restaurado === undefined ? conSoporte : actual;
  }

  const usadas = new Set<Fila>();
  const filas = restaurado.map((fila) => {
    if (!esFila(fila)) return fila;
    const id = idDe(fila);
    const hoy = vigentes.find((v) => !usadas.has(v) && (id ? idDe(v) === id : datos(v) === datos(fila)));
    if (!hoy) return fila;
    usadas.add(hoy);
    const salida: Fila = { ...fila };
    if (!id && hoy['_id']) salida['_id'] = hoy['_id'];
    for (const c of CAMPOS_ADJUNTOS) {
      if (hoy[c] !== undefined) salida[c] = hoy[c];
      else delete salida[c];
    }
    return salida;
  });
  return [...filas, ...vigentes.filter((v) => !usadas.has(v) && tieneAdjuntos(v))];
}

export function conservarAdjuntosEnContenido(actual: Fila, restaurado: Fila): Fila {
  const salida: Fila = { ...restaurado };
  for (const clave of ['procedures', 'documentEvidence']) {
    const filas = conservarAdjuntosEnFilas(actual[clave], restaurado[clave]);
    if (filas !== undefined) salida[clave] = filas;
  }
  // Los adjuntos de las cédulas analíticas se guardan aparte, por fila: manda lo actual.
  if (actual['accountScheduleEvidence'] !== undefined) salida['accountScheduleEvidence'] = actual['accountScheduleEvidence'];
  return salida;
}
