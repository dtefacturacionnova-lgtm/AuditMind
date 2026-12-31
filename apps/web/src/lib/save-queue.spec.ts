import { createSaveQueue } from './save-queue';

const vacio = () => new Promise<void>(r => setImmediate(r));

function armar() {
  const enviados: unknown[] = [];
  const respuestas: Array<{ ok: () => void; falla: (e: Error) => void }> = [];
  const cola = createSaveQueue({
    save: (_k, v) => { enviados.push(v); return new Promise<void>((ok, falla) => respuestas.push({ ok, falla })); },
    onChange: () => {},
    delayMs: 10,
  });
  return { cola, enviados, respuestas };
}

describe('cola de guardado', () => {
  it('agrupa las teclas y envía solo lo último al salir del campo', () => {
    const { cola, enviados } = armar();
    cola.push('S1', 'a'); cola.push('S1', 'ab'); cola.push('S1', 'abc');
    cola.flush();
    expect(enviados).toEqual(['abc']);
  });

  it('nunca manda dos envíos a la vez: lo nuevo sale cuando termina el anterior', async () => {
    const { cola, enviados, respuestas } = armar();
    cola.push('S1', 'a'); cola.flush();
    cola.push('S1', 'ab'); cola.flush();
    expect(enviados).toEqual(['a']);
    expect(cola.get('S1')?.value).toBe('ab'); // la pantalla sigue mostrando lo escrito
    respuestas[0].ok(); await vacio();
    expect(enviados).toEqual(['a', 'ab']);
    respuestas[1].ok(); await vacio();
    expect(cola.get('S1')).toBeUndefined();
  });

  it('si falla conserva el texto, avisa a quien esperaba y permite reintentar', async () => {
    const { cola, enviados, respuestas } = armar();
    const espera = cola.push('S1', 'texto'); cola.flush();
    respuestas[0].falla(new Error('sin red'));
    await expect(espera).rejects.toThrow('sin red');
    expect(cola.get('S1')).toMatchObject({ value: 'texto', estado: 'error' });
    cola.retry();
    expect(enviados).toEqual(['texto', 'texto']);
    respuestas[1].ok(); await vacio();
    expect(cola.get('S1')).toBeUndefined();
  });

  it('cada sección lleva su propia cola', () => {
    const { cola, enviados } = armar();
    cola.push('S1', 1); cola.push('S2', 2); cola.flush();
    expect(enviados).toEqual([1, 2]);
  });
});
