import {
  ALLOWED_FROM, DUE_SOON_DAYS, ITEM_FILTERS, PBC_ITEM_STATUS_CONFIG, canDeleteItem, canEditContent, canEditSchedule, countByFilter, daysLeft,
  decisionAvailability, defaultSelection, deleteAvailability, dueSentence, dueTone, eventActor, eventLabel, eventNote, exportFileName, filesOfItem,
  filterItems, generalFiles, generalMessages, groupBySection, groupFilesByRound, importFileProblem, importableItems, isUnsentFile, listProgressLabel,
  matchesFilter, matchesSearch, messagesOfItem, moveWithinSection, percentText, progressBarPercent, progressSummary, reasonRequired, roundLabel,
  salvadorDay, scheduleAvailability, errorText, parseItemLines,
} from './items';
import type { PbcFileInfo, PbcImportPreview, PbcItemStatus, PbcItemView, PbcMessage, PbcProgress } from '@/hooks/usePbc';

// «Hoy» fijo: 2026-06-15 12:00 en El Salvador (18:00 UTC; UTC-6 sin horario de verano).
const NOW = new Date('2026-06-15T18:00:00Z');

const item = (over: Partial<PbcItemView> = {}): PbcItemView => ({
  id: 'i1', position: 0, code: null, section: null, title: 'Estados financieros', description: '', priority: 'MEDIUM',
  dueDate: '2026-06-30T00:00:00.000Z', status: 'PENDING', origin: 'MANUAL', submittedAt: null, acceptedAt: null, reviewedAt: null, reviewedBy: null,
  rejectionReason: null, rejectionCount: 0, notApplicableReason: null, fileCount: 0, messageCount: 0, ...over,
});
const withStatus = (status: PbcItemStatus, due = '2026-06-30'): PbcItemView => item({ status, dueDate: `${due}T00:00:00.000Z` });

describe('días y semáforo de fechas (día de El Salvador)', () => {
  it('el día de hoy es el de El Salvador, no el de UTC', () => {
    // 2026-06-16 02:00 UTC = 2026-06-15 20:00 en El Salvador
    expect(salvadorDay(new Date('2026-06-16T02:00:00Z'))).toBe('2026-06-15');
    expect(salvadorDay(NOW)).toBe('2026-06-15');
  });
  it('daysLeft: 0 = vence hoy, negativo = ya venció', () => {
    expect(daysLeft('2026-06-15T00:00:00.000Z', NOW)).toBe(0);
    expect(daysLeft('2026-06-30T00:00:00.000Z', NOW)).toBe(15);
    expect(daysLeft('2026-06-14T00:00:00.000Z', NOW)).toBe(-1);
    // a las 20:00 locales (02:00 UTC del día siguiente) el día límite de hoy sigue siendo hoy
    expect(daysLeft('2026-06-15T00:00:00.000Z', new Date('2026-06-16T02:00:00Z'))).toBe(0);
  });
  it('rojo si espera al cliente y ya pasó; ámbar de 0 a 6 días; normal después', () => {
    expect(dueTone(withStatus('PENDING', '2026-06-14'), NOW)).toBe('overdue');
    expect(dueTone(withStatus('REJECTED', '2026-06-01'), NOW)).toBe('overdue'); // rechazado con fecha pasada también cuenta atrasado
    expect(dueTone(withStatus('OVERDUE', '2026-06-01'), NOW)).toBe('overdue');
    expect(dueTone(withStatus('PENDING', '2026-06-15'), NOW)).toBe('soon');
    expect(dueTone(withStatus('PENDING', '2026-06-21'), NOW)).toBe('soon');
    expect(DUE_SOON_DAYS).toBe(6);
    expect(dueTone(withStatus('PENDING', '2026-06-22'), NOW)).toBe('normal');
  });
  it('lo entregado espera al equipo, no al cliente; lo cerrado no se marca', () => {
    expect(dueTone(withStatus('SUBMITTED', '2026-06-01'), NOW)).toBe('normal');
    expect(dueTone(withStatus('ACCEPTED', '2026-06-01'), NOW)).toBe('closed');
    expect(dueTone(withStatus('NOT_APPLICABLE', '2026-06-01'), NOW)).toBe('closed');
  });
  it('frases de vencimiento', () => {
    expect(dueSentence(3)).toBe('Vence en 3 días');
    expect(dueSentence(1)).toBe('Vence mañana');
    expect(dueSentence(0)).toBe('Vence hoy');
    expect(dueSentence(-1)).toBe('Venció ayer');
    expect(dueSentence(-5)).toBe('Venció hace 5 días');
  });
});

