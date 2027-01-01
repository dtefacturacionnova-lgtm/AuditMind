import { FIELD_LABELS, RISK_LEVEL_LABELS, testLabel } from './caats-labels';
import { formatDate } from './utils';

/** Columna que agrega el servicio cuando leyó el archivo (`ROW_KEY` en ordering.py). */
const ROW_KEY = 'Fila del archivo';
/** Para llenar a mano: lo que contestó el cliente y lo que concluyó el auditor sobre cada caso. */
const FOLLOW_UP = ['Respuesta del cliente', 'Conclusión del auditor'];

type Cell = string | number | boolean | null;
type Row = Record<string, unknown>;
export interface Sheet { name: string; rows: Cell[][] }

interface Group { test: string; risk: string; description: string; count: number; rows: Row[] }

/** Excel trata como fórmula lo que empieza con = + - @ en cuanto alguien edita la celda: esos textos llevan un apóstrofo delante. */
export function safeCell(value: unknown): Cell {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  const text = Array.isArray(value) ? value.map(v => (v && typeof v === 'object' ? JSON.stringify(v) : String(v))).join(', ')
    : typeof value === 'object' ? JSON.stringify(value) : String(value);
  const isNumber = /^[+-]?[\d.,]+$/.test(text.trim());
  return (/^[=+\-@\t\r]/.test(text) && !isNumber ? `'${text}` : text).slice(0, 32_767);
}

/** Nombre de hoja válido en Excel: hasta 31 caracteres y sin : \\ / ? * [ ]. El número al inicio evita repetidos. */
const sheetName = (i: number, title: string): string => `${i} ${title.replace(/[:\\/?*[\]]/g, '-')}`.slice(0, 31).trim();

function groupsOf(result: Row): Group[] {
  const findings = (Array.isArray(result.findings) ? result.findings : []) as Array<{
    test_name: string; risk_level: string; record_count: number; description: string; sample_records?: Row[];
  }>;
  const groups = findings.map(f => ({
    test: testLabel(f.test_name), risk: RISK_LEVEL_LABELS[f.risk_level] ?? f.risk_level, description: f.description, count: f.record_count,
    rows: f.sample_records ?? [],
  }));
  const anomalies = (Array.isArray(result.top_anomalies) ? result.top_anomalies : []) as Array<{ anomaly_score: number; flags?: string[]; record?: Row }>;
  if (anomalies.length > 0) {
    groups.push({
      test: 'Anomalías', risk: '', description: 'Registros que se apartan del comportamiento del resto. Una anomalía no es por sí sola un error.',
      count: Number(result.anomaly_count ?? anomalies.length),
      rows: anomalies.map(a => ({ ...a.record, Señales: (a.flags ?? []).join('; '), Puntaje: a.anomaly_score })),
    });
  }
  return groups;
}

export const hasExceptions = (result: Row): boolean => groupsOf(result).some(g => g.rows.length > 0);

/** Libro de seguimiento: una hoja índice y una por prueba, con todos los casos y las columnas para la respuesta y la conclusión. */
export function exceptionSheets(result: Row, info: { analysis: string; file?: string | null; date: Date }): Sheet[] {
  const groups = groupsOf(result);
  const index: Cell[][] = [
    ['Análisis', safeCell(info.analysis)],
    ...(info.file ? [['Archivo', safeCell(info.file)]] : []),
    ['Generado', formatDate(info.date.toISOString())],
  ];
  const notice = (result.coverage as { notice?: string } | undefined)?.notice;
  if (notice) index.push(['Cobertura', safeCell(notice)]);
  index.push(
    ['Nota', 'Un caso puede aparecer en más de una prueba. Cuando la prueba agrupa registros, cada línea es un grupo y no lleva número de fila.'],
    [],
    ['Hoja', 'Prueba', 'Nivel de riesgo', 'Registros del hallazgo', 'Líneas en la hoja', 'Descripción'],
  );

  const sheets: Sheet[] = [];
  for (const g of groups) {
    const name = g.rows.length > 0 ? sheetName(sheets.length + 1, g.test) : 'Sin detalle';
    index.push([name, safeCell(g.test), g.risk, g.count, g.rows.length, safeCell(g.description)]);
    if (g.rows.length === 0) continue;
    const keys = [...new Set(g.rows.flatMap(r => Object.keys(r)))];
    const columns = keys.includes(ROW_KEY) ? [ROW_KEY, ...keys.filter(k => k !== ROW_KEY)] : keys;
    sheets.push({
      name,
      rows: [
        ['N.º', ...columns.map(k => safeCell(FIELD_LABELS[k] ?? k)), ...FOLLOW_UP],
        ...g.rows.map((r, i) => [i + 1, ...columns.map(k => safeCell(r[k])), ...FOLLOW_UP.map(() => '')]),
      ],
    });
  }
  return [{ name: 'Índice', rows: index }, ...sheets];
}
