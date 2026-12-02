import { PortalApiError, type PortalFile, type PortalItem, type PortalItemStatus } from '../portal-api';
import {
  ITEM_FILE_LIMITS, NOTE_MAX, alreadyOnServer, awaitingItems, canShowDone, classifyOperationError, daysLeft, defaultTab, deliverProblem, deliveredWithoutNote,
  deliveryRounds, doneProblem, dueSentence, fileStateLabel, filterByTab, generalFiles, generalMessages, groupBySection, isDueSoon, isItemGone, isLate,
  itemLimitProblem, messagesOfItem, packageProgress, pendingFilesOfItem, pendingGeneralFiles, plural, salvadorDay, tabCounts, tabOfStatus,
} from './package';

const NOW = new Date('2026-11-12T15:00:00Z'); // 9:00 en El Salvador, 12 de noviembre
const item = (over: Partial<PortalItem> = {}): PortalItem => ({
  id: 'i1', position: 0, code: null, section: null, title: 'Balance', description: '', priority: 'MEDIUM', dueDate: '2026-11-20T00:00:00.000Z',
  status: 'PENDING', submittedAt: null, acceptedAt: null, rejectionReason: null, notApplicableReason: null, rejectionCount: 0, ...over,
});
const withStatus = (s: PortalItemStatus, over: Partial<PortalItem> = {}) => item({ status: s, ...over });
const file = (over: Partial<PortalFile> = {}): PortalFile => ({
  id: 'f1', originalName: 'a.pdf', sizeBytes: 100, messageId: null, submitted: false, createdAt: '2026-11-12T12:00:00Z', itemId: 'i1', round: 0, ...over,
});

describe('fechas: el día es el de El Salvador, no el de UTC', () => {
  it('a las 6 de la tarde local (00:00 UTC del día siguiente) todavía es el mismo día', () => {
    expect(salvadorDay(new Date('2026-11-13T00:30:00Z'))).toBe('2026-11-12');
    expect(salvadorDay(new Date('2026-11-13T06:00:00Z'))).toBe('2026-11-13');
  });

  it('días que faltan: 0 = vence hoy, negativo = ya venció, con la fecha guardada a las 00:00 UTC', () => {
    expect(daysLeft('2026-11-12T00:00:00.000Z', NOW)).toBe(0);
    expect(daysLeft('2026-11-20T00:00:00.000Z', NOW)).toBe(8);
    expect(daysLeft('2026-11-11T00:00:00.000Z', NOW)).toBe(-1);
    // 5:30 de la tarde local del 12: sigue siendo el 12 (con la hora UTC ya sería el 13)
    expect(daysLeft('2026-11-12T00:00:00.000Z', new Date('2026-11-12T23:30:00Z'))).toBe(0);
  });

  it('frases de vencimiento', () => {
    expect(dueSentence(5)).toBe('Vence en 5 días');
    expect(dueSentence(1)).toBe('Vence mañana');
    expect(dueSentence(0)).toBe('Vence hoy');
    expect(dueSentence(-1)).toBe('Venció ayer');
    expect(dueSentence(-4)).toBe('Venció hace 4 días');
  });

  it('atrasado solo si espera al auditado; vence pronto = hoy y los próximos 6 días', () => {
    expect(isLate(withStatus('PENDING', { dueDate: '2026-11-11T00:00:00Z' }), NOW)).toBe(true);
    expect(isLate(withStatus('REJECTED', { dueDate: '2026-11-11T00:00:00Z' }), NOW)).toBe(true); // necesita ajustes Y va tarde
    expect(isLate(withStatus('SUBMITTED', { dueDate: '2026-11-01T00:00:00Z' }), NOW)).toBe(false);
    expect(isLate(withStatus('ACCEPTED', { dueDate: '2026-11-01T00:00:00Z' }), NOW)).toBe(false);
    expect(isLate(withStatus('PENDING', { dueDate: '2026-11-12T00:00:00Z' }), NOW)).toBe(false); // hoy todavía es a tiempo
    expect(isDueSoon(withStatus('PENDING', { dueDate: '2026-11-12T00:00:00Z' }), NOW)).toBe(true);
    expect(isDueSoon(withStatus('PENDING', { dueDate: '2026-11-18T00:00:00Z' }), NOW)).toBe(true);
    expect(isDueSoon(withStatus('PENDING', { dueDate: '2026-11-19T00:00:00Z' }), NOW)).toBe(false);
    expect(isDueSoon(withStatus('SUBMITTED', { dueDate: '2026-11-13T00:00:00Z' }), NOW)).toBe(false);
  });
});

