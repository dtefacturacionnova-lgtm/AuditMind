import JSZip from 'jszip';
import {
  OFFICE_LIMITS, OFFICE_MIME, crc32Update, inspectOffice, isLegacyOffice, isLocalTarget, isZipLike, looksLikeOffice, parseXmlTags, readZipDirectory,
} from './office-file.util';

const XLSX_MAIN = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
const DOCX_MAIN = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
const RELS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';

const contentTypes = (part: string, type: string, extra = '') =>
  `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/>${extra}<Override PartName="${part}" ContentType="${type}"/></Types>`;

interface Build { kind?: 'xlsx' | 'docx'; mainType?: string; extra?: Record<string, string | Buffer>; rootRels?: string; ctExtra?: string; mainTarget?: string }

/** Un Excel o Word mínimo pero estructuralmente real, con lo que se pida de más. */
async function make(opts: Build = {}): Promise<Buffer> {
  const kind = opts.kind ?? 'xlsx';
  const part = kind === 'xlsx' ? '/xl/workbook.xml' : '/word/document.xml';
  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypes(part, opts.mainType ?? (kind === 'xlsx' ? XLSX_MAIN : DOCX_MAIN), opts.ctExtra));
  zip.file('_rels/.rels', opts.rootRels ?? `<Relationships xmlns="${RELS_NS}"><Relationship Id="rId1" Type="${REL}officeDocument" Target="${opts.mainTarget ?? part.slice(1)}"/></Relationships>`);
  zip.file(part.slice(1), kind === 'xlsx' ? '<workbook/>' : '<document/>');
  for (const [name, data] of Object.entries(opts.extra ?? {})) zip.file(name, data);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

const rel = (type: string, target: string, mode: '' | 'External' = 'External', q = '"') =>
  `<Relationships xmlns=${q}${RELS_NS}${q}><Relationship Id=${q}r1${q} Type=${q}${REL}${type}${q} Target=${q}${target}${q}${mode ? ` TargetMode=${q}${mode}${q}` : ''}/></Relationships>`;

async function expect422(buf: Buffer | Promise<Buffer>, name: string, re: RegExp) {
  const b = await buf;
  try { await inspectOffice(b, name); } catch (e: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(e.status).toBe(422);
    expect(e.message).toMatch(re);
    return;
  }
  throw new Error(`se esperaba rechazo de ${name}`);
}

/** Directorio central: posición de la entrada con ese nombre. */
function centralOf(buf: Buffer, name: string): number {
  const eocd = buf.length - 22;
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = buf.readUInt16LE(eocd + 10); n > 0; n--) {
    const nameLen = buf.readUInt16LE(p + 28);
    if (buf.subarray(p + 46, p + 46 + nameLen).toString('utf8') === name) return p;
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  throw new Error(`no hay ${name}`);
}

/** Cambia lo que DECLARA una entrada (en el directorio central y en su cabecera local), sin tocar sus datos. */
function lie(buf: Buffer, name: string, over: { size?: number; crc?: number }): Buffer {
  const out = Buffer.from(buf);
  const c = centralOf(out, name);
  const lo = out.readUInt32LE(c + 42);
  if (over.crc !== undefined) { out.writeUInt32LE(over.crc, c + 16); out.writeUInt32LE(over.crc, lo + 14); }
  if (over.size !== undefined) { out.writeUInt32LE(over.size, c + 24); out.writeUInt32LE(over.size, lo + 22); }
  return out;
}

