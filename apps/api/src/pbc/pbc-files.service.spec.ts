/* eslint-disable @typescript-eslint/no-explicit-any */
import { ConflictException, GoneException, NotFoundException, UnauthorizedException, UnprocessableEntityException } from '@nestjs/common';
import JSZip from 'jszip';
import { PBC_FILE_LIMITS, PENDING_FILE_TTL_MS, PbcFilesService, downloadName, pbcFolder } from './pbc-files.service';
import { OFFICE_MIME } from './office-file.util';
import { PbcService } from './pbc.service';

/**
 * Archivos del portal PBC (docs/requerimientos-informacion-cliente-propuesta.md, fase 0). Sin base real ni Storage: BD y Storage falsos en memoria; la cadena
 * de defensa (tipo real, antivirus, copia limpia) ya tiene su propio spec en signatures/ y aquí se simula con `acceptStandalone`.
 */
const INFO = { ip: '203.0.113.7', userAgent: 'Jest' };
const MB = 1024 * 1024;

function build(over: { request?: Partial<any>; session?: Partial<any> | null } = {}) {
  const request: any = {
    id: 'p1', auditId: 'aud1', organizationId: 'org1', status: 'PENDING', requestedToEmail: 'juan@cliente.com',
    portalTokenExpiresAt: new Date(Date.now() + 86_400_000), ...over.request,
  };
  const session = over.session === null ? null : { id: 's1', requestId: 'p1', revokedAt: null, expiresAt: new Date(Date.now() + 60_000), ...over.session };
  const files: any[] = [];
  const removed: string[] = [];
  const stored = new Set<string>();
  let n = 0;
  const matches = (f: any, where: any = {}) => Object.entries(where).every(([k, v]) => {
    if (k === 'id' && v && typeof v === 'object') return (v as any).in.includes(f.id);
    if (k === 'createdAt') return f.createdAt < (v as any).lt;
    return f[k] === v;
  });
  const prisma: any = {
    files, removed,
    pbcFile: {
      findMany: async ({ where, select, take }: any = {}) => files.filter((f) => matches(f, where)).slice(0, take ?? 999).map((f) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, f[k]])) : { ...f })),
      findFirst: async ({ where }: any) => files.find((f) => matches(f, where)) ?? null,
      create: async ({ data, select }: any) => {
        const row = { createdAt: new Date(), messageId: null, ...data }; files.push(row);
        return select ? Object.fromEntries(Object.keys(select).map((k) => [k, (row as any)[k]])) : row;
      },
      deleteMany: async ({ where }: any) => { const hit = files.filter((f) => matches(f, where)); hit.forEach((f) => files.splice(files.indexOf(f), 1)); return { count: hit.length }; },
      updateMany: async ({ where, data }: any) => { const hit = files.filter((f) => matches(f, where)); hit.forEach((f) => Object.assign(f, data)); return { count: hit.length }; },
    },
    pbcRequest: { findUniqueOrThrow: async () => ({ ...request }) },
    pbcPortalSession: { findUnique: async () => (session ? { ...session } : null) },
    $queryRaw: async () => [],
    $transaction: async (cb: any) => cb(prisma),
  };
  const attachments: any = {
    acceptStandalone: jest.fn(async (file: any, folder: string) => {
      const id = `f${++n}`;
      const out = { id, name: file.originalname, sizeBytes: file.buffer.length, originalSha256: 'o'.repeat(64), safePath: `${folder}/${id}.pdf`, safeSha256: 's'.repeat(64), quarantinePath: `${folder}/quarantine/${id}.pdf`, detectedType: 'pdf' };
      stored.add(out.safePath); stored.add(out.quarantinePath);
      return out;
    }),
  };
  const clam: any = { scan: jest.fn(async () => ({ status: 'CLEAN' })) };
  const storage: any = {
    upload: jest.fn(async (path: string) => { stored.add(path); }),
    remove: jest.fn(async (paths: string[]) => { paths.filter(Boolean).forEach((p) => { removed.push(p); stored.delete(p); }); }),
    download: jest.fn(async () => Buffer.from('%PDF-1.7 copia limpia')),
  };
  const service = new PbcFilesService(prisma, attachments, storage, clam);
  const upload = (name = 'estados.pdf', bytes = 1000) => service.accept(request, 's1', { originalname: name, buffer: Buffer.alloc(bytes, 1) }, INFO);
  return { service, prisma, attachments, storage, clam, files, removed, stored, request, upload };
}

