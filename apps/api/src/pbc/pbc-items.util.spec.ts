import {
  ALLOWED, AWAITING_CLIENT, canClientDeliver, canDeleteItem, canEditContent, canEditSchedule, canMarkOverdue, canReview, cleanText, DELIVER_FROM,
  derivePackageStatus, doneBlockReason, doneRequiresNote, FINAL, hasDeliverableContent, isAwaitingClient, isFinal, ITEM_STATUSES, nextClientDue, portalExpiryFor, reminderAnchorFor,
  packageProgress, PbcItemStatus, PbcPackageStatus, PbcReviewDecision, PbcTextError, planReminderAnchor, planReview, reasonRequired, REVIEW_DECISIONS,
  safeCellText, statusAfterDueDateChange,
} from './pbc-items.util';

const day = (d: string) => new Date(`${d}T00:00:00.000Z`); // así se guarda la fecha límite
const NOW = new Date('2026-12-01T18:00:00Z'); // 1 de diciembre de 2026, mediodía en El Salvador
const row = (status: PbcItemStatus, dueDate = '2026-12-10') => ({ status, dueDate: day(dueDate) });
const st = (...statuses: PbcItemStatus[]) => statuses.map((status) => ({ status }));

describe('Ítems PBC · conjuntos de estados', () => {
  it('cada estado está en exactamente un grupo: espera al auditado, cerrado o entregado', () => {
    expect([...AWAITING_CLIENT]).toEqual(['PENDING', 'OVERDUE', 'REJECTED']);
    expect([...FINAL]).toEqual(['ACCEPTED', 'NOT_APPLICABLE']);
    for (const s of ITEM_STATUSES) {
      const groups = [isAwaitingClient(s), isFinal(s), s === 'SUBMITTED'].filter(Boolean);
      expect(groups).toHaveLength(1);
    }
    expect(REVIEW_DECISIONS).toEqual(['ACCEPT', 'REJECT', 'NOT_APPLICABLE', 'REOPEN']);
  });
});

describe('Ítems PBC · tabla de transiciones del equipo (§5.1)', () => {
  // Fila por fila: las válidas y TODAS las demás combinaciones decisión × estado de origen son inválidas.
  const VALID: Record<PbcReviewDecision, PbcItemStatus[]> = {
    ACCEPT: ['SUBMITTED'],
    REJECT: ['SUBMITTED'],
    NOT_APPLICABLE: ['PENDING', 'OVERDUE', 'REJECTED', 'SUBMITTED'],
    REOPEN: ['ACCEPTED', 'NOT_APPLICABLE'],
  };

  it('ALLOWED es exactamente la tabla del diseño (quien invierta una fila rompe esta prueba)', () => {
    expect(ALLOWED).toEqual(VALID);
  });

  const combos = REVIEW_DECISIONS.flatMap((d) => ITEM_STATUSES.map((s) => [d, s] as const));
  it.each(combos)('%s desde %s', (decision, from) => {
    const valid = VALID[decision].includes(from);
    expect(canReview(decision, from)).toBe(valid);
    const plan = planReview(decision, from, day('2026-12-10'), NOW);
    expect(plan === null).toBe(!valid);
  });

  it('SUBMITTED → ACCEPTED: sin correo, sin ronda nueva, no toca «Terminé»', () => {
    expect(planReview('ACCEPT', 'SUBMITTED', day('2026-12-10'), NOW)).toEqual({
      to: 'ACCEPTED', bumpsRejectionCount: false, clearsClientDone: false, emailsClient: false, clearsNotApplicableReason: false,
    });
  });

  it('SUBMITTED → REJECTED: ronda nueva, borra «Terminé» y avisa al auditado', () => {
    expect(planReview('REJECT', 'SUBMITTED', day('2026-12-10'), NOW)).toEqual({
      to: 'REJECTED', bumpsRejectionCount: true, clearsClientDone: true, emailsClient: true, clearsNotApplicableReason: false,
    });
  });

  it.each(['PENDING', 'OVERDUE', 'REJECTED', 'SUBMITTED'] as const)('%s → NOT_APPLICABLE: sin correo y sin tocar «Terminé»', (from) => {
    expect(planReview('NOT_APPLICABLE', from, day('2026-12-10'), NOW)).toEqual({
      to: 'NOT_APPLICABLE', bumpsRejectionCount: false, clearsClientDone: false, emailsClient: false, clearsNotApplicableReason: false,
    });
  });

  it('ACCEPTED → REJECTED (reabrir): se trata como un rechazo, con ronda nueva y correo', () => {
    expect(planReview('REOPEN', 'ACCEPTED', day('2026-12-10'), NOW)).toEqual({
      to: 'REJECTED', bumpsRejectionCount: true, clearsClientDone: true, emailsClient: true, clearsNotApplicableReason: false,
    });
  });

  it('NOT_APPLICABLE → PENDING (reabrir) con fecha vigente: borra el motivo, sin correo ni ronda nueva', () => {
    expect(planReview('REOPEN', 'NOT_APPLICABLE', day('2026-12-10'), NOW)).toEqual({
      to: 'PENDING', bumpsRejectionCount: false, clearsClientDone: true, emailsClient: false, clearsNotApplicableReason: true,
    });
  });

  it('NOT_APPLICABLE → OVERDUE (reabrir) si su fecha ya pasó; el día límite de HOY todavía es PENDING', () => {
    expect(planReview('REOPEN', 'NOT_APPLICABLE', day('2026-11-30'), NOW)?.to).toBe('OVERDUE');
    expect(planReview('REOPEN', 'NOT_APPLICABLE', day('2026-12-01'), NOW)?.to).toBe('PENDING');
    // 9 de la noche en El Salvador del 1 de dic = 03:00 UTC del 2: el día de hoy sigue siendo el 1.
    expect(planReview('REOPEN', 'NOT_APPLICABLE', day('2026-12-01'), new Date('2026-12-02T03:00:00Z'))?.to).toBe('PENDING');
  });

  it('solo ACCEPT no exige motivo', () => {
    expect(reasonRequired('ACCEPT')).toBe(false);
    expect(reasonRequired('REJECT')).toBe(true);
    expect(reasonRequired('NOT_APPLICABLE')).toBe(true);
    expect(reasonRequired('REOPEN')).toBe(true);
  });
});

