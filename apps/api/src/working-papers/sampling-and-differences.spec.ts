/* eslint-disable @typescript-eslint/no-explicit-any */
import { PaperSectionsService } from './paper-sections.service';

/**
 * Recálculo del muestreo (PT-NIA530 S4) y hoja de diferencias (PT-FIN-B08): no se concluye con muestra incompleta
 * ni sin materialidad, los errores se acumulan aunque cada área no llegue a ME y los signos no se compensan.
 */
process.env.SUPABASE_URL ??= 'https://proyecto.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'clave-de-prueba';

const user = { id: 'u1', role: 'AUDITOR', organizationId: 'org1' } as any;
const MATERIALIDAD = { mg: 83_333, me: 50_000, uae: 4_167, paperId: 'a4' };

function service(prisma: any, paperCode: string, materialidad: any) {
  const s = new PaperSectionsService(prisma, { onSectionUpdated: jest.fn() } as any, null as any, null as any, null as any);
  jest.spyOn(s as any, 'assertPaperWritable').mockResolvedValue({ id: 'wp1', auditId: 'a1', paperCode });
  jest.spyOn(s, 'getMaterialidadByAudit').mockResolvedValue(materialidad);
  return s;
}

async function recalc(s2: any[], s3: any[], s5: any[], materialidad: any = MATERIALIDAD) {
  const update = jest.fn();
  const prisma = {
    paperSection: {
      findMany: jest.fn().mockResolvedValue([
        { sectionKey: 'S2', value: s2 }, { sectionKey: 'S3', value: s3 }, { sectionKey: 'S5', value: s5 },
      ]),
      update,
    },
  };
  const res = await service(prisma, 'PT-NIA530', materialidad).recalculateSamplingEvaluation('wp1', user);
  const value = update.mock.calls[0][0].data.value;
  return { res, value, area: (name: string) => value.filas.find((f: any) => f.area === name) };
}

const plan = (area: string, tipo: string, extra: Record<string, unknown> = {}) =>
  ({ 'Área / Papel': area, 'Tipo de muestreo': tipo, ...extra });
const disenoMus = [{ 'Área': 'Cartera', 'Factor k (según RD)': '3', 'n = k × Universo / ET': '89', 'Intervalo de muestreo (I)': '11235.96' }];
const item = (area: string, libros: number, auditado: number | null) => ({ area, bookValue: libros, auditedValue: auditado });

