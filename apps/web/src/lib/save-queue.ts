// Cola de guardado de las secciones de un papel: agrupa las teclas, envía de a una por sección y nunca pierde lo escrito.

export type EstadoGuardado = 'pendiente' | 'guardando' | 'error';

export interface Pendiente {
  value:  unknown;
  estado: EstadoGuardado;
  error?: unknown;
}

interface Entrada extends Pendiente {
  version: number;
  enVuelo: boolean;
  timer?:  ReturnType<typeof setTimeout>;
  espera:  Array<{ version: number; ok: () => void; falla: (e: unknown) => void }>;
}

export function createSaveQueue(opciones: {
  save:     (key: string, value: unknown) => Promise<unknown>;
  onChange: () => void;
  delayMs?: number;
}) {
  const { save, onChange, delayMs = 800 } = opciones;
  const entradas = new Map<string, Entrada>();

  function detener(e: Entrada) {
    if (e.timer !== undefined) clearTimeout(e.timer);
    e.timer = undefined;
  }

  async function enviar(key: string): Promise<void> {
    const e = entradas.get(key);
    if (!e) return;
    detener(e);
    if (e.enVuelo) return; // al terminar el envío en curso sale de inmediato lo más reciente
    e.enVuelo = true;
    e.estado = 'guardando';
    e.error = undefined;
    const version = e.version;
    onChange();
    let fallo: { error: unknown } | null = null;
    try {
      await save(key, e.value);
    } catch (error) {
      fallo = { error };
    }
    e.enVuelo = false;
    const hayMasNuevo = e.version > version;
    if (!fallo) {
      const listos = e.espera.filter(w => w.version <= version);
      e.espera = e.espera.filter(w => w.version > version);
      if (!hayMasNuevo) entradas.delete(key);
      else e.estado = 'pendiente';
      listos.forEach(w => w.ok());
    } else if (hayMasNuevo) {
      e.estado = 'pendiente';
    } else {
      e.estado = 'error';
      e.error = fallo.error;
      const todos = e.espera;
      e.espera = [];
      todos.forEach(w => w.falla(fallo.error));
    }
    onChange();
    // Lo que se escribió mientras se enviaba sale ahora, salvo que aún se esté escribiendo (hay temporizador).
    if (hayMasNuevo && entradas.get(key) === e && e.timer === undefined) void enviar(key);
  }

  return {
    /** Programa el guardado. La promesa termina cuando este valor (o uno posterior) quede guardado. */
    push(key: string, value: unknown): Promise<void> {
      const e: Entrada = entradas.get(key) ?? { value, estado: 'pendiente', version: 0, enVuelo: false, espera: [] };
      entradas.set(key, e);
      e.value = value;
      e.version++;
      if (!e.enVuelo) { e.estado = 'pendiente'; e.error = undefined; }
      detener(e);
      e.timer = setTimeout(() => { e.timer = undefined; void enviar(key); }, delayMs);
      const promesa = new Promise<void>((ok, falla) => e.espera.push({ version: e.version, ok, falla }));
      promesa.catch(() => {}); // quien no espera la respuesta ya ve el aviso en pantalla
      onChange();
      return promesa;
    },
    /** Envía ya lo que esté esperando (al salir de un campo o al cerrar el papel). */
    flush(): void {
      for (const [key, e] of entradas) if (e.timer !== undefined) void enviar(key);
    },
    /** Reintenta lo que falló. */
    retry(): void {
      for (const [key, e] of entradas) if (e.estado === 'error') void enviar(key);
    },
    get(key: string): Pendiente | undefined {
      return entradas.get(key);
    },
    all(): Array<[string, Pendiente]> {
      return [...entradas];
    },
  };
}