describe('Ítems PBC · entrega del auditado (§5.1)', () => {
  it('DELIVER_FROM: PENDING, OVERDUE, REJECTED y SUBMITTED (agregar a una entrega)', () => {
    expect([...DELIVER_FROM]).toEqual(['PENDING', 'OVERDUE', 'REJECTED', 'SUBMITTED']);
  });

  it.each(ITEM_STATUSES)('ítem %s en un paquete abierto', (s) => {
    expect(canClientDeliver(s, 'PENDING')).toBe(s !== 'ACCEPTED' && s !== 'NOT_APPLICABLE');
  });

  it.each(ITEM_STATUSES)('ítem %s en un paquete ACEPTADO (solo lectura): nada se entrega', (s) => {
    expect(canClientDeliver(s, 'ACCEPTED')).toBe(false);
  });

  it('una entrega necesita un archivo pendiente del ítem o una nota con texto', () => {
    expect(hasDeliverableContent(1, null)).toBe(true);
    expect(hasDeliverableContent(0, 'Ver correo del lunes')).toBe(true);
    expect(hasDeliverableContent(0, '')).toBe(false);
    expect(hasDeliverableContent(0, '   \n ')).toBe(false);
    expect(hasDeliverableContent(0, null)).toBe(false);
    expect(hasDeliverableContent(0, undefined)).toBe(false);
    expect(hasDeliverableContent(0, 42 as unknown as string)).toBe(false);
  });
});