describe('avance del paquete (mismo cálculo que el servidor)', () => {
  it('«no aplica» sale del denominador y solo lo aceptado cuenta como hecho', () => {
    const items = [withStatus('ACCEPTED'), withStatus('SUBMITTED'), withStatus('PENDING'), withStatus('NOT_APPLICABLE'), withStatus('REJECTED')];
    const p = packageProgress(items, NOW);
    expect(p).toMatchObject({ total: 5, applicable: 4, accepted: 1, received: 2, awaiting: 2, toReview: 1, needsFixes: 1, percentAccepted: 25 });
  });

  it('se redondea hacia abajo: 39,9 % nunca es 40 % y 100 % solo si está todo', () => {
    const three = [withStatus('ACCEPTED'), withStatus('ACCEPTED'), withStatus('PENDING')];
    expect(packageProgress(three, NOW).percentAccepted).toBe(66);
    expect(packageProgress([...three.slice(0, 2), withStatus('ACCEPTED')], NOW).percentAccepted).toBe(100);
  });

  it('vacío no tiene porcentaje; todo «no aplica» es 100 %', () => {
    expect(packageProgress([], NOW).percentAccepted).toBeNull();
    expect(packageProgress([withStatus('NOT_APPLICABLE')], NOW).percentAccepted).toBe(100);
  });

  it('cuenta los atrasados entre lo que espera al auditado (incluido lo rechazado con fecha pasada)', () => {
    const p = packageProgress([
      withStatus('OVERDUE', { dueDate: '2026-11-01T00:00:00Z' }), withStatus('REJECTED', { dueDate: '2026-11-01T00:00:00Z' }),
      withStatus('PENDING', { dueDate: '2026-12-01T00:00:00Z' }), withStatus('SUBMITTED', { dueDate: '2026-11-01T00:00:00Z' }),
    ], NOW);
    expect(p.overdue).toBe(2);
  });
});

describe('pestañas y secciones', () => {
  const items = [withStatus('PENDING', { id: 'a' }), withStatus('OVERDUE', { id: 'b' }), withStatus('REJECTED', { id: 'c' }), withStatus('SUBMITTED', { id: 'd' }),
    withStatus('ACCEPTED', { id: 'e' }), withStatus('NOT_APPLICABLE', { id: 'f' })];

  it('cada estado cae en una pestaña; «Aceptados» recoge también los «no aplica»', () => {
    expect(tabOfStatus('PENDING')).toBe('pending');
    expect(tabOfStatus('OVERDUE')).toBe('pending');
    expect(tabOfStatus('REJECTED')).toBe('pending');
    expect(tabOfStatus('SUBMITTED')).toBe('delivered');
    expect(tabOfStatus('ACCEPTED')).toBe('accepted');
    expect(tabOfStatus('NOT_APPLICABLE')).toBe('accepted');
    expect(filterByTab(items, 'pending').map((i) => i.id)).toEqual(['a', 'b', 'c']);
    expect(filterByTab(items, 'all')).toHaveLength(6);
    expect(tabCounts(items)).toEqual({ pending: 3, delivered: 1, accepted: 2, all: 6 });
  });

  it('abre en «Pendientes»; si no queda nada pendiente, en «Todos»', () => {
    expect(defaultTab(items)).toBe('pending');
    expect(defaultTab([withStatus('SUBMITTED'), withStatus('ACCEPTED')])).toBe('all');
    expect(defaultTab([])).toBe('all');
  });

  it('agrupa por sección en el orden de aparición y deja «Sin sección» al final', () => {
    const g = groupBySection([
      item({ id: '1', section: 'Ventas' }), item({ id: '2', section: null }), item({ id: '3', section: 'Bancos' }),
      item({ id: '4', section: 'Ventas' }), item({ id: '5', section: '   ' }),
    ]);
    expect(g.map((x) => x.title)).toEqual(['Ventas', 'Bancos', 'Sin sección']);
    expect(g[0].items.map((i) => i.id)).toEqual(['1', '4']);
    expect(g[2].items.map((i) => i.id)).toEqual(['2', '5']);
    expect(g[2].section).toBeNull();
  });

  it('sin ninguna sección todo va en un solo grupo sin nombre; sin requerimientos no hay grupos', () => {
    expect(groupBySection([item({ id: '1' }), item({ id: '2' })])).toHaveLength(1);
    expect(groupBySection([])).toEqual([]);
  });

  it('el nombre de la sección distingue mayúsculas y tildes tal como lo escribió el equipo (no se «corrige»)', () => {
    expect(groupBySection([item({ section: 'Bancos' }), item({ section: 'bancos' })])).toHaveLength(2);
  });
});

