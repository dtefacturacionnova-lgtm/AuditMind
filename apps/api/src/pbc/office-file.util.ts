import { UnprocessableEntityException } from '@nestjs/common';
import { createInflateRaw, inflateRawSync } from 'zlib';

/**
 * Revisión de un Excel (.xlsx) o un Word (.docx) que sube el auditado por el portal PBC (docs/requerimientos-informacion-cliente-propuesta.md).
 *
 * A diferencia de PDF/JPG/PNG, un Office NO se reconstruye (convertirlo a PDF perdería las fórmulas y las hojas, que es justo lo que el equipo necesita), así
 * que se entrega el original: por eso la revisión es estricta y se hace SIN confiar en lo que el archivo dice de sí mismo:
 *  - el ZIP debe ser EXACTAMENTE lo que su directorio central describe: sin datos de más antes, entre o después, cabeceras locales idénticas al directorio,
 *    sin ZIP64 ni cifrado. Así este revisor y Office ven el mismo contenido (nada escondido que un lector «reparador» recorra por las cabeceras locales);
 *  - cada entrada se descomprime EN FLUJO (sin guardarla) y su tamaño real y su CRC deben coincidir con lo declarado: ninguna bomba de compresión con tamaños falsos;
 *  - es de verdad un Excel o un Word: la parte principal se resuelve como Office (relación `officeDocument` de `_rels/.rels`) y se declara como libro/documento NORMAL
 *    (no habilitado para macros ni plantilla);
 *  - NINGUNA relación (interna o externa) ni tipo de contenido peligroso: macros, OLE/paquetes incrustados, ActiveX, `altChunk`, plantilla remota, conexiones de datos,
 *    vínculos DDE/OLE; las relaciones EXTERNAS solo se admiten para enlaces `http(s)`/`mailto` (un enlace a `file:` o `\\\\servidor` filtra credenciales de Windows);
 *  - el XML de las relaciones se lee con un lector propio que entiende comillas simples o dobles, entidades, prefijos de espacio de nombres y `>` dentro de valores:
 *    lo que no se puede leer se rechaza.
 * El antivirus se ejecuta aparte y falla cerrado. Los formatos antiguos (.xls, .doc) y con macros (.xlsm, .docm) se rechazan con un mensaje que dice qué hacer.
 * Riesgo aceptado y documentado: campos de Word (`DDEAUTO`, `INCLUDEPICTURE`) y fórmulas de celda estilo DDE no están en las relaciones; Office los neutraliza en
 * Vista protegida, por eso la pantalla del equipo avisa que se abra así.
 */
export type OfficeKind = 'xlsx' | 'docx';

export const OFFICE_MIME: Record<OfficeKind, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export const OFFICE_LIMITS = {
  maxEntries: 2000,
  /** Suma declarada de lo descomprimido; además cada entrada se verifica en flujo contra su tamaño declarado. */
  maxUncompressedBytes: 200 * 1024 * 1024,
  /** Proporción máxima declarada entre lo descomprimido y lo comprimido, para entradas de más de 1 MB. */
  maxRatio: 150,
  /** Tope de una parte pequeña que SÍ se lee (Content Types, relaciones, vínculos externos). */
  maxPartBytes: 1024 * 1024,
  /** Presupuesto TOTAL de lectura de partes pequeñas y número máximo de archivos de relaciones. */
  maxPartsBudgetBytes: 5 * 1024 * 1024,
  maxRelsFiles: 300,
};