describe('Ítems PBC · «Terminé este paquete» (§5.2, D2)', () => {
  const done = new Date('2026-12-01T15:00:00Z');
  it('se puede con el paquete abierto, con ítems y sin «Terminé» previo', () => {
    expect(doneBlockReason('PENDING', null, 3)).toBeNull();
    expect(doneBlockReason('OVERDUE', null, 1)).toBeNull();
    expect(doneBlockReason('REJECTED', null, 1)).toBeNull();
    expect(doneBlockReason('SUBMITTED', null, 1)).toBeNull();
  });
  it('se bloquea: paquete aceptado, ya avisó, o paquete vacío (en ese orden de prioridad)', () => {
    expect(doneBlockReason('ACCEPTED', null, 3)).toBe('PACKAGE_ACCEPTED');
    expect(doneBlockReason('ACCEPTED', done, 0)).toBe('PACKAGE_ACCEPTED');
    expect(doneBlockReason('SUBMITTED', done, 3)).toBe('ALREADY_DONE');
    expect(doneBlockReason('SUBMITTED', done, 0)).toBe('ALREADY_DONE');
    expect(doneBlockReason('PENDING', null, 0)).toBe('NO_ITEMS');
  });
  it('con algo que aún espera al auditado la nota es obligatoria; con todo entregado o cerrado no', () => {
    expect(doneRequiresNote(st('SUBMITTED', 'ACCEPTED', 'PENDING'))).toBe(true);
    expect(doneRequiresNote(st('OVERDUE'))).toBe(true);
    expect(doneRequiresNote(st('REJECTED'))).toBe(true);
    expect(doneRequiresNote(st('SUBMITTED', 'ACCEPTED', 'NOT_APPLICABLE'))).toBe(false);
    expect(doneRequiresNote([])).toBe(false);
  });
});

describe('Ítems PBC · sistema, fechas, edición y borrado (§5.1)', () => {
  it('cron de vencidas: solo PENDING y solo cuando el día límite ya terminó (día de El Salvador)', () => {
    expect(canMarkOverdue('PENDING', day('2026-11-30'), NOW)).toBe(true);
    expect(canMarkOverdue('PENDING', day('2026-12-01'), NOW)).toBe(false); // vence hoy: aún no
    expect(canMarkOverdue('PENDING', day('2026-12-01'), new Date('2026-12-02T03:00:00Z'))).toBe(false); // 9 pm local del 1 de dic
    expect(canMarkOverdue('PENDING', day('2026-12-01'), new Date('2026-12-02T06:00:00Z'))).toBe(true); // ya es 2 de dic local
    for (const s of ITEM_STATUSES.filter((x) => x !== 'PENDING')) expect(canMarkOverdue(s, day('2026-01-01'), NOW)).toBe(false);
  });

  it('un REJECTED con fecha pasada NO pasa a OVERDUE (sigue siendo «necesita ajustes»)', () => {
    expect(canMarkOverdue('REJECTED', day('2026-01-01'), NOW)).toBe(false);
  });

  it('OVERDUE → PENDING al mover la fecha a hoy o después; con fecha pasada sigue OVERDUE; los demás estados no cambian', () => {
    expect(statusAfterDueDateChange('OVERDUE', day('2026-12-01'), NOW)).toBe('PENDING');
    expect(statusAfterDueDateChange('OVERDUE', day('2027-01-15'), NOW)).toBe('PENDING');
    expect(statusAfterDueDateChange('OVERDUE', day('2026-11-30'), NOW)).toBe('OVERDUE');
    for (const s of ITEM_STATUSES.filter((x) => x !== 'OVERDUE')) expect(statusAfterDueDateChange(s, day('2027-01-15'), NOW)).toBe(s);
  });

  it('el contenido solo se edita en PENDING y OVERDUE; fecha y prioridad en cualquier estado no final', () => {
    for (const s of ITEM_STATUSES) {
      expect(canEditContent(s)).toBe(s === 'PENDING' || s === 'OVERDUE');
      expect(canEditSchedule(s)).toBe(s !== 'ACCEPTED' && s !== 'NOT_APPLICABLE');
    }
  });

  it('borrar: solo PENDING/OVERDUE sin archivos (de ninguna ronda) y sin mensajes', () => {
    expect(canDeleteItem('PENDING', 0, 0)).toBe(true);
    expect(canDeleteItem('OVERDUE', 0, 0)).toBe(true);
    expect(canDeleteItem('PENDING', 1, 0)).toBe(false);
    expect(canDeleteItem('PENDING', 0, 1)).toBe(false);
    for (const s of ['SUBMITTED', 'ACCEPTED', 'REJECTED', 'NOT_APPLICABLE'] as const) expect(canDeleteItem(s, 0, 0)).toBe(false);
  });
});