describe('archivos y mensajes por requerimiento', () => {
  const files = [
    file({ id: 'p1' }), file({ id: 'p2', itemId: 'i2' }), file({ id: 'g1', itemId: null }), file({ id: 'd0', submitted: true, round: 0 }),
    file({ id: 'd1', submitted: true, round: 1 }), file({ id: 'm1', messageId: 'msg1', submitted: true }), file({ id: 'g2', itemId: null, submitted: true }),
  ];

  it('separa pendientes, generales y entregados por ronda', () => {
    expect(pendingFilesOfItem(files, 'i1').map((f) => f.id)).toEqual(['p1']);
    expect(pendingGeneralFiles(files).map((f) => f.id)).toEqual(['g1']);
    expect(generalFiles(files).map((f) => f.id)).toEqual(['g1', 'g2']);
    expect(deliveredWithoutNote(files, 'i1').map((f) => f.id)).toEqual(['d0', 'd1']);
    expect(deliveryRounds(files, 'i1').map((r) => [r.round, r.label, r.files.map((f) => f.id)])).toEqual([
      [0, 'Entrega 1', ['d0', 'm1']],
      [1, 'Entrega 2 — tras ajustes', ['d1']],
    ]);
  });

  it('un archivo con mensaje no es «pendiente» aunque no esté entregado', () => {
    expect(pendingFilesOfItem([file({ messageId: 'm' })], 'i1')).toEqual([]);
  });

  it('mensajes: el hilo del requerimiento y la conversación general no se mezclan', () => {
    const msgs = [
      { id: 'a', isAuditor: true, senderName: 'x', content: 'a', createdAt: '', itemId: 'i1' },
      { id: 'b', isAuditor: true, senderName: 'x', content: 'b', createdAt: '', itemId: null },
      { id: 'c', isAuditor: false, senderName: 'x', content: 'c', createdAt: '', itemId: 'i2' },
    ];
    expect(messagesOfItem(msgs, 'i1').map((m) => m.id)).toEqual(['a']);
    expect(generalMessages(msgs).map((m) => m.id)).toEqual(['b']);
    expect(messagesOfItem(undefined, 'i1')).toEqual([]);
  });

  it('etiquetas de estado del archivo según el requerimiento y la ronda', () => {
    const rejected = { status: 'REJECTED' as const, rejectionCount: 1 };
    expect(fileStateLabel({ submitted: false, round: 1 }, rejected)).toBe('Listo para entregar');
    expect(fileStateLabel({ submitted: true, round: 0 }, rejected)).toBe('Entregado · se pidieron ajustes');
    expect(fileStateLabel({ submitted: true, round: 0 }, { status: 'SUBMITTED', rejectionCount: 0 })).toBe('Recibido');
    expect(fileStateLabel({ submitted: true, round: 1 }, { status: 'SUBMITTED', rejectionCount: 1 })).toBe('Recibido');
    expect(fileStateLabel({ submitted: true, round: 1 }, { status: 'ACCEPTED', rejectionCount: 1 })).toBe('Aceptado');
    expect(fileStateLabel({ submitted: true, round: 0 }, { status: 'ACCEPTED', rejectionCount: 1 })).toBe('Entregado · se pidieron ajustes');
  });
});

