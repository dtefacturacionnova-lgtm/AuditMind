/* eslint-disable @typescript-eslint/no-explicit-any */
import { ConflictException, GoneException, NotFoundException, UnauthorizedException, UnprocessableEntityException } from '@nestjs/common';
import JSZip from 'jszip';
import { PbcFilesService, assertFileLimits, downloadName, pbcFolder } from './pbc-files.service';
import { OFFICE_MIME } from './office-file.util';
import { PbcService } from './pbc.service';
import { PBC_ITEM_FILE_LIMITS, PBC_PACKAGE_FILE_LIMITS, PBC_STALE_PENDING_FILE_TTL_MS, MB } from './pbc-limits';
import { INFO, makePortalKit } from './testing/pbc-portal-kit';

/**
 * Archivos del portal PBC (docs/requerimientos-f2-diseno.md §8, paso P6). Sin base real ni Storage: la base falsa en memoria del kit (que serializa las
 * transacciones como el candado de fila y las deshace si algo lanza) y un Storage falso; la cadena de defensa (tipo real, antivirus, copia limpia) ya tiene su
 * propio spec en signatures/ y aquí se simula con `acceptStandalone`. La concurrencia real contra Postgres: pbc-portal-items.integration.spec.ts.
 *
 * Cambios respecto de F0: `accept` recibe el ítem (o null = conversación general), los topes son por ítem y por paquete (antes 20/100 MB por solicitud),
 * la fila lleva `itemId` y `round`, `markSubmitted` pasó a `deliverItem`, `removePending` exige quién lo quita y registra evento, y la limpieza tiene dos plazos.
 */
const DAY = 24 * 3600 * 1000;

function build(over: { pkg?: Record<string, any>; items?: Array<Record<string, any>> } = {}) {
  const k = makePortalKit();
  const open = k.openPackage(over.pkg ?? {}, over.items ?? [{ id: 'it1', title: 'Estados de cuenta' }]);
  const item = open.items[0] ?? null;
  /** Sube a un ítem (por defecto el primero) o, con `null`, a la conversación general. */
  const upload = (name = 'estados.pdf', bytes = 1000, target: { id: string } | null | undefined = item) =>
    k.files.accept(open.pkg, target ?? null, open.session.id, { originalname: name, buffer: Buffer.alloc(bytes, 1) }, INFO);
  const filesOf = () => k.db.pbcFile.filter((f) => f.requestId === open.id);
  return { ...k, open, item, upload, filesOf };
}