describe('PbcFilesService.accept', () => {
  it('guarda el archivo con la cadena de defensa de la firma: carpeta propia de la solicitud, huellas, quién y desde dónde; el auditado solo ve nombre, tamaño y estado', async () => {
    const h = build();
    const row = await h.upload('Estados de cuenta.pdf', 2048);
    expect(h.attachments.acceptStandalone).toHaveBeenCalledWith(expect.objectContaining({ originalname: 'Estados de cuenta.pdf' }), 'pbc-requests/aud1/p1');
    expect(h.files).toHaveLength(1);
    expect(h.files[0]).toMatchObject({
      requestId: 'p1', originalName: 'Estados de cuenta.pdf', detectedType: 'pdf', sizeBytes: 2048, scanStatus: 'CLEAN', submitted: false, messageId: null,
      originalSha256: 'o'.repeat(64), safeSha256: 's'.repeat(64), uploadedByEmail: 'juan@cliente.com', ip: INFO.ip, userAgent: INFO.userAgent,
    });
    expect(Object.keys(row).sort()).toEqual(['createdAt', 'id', 'messageId', 'originalName', 'sizeBytes', 'submitted']); // sin rutas ni huellas
    expect(JSON.stringify(row)).not.toContain('quarantine');
  });

  it('lo que la cadena de defensa rechaza (tipo, antivirus, daño) no queda registrado', async () => {
    const h = build();
    h.attachments.acceptStandalone.mockRejectedValueOnce(new UnprocessableEntityException('El archivo fue rechazado por el antivirus.'));
    await expect(h.upload('virus.pdf')).rejects.toThrow(/antivirus/);
    expect(h.files).toHaveLength(0);
  });

  it('con la sesión revocada, vencida o de otra solicitud el archivo se descarta (base y Storage) y no se registra', async () => {
    for (const session of [{ revokedAt: new Date() }, { expiresAt: new Date(Date.now() - 1000) }, { requestId: 'otra' }, null]) {
      const h = build({ session: session as any });
      await expect(h.upload()).rejects.toBeInstanceOf(UnauthorizedException);
      expect(h.files).toHaveLength(0);
      expect(h.removed).toHaveLength(2); // original en cuarentena y copia limpia
      expect(h.stored.size).toBe(0);
    }
  });

  it('si Storage falla al limpiar, el error que se ve es el original (sesión inválida), no el de Storage; y quitar un pendiente sigue funcionando', async () => {
    const h = build({ session: null });
    h.storage.remove.mockRejectedValue(new Error('Storage caído'));
    await expect(h.upload()).rejects.toBeInstanceOf(UnauthorizedException);
    const ok = build();
    await ok.upload();
    ok.storage.remove.mockRejectedValue(new Error('Storage caído'));
    expect(await ok.service.removePending('p1', ok.files[0].id)).toBe(true); // la fila ya se fue; el archivo huérfano queda en el registro del servidor
  });

  it('una solicitud aceptada, o con el enlace vencido, ya no recibe archivos y no deja nada en Storage', async () => {
    const accepted = build({ request: { status: 'ACCEPTED' } });
    await expect(accepted.upload()).rejects.toBeInstanceOf(ConflictException);
    expect(accepted.stored.size).toBe(0);
    const expired = build({ request: { portalTokenExpiresAt: new Date(Date.now() - 1000) } });
    await expect(expired.upload()).rejects.toBeInstanceOf(GoneException);
    expect(expired.stored.size).toBe(0);
  });

  it(`tope de ${PBC_FILE_LIMITS.maxFiles} archivos por solicitud: el siguiente se rechaza ANTES de gastar antivirus ni Storage`, async () => {
    const h = build();
    for (let i = 0; i < PBC_FILE_LIMITS.maxFiles; i++) await h.upload(`a${i}.pdf`, 100);
    h.attachments.acceptStandalone.mockClear();
    await expect(h.upload('de-mas.pdf')).rejects.toThrow(/Máximo 20 archivos/);
    expect(h.attachments.acceptStandalone).not.toHaveBeenCalled();
  });

  it('tope de 100 MB en total por solicitud', async () => {
    const h = build();
    for (let i = 0; i < 9; i++) h.files.push({ id: `x${i}`, requestId: 'p1', sizeBytes: 10 * MB, createdAt: new Date() });
    await h.upload('cabe.pdf', 9 * MB); // 99 MB en total
    await expect(h.upload('no-cabe.pdf', 2 * MB)).rejects.toThrow(/100 MB/);
  });

  it('el tope se vuelve a comprobar BAJO EL BLOQUEO: varias subidas en paralelo no lo esquivan y la que no cabe no deja archivos', async () => {
    const h = build();
    for (let i = 0; i < PBC_FILE_LIMITS.maxFiles - 1; i++) h.files.push({ id: `x${i}`, requestId: 'p1', sizeBytes: 10, createdAt: new Date() });
    // Entre la primera revisión y el registro, otra subida ocupó el último lugar.
    h.attachments.acceptStandalone.mockImplementationOnce(async (file: any, folder: string) => {
      h.files.push({ id: 'ganadora', requestId: 'p1', sizeBytes: 10, createdAt: new Date() });
      return { id: 'f9', name: file.originalname, sizeBytes: 10, originalSha256: 'o', safePath: `${folder}/f9.pdf`, safeSha256: 's', quarantinePath: `${folder}/quarantine/f9.pdf`, detectedType: 'pdf' };
    });
    await expect(h.upload('tarde.pdf', 10)).rejects.toThrow(/Máximo 20 archivos/);
    expect(h.files.find((f) => f.id === 'f9')).toBeUndefined();
    expect(h.removed).toEqual(['pbc-requests/aud1/p1/quarantine/f9.pdf', 'pbc-requests/aud1/p1/f9.pdf']);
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
    const row = await h.service.accept(h.request, 's1', { originalname: 'Balance 2026.xlsx', buffer: buf }, INFO);
    expect(h.attachments.acceptStandalone).not.toHaveBeenCalled(); // no pasa por la cadena de PDF/imágenes
    expect(h.clam.scan).toHaveBeenCalledWith(buf);
    expect(h.storage.upload).toHaveBeenCalledTimes(1);
    const [path, data, mime] = h.storage.upload.mock.calls[0];
    expect(path).toMatch(/^pbc-requests\/aud1\/p1\/[0-9a-f-]{36}\.xlsx$/);
    expect(Buffer.compare(data, buf)).toBe(0); // los mismos bytes
    expect(mime).toBe(OFFICE_MIME.xlsx);
    expect(h.files[0]).toMatchObject({ detectedType: 'xlsx', originalName: 'Balance 2026.xlsx', sizeBytes: buf.length, safePath: path, quarantinePath: path, scanStatus: 'CLEAN' });
    expect(h.files[0].originalSha256).toBe(h.files[0].safeSha256);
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
      await expect(h.service.accept(h.request, 's1', { originalname: name, buffer: await make() }, INFO)).rejects.toThrow(re);
      expect(h.clam.scan).not.toHaveBeenCalled();
      expect(h.storage.upload).not.toHaveBeenCalled();
      expect(h.files).toHaveLength(0);
    }
  });

  it('antivirus: infectado se rechaza y NO se guarda; si el antivirus falla se rechaza (falla cerrado, 503)', async () => {
    const h = build();
    h.clam.scan.mockResolvedValueOnce({ status: 'INFECTED', signature: 'Eicar' });
    await expect(h.service.accept(h.request, 's1', { originalname: 'a.xlsx', buffer: await xlsx() }, INFO)).rejects.toThrow(/antivirus/);
    h.clam.scan.mockResolvedValueOnce({ status: 'ERROR', error: 'caído' });
    await expect(h.service.accept(h.request, 's1', { originalname: 'a.xlsx', buffer: await xlsx() }, INFO)).rejects.toMatchObject({ status: 503 });
    expect(h.storage.upload).not.toHaveBeenCalled();
    expect(h.files).toHaveLength(0);
  });

  it('si luego la sesión ya no vale, el Excel guardado se borra de Storage (una sola ruta, sin duplicados) y no queda fila', async () => {
    const h = build({ session: null });
    await expect(h.service.accept(h.request, 's1', { originalname: 'a.xlsx', buffer: await xlsx() }, INFO)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(h.files).toHaveLength(0);
    expect(h.removed).toHaveLength(1); // original y entregable son el mismo objeto: se borra una vez
    expect(h.stored.size).toBe(0);
  });

  it('la descarga de un Excel o Word entrega el archivo con su extensión y su tipo; la de un PDF/imagen, la copia limpia .pdf', async () => {
    const h = build();
    const office = await h.service.readSafeCopy({ id: 'f1', safePath: 'p/f1.xlsx', originalName: 'Balance 2026.xlsx', detectedType: 'xlsx' });
    expect(office).toMatchObject({ name: 'Balance 2026.xlsx', contentType: OFFICE_MIME.xlsx });
    const doc = await h.service.readSafeCopy({ id: 'f2', safePath: 'p/f2.docx', originalName: 'Carta.docx', detectedType: 'docx' });
    expect(doc).toMatchObject({ name: 'Carta.docx', contentType: OFFICE_MIME.docx });
    const pdf = await h.service.readSafeCopy({ id: 'f3', safePath: 'p/f3.pdf', originalName: 'foto.png', detectedType: 'png' });
    expect(pdf).toMatchObject({ name: 'foto.pdf', contentType: 'application/pdf' });
    const legacy = await h.service.readSafeCopy({ id: 'f4', safePath: 'p/f4.pdf', originalName: 'estados.pdf' }); // sin tipo: se trata como PDF
    expect(legacy.contentType).toBe('application/pdf');
  });

  it('los topes de cantidad y tamaño también cuentan los Excel y Word', async () => {
    const h = build();
    for (let i = 0; i < PBC_FILE_LIMITS.maxFiles; i++) h.files.push({ id: `x${i}`, requestId: 'p1', sizeBytes: 10, createdAt: new Date() });
    await expect(h.service.accept(h.request, 's1', { originalname: 'a.xlsx', buffer: await xlsx() }, INFO)).rejects.toThrow(/Máximo 20 archivos/);
    expect(h.clam.scan).not.toHaveBeenCalled();
  });
});

