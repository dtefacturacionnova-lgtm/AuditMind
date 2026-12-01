import { PortalApiError } from '../portal-api';
import {
  MAX_AUTO_RETRIES, activeCount, activeOfItem, classifyUploadError, drainQueue, isDuplicateInQueue, makeEntry, queueReducer,
  type DrainDeps, type QueueAction, type QueueEntry,
} from './upload-queue';

type F = { name: string; size: number };
type E = QueueEntry<F>;
const f = (name: string, size = 100): F => ({ name, size });
const entry = (name: string, itemId: string | null = 'i1', over: Partial<E> = {}): E => ({ ...makeEntry(f(name), itemId, `k-${name}`, 1000), ...over });

describe('reductor de la cola', () => {
  it('agrega, empieza, espera, reencola, falla y quita', () => {
    let q: E[] = queueReducer<E>([], { type: 'ADD', entries: [entry('a'), entry('b')] });
    expect(q.map((e) => e.status)).toEqual(['queued', 'queued']);
    q = queueReducer(q, { type: 'START', key: 'k-a' });
    expect(q[0].status).toBe('uploading');
    q = queueReducer(q, { type: 'WAIT', key: 'k-a', until: 5000 });
    expect(q[0]).toMatchObject({ status: 'waiting', attempts: 1, waitUntil: 5000 });
    q = queueReducer(q, { type: 'REQUEUE', key: 'k-a' });
    expect(q[0]).toMatchObject({ status: 'queued', attempts: 1 }); // el reintento automático no borra la cuenta
    q = queueReducer(q, { type: 'REQUEUE', key: 'k-a', resetAttempts: true });
    expect(q[0].attempts).toBe(0);
    q = queueReducer(q, { type: 'FAIL', key: 'k-b', message: 'boom', maybeReceived: true });
    expect(q[1]).toMatchObject({ status: 'error', error: 'boom', maybeReceived: true });
    q = queueReducer(q, { type: 'REMOVE', key: 'k-b' });
    expect(q.map((e) => e.key)).toEqual(['k-a']);
  });

  it('una acción sobre una entrada que ya no existe no hace nada ni rompe', () => {
    const q = [entry('a')];
    for (const a of [{ type: 'START', key: 'x' }, { type: 'REQUEUE', key: 'x' }, { type: 'FAIL', key: 'x', message: 'm' }, { type: 'WAIT', key: 'x', until: 1 }, { type: 'REMOVE', key: 'x' }] as QueueAction[]) {
      expect(queueReducer(q, a)).toEqual(q);
    }
  });

  it('un archivo con problema local entra ya con error y sin nada que reintentar', () => {
    const e = makeEntry(f('x.exe'), 'i1', 'k', 5, 'Solo se aceptan PDF…');
    expect(e).toMatchObject({ status: 'error', local: true, error: 'Solo se aceptan PDF…' });
  });

  it('elegir dos veces el mismo archivo para el mismo requerimiento no lo duplica; en otro requerimiento sí', () => {
    const q = [entry('a')];
    expect(isDuplicateInQueue(q, 'i1', f('a'))).toBe(true);
    expect(isDuplicateInQueue(q, 'i2', f('a'))).toBe(false);
    expect(isDuplicateInQueue(q, 'i1', f('a', 999))).toBe(false);
    expect(isDuplicateInQueue([entry('a', 'i1', { status: 'error' })], 'i1', f('a'))).toBe(false); // uno con error se puede volver a elegir
  });

  it('cuenta lo que sigue en curso, por requerimiento o en total', () => {
    const q = [entry('a'), entry('b', 'i2'), entry('c', 'i1', { status: 'error' }), entry('d', null, { status: 'uploading' })];
    expect(activeCount(q)).toBe(3);
    expect(activeCount(q, 'i1')).toBe(1);
    expect(activeCount(q, null)).toBe(1);
    expect(activeOfItem(q, 'i1').map((e) => e.name)).toEqual(['a']);
  });
});