describe('PT-NIA530: recálculo', () => {
  it('un solo ítem de 89 planificados no da verde: queda «muestra incompleta»', async () => {
    const r = await recalc([plan('Cartera', 'MUS', { 'Muestra planificada (n)': '89' })], disenoMus, [item('Cartera', 1_000, 1_000)]);
    expect(r.area('Cartera')).toMatchObject({ accion: 'MUESTRA_INCOMPLETA', semaforo: 'GRIS' });
    expect(r.area('Cartera').nota).toMatch(/1 de 89/);
    expect(r.res.message).toMatch(/muestra incompleta/);
  });

  it('en MUS una partida grande cuenta por los aciertos que cubre', async () => {
    const r = await recalc([plan('Cartera', 'MUS')], disenoMus, [item('Cartera', 1_000_000, 1_000_000)]);
    expect(r.area('Cartera')).toMatchObject({ accion: 'NINGUNA', semaforo: 'VERDE' });
  });

  it('sin materialidad no hay conclusión, aunque el error sea enorme', async () => {
    const r = await recalc([plan('Gastos', 'Dirigido')], [], [item('Gastos', 600_000, 100_000)], { mg: null, me: null, uae: null });
    expect(r.area('Gastos')).toMatchObject({ accion: 'SIN_EVALUAR', semaforo: 'GRIS' });
    expect(r.res.message).not.toMatch(/dentro de los límites/);
  });

  it('las áreas del plan sin ningún resultado aparecen como «sin evaluar»', async () => {
    const r = await recalc([plan('Gastos', 'Dirigido'), plan('Nómina', 'Atributos')], [], [item('Gastos', 100, 100)]);
    expect(r.area('Nómina')).toMatchObject({ accion: 'SIN_EVALUAR' });
  });

  it('atributos: N/A no cuenta como examinada', async () => {
    const filas = [
      ...Array.from({ length: 29 }, () => ({ area: 'Compras', cumple: 'NO' })),
      ...Array.from({ length: 30 }, () => ({ area: 'Compras', cumple: 'NA' })),
    ];
    const r = await recalc(
      [plan('Compras', 'Atributos', { 'Muestra planificada (n)': '59', 'Tasa de Desviación Tolerable TDT (%)': '5', 'Nivel de Confianza (%)': '95' })],
      [], filas,
    );
    expect(r.area('Compras')).toMatchObject({ itemsExaminados: 29, accion: 'MUESTRA_INCOMPLETA' });
    expect(r.area('Compras').nota).toMatch(/30 marcadas N\/A/);
  });

  it('atributos sin tasa tolerable: sin evaluar, no verde', async () => {
    const r = await recalc([plan('Compras', 'Atributos')], [], [{ area: 'Compras', cumple: 'NO' }]);
    expect(r.area('Compras')).toMatchObject({ accion: 'SIN_EVALUAR', semaforo: 'GRIS' });
  });

  it('un control no efectivo se menciona en el mensaje', async () => {
    const filas = Array.from({ length: 30 }, (_, i) => ({ area: 'Compras', cumple: i < 6 ? 'SI' : 'NO' }));
    const r = await recalc([plan('Compras', 'Atributos', { 'Tasa de Desviación Tolerable TDT (%)': '5' })], [], filas);
    expect(r.area('Compras').accion).toBe('CONTROL_NO_EFECTIVO');
    expect(r.res.message).toMatch(/control no efectivo/);
  });
});

async function consolidate(papers: any[], materialidad: any = MATERIALIDAD, previa: any[] = [], excepciones: any[] = []) {
  const saved: Record<string, any> = {};
  const prisma = {
    workingPaper: { findMany: jest.fn().mockResolvedValue(papers) },
    auditStep: { findMany: jest.fn().mockResolvedValue(excepciones) },
    paperSection: {
      findUnique: jest.fn().mockResolvedValue({ value: previa }),
      update: jest.fn().mockImplementation(({ where, data }) => { saved[where.paperId_sectionKey.sectionKey] = data.value; }),
    },
  };
  const res: any = await service(prisma, 'PT-FIN-B08', materialidad).propagateDiferencias('wp1', user);
  return { res, saved };
}

const nia530 = (filas: any[]) => ({ code: 'M-1', title: 'Muestreo', paperCode: 'PT-NIA530', sections: [{ sectionKey: 'S4', value: { version: 2, filas } }] });
const dirigido = (area: string, error: number, accion = 'CERCA_DEL_LIMITE') =>
  ({ area, esMUS: false, esAtributos: false, accion, errorMasProbable: null, erroresEncontrados: error });
const sust = (...montos: string[]) => ({
  code: 'C-1', title: 'Sustantiva', paperCode: 'PT-FIN-C-SUST',
  sections: [{ sectionKey: 'S1', value: montos.map(m => ({ 'Diferencia ($)': m })) }],
});

