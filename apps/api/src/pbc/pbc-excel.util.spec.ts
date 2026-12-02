/* eslint-disable @typescript-eslint/no-explicit-any */
import JSZip from 'jszip';
import { randomBytes } from 'crypto';
import { Workbook } from 'exceljs';
import {
  attachmentDisposition, buildExportWorkbook, buildImportTemplate, exportFileName, formatSalvadorDateTime, ImportOptions, ImportPreview, inspectImportFile,
  normalizeHeader, parseImportDate, readImportPreview, XLSX_CONTENT_TYPE,
} from './pbc-excel.util';
import { PBC_IMPORT_LIMITS } from './pbc-limits';

/**
 * Importar/exportar Excel del portal PBC (docs/requerimientos-f2-diseno.md §6.5, §11.4). Los archivos se generan por código, NINGUNO es un binario del repo:
 *  - «reales»: los escribe ExcelJS (así salen los libros que exporta el propio sistema);
 *  - «de Excel»: XML escrito a mano como lo hace Excel de Windows (cadenas compartidas, estilo con numFmtId 14 para fechas, serie 1900) y como lo hace
 *    LibreOffice (cadenas en línea, fecha ISO con t="d" no, serie igual). No hay un Excel ni un LibreOffice en este entorno: ver «Desviaciones» del informe;
 *  - hostiles: macros, .xls, bombas, entidades, vínculos, miles de filas, hojas ocultas…
 */
const NOW = new Date('2026-12-01T18:00:00Z'); // 1 de diciembre de 2026 en El Salvador
const MB = 1024 * 1024;
const opts = (over: Partial<ImportOptions> = {}): ImportOptions => ({ mode: 'items', remainingCapacity: 300, now: NOW, ...over });

// ── Constructores de archivos ───────────────────────────────────────────────────────────────────────────────────
type Cellv = string | number | Date | null | { text: string; hyperlink: string } | { formula: string; result?: any };