describe('inspectOffice: lo que SÍ se acepta', () => {
  it('un Excel y un Word normales, con su tipo', async () => {
    expect(await inspectOffice(await make(), 'balance.xlsx')).toMatchObject({ kind: 'xlsx' });
    expect(await inspectOffice(await make({ kind: 'docx' }), 'carta.DOCX')).toMatchObject({ kind: 'docx' });
    expect(OFFICE_MIME.xlsx).toContain('spreadsheetml');
  });

  it('enlaces externos http, https y mailto, relaciones internas normales, hojas, estilos e imágenes no estorban', async () => {
    const buf = await make({
      extra: {
        'xl/worksheets/sheet1.xml': '<worksheet/>', 'xl/styles.xml': '<styleSheet/>', 'xl/media/logo.png': Buffer.from([0x89, 0x50, 0x4e, 0x47]),
        'xl/worksheets/_rels/sheet1.xml.rels': `<Relationships xmlns="${RELS_NS}"><Relationship Id="a" Type="${REL}hyperlink" Target="https://www.mh.gob.sv" TargetMode="External"/><Relationship Id="b" Type="${REL}hyperlink" Target="mailto:a@b.com" TargetMode="External"/><Relationship Id="c" Type="${REL}image" Target="../media/logo.png"/><Relationship Id="d" Type="${REL}printerSettings" Target="../printerSettings/p1.bin"/></Relationships>`,
      },
      ctExtra: '<Default Extension="bin" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.printerSettings"/>',
    });
    expect((await inspectOffice(buf, 'libro.xlsx')).kind).toBe('xlsx');
  });
});