describe('PT-FIN-B08: hoja de diferencias', () => {
  it('tres áreas de 40,000 que no llegan a ME suman 120,000 y superan MG', async () => {
    const { res, saved } = await consolidate([nia530([dirigido('A', 40_000), dirigido('B', 40_000), dirigido('C', 40_000)])]);
    expect(res.consolidated).toBe(3);
    expect(res.grandTotal).toBe(120_000);
    expect(saved.S3).toBe('ROJO_SALVEDAD_O_ADVERSA');
    expect(saved.S1[0].Tipo).toBe('Factual');
  });

  it('lo que está por debajo de la UAE no se acumula y se informa', async () => {
    const { res } = await consolidate([nia530([dirigido('A', 1_000), dirigido('B', 10_000)])]);
    expect(res.consolidated).toBe(1);
    expect(res.message).toMatch(/1 área\(s\) de muestreo quedaron por debajo de la UAE/);
  });

  it('+60,000 y −60,000 no se anulan', async () => {
    const { res, saved } = await consolidate([sust('60,000.00', '(60,000.00)')]);
    expect(res).toMatchObject({ grandTotal: 120_000, netTotal: 0, semaforo: 'ROJO_SALVEDAD_O_ADVERSA' });
    expect(saved.S2.at(-1)).toMatchObject({ 'Categoría': 'Neto (compensando signos)', 'Total Acumulado': '0.00' });
  });

  it('una sola diferencia negativa grande no sale verde', async () => {
    const { saved } = await consolidate([sust('-200,000.00')]);
    expect(saved.S3).toBe('ROJO_SALVEDAD_O_ADVERSA');
  });
});

async function confirmations(rows: any[], previas: any[] = []) {
  let saved: any[] = [];
  const prisma = {
    externalConfirmation: { findMany: jest.fn().mockResolvedValue(rows) },
    paperSection: {
      findUnique: jest.fn().mockResolvedValue({ value: previas }),
      update: jest.fn().mockImplementation(({ data }) => { saved = data.value; }),
    },
  };
  await service(prisma, 'PT-FIN-C-SUST', MATERIALIDAD).propagateConfirmaciones('wp1', user);
  return saved;
}

const conf = (over: Record<string, unknown>) => ({
  id: 'c1', type: 'BANK', respondentName: 'Banco', accountRef: 'x', amount: 100_000, responseAmount: null,
  responseReceivedAt: null, difference: null, differenceExplanation: null, alternativeProcedure: null, ...over,
});
const respondida = { responseAmount: 60_000, responseReceivedAt: new Date(), difference: 40_000 };

describe('PT-FIN-C-SUST: confirmaciones externas', () => {
  it('respondida con diferencia y luego procedimiento alternativo: conserva montos y no dice «no respondió»', async () => {
    const [fila] = await confirmations([conf({ ...respondida, status: 'ALT_PROCEDURE', alternativeProcedure: 'cobros posteriores' })]);
    expect(fila['Diferencia ($)']).toBe('40000.00');
    expect(fila['Descripción de la diferencia']).toMatch(/recibida.*con diferencia.*cobros posteriores/);
    expect(fila['Descripción de la diferencia']).not.toMatch(/no respondió/);
  });

  it('respondida y sin conciliar todavía también se lleva', async () => {
    const [fila] = await confirmations([conf({ ...respondida, status: 'RECEIVED' })]);
    expect(fila['Descripción de la diferencia']).toMatch(/pendiente de conciliar/);
    expect(fila['Diferencia ($)']).toBe('40000.00');
  });

  it('sin respuesta con procedimiento alternativo sigue como antes', async () => {
    const [fila] = await confirmations([conf({ status: 'ALT_PROCEDURE', alternativeProcedure: 'cobros posteriores' })]);
    expect(fila['Descripción de la diferencia']).toMatch(/no respondió/);
  });
});

const atributos = (tdt: string, n = '59', universo?: string) => plan('Compras', 'Atributos', {
  'Muestra planificada (n)': n, 'Tasa de Desviación Tolerable TDT (%)': tdt, 'Nivel de Confianza (%)': '95',
  ...(universo ? { 'Universo estimado (N)': universo } : {}),
});
const pruebas = (n: number, desviaciones = 0) =>
  Array.from({ length: n }, (_, i) => ({ area: 'Compras', cumple: i < desviaciones ? 'SI' : 'NO' }));