describe('Paquete PBC · derivePackageStatus (7 reglas en orden estricto, §4.3)', () => {
  const done = new Date('2026-12-01T15:00:00Z');
  const status = (items: PbcItemStatus[], clientDoneAt: Date | null = null): PbcPackageStatus => derivePackageStatus(st(...items), clientDoneAt);

  it('1. paquete vacío → PENDING, aun con «Terminé»', () => {
    expect(status([])).toBe('PENDING');
    expect(status([], done)).toBe('PENDING');
  });

  it('2. todo cerrado → ACCEPTED (incluye todo «no aplica»); gana sobre «Terminé»', () => {
    expect(status(['ACCEPTED'])).toBe('ACCEPTED');
    expect(status(['ACCEPTED', 'NOT_APPLICABLE'])).toBe('ACCEPTED');
    expect(status(['NOT_APPLICABLE', 'NOT_APPLICABLE'])).toBe('ACCEPTED');
    expect(status(['ACCEPTED', 'ACCEPTED'], done)).toBe('ACCEPTED');
  });

  it('2. un solo ítem abierto impide ACCEPTED', () => {
    expect(status(['ACCEPTED', 'SUBMITTED'])).not.toBe('ACCEPTED');
    expect(status(['ACCEPTED', 'PENDING'])).not.toBe('ACCEPTED');
  });

  it('3. «Terminé» sin estar todo cerrado → SUBMITTED, aunque haya pendientes, vencidos o rechazados (gana a 4, 6 y 7)', () => {
    expect(status(['PENDING', 'ACCEPTED'], done)).toBe('SUBMITTED');
    expect(status(['OVERDUE'], done)).toBe('SUBMITTED');
    expect(status(['REJECTED', 'SUBMITTED'], done)).toBe('SUBMITTED');
  });

  it('4. algo rechazado → REJECTED (gana a 5, 6 y 7)', () => {
    expect(status(['REJECTED'])).toBe('REJECTED');
    expect(status(['REJECTED', 'PENDING', 'OVERDUE', 'SUBMITTED', 'ACCEPTED'])).toBe('REJECTED');
  });

  it('5. nada espera al auditado (todo entregado o cerrado) → SUBMITTED', () => {
    expect(status(['SUBMITTED'])).toBe('SUBMITTED');
    expect(status(['SUBMITTED', 'ACCEPTED', 'NOT_APPLICABLE'])).toBe('SUBMITTED');
    expect(status(['SUBMITTED', 'SUBMITTED'])).toBe('SUBMITTED');
  });

  it('6. algo vencido (y nada rechazado) → OVERDUE; gana a 7', () => {
    expect(status(['OVERDUE'])).toBe('OVERDUE');
    expect(status(['OVERDUE', 'PENDING', 'SUBMITTED', 'ACCEPTED'])).toBe('OVERDUE');
  });

  it('7. si no, PENDING', () => {
    expect(status(['PENDING'])).toBe('PENDING');
    expect(status(['PENDING', 'SUBMITTED', 'ACCEPTED', 'NOT_APPLICABLE'])).toBe('PENDING');
  });

  it('un REJECTED que se corrige y se vuelve a entregar con otro ítem pendiente → PENDING (no hay «Terminé»)', () => {
    expect(status(['SUBMITTED', 'PENDING'])).toBe('PENDING');
  });

  it('no depende del orden de los ítems', () => {
    const base: PbcItemStatus[] = ['ACCEPTED', 'SUBMITTED', 'OVERDUE', 'NOT_APPLICABLE'];
    const expected = status(base);
    expect(expected).toBe('OVERDUE');
    expect(status([...base].reverse())).toBe(expected);
  });
});