describe('inspectOffice: formato, macros y plantillas', () => {
  it('formatos antiguos (.xls/.doc, firma de Office compuesto) con el aviso de qué hacer', async () => {
    const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(512)]);
    expect(isLegacyOffice(ole)).toBe(true);
    await expect422(ole, 'viejo.xls', /formato antiguo.*Guárdalo como un Excel \(\.xlsx\)/);
  });

  it('con macros o plantilla por su extensión y por el tipo declarado dentro, aunque la extensión mienta', async () => {
    await expect422(await make(), 'macros.xlsm', /macros o plantillas \(\.xlsm\)/);
    await expect422(await make({ kind: 'docx' }), 'carta.docm', /macros o plantillas/);
    await expect422(await make({ mainType: 'application/vnd.ms-excel.sheet.macroEnabled.main+xml' }), 'engaño.xlsx', /macros|plantilla/);
    await expect422(await make({ kind: 'docx', mainType: 'application/vnd.ms-word.document.macroEnabled.main+xml' }), 'engaño.docx', /macros|plantilla/);
    await expect422(await make({ mainType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.template.main+xml' }), 'plantilla.xlsx', /plantilla/);
  });

  it('un tipo de contenido peligroso se rechaza venga en Default (por extensión) o en Override', async () => {
    await expect422(await make({ ctExtra: '<Default Extension="bin" ContentType="application/vnd.openxmlformats-officedocument.oleObject"/>', extra: { 'xl/media/image9.bin': 'x' } }), 'libro.xlsx', /habilitado para macros|objetos incrustados/);
    await expect422(await make({ ctExtra: '<Override PartName="/xl/vbaProject.dat" ContentType="application/vnd.ms-office.vbaProject"/>' }), 'libro.xlsx', /habilitado para macros|objetos incrustados/);
    await expect422(await make({ ctExtra: '<Default Extension="dat" ContentType="application/vnd.ms-office.activeX"/>' }), 'libro.xlsx', /habilitado para macros|objetos incrustados/);
  });

  it('macros, objetos incrustados, ActiveX, conexiones de datos, programas y archivos comprimidos dentro (por nombre)', async () => {
    const cases: Array<Record<string, string>> = [
      { 'xl/vbaProject.bin': 'x' }, { 'word/vbaProject.bin': 'x' }, { 'xl/macrosheets/sheet1.xml': '<x/>' },
      { 'xl/embeddings/oleObject1.bin': 'x' }, { 'word/embeddings/Microsoft_Excel_Worksheet.xlsx': 'x' }, { 'xl/activeX/activeX1.xml': '<x/>' },
      { 'xl/connections.xml': '<connections/>' }, { 'xl/queryTables/queryTable1.xml': '<x/>' },
      { 'xl/media/instalar.exe': 'MZ' }, { 'docProps/script.js': 'alert(1)' }, { 'xl/media/otro.zip': 'PK' },
    ];
    for (const extra of cases) await expect422(await make({ extra }), 'libro.xlsx', /macros, objetos incrustados, conexiones de datos, programas o archivos comprimidos/);
  });
});

describe('inspectOffice: relaciones (internas y externas)', () => {
  const bad = (type: string, target: string, mode: '' | 'External', name = 'libro.xlsx', kind: 'xlsx' | 'docx' = 'xlsx') =>
    make({ kind, extra: { [kind === 'xlsx' ? 'xl/worksheets/_rels/sheet1.xml.rels' : 'word/_rels/document.xml.rels']: rel(type, target, mode) } }).then((b) => expect422(b, name, /./));

  it('los tipos que abren objetos, programas o documentos se rechazan AUNQUE la relación sea interna y el archivo se llame de otra forma (objeto OLE disfrazado, altChunk)', async () => {
    for (const type of ['oleObject', 'package', 'control', 'activeXControl', 'activeXControlBinary', 'vbaProject', 'aFChunk', 'attachedTemplate', 'frame', 'subDocument', 'mailMergeSource', 'connections', 'queryTable', 'externalLinkPath']) {
      await bad(type, 'media/image9.bin', '');
    }
    await expect422(await make({ kind: 'docx', extra: { 'word/_rels/document.xml.rels': rel('aFChunk', 'a.rtf', ''), 'word/a.rtf': '{\\rtf1}' } }), 'carta.docx', /otro documento incrustado/);
  });

  it('un recurso EXTERNO solo se admite como enlace web, correo o archivo local/relativo: imágenes externas, rutas de red y esquemas raros filtran credenciales o ejecutan cosas', async () => {
    await expect422(await make({ kind: 'docx', extra: { 'word/_rels/document.xml.rels': rel('image', '\\\\servidor\\x.png', 'External') } }), 'carta.docx', /recurso externo \(image\)/);
    await expect422(await make({ kind: 'docx', extra: { 'word/_rels/document.xml.rels': rel('hyperlink', 'file://servidor/compartido/x', 'External') } }), 'carta.docx', /recurso externo \(hyperlink\)/);
    await expect422(await make({ kind: 'docx', extra: { 'word/_rels/document.xml.rels': rel('hyperlink', '\\\\servidor\\compartido', 'External') } }), 'carta.docx', /recurso externo/);
    await expect422(await make({ kind: 'docx', extra: { 'word/_rels/document.xml.rels': rel('hyperlink', 'ftp://x.test/a', 'External') } }), 'carta.docx', /http, https, mailto o a archivos locales/);
    await expect422(await make({ kind: 'docx', extra: { 'word/_rels/document.xml.rels': rel('hyperlink', 'javascript:alert(1)', 'External') } }), 'carta.docx', /recurso externo/);
    await expect422(await make({ kind: 'docx', extra: { 'word/_rels/document.xml.rels': rel('hyperlink', 'ms-msdt:/id PCWDiagnostic', 'External') } }), 'carta.docx', /recurso externo/);
    await expect422(await make({ kind: 'docx', extra: { 'word/_rels/document.xml.rels': rel('theme', 'https://x.test/t', 'External') } }), 'carta.docx', /recurso externo/);
  });

  it('lo que usan los libros reales del despacho SÍ pasa: hipervínculos a archivos relativos o locales y vínculos a otros libros en el mismo equipo', async () => {
    for (const target of ['Hoja2.xlsx', '../otra carpeta/guia.docx', 'C:\\Users\\cliente\\Escritorio\\x.xlsx', 'file:///C:/Users/cliente/x.xlsx', '/home/cliente/x.xlsx']) {
      expect((await inspectOffice(await make({ extra: { 'xl/worksheets/_rels/sheet1.xml.rels': rel('hyperlink', target, 'External') } }), 'libro.xlsx')).kind).toBe('xlsx');
      expect((await inspectOffice(await make({ extra: { 'xl/externalLinks/_rels/externalLink1.xml.rels': rel('externalLinkPath', target, 'External') } }), 'libro.xlsx')).kind).toBe('xlsx');
    }
  });

  it('isLocalTarget: local o relativo sí; red, internet y esquemas no', () => {
    for (const t of ['a.xlsx', '../a.xlsx', 'C:\\a.xlsx', 'c:/a.xlsx', '/a.xlsx', 'file:///C:/a.xlsx', 'file:/C:/a.xlsx', 'file://localhost/C:/a.xlsx']) expect(isLocalTarget(t)).toBe(true);
    for (const t of ['\\\\srv\\a.xlsx', '//srv/a.xlsx', 'file://srv/a.xlsx', 'http://x.test/a', 'https://x.test/a', 'ftp://x.test/a', 'javascript:alert(1)', 'ms-msdt:/x']) expect(isLocalTarget(t)).toBe(false);
  });

  it('plantilla remota y vínculos a otros libros dicen qué hacer', async () => {
    await expect422(await make({ kind: 'docx', extra: { 'word/_rels/settings.xml.rels': rel('attachedTemplate', 'https://sitio.malo/plantilla.dotm') } }), 'carta.docx', /plantilla adjunta.*Plantilla del documento/);
    await expect422(await make({ extra: { 'xl/externalLinks/_rels/externalLink1.xml.rels': rel('externalLinkPath', '\\\\servidor\\compartido\\otro.xlsx') } }), 'libro.xlsx', /Romper vínculo/);
    await expect422(await make({ extra: { 'xl/externalLinks/_rels/externalLink1.xml.rels': rel('externalLinkPath', 'https://x.test/otro.xlsx') } }), 'libro.xlsx', /Romper vínculo/);
    await expect422(await make({ extra: { 'xl/externalLinks/_rels/externalLink1.xml.rels': rel('externalLinkPath', 'file://servidor/c/otro.xlsx') } }), 'libro.xlsx', /Romper vínculo/);
  });

  it('las formas de escribir el XML que una expresión regular no entiende NO esquivan el filtro: comillas simples, entidades, ">" en un valor y prefijo de espacio de nombres', async () => {
    const variants: Record<string, string> = {
      'comillas simples': rel('attachedTemplate', 'https://x.test/p.dotm', 'External', "'"),
      'entidad en el modo': `<Relationships xmlns="${RELS_NS}"><Relationship Id="r1" Type="${REL}attachedTemplate" Target="https://x.test/p" TargetMode="&#69;xternal"/></Relationships>`,
      'entidad en el tipo': `<Relationships xmlns="${RELS_NS}"><Relationship Id="r1" Type="${REL}attached&#84;emplate" Target="https://x.test/p" TargetMode="External"/></Relationships>`,
      'mayor que en un valor': `<Relationships xmlns="${RELS_NS}"><Relationship Id="a>b" Type="${REL}attachedTemplate" Target="https://x.test/p" TargetMode="External"/></Relationships>`,
      'prefijo de espacio de nombres': `<r:Relationships xmlns:r="${RELS_NS}"><r:Relationship r:Id="r1" Type="${REL}attachedTemplate" Target="https://x.test/p" TargetMode="External"/></r:Relationships>`,
      'saltos de línea y espacios': `<Relationships xmlns="${RELS_NS}">\n<Relationship\n  Id="r1"\n  Type = "${REL}oleObject"\n  Target='media/x.bin'\n/></Relationships>`,
    };
    for (const [nombre, xml] of Object.entries(variants)) {
      await expect422(await make({ kind: 'docx', extra: { 'word/_rels/document.xml.rels': xml } }), `${nombre}.docx`, /./);
    }
  });

  it('un XML ilegible, con DOCTYPE o con una etiqueta sin cerrar se rechaza (no se adivina)', async () => {
    for (const xml of ['<Relationships><Relationship Id="r1" Type="x', '<!DOCTYPE x [<!ENTITY a "b">]><Relationships/>', '<Relationships><Relationship Id=r1/></Relationships>', '<Relationships><!-- sin cerrar']) {
      await expect422(await make({ extra: { 'xl/_rels/workbook.xml.rels': xml } }), 'libro.xlsx', /no se puede leer con seguridad/);
    }
  });

  it('vínculos DDE u OLE en los libros externos', async () => {
    await expect422(await make({ extra: { 'xl/externalLinks/externalLink1.xml': '<externalLink><ddeLink ddeService="cmd" ddeTopic="/c calc"/></externalLink>' } }), 'libro.xlsx', /DDE u OLE/);
    await expect422(await make({ extra: { 'xl/externalLinks/externalLink1.xml': '<x:externalLink><x:oleLink r:id="rId1"/></x:externalLink>' } }), 'libro.xlsx', /DDE u OLE/);
  });
});

describe('inspectOffice: la parte principal se resuelve como Office', () => {
  it('la relación officeDocument debe apuntar al libro o documento de siempre; si apunta a otra parte, o falta, o hay dos, se rechaza', async () => {
    await expect422(await make({ mainTarget: 'xl/otro.xml', extra: { 'xl/otro.xml': '<x/>' } }), 'libro.xlsx', /no es un Excel/);
    await expect422(await make({ rootRels: `<Relationships xmlns="${RELS_NS}"/>` }), 'libro.xlsx', /no es un Excel/);
    await expect422(await make({ rootRels: `<Relationships xmlns="${RELS_NS}"><Relationship Id="a" Type="${REL}officeDocument" Target="xl/workbook.xml"/><Relationship Id="b" Type="${REL}officeDocument" Target="xl/otro.xml"/></Relationships>` }), 'libro.xlsx', /no es un Excel/);
    await expect422(await make({ rootRels: `<Relationships xmlns="${RELS_NS}"><Relationship Id="a" Type="${REL}officeDocument" Target="https://x.test/w.xml" TargetMode="External"/></Relationships>` }), 'libro.xlsx', /no es un Excel/);
    // mayúsculas en el destino: Office las trata igual
    expect((await inspectOffice(await make({ mainTarget: '/XL/Workbook.xml' }), 'libro.xlsx')).kind).toBe('xlsx');
  });

  it('extensión que no coincide con el contenido, y lo que no es un paquete de Office', async () => {
    await expect422(await make({ kind: 'docx' }), 'carta.xlsx', /contenido es de Word pero su extensión no es \.docx/);
    await expect422(await make(), 'libro.docx', /contenido es de Excel pero su extensión no es \.xlsx/);
    await expect422(await new JSZip().file('hola.txt', 'hola').generateAsync({ type: 'nodebuffer' }), 'cosas.xlsx', /no es un Excel \(\.xlsx\) ni un Word \(\.docx\) válido/);
    await expect422(Buffer.from('MZ\x90\x00 esto es un programa'), 'programa.xlsx', /no es un Excel/);
    await expect422(await make({ extra: { 'word/document.xml': '<document/>' } }), 'raro.xlsx', /no es un Excel/);
  });
});

describe('inspectOffice: el ZIP es exactamente lo que dice ser', () => {
  it('rutas internas peligrosas y nombres repetidos', async () => {
    await expect422(await make({ extra: { '../fuera.xml': '<x/>' } }), 'libro.xlsx', /rutas internas no permitidas/);
    await expect422(await make({ extra: { '/absoluta.xml': '<x/>' } }), 'libro.xlsx', /rutas internas no permitidas/);
    await expect422(await make({ extra: { 'xl/./sheet.xml': '<x/>' } }), 'libro.xlsx', /rutas internas no permitidas/);
  });

  it('bytes de más: antes, después, en el comentario o una segunda firma de fin de directorio escondida', async () => {
    const good = await make();
    await expect422(Buffer.concat([good, Buffer.from('basura al final')]), 'libro.xlsx', /dañado|manipulado/);
    await expect422(Buffer.concat([Buffer.from('MZ'), good]), 'libro.xlsx', /dañado|manipulado|no es un Excel/);
    // un comentario que sí llega al final pero contiene otra firma EOCD
    const withComment = Buffer.from(good);
    const comment = Buffer.concat([Buffer.from('hola'), Buffer.from([0x50, 0x4b, 0x05, 0x06]), Buffer.alloc(18)]);
    withComment.writeUInt16LE(comment.length, withComment.length - 2);
    await expect422(Buffer.concat([withComment, comment]), 'libro.xlsx', /dañado|manipulado|ningún componente/); // se toma el ÚLTIMO fin de directorio (el falso, vacío) y se rechaza
    // un comentario normal es válido
    const ok = Buffer.from(good); ok.writeUInt16LE(5, ok.length - 2);
    expect((await inspectOffice(Buffer.concat([ok, Buffer.from('nota!')]), 'libro.xlsx')).kind).toBe('xlsx');
  });

  it('un hueco entre las entradas (bytes que ningún lector del directorio vería pero otro sí) se rechaza', async () => {
    const good = await make();
    const eocd = good.length - 22;
    const cd = good.readUInt32LE(eocd + 16);
    // se mete un trozo con aspecto de otra entrada local entre los datos y el directorio central, y se corrigen los desplazamientos
    const fake = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40, 1)]);
    const patched = Buffer.concat([good.subarray(0, cd), fake, good.subarray(cd)]);
    patched.writeUInt32LE(cd + fake.length, patched.length - 22 + 16);
    await expect422(patched, 'libro.xlsx', /dañado|manipulado/);
  });

  it('paquetes truncados o con el directorio central roto', async () => {
    const good = await make();
    await expect422(good.subarray(0, good.length - 40), 'truncado.xlsx', /dañado|manipulado|no es un Excel/);
    const broken = Buffer.from(good); broken.writeUInt32LE(0, broken.length - 22 + 16);
    await expect422(broken, 'roto.xlsx', /dañado|manipulado|componente/);
    const disks = Buffer.from(good); disks.writeUInt16LE(1, disks.length - 22 + 4);
    await expect422(disks, 'discos.xlsx', /dañado|manipulado/);
  });

  it('una cabecera local que dice otro nombre, método o tamaño que el directorio (archivo manipulado) se rechaza', async () => {
    const good = await make();
    const rename = Buffer.from(good);
    rename.write('xl/workbooX.xml', rename.indexOf(Buffer.from('xl/workbook.xml')), 'utf8'); // primera aparición: la cabecera local
    await expect422(rename, 'manipulado.xlsx', /manipulado|dañado/);
    const sizes = Buffer.from(good);
    const c = centralOf(sizes, 'xl/workbook.xml');
    sizes.writeUInt32LE(999, sizes.readUInt32LE(c + 42) + 22); // la local declara otro tamaño que el directorio
    await expect422(sizes, 'tamano.xlsx', /dañado|manipulado/);
  });

  it('un archivo cifrado con contraseña se rechaza con un mensaje claro', async () => {
    const buf = await make();
    const cd = buf.readUInt32LE(buf.length - 22 + 16);
    const enc = Buffer.from(buf);
    enc.writeUInt16LE(enc.readUInt16LE(cd + 8) | 1, cd + 8);
    await expect422(enc, 'secreto.xlsx', /contraseña/);
  });
});