describe('PT-NIA530: muestras bien dimensionadas, proyección y completitud', () => {
  const musJusto = [{ 'Área': 'Cartera', 'Factor k (según RD)': '3', 'n = k × Universo / ET': '60', 'Intervalo de muestreo (I)': '16666.67' }];
  const sesenta = Array.from({ length: 60 }, () => item('Cartera', 1_000, 1_000));

  it('MUS sin errores con n = 3 × universo / ME queda verde', async () => {
    const r = await recalc([plan('Cartera', 'MUS')], musJusto, sesenta);
    expect(r.area('Cartera')).toMatchObject({ accion: 'NINGUNA', semaforo: 'VERDE' });
  });

  it('el mismo diseño con un error pide ampliar', async () => {
    const r = await recalc([plan('Cartera', 'MUS')], musJusto, [...sesenta.slice(1), item('Cartera', 1_000, 900)]);
    expect(r.area('Cartera').accion).toBe('AMPLIAR_MUESTRA');
  });

  it.each([['5', 59, undefined], ['5', 51, '200']])('atributos sin desviaciones (tasa %s %%, n %i) queda verde', async (tdt, n, universo) => {
    const r = await recalc([atributos(tdt, String(n), universo)], [], pruebas(n));
    expect(r.area('Compras')).toMatchObject({ accion: 'NINGUNA', semaforo: 'VERDE' });
  });

  it('atributos en población pequeña: una menos de las necesarias pide exactamente la que falta', async () => {
    const r = await recalc([atributos('5', '50', '200')], [], pruebas(50));
    expect(r.area('Compras')).toMatchObject({
      accion: 'AMPLIAR_MUESTRA', ampliacionSugerida: { itemsAdicionales: 1, muestraTotalSugerida: 51 },
    });
  });

  it('atributos con una desviación en 59 pide ampliar', async () => {
    const r = await recalc([atributos('5')], [], pruebas(59, 1));
    expect(r.area('Compras').accion).toBe('AMPLIAR_MUESTRA');
  });

  it('muestreo aleatorio: el error se proyecta al universo', async () => {
    const filas = [...Array.from({ length: 59 }, () => item('Gastos', 1_000, 1_000)), item('Gastos', 6_000, 1_000)];
    const r = await recalc([plan('Gastos', 'Aleatorio simple', { 'Universo estimado (N)': '1,000,000' })], [], filas);
    expect(r.area('Gastos').errorMasProbable).toBeCloseTo((5_000 * 1_000_000) / 65_000, 0);
    expect(r.area('Gastos')).toMatchObject({ proyeccion: 'RAZON', accion: 'PROPONER_AJUSTE' });
  });

  it('muestreo aleatorio con errores y sin universo en dólares: sin evaluar', async () => {
    const r = await recalc([plan('Gastos', 'Aleatorio sistemático', { 'Universo estimado (N)': '900' })], [], [item('Gastos', 6_000, 5_000)]);
    expect(r.area('Gastos')).toMatchObject({ accion: 'SIN_EVALUAR', semaforo: 'GRIS', errorMasProbable: null });
  });

  it('partidas apenas mayores que el intervalo no completan la muestra por redondeo', async () => {
    const diseno = [{ 'Área': 'Cartera', 'Factor k (según RD)': '3', 'n = k × Universo / ET': '40', 'Intervalo de muestreo (I)': '10000' }];
    const r = await recalc([plan('Cartera', 'MUS')], diseno, Array.from({ length: 20 }, () => item('Cartera', 11_000, 11_000)));
    expect(r.area('Cartera').accion).toBe('MUESTRA_INCOMPLETA');
  });

  it('«100%» en la muestra planificada no es 100 partidas', async () => {
    const r = await recalc([plan('Gastos', '100%', { 'Muestra planificada (n)': '100%' })], [], [item('Gastos', 500, 500)]);
    expect(r.area('Gastos').accion).toBe('NINGUNA');
  });
});