describe('Paquete PBC · packageProgress (§4.3)', () => {
  it('paquete vacío: ceros y porcentajes null', () => {
    expect(packageProgress([], NOW)).toEqual({
      total: 0, applicable: 0, accepted: 0, received: 0, awaitingClient: 0, toReview: 0, overdue: 0, dueThisWeek: 0, percentAccepted: null, percentReceived: null,
    });
  });

  it('solo lo ACEPTADO cuenta como hecho; lo entregado sin revisar va aparte como «recibido»', () => {
    const p = packageProgress([row('ACCEPTED'), row('ACCEPTED'), row('SUBMITTED'), row('PENDING')], NOW);
    expect(p).toMatchObject({ total: 4, applicable: 4, accepted: 2, received: 3, toReview: 1, awaitingClient: 1, percentAccepted: 50, percentReceived: 75 });
  });

  it('los «no aplica» salen del denominador y del conteo', () => {
    const p = packageProgress([row('ACCEPTED'), row('NOT_APPLICABLE'), row('NOT_APPLICABLE'), row('PENDING')], NOW);
    expect(p).toMatchObject({ total: 4, applicable: 2, accepted: 1, received: 1, percentAccepted: 50, percentReceived: 50 });
  });

  it('todo «no aplica» → 100 % (no hay nada pendiente) en lugar de dividir entre cero', () => {
    const p = packageProgress([row('NOT_APPLICABLE'), row('NOT_APPLICABLE')], NOW);
    expect(p).toMatchObject({ total: 2, applicable: 0, accepted: 0, received: 0, percentAccepted: 100, percentReceived: 100 });
  });

  it('se redondea HACIA ABAJO: 2 de 3 = 66 %, 199 de 200 = 99 % y 100 % solo si está todo', () => {
    expect(packageProgress([row('ACCEPTED'), row('ACCEPTED'), row('PENDING')], NOW).percentAccepted).toBe(66);
    expect(packageProgress([row('ACCEPTED'), row('PENDING'), row('PENDING')], NOW).percentAccepted).toBe(33);
    const big = [...Array.from({ length: 199 }, () => row('ACCEPTED')), row('PENDING')];
    expect(packageProgress(big, NOW).percentAccepted).toBe(99);
    expect(packageProgress([...big.slice(0, 199), row('ACCEPTED')], NOW).percentAccepted).toBe(100);
    // 0,5 % nunca se muestra como 1 %
    const tiny = [row('ACCEPTED'), ...Array.from({ length: 199 }, () => row('PENDING'))];
    expect(packageProgress(tiny, NOW).percentAccepted).toBe(0);
  });

  it('«atrasados»: lo que espera al auditado con día límite ya pasado (PENDING/REJECTED/OVERDUE); un SUBMITTED o cerrado atrasado no cuenta', () => {
    const p = packageProgress(
      [row('OVERDUE', '2026-11-20'), row('REJECTED', '2026-11-30'), row('PENDING', '2026-11-30'), row('SUBMITTED', '2026-11-01'), row('ACCEPTED', '2026-11-01'), row('PENDING', '2026-12-01')],
      NOW,
    );
    expect(p.overdue).toBe(3);
    expect(p.awaitingClient).toBe(4);
  });

  it('«vencen esta semana»: de hoy a 6 días después, solo lo que espera al auditado', () => {
    const p = packageProgress(
      [
        row('PENDING', '2026-12-01'), // hoy: cuenta
        row('PENDING', '2026-12-07'), // +6: cuenta
        row('REJECTED', '2026-12-04'), // cuenta
        row('PENDING', '2026-12-08'), // +7: no
        row('PENDING', '2026-11-30'), // ayer: atrasado, no «esta semana»
        row('SUBMITTED', '2026-12-03'), // no espera al auditado
        row('NOT_APPLICABLE', '2026-12-03'),
      ],
      NOW,
    );
    expect(p.dueThisWeek).toBe(3);
    expect(p.overdue).toBe(1);
  });

  it('la fecha límite se mide con el día de El Salvador, no con la hora UTC', () => {
    const late = new Date('2026-12-02T03:00:00Z'); // 9 pm del 1 de diciembre en El Salvador
    const p = packageProgress([row('PENDING', '2026-12-01')], late);
    expect(p.overdue).toBe(0);
    expect(p.dueThisWeek).toBe(1);
  });
});

