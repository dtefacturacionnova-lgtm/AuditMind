import { apiClient } from './api-client';
import { rowsNote, runCaatsAnalysis, sendsWholeFile, type CaatsSource } from './caats-run';

jest.mock('./api-client', () => ({ apiClient: { post: jest.fn(), postForm: jest.fn() } }));
const post = apiClient.post as jest.Mock;
const postForm = apiClient.postForm as jest.Mock;

const rows = Array.from({ length: 3 }, (_, i) => ({ monto: i + 1 }));
const file = new File(['monto\n1\n'], 'mayor.csv');
const small: CaatsSource = { data: { rows, totalRows: 3, truncated: false, headerRowIndex: 0 }, file };
const large: CaatsSource = { data: { rows, totalRows: 12_000, truncated: true, headerRowIndex: 2 }, file };

beforeEach(() => {
  jest.clearAllMocks();
  post.mockResolvedValue({ ok: 1 });
  postForm.mockResolvedValue({ ok: 2 });
});

describe('runCaatsAnalysis', () => {
  it('para el Excel de excepciones manda el archivo aunque quepa en la pantalla (da la fila de cada caso); sanciones sigue por filas', async () => {
    await runCaatsAnalysis({ engine: 'gl', payload: { records: rows, field_mapping: { amount: 'monto' } }, main: small, fullExceptions: true });
    const form = postForm.mock.calls[0][1] as FormData;
    expect(JSON.parse(form.get('params') as string)).toEqual({ field_mapping: { amount: 'monto' }, full_exceptions: true, header_row: 0 });
    await runCaatsAnalysis({ engine: 'sanctions_screening', payload: { records: rows }, main: small, fullExceptions: true });
    expect(post).toHaveBeenCalledWith('/ai/analytics/sanctions_screening', { records: rows, full_exceptions: true });
  });

  it('un archivo que cabe en la pantalla sigue por el camino de siempre', async () => {
    const payload = { records: rows, field_mapping: { amount: 'monto' } };
    expect(await runCaatsAnalysis({ engine: 'gl', payload, main: small })).toEqual({ ok: 1 });
    expect(post).toHaveBeenCalledWith('/ai/analytics/gl', payload);
    expect(postForm).not.toHaveBeenCalled();
  });

  it('un archivo recortado se manda entero, sin las filas y con su fila de encabezado', async () => {
    const payload = { records: rows, field_mapping: { amount: 'monto' }, closing_date: '2026-12-31' };
    expect(await runCaatsAnalysis({ engine: 'gl', payload, main: large })).toEqual({ ok: 2 });
    const [path, form] = postForm.mock.calls[0];
    expect(path).toBe('/ai/analytics/gl/archivo');
    expect((form.get('file') as File).name).toBe('mayor.csv');
    expect(form.get('reference_file')).toBeNull();
    expect(JSON.parse(form.get('params'))).toEqual({ field_mapping: { amount: 'monto' }, closing_date: '2026-12-31', header_row: 2 });
  });

  it('Benford manda la columna de montos en lugar de los montos', async () => {
    await runCaatsAnalysis({ engine: 'benford', payload: { amounts: [1, 2, 3] }, main: large, benfordColumn: 'monto' });
    expect(JSON.parse(postForm.mock.calls[0][1].get('params'))).toEqual({ amount_column: 'monto', header_row: 2 });
  });

  it('partes relacionadas manda los dos archivos aunque solo uno venga recortado', async () => {
    const payload = { records: rows, field_mapping: {}, reference_records: rows, reference_field_mapping: { name: 'n' } };
    await runCaatsAnalysis({ engine: 'related_parties', payload, main: small, reference: large });
    const form = postForm.mock.calls[0][1];
    expect(form.get('reference_file')).not.toBeNull();
    expect(JSON.parse(form.get('params'))).toEqual({ field_mapping: {}, reference_field_mapping: { name: 'n' }, header_row: 0, reference_header_row: 2 });
  });

  it('sanciones sigue con las filas de la pantalla y avisa que es parcial', async () => {
    const r = await runCaatsAnalysis({ engine: 'sanctions_screening', payload: { records: rows }, main: large });
    expect(post).toHaveBeenCalled();
    expect((r.coverage as { notice: string }).notice).toContain('RESULTADO PARCIAL: se analizaron 3 de 12,000 filas');
  });
});

describe('sendsWholeFile', () => {
  it('no manda nada que no se pueda enviar: sin archivo o con más de 50 MB entre los dos', () => {
    expect(sendsWholeFile('gl', large)).toBe(true);
    expect(sendsWholeFile('gl', { ...large, file: null })).toBe(false);
    const heavy = { name: 'x.csv', size: 30 * 1024 * 1024 } as File;
    expect(sendsWholeFile('related_parties', { ...large, file: heavy })).toBe(true);
    expect(sendsWholeFile('related_parties', { ...large, file: heavy }, { ...large, file: heavy })).toBe(false);
  });
});

describe('rowsNote', () => {
  it('dice cuántas filas se analizarán de verdad', () => {
    expect(rowsNote('gl', small)).toBe('');
    expect(rowsNote('gl', large)).toBe(' a la vista; se analizarán las 12,000 del archivo');
    expect(rowsNote('gl', { ...large, data: { ...large.data, totalRows: 150_000 } })).toBe(' a la vista; se analizarán las primeras 100,000 de 150,000');
    expect(rowsNote('sanctions_screening', large)).toBe(' (de 12,000 totales — se usarán solo las primeras 3)');
  });
});