describe('PT-FIN-B08: cuándo no puede ser verde y qué no se suma', () => {
  const VERDE = 'VERDE_OPINION_SIN_SALVEDADES';

  it('con muestreo incompleto queda sin concluir', async () => {
    const { res, saved } = await consolidate([nia530([dirigido('Cartera', 0, 'MUESTRA_INCOMPLETA')])]);
    expect(saved.S3).toBe('GRIS_SIN_CONCLUIR');
    expect(res.message).toMatch(/Pendiente antes de concluir.*muestra incompleta/);
  });

  it('sin papeles de ejecución o sin evaluación de muestreo tampoco es verde', async () => {
    expect((await consolidate([])).saved.S3).toBe('GRIS_SIN_CONCLUIR');
    const sinEvaluar = { code: 'M-1', title: 'Muestreo', paperCode: 'PT-NIA530', sections: [] };
    expect((await consolidate([sinEvaluar])).saved.S3).toBe('GRIS_SIN_CONCLUIR');
  });

  it('con todo evaluado y sin diferencias es verde', async () => {
    expect((await consolidate([sust(), nia530([dirigido('A', 0, 'NINGUNA')])])).saved.S3).toBe(VERDE);
  });

  it('una excepción del programa sin registrar queda pendiente y no se suma', async () => {
    const excepcion = { refNumber: 'P-01-A', exceptionAmount: '18000', procedure: { section: { paper: { code: 'A-08' } } } };
    const { res, saved } = await consolidate([sust(), nia530([dirigido('A', 0, 'NINGUNA')])], MATERIALIDAD, [], [excepcion]);
    expect(saved.S3).not.toBe(VERDE);
    expect(res.grandTotal).toBe(0);
    expect(res.pendientes.join()).toContain('excepción P-01-A de A-08 ($18000.00)');
  });

  it('muchos errores pequeños que juntos alcanzan la UAE se acumulan', async () => {
    const { res, saved } = await consolidate([nia530(Array.from({ length: 30 }, (_, i) => dirigido(`A${i}`, 4_000, 'NINGUNA')))]);
    expect(res.grandTotal).toBe(120_000);
    expect(saved.S3).toBe('ROJO_SALVEDAD_O_ADVERSA');
  });

  it('una UAE mal digitada no descarta errores', async () => {
    const { res } = await consolidate([nia530([dirigido('A', 60_000, 'PROPONER_AJUSTE')])], { mg: 83_333, me: 50_000, uae: 70_000 });
    expect(res.grandTotal).toBe(60_000);
    expect(res.message).toMatch(/UAE de PT-A4 no es menor/);
  });

  it('el error conocido que ya está en la sustantiva no se suma dos veces', async () => {
    const sustantiva = { code: 'C-1', title: 'Cartera', paperCode: 'PT-FIN-C-SUST',
      sections: [{ sectionKey: 'S1', value: [{ 'Área/Cuenta': 'Cartera', 'Diferencia ($)': '45,000.00' }] }] };
    const muestreo = nia530([{ area: 'Cartera', accion: 'PROPONER_AJUSTE', errorMasProbable: 50_000, proyeccion: 'MUS', erroresEncontrados: 45_000 }]);
    muestreo.sections.push({ sectionKey: 'S5', value: [item('Cartera', 100_000, 55_000)] } as any);
    const { res } = await consolidate([muestreo, sustantiva]);
    expect(res.grandTotal).toBe(50_000);
    expect(res.semaforo).toBe('AMARILLO_EVALUAR_SALVEDAD');
  });

  it('lo marcado «Corregido» no se suma y la marca se conserva al volver a consolidar', async () => {
    const primera = await consolidate([sust('90,000.00')]);
    expect(primera.saved.S3).toBe('ROJO_SALVEDAD_O_ADVERSA');
    const marcada = primera.saved.S1.map((r: any) => ({ ...r, Estado: 'Corregido' }));
    const segunda = await consolidate([sust('90,000.00')], MATERIALIDAD, marcada);
    expect(segunda.saved.S1[0].Estado).toBe('Corregido');
    expect(segunda.res.grandTotal).toBe(0);
    const noCorregida = await consolidate([sust('90,000.00')], MATERIALIDAD, [{ ...marcada[0], Estado: 'No corregido' }]);
    expect(noCorregida.res.grandTotal).toBe(90_000);
  });

  it('las partes relacionadas se muestran pero no se suman, y si superan MG queda pendiente revelar', async () => {
    const nia550 = { code: 'C-13', title: 'Partes', paperCode: 'PT-NIA550',
      sections: [{ sectionKey: 'S5', value: [{ 'Parte Relacionada / Transacción': 'Préstamo', 'Monto $': '200,000' }] }] };
    const { res, saved } = await consolidate([nia550]);
    expect(res.grandTotal).toBe(0);
    expect(saved.S1[0].Tipo).toBe('Informativo');
    expect(saved.S3).toBe('GRIS_SIN_CONCLUIR');
  });

  it('sin materialidad borra el semáforo anterior', async () => {
    const { saved } = await consolidate([sust('90,000.00')], { mg: null, me: null, uae: null });
    expect(saved.S3).toBe('GRIS_SIN_CONCLUIR');
    expect(saved.S2).toEqual([]);
  });
});