describe('Paquete PBC · fecha de referencia de los recordatorios y vigencia del enlace', () => {
  it('salta lo que ya agotó sus recordatorios; si no queda otra fecha, la más próxima', () => {
    const viejo = row('OVERDUE', '2026-11-15');
    expect(reminderAnchorFor([viejo, row('PENDING', '2026-12-20')], NOW)).toEqual(day('2026-12-20'));
    expect(reminderAnchorFor([row('OVERDUE', '2026-11-28'), row('PENDING', '2026-12-20')], NOW)).toEqual(day('2026-11-28')); // hoy le toca el último
    expect(reminderAnchorFor([viejo, row('OVERDUE', '2026-11-20')], NOW)).toEqual(day('2026-11-15'));
    expect(reminderAnchorFor([row('ACCEPTED')], NOW)).toBeNull();
  });
  it('el enlace sirve hasta 30 días después de la fecha más lejana', () => {
    expect(portalExpiryFor([day('2026-12-01'), day('2027-02-01'), day('2026-12-20')])).toEqual(day('2027-03-03'));
  });
});

describe('Paquete PBC · nextClientDue (ancla de recordatorios)', () => {
  it('la fecha más próxima de lo que espera al auditado, sin importar el orden', () => {
    const items = [row('PENDING', '2026-12-20'), row('OVERDUE', '2026-11-15'), row('REJECTED', '2026-12-05')];
    expect(nextClientDue(items)).toEqual(day('2026-11-15'));
    expect(nextClientDue([...items].reverse())).toEqual(day('2026-11-15'));
  });

  it('ignora lo entregado, aceptado y «no aplica» aunque tenga una fecha más próxima', () => {
    const items = [row('SUBMITTED', '2026-01-01'), row('ACCEPTED', '2026-01-02'), row('NOT_APPLICABLE', '2026-01-03'), row('PENDING', '2026-12-20')];
    expect(nextClientDue(items)).toEqual(day('2026-12-20'));
  });

  it('null si nada espera al auditado o no hay ítems', () => {
    expect(nextClientDue([])).toBeNull();
    expect(nextClientDue([row('SUBMITTED'), row('ACCEPTED')])).toBeNull();
  });

  it('devuelve una copia: modificarla no altera la fecha del ítem', () => {
    const items = [row('PENDING', '2026-12-20')];
    const r = nextClientDue(items)!;
    r.setUTCFullYear(1999);
    expect(items[0].dueDate.toISOString()).toBe('2026-12-20T00:00:00.000Z');
  });

  it('fechas iguales: devuelve esa fecha', () => {
    expect(nextClientDue([row('PENDING', '2026-12-20'), row('OVERDUE', '2026-12-20')])).toEqual(day('2026-12-20'));
  });
});

describe('Paquete PBC · planReminderAnchor (paso 3 de recomputePackage)', () => {
  const A = day('2026-12-05'); // en 4 días → etapa 1
  const B = day('2026-12-02'); // en 1 día → etapa 2
  const PAST = day('2026-11-20'); // hace 11 días → etapa 4

  it('nada espera al auditado → la ancla se borra y la etapa no se toca', () => {
    expect(planReminderAnchor({ currentAnchor: A, next: null, now: NOW })).toEqual({ reminderAnchor: null });
    expect(planReminderAnchor({ currentAnchor: A, next: null, now: NOW, resetStageToToday: true })).toEqual({ reminderAnchor: null });
  });

  it('nada espera y ya no había ancla → nada que escribir', () => {
    expect(planReminderAnchor({ currentAnchor: null, next: null, now: NOW })).toEqual({});
  });

  it('paquete nuevo (sin ancla): se fija la ancla SIN tocar la etapa (queda en 0, como F1)', () => {
    const patch = planReminderAnchor({ currentAnchor: null, next: A, now: NOW });
    expect(patch).toEqual({ reminderAnchor: A });
    expect('reminderStage' in patch).toBe(false);
    expect('reminderFailures' in patch).toBe(false);
  });

  it('la ancla no cambió → nada que escribir', () => {
    expect(planReminderAnchor({ currentAnchor: A, next: new Date(A.getTime()), now: NOW })).toEqual({});
  });

  it('la ancla cambió de día: se mueve y la etapa pasa a la de HOY con fallos en 0 (no se repite una etapa ya pasada)', () => {
    expect(planReminderAnchor({ currentAnchor: A, next: B, now: NOW })).toEqual({ reminderAnchor: B, reminderStage: 2, reminderFailures: 0 });
    expect(planReminderAnchor({ currentAnchor: A, next: PAST, now: NOW })).toEqual({ reminderAnchor: PAST, reminderStage: 4, reminderFailures: 0 });
    // Una fecha lejana (a más de 7 días) deja la etapa en 0.
    expect(planReminderAnchor({ currentAnchor: A, next: day('2027-02-01'), now: NOW })).toEqual({
      reminderAnchor: day('2027-02-01'), reminderStage: 0, reminderFailures: 0,
    });
  });

  it('resetStageToToday con la misma ancla: solo recalcula la etapa y los fallos (regla de F1 al rechazar)', () => {
    expect(planReminderAnchor({ currentAnchor: B, next: B, now: NOW, resetStageToToday: true })).toEqual({ reminderStage: 2, reminderFailures: 0 });
  });

  it('resetStageToToday con ancla nueva o distinta: fija la ancla y calcula la etapa contra ella', () => {
    expect(planReminderAnchor({ currentAnchor: null, next: B, now: NOW, resetStageToToday: true })).toEqual({
      reminderAnchor: B, reminderStage: 2, reminderFailures: 0,
    });
    expect(planReminderAnchor({ currentAnchor: A, next: B, now: NOW, resetStageToToday: true })).toEqual({
      reminderAnchor: B, reminderStage: 2, reminderFailures: 0,
    });
  });

  it('resetStageToToday: false se comporta como sin la opción', () => {
    expect(planReminderAnchor({ currentAnchor: A, next: A, now: NOW, resetStageToToday: false })).toEqual({});
  });
});

