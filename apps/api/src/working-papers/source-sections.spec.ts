import { PULLS, headerText, parseSourceRef, referenceText, summarize, type HeaderData } from './source-sections';

const header: HeaderData = { entity: 'Comercial Ejemplo', title: 'Auditoría 2026', periodStart: new Date('2026-01-01'), periodEnd: new Date('2026-12-31'), lead: 'Persona A', firm: null };
const values = (o: Record<string, unknown>) => new Map(Object.entries(o));

describe('secciones de referencia', () => {
  it('lee las dos formas de escribir la fuente', () => {
    expect(parseSourceRef('PT-COSO::S6,S7')).toEqual([{ paper: 'PT-COSO', section: 'S6' }, { paper: 'PT-COSO', section: 'S7' }]);
    expect(parseSourceRef('PT-ITGC::S6,PT-ITGC::S7')).toHaveLength(2);
  });

  it('el encabezado sale de los datos del encargo, sin correr las fechas un día', () => {
    expect(headerText(header)).toBe('Entidad: Comercial Ejemplo\nEncargo: Auditoría 2026\nPeríodo auditado: del 01/01/2026 al 31/12/2026\nResponsable del encargo: Persona A');
  });

  it('resume la tabla de origen con sus columnas principales, aunque se hayan guardado abreviadas', () => {
    expect(summarize([{ 'Área/Ciclo': 'Ingresos', 'RI': 'ALTO', 'RC': 'MODERADO', 'Cuenta/Saldo estimado': '900' }], 'PT-A5::S1')).toBe('• Ingresos · ALTO · MODERADO');
  });

  it('junta lo que haya y devuelve null si la fuente está vacía', () => {
    const coso = { paperCode: 'PT-COSO', code: 'A-04C', sections: [{ sectionKey: 'S6', value: 'CON_DEBILIDADES_SIGNIFICATIVAS' }, { sectionKey: 'S7', value: null }] };
    expect(referenceText('PT-COSO::S6,S7', header, [coso])).toMatch(/^A-04C — .*: CON DEBILIDADES SIGNIFICATIVAS$/);
    expect(referenceText('PT-COSO::S6,S7', header, [])).toBeNull();
  });
});

describe('traer de la fuente', () => {
  const aje = (ref: string, debe: string, haber = '') => ({ '# AJE': ref, 'Monto Debe': debe, 'Monto Haber': haber, 'Descripción Técnica': `Ajuste ${ref}` });
  const b08 = values({
    S4: [aje('AJE-001', '1,000.00'), aje('AJE-001', '', '1,000.00'), aje('AJE-002', '200'), aje('AJE-003', '50'), aje('AJE-004', '70')],
    S5: [{ '# AJE': 'AJE-001', 'Decisión': 'Rechaza' }, { '# AJE': 'AJE-002', 'Decisión': 'Acepta' }, { '# AJE': 'AJE-003', 'Decisión': 'Acepta parcialmente' }],
  });

  it('no ajustadas: rechazadas y sin respuesta, cada asiento una vez, y avisa de las parciales', () => {
    const r = PULLS['PT-FIN-B08::S6'].build(new Map(), b08, header, [], new Date())!;
    expect(r.value).toBe(1070);
    expect(r.notes!.join(' ')).toContain('AJE-003');
  });

  it('comunicación al gobierno: agrega los ajustes que faltan sin tocar las filas del auditor', () => {
    const mine = { 'AJE / Referencia': 'AJE-002', 'Descripción': 'Mi texto', 'Monto': '200', 'Estado': 'Aceptado' };
    const rows = PULLS['PT-NIA260::S6'].build(b08, values({ S6: [mine] }), header, [], new Date())!.value as Record<string, string>[];
    expect(rows[0]).toEqual(mine);
    expect(rows.map((r) => r['AJE / Referencia'])).toEqual(['AJE-002', 'AJE-001', 'AJE-003', 'AJE-004']);
    expect(rows[3].Estado).toBe('Pendiente');
  });

  it('deficiencias: separa las menores y avisa de las que no tienen severidad', () => {
    const r = PULLS['PT-NIA260::S4'].build(values({ S1: [
      { 'Descripción de la deficiencia': 'Sin conciliaciones', 'Severidad': 'DEFICIENCIA_SIGNIFICATIVA' },
      { 'Descripción de la deficiencia': 'Archivo incompleto', 'Severidad': 'DEFICIENCIA_MENOR' },
      { 'Descripción de la deficiencia': 'Accesos sin revisar' },
    ] }), new Map(), header, [], new Date())!;
    expect(r.value).toContain('1. Sin conciliaciones (deficiencia significativa)');
    expect(r.value).toContain('1 deficiencia menor.');
    expect(r.value).not.toContain('Archivo incompleto');
    expect(r.notes).toHaveLength(1);
  });

  it('tipo de opinión: traduce a la lista del dictamen', () => {
    expect(PULLS['PT-FIN-DICT::S6'].build(values({ S8: 'OPINION_SIN_MODIFICAR' }), new Map(), header, [], new Date())!.value).toBe('SIN_MODIFICAR');
    expect(PULLS['PT-FIN-DICT::S6'].build(values({ S8: 'SALVEDAD_INCORRECCIÓN_MATERIAL' }), new Map(), header, [], new Date())!.value).toBe('SALVEDAD_INCORRECCIÓN_MATERIAL');
    expect(PULLS['PT-FIN-DICT::S6'].build(new Map(), new Map(), header, [], new Date())).toBeNull();
  });
});