describe('entregar y terminar', () => {
  const base = { packageStatus: 'PENDING' as const, item: { status: 'PENDING' as const }, pendingCount: 1, uploadingCount: 0, note: '' };

  it('se puede entregar con archivos pendientes o solo con una nota; sin ninguno de los dos, no', () => {
    expect(deliverProblem(base)).toBeNull();
    expect(deliverProblem({ ...base, pendingCount: 0, note: 'No tenemos el documento; lo envía el banco.' })).toBeNull();
    expect(deliverProblem({ ...base, pendingCount: 0, note: '   ' })).toMatch(/al menos un archivo o escribe una nota/);
  });

  it('no se entrega mientras algo se está subiendo, ni sobre lo cerrado, ni con una nota demasiado larga', () => {
    expect(deliverProblem({ ...base, uploadingCount: 2 })).toMatch(/terminen de subirse/);
    expect(deliverProblem({ ...base, item: { status: 'ACCEPTED' } })).toMatch(/ya fue aceptado/);
    expect(deliverProblem({ ...base, item: { status: 'NOT_APPLICABLE' } })).toMatch(/no aplica/);
    expect(deliverProblem({ ...base, packageStatus: 'ACCEPTED' })).toMatch(/aceptado por completo/);
    expect(deliverProblem({ ...base, note: 'x'.repeat(NOTE_MAX + 1) })).toMatch(/supera/);
  });

  it('se puede agregar a lo ya entregado, y volver a entregar lo rechazado o vencido', () => {
    for (const status of ['SUBMITTED', 'REJECTED', 'OVERDUE'] as const) expect(deliverProblem({ ...base, item: { status } })).toBeNull();
  });

  it('«Terminé este paquete» solo se ofrece con varios requerimientos, algo pendiente y sin haber avisado antes', () => {
    const two = [withStatus('PENDING'), withStatus('SUBMITTED')];
    expect(canShowDone({ status: 'PENDING', clientDoneAt: null }, two)).toBe(true);
    expect(canShowDone({ status: 'PENDING', clientDoneAt: '2026-11-12T10:00:00Z' }, two)).toBe(false);
    expect(canShowDone({ status: 'ACCEPTED', clientDoneAt: null }, two)).toBe(false);
    expect(canShowDone({ status: 'SUBMITTED', clientDoneAt: null }, [withStatus('SUBMITTED'), withStatus('ACCEPTED')])).toBe(false); // nada espera al auditado
    expect(canShowDone({ status: 'PENDING', clientDoneAt: null }, [withStatus('PENDING')])).toBe(false); // un solo requerimiento: se entrega
    expect(canShowDone({ status: 'PENDING', clientDoneAt: undefined }, two)).toBe(true);
    expect(awaitingItems(two)).toHaveLength(1);
  });

  it('con pendientes la nota de «Terminé» es obligatoria (decisión D2); sin pendientes, opcional', () => {
    expect(doneProblem(3, '')).toMatch(/obligatorio/);
    expect(doneProblem(3, '   ')).toMatch(/obligatorio/);
    expect(doneProblem(3, 'Falta el estado de cuenta.')).toBeNull();
    expect(doneProblem(0, '')).toBeNull();
    expect(doneProblem(0, 'x'.repeat(NOTE_MAX + 1))).toMatch(/supera/);
  });

  it('plural', () => {
    expect(plural(1, 'archivo', 'archivos')).toBe('1 archivo');
    expect(plural(0, 'archivo', 'archivos')).toBe('0 archivos');
    expect(plural(5, 'archivo', 'archivos')).toBe('5 archivos');
  });
});

