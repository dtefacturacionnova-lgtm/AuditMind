import { keepsFullName, parseColumnsFromAiHint, shortColumnLabel } from '../../../web/src/lib/matrix-columns';
import { communicatedFindings, followUpMatrix, overdueList, ratesByArea, responseStatus, type SourceFinding } from './findings-source';
import { PAPER_TEMPLATES } from './paper-templates';

const now = new Date('2027-03-10T18:00:00Z');
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const finding = (id: string, o: Partial<SourceFinding> = {}): SourceFinding => ({
  id, title: `Hallazgo ${id}`, condition: 'Condición', criteria: 'Política', effect: 'Efecto', recommendation: 'Corregir', severity: 'MEDIUM', status: 'APPROVED',
  managementResponse: null, dueDate: null, workingPaper: { title: 'Compras' }, actions: [], ...o,
});
type Rows = Record<string, string>[];
const STATE = 'Estado actual (Cerrado ✓ / Vigente ⏳ / Vencido ⚠ / Reabierto 🔄)';

describe('seguimiento de hallazgos traído del módulo', () => {
  const findings = [
    finding('a', { severity: 'CRITICAL', status: 'IN_PROGRESS', managementResponse: 'De acuerdo', actions: [{ dueDate: d('2027-03-05'), status: 'PENDING' }, { dueDate: d('2027-04-01'), status: 'PENDING' }] }),
    finding('b', { status: 'CLOSED', dueDate: d('2027-01-01') }),
    finding('c', { title: 'H-007 — Nómina', status: 'IN_PROGRESS', actions: [{ dueDate: d('2027-03-10'), status: 'PENDING' }] }),
    finding('x', { status: 'DRAFT' }),
    finding('r', { status: 'ACCEPTED_RISK' }),
  ];

  it('arma la matriz con estado y atraso por días; lo que vence hoy no está vencido y el borrador no entra', () => {
    const r = followUpMatrix([], findings, now)!;
    const rows = r.value as Rows;
    expect(rows.map((x) => [x.ID, x[STATE], x['Días vencido'], x['Fecha compromiso']])).toEqual([
      ['H-001', 'Vencido ⚠', '5', '05/03/2027'], ['H-002', 'Cerrado ✓', '', '01/01/2027'], ['H-007', 'Vigente ⏳', '', '10/03/2027'], ['H-005', 'Riesgo aceptado', '', ''],
    ]);
    expect(rows[0]).toMatchObject({ 'Riesgo (Alto/Medio/Bajo)': 'Alto', 'Respuesta recibida (Sí/No/Fecha)': 'Sí', 'Plan de acción (Sí/No/N/A)': 'Sí' });
    expect(rows[2]['Área / Ciclo']).toBe('Nómina');
    expect(r.notes.join(' ')).toContain('1 hallazgo en borrador');
  });

  it('al volver a traer actualiza los hechos y respeta lo escrito, las filas a mano y el ID', () => {
    const before = followUpMatrix([], findings, now)!.value as Rows;
    const mine = { ID: 'H-900', 'Área / Ciclo': 'Otro' };
    const edited = [{ ...before[0], 'Área / Ciclo': 'Tesorería', Observaciones: 'Llamé al jefe' }, mine, ...before.slice(1)];
    const closed = findings.map((f) => (f.id === 'a' ? { ...f, status: 'CLOSED' as const } : f));
    const after = followUpMatrix(edited, closed, now)!.value as Rows;
    expect(after).toHaveLength(5);
    expect(after[0]).toMatchObject({ ID: 'H-001', 'Área / Ciclo': 'Tesorería', Observaciones: 'Llamé al jefe', [STATE]: 'Cerrado ✓', 'Días vencido': '' });
    expect(after[1]).toBe(mine);
    expect(followUpMatrix(after, closed, now)).toBeNull();
  });

  it('calcula las tasas por área y la lista de vencidos con la matriz', () => {
    const matrix = followUpMatrix([], findings, now)!.value;
    const rates = ratesByArea(matrix)!;
    expect(rates.value.at(-1)).toMatchObject({ 'Área / Proceso': 'Total', '# Total hallazgos': '4', '# Cerrados': '1', '# Vigentes': '1', '# Vencidos': '1', '% Completado (= Cerrados/Total)': '25%' });
    expect(rates.notes.join(' ')).toContain('riesgo aceptado');
    const mine = { ID: 'H-001', 'Días vencido': '2', 'Últimos contactos realizados': 'Correo' };
    expect(overdueList([mine], matrix)!.value).toEqual([{ ...mine, 'Días vencido': '5' }]);
    expect(overdueList([], matrix)!.value).toMatchObject([{ ID: 'H-001', 'Fecha límite original': '05/03/2027' }]);
  });

  it('la carta ordena por riesgo, y el estado de la respuesta solo incluye lo comunicado, con el mismo ID', () => {
    const letter = communicatedFindings([], findings)!.value as Rows;
    expect(letter.map((r) => r.ID)).toEqual(['H-001', 'H-002', 'H-007', 'H-005']);
    const status = responseStatus([], [letter[2]], findings, now)!.value as Rows;
    expect(status).toMatchObject([{ 'ID Hallazgo': 'H-007', 'Plan de acción presentado (Sí / No)': 'Sí' }]);
  });

  it('usa exactamente los encabezados que guarda la pantalla', () => {
    const matrix = followUpMatrix([], findings, now)!.value;
    const letter = communicatedFindings([], findings)!.value;
    const tables: [string, string, Record<string, unknown>[]][] = [
      ['PT-HALL-RESP', 'S1', matrix], ['PT-HALL-RESP', 'S2', ratesByArea(matrix)!.value], ['PT-HALL-RESP', 'S3', overdueList([], matrix)!.value],
      ['PT-HALL-COM', 'S2', letter], ['PT-HALL-COM', 'S5', responseStatus([], letter, findings, now)!.value],
    ];
    for (const [paper, key, rows] of tables) {
      const columns = parseColumnsFromAiHint(PAPER_TEMPLATES[paper].find((s) => s.sectionKey === key)!.aiHint).map((c) => (keepsFullName(c) ? c : shortColumnLabel(c)));
      const used = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => !k.startsWith('_'));
      expect({ paper, key, missing: used.filter((k) => !columns.includes(k)) }).toEqual({ paper, key, missing: [] });
    }
  });
});