describe('PT-FIN-C-SUST: respuestas sin saldo y marcas del auditor', () => {
  it.each(['RECEIVED', 'ALT_PROCEDURE'])('respondida sin monto (%s) no desaparece', async status => {
    const [fila] = await confirmations([conf({ status, responseReceivedAt: new Date() })]);
    expect(fila['Descripción de la diferencia']).toMatch(/sin indicar saldo/);
    expect(fila._pendiente).toBe(true);
  });

  it('conserva la naturaleza y el AJE que puso el auditor si la diferencia no cambió', async () => {
    const previa = { _origen: 'CONFIRMACION_EXTERNA', _confirmationId: 'c1', 'Diferencia ($)': '40000.00',
      'Proponer AJE (Sí/No/Pendiente)': 'Explicada' };
    const [fila] = await confirmations([conf({ ...respondida, status: 'RECONCILED' })], [previa]);
    expect(fila['Proponer AJE (Sí/No/Pendiente)']).toBe('Explicada');
    expect(fila['Descripción de la diferencia']).toMatch(/conciliada por el auditor/);
  });
});

describe('hallazgos de la tercera revisión', () => {
  const sustEstado = (estado: string) => ({
    code: 'C-1', title: 'Sustantiva', paperCode: 'PT-FIN-C-SUST',
    sections: [{ sectionKey: 'S1', value: [{ 'Diferencia ($)': '90,000.00', 'Proponer AJE (Sí/No/Pendiente)': estado }] }],
  });

  it.each(['Corregido parcialmente', 'Corregido: No', 'Registrado parcialmente', 'Ajustado en 10%',
    'Registrada como diferencia no ajustada'])('«%s» sigue sumando', async estado => {
    const { res, saved } = await consolidate([sustEstado(estado)]);
    expect(res.grandTotal).toBe(90_000);
    expect(saved.S3).toBe('ROJO_SALVEDAD_O_ADVERSA');
  });

  it.each(['Corregido', 'Explicada.', 'Ajustado por el cliente', 'No es una incorrección'])('«%s» no suma', async estado => {
    const { res } = await consolidate([sustEstado(estado)]);
    expect(res.grandTotal).toBe(0);
  });

  it('sin UAE o con UAE mal digitada no hay verde', async () => {
    const sinUae = await consolidate([sust('82,000.00')], { mg: 83_333, me: null, uae: null });
    expect(sinUae.saved.S3).toBe('GRIS_SIN_CONCLUIR');
    const malDigitada = await consolidate([sust('60,000.00')], { mg: 83_333, me: 50_000, uae: 70_000 });
    expect(malDigitada.saved.S3).toBe('AMARILLO_EVALUAR_SALVEDAD');
    const chica = await consolidate([sust('1,000.00')], { mg: 83_333, me: 50_000, uae: 70_000 });
    expect(chica.saved.S3).toBe('GRIS_SIN_CONCLUIR');
  });

  it('si la materialidad cambió después de evaluar el muestreo no hay verde', async () => {
    const muestreo = { code: 'M-1', title: 'Muestreo', paperCode: 'PT-NIA530',
      sections: [{ sectionKey: 'S4', value: { version: 2, mg: 200_000, me: 150_000, uae: 5_000, filas: [] } }] };
    const { res, saved } = await consolidate([muestreo]);
    expect(saved.S3).toBe('GRIS_SIN_CONCLUIR');
    expect(res.message).toMatch(/materialidad cambió/);
  });

  it('si cambió el diseño (S3) después de evaluar no hay verde', async () => {
    const muestreo = nia530([]);
    Object.assign(muestreo.sections[0].value, { calculadoEn: '2026-01-01T00:00:00Z' });
    muestreo.sections.push({ sectionKey: 'S3', value: [], updatedAt: new Date('2026-02-01T00:00:00Z') } as any);
    const { res } = await consolidate([muestreo]);
    expect(res.message).toMatch(/cambios en el diseño o la selección/);
  });

  it('una fila que perdió sus marcas al editarse no se duplica', async () => {
    const editada = { 'Área/Cuenta': '', 'Diferencia ($)': '40000.00', 'Proponer AJE (Sí/No/Pendiente)': 'Explicada' };
    const [primera] = await confirmations([conf({ ...respondida, status: 'RECONCILED' })]);
    editada['Área/Cuenta'] = primera['Área/Cuenta'] as string;
    const filas = await confirmations([conf({ ...respondida, status: 'RECONCILED' })], [editada]);
    expect(filas).toHaveLength(1);
    expect(filas[0]['Proponer AJE (Sí/No/Pendiente)']).toBe('Explicada');
  });
});