describe('PbcFilesService · pendientes, mensajes y entrega', () => {
  it('quitar: solo un archivo pendiente de ESA solicitud; el ya adjunto a un mensaje o a la entrega no se puede quitar', async () => {
    const h = build();
    await h.upload('a.pdf'); await h.upload('b.pdf'); await h.upload('c.pdf');
    const [a, b, c] = h.files;
    b.messageId = 'm1'; c.submitted = true;
    expect(await h.service.removePending('p1', a.id)).toBe(true);
    expect(h.removed).toEqual([a.quarantinePath, a.safePath]);
    expect(await h.service.removePending('p1', b.id)).toBe(false);
    expect(await h.service.removePending('p1', c.id)).toBe(false);
    expect(await h.service.removePending('otra-solicitud', b.id)).toBe(false);
    expect(h.files.map((f) => f.id)).toEqual([b.id, c.id]);
  });

  it('adjuntar al mensaje: solo lo pendiente de esta solicitud; un id ajeno, repetido en otro mensaje o inexistente se rechaza y no adjunta nada a medias', async () => {
    const h = build();
    await h.upload('a.pdf'); await h.upload('b.pdf');
    const [a, b] = h.files;
    expect(await h.service.attachToMessage(h.prisma, 'p1', [a.id, a.id], 'm1')).toBe(1); // duplicados cuentan una vez
    expect(a.messageId).toBe('m1');
    await expect(h.service.attachToMessage(h.prisma, 'p1', [a.id], 'm2')).rejects.toBeInstanceOf(UnprocessableEntityException); // ya adjunto
    await expect(h.service.attachToMessage(h.prisma, 'p1', [b.id, 'no-existe'], 'm2')).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(h.service.attachToMessage(h.prisma, 'otra', [b.id], 'm2')).rejects.toBeInstanceOf(UnprocessableEntityException); // de otra solicitud
    expect(await h.service.attachToMessage(h.prisma, 'p1', undefined, 'm3')).toBe(0);
    expect(await h.service.attachToMessage(h.prisma, 'p1', [], 'm3')).toBe(0);
  });

  it('entregar: lo pendiente forma parte de la entrega y cuelga del mensaje de notas; lo ya adjunto a un mensaje no se mueve', async () => {
    const h = build();
    await h.upload('a.pdf'); await h.upload('b.pdf'); await h.upload('c.pdf');
    const [a, b, c] = h.files;
    a.messageId = 'm1';
    expect(await h.service.markSubmitted(h.prisma, 'p1', 'm9')).toBe(2);
    expect([a.messageId, a.submitted]).toEqual(['m1', false]);
    expect([b.messageId, b.submitted, c.messageId, c.submitted]).toEqual(['m9', true, 'm9', true]);
    // sin notas: quedan como entrega sin mensaje
    const h2 = build(); await h2.upload('a.pdf');
    await h2.service.markSubmitted(h2.prisma, 'p1', null);
    expect([h2.files[0].messageId, h2.files[0].submitted]).toEqual([null, true]);
  });
});

