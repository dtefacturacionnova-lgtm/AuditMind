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
  Object.keys(f).filter((k) => !k.startsWith('_') && k !== 'id' && k !== 'attachments').sort()
    .map((k) => {
      const texto = String(f[k] ?? '').trim();
      return [k, texto !== '' && !Number.isNaN(Number(texto)) ? Number(texto) : texto];
    }),
);

/** En cédulas y tablas por cuenta, la cuenta identifica la fila aunque cambien sus cifras o su identificador. */
const cuentaDe = (f: Fila) => String(f['cuenta'] ?? f['Código'] ?? '').trim();

/**
 * `porFila` son los adjuntos de las cédulas analíticas (`content.accountScheduleEvidence`): una fila con adjuntos solo allí
 * también tiene evidencia.
 */
export function conservarAdjuntosEnFilas(actual: unknown, restaurado: unknown, porFila: Fila = {}): unknown {
  if (!Array.isArray(actual)) return restaurado;
  const vigentes = actual.filter(esFila);
  const conEvidencia = (f: Fila) => tieneAdjuntos(f)
    || !!(porFila[String(idDe(f) ?? '')] as { attachments?: unknown[] } | undefined)?.attachments?.length;
  if (!Array.isArray(restaurado)) {
    const conSoporte = vigentes.filter(conEvidencia);
    if (!conSoporte.length) return restaurado;
    return restaurado === undefined ? conSoporte : actual;
  }

  const usadas = new Set<Fila>();
  const pareja = new Map<unknown, Fila>();
  // De la señal más segura a la más débil; cada fila de hoy se usa una sola vez.
  const criterios: Array<(hoy: Fila, fila: Fila) => boolean> = [
    (hoy, fila) => !!idDe(fila) && idDe(hoy) === idDe(fila),
    (hoy, fila) => !!cuentaDe(fila) && cuentaDe(hoy) === cuentaDe(fila),
    (hoy, fila) => !idDe(fila) && datos(hoy) === datos(fila),
  ];
  for (const coincide of criterios) {
    for (const fila of restaurado) {
      if (!esFila(fila) || pareja.has(fila)) continue;
      const hoy = vigentes.find((v) => !usadas.has(v) && coincide(v, fila));
      if (hoy) { usadas.add(hoy); pareja.set(fila, hoy); }
    }
  }

  const filas = restaurado.map((fila) => {
    const hoy = pareja.get(fila);
    if (!hoy || !esFila(fila)) return fila;
    const salida: Fila = { ...fila };
    // El identificador vigente manda: con él están guardados los adjuntos.
    for (const clave of ['id', '_id']) if (hoy[clave]) salida[clave] = hoy[clave];
    for (const c of CAMPOS_ADJUNTOS) {
      if (hoy[c] !== undefined) salida[c] = hoy[c];
      else delete salida[c];
    }
    return salida;
  });
  return [...filas, ...vigentes.filter((v) => !usadas.has(v) && conEvidencia(v))];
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