const MAIN_PART: Record<OfficeKind, { part: string; type: string }> = {
  xlsx: { part: 'xl/workbook.xml', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml' },
  docx: { part: 'word/document.xml', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml' },
};

const FIX_HINT = 'Guárdalo como un Excel (.xlsx) o un Word (.docx) normal, sin macros, y vuelve a subirlo.';
const reject = (message: string) => new UnprocessableEntityException(message);
const damaged = () => reject(`El archivo está dañado, fue manipulado o no es un Excel o un Word válido. ${FIX_HINT}`);

/** Firma de un ZIP («PK»). */
export function isZipLike(buf: Buffer): boolean {
  return buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50;
}

/** Firma de un archivo compuesto de Office antiguo (.xls, .doc). */
export function isLegacyOffice(buf: Buffer): boolean {
  return buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
}

/** ¿Hay que tratarlo como Office (por su contenido o por su extensión)? */
export function looksLikeOffice(buf: Buffer, filename: string): boolean {
  return isZipLike(buf) || isLegacyOffice(buf) || /\.(xls[xmb]?|xlt[xm]?|doc[xm]?|dot[xm]?)$/i.test(filename);
}

// ─── CRC-32 ───────────────────────────────────────────────────────────────────
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32Update(crc: number, chunk: Uint8Array): number {
  let c = ~crc >>> 0;
  for (let i = 0; i < chunk.length; i++) c = CRC_TABLE[(c ^ chunk[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

// ─── ZIP ──────────────────────────────────────────────────────────────────────
interface ZipEntry { name: string; flags: number; method: number; crc: number; compSize: number; size: number; localOffset: number; dataStart: number }

/**
 * Directorio central del ZIP, validado de punta a punta. El archivo debe estar formado SOLO por: cabeceras locales con sus datos (contiguas, desde el byte 0),
 * el directorio central justo después y el fin de directorio justo al final. Cualquier byte de más o de menos se rechaza.
 */
export function readZipDirectory(buf: Buffer): ZipEntry[] {
  if (buf.length < 22) throw damaged();
  // El fin de directorio debe ser el ÚLTIMO bloque: con comentario, la única firma EOCD válida es la que declara un comentario que llega justo al final.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50 && i + 22 + buf.readUInt16LE(i + 20) === buf.length) { eocd = i; break; }
  }
  if (eocd < 0) throw damaged();
  const comment = buf.subarray(eocd + 22);
  if (comment.includes(Buffer.from([0x50, 0x4b, 0x05, 0x06]))) throw damaged(); // otra firma EOCD escondida en el comentario

  const diskNo = buf.readUInt16LE(eocd + 4);
  const cdDisk = buf.readUInt16LE(eocd + 6);
  const onDisk = buf.readUInt16LE(eocd + 8);
  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw reject(`Archivo comprimido demasiado grande o de formato no admitido (ZIP64). ${FIX_HINT}`);
  if (diskNo !== 0 || cdDisk !== 0 || onDisk !== total) throw damaged();
  if (total === 0 || total > OFFICE_LIMITS.maxEntries) throw reject(`El archivo tiene ${total === 0 ? 'ningún' : 'demasiados'} componente(s) internos. ${FIX_HINT}`);
  if (cdOffset + cdSize !== eocd) throw damaged(); // el directorio central termina EXACTAMENTE donde empieza el fin de directorio

  const entries: ZipEntry[] = [];
  let p = cdOffset;
  for (let n = 0; n < total; n++) {
    if (p + 46 > eocd || buf.readUInt32LE(p) !== 0x02014b50) throw damaged();
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    if (buf.readUInt16LE(p + 34) !== 0) throw damaged(); // número de disco de la entrada
    if (p + 46 + nameLen + extraLen + commentLen > eocd) throw damaged();
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    entries.push({
      name, flags: buf.readUInt16LE(p + 8), method: buf.readUInt16LE(p + 10), crc: buf.readUInt32LE(p + 16),
      compSize: buf.readUInt32LE(p + 20), size: buf.readUInt32LE(p + 24), localOffset: buf.readUInt32LE(p + 42), dataStart: 0,
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  if (p !== eocd) throw damaged(); // sobran bytes dentro del directorio central

  const seen = new Set<string>();
  for (const e of entries) {
    if (!e.name || e.name.includes('\0') || e.name.includes('\\') || e.name.startsWith('/') || e.name.split('/').some((s) => s === '..' || s === '.')) {
      throw reject(`El archivo contiene rutas internas no permitidas. ${FIX_HINT}`);
    }
    const key = e.name.toLowerCase();
    if (seen.has(key)) throw reject(`El archivo tiene componentes repetidos. ${FIX_HINT}`);
    seen.add(key);
    if (e.flags & 0x1) throw reject('El archivo está protegido con contraseña o cifrado y no se puede revisar. Quita la contraseña y vuelve a subirlo.');
    if (e.method !== 0 && e.method !== 8) throw reject(`El archivo usa una compresión no admitida. ${FIX_HINT}`);
    if (e.method === 0 && e.compSize !== e.size) throw damaged();
  }

  // Cabeceras locales: idénticas al directorio y CONTIGUAS, empezando en el byte 0 y terminando justo donde empieza el directorio central.
  let cursor = 0;
  for (const e of [...entries].sort((a, b) => a.localOffset - b.localOffset)) {
    if (e.localOffset !== cursor || e.localOffset + 30 > cdOffset || buf.readUInt32LE(e.localOffset) !== 0x04034b50) throw damaged();
    const lo = e.localOffset;
    const lFlags = buf.readUInt16LE(lo + 6);
    const lMethod = buf.readUInt16LE(lo + 8);
    const lNameLen = buf.readUInt16LE(lo + 26);
    const lExtraLen = buf.readUInt16LE(lo + 28);
    const lName = buf.subarray(lo + 30, lo + 30 + lNameLen).toString('utf8');
    if (lName !== e.name || lMethod !== e.method || (lFlags & 0x1) !== 0) throw reject(`El archivo está dañado o fue manipulado. ${FIX_HINT}`);
    const hasDescriptor = (e.flags & 0x8) !== 0;
    if (!hasDescriptor) {
      if (buf.readUInt32LE(lo + 14) !== e.crc || buf.readUInt32LE(lo + 18) !== e.compSize || buf.readUInt32LE(lo + 22) !== e.size) throw damaged();
    }
    e.dataStart = lo + 30 + lNameLen + lExtraLen;
    let end = e.dataStart + e.compSize;
    if (end > cdOffset) throw damaged();
    if (hasDescriptor) end += end + 4 <= cdOffset && buf.readUInt32LE(end) === 0x08074b50 ? 16 : 12;
    if (end > cdOffset) throw damaged();
    cursor = end;
  }
  if (cursor !== cdOffset) throw damaged(); // bytes sueltos entre las entradas y el directorio central
  return entries;
}

/** Descomprime UNA parte pequeña con tope de salida y exige tamaño y CRC exactos. */
function readPart(buf: Buffer, e: ZipEntry, budget: { left: number }): string {
  if (e.size > OFFICE_LIMITS.maxPartBytes) throw reject(`Un componente interno del archivo es demasiado grande para revisarse. ${FIX_HINT}`);
  budget.left -= e.size;
  if (budget.left < 0) throw reject(`El archivo tiene demasiados componentes de configuración para revisarse. ${FIX_HINT}`);
  const raw = buf.subarray(e.dataStart, e.dataStart + e.compSize);
  let out: Buffer;
  try {
    out = e.method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: e.size + 1 });
  } catch {
    throw damaged();
  }
  if (out.length !== e.size || crc32Update(0, out) !== e.crc) throw damaged();
  return out.toString('utf8');
}

/** Descomprime una entrada EN FLUJO, sin guardarla: su tamaño real y su CRC deben ser los declarados (si no, el archivo miente sobre lo que contiene). */
function verifyEntryStream(buf: Buffer, e: ZipEntry): Promise<void> {
  const raw = buf.subarray(e.dataStart, e.dataStart + e.compSize);
  if (e.method === 0) return crc32Update(0, raw) === e.crc ? Promise.resolve() : Promise.reject(damaged());
  return new Promise<void>((resolve, rejectP) => {
    const inf = createInflateRaw();
    let n = 0;
    let crc = 0;
    inf.on('data', (chunk: Buffer) => {
      n += chunk.length;
      if (n > e.size) { inf.destroy(); rejectP(reject(`El archivo se descomprime a un tamaño distinto del declarado y no se acepta. ${FIX_HINT}`)); return; }
      crc = crc32Update(crc, chunk);
    });
    inf.on('error', () => rejectP(damaged()));
    inf.on('end', () => (n === e.size && crc === e.crc ? resolve() : rejectP(damaged())));
    inf.end(raw);
  });
}

// ─── XML mínimo (solo etiquetas y atributos) ──────────────────────────────────
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeEntities(v: string): string {
  return v.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g, (m, ent: string) => {
    if (ent[0] === '#') {
      const code = ent[1] === 'x' || ent[1] === 'X' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[ent] ?? m;
  });
}

export interface XmlTag { name: string; attrs: Record<string, string> }

/**
 * Etiquetas de apertura de un XML con sus atributos: comillas simples o dobles, entidades decodificadas, prefijos de espacio de nombres quitados (`r:Id` → `Id`,
 * `<x:Relationship>` → `Relationship`) y `>` permitido dentro de un valor. Los comentarios, CDATA e instrucciones se saltan. Rechaza (422) lo que no pueda leer con
 * certeza: etiquetas sin cerrar, atributos mal formados, un DOCTYPE (los paquetes de Office no lo llevan; evita entidades definidas por el archivo).
 */
export function parseXmlTags(xml: string): XmlTag[] {
  const bad = () => reject(`Una parte interna del archivo no se puede leer con seguridad. ${FIX_HINT}`);
  const tags: XmlTag[] = [];
  let i = 0;
  const n = xml.length;
  while (i < n) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) break;
    if (xml.startsWith('<!--', lt)) { const e = xml.indexOf('-->', lt + 4); if (e < 0) throw bad(); i = e + 3; continue; }
    if (xml.startsWith('<![CDATA[', lt)) { const e = xml.indexOf(']]>', lt + 9); if (e < 0) throw bad(); i = e + 3; continue; }
    if (xml.startsWith('<?', lt)) { const e = xml.indexOf('?>', lt + 2); if (e < 0) throw bad(); i = e + 2; continue; }
    if (xml.startsWith('<!', lt)) throw bad(); // DOCTYPE y otras declaraciones
    let j = lt + 1;
    if (xml[j] === '/') { const e = xml.indexOf('>', j); if (e < 0) throw bad(); i = e + 1; continue; } // etiqueta de cierre
    const nameStart = j;
    while (j < n && !/[\s/>]/.test(xml[j])) j++;
    const rawName = xml.slice(nameStart, j);
    if (!rawName) throw bad();
    const attrs: Record<string, string> = {};
    for (;;) {
      while (j < n && /\s/.test(xml[j])) j++;
      if (j >= n) throw bad();
      if (xml[j] === '>') { j++; break; }
      if (xml[j] === '/') { if (xml[j + 1] !== '>') throw bad(); j += 2; break; }
      const aStart = j;
      while (j < n && !/[\s=/>]/.test(xml[j])) j++;
      const aName = xml.slice(aStart, j);
      if (!aName) throw bad();
      while (j < n && /\s/.test(xml[j])) j++;
      if (xml[j] !== '=') throw bad();
      j++;
      while (j < n && /\s/.test(xml[j])) j++;
      const q = xml[j];
      if (q !== '"' && q !== "'") throw bad();
      const vEnd = xml.indexOf(q, j + 1);
      if (vEnd < 0) throw bad();
      const local = aName.includes(':') ? aName.slice(aName.indexOf(':') + 1) : aName;
      if (!aName.startsWith('xmlns')) attrs[local] = decodeEntities(xml.slice(j + 1, vEnd));
      j = vEnd + 1;
    }
    tags.push({ name: rawName.includes(':') ? rawName.slice(rawName.indexOf(':') + 1) : rawName, attrs });
    i = j;
  }
  return tags;
}

const DANGEROUS_PART = [
  /(^|\/)vbaProject\.bin$/i, /(^|\/)vbaData\.xml$/i, /(^|\/)macrosheets\//i,
  /(^|\/)embeddings\//i, /(^|\/)activeX\//i, /^xl\/connections\.xml$/i, /(^|\/)queryTables\//i,
  /\.(exe|dll|bat|cmd|com|scr|msi|js|jse|vbs|vbe|wsf|hta|jar|ps1|lnk|sh|zip|rar|7z|gz)$/i,
];
const DANGEROUS_CONTENT_TYPE = /(vbaProject|oleObject|activeX|macroEnabled|\.connections\+xml|queryTable|\.template\.main|ms-office\.vbaProject)/i;
/** Relaciones que NUNCA se admiten, sean internas o externas: abren un programa, un objeto, una plantilla, un documento o una conexión de datos. */
const BAD_REL_TYPES = new Set([
  'vbaProject', 'oleObject', 'package', 'control', 'activeXControl', 'activeXControlBinary', 'aFChunk', 'attachedTemplate', 'frame', 'subDocument',
  'mailMergeSource', 'connections', 'queryTable', 'macroSheet', 'vbaProjectSignature', 'vbaProjectSignatureAgile',
]);

/**
 * ¿El destino de un enlace es local o relativo (nunca otra máquina)? Una ruta de red (`\\\\servidor\\x`, `//servidor/x`, `file://servidor/x`) o una dirección web hacen que Windows
 * envíe las credenciales del usuario al intentar abrirla: eso no se acepta. Rutas relativas, de disco local (`C:\\x`, `/x`) y `file:///C:/x` sí: los libros reales de un
 * despacho están llenos de vínculos a otros archivos del equipo del cliente y rechazarlos bloquearía casi todo lo legítimo.
 */
export function isLocalTarget(target: string): boolean {
  const t = target.trim();
  if (/^\\\\/.test(t) || /^\/\//.test(t)) return false;
  if (/^file:/i.test(t)) {
    const rest = t.replace(/^file:/i, '');
    return /^\/{3}[^/]/.test(rest) || /^\/(?!\/)/.test(rest) || /^\/{2}localhost\//i.test(rest);
  }
  if (/^[A-Za-z][A-Za-z0-9+.-]+:/.test(t)) return false; // un esquema de 2 o más letras (http:, javascript:, ms-…) no es un archivo local; una sola letra es una unidad de disco
  return true;
}

export interface OfficeInspection { kind: OfficeKind; entries: number }

/**
 * Revisa el archivo y devuelve de qué es (`xlsx` o `docx`). Lanza 422 con un mensaje que explica qué hacer. `filename` se usa para el mensaje de formatos
 * antiguos y para comprobar que la extensión coincide con el contenido. Asíncrona: la verificación en flujo no bloquea el servidor.
 */
export async function inspectOffice(buf: Buffer, filename: string): Promise<OfficeInspection> {
  const ext = (/\.([A-Za-z0-9]+)$/.exec(filename)?.[1] ?? '').toLowerCase();
  if (isLegacyOffice(buf)) {
    throw reject(`«${filename}» está en el formato antiguo de Office (.xls o .doc), que puede esconder macros y no se acepta. ${FIX_HINT}`);
  }
  if (/^(xlsm|xlsb|xltx|xltm|docm|dotx|dotm)$/.test(ext)) {
    throw reject(`«${filename}»: los archivos con macros o plantillas (.${ext}) no se aceptan. ${FIX_HINT}`);
  }
  if (!isZipLike(buf)) throw reject(`«${filename}» no es un Excel (.xlsx) ni un Word (.docx) válido. ${FIX_HINT}`);

  const entries = readZipDirectory(buf);

  let uncompressed = 0;
  for (const e of entries) {
    uncompressed += e.size;
    if (e.size > 1024 * 1024 && e.size / Math.max(1, e.compSize) > OFFICE_LIMITS.maxRatio) throw reject(`El archivo se descomprime a un tamaño desproporcionado y no se acepta. ${FIX_HINT}`);
  }
  if (uncompressed > OFFICE_LIMITS.maxUncompressedBytes) throw reject(`El archivo, descomprimido, supera los ${OFFICE_LIMITS.maxUncompressedBytes / 1024 / 1024} MB. Divídelo en varios archivos.`);

  const byName = new Map(entries.map((e) => [e.name.toLowerCase(), e]));
  const types = byName.get('[content_types].xml');
  if (!types) throw reject(`«${filename}» no es un Excel (.xlsx) ni un Word (.docx) válido. ${FIX_HINT}`);
  const hasWorkbook = byName.has('xl/workbook.xml');
  const hasDocument = byName.has('word/document.xml');
  if (hasWorkbook === hasDocument) throw reject(`«${filename}» no es un Excel (.xlsx) ni un Word (.docx) válido. ${FIX_HINT}`);
  const kind: OfficeKind = hasWorkbook ? 'xlsx' : 'docx';
  if (ext !== kind) throw reject(`«${filename}»: su contenido es de ${kind === 'xlsx' ? 'Excel' : 'Word'} pero su extensión no es .${kind}. Renómbralo o vuelve a guardarlo.`);

  for (const e of entries) {
    if (DANGEROUS_PART.some((re) => re.test(e.name))) {
      throw reject(`«${filename}» contiene macros, objetos incrustados, conexiones de datos, programas o archivos comprimidos, y no se acepta. ${FIX_HINT}`);
    }
  }

  const budget = { left: OFFICE_LIMITS.maxPartsBudgetBytes };

  // Tipos de contenido: ninguno peligroso (vengan en Default o en Override) y la parte principal declarada como libro/documento NORMAL.
  const typeTags = parseXmlTags(readPart(buf, types, budget));
  for (const t of typeTags) {
    if ((t.name === 'Default' || t.name === 'Override') && DANGEROUS_CONTENT_TYPE.test(t.attrs.ContentType ?? '')) {
      throw reject(`«${filename}» está habilitado para macros, es una plantilla o declara objetos incrustados, y no se acepta. ${FIX_HINT}`);
    }
  }

  // La parte principal se resuelve COMO LO HACE OFFICE: por la relación `officeDocument` de `_rels/.rels`.
  const rootRels = byName.get('_rels/.rels');
  if (!rootRels) throw reject(`«${filename}» no es un Excel (.xlsx) ni un Word (.docx) válido. ${FIX_HINT}`);
  const mains = parseXmlTags(readPart(buf, rootRels, budget)).filter((t) => t.name === 'Relationship' && (t.attrs.Type ?? '').split('/').pop() === 'officeDocument');
  if (mains.length !== 1 || mains[0].attrs.TargetMode === 'External') throw reject(`«${filename}» no es un Excel (.xlsx) ni un Word (.docx) válido. ${FIX_HINT}`);
  const target = (mains[0].attrs.Target ?? '').replace(/^\//, '');
  if (target.toLowerCase() !== MAIN_PART[kind].part) throw reject(`«${filename}» no es un Excel (.xlsx) ni un Word (.docx) válido. ${FIX_HINT}`);
  const overrides = typeTags.filter((t) => t.name === 'Override' && (t.attrs.PartName ?? '').replace(/^\//, '').toLowerCase() === MAIN_PART[kind].part);
  if (overrides.length !== 1 || overrides[0].attrs.ContentType !== MAIN_PART[kind].type) {
    throw reject(`«${filename}» está habilitado para macros o es una plantilla, y no se acepta. ${FIX_HINT}`);
  }

  // Relaciones de TODO el paquete.
  const relsFiles = entries.filter((e) => /\.rels$/i.test(e.name));
  if (relsFiles.length > OFFICE_LIMITS.maxRelsFiles) throw reject(`El archivo tiene demasiados componentes de relaciones. ${FIX_HINT}`);
  for (const e of relsFiles) {
    for (const t of parseXmlTags(readPart(buf, e, budget))) {
      if (t.name !== 'Relationship') continue;
      const type = (t.attrs.Type ?? '').split('/').pop() ?? '';
      const external = t.attrs.TargetMode === 'External';
      if (BAD_REL_TYPES.has(type) || (type === 'externalLinkPath' && !external)) {
        throw reject(
          type === 'attachedTemplate'
            ? `«${filename}» tiene una plantilla adjunta y no se acepta. En Word quita la plantilla (Desarrollador → Plantilla del documento) o copia el contenido a un documento nuevo en blanco, guárdalo como .docx y vuelve a subirlo.`
            : `«${filename}» incluye ${type === 'aFChunk' ? 'otro documento incrustado' : 'macros, objetos, plantillas, conexiones o programas'} (${type}) y no se acepta. ${FIX_HINT}`,
        );
      }
      if (external) {
        const target = (t.attrs.Target ?? '').trim();
        // Enlaces: web, correo o archivo local/relativo. Vínculos a otros libros: solo a archivos locales/relativos. Cualquier otra cosa externa (imágenes, objetos…) no.
        const ok = type === 'hyperlink' ? /^(https?:|mailto:)/i.test(target) || isLocalTarget(target) : type === 'externalLinkPath' ? isLocalTarget(target) : false;
        if (!ok) {
          throw reject(
            type === 'externalLinkPath'
              ? `«${filename}» tiene vínculos a otros libros en la red o en internet y no se acepta. En Excel: Datos → Editar vínculos → Romper vínculo, guarda y vuelve a subirlo.`
              : `«${filename}» enlaza con un recurso externo (${type || 'desconocido'}) y no se acepta: solo se permiten enlaces http, https, mailto o a archivos locales. ${FIX_HINT}`,
          );
        }
      }
    }
  }
  for (const e of entries) {
    if (/^xl\/externalLinks\/[^/]+\.xml$/i.test(e.name) && /<(?:[A-Za-z0-9]+:)?(ddeLink|oleLink)\b/i.test(readPart(buf, e, budget))) {
      throw reject(`«${filename}» tiene vínculos DDE u OLE a otras aplicaciones y no se acepta. ${FIX_HINT}`);
    }
  }

  // Todo lo demás: cada entrada, en flujo, mide y suma exactamente lo que declara (ninguna bomba con tamaños falsos para quien lo abra).
  for (const e of entries) await verifyEntryStream(buf, e);

  return { kind, entries: entries.length };
}