describe('errores de las operaciones', () => {
  const err = (status: number, message: string) => new PortalApiError(status, message);

  it('un 404 de «Requerimiento no encontrado» es del requerimiento: no cierra la página, la actualiza', () => {
    expect(isItemGone(err(404, 'Requerimiento no encontrado'))).toBe(true);
    expect(isItemGone(err(404, 'Solicitud no encontrada o token inválido'))).toBe(false);
    expect(isItemGone(err(409, 'Requerimiento no encontrado'))).toBe(false);
    expect(classifyOperationError(err(404, 'Requerimiento no encontrado'), 'x')).toMatchObject({ action: 'inline', refresh: true });
  });

  it('el 404 del enlace sí cierra la página; el 410, también; el 401 pide el código otra vez', () => {
    expect(classifyOperationError(err(404, 'Solicitud no encontrada o token inválido'), 'x')).toMatchObject({ action: 'terminal', stage: { kind: 'invalid' } });
    expect(classifyOperationError(err(410, 'Este enlace venció.'), 'x')).toMatchObject({ action: 'terminal', stage: { kind: 'expired' } });
    expect(classifyOperationError(err(401, 'Sesión vencida'), 'x')).toEqual({ action: 'session-expired' });
  });

  it('409 (ya aceptado, ya entregado) y 422 (topes) muestran el texto del servidor y actualizan la lista', () => {
    expect(classifyOperationError(err(409, 'Este requerimiento ya fue aceptado.'), 'x')).toEqual({ action: 'inline', message: 'Este requerimiento ya fue aceptado.', refresh: true });
    expect(classifyOperationError(err(422, 'Superaste el tope de archivos.'), 'x')).toEqual({ action: 'inline', message: 'Superaste el tope de archivos.', refresh: true });
  });

  it('un error cualquiera sin mensaje usa el texto de respaldo; uno que no es de la API, un mensaje genérico', () => {
    expect(classifyOperationError(new PortalApiError(500, ''), 'No se pudo entregar.')).toMatchObject({ action: 'inline' });
    expect(classifyOperationError(new Error('boom'), 'x')).toMatchObject({ action: 'inline' });
  });
});

describe('topes de archivos por requerimiento y no duplicar', () => {
  const f = { name: 'a.pdf', size: 1000 };

  it('el requerimiento 21 y los 100 MB se avisan antes de gastar la subida', () => {
    const many = Array.from({ length: ITEM_FILE_LIMITS.maxFiles - 1 }, () => ({ sizeBytes: 1 }));
    expect(itemLimitProblem(many, [], f)).toBeNull();
    expect(itemLimitProblem(many, [{ size: 1 }], f)).toMatch(/máximo de 20 archivos/);
    expect(itemLimitProblem([{ sizeBytes: ITEM_FILE_LIMITS.maxTotalBytes - 500 }], [], f)).toMatch(/100 MB/);
    expect(itemLimitProblem([{ sizeBytes: ITEM_FILE_LIMITS.maxTotalBytes - 1000 }], [], f)).toBeNull();
  });

  it('reconoce que el servidor ya guardó el archivo (mismo requerimiento y nombre, registrado después de empezar la subida)', () => {
    const entry = { itemId: 'i1', name: 'a.pdf', startedAt: Date.parse('2026-11-12T12:00:00Z') };
    expect(alreadyOnServer([file({ createdAt: '2026-11-12T12:00:05Z' })], entry)).toBe(true);
    expect(alreadyOnServer([file({ createdAt: '2026-11-12T12:00:05Z', itemId: 'i2' })], entry)).toBe(false);
    expect(alreadyOnServer([file({ createdAt: '2026-11-12T12:00:05Z', originalName: 'b.pdf' })], entry)).toBe(false);
    expect(alreadyOnServer([file({ createdAt: '2026-11-12T10:00:00Z' })], entry)).toBe(false); // uno viejo con el mismo nombre no cuenta
    expect(alreadyOnServer([file({ createdAt: '2026-11-12T12:00:05Z', submitted: true })], entry)).toBe(false);
    expect(alreadyOnServer(undefined, entry)).toBe(false);
    expect(alreadyOnServer([file({ itemId: null, createdAt: '2026-11-12T12:00:05Z' })], { ...entry, itemId: null })).toBe(true);
  });
});