describe('PbcFilesService · descarga y limpieza', () => {
  it('la descarga entrega la COPIA LIMPIA con extensión .pdf, nunca el original en cuarentena', async () => {
    const h = build();
    await h.upload('Libro de ventas.xlsx.pdf');
    const f = h.files[0];
    const out = await h.service.readSafeCopy(f);
    expect(h.storage.download).toHaveBeenCalledWith(f.safePath);
    expect(h.storage.download).not.toHaveBeenCalledWith(f.quarantinePath);
    expect(out.name).toBe('Libro de ventas.xlsx.pdf');
    expect(out.data.toString()).toContain('%PDF-');
  });

  it('un fallo de Storage al leer se responde 404 con mensaje útil, sin filtrar la ruta', async () => {
    const h = build();
    await h.upload();
    h.storage.download.mockRejectedValueOnce(new Error('Object not found: pbc-requests/aud1/p1/f1.pdf'));
    const err: any = await h.service.readSafeCopy(h.files[0]).catch((e) => e);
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

  it('la limpieza descarta lo pendiente de más de 24 h y no toca lo enviado ni lo reciente', async () => {
    const h = build();
    const old = new Date(Date.now() - PENDING_FILE_TTL_MS - 60_000);
    await h.upload('vieja.pdf'); await h.upload('adjunta.pdf'); await h.upload('entregada.pdf'); await h.upload('reciente.pdf');
    const [vieja, adjunta, entregada] = h.files;
    vieja.createdAt = old; adjunta.createdAt = old; adjunta.messageId = 'm1'; entregada.createdAt = old; entregada.submitted = true;
    expect(await h.service.purgeStalePending()).toBe(1);
    expect(h.files.map((f) => f.originalName)).toEqual(['adjunta.pdf', 'entregada.pdf', 'reciente.pdf']);
    expect(h.removed).toEqual([vieja.quarantinePath, vieja.safePath]);
  });

  it('si un archivo se adjunta entre listar y borrar, sigue en la base y NO se borra de Storage', async () => {
    const h = build();
    await h.upload('vieja.pdf');
    const f = h.files[0];
    f.createdAt = new Date(Date.now() - PENDING_FILE_TTL_MS - 60_000);
    const realDelete = h.prisma.pbcFile.deleteMany;
    h.prisma.pbcFile.deleteMany = async (args: any) => { f.messageId = 'm1'; return realDelete(args); }; // el auditado lo envía justo ahora
    expect(await h.service.purgeStalePending()).toBe(0);
    expect(h.files).toHaveLength(1);
    expect(h.removed).toHaveLength(0);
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