describe('etiquetas de estado: una sola tabla', () => {
  it('cada estado tiene su texto en español', () => {
    expect(Object.entries(PBC_ITEM_STATUS_CONFIG).map(([k, v]) => [k, v.label])).toEqual([
      ['PENDING', 'Pendiente'], ['SUBMITTED', 'Entregado'], ['ACCEPTED', 'Aceptado'], ['REJECTED', 'Necesita ajustes'], ['OVERDUE', 'Vencido'],
      ['NOT_APPLICABLE', 'No aplica'],
    ]);
  });
});

describe('transiciones que ofrece la pantalla (espejo del servidor)', () => {
  it('aceptar y pedir ajustes solo desde «entregado»; reabrir solo de lo cerrado; «no aplica» de casi todo', () => {
    expect(ALLOWED_FROM.ACCEPT).toEqual(['SUBMITTED']);
    expect(ALLOWED_FROM.REJECT).toEqual(['SUBMITTED']);
    expect(ALLOWED_FROM.REOPEN).toEqual(['ACCEPTED', 'NOT_APPLICABLE']);
    expect(ALLOWED_FROM.NOT_APPLICABLE).toEqual(['PENDING', 'OVERDUE', 'REJECTED', 'SUBMITTED']);
  });
  it('todas las decisiones salvo aceptar exigen motivo', () => {
    expect(reasonRequired('ACCEPT')).toBe(false);
    expect(reasonRequired('REJECT')).toBe(true);
    expect(reasonRequired('NOT_APPLICABLE')).toBe(true);
    expect(reasonRequired('REOPEN')).toBe(true);
  });
  it('aceptar: todo o nada, con la explicación de cuántos no están entregados', () => {
    const ok = decisionAvailability([withStatus('SUBMITTED'), withStatus('SUBMITTED')], 'ACCEPT');
    expect(ok).toMatchObject({ ok: true, eligible: 2, blocked: 0, message: null });
    const mixed = decisionAvailability([withStatus('SUBMITTED'), withStatus('PENDING'), withStatus('ACCEPTED'), withStatus('OVERDUE')], 'ACCEPT');
    expect(mixed.ok).toBe(false);
    expect(mixed.blocked).toBe(3);
    expect(mixed.message).toBe('3 de los seleccionados no están entregados.');
  });
  it('sin selección no se puede nada', () => {
    for (const d of ['ACCEPT', 'REJECT', 'NOT_APPLICABLE', 'REOPEN'] as const) expect(decisionAvailability([], d).ok).toBe(false);
    expect(deleteAvailability([]).ok).toBe(false);
    expect(scheduleAvailability([]).ok).toBe(false);
  });
  it('reabrir solo vale con lo aceptado o «no aplica»; «no aplica» no vale con lo ya cerrado', () => {
    expect(decisionAvailability([withStatus('ACCEPTED'), withStatus('NOT_APPLICABLE')], 'REOPEN').ok).toBe(true);
    expect(decisionAvailability([withStatus('PENDING')], 'REOPEN').message).toMatch(/no están aceptados ni marcados como no aplica/);
    expect(decisionAvailability([withStatus('ACCEPTED')], 'NOT_APPLICABLE').ok).toBe(false);
  });
  it('editar contenido solo antes de la primera entrega; fecha y prioridad en lo no cerrado', () => {
    expect(canEditContent('PENDING')).toBe(true);
    expect(canEditContent('OVERDUE')).toBe(true);
    for (const s of ['SUBMITTED', 'REJECTED', 'ACCEPTED', 'NOT_APPLICABLE'] as const) expect(canEditContent(s)).toBe(false);
    expect(canEditSchedule('SUBMITTED')).toBe(true);
    expect(canEditSchedule('REJECTED')).toBe(true);
    expect(canEditSchedule('ACCEPTED')).toBe(false);
    expect(canEditSchedule('NOT_APPLICABLE')).toBe(false);
  });
  it('borrar solo un ítem sin entrega, sin archivos y sin mensajes', () => {
    expect(canDeleteItem(item())).toBe(true);
    expect(canDeleteItem(item({ status: 'OVERDUE' }))).toBe(true);
    expect(canDeleteItem(item({ fileCount: 1 }))).toBe(false);
    expect(canDeleteItem(item({ messageCount: 1 }))).toBe(false);
    expect(canDeleteItem(item({ status: 'SUBMITTED' }))).toBe(false);
    const mixed = deleteAvailability([item(), item({ messageCount: 2 })]);
    expect(mixed.ok).toBe(false);
    expect(mixed.message).toBe('1 de los seleccionados ya tienen entrega, archivos o mensajes y no se pueden eliminar.');
  });
  it('cambio de fecha masivo no vale si alguno está cerrado', () => {
    expect(scheduleAvailability([withStatus('PENDING'), withStatus('SUBMITTED')]).ok).toBe(true);
    expect(scheduleAvailability([withStatus('PENDING'), withStatus('ACCEPTED')]).ok).toBe(false);
  });
});