describe('inspectOffice: tamaños, CRC y bombas de compresión', () => {
  it('una bomba con proporción desproporcionada declarada se rechaza SIN descomprimirla', async () => {
    const bomb = await make({ extra: { 'xl/worksheets/sheet1.xml': Buffer.alloc(30 * 1024 * 1024, 0x41) } });
    expect(bomb.length).toBeLessThan(200 * 1024);
    await expect422(bomb, 'bomba.xlsx', /desproporcionado/);
  });

  it('una entrada que MIENTE su tamaño (declara poco, descomprime mucho) o su CRC se rechaza al verificarla en flujo', async () => {
    const data = Buffer.alloc(300 * 1024, 0x42);
    const good = await make({ extra: { 'xl/worksheets/sheet1.xml': data } });
    expect((await inspectOffice(good, 'libro.xlsx')).kind).toBe('xlsx'); // la verdadera pasa
    await expect422(lie(good, 'xl/worksheets/sheet1.xml', { size: 100 }), 'miente.xlsx', /tamaño distinto del declarado|dañado/);
    await expect422(lie(good, 'xl/worksheets/sheet1.xml', { size: data.length + 5 }), 'miente2.xlsx', /dañado/);
    await expect422(lie(good, 'xl/worksheets/sheet1.xml', { crc: 123 }), 'crc.xlsx', /dañado/);
  });

  it('una parte de configuración que miente su tamaño o CRC (se lee entera) también se rechaza', async () => {
    const good = await make({ extra: { 'xl/worksheets/_rels/sheet1.xml.rels': `<Relationships xmlns="${RELS_NS}"/>` } });
    await expect422(lie(good, 'xl/worksheets/_rels/sheet1.xml.rels', { size: 10 }), 'miente.xlsx', /dañado/);
    await expect422(lie(good, '[Content_Types].xml', { crc: 7 }), 'crc.xlsx', /dañado/);
  });

  it('demasiados archivos de relaciones, o demasiado XML de configuración en total, agotan el presupuesto y se rechazan', async () => {
    const many: Record<string, string> = {};
    for (let i = 0; i < OFFICE_LIMITS.maxRelsFiles + 1; i++) many[`xl/worksheets/_rels/s${i}.xml.rels`] = `<Relationships xmlns="${RELS_NS}"/>`;
    await expect422(await make({ extra: many }), 'libro.xlsx', /demasiados componentes de relaciones/);
    const big: Record<string, string> = {};
    const filler = `<Relationships xmlns="${RELS_NS}">${'<!-- relleno -->'.repeat(60_000)}</Relationships>`; // ~960 KB cada uno
    for (let i = 0; i < 7; i++) big[`xl/worksheets/_rels/g${i}.xml.rels`] = filler;
    await expect422(await make({ extra: big }), 'libro.xlsx', /demasiados componentes de configuración/);
  });
});