describe('PbcFilesService.accept', () => {
  it('guarda el archivo con la cadena de defensa de la firma: carpeta propia del paquete, huellas, quién y desde dónde; el auditado solo ve nombre, tamaño, estado y a qué requerimiento pertenece', async () => {
    const h = build();
    const row = await h.upload('Estados de cuenta.pdf', 2048);
    expect(h.attachments.acceptStandalone).toHaveBeenCalledWith(expect.objectContaining({ originalname: 'Estados de cuenta.pdf' }), `pbc-requests/aud1/${h.open.id}`);
    expect(h.filesOf()).toHaveLength(1);
    expect(h.filesOf()[0]).toMatchObject({
      requestId: h.open.id, itemId: 'it1', round: 0, originalName: 'Estados de cuenta.pdf', detectedType: 'pdf', sizeBytes: 2048, scanStatus: 'CLEAN', submitted: false, messageId: null,
      originalSha256: 'o'.repeat(64), safeSha256: 's'.repeat(64), uploadedByEmail: 'c@cliente.com', ip: INFO.ip, userAgent: INFO.userAgent,
    });
    expect(Object.keys(row).sort()).toEqual(['createdAt', 'id', 'itemId', 'messageId', 'originalName', 'round', 'sizeBytes', 'submitted']); // sin rutas ni huellas
    expect(JSON.stringify(row)).not.toContain('quarantine');
  });

  it('la ruta en Storage NO lleva el id del ítem (la fila es la autoridad) y deja un evento FILE_UPLOADED con quién, desde dónde y la huella del original', async () => {
    const h = build();
    await h.upload('a.pdf', 100);
    expect(h.filesOf()[0].safePath).toBe(`pbc-requests/aud1/${h.open.id}/${h.filesOf()[0].id}.pdf`);
    expect(h.filesOf()[0].safePath).not.toContain('it1');
    const [ev] = h.eventsOf(h.open.id);
    expect(ev).toMatchObject({
      seq: 1, itemId: 'it1', type: 'FILE_UPLOADED', actorKind: 'CLIENT', actorEmail: 'c@cliente.com', ip: INFO.ip, userAgent: INFO.userAgent,
      detail: { fileId: h.filesOf()[0].id, name: 'a.pdf', sizeBytes: 100, round: 0, originalSha256: 'o'.repeat(64) },
    });
  });

  it('un adjunto de la conversación general (sin ítem) queda con itemId null', async () => {
    const h = build();
    const row = await h.upload('general.pdf', 100, null);
    expect(row.itemId).toBeNull();
    expect(h.eventsOf(h.open.id)[0].itemId).toBeNull();
  });

  it('la ronda de entrega es la cantidad de rechazos del ítem al registrarse (lo nuevo tras un rechazo es la ronda siguiente)', async () => {
    const h = build({ items: [{ id: 'it1', status: 'REJECTED', rejectionCount: 2 }] });
    const row = await h.upload();
    expect(row.round).toBe(2);
  });

  it('lo que la cadena de defensa rechaza (tipo, antivirus, daño) no queda registrado', async () => {
    const h = build();
    h.attachments.acceptStandalone.mockRejectedValueOnce(new UnprocessableEntityException('El archivo fue rechazado por el antivirus.'));
    await expect(h.upload('virus.pdf')).rejects.toThrow(/antivirus/);
    expect(h.filesOf()).toHaveLength(0);
    expect(h.eventsOf(h.open.id)).toHaveLength(0);
  });

  it('con la sesión revocada, vencida o de otro paquete el archivo se descarta (base y Storage) y no se registra ni deja evento', async () => {
    const cases: Array<(h: ReturnType<typeof build>) => void> = [
      (h) => { h.open.session.revokedAt = new Date(); },
      (h) => { h.open.session.expiresAt = new Date(Date.now() - 1000); },
      (h) => { h.open.session.requestId = 'otro-paquete'; },
      (h) => { h.db.pbcPortalSession.length = 0; },
    ];
    for (const breakIt of cases) {
      const h = build();
      breakIt(h);
      await expect(h.upload()).rejects.toBeInstanceOf(UnauthorizedException);
      expect(h.filesOf()).toHaveLength(0);
      expect(h.eventsOf(h.open.id)).toHaveLength(0);
      expect(h.removed).toHaveLength(2); // original en cuarentena y copia limpia
      expect(h.stored.size).toBe(0);
    }
  });

  it('si Storage falla al limpiar, el error que se ve es el original (sesión inválida), no el de Storage; y quitar un pendiente sigue funcionando', async () => {
    const h = build();
    h.open.session.revokedAt = new Date();
    h.storage.remove.mockRejectedValue(new Error('Storage caído'));
    await expect(h.upload()).rejects.toBeInstanceOf(UnauthorizedException);
    const ok = build();
    await ok.upload();
    ok.storage.remove.mockRejectedValue(new Error('Storage caído'));
    expect(await ok.files.removePending(ok.open.id, ok.filesOf()[0].id, { kind: 'CLIENT' })).toBe(true); // la fila ya se fue; el archivo huérfano queda en el registro del servidor
  });

  it('un paquete aceptado, o con el enlace vencido, ya no recibe archivos y no deja nada en Storage', async () => {
    const accepted = build({ pkg: { status: 'ACCEPTED' }, items: [{ id: 'it1', status: 'ACCEPTED' }] });
    await expect(accepted.upload()).rejects.toBeInstanceOf(ConflictException);
    expect(accepted.stored.size).toBe(0);
    const expired = build({ pkg: { portalTokenExpiresAt: new Date(Date.now() - 1000) } });
    await expect(expired.upload()).rejects.toBeInstanceOf(GoneException);
    expect(expired.stored.size).toBe(0);
  });

  it('el ítem se carga con { id, packageId }: el de OTRO paquete es 404, no se registra nada y se limpia Storage', async () => {
    const h = build();
    const other = h.openPackage({}, [{ id: 'ajeno', title: 'De otro paquete' }]);
    await expect(h.upload('a.pdf', 100, { id: 'ajeno' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.upload('a.pdf', 100, { id: 'no-existe' })).rejects.toBeInstanceOf(NotFoundException);
    expect(h.db.pbcFile).toHaveLength(0);
    expect(h.stored.size).toBe(0);
    expect(other.items).toHaveLength(1);
  });

  it('un ítem ACEPTADO o «no aplica» ya no recibe archivos (409, se vuelve a comprobar bajo el candado); uno entregado sí (agregar a la entrega)', async () => {
    for (const status of ['ACCEPTED', 'NOT_APPLICABLE']) {
      const h = build({ items: [{ id: 'it1', status }, { id: 'it2', status: 'PENDING' }] });
      await expect(h.upload()).rejects.toBeInstanceOf(ConflictException);
      expect(h.filesOf()).toHaveLength(0);
      expect(h.stored.size).toBe(0);
      await expect(h.upload('b.pdf', 100, { id: 'it2' })).resolves.toMatchObject({ itemId: 'it2' }); // el otro ítem sigue abierto
    }
    const submitted = build({ items: [{ id: 'it1', status: 'SUBMITTED' }] });
    await expect(submitted.upload()).resolves.toMatchObject({ itemId: 'it1' });
  });

  it('una subida rechazada por el candado deja el paquete como estaba (la transacción se deshace: ni fila ni evento ni número de bitácora)', async () => {
    const h = build();
    await h.upload('a.pdf', 100);
    const before = h.db.pbcRequest.find((p) => p.id === h.open.id)!.eventSeq;
    h.open.session.revokedAt = new Date();
    await expect(h.upload('b.pdf', 100)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(h.db.pbcRequest.find((p) => p.id === h.open.id)!.eventSeq).toBe(before);
    expect(h.filesOf()).toHaveLength(1);
  });
});

describe('PbcFilesService · topes por ítem y por paquete', () => {
  const seedFiles = (h: ReturnType<typeof build>, n: number, itemId: string | null, size = 10, extra: Record<string, any> = {}) => {
    for (let i = 0; i < n; i++) h.db.pbcFile.push({ id: `${itemId ?? 'gen'}-x${i}-${h.db.pbcFile.length}`, requestId: h.open.id, itemId, sizeBytes: size, createdAt: new Date(), submitted: false, messageId: null, round: 0, ...extra });
  };

  it(`tope de ${PBC_ITEM_FILE_LIMITS.maxFiles} archivos por ítem: el siguiente se rechaza ANTES de gastar antivirus ni Storage`, async () => {
    const h = build();
    for (let i = 0; i < PBC_ITEM_FILE_LIMITS.maxFiles; i++) await h.upload(`a${i}.pdf`, 100);
    h.attachments.acceptStandalone.mockClear();
    await expect(h.upload('de-mas.pdf')).rejects.toThrow(/Máximo 20 archivos por requerimiento/);
    expect(h.attachments.acceptStandalone).not.toHaveBeenCalled();
    expect(h.filesOf()).toHaveLength(20);
  });

  it('tope de 100 MB por ítem (sumando todas las rondas)', async () => {
    const h = build();
    seedFiles(h, 9, 'it1', 10 * MB, { submitted: true, round: 0 }); // entregados en una ronda anterior: también cuentan
    await h.upload('cabe.pdf', 9 * MB); // 99 MB en total
    await expect(h.upload('no-cabe.pdf', 2 * MB)).rejects.toThrow(/100 MB por requerimiento/);
  });

  it('el tope de un ítem NO afecta a los demás ítems ni a la conversación general', async () => {
    const h = build({ items: [{ id: 'it1' }, { id: 'it2' }] });
    seedFiles(h, PBC_ITEM_FILE_LIMITS.maxFiles, 'it1');
    await expect(h.upload('a.pdf', 10, { id: 'it1' })).rejects.toThrow(/Máximo 20 archivos/);
    await expect(h.upload('b.pdf', 10, { id: 'it2' })).resolves.toMatchObject({ itemId: 'it2' });
    await expect(h.upload('c.pdf', 10, null)).resolves.toMatchObject({ itemId: null });
  });

  it('la conversación general tiene su propio cupo (20 archivos / 100 MB): no es una puerta para llenar el almacenamiento', async () => {
    const h = build();
    seedFiles(h, 20, null);
    await expect(h.upload('g.pdf', 10, null)).rejects.toThrow(/Máximo 20 archivos en la conversación general/);
    const h2 = build();
    seedFiles(h2, 9, null, 10 * MB);
    await expect(h2.upload('g.pdf', 11 * MB, null)).rejects.toThrow(/100 MB en la conversación general/);
  });

  it(`tope por paquete: ${PBC_PACKAGE_FILE_LIMITS.maxFiles} archivos y 500 MB entre todos los ítems y la conversación general`, async () => {
    const h = build({ items: [{ id: 'z' }] });
    for (let g = 0; g < 30; g++) seedFiles(h, 20, `i${g}`); // 600 archivos repartidos: ningún ítem llega a su tope
    await expect(h.upload('de-mas.pdf', 10, { id: 'z' })).rejects.toThrow(/Máximo 600 archivos por paquete/);

    const big = build({ items: [{ id: 'z' }] });
    for (let g = 0; g < 5; g++) seedFiles(big, 10, `j${g}`, 10 * MB); // 5 ítems con 100 MB cada uno = 500 MB
    await expect(big.upload('uno-mas.pdf', 1 * MB, { id: 'z' })).rejects.toThrow(/500 MB por paquete/);
  });

  it('assertFileLimits: cada tope por separado y el mensaje dice cuál', () => {
    const n = (count: number, itemId: string | null, sizeBytes = 1) => Array.from({ length: count }, () => ({ sizeBytes, itemId }));
    expect(() => assertFileLimits(n(19, 'a'), 'a', 1)).not.toThrow();
    expect(() => assertFileLimits(n(20, 'a'), 'a', 1)).toThrow(/Máximo 20 archivos por requerimiento/);
    expect(() => assertFileLimits(n(20, 'a'), 'b', 1)).not.toThrow();
    expect(() => assertFileLimits(n(1, 'a', 100 * MB), 'a', 1)).toThrow(/100 MB por requerimiento/);
    expect(() => assertFileLimits([...n(1, 'a', 100 * MB), ...n(1, 'b', 100 * MB), ...n(1, 'c', 100 * MB), ...n(1, 'd', 100 * MB), ...n(1, 'e', 100 * MB)], 'f', 1)).toThrow(/500 MB por paquete/);
    expect(() => assertFileLimits(n(20, null), null, 1)).toThrow(/conversación general/);
  });

  it('el tope se vuelve a comprobar BAJO EL CANDADO: una subida que ocupó el último lugar entre la revisión y el registro gana, la otra no deja archivos', async () => {
    const h = build();
    seedFiles(h, PBC_ITEM_FILE_LIMITS.maxFiles - 1, 'it1');
    // Entre la primera revisión y el registro, otra subida ocupó el último lugar.
    h.attachments.acceptStandalone.mockImplementationOnce(async (file: any, folder: string) => {
      seedFiles(h, 1, 'it1');
      return { id: 'f9', name: file.originalname, sizeBytes: 10, originalSha256: 'o', safePath: `${folder}/f9.pdf`, safeSha256: 's', quarantinePath: `${folder}/quarantine/f9.pdf`, detectedType: 'pdf' };
    });
    await expect(h.upload('tarde.pdf', 10)).rejects.toThrow(/Máximo 20 archivos/);
    expect(h.filesOf().find((f) => f.id === 'f9')).toBeUndefined();
    expect(h.removed).toEqual([`pbc-requests/aud1/${h.open.id}/quarantine/f9.pdf`, `pbc-requests/aud1/${h.open.id}/f9.pdf`]);
  });

  it('25 subidas en PARALELO a un ítem con tope 20 → exactamente 20 filas, 20 eventos con seq 1..20 y los 5 archivos que no cupieron se borran de Storage', async () => {
    const h = build();
    const results = await Promise.allSettled(Array.from({ length: 25 }, (_, i) => h.upload(`p${i}.pdf`, 100)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(20);
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(rejected).toHaveLength(5);
    expect(rejected.every((r) => r.reason instanceof UnprocessableEntityException && /Máximo 20 archivos/.test(r.reason.message))).toBe(true);
    expect(h.filesOf()).toHaveLength(20);
    expect(h.eventsOf(h.open.id).map((e) => e.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(h.removed).toHaveLength(10); // 5 archivos × (original en cuarentena + copia limpia)
    expect(h.stored.size).toBe(40); // los 20 que sí se registraron conservan sus dos objetos
  });
});

const XLSX_MAIN = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
async function xlsx(extra: Record<string, string> = {}): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<Types xmlns="x"><Override PartName="/xl/workbook.xml" ContentType="${XLSX_MAIN}"/></Types>`);
  zip.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  zip.file('xl/workbook.xml', '<workbook/>');
  for (const [n, d] of Object.entries(extra)) zip.file(n, d);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

describe('PbcFilesService · Excel y Word', () => {
  it('un Excel normal se revisa, pasa el antivirus y se guarda TAL CUAL en un solo objeto (sin reconstruir): el entregable es el original', async () => {
    const h = build();
    const buf = await xlsx();
    const row = await h.files.accept(h.open.pkg, h.item, h.open.session.id, { originalname: 'Balance 2026.xlsx', buffer: buf }, INFO);
    expect(h.attachments.acceptStandalone).not.toHaveBeenCalled(); // no pasa por la cadena de PDF/imágenes
    expect(h.clam.scan).toHaveBeenCalledWith(buf);
    expect(h.storage.upload).toHaveBeenCalledTimes(1);
    const [path, data, mime] = h.storage.upload.mock.calls[0];
    expect(path).toMatch(new RegExp(`^pbc-requests/aud1/${h.open.id}/[0-9a-f-]{36}\\.xlsx$`));
    expect(Buffer.compare(data, buf)).toBe(0); // los mismos bytes
    expect(mime).toBe(OFFICE_MIME.xlsx);
    expect(h.filesOf()[0]).toMatchObject({ detectedType: 'xlsx', originalName: 'Balance 2026.xlsx', sizeBytes: buf.length, safePath: path, quarantinePath: path, scanStatus: 'CLEAN', itemId: 'it1' });
    expect(h.filesOf()[0].originalSha256).toBe(h.filesOf()[0].safeSha256);
    expect(Object.keys(row)).not.toContain('safePath');
  });

  it('con macros, objetos incrustados, extensión que no coincide o formato antiguo se rechaza ANTES del antivirus y sin tocar Storage', async () => {
    const cases: Array<[string, () => Promise<Buffer> | Buffer, RegExp]> = [
      ['libro.xlsx', () => xlsx({ 'xl/vbaProject.bin': 'x' }), /macros, objetos incrustados/],
      ['libro.xlsx', () => xlsx({ 'xl/embeddings/o.bin': 'x' }), /macros, objetos incrustados/],
      ['libro.docx', () => xlsx(), /contenido es de Excel pero su extensión no es \.xlsx/],
      ['viejo.xls', () => Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(100)]), /formato antiguo/],
      ['macros.xlsm', () => xlsx(), /macros o plantillas/],
      ['falso.xlsx', () => Buffer.from('esto no es un zip'), /no es un Excel/],
    ];
    for (const [name, make, re] of cases) {
      const h = build();
      await expect(h.files.accept(h.open.pkg, h.item, h.open.session.id, { originalname: name, buffer: await make() }, INFO)).rejects.toThrow(re);
      expect(h.clam.scan).not.toHaveBeenCalled();
      expect(h.storage.upload).not.toHaveBeenCalled();
      expect(h.filesOf()).toHaveLength(0);
    }
  });

  it('antivirus: infectado se rechaza y NO se guarda; si el antivirus falla se rechaza (falla cerrado, 503)', async () => {
    const h = build();
    h.clam.scan.mockResolvedValueOnce({ status: 'INFECTED', signature: 'Eicar' });
    await expect(h.files.accept(h.open.pkg, h.item, h.open.session.id, { originalname: 'a.xlsx', buffer: await xlsx() }, INFO)).rejects.toThrow(/antivirus/);
    h.clam.scan.mockResolvedValueOnce({ status: 'ERROR', error: 'caído' });
    await expect(h.files.accept(h.open.pkg, h.item, h.open.session.id, { originalname: 'a.xlsx', buffer: await xlsx() }, INFO)).rejects.toMatchObject({ status: 503 });
    expect(h.storage.upload).not.toHaveBeenCalled();
    expect(h.filesOf()).toHaveLength(0);
  });

  it('si luego la sesión ya no vale, el Excel guardado se borra de Storage (una sola ruta, sin duplicados) y no queda fila', async () => {
    const h = build();
    h.open.session.revokedAt = new Date();
    await expect(h.files.accept(h.open.pkg, h.item, h.open.session.id, { originalname: 'a.xlsx', buffer: await xlsx() }, INFO)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(h.filesOf()).toHaveLength(0);
    expect(h.removed).toHaveLength(1); // original y entregable son el mismo objeto: se borra una vez
    expect(h.stored.size).toBe(0);
  });

  it('la descarga de un Excel o Word entrega el archivo con su extensión y su tipo; la de un PDF/imagen, la copia limpia .pdf', async () => {
    const h = build();
    const office = await h.files.readSafeCopy({ id: 'f1', safePath: 'p/f1.xlsx', originalName: 'Balance 2026.xlsx', detectedType: 'xlsx' });
    expect(office).toMatchObject({ name: 'Balance 2026.xlsx', contentType: OFFICE_MIME.xlsx });
    const doc = await h.files.readSafeCopy({ id: 'f2', safePath: 'p/f2.docx', originalName: 'Carta.docx', detectedType: 'docx' });
    expect(doc).toMatchObject({ name: 'Carta.docx', contentType: OFFICE_MIME.docx });
    const pdf = await h.files.readSafeCopy({ id: 'f3', safePath: 'p/f3.pdf', originalName: 'foto.png', detectedType: 'png' });
    expect(pdf).toMatchObject({ name: 'foto.pdf', contentType: 'application/pdf' });
    const legacy = await h.files.readSafeCopy({ id: 'f4', safePath: 'p/f4.pdf', originalName: 'estados.pdf' }); // sin tipo: se trata como PDF
    expect(legacy.contentType).toBe('application/pdf');
  });

  it('los topes de cantidad y tamaño también cuentan los Excel y Word', async () => {
    const h = build();
    for (let i = 0; i < PBC_ITEM_FILE_LIMITS.maxFiles; i++) h.db.pbcFile.push({ id: `x${i}`, requestId: h.open.id, itemId: 'it1', sizeBytes: 10, createdAt: new Date() });
    await expect(h.files.accept(h.open.pkg, h.item, h.open.session.id, { originalname: 'a.xlsx', buffer: await xlsx() }, INFO)).rejects.toThrow(/Máximo 20 archivos/);
    expect(h.clam.scan).not.toHaveBeenCalled();
  });
});

describe('PbcFilesService · pendientes, mensajes y entrega', () => {
  it('quitar: solo un archivo pendiente de ESE paquete; el ya adjunto a un mensaje o a la entrega no se puede quitar; deja un evento FILE_REMOVED con quién lo quitó', async () => {
    const h = build();
    await h.upload('a.pdf'); await h.upload('b.pdf'); await h.upload('c.pdf');
    const [a, b, c] = h.filesOf();
    b.messageId = 'm1'; c.submitted = true;
    const actor = { kind: 'CLIENT' as const, email: 'c@cliente.com', ip: INFO.ip, userAgent: INFO.userAgent };
    expect(await h.files.removePending(h.open.id, a.id, actor)).toBe(true);
    expect(h.removed).toEqual([a.quarantinePath, a.safePath]);
    expect(await h.files.removePending(h.open.id, b.id, actor)).toBe(false);
    expect(await h.files.removePending(h.open.id, c.id, actor)).toBe(false);
    const other = h.openPackage({}, [{ id: 'oi' }]);
    expect(await h.files.removePending(other.id, b.id, actor)).toBe(false); // de otro paquete
    expect(h.filesOf().map((f) => f.id)).toEqual([b.id, c.id]);
    const removedEvents = h.eventsOf(h.open.id).filter((e) => e.type === 'FILE_REMOVED');
    expect(removedEvents).toHaveLength(1);
    expect(removedEvents[0]).toMatchObject({ itemId: 'it1', actorKind: 'CLIENT', actorEmail: 'c@cliente.com', detail: { fileId: a.id, name: 'a.pdf', reason: 'CLIENT' } });
  });

  it('adjuntar al mensaje: solo lo pendiente del ámbito pedido; un id ajeno, de otro ítem, repetido en otro mensaje o inexistente se rechaza y no adjunta nada a medias', async () => {
    const h = build({ items: [{ id: 'it1' }, { id: 'it2' }] });
    for (const [name, target] of [['a', 'it1'], ['b', 'it1'], ['g', null], ['g2', null], ['x', 'it2']] as const) await h.upload(`${name}.pdf`, 10, target ? { id: target } : null);
    const id = (name: string) => h.filesOf().find((f) => f.originalName === `${name}.pdf`)!.id;
    const msg = (name: string) => h.filesOf().find((f) => f.originalName === `${name}.pdf`)!.messageId;
    // como en producción: dentro de la transacción, que se deshace si algo lanza (por eso no se guardan filas: se vuelven a leer)
    const attach = (ids: string[] | undefined, messageId: string, scope?: Array<string | null>, requestId = h.open.id) =>
      h.prisma.$transaction((tx: any) => h.files.attachToMessage(tx, requestId, ids, messageId, scope));

    expect(await attach([id('a'), id('a')], 'm1', ['it1'])).toBe(1); // duplicados cuentan una vez
    expect(msg('a')).toBe('m1');
    await expect(attach([id('a')], 'm2', ['it1'])).rejects.toBeInstanceOf(UnprocessableEntityException); // ya adjunto
    await expect(attach([id('b'), 'no-existe'], 'm2', ['it1'])).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(msg('b')).toBeNull(); // no adjuntó nada a medias
    await expect(attach([id('x')], 'm2', ['it1'])).rejects.toBeInstanceOf(UnprocessableEntityException); // de otro ítem
    await expect(attach([id('g')], 'm2', ['it1'])).rejects.toBeInstanceOf(UnprocessableEntityException); // general ≠ ítem
    await expect(attach([id('b')], 'm2')).rejects.toBeInstanceOf(UnprocessableEntityException); // por defecto solo lo general
    await expect(attach([id('b')], 'm2', ['it1'], 'otro-paquete')).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(await attach([id('g')], 'm3')).toBe(1);
    expect(await attach([id('g2'), id('b')], 'm4', [null, 'it1'])).toBe(2); // paquete anterior a F2: general + su ítem único
    expect(await attach(undefined, 'm5')).toBe(0);
    expect(await attach([], 'm5')).toBe(0);
  });

  it('entregar un ítem: lo pendiente DE ESE ÍTEM forma parte de la entrega y cuelga del mensaje de notas; lo ya adjunto a un mensaje no se mueve de mensaje pero sí se entrega; el resto no se toca', async () => {
    const h = build({ items: [{ id: 'it1', rejectionCount: 1 }, { id: 'it2' }] });
    await h.upload('a.pdf', 10, { id: 'it1' }); await h.upload('b.pdf', 10, { id: 'it1' }); await h.upload('c.pdf', 10, { id: 'it1' });
    await h.upload('otro.pdf', 10, { id: 'it2' }); await h.upload('general.pdf', 10, null);
    const [a, b, c, other, general] = h.filesOf();
    a.messageId = 'm1';
    c.submitted = true; c.round = 0; // ya entregado en la ronda anterior
    const count = await h.files.pendingCount(h.prisma, h.open.id, 'it1');
    expect(count).toBe(2); // a (con mensaje, sin entregar) y b
    const delivered = await h.files.deliverItem(h.prisma, { requestId: h.open.id, itemId: 'it1', noteMessageId: 'm9', round: 1 });
    expect(delivered).toBe(2);
    expect([a.messageId, a.submitted, a.round]).toEqual(['m1', true, 1]);
    expect([b.messageId, b.submitted, b.round]).toEqual(['m9', true, 1]);
    expect([c.messageId, c.submitted, c.round]).toEqual([null, true, 0]); // lo ya entregado conserva su ronda
    expect([other.messageId, other.submitted]).toEqual([null, false]);
    expect([general.messageId, general.submitted]).toEqual([null, false]);
    // sin notas: quedan como entrega sin mensaje
    const h2 = build(); await h2.upload('a.pdf');
    await h2.files.deliverItem(h2.prisma, { requestId: h2.open.id, itemId: 'it1', noteMessageId: null, round: 0 });
    expect([h2.filesOf()[0].messageId, h2.filesOf()[0].submitted]).toEqual([null, true]);
  });
});

describe('PbcFilesService · descarga y limpieza', () => {
  it('la descarga entrega la COPIA LIMPIA con extensión .pdf, nunca el original en cuarentena', async () => {
    const h = build();
    await h.upload('Libro de ventas.xlsx.pdf');
    const f = h.filesOf()[0];
    const out = await h.files.readSafeCopy(f);
    expect(h.storage.download).toHaveBeenCalledWith(f.safePath);
    expect(h.storage.download).not.toHaveBeenCalledWith(f.quarantinePath);
    expect(out.name).toBe('Libro de ventas.xlsx.pdf');
    expect(out.data.toString()).toContain('%PDF-');
  });

  it('un fallo de Storage al leer se responde 404 con mensaje útil, sin filtrar la ruta', async () => {
    const h = build();
    await h.upload();
    h.storage.download.mockRejectedValueOnce(new Error('Object not found: pbc-requests/aud1/p1/f1.pdf'));
    const err: any = await h.files.readSafeCopy(h.filesOf()[0]).catch((e) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect(err.message).not.toContain('pbc-requests');
  });

  it('downloadName y pbcFolder', () => {
    expect(downloadName('estados.png')).toBe('estados.pdf');
    expect(downloadName('Balance.xlsx', 'xlsx')).toBe('Balance.xlsx');
    expect(downloadName('Carta.DOCX', 'docx')).toBe('Carta.docx');
    expect(downloadName('Balance.xlsx', 'png')).toBe('Balance.pdf');
    expect(downloadName('estados')).toBe('estados.pdf');
    expect(downloadName('.pdf')).toBe('archivo.pdf');
    expect(pbcFolder({ id: 'p1', auditId: 'aud1' })).toBe('pbc-requests/aud1/p1');
  });

  const old = (ms: number) => new Date(Date.now() - ms - 60_000);

  it('limpieza con DOS cortes: la conversación general a las 24 h y un requerimiento a los 7 días; no toca lo enviado, lo adjunto a un mensaje ni lo reciente', async () => {
    const h = build();
    expect(PBC_STALE_PENDING_FILE_TTL_MS).toEqual({ general: DAY, item: 7 * DAY });
    await h.upload('general-vieja.pdf', 10, null); await h.upload('general-reciente.pdf', 10, null);
    await h.upload('item-2-dias.pdf'); await h.upload('item-8-dias.pdf'); await h.upload('item-adjunta.pdf'); await h.upload('item-entregada.pdf'); await h.upload('item-reciente.pdf');
    const byName = (n: string) => h.filesOf().find((f) => f.originalName === n)!;
    byName('general-vieja.pdf').createdAt = old(DAY);
    byName('item-2-dias.pdf').createdAt = old(2 * DAY); // un ítem tiene 7 días de plazo, no 24 h
    byName('item-8-dias.pdf').createdAt = old(7 * DAY);
    byName('item-adjunta.pdf').createdAt = old(8 * DAY); byName('item-adjunta.pdf').messageId = 'm1';
    byName('item-entregada.pdf').createdAt = old(8 * DAY); byName('item-entregada.pdf').submitted = true;
    const goneIds = [byName('general-vieja.pdf'), byName('item-8-dias.pdf')];
    const goneEvents = goneIds.map((f) => ({ id: f.id, itemId: f.itemId, quarantinePath: f.quarantinePath, safePath: f.safePath }));

    expect(await h.files.purgeStalePending()).toBe(2);
    expect(h.filesOf().map((f) => f.originalName).sort()).toEqual(['general-reciente.pdf', 'item-2-dias.pdf', 'item-adjunta.pdf', 'item-entregada.pdf', 'item-reciente.pdf']);
    expect(h.removed.sort()).toEqual(goneEvents.flatMap((f) => [f.quarantinePath, f.safePath]).sort());
    const purge = h.eventsOf(h.open.id).filter((e) => e.type === 'FILE_REMOVED');
    expect(purge).toHaveLength(2);
    expect(purge.every((e) => e.actorKind === 'SYSTEM' && e.detail.reason === 'STALE')).toBe(true);
    expect(purge.map((e) => e.detail.fileId).sort()).toEqual(goneEvents.map((f) => f.id).sort());
  });

  it('la limpieza recorre varios paquetes; un fallo en uno se registra y no detiene a los demás', async () => {
    const a = build();
    const b = a.openPackage({}, [{ id: 'ib' }]);
    await a.upload('de-a.pdf', 10, null);
    await a.files.accept(b.pkg, null, b.session.id, a.pdf('de-b.pdf', 10), INFO);
    a.db.pbcFile.forEach((f) => { f.createdAt = old(2 * DAY); });
    a.db.pbcRequest = a.db.pbcRequest.filter((p) => p.id !== a.open.id); // el paquete A ya no existe (su candado falla)
    expect(await a.files.purgeStalePending()).toBe(1);
    expect(a.db.pbcFile.map((f) => f.originalName)).toEqual(['de-a.pdf']);
  });

  it('si un archivo se adjunta entre listar y borrar, sigue en la base y NO se borra de Storage (se vuelve a mirar bajo el candado)', async () => {
    const h = build();
    await h.upload('vieja.pdf', 10, null);
    const f = h.filesOf()[0];
    f.createdAt = old(2 * DAY);
    const realFindMany = h.prisma.pbcFile.findMany;
    let calls = 0;
    h.prisma.pbcFile.findMany = async (args: any) => { const r = await realFindMany(args); if (++calls === 1) f.messageId = 'm1'; return r; }; // el auditado lo envía justo después de listar
    expect(await h.files.purgeStalePending()).toBe(0);
    expect(h.filesOf()).toHaveLength(1);
    expect(h.removed).toHaveLength(0);
    expect(h.eventsOf(h.open.id).filter((e) => e.type === 'FILE_REMOVED')).toHaveLength(0);
  });
});

describe('PbcService.downloadFile: solo el equipo de la organización dueña, con la auditoría visible', () => {
  const user = { id: 'u1', organizationId: 'org1', email: 'a@x.com', name: 'Aud', role: 'AUDITOR' } as any;
  const make = (audit: any = { id: 'aud1', isInvestigationMode: false, team: [] }) => {
    const file = { id: 'f1', requestId: 'p1', safePath: 'pbc-requests/aud1/p1/f1.pdf', originalName: 'a.png', request: { organizationId: 'org1' } };
    const prisma: any = {
      pbcFile: { findFirst: async ({ where }: any) => (where.id === 'f1' && where.request.organizationId === file.request.organizationId ? file : null) },
      pbcRequest: { findFirst: async ({ where }: any) => (where.id === 'p1' && where.organizationId === 'org1' ? { id: 'p1', auditId: 'aud1' } : null) },
      audit: { findFirst: async ({ where }: any) => (where.id === 'aud1' && where.organizationId === 'org1' ? audit : null) },
    };
    const files: any = { readSafeCopy: jest.fn(async (f: any) => ({ name: downloadName(f.originalName), data: Buffer.from('%PDF-') })) };
    return { svc: new PbcService(prisma, { get: () => '' } as any, {} as any, files, { notifyClient: jest.fn(), notifyTeam: jest.fn(), sendInvite: jest.fn().mockResolvedValue(false) } as any, {} as any, {} as any), files };
  };

  it('entrega la copia limpia al usuario de la organización', async () => {
    const { svc, files } = make();
    const out = await svc.downloadFile('f1', user);
    expect(out.name).toBe('a.pdf');
    expect(files.readSafeCopy).toHaveBeenCalledWith(expect.objectContaining({ safePath: 'pbc-requests/aud1/p1/f1.pdf' }));
  });

  it('otra organización recibe 404 (no se revela que existe) y un id inventado también', async () => {
    const { svc, files } = make();
    await expect(svc.downloadFile('f1', { ...user, organizationId: 'org2' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.downloadFile('no-existe', user)).rejects.toBeInstanceOf(NotFoundException);
    expect(files.readSafeCopy).not.toHaveBeenCalled();
  });

  it('en una auditoría en modo investigación, quien no es del equipo no descarga', async () => {
    const { svc, files } = make({ id: 'aud1', isInvestigationMode: true, team: [{ userId: 'otro' }] });
    await expect(svc.downloadFile('f1', user)).rejects.toThrow();
    expect(files.readSafeCopy).not.toHaveBeenCalled();
  });
});