describe('filtros y buscador del tablero', () => {
  const items: PbcItemView[] = [
    item({ id: 'a', title: 'Conciliación bancaria', code: 'A-1', status: 'SUBMITTED' }),
    item({ id: 'b', title: 'Balance general', status: 'PENDING', dueDate: '2026-06-18T00:00:00.000Z' }),
    item({ id: 'c', title: 'Planilla', status: 'OVERDUE', dueDate: '2026-06-01T00:00:00.000Z' }),
    item({ id: 'd', title: 'Acta', status: 'ACCEPTED' }),
    item({ id: 'e', title: 'Inventario', status: 'NOT_APPLICABLE' }),
    item({ id: 'f', title: 'Contratos', status: 'REJECTED', dueDate: '2026-07-30T00:00:00.000Z' }),
  ];
  const ids = (f: Parameters<typeof matchesFilter>[1]) => items.filter((i) => matchesFilter(i, f, NOW)).map((i) => i.id);

  it('cada chip filtra lo que dice', () => {
    expect(ids('all')).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(ids('toReview')).toEqual(['a']);
    expect(ids('awaiting')).toEqual(['b', 'c', 'f']);
    expect(ids('dueSoon')).toEqual(['b']);
    expect(ids('overdue')).toEqual(['c']);
    expect(ids('accepted')).toEqual(['d']);
    expect(ids('notApplicable')).toEqual(['e']);
  });
  it('los contadores coinciden con los filtros y los chips salen en el orden del diseño', () => {
    const counts = countByFilter(items, NOW);
    expect(counts).toEqual({ all: 6, toReview: 1, awaiting: 3, dueSoon: 1, overdue: 1, accepted: 1, notApplicable: 1 });
    expect(ITEM_FILTERS.map((f) => f.label)).toEqual([
      'Todos', 'Por revisar', 'Esperan al cliente', 'Vencen esta semana', 'Atrasados', 'Aceptados', 'No aplica',
    ]);
  });
  it('el buscador ignora mayúsculas y tildes y mira título, código y sección', () => {
    expect(matchesSearch(items[0], 'conciliacion')).toBe(true);
    expect(matchesSearch(items[0], 'CONCILIACIÓN')).toBe(true);
    expect(matchesSearch(items[0], 'a-1')).toBe(true);
    expect(matchesSearch(item({ section: 'Tesorería' }), 'tesoreria')).toBe(true);
    expect(matchesSearch(items[0], 'zzz')).toBe(false);
    expect(matchesSearch(items[0], '   ')).toBe(true);
  });
  it('filtro y búsqueda se combinan', () => {
    expect(filterItems(items, { filter: 'awaiting', search: 'plan' }, NOW).map((i) => i.id)).toEqual(['c']);
    expect(filterItems(items, { filter: 'accepted', search: 'plan' }, NOW)).toEqual([]);
  });
});

