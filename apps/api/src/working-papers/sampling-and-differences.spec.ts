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

async function consolidate(papers: any[], materialidad: any = MATERIALIDAD) {
  const saved: Record<string, any> = {};
  const prisma = {
    workingPaper: { findMany: jest.fn().mockResolvedValue(papers) },
    paperSection: {
      update: jest.fn().mockImplementation(({ where, data }) => { saved[where.paperId_sectionKey.sectionKey] = data.value; }),
    },
  };
  const res: any = await service(prisma, 'PT-FIN-B08', materialidad).propagateDiferencias('wp1', user);
  return { res, saved };
}

const nia530 = (filas: any[]) => ({ code: 'M-1', title: 'Muestreo', paperCode: 'PT-NIA530', sections: [{ sectionKey: 'S4', value: { filas } }] });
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

async function confirmations(rows: any[]) {
  let saved: any[] = [];
  const prisma = {
    externalConfirmation: { findMany: jest.fn().mockResolvedValue(rows) },
    paperSection: {
      findUnique: jest.fn().mockResolvedValue({ value: [] }),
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