describe('qué hacer ante el error de una subida', () => {
  const e = (status: number, message = '', reason?: string) => new PortalApiError(status, message, reason);

  it('401: la sesión venció (pausa y pide el código); nunca un error del archivo', () => {
    expect(classifyUploadError(e(401, 'x'), 0)).toEqual({ kind: 'session' });
  });

  it('404/410 del enlace cierran; el 404 del requerimiento solo falla ese archivo', () => {
    expect(classifyUploadError(e(404, 'Solicitud no encontrada o token inválido'), 0)).toEqual({ kind: 'terminal', reason: 'invalid' });
    expect(classifyUploadError(e(410, 'venció'), 0)).toEqual({ kind: 'terminal', reason: 'expired' });
    expect(classifyUploadError(e(404, 'Requerimiento no encontrado'), 0)).toMatchObject({ kind: 'fail' });
  });

  it('429: espera y reintenta (lo que pide el servidor, o 20 s, 40 s, 60 s) hasta 3 veces y luego deja reintentar a mano', () => {
    expect(classifyUploadError(e(429, 'Espera 30 segundos'), 0)).toEqual({ kind: 'retry', waitMs: 30_000 });
    expect(classifyUploadError(e(429, 'Espera 500 segundos'), 0)).toEqual({ kind: 'retry', waitMs: 60_000 });
    expect(classifyUploadError(e(429, 'Too Many Requests'), 0)).toEqual({ kind: 'retry', waitMs: 20_000 });
    expect(classifyUploadError(e(429, 'Too Many Requests'), 1)).toEqual({ kind: 'retry', waitMs: 40_000 });
    expect(classifyUploadError(e(429, 'Too Many Requests'), 2)).toEqual({ kind: 'retry', waitMs: 60_000 });
    expect(classifyUploadError(e(429, 'x'), MAX_AUTO_RETRIES)).toMatchObject({ kind: 'retry-exhausted' });
  });

  it('sin red: no se sabe si llegó (se comprobará antes de reintentar) y se detiene la cola', () => {
    expect(classifyUploadError(e(0, 'sin red'), 0)).toMatchObject({ kind: 'stop', maybeReceived: true });
    expect(classifyUploadError(e(504, 'tiempo'), 0)).toMatchObject({ kind: 'fail', maybeReceived: true });
    expect(classifyUploadError(e(502, 'tiempo'), 0)).toMatchObject({ kind: 'fail', maybeReceived: true });
  });

  it('antivirus, tipo, tope y bloqueo: el mensaje del servidor llega tal cual y NO se marca como «pudo llegar»', () => {
    expect(classifyUploadError(e(422, 'El archivo fue rechazado por el antivirus.'), 0)).toEqual({ kind: 'fail', message: 'El archivo fue rechazado por el antivirus.', maybeReceived: false });
    expect(classifyUploadError(e(503, 'Antivirus no disponible'), 0)).toMatchObject({ kind: 'fail', maybeReceived: false });
    expect(classifyUploadError(e(423, 'Bloqueado', 'locked-permanent'), 0)).toMatchObject({ kind: 'stop', maybeReceived: false });
  });

  it('un error que no es de la API no se traga en silencio', () => {
    expect(classifyUploadError(new Error('boom'), 0)).toMatchObject({ kind: 'fail' });
  });
});

// ─── El motor, con un servidor de mentira ────────────────────────────────────
function harness(initial: E[], opts: { session?: string | null } = {}) {
  let queue = initial;
  let session: string | null = opts.session === undefined ? 'S1' : opts.session;
  const log: string[] = [];
  const uploaded: string[] = [];
  const sleeps: number[] = [];
  let clock = 1000;
  const script: Record<string, Array<'ok' | PortalApiError>> = {};
  let inFlight = 0;
  let maxInFlight = 0;
  const deps: DrainDeps<E> = {
    getEntries: () => queue,
    getSession: () => session,
    dispatch: (a) => { queue = queueReducer(queue, a); log.push(a.type + (('key' in a) ? `:${a.key}` : '')); },
    upload: async (e, s) => {
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve();
      inFlight--;
      const step = (script[e.name] ?? ['ok']).shift() ?? 'ok';
      log.push(`upload:${e.name}@${s}`);
      if (step !== 'ok') throw step;
      uploaded.push(`${e.name}@${s}`);
    },
    afterUpload: async (e) => { log.push(`refetch:${e.name}`); },
    onSessionExpired: () => { session = null; log.push('session-expired'); },
    onTerminal: (r) => { log.push(`terminal:${r}`); },
    sleep: async (ms) => { sleeps.push(ms); clock += ms; },
    now: () => clock,
    isAlive: () => true,
  };
  return { deps, get queue() { return queue; }, setSession: (s: string | null) => { session = s; }, log, uploaded, sleeps, script, get maxInFlight() { return maxInFlight; } };
}