describe('secciones y orden', () => {
  const list = [
    item({ id: '1', section: 'Tesorería' }), item({ id: '2', section: null }), item({ id: '3', section: 'Ventas' }),
    item({ id: '4', section: 'Tesorería' }), item({ id: '5', section: '  ' }),
  ];
  it('agrupa en el orden de aparición y deja «Sin sección» al final', () => {
    const g = groupBySection(list);
    expect(g.map((x) => [x.label, x.items.map((i) => i.id)])).toEqual([
      ['Tesorería', ['1', '4']], ['Ventas', ['3']], ['Sin sección', ['2', '5']],
    ]);
  });
  it('sube y baja dentro de su sección, saltándose las de otras', () => {
    expect(moveWithinSection(list, '4', -1)).toEqual(['4', '2', '3', '1', '5']);
    expect(moveWithinSection(list, '1', 1)).toEqual(['4', '2', '3', '1', '5']);
    expect(moveWithinSection(list, '2', 1)).toEqual(['1', '5', '3', '4', '2']);
  });
  it('en el extremo de su sección no hay a dónde moverse', () => {
    expect(moveWithinSection(list, '1', -1)).toBeNull();
    expect(moveWithinSection(list, '4', 1)).toBeNull();
    expect(moveWithinSection(list, '3', 1)).toBeNull();
    expect(moveWithinSection(list, 'nada', 1)).toBeNull();
  });
  it('siempre devuelve todos los ids, sin repetir', () => {
    const r = moveWithinSection(list, '4', -1)!;
    expect([...r].sort()).toEqual(['1', '2', '3', '4', '5']);
  });
});

describe('avance', () => {
  const p = (over: Partial<PbcProgress> = {}): PbcProgress => ({
    total: 38, applicable: 38, accepted: 12, received: 20, awaitingClient: 18, toReview: 8, overdue: 0, dueThisWeek: 0, percentAccepted: 31, percentReceived: 52, ...over,
  });
  it('lo aceptado es lo hecho y lo entregado sin revisar se muestra aparte', () => {
    expect(progressSummary(p())).toEqual({ main: 'Aceptado 12 de 38 (31 %)', secondary: 'Recibido 20 de 38' });
  });
  it('paquete vacío y paquete de puros «no aplica»', () => {
    expect(progressSummary(p({ total: 0, applicable: 0, percentAccepted: null })).main).toBe('Sin requerimientos todavía');
    expect(progressSummary(p({ total: 3, applicable: 0, percentAccepted: 100 })).main).toMatch(/no aplica/);
  });
  it('etiqueta de listas y ancho de barra', () => {
    expect(listProgressLabel(p())).toBe('12/38');
    expect(listProgressLabel(p({ applicable: 0 }))).toBeNull();
    expect(listProgressLabel(undefined)).toBeNull();
    expect(progressBarPercent(p())).toBe(31);
    expect(progressBarPercent(p({ percentAccepted: null }))).toBe(0);
    expect(progressBarPercent(undefined)).toBe(0);
    expect(progressBarPercent(p({ percentAccepted: 140 }))).toBe(100);
    expect(percentText(null)).toBe('—');
    expect(percentText(40)).toBe('40 %');
  });
});