describe('muestreo: cobertura MUS y universo del muestreo aleatorio', () => {
  const diseno41 = [{ 'Área': 'Cartera', 'Factor k (según RD)': '3', 'n = k × Universo / ET': '41', 'Intervalo de muestreo (I)': '10000' }];

  it('partidas de 1.5 intervalos que pudieron salir dos veces no deja la muestra incompleta, pero se avisa', async () => {
    const s5 = [...Array.from({ length: 37 }, () => item('Cartera', 5_000, 5_000)), item('Cartera', 15_000, 15_000), item('Cartera', 15_000, 15_000)];
    const r = await recalc([plan('Cartera', 'MUS')], diseno41, s5);
    expect(r.area('Cartera').accion).not.toBe('MUESTRA_INCOMPLETA');
    expect(r.area('Cartera').nota).toMatch(/salieron más de una vez/);
  });

  const azar = (universo: string) => recalc(
    [plan('Compras', 'Aleatorio simple', { 'Universo estimado (N)': universo })], [],
    [item('Compras', 65_000, 64_900)],
  );

  it.each(['1,000,000 (1,200 facturas)', '80,000 facturas'])('universo «%s» no se usa para proyectar', async universo => {
    const r = await azar(universo);
    expect(r.area('Compras')).toMatchObject({ accion: 'SIN_EVALUAR', errorMasProbable: null });
  });

  it('universo escrito como importe sí proyecta', async () => {
    const r = await azar('$1,000,000.00');
    expect(r.area('Compras').errorMasProbable).toBeCloseTo(1538.46, 1);
  });
});