async function realXlsx(rows: Cellv[][], sheetName = 'Requerimientos', extraSheets: Array<{ name: string; state?: 'hidden' | 'veryHidden'; rows: Cellv[][] }> = [], merges: string[] = []): Promise<Buffer> {
  const wb = new Workbook();
  const ws = wb.addWorksheet(sheetName);
  rows.forEach((r) => ws.addRow(r));
  merges.forEach((m) => ws.mergeCells(m));
  for (const s of extraSheets) {
    const w = wb.addWorksheet(s.name);
    s.rows.forEach((r) => w.addRow(r));
    if (s.state) w.state = s.state;
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const WB_MAIN = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
const serial = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000 + 25569; // serie 1900 de Excel
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

interface RawSheet { name: string; state?: string; xml: string }
interface RawOpts { sheets?: RawSheet[]; shared?: string[]; extra?: Record<string, string | Buffer>; ct?: string; wbPr?: string; sheetRels?: Record<number, string> }

/** Un .xlsx mínimo escrito a mano con la estructura que produce Excel (workbook, rels, estilos con fecha corta numFmtId 14, cadenas compartidas). */
async function rawXlsx(o: RawOpts = {}): Promise<Buffer> {
  const sheets = o.sheets ?? [{ name: 'Requerimientos', xml: sheetXml([]) }];
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="${CT}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${WB_MAIN}"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>${o.ct ?? ''}</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${PKG_RELS}"><Relationship Id="rId1" Type="${R_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${NS}" xmlns:r="${R_NS}">${o.wbPr ?? ''}<sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ''} r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${PKG_RELS}">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R_NS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId90" Type="${R_NS}/styles" Target="styles.xml"/><Relationship Id="rId91" Type="${R_NS}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`);
  // estilo 0 = general, 1 = fecha corta (numFmtId 14 = «dd/mm/aaaa» según la configuración regional), 2 = número
  zip.file('xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="${NS}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`);
  const shared = o.shared ?? [];
  zip.file('xl/sharedStrings.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="${NS}" count="${shared.length}" uniqueCount="${shared.length}">${shared.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('')}</sst>`);
  sheets.forEach((s, i) => zip.file(`xl/worksheets/sheet${i + 1}.xml`, s.xml));
  for (const [i, rels] of Object.entries(o.sheetRels ?? {})) zip.file(`xl/worksheets/_rels/sheet${i}.xml.rels`, rels);
  for (const [name, data] of Object.entries(o.extra ?? {})) zip.file(name, data);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

type RawCell = { r: string; s?: number; t?: 'inlineStr' | 's' | 'str' | 'e' | 'b'; v?: string; is?: string; f?: string };
const sheetXml = (rows: RawCell[][], extra = '') =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${NS}" xmlns:r="${R_NS}"><sheetData>${rows
    .map((cells, i) => `<row r="${i + 1}">${cells.map((c) => `<c r="${c.r}"${c.s ? ` s="${c.s}"` : ''}${c.t ? ` t="${c.t}"` : ''}>${c.f !== undefined ? `<f>${esc(c.f)}</f>` : ''}${c.is !== undefined ? `<is><t>${esc(c.is)}</t></is>` : ''}${c.v !== undefined ? `<v>${esc(c.v)}</v>` : ''}</c>`).join('')}</row>`)
    .join('')}</sheetData>${extra}</worksheet>`;
const str = (r: string, is: string): RawCell => ({ r, t: 'inlineStr', is });
const num = (r: string, v: number | string, s = 0): RawCell => ({ r, s, v: String(v) });

const HEAD = ['Código', 'Sección', 'Título', 'Descripción', 'Prioridad', 'Fecha límite'];
const preview = (buf: Buffer, over: Partial<ImportOptions> = {}, name = 'lista.xlsx') => readImportPreview(buf, name, opts(over));
const valid = (p: ImportPreview) => p.rows.filter((r) => r.item).map((r) => r.item);

async function expect422(p: Promise<unknown>, re: RegExp) {
  try { await p; } catch (e: any) {
    expect(e.status).toBe(422);
    expect(e.message).toMatch(re);
    return;
  }
  throw new Error('se esperaba un rechazo 422');
}

/** Directorio central de un zip: cambia lo que DECLARA una entrada (central + local) sin tocar sus datos. */
function lieSize(buf: Buffer, name: string, size: number): Buffer {
  const out = Buffer.from(buf);
  const eocd = out.length - 22;
  let p = out.readUInt32LE(eocd + 16);
  for (let n = out.readUInt16LE(eocd + 10); n > 0; n--) {
    const nameLen = out.readUInt16LE(p + 28);
    if (out.subarray(p + 46, p + 46 + nameLen).toString('utf8') === name) {
      out.writeUInt32LE(size, p + 24);
      out.writeUInt32LE(size, out.readUInt32LE(p + 42) + 22);
      return out;
    }
    p += 46 + nameLen + out.readUInt16LE(p + 30) + out.readUInt16LE(p + 32);
  }
  throw new Error('sin entrada');
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('normalizeHeader', () => {
  it.each([['Código', 'codigo'], ['  FECHA  límite ', 'fecha limite'], ['N.°', 'n'], ['Plazo (días)', 'plazo dias'], ['Descripción:', 'descripcion']])('%s → %s', (a, b) => {
    expect(normalizeHeader(a)).toBe(b);
  });
});

describe('parseImportDate (§6.5; lección #37: nunca new Date(texto))', () => {
  it.each([
    ['03/04/2026', '2026-04-03'], // 3 de abril, NO 4 de marzo
    ['3/4/2026', '2026-04-03'],
    ['2026-04-03', '2026-04-03'],
    ['03-04-2026', '2026-04-03'],
    ['03.04.2026', '2026-04-03'],
    ['29/02/2028', '2028-02-29'], // bisiesto
    ['  15/03/2027 ', '2027-03-15'],
  ])('%s es válida', (txt, iso) => expect(parseImportDate(txt)).toEqual({ iso }));

  it.each(['31/02/2026', '29/02/2027', '00/01/2026', '32/01/2026', '01/13/2026', '2026-13-01', '15 de marzo', 'mañana', '', '1/1/99', '01/01/1999', '01/01/2101', '2026-04-03T10:00', '1'.repeat(50)])(
    '«%s» es error', (txt) => expect(parseImportDate(txt)).toHaveProperty('error'),
  );

  it('un número suelto es error (no se adivina si es una serie de Excel)', () => {
    expect(parseImportDate(45000)).toEqual({ error: expect.stringContaining('dd/mm/aaaa') });
    expect(parseImportDate(true)).toHaveProperty('error');
  });

  it('una celda de fecha usa los componentes UTC (ExcelJS entrega la fecha a las 00:00 UTC), con o sin hora', () => {
    expect(parseImportDate(new Date('2026-04-03T00:00:00Z'))).toEqual({ iso: '2026-04-03' });
    expect(parseImportDate(new Date('2026-04-03T23:59:00Z'))).toEqual({ iso: '2026-04-03' });
    expect(parseImportDate(new Date('invalid'))).toHaveProperty('error');
    expect(parseImportDate(new Date('1899-12-30T00:00:00Z'))).toHaveProperty('error'); // el «0» de Excel con formato de fecha
  });
});

describe('Lectura: libros reales (los que escribe ExcelJS, como el exportado por el sistema)', () => {
  it('lee las 6 columnas y arma el ítem exacto del diseño', async () => {
    const p = await preview(await realXlsx([HEAD, ['1.1', 'Bancos', 'Estados de cuenta', 'Enero a diciembre', 'Alta', new Date('2026-12-15T00:00:00Z')]]));
    expect(p.fileErrors).toEqual([]);
    expect(p.sheet).toBe('Requerimientos');
    expect(p.rows).toEqual([{
      rowNumber: 2, errors: [], warnings: [],
      item: { code: '1.1', section: 'Bancos', title: 'Estados de cuenta', description: 'Enero a diciembre', priority: 'HIGH', dueDate: '2026-12-15' },
    }]);
    expect(p.summary).toEqual({ total: 1, valid: 1, invalid: 0, remainingCapacity: 300 });
  });

  it('solo Título es obligatoria: sin las demás columnas la prioridad es Media y no hay fecha (= la del paquete)', async () => {
    const p = await preview(await realXlsx([['Título'], ['Balance general'], ['  '], [null], ['Planilla']]));
    expect(valid(p)).toEqual([{ title: 'Balance general', priority: 'MEDIUM' }, { title: 'Planilla', priority: 'MEDIUM' }]);
    expect(p.rows.map((r) => r.rowNumber)).toEqual([2, 5]); // las filas vacías se saltan y el número es el de Excel
  });

  it('encabezados alternativos, con tildes, mayúsculas y signos', async () => {
    const p = await preview(await realXlsx([['N.°', 'ÁREA', 'Requerimiento', 'DETALLE', 'prioridad', 'Vence'], ['7', 'Fiscal', 'Declaraciones', 'IVA', 'b', '2027-01-31']]));
    expect(valid(p)).toEqual([{ code: '7', section: 'Fiscal', title: 'Declaraciones', description: 'IVA', priority: 'LOW', dueDate: '2027-01-31' }]);
  });

  it('prioridades: Alta/Media/Baja, A/M/B, High/Medium/Low, vacío = Media, otra cosa = error', async () => {
    const rows = [['Título', 'Prioridad'], ['a', 'Alta'], ['b', 'MEDIA'], ['c', 'baja'], ['d', 'A'], ['e', 'm'], ['f', 'High'], ['g', 'medium'], ['h', 'LOW'], ['i', null], ['j', 'Urgente']];
    const p = await preview(await realXlsx(rows));
    expect(p.rows.slice(0, 9).map((r) => r.item?.priority)).toEqual(['HIGH', 'MEDIUM', 'LOW', 'HIGH', 'MEDIUM', 'HIGH', 'MEDIUM', 'LOW', 'MEDIUM']);
    expect(p.rows[9]).toMatchObject({ item: null, errors: [expect.stringContaining('Prioridad')] });
  });

  it('columnas desconocidas → una advertencia por columna; un archivo exportado por el sistema se vuelve a importar', async () => {
    const p = await preview(await realXlsx([[...HEAD, 'Estado', 'Entregado el', 'Archivos entregados'], ['', '', 'Algo', '', 'Media', null, 'Aceptado', '01/12/2026 10:00', 2]]));
    expect(p.fileErrors).toEqual([]);
    expect(p.warnings).toEqual(expect.arrayContaining(['Se ignoró la columna «Estado».', 'Se ignoró la columna «Entregado el».', 'Se ignoró la columna «Archivos entregados».']));
    expect(valid(p)).toEqual([{ title: 'Algo', priority: 'MEDIUM' }]);
  });

  it('el encabezado «Plazo (días)» es solo de plantillas: en importación de ítems se ignora', async () => {
    const p = await preview(await realXlsx([['Título', 'Plazo (días)'], ['x', 5]]));
    expect(p.warnings).toContain('Se ignoró la columna «Plazo (días)».');
    expect(valid(p)).toEqual([{ title: 'x', priority: 'MEDIUM' }]);
  });

  it('fecha pasada → advertencia (el ítem nacerá vencido) y sigue siendo válida; hoy no avisa', async () => {
    const p = await preview(await realXlsx([['Título', 'Fecha límite'], ['a', '30/11/2026'], ['b', '01/12/2026'], ['c', '15/12/2026']]));
    expect(p.rows[0].warnings).toEqual([expect.stringContaining('ya pasó')]);
    expect(p.rows[0].item?.dueDate).toBe('2026-11-30');
    expect(p.rows[1].warnings).toEqual([]);
    expect(p.rows[2].warnings).toEqual([]);
  });

  it('fechas malas: 31/02, número suelto y texto → error de esa fila, el resto sigue', async () => {
    const p = await preview(await realXlsx([['Título', 'Fecha límite'], ['a', '31/02/2026'], ['b', 45000], ['c', 'pronto'], ['d', '03/04/2027'], ['e', new Date('2027-04-03T00:00:00Z')]]));
    expect(p.rows.map((r) => r.errors.length)).toEqual([1, 1, 1, 0, 0]);
    expect(p.rows[1].errors[0]).toContain('dd/mm/aaaa');
    expect(p.rows[3].item?.dueDate).toBe('2027-04-03');
    expect(p.rows[4].item?.dueDate).toBe('2027-04-03');
    expect(p.summary).toMatchObject({ total: 5, valid: 2, invalid: 3 });
  });

  it('errores de longitud por fila y columna; ninguno trunca en silencio', async () => {
    const p = await preview(await realXlsx([['Código', 'Sección', 'Título', 'Descripción'], ['X'.repeat(21), 'S'.repeat(121), 'T'.repeat(301), 'D'.repeat(4001)], ['X'.repeat(20), 'S'.repeat(120), 'T'.repeat(300), 'D'.repeat(4000)]]));
    expect(p.rows[0].item).toBeNull();
    expect(p.rows[0].errors).toHaveLength(4);
    expect(p.rows[0].errors.map((e) => e.split(':')[0])).toEqual(expect.arrayContaining(['Título', 'Código', 'Sección', 'Descripción']));
    expect(p.rows[1].item).toMatchObject({ code: 'X'.repeat(20), title: 'T'.repeat(300) });
  });

  it('título sin texto → error «es obligatorio»; título hostil de 5 000 caracteres → error de esa fila', async () => {
    const p = await preview(await realXlsx([['Título', 'Descripción'], [null, 'solo descripción'], ['Z'.repeat(5000), null]]));
    expect(p.rows[0]).toMatchObject({ item: null, errors: ['Título: es obligatorio.'] });
    expect(p.rows[1]).toMatchObject({ item: null, errors: [expect.stringContaining('300')] });
  });

  it('texto con U+202E, ceros de ancho, caracteres de control y Unicode raro se limpia (cleanText)', async () => {
    const p = await preview(await realXlsx([['Título', 'Descripción'], ['Factura‮gpj.exe​\u0007\u0000', 'línea1\r\n\r\n\r\n\r\nlínea2\u0085'], ['Café', null]]));
    expect(p.rows[0].item).toMatchObject({ title: 'Facturagpj.exe', description: 'línea1\n\nlínea2' });
    expect(p.rows[2 - 1].item?.title).toBe('Café'.normalize('NFC')); // NFC
    expect(p.rows[1].item?.title).toBe('Café');
  });

  it('número en una columna de texto → su texto; fecha o lógico donde va texto → error', async () => {
    const p = await preview(await realXlsx([['Código', 'Título'], [101, 'a'], [new Date('2026-03-01T00:00:00Z'), 'b']]));
    expect(p.rows[0].item?.code).toBe('101');
    expect(p.rows[1].errors[0]).toContain('Código');
  });

  it('el apóstrofo que antepone la exportación (inyección de fórmulas) se quita al volver a importar', async () => {
    const p = await preview(await realXlsx([['Título'], ["'=SUMA(A1)"], ["'-5% de descuento"], ["'@usuario"], ["'normal"]]));
    expect(p.rows.map((r) => r.item?.title)).toEqual(['=SUMA(A1)', '-5% de descuento', '@usuario', "'normal"]);
  });

  it('hipervínculo → solo el texto visible (la URL se descarta); la fórmula → solo su resultado guardado', async () => {
    const p = await preview(await realXlsx([['Título', 'Descripción'], [{ text: 'Ver política', hyperlink: 'http://evil.example/x' }, { formula: 'HYPERLINK("http://evil.example","clic")', result: 'resultado guardado' }], [{ formula: "cmd|' /C calc'!A0" }, 'sin resultado']]));
    expect(p.rows[0].item).toMatchObject({ title: 'Ver política', description: 'resultado guardado' });
    expect(JSON.stringify(p)).not.toMatch(/evil|HYPERLINK|calc/);
    expect(p.rows[1]).toMatchObject({ item: null, errors: ['Título: es obligatorio.'] }); // sin resultado guardado queda vacío, no se evalúa
  });

  it('error de fórmula en la fila → error de esa fila', async () => {
    const p = await preview(await realXlsx([['Título'], [{ formula: '1/0', result: { error: '#DIV/0!' } }], ['bien']]));
    expect(p.rows[0].item).toBeNull();
    expect(p.rows[0].errors.join()).toMatch(/error/i);
    expect(p.rows[1].item?.title).toBe('bien');
  });

  it('hoja «Requerimientos» (sin importar mayúsculas) aunque no sea la primera; las demás se ignoran con aviso', async () => {
    const wb = new Workbook();
    wb.addWorksheet('Notas').addRow(['Título']).getCell(1).value = 'de otra hoja';
    const w = wb.addWorksheet('REQUERIMIENTOS');
    w.addRow(['Título']); w.addRow(['de la buena']);
    const p = await preview(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(p.sheet).toBe('REQUERIMIENTOS');
    expect(valid(p)).toEqual([{ title: 'de la buena', priority: 'MEDIUM' }]);
    expect(p.warnings).toContain('Se ignoró la hoja «Notas».');
  });

  it('sin hoja «Requerimientos» se lee la primera hoja visible', async () => {
    const p = await preview(await realXlsx([['Título'], ['a']], 'Hoja1', [{ name: 'Otra', rows: [['Título'], ['b']] }]));
    expect(p.sheet).toBe('Hoja1');
    expect(valid(p)).toHaveLength(1);
  });

  it('hoja «Requerimientos» OCULTA: no se lee; se usa la primera visible y se avisa', async () => {
    const wb = new Workbook();
    const visible = wb.addWorksheet('Datos'); visible.addRow(['Título']); visible.addRow(['visible']);
    const hidden = wb.addWorksheet('Requerimientos'); hidden.addRow(['Título']); hidden.addRow(['oculta']); hidden.state = 'hidden';
    const veryHidden = wb.addWorksheet('Secreta'); veryHidden.addRow(['Título']); veryHidden.state = 'veryHidden';
    const p = await preview(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(p.sheet).toBe('Datos');
    expect(valid(p)).toEqual([{ title: 'visible', priority: 'MEDIUM' }]);
    expect(p.warnings).toEqual(expect.arrayContaining(['Se ignoró la hoja oculta «Requerimientos».', 'Se ignoró la hoja oculta «Secreta».']));
    expect(JSON.stringify(p)).not.toContain('oculta"'); // el contenido de la oculta no aparece
  });

  it('todas las hojas ocultas → error de archivo', async () => {
    const wb = new Workbook();
    const w = wb.addWorksheet('Requerimientos'); w.addRow(['Título']); w.state = 'hidden';
    wb.addWorksheet('Otra');
    wb.worksheets[1].state = 'hidden';
    const p = await preview(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(p.fileErrors).toEqual(['El archivo no tiene ninguna hoja visible.']);
    expect(p.rows).toEqual([]);
  });

  it('celdas combinadas: solo cuenta la superior izquierda y se avisa (no se repite el texto en las demás filas)', async () => {
    const p = await preview(await realXlsx([['Título', 'Descripción'], ['a', 'texto combinado'], ['b', null]], 'Requerimientos', [], ['B2:B3']));
    expect(p.rows[0].item?.description).toBe('texto combinado');
    expect(p.rows[1].item).toEqual({ title: 'b', priority: 'MEDIUM' });
    expect(p.warnings.join()).toMatch(/combinadas/);
  });

  it('errores de ARCHIVO: encabezado repetido, falta Título, fila 1 vacía, sin datos; rows vacío', async () => {
    const dup = await preview(await realXlsx([['Título', 'Descripción', 'Título'], ['a', 'b', 'c']]));
    expect(dup.fileErrors).toEqual([expect.stringContaining('«Título» está repetido')]);
    const dup2 = await preview(await realXlsx([['Fecha', 'Fecha límite', 'Título'], ['a']]));
    expect(dup2.fileErrors).toEqual([expect.stringContaining('«Fecha límite» está repetido')]); // dos encabezados del mismo campo
    const notitle = await preview(await realXlsx([['Código', 'Sección'], ['1', 'a']]));
    expect(notitle.fileErrors).toEqual([expect.stringContaining('Falta la columna «Título»')]);
    const empty = await preview(await realXlsx([[], ['Título'], ['a']]));
    expect(empty.fileErrors).toEqual([expect.stringContaining('fila 1')]);
    for (const p of [dup, dup2, notitle, empty]) expect(p.rows).toEqual([]);
    const nodata = await preview(await realXlsx([['Título']]));
    expect(nodata.fileErrors).toEqual([]);
    expect(nodata.warnings.join()).toMatch(/no tiene filas con datos/);
  });

  it('más de 500 filas con datos → error de archivo (y 500 justas pasan)', async () => {
    const mk = (n: number) => [['Título'], ...Array.from({ length: n }, (_, i) => [`Req ${i + 1}`])];
    const ok = await preview(await realXlsx(mk(500)));
    expect(ok.fileErrors).toEqual([]);
    expect(ok.rows).toHaveLength(500);
    const over = await preview(await realXlsx(mk(501)));
    expect(over.fileErrors).toEqual([expect.stringContaining('más de 500 filas')]);
    expect(over.rows).toEqual([]);
    expect(over.summary.total).toBe(501);
  });

  it('10 000 filas → error de archivo, sin colgarse ni devolver filas', async () => {
    const rows: Cellv[][] = [['Título']];
    for (let i = 0; i < 10_000; i++) rows.push([`R${i}`]);
    const buf = await realXlsx(rows);
    expect(buf.length).toBeLessThan(PBC_IMPORT_LIMITS.maxFileBytes);
    const t0 = Date.now();
    const p = await preview(buf);
    expect(p.fileErrors).toHaveLength(1);
    expect(p.fileErrors[0]).toMatch(/demasiadas filas|más de 500 filas/);
    expect(p.rows).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(10_000);
  }, 30_000);

  it('capacidad: más filas válidas que el cupo del paquete → advertencia con el cupo; summary.remainingCapacity', async () => {
    const p = await preview(await realXlsx([['Título'], ['a'], ['b'], ['c']]), { remainingCapacity: 2 });
    expect(p.summary).toEqual({ total: 3, valid: 3, invalid: 0, remainingCapacity: 2 });
    expect(p.warnings.join()).toMatch(/solo admite 2 requerimientos más/);
    expect((await preview(await realXlsx([['Título'], ['a']]), { remainingCapacity: -4 })).summary.remainingCapacity).toBe(0);
  });

  it('modo plantilla: «Plazo (días)» entero −365..365; la fecha se ignora con aviso; sin dueDate en el ítem', async () => {
    const p = await preview(await realXlsx([['Título', 'Plazo (días)', 'Fecha límite'], ['a', 10, '01/01/2027'], ['b', -365, null], ['c', 366, null], ['d', 1.5, null], ['e', '7', null], ['f', 'x', null], ['g', null, null]]), { mode: 'template' });
    expect(p.rows.map((r) => r.item?.dueOffsetDays)).toEqual([10, -365, undefined, undefined, 7, undefined, undefined]);
    expect(p.rows.map((r) => r.errors.length)).toEqual([0, 0, 1, 1, 0, 1, 0]);
    expect(p.rows[0].item).not.toHaveProperty('dueDate');
    expect(p.warnings).toContain('Se ignoró la columna «Fecha límite»: en plantillas el plazo se escribe en «Plazo (días)».');
  });
});

describe('Lectura: libros «de Excel» escritos a mano (cadenas compartidas, estilo de fecha 14, serie 1900)', () => {
  const shared = ['Código', 'Sección', 'Título', 'Descripción', 'Prioridad', 'Fecha límite', '1.1', 'Bancos', 'Estados de cuenta', 'Alta'];
  const sRef = (r: string, i: number): RawCell => ({ r, t: 's', v: String(i) });

  it('fecha como celda de fecha de Excel (serie con estilo numFmtId 14) = el día exacto, también con hora', async () => {
    const buf = await rawXlsx({
      shared,
      sheets: [{ name: 'Requerimientos', xml: sheetXml([
        [sRef('A1', 0), sRef('B1', 1), sRef('C1', 2), sRef('D1', 3), sRef('E1', 4), sRef('F1', 5)],
        [sRef('A2', 6), sRef('B2', 7), sRef('C2', 8), str('D2', 'texto'), sRef('E2', 9), num('F2', serial('2026-04-03'), 1)],
        [sRef('A3', 6), sRef('B3', 7), sRef('C3', 8), str('D3', 'con hora'), sRef('E3', 9), num('F3', serial('2026-04-03') + 0.9999, 1)],
        [sRef('A4', 6), sRef('B4', 7), sRef('C4', 8), str('D4', 'fecha como texto'), sRef('E4', 9), str('F4', '03/04/2026')],
        [sRef('A5', 6), sRef('B5', 7), sRef('C5', 8), str('D5', 'serie sin formato'), sRef('E5', 9), num('F5', 45000)],
      ]) }],
    });
    const p = await preview(buf);
    expect(p.fileErrors).toEqual([]);
    expect(p.rows.map((r) => r.item?.dueDate)).toEqual(['2026-04-03', '2026-04-03', '2026-04-03', undefined]);
    expect(p.rows[0].item).toMatchObject({ code: '1.1', section: 'Bancos', title: 'Estados de cuenta', priority: 'HIGH' });
    expect(p.rows[3].errors).toEqual([expect.stringContaining('dd/mm/aaaa')]); // 45000 sin formato de fecha: error, no se adivina
  });

  it('libro en sistema de fechas 1904 (Excel para Mac): la misma serie cae en el día correcto', async () => {
    const s1904 = Date.parse('2026-04-03T00:00:00Z') / 86_400_000 + 24107; // días desde 1904-01-01
    const buf = await rawXlsx({
      wbPr: '<workbookPr date1904="1"/>',
      sheets: [{ name: 'Requerimientos', xml: sheetXml([[str('A1', 'Título'), str('B1', 'Fecha límite')], [str('A2', 'x'), num('B2', s1904, 1)]]) }],
    });
    const p = await preview(buf);
    expect(p.rows[0].item?.dueDate).toBe('2026-04-03');
  });

  it('fórmulas: el resultado guardado entra, la expresión nunca; =HYPERLINK y =cmd|… no se evalúan', async () => {
    const buf = await rawXlsx({
      sheets: [{ name: 'Requerimientos', xml: sheetXml([
        [str('A1', 'Título'), str('B1', 'Descripción')],
        [{ r: 'A2', t: 'str', f: 'HYPERLINK("http://evil.example/steal","Balance")', v: 'Balance 2025' }, { r: 'B2', t: 'str', f: "cmd|' /C calc'!A0", v: 'resultado' }],
        [{ r: 'A3', t: 'str', f: "cmd|' /C calc'!A0" }, str('B3', 'sin resultado guardado')],
        [{ r: 'A4', t: 'e', f: '1/0', v: '#DIV/0!' }, str('B4', 'x')],
      ]) }],
    });
    const p = await preview(buf);
    expect(p.rows[0].item).toMatchObject({ title: 'Balance 2025', description: 'resultado' });
    expect(p.rows[1]).toMatchObject({ item: null, errors: ['Título: es obligatorio.'] });
    expect(p.rows[2]).toMatchObject({ item: null });
    expect(p.rows[2].errors.join()).toMatch(/error de fórmula/);
    expect(JSON.stringify(p)).not.toMatch(/evil|HYPERLINK|calc/);
  });

  it('columnas con datos y sin encabezado se ignoran con aviso', async () => {
    const buf = await rawXlsx({ sheets: [{ name: 'Requerimientos', xml: sheetXml([[str('A1', 'Título')], [str('A2', 'x'), str('C2', 'suelto')]]) }] });
    const p = await preview(buf);
    expect(valid(p)).toEqual([{ title: 'x', priority: 'MEDIUM' }]);
    expect(p.warnings.join()).toMatch(/sin encabezado/);
  });
});

describe('Importación hostil (§11.4): se rechaza ANTES de abrir con ExcelJS', () => {
  const okSheet = [{ name: 'Requerimientos', xml: sheetXml([[str('A1', 'Título')], [str('A2', 'x')]]) }];

  it('.xlsm renombrado a .xlsx (macros) → 422', async () => {
    const macro = await rawXlsx({ sheets: okSheet, extra: { 'xl/vbaProject.bin': Buffer.from('VBA') }, ct: '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/>' });
    await expect422(preview(macro, {}, 'lista.xlsx'), /macros/);
    const macroType = await rawXlsx({ sheets: okSheet });
    const z = await JSZip.loadAsync(macroType);
    z.file('[Content_Types].xml', (await z.file('[Content_Types].xml')!.async('string')).replace('sheet.main+xml', 'sheet.macroEnabled.main+xml'));
    await expect422(preview(await z.generateAsync({ type: 'nodebuffer' }), {}, 'lista.xlsx'), /macros|plantilla/);
    await expect422(preview(await rawXlsx({ sheets: okSheet }), {}, 'lista.xlsm'), /macros|plantillas/); // la extensión también
  });

  it('.xls viejo (OLE) y archivos que no son Excel → 422 con qué hacer', async () => {
    const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(2000)]);
    await expect422(preview(ole, {}, 'lista.xls'), /formato antiguo/);
    await expect422(preview(ole, {}, 'lista.xlsx'), /formato antiguo/);
    await expect422(preview(Buffer.from('Título,Fecha\nx,1'), {}, 'lista.xlsx'), /no es un Excel/);
    await expect422(preview(Buffer.alloc(0), {}, 'vacio.xlsx'), /vacío/);
    await expect422(preview(await rawXlsx({ sheets: okSheet }), {}, 'lista.csv'), /extensión/);
  });

  it('un .docx con extensión .xlsx o con su propia extensión → 422', async () => {
    const zip = new JSZip();
    zip.file('[Content_Types].xml', `<Types xmlns="${CT}"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    zip.file('_rels/.rels', `<Relationships xmlns="${PKG_RELS}"><Relationship Id="rId1" Type="${R_NS}/officeDocument" Target="word/document.xml"/></Relationships>`);
    zip.file('word/document.xml', '<document/>');
    const docx = await zip.generateAsync({ type: 'nodebuffer' });
    await expect422(preview(docx, {}, 'carta.docx'), /no es un Excel/);
    await expect422(preview(docx, {}, 'carta.xlsx'), /extensión|Excel/);
  });

  it('ZIP con bytes de más (al final o al principio) → 422', async () => {
    const good = await rawXlsx({ sheets: okSheet });
    await expect422(preview(Buffer.concat([good, Buffer.from('MZ-extra')]), {}), /dañado|manipulado/);
    await expect422(preview(Buffer.concat([Buffer.from('MZ-extra'), good]), {}), /no es un Excel|dañado/);
  });

  it('bomba: una entrada de 25 MB que se comprime a unos KB se rechaza SIN descomprimirla (tope de 20 MB descomprimidos)', async () => {
    const bomb = await rawXlsx({ sheets: okSheet, extra: { 'xl/worksheets/padding.xml': Buffer.alloc(25 * MB, 0x41) } });
    expect(bomb.length).toBeLessThan(200 * 1024);
    await expect422(preview(bomb), /20 MB/);
  });

  it('bomba con tamaño declarado falso (declara 1 KB y descomprime mucho más) → 422', async () => {
    const real = await rawXlsx({ sheets: okSheet, extra: { 'xl/worksheets/padding.xml': Buffer.alloc(3 * MB, 0x41) } });
    await expect422(preview(lieSize(real, 'xl/worksheets/padding.xml', 1024)), /tamaño distinto|dañado/);
  });

  it('archivo de 3 MB → 422 (tope de 2 MB; Multer lo corta antes en producción)', async () => {
    const big = await rawXlsx({ sheets: okSheet, extra: { 'xl/media/r.bin': randomBytes(3 * MB) } });
    expect(big.length).toBeGreaterThan(2 * MB);
    await expect422(preview(big), /2 MB/);
    await expect422(inspectImportFile(big, 'x.xlsx'), /2 MB/);
  });

  it('XML con entidades (DOCTYPE/ENTITY, estilo «billion laughs» o XXE) → 422; nada se expande', async () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">]><worksheet xmlns="${NS}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Título</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>&lol2;</t></is></c></row></sheetData></worksheet>`;
    await expect422(preview(await rawXlsx({ sheets: [{ name: 'Requerimientos', xml }] })), /entidades|tipos de documento/);
    const xxe = `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><worksheet xmlns="${NS}"><sheetData/></worksheet>`;
    await expect422(preview(await rawXlsx({ sheets: [{ name: 'Requerimientos', xml: xxe }] })), /entidades|tipos de documento/);
    const inShared = await rawXlsx({ sheets: okSheet, shared: [] });
    const z = await JSZip.loadAsync(inShared);
    z.file('xl/sharedStrings.xml', `<?xml version="1.0"?><!doctype sst [<!entity a "b">]><sst xmlns="${NS}"/>`);
    await expect422(preview(await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })), /entidades|tipos de documento/);
  });

  it('entidades normales (&amp; &lt; &#233;) SÍ son texto válido', async () => {
    const buf = await rawXlsx({ sheets: [{ name: 'Requerimientos', xml: sheetXml([[str('A1', 'Título')], [str('A2', 'Ventas & compras <2026> é')]]) }] });
    expect(valid(await preview(buf))).toEqual([{ title: 'Ventas & compras <2026> é', priority: 'MEDIUM' }]);
  });

  it('vínculo externo a \\\\servidor\\ (credenciales de Windows) o a otro recurso de red → 422', async () => {
    const rels = (target: string, type = 'hyperlink') => `<Relationships xmlns="${PKG_RELS}"><Relationship Id="rId1" Type="${R_NS}/${type}" Target="${esc(target)}" TargetMode="External"/></Relationships>`;
    await expect422(preview(await rawXlsx({ sheets: okSheet, sheetRels: { 1: rels('\\\\servidor\\compartido\\x') } })), /enlaza con un recurso externo/);
    await expect422(preview(await rawXlsx({ sheets: okSheet, sheetRels: { 1: rels('file://servidor/x') } })), /enlaza con un recurso externo/);
    await expect422(preview(await rawXlsx({ sheets: okSheet, sheetRels: { 1: rels('http://evil.example/p.png', 'image') } })), /recurso externo/);
  });

  it('vínculos a otros libros (xl/externalLinks) → 422 aunque sean a un archivo local', async () => {
    const buf = await rawXlsx({
      sheets: okSheet,
      extra: { 'xl/externalLinks/externalLink1.xml': `<externalLink xmlns="${NS}"><externalBook xmlns:r="${R_NS}" r:id="rId1"/></externalLink>` },
    });
    await expect422(preview(buf), /otros libros/);
  });

  it('enlaces http(s) de celdas normales NO bloquean (solo se lee el texto)', async () => {
    const rels = `<Relationships xmlns="${PKG_RELS}"><Relationship Id="rId1" Type="${R_NS}/hyperlink" Target="https://www.mh.gob.sv" TargetMode="External"/></Relationships>`;
    const xml = sheetXml([[str('A1', 'Título')], [str('A2', 'Portal MH')]], '<hyperlinks><hyperlink ref="A2" r:id="rId1"/></hyperlinks>');
    const p = await preview(await rawXlsx({ sheets: [{ name: 'Requerimientos', xml }], sheetRels: { 1: rels } }));
    expect(valid(p)).toEqual([{ title: 'Portal MH', priority: 'MEDIUM' }]);
    expect(JSON.stringify(p)).not.toContain('mh.gob.sv');
  });

  it('contraseña/cifrado (entrada cifrada) → 422', async () => {
    const buf = await rawXlsx({ sheets: okSheet });
    const out = Buffer.from(buf);
    const eocd = out.length - 22;
    const cd = out.readUInt32LE(eocd + 16);
    out.writeUInt16LE(out.readUInt16LE(cd + 8) | 1, cd + 8); // bit de cifrado en la primera entrada
    await expect422(preview(out), /contraseña|cifrado|manipulado|dañado/);
  });

  it('el antivirus corre DESPUÉS de las defensas baratas y ANTES de abrir con ExcelJS; si rechaza, nada se lee', async () => {
    const order: string[] = [];
    const scan = jest.fn(async (_b: Buffer) => { order.push('scan'); });
    const buf = await realXlsx([['Título'], ['x']]);
    expect(valid(await preview(buf, { scan }))).toHaveLength(1);
    expect(scan).toHaveBeenCalledTimes(1);
    expect(scan.mock.calls[0][0]).toBe(buf);

    const rejecting = jest.fn(async (_b: Buffer) => { throw Object.assign(new Error('virus'), { status: 422 }); });
    await expect(preview(buf, { scan: rejecting })).rejects.toThrow('virus');

    const notCalled = jest.fn(async (_b: Buffer) => undefined);
    await expect422(preview(Buffer.from('basura'), { scan: notCalled }), /no es un Excel/);
    expect(notCalled).not.toHaveBeenCalled(); // un archivo que ya se rechazó por forma no llega al antivirus
  });

  it('tiempo máximo de lectura → 422 «tardó demasiado»', async () => {
    const buf = await realXlsx([['Título'], ['x']]);
    await expect422(preview(buf, { loadTimeoutMs: 0 }), /tardó demasiado/);
  });

  it('un zip válido con un workbook.xml roto (no es XML) → 422 genérico, sin datos del archivo', async () => {
    const buf = await rawXlsx({ sheets: okSheet });
    const z = await JSZip.loadAsync(buf);
    z.file('xl/worksheets/sheet1.xml', '<<<no es xml');
    await expect422(preview(await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })), /No se pudo leer el archivo/);
  });
});

describe('Escritura: exportación y formato vacío', () => {
  const NOW_EXPORT = new Date('2026-12-01T21:30:00Z'); // 15:30 en El Salvador
  const data = (items: any[]) => ({
    title: 'Requerimientos de cierre 2026', auditTitle: 'Auditoría financiera 2026', requestedTo: 'Juan Pérez <juan@cliente.com>',
    packageDueDate: new Date('2026-12-31T00:00:00Z'), percentAccepted: 33, percentReceived: 66, exportedAt: NOW_EXPORT, exportedBy: 'Ana Auditora', items,
  });
  const item = (over: any = {}) => ({
    code: '1.1', section: 'Bancos', title: 'Estados de cuenta', description: 'Enero a diciembre', priority: 'HIGH', dueDate: new Date('2026-12-15T00:00:00Z'),
    status: 'ACCEPTED', submittedAt: new Date('2026-12-02T15:05:00Z'), deliveredFileCount: 3, acceptedAt: new Date('2026-12-03T16:00:00Z'), reason: null, ...over,
  });

  it('hoja «Requerimientos» (6 encabezados de importación + estado, entregas, motivo; negrita, inmovilizada, autofiltro) y hoja «Resumen»', async () => {
    const buf = await buildExportWorkbook(data([item(), item({ title: 'B', status: 'REJECTED', reason: 'Falta la firma', submittedAt: null, acceptedAt: null, deliveredFileCount: 0 })]));
    const wb = new Workbook();
    await wb.xlsx.load(buf as any);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Requerimientos', 'Resumen']);
    const ws = wb.getWorksheet('Requerimientos')!;
    expect((ws.getRow(1).values as string[]).slice(1)).toEqual(['Código', 'Sección', 'Título', 'Descripción', 'Prioridad', 'Fecha límite', 'Estado', 'Entregado el', 'Archivos entregados', 'Aceptado el', 'Motivo']);
    expect(ws.getRow(1).font?.bold).toBe(true);
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(ws.autoFilter).toBeTruthy();
    const r2 = ws.getRow(2);
    expect(r2.getCell(5).value).toBe('Alta');
    expect(r2.getCell(6).value).toEqual(new Date('2026-12-15T00:00:00Z'));
    expect(r2.getCell(6).numFmt).toBe('dd/mm/yyyy');
    expect(r2.getCell(7).value).toBe('Aceptado');
    expect(r2.getCell(8).value).toBe('02/12/2026 09:05'); // hora de El Salvador (UTC−6)
    expect(r2.getCell(9).value).toBe(3);
    expect(ws.getRow(3).getCell(7).value).toBe('Necesita ajustes');
    expect(ws.getRow(3).getCell(11).value).toBe('Falta la firma');
    const rs = wb.getWorksheet('Resumen')!;
    const dump = JSON.stringify(rs.getSheetValues());
    for (const frag of ['Requerimientos de cierre 2026', 'Auditoría financiera 2026', 'juan@cliente.com', '33 %', '66 %', '01/12/2026 15:30', 'Ana Auditora']) expect(dump).toContain(frag);
  });

  it('TODO texto sale como cadena y con safeCellText: ninguna celda de fórmula, y lo que empieza con = + - @ tab CR lleva apóstrofo', async () => {
    const evil = ['=HYPERLINK("http://evil","x")', '+1+1', '-2+3', '@SUM(A1)', '\tx', '\rx', "=cmd|' /C calc'!A0"];
    const items = evil.map((t, i) => item({ code: t, section: t, title: t, description: t, reason: t, status: 'REJECTED', acceptedAt: null }));
    const buf = await buildExportWorkbook({ ...data(items), title: evil[0], auditTitle: evil[1], requestedTo: evil[2], exportedBy: evil[3] });
    const zip = await JSZip.loadAsync(buf);
    for (const name of Object.keys(zip.files).filter((n) => /worksheets\/sheet\d+\.xml$/.test(n))) {
      const xml = await zip.file(name)!.async('string');
      expect(xml).not.toMatch(/<f[ >]/); // ninguna fórmula
    }
    const wb = new Workbook();
    await wb.xlsx.load(buf as any);
    const ws = wb.getWorksheet('Requerimientos')!;
    for (let r = 2; r <= evil.length + 1; r++) {
      for (const c of [1, 2, 3, 4, 11]) {
        const v = ws.getRow(r).getCell(c).value as string;
        expect(typeof v).toBe('string');
        expect(v).toBe(`'${evil[r - 2]}`.replace(/\r/g, '\n')); // el XML normaliza el retorno de carro a salto de línea; lo que importa es el apóstrofo inicial
      }
    }
    const resumen = JSON.stringify(wb.getWorksheet('Resumen')!.getSheetValues());
    expect(resumen).not.toMatch(/"=HYPERLINK|"\+1|"-2|"@SUM/); // el valor nunca empieza con el carácter peligroso
  });

  it('ida y vuelta: lo exportado se vuelve a importar igual (columnas extra → advertencias; el apóstrofo se quita)', async () => {
    const items = [item({ title: '=Balance', code: '2' }), item({ title: 'Planilla', code: null, section: null, description: '', priority: 'LOW', dueDate: new Date('2027-01-31T00:00:00Z') })];
    const p = await preview(await buildExportWorkbook(data(items)));
    expect(p.fileErrors).toEqual([]);
    expect(valid(p)).toEqual([
      { code: '2', section: 'Bancos', title: '=Balance', description: 'Enero a diciembre', priority: 'HIGH', dueDate: '2026-12-15' },
      { title: 'Planilla', priority: 'LOW', dueDate: '2027-01-31' },
    ]);
    expect(p.warnings).toEqual(expect.arrayContaining(['Se ignoró la columna «Estado».', 'Se ignoró la columna «Entregado el».', 'Se ignoró la columna «Motivo».']));
  });

  it('300 ítems exportados e importados de vuelta', async () => {
    const items = Array.from({ length: 300 }, (_, i) => item({ title: `Requerimiento ${i + 1}`, dueDate: new Date('2026-12-15T00:00:00Z') }));
    const p = await preview(await buildExportWorkbook(data(items)));
    expect(p.summary).toMatchObject({ total: 300, valid: 300 });
  });

  it('paquete vacío: exporta solo los encabezados', async () => {
    const p = await preview(await buildExportWorkbook({ ...data([]), percentAccepted: null, percentReceived: null }));
    expect(p.fileErrors).toEqual([]);
    expect(p.rows).toEqual([]);
  });

  it('formato vacío: «Requerimientos» con los 6 encabezados y SIN filas de datos; «Instrucciones» con las reglas; ninguna fórmula', async () => {
    const buf = await buildImportTemplate();
    const wb = new Workbook();
    await wb.xlsx.load(buf as any);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Requerimientos', 'Instrucciones']);
    const ws = wb.getWorksheet('Requerimientos')!;
    expect((ws.getRow(1).values as string[]).slice(1)).toEqual(['Código', 'Sección', 'Título', 'Descripción', 'Prioridad', 'Fecha límite']);
    for (let r = 2; r <= 30; r++) expect(ws.getRow(r).hasValues).toBe(false); // sin ejemplos inventados
    const ins = JSON.stringify(wb.getWorksheet('Instrucciones')!.getSheetValues());
    for (const frag of ['Título', 'dd/mm/aaaa', 'Alta, Media o Baja', '500 filas', 'fórmulas']) expect(ins).toContain(frag);
    const zip = await JSZip.loadAsync(buf);
    expect(await zip.file('xl/worksheets/sheet1.xml')!.async('string')).not.toMatch(/<f[ >]/);
    // el formato vacío se puede subir tal cual: sin errores de archivo
    const p = await preview(buf);
    expect(p.fileErrors).toEqual([]);
    expect(p.rows).toEqual([]);
    expect(p.sheet).toBe('Requerimientos');
    expect(p.warnings.join()).toMatch(/Se ignoró la hoja «Instrucciones»/);
  });

  it('formato vacío de plantillas: «Plazo (días)» en vez de la fecha, y se lee en modo plantilla', async () => {
    const buf = await buildImportTemplate('template');
    const wb = new Workbook();
    await wb.xlsx.load(buf as any);
    expect((wb.getWorksheet('Requerimientos')!.getRow(1).values as string[]).slice(1)).toEqual(['Código', 'Sección', 'Título', 'Descripción', 'Prioridad', 'Plazo (días)']);
    expect(JSON.stringify(wb.getWorksheet('Instrucciones')!.getSheetValues())).toContain('Plazo (días)');
    expect((await preview(buf, { mode: 'template' })).fileErrors).toEqual([]);
  });

  it('formatSalvadorDateTime, exportFileName y attachmentDisposition', () => {
    expect(formatSalvadorDateTime(new Date('2026-12-01T05:59:00Z'))).toBe('30/11/2026 23:59');
    expect(formatSalvadorDateTime(new Date('2026-07-01T00:00:00Z'))).toBe('30/06/2026 18:00');
    expect(exportFileName('Cierre fiscal: ¡Año 2026! (ñandú/á)', NOW_EXPORT)).toBe('Requerimientos_Cierre-fiscal-Ano-2026-nandu-a_2026-12-01.xlsx');
    expect(exportFileName('', NOW_EXPORT)).toBe('Requerimientos_paquete_2026-12-01.xlsx');
    expect(exportFileName('###', NOW_EXPORT)).toBe('Requerimientos_paquete_2026-12-01.xlsx');
    const long = exportFileName('a'.repeat(100), NOW_EXPORT);
    expect(long).toBe(`Requerimientos_${'a'.repeat(60)}_2026-12-01.xlsx`);
    expect(exportFileName('x'.repeat(59) + ' y', NOW_EXPORT)).toBe(`Requerimientos_${'x'.repeat(59)}_2026-12-01.xlsx`); // no deja un guion al final
    expect(exportFileName('Día 31 23:00', new Date('2026-12-01T05:30:00Z'))).toContain('_2026-11-30.xlsx'); // día de El Salvador, no UTC
    expect(attachmentDisposition('Requerimientos_x_2026-12-01.xlsx')).toBe(`attachment; filename="Requerimientos_x_2026-12-01.xlsx"; filename*=UTF-8''Requerimientos_x_2026-12-01.xlsx`);
    expect(attachmentDisposition('Ñandú "x".xlsx')).toContain(`filename*=UTF-8''%C3%91and%C3%BA%20%22x%22.xlsx`);
    expect(attachmentDisposition('Ñandú "x".xlsx')).toContain('filename="_and_ _x_.xlsx"');
    expect(XLSX_CONTENT_TYPE).toContain('spreadsheetml.sheet');
  });
});