describe('lector XML y utilidades', () => {
  it('parseXmlTags: comillas simples y dobles, entidades, prefijos, ">" dentro de un valor, comentarios y CDATA', () => {
    const tags = parseXmlTags(`<?xml version="1.0"?><!-- <x a="1"> --><a:Root xmlns:a="u"><a:Item Id='1' Name="A &amp; B &#65;" Odd="x>y"/><![CDATA[<fake a="b"/>]]></a:Root>`);
    expect(tags.map((t) => t.name)).toEqual(['Root', 'Item']);
    expect(tags[1].attrs).toEqual({ Id: '1', Name: 'A & B A', Odd: 'x>y' });
  });

  it('crc32Update coincide con el valor conocido de «123456789» (0xCBF43926) y es incremental', () => {
    const data = Buffer.from('123456789');
    expect(crc32Update(0, data)).toBe(0xcbf43926);
    expect(crc32Update(crc32Update(0, data.subarray(0, 4)), data.subarray(4))).toBe(0xcbf43926);
  });

  it('looksLikeOffice: por contenido (ZIP u Office antiguo) o por extensión; un PDF, una imagen o un .txt no', () => {
    expect(isZipLike(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0]))).toBe(true);
    expect(looksLikeOffice(Buffer.from('%PDF-1.7'), 'a.pdf')).toBe(false);
    expect(looksLikeOffice(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'a.jpg')).toBe(false);
    expect(looksLikeOffice(Buffer.from('hola'), 'notas.txt')).toBe(false);
    expect(looksLikeOffice(Buffer.from('hola'), 'a.xlsx')).toBe(true);
    expect(looksLikeOffice(Buffer.from('hola'), 'a.XLS')).toBe(true);
    expect(looksLikeOffice(Buffer.from('hola'), 'a.docm')).toBe(true);
    expect(() => readZipDirectory(Buffer.from('no es un zip, pero es largo de sobra para pasar el mínimo'))).toThrow();
  });
});