describe('etapa 2: diferencias que no se pierden ni se duplican', () => {
  const filas = (value: any[], codigo = 'C-1') => ({ code: codigo, title: 'Sustantiva', paperCode: 'PT-FIN-C-SUST', sections: [{ sectionKey: 'S1', value }] });

  it('lee la diferencia escrita en la tabla aunque la columna con «($)» venga vacía', async () => {
    const { res } = await consolidate([filas([{ 'Área/Cuenta': 'Inventario', 'Diferencia ($)': '', Diferencia: '80,000' }])]);
    expect(res.grandTotal).toBe(80_000);
  });

  it('avisa de las filas sin importe', async () => {
    const { res } = await consolidate([filas([{ 'Área/Cuenta': 'Inventario', Diferencia: '' }])]);
    expect(res.message).toMatch(/1 fila\(s\) sin importe/);
  });

  it('la misma confirmación en dos sustantivas se suma una vez', async () => {
    const fila = { _confirmationId: 'c1', 'Área/Cuenta': 'Banco', 'Diferencia ($)': '12,000' };
    const { res } = await consolidate([filas([fila], 'C-1'), filas([fila], 'C-2')]);
    expect(res.grandTotal).toBe(12_000);
  });

  it('conserva y suma las filas escritas a mano en B-08, sin duplicar las generadas', async () => {
    const primera = await consolidate([filas([{ 'Diferencia ($)': '10,000' }])]);
    const manual = { '#': '', 'Papel de Origen': '', 'Área/Cuenta': 'Asiento de cierre', 'Diferencia $': '25,000', Estado: '' };
    const segunda = await consolidate([filas([{ 'Diferencia ($)': '10,000' }])], MATERIALIDAD, [...primera.saved.S1, manual]);
    expect(segunda.saved.S1).toHaveLength(2);
    expect(segunda.res.grandTotal).toBe(35_000);
    const tercera = await consolidate([filas([{ 'Diferencia ($)': '10,000' }])], MATERIALIDAD, segunda.saved.S1);
    expect(tercera.saved.S1).toHaveLength(2);
    expect(tercera.res.grandTotal).toBe(35_000);
  });
});

describe('propagar ajustes a B-09', () => {
  async function ajustes(b08: any[], adj: any[], libro: any[] = []) {
    const saved: any[] = [];
    const prisma = {
      workingPaper: { findFirst: jest.fn().mockImplementation(({ where }) =>
        ({ sections: [{ value: where.paperCode === 'PT-FIN-B08' ? b08 : adj }] })) },
      paperSection: { findUnique: jest.fn().mockResolvedValue({ value: libro }), update: jest.fn().mockImplementation(({ data }) => saved.push(data.value)) },
    };
    const res: any = await service(prisma, 'PT-FIN-B09', MATERIALIDAD).propagateAjustes('wp1', user);
    return { res, libro: saved.at(-1) };
  }
  const pierna = (naturaleza: string, cuenta: string, monto: string, estado = 'ACEPTADO_CLIENTE') =>
    ({ '# AJE': 'AJE-002', Naturaleza: naturaleza, 'Cuenta Código': cuenta, 'Monto $': monto, Estado: estado });

  it('trae lo escrito en pantalla, con encabezados abreviados o con la ayuda pegada', async () => {
    const { res, libro } = await ajustes(
      [{ '# AJE': 'AJE-001', 'Monto Debe': '100', 'Monto Haber': '100', 'Estado. # AJE con formato AJE-001': 'Aceptado' }],
      [pierna('Dr', '1101', '50'), pierna('Cr', '4101', '50')],
    );
    expect(res.added).toBe(2);
    expect(libro.map((r: any) => r['# AJE'])).toEqual(['AJE-001', 'AJE-002']);
  });

  it('un asiento de tres líneas no pierde ninguna y volver a propagar no duplica', async () => {
    const piernas = [pierna('Dr', '1101', '30'), pierna('Dr', '1102', '20'), pierna('Cr', '4101', '50')];
    const primera = await ajustes([], piernas);
    expect(primera.libro).toHaveLength(2);
    const segunda = await ajustes([], piernas, primera.libro);
    expect(segunda.libro).toHaveLength(2);
    expect(segunda.res.added).toBe(0);
  });

  it('lo rechazado después se marca en el libro', async () => {
    const { res, libro } = await ajustes([], [pierna('Dr', '1101', '50', 'RECHAZADO'), pierna('Cr', '4101', '50', 'RECHAZADO')],
      [{ '# AJE': 'AJE-002', Origen: 'PT-ADJ-RECLASIF', Estado: 'Propuesto' }]);
    expect(libro[0].Estado).toBe('Rechazado');
    expect(res.message).toMatch(/1 marcada\(s\) como rechazada/);
  });
});