describe('archivos y mensajes por ítem', () => {
  const f = (id: string, over: Partial<PbcFileInfo> = {}): PbcFileInfo => ({
    id, originalName: `${id}.pdf`, sizeBytes: 10, messageId: null, submitted: true, createdAt: '2026-06-10T10:00:00Z', itemId: 'i1', round: 0, ...over,
  });
  it('agrupa por ronda ascendente con su etiqueta', () => {
    const files = [f('c', { round: 1, createdAt: '2026-06-12T10:00:00Z' }), f('b', { createdAt: '2026-06-10T11:00:00Z' }), f('a')];
    const g = groupFilesByRound(files);
    expect(g.map((x) => [x.round, x.label, x.files.map((y) => y.id)])).toEqual([
      [0, 'Entrega 1', ['a', 'b']], [1, 'Entrega 2 — tras ajustes', ['c']],
    ]);
    expect(roundLabel(2)).toBe('Entrega 3 — tras ajustes');
  });
  it('los archivos subidos sin entregar no cuentan como una entrega', () => {
    const unsent = f('x', { submitted: false, messageId: null });
    expect(isUnsentFile(unsent)).toBe(true);
    expect(isUnsentFile(f('y', { submitted: false, messageId: 'm1' }))).toBe(false);
    expect(groupFilesByRound([unsent])).toEqual([]);
  });
  it('separa los archivos de un ítem de los generales (sin ítem)', () => {
    const files = [f('a'), f('b', { itemId: 'i2' }), f('c', { itemId: null }), f('d', { itemId: undefined })];
    expect(filesOfItem(files, 'i1').map((x) => x.id)).toEqual(['a']);
    expect(generalFiles(files).map((x) => x.id)).toEqual(['c', 'd']);
  });
  it('los mensajes sin ítem son la conversación general (incluye los de paquetes anteriores a F2)', () => {
    const m = (id: string, itemId?: string | null): PbcMessage => ({
      id, requestId: 'r', senderEmail: 'a@b.c', senderName: 'A', isAuditor: true, content: id, attachmentUrls: [], createdAt: '2026-06-10T10:00:00Z', itemId,
    });
    const msgs = [m('1'), m('2', null), m('3', 'i1'), m('4', 'i2')];
    expect(generalMessages(msgs).map((x) => x.id)).toEqual(['1', '2']);
    expect(messagesOfItem(msgs, 'i1').map((x) => x.id)).toEqual(['3']);
    expect(generalMessages(undefined)).toEqual([]);
  });
});

describe('importar y exportar Excel', () => {
  it('el nombre de la descarga es el del servidor: sin tildes ni signos, con la fecha de El Salvador', () => {
    expect(exportFileName('Estados financieros 2025 — Año #1', NOW)).toBe('Requerimientos_Estados-financieros-2025-Ano-1_2026-06-15.xlsx');
    expect(exportFileName('¡¡¡', NOW)).toBe('Requerimientos_paquete_2026-06-15.xlsx');
    expect(exportFileName('x'.repeat(100), NOW)).toBe(`Requerimientos_${'x'.repeat(60)}_2026-06-15.xlsx`);
  });
  it('solo .xlsx, no vacío y hasta 2 MB', () => {
    expect(importFileProblem({ name: 'lista.xlsx', size: 1000 })).toBeNull();
    expect(importFileProblem({ name: 'LISTA.XLSX', size: 1000 })).toBeNull();
    expect(importFileProblem({ name: 'lista.xls', size: 1000 })).toMatch(/no es un Excel/);
    expect(importFileProblem({ name: 'lista.xlsm', size: 1000 })).toMatch(/sin macros/);
    expect(importFileProblem({ name: 'lista.csv', size: 1000 })).toMatch(/no es un Excel/);
    expect(importFileProblem({ name: 'lista.pdf', size: 1000 })).toMatch(/solo se aceptan/);
    expect(importFileProblem({ name: 'lista.xlsx', size: 0 })).toMatch(/vacío/);
    expect(importFileProblem({ name: 'lista.xlsx', size: 2 * 1024 * 1024 + 1 })).toMatch(/2 MB/);
  });

  const preview = (remaining: number): PbcImportPreview => ({
    sheet: 'Requerimientos', fileErrors: [], warnings: [],
    rows: [
      { rowNumber: 2, item: { title: 'Uno' }, errors: [], warnings: [] },
      { rowNumber: 3, item: null, errors: ['Falta el título'], warnings: [] },
      { rowNumber: 4, item: { title: 'Tres', priority: 'HIGH' }, errors: [], warnings: ['La fecha límite ya pasó'] },
      { rowNumber: 5, item: { title: 'Cuatro' }, errors: [], warnings: [] },
    ],
    summary: { total: 4, valid: 3, invalid: 1, remainingCapacity: remaining },
  });
  it('por omisión se eligen las filas válidas, hasta la capacidad que le queda al paquete', () => {
    expect([...defaultSelection(preview(300))]).toEqual([2, 4, 5]);
    expect([...defaultSelection(preview(2))]).toEqual([2, 4]);
    expect([...defaultSelection(preview(0))]).toEqual([]);
  });
  it('solo se mandan las filas elegidas y válidas; una fila con errores nunca se manda', () => {
    expect(importableItems(preview(300), new Set([2, 3, 4])).map((i) => i.title)).toEqual(['Uno', 'Tres']);
    expect(importableItems(preview(300), new Set([2, 4, 5]), 2).map((i) => i.title)).toEqual(['Uno', 'Tres']);
    expect(importableItems(preview(300), new Set())).toEqual([]);
  });
});