describe('cleanText (§9.3)', () => {
  it('texto normal: solo se recortan los espacios de los extremos', () => {
    expect(cleanText('  Estados financieros 2025  ', 300)).toBe('Estados financieros 2025');
    expect(cleanText('Línea 1\nLínea 2\tcon tabulación', 300)).toBe('Línea 1\nLínea 2\tcon tabulación');
    expect(cleanText('', 10)).toBe('');
    expect(cleanText('   \n\t  ', 10)).toBe('');
  });

  it('HTML y scripts no se tocan (se pintan como texto): no es tarea de esta función escapar', () => {
    expect(cleanText('<script>alert(1)</script> <b>x</b>', 300)).toBe('<script>alert(1)</script> <b>x</b>');
  });

  it('quita caracteres de control C0 y C1, incluidos NUL y DEL, y conserva \\n y \\t', () => {
    expect(cleanText('a\u0000b\u0001c\u0008d\u000Be\u000Cf\u000Eg\u001Fh\u007Fi\u0080j\u009Fk', 300)).toBe('abcdefghijk');
    expect(cleanText('a\nb\tc', 300)).toBe('a\nb\tc');
  });

  it('el retorno de carro: CRLF y CR suelto se convierten en salto de línea (no se pegan las líneas)', () => {
    expect(cleanText('uno\r\ndos\rtres', 300)).toBe('uno\ndos\ntres');
  });

  it.each([
    ['U+200B', '​'], ['U+200C', '‌'], ['U+200D', '‍'], ['U+200E', '‎'], ['U+200F', '‏'],
    ['U+202A', '‪'], ['U+202B', '‫'], ['U+202C', '‬'], ['U+202D', '‭'], ['U+202E', '‮'],
    ['U+2066', '⁦'], ['U+2067', '⁧'], ['U+2068', '⁨'], ['U+2069', '⁩'], ['U+FEFF', '﻿'],
  ])('quita %s (invisible o de dirección)', (_n, ch) => {
    expect(cleanText(`pdf${ch}.exe`, 300)).toBe('pdf.exe');
  });

  it('un título disfrazado con U+202E (derecha a izquierda) queda legible en su orden real', () => {
    expect(cleanText('Balance‮gpj.xlsx', 300)).toBe('Balancegpj.xlsx');
  });

  it('quita sustitutos sueltos (UTF-16 inválido) pero conserva los emojis completos', () => {
    expect(cleanText('a\uD800b\uDC00c', 300)).toBe('abc');
    expect(cleanText('😀 ok \uD83D', 300)).toBe('😀 ok');
    expect(cleanText('\uDE00😀', 300)).toBe('😀');
  });

  it('normaliza a NFC: «e» + acento combinado = «é» y las dos formas guardan lo mismo', () => {
    const nfd = 'Información'; // n + ó descompuesto
    expect(cleanText(nfd, 300)).toBe('Información');
    expect(cleanText(nfd, 300)).toBe(cleanText('Información', 300));
    expect(cleanText('ẛ̣', 300)).toBe('ẛ̣'); // NFC (no NFKC): no cambia el sentido del texto
  });

  it('colapsa más de 2 saltos de línea seguidos; deja 1 y 2', () => {
    expect(cleanText('a\n\n\n\n\nb', 300)).toBe('a\n\nb');
    expect(cleanText('a\n\nb', 300)).toBe('a\n\nb');
    expect(cleanText('a\nb', 300)).toBe('a\nb');
    expect(cleanText('a\r\n\r\n\r\nb', 300)).toBe('a\n\nb');
  });

  it('los caracteres que se quitan no cuentan para la longitud', () => {
    expect(cleanText(`${'x'.repeat(300)}​‮\u0000`, 300)).toHaveLength(300);
  });

  it('exactamente el máximo pasa; uno más NO se trunca en silencio: lanza PbcTextError', () => {
    expect(cleanText('x'.repeat(300), 300)).toHaveLength(300);
    let err: unknown;
    try {
      cleanText('x'.repeat(301), 300);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(PbcTextError);
    expect((err as PbcTextError).code).toBe('TOO_LONG');
    expect((err as PbcTextError).message).toBe('El texto no puede pasar de 300 caracteres.');
    expect((err as PbcTextError).name).toBe('PbcTextError');
  });

  it('un texto de 5 000 caracteres contra un máximo de 300 se rechaza; el espacio de relleno se recorta antes de medir', () => {
    expect(() => cleanText('t'.repeat(5000), 300)).toThrow(PbcTextError);
    expect(cleanText(`${' '.repeat(5000)}hola${' '.repeat(5000)}`, 10)).toBe('hola');
  });

  it('lo que no es texto (null, número, objeto) se rechaza con NOT_TEXT', () => {
    for (const bad of [null, undefined, 42, {}, ['a']]) {
      let err: unknown;
      try {
        cleanText(bad as unknown as string, 10);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(PbcTextError);
      expect((err as PbcTextError).code).toBe('NOT_TEXT');
    }
  });

  it('es idempotente: limpiar dos veces da lo mismo', () => {
    const hostile = ' ‮a\u0000b\r\n\r\n\r\nc​  ';
    const once = cleanText(hostile, 300);
    expect(cleanText(once, 300)).toBe(once);
  });
});

describe('safeCellText (inyección de fórmulas en Excel)', () => {
  it.each([
    ['=', '=1+1'], ['+', '+52 2222 3333'], ['-', '-5'], ['@', '@SUM(A1)'], ['tabulación', '\t=cmd'], ['retorno de carro', '\r=cmd'],
  ])('antepone un apóstrofo si empieza con %s', (_n, v) => {
    expect(safeCellText(v)).toBe(`'${v}`);
  });

  it('las fórmulas clásicas de ataque quedan neutralizadas', () => {
    expect(safeCellText("=HYPERLINK(\"http://malo\",\"x\")")).toBe("'=HYPERLINK(\"http://malo\",\"x\")");
    expect(safeCellText("=cmd|' /C calc'!A0")).toBe("'=cmd|' /C calc'!A0");
  });

  it('texto normal, vacío o con el símbolo en medio no cambia', () => {
    expect(safeCellText('Estados financieros')).toBe('Estados financieros');
    expect(safeCellText('a=b')).toBe('a=b');
    expect(safeCellText('x-y+z@w')).toBe('x-y+z@w');
    expect(safeCellText('')).toBe('');
    expect(safeCellText("'=ya protegido")).toBe("'=ya protegido");
  });

  it('solo el primer carácter importa: un espacio delante evita el prefijo (Excel no evalúa « =1»)', () => {
    expect(safeCellText(' =1+1')).toBe(' =1+1');
  });

  it('null y undefined → cadena vacía', () => {
    expect(safeCellText(null)).toBe('');
    expect(safeCellText(undefined)).toBe('');
  });
});