describe('el motor de subidas', () => {
  it('sube DE A UNO y en orden, refrescando la lista antes de quitar cada entrada', async () => {
    const h = harness([entry('a'), entry('b'), entry('c')]);
    await drainQueue(h.deps);
    expect(h.uploaded).toEqual(['a@S1', 'b@S1', 'c@S1']);
    expect(h.maxInFlight).toBe(1);
    expect(h.queue).toEqual([]);
    expect(h.log.indexOf('refetch:a')).toBeLessThan(h.log.indexOf('REMOVE:k-a'));
    expect(h.log.indexOf('REMOVE:k-a')).toBeLessThan(h.log.indexOf('upload:b@S1'));
  });

  it('ante 429 espera y reintenta el MISMO archivo sin adelantar a los demás; no se sube dos veces', async () => {
    const h = harness([entry('a'), entry('b')]);
    h.script.a = [new PortalApiError(429, 'Espera 12 segundos')];
    await drainQueue(h.deps);
    expect(h.sleeps).toEqual([12_000]);
    expect(h.uploaded).toEqual(['a@S1', 'b@S1']);
    expect(h.queue).toEqual([]);
  });

  it('tras agotar los reintentos automáticos el archivo queda con error y los demás siguen', async () => {
    const h = harness([entry('a'), entry('b')]);
    h.script.a = Array.from({ length: MAX_AUTO_RETRIES + 1 }, () => new PortalApiError(429, 'Too Many Requests'));
    await drainQueue(h.deps);
    expect(h.sleeps).toHaveLength(MAX_AUTO_RETRIES);
    expect(h.queue.map((e) => [e.name, e.status])).toEqual([['a', 'error']]);
    expect(h.uploaded).toEqual(['b@S1']);
  });

  it('SESIÓN VENCIDA a mitad: el archivo vuelve a la cola, se avisa una vez y se pausa sin tocar los demás', async () => {
    const h = harness([entry('a'), entry('b'), entry('c')]);
    h.script.b = [new PortalApiError(401, 'Sesión vencida')];
    await drainQueue(h.deps);
    expect(h.uploaded).toEqual(['a@S1']);
    expect(h.queue.map((e) => [e.name, e.status])).toEqual([['b', 'queued'], ['c', 'queued']]);
    expect(h.log.filter((x) => x === 'session-expired')).toHaveLength(1);
    expect(h.queue[0].error).toBeUndefined();
  });

  it('con la sesión nueva sigue SOLO con lo que faltaba: ningún archivo se sube dos veces ni se pierde', async () => {
    const h = harness([entry('a'), entry('b'), entry('c')]);
    h.script.b = [new PortalApiError(401, 'Sesión vencida')];
    await drainQueue(h.deps);
    await drainQueue(h.deps); // sin sesión: no hace nada
    expect(h.uploaded).toEqual(['a@S1']);
    h.setSession('S2');
    await drainQueue(h.deps);
    expect(h.uploaded).toEqual(['a@S1', 'b@S2', 'c@S2']);
    expect(h.queue).toEqual([]);
  });

  it('sin sesión desde el principio no sube nada', async () => {
    const h = harness([entry('a')], { session: null });
    await drainQueue(h.deps);
    expect(h.uploaded).toEqual([]);
    expect(h.queue[0].status).toBe('queued');
  });

  it('si la sesión vence durante la espera de un 429, no se reintenta con la sesión muerta', async () => {
    const h = harness([entry('a')]);
    h.script.a = [new PortalApiError(429, 'Espera 5 segundos')];
    const sleepOrig = h.deps.sleep;
    h.deps.sleep = async (ms) => { await sleepOrig(ms); h.setSession(null); };
    await drainQueue(h.deps);
    expect(h.uploaded).toEqual([]);
    expect(h.queue[0].status).toBe('queued');
  });

  it('un archivo rechazado (antivirus, tipo) falla solo él y la cola sigue', async () => {
    const h = harness([entry('a'), entry('b')]);
    h.script.a = [new PortalApiError(422, 'El archivo fue rechazado por el antivirus.')];
    await drainQueue(h.deps);
    expect(h.uploaded).toEqual(['b@S1']);
    expect(h.queue).toHaveLength(1);
    expect(h.queue[0]).toMatchObject({ name: 'a', status: 'error', error: 'El archivo fue rechazado por el antivirus.', maybeReceived: false });
  });

  it('sin conexión se detiene (los demás siguen en cola) y el archivo queda marcado «pudo haber llegado»', async () => {
    const h = harness([entry('a'), entry('b')]);
    h.script.a = [new PortalApiError(0, 'sin red')];
    await drainQueue(h.deps);
    expect(h.uploaded).toEqual([]);
    expect(h.queue.map((e) => [e.name, e.status, e.maybeReceived ?? false])).toEqual([['a', 'error', true], ['b', 'queued', false]]);
  });

  it('el enlace vencido o inválido corta todo y lo avisa', async () => {
    const h = harness([entry('a'), entry('b')]);
    h.script.a = [new PortalApiError(410, 'venció')];
    await drainQueue(h.deps);
    expect(h.log).toContain('terminal:expired');
    expect(h.uploaded).toEqual([]);
  });

  it('quitar un archivo mientras espera su reintento no lo resucita', async () => {
    const h = harness([entry('a'), entry('b')]);
    h.script.a = [new PortalApiError(429, 'Espera 5 segundos')];
    const sleepOrig = h.deps.sleep;
    h.deps.sleep = async (ms) => { await sleepOrig(ms); h.deps.dispatch({ type: 'REMOVE', key: 'k-a' }); };
    await drainQueue(h.deps);
    expect(h.uploaded).toEqual(['b@S1']);
  });

  it('un fallo al refrescar la lista no deja la entrada colgada en la cola', async () => {
    const h = harness([entry('a')]);
    h.deps.afterUpload = async () => { throw new Error('red'); };
    await drainQueue(h.deps);
    expect(h.queue).toEqual([]);
    expect(h.uploaded).toEqual(['a@S1']);
  });

  it('la subida va al requerimiento de cada archivo', async () => {
    const h = harness([entry('a', 'i1'), entry('b', null)]);
    const seen: Array<[string, string | null]> = [];
    h.deps.upload = async (e) => { seen.push([e.name, e.itemId]); };
    await drainQueue(h.deps);
    expect(seen).toEqual([['a', 'i1'], ['b', null]]);
  });
});