describe('bitácora', () => {
  it('etiquetas en español y una de reserva', () => {
    expect(eventLabel('ITEM_REJECTED')).toBe('Se pidieron ajustes');
    expect(eventLabel('CLIENT_DONE')).toBe('El cliente avisó que terminó');
    expect(eventLabel('ALGO_NUEVO')).toBe('Cambio registrado');
  });
  it('quién lo hizo', () => {
    expect(eventActor({ actorKind: 'SYSTEM', actorEmail: null })).toBe('Sistema');
    expect(eventActor({ actorKind: 'CLIENT', actorEmail: 'c@x.com' })).toBe('Cliente (c@x.com)');
    expect(eventActor({ actorKind: 'CLIENT', actorEmail: null })).toBe('Cliente');
    expect(eventActor({ actorKind: 'TEAM', actorEmail: 'a@x.com' })).toBe('a@x.com');
    expect(eventActor({ actorKind: 'TEAM', actorEmail: null })).toBe('Equipo');
  });
  it('el motivo o título del evento es texto libre y se devuelve tal cual (la pantalla lo pinta como texto)', () => {
    expect(eventNote({ detail: { reason: '<b>falta</b> el sello' } })).toBe('<b>falta</b> el sello');
    expect(eventNote({ detail: { title: 'Balance' } })).toBe('Balance');
    expect(eventNote({ detail: { from: 'PENDING' } })).toBeNull();
    expect(eventNote({ detail: null })).toBeNull();
  });
});

describe('texto de errores', () => {
  it('usa el mensaje del servidor y, si no hay uno útil, el de reserva', () => {
    expect(errorText(new Error('Solo se puede eliminar un requerimiento…'), 'x')).toBe('Solo se puede eliminar un requerimiento…');
    expect(errorText(new Error('API error 500'), 'No se pudo.')).toBe('No se pudo.');
    expect(errorText('algo', 'No se pudo.')).toBe('No se pudo.');
  });
});

describe('lista escrita a mano al crear el paquete', () => {
  it('un requerimiento por línea; las líneas vacías y los espacios no cuentan', () => {
    const r = parseItemLines('  Balance general \n\n\r\nConciliación bancaria\r\n   \nActa');
    expect(r.items).toEqual([{ title: 'Balance general' }, { title: 'Conciliación bancaria' }, { title: 'Acta' }]);
    expect(r.tooLong).toEqual([]);
    expect(r.overLimit).toBe(false);
  });
  it('avisa qué líneas pasan de 300 caracteres y no las incluye', () => {
    const r = parseItemLines(`ok\n${'x'.repeat(301)}\nok2`);
    expect(r.items.map((i) => i.title)).toEqual(['ok', 'ok2']);
    expect(r.tooLong).toEqual([2]);
  });
  it('avisa si son más de 300', () => {
    const many = Array.from({ length: 301 }, (_, i) => `r${i}`).join('\n');
    expect(parseItemLines(many).overLimit).toBe(true);
    expect(parseItemLines(Array.from({ length: 300 }, (_, i) => `r${i}`).join('\n')).overLimit).toBe(false);
  });
  it('texto con etiquetas HTML se conserva como texto (nunca se interpreta)', () => {
    expect(parseItemLines('<img src=x onerror=alert(1)>').items[0].title).toBe('<img src=x onerror=alert(1)>');
  });
});
