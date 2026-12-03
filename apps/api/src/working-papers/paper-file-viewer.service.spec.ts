/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException, ForbiddenException, HttpException, PayloadTooLargeException } from '@nestjs/common';
import { FakeDb } from '../signatures/testing/fake-db';
import { user } from '../signatures/testing/harness';
import { WorkingPapersService } from './working-papers.service';
import {
  OFFICE_VIEWER_BASE, OFFICE_VIEWER_TTL_SECONDS, PaperFileViewerService, PREVIEW_MAX_BYTES, PREVIEW_MAX_CONCURRENT, PREVIEW_TIMEOUT_COOLDOWN_MS, PREVIEW_TIMEOUT_MS,
  officeKindOf, storagePathOf,
} from './paper-file-viewer.service';

process.env.SUPABASE_URL ??= 'https://proyecto.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'clave-de-prueba';

/**
 * Vista previa de archivos de Office (revisión de privacidad, 2026-12-02): la conversión en el servidor y el visor de Microsoft (apagado por
 * defecto, enlace de vida corta) validan el MISMO acceso que la pantalla del papel. Aquí se usa el `findOne` REAL del servicio de papeles contra
 * una base falsa, no un doble: la prueba de «otra organización» prueba la regla de verdad.
 */
const AUD = 'audit-0001'; // el id de una auditoría real tiene >= 8 caracteres (ownerOfPath lo exige)
const PATH = `${AUD}/1760000000000_balance.xlsx`;
const PUBLIC_URL = `https://proyecto.supabase.co/storage/v1/object/public/audit-files/${PATH}`;

function setup(env: Record<string, string> = {}, paper: Record<string, unknown> = {}) {
  const fake = new FakeDb();
  fake.seedAudit({ id: AUD }); // org1
  fake.seedPaper({ auditId: AUD, originalFilename: 'balance.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', fileUrl: PUBLIC_URL, fileSize: 1024, ...paper });
  const papers = new WorkingPapersService(fake.client, null as any, null as any, null as any, null as any, null as any, null as any);
  const findOne = jest.spyOn(papers, 'findOne');

  const calls = { from: [] as string[], download: [] as string[], signed: [] as Array<[string, number]>, upload: 0 };
  let downloadBytes: Buffer = Buffer.from('PK-contenido-ficticio');
  const storage = {
    storage: {
      from: (bucket: string) => {
        calls.from.push(bucket);
        return {
          download: async (p: string) => { calls.download.push(p); return { data: { arrayBuffer: async () => downloadBytes }, error: null }; },
          createSignedUrl: async (p: string, s: number) => { calls.signed.push([p, s]); return { data: { signedUrl: `https://proyecto.supabase.co/storage/v1/object/sign/audit-files/${p}?token=abc.def` }, error: null }; },
          upload: async () => { calls.upload++; return { data: null, error: null }; },
        };
      },
    },
  };
  const pdfTools = { convertOfficeToPdf: jest.fn(async (..._args: any[]): Promise<Buffer> => Buffer.from('%PDF-1.7 ficticio')) };
  const config = { get: (k: string) => env[k] };
  const svc = new PaperFileViewerService(papers, pdfTools as any, config as any);
  (svc as any).storageClient = storage;
  return { fake, papers, findOne, svc, calls, pdfTools, setDownload: (b: Buffer) => { downloadBytes = b; } };
}

const member = user('AUDITOR', 'u1', 'org1');
const otherOrg = user('AUDITOR', 'u2', 'org2');

describe('interruptor OFFICE_ONLINE_VIEWER_ENABLED', () => {
  it.each([[undefined], [''], ['false'], ['0'], ['1'], ['yes'], ['on'], ['si']])('%p → apagado', (v) => {
    expect(setup({ OFFICE_ONLINE_VIEWER_ENABLED: v as any }).svc.isOfficeViewerEnabled()).toBe(false);
  });
  it.each([['true'], ['TRUE'], [' true ']])('%p → encendido', (v) => {
    expect(setup({ OFFICE_ONLINE_VIEWER_ENABLED: v }).svc.isOfficeViewerEnabled()).toBe(true);
  });
  it('sin la variable (el estado por defecto) las opciones dicen «apagado» y la conversión en el servidor sigue disponible', async () => {
    const o = await setup().svc.options('wp1', member);
    expect(o).toMatchObject({ officeKind: 'excel', officeViewerEnabled: false, officeViewerTtlMinutes: 15, localPreview: { available: true, maxMb: 25, tooLarge: false } });
  });
});

describe('visor de Microsoft: enlace de vida corta', () => {
  it('apagado: responde 403 y NO consulta el papel, ni firma nada, ni arma ninguna URL externa', async () => {
    const { svc, findOne, calls } = setup();
    await expect(svc.officeViewerUrl('wp1', member)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.officeViewerUrl('wp1', member)).rejects.toThrow(/desactivada/);
    expect(findOne).not.toHaveBeenCalled();
    expect(calls.from).toEqual([]);
    expect(calls.signed).toEqual([]);
  });

  it('encendido: firma SOLO esa ruta con la vida corta y arma la URL de Microsoft con ese enlace', async () => {
    const { svc, calls } = setup({ OFFICE_ONLINE_VIEWER_ENABLED: 'true' });
    const r = await svc.officeViewerUrl('wp1', member);
    expect(calls.signed).toEqual([[PATH, OFFICE_VIEWER_TTL_SECONDS]]);
    expect(OFFICE_VIEWER_TTL_SECONDS).toBe(900); // 15 minutos
    expect(r.expiresInSeconds).toBe(900);
    expect(r.viewerUrl.startsWith(OFFICE_VIEWER_BASE)).toBe(true);
    expect(decodeURIComponent(r.viewerUrl.slice(OFFICE_VIEWER_BASE.length))).toBe(`https://proyecto.supabase.co/storage/v1/object/sign/audit-files/${PATH}?token=abc.def`);
  });

  it('encendido pero el usuario es de OTRA organización: 403 y no se firma nada', async () => {
    const { svc, calls } = setup({ OFFICE_ONLINE_VIEWER_ENABLED: 'true' });
    await expect(svc.officeViewerUrl('wp1', otherOrg)).rejects.toBeInstanceOf(ForbiddenException);
    expect(calls.signed).toEqual([]);
  });
});

describe('vista previa convertida en el servidor: acceso', () => {
  it('un usuario de OTRA organización recibe 403 y no se descarga ni se convierte nada', async () => {
    const { svc, calls, pdfTools } = setup();
    await expect(svc.previewPdf('wp1', otherOrg)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.options('wp1', otherOrg)).rejects.toBeInstanceOf(ForbiddenException);
    expect(calls.download).toEqual([]);
    expect(pdfTools.convertOfficeToPdf).not.toHaveBeenCalled();
  });

  it('un papel inexistente da 404 (la misma regla que la pantalla del papel)', async () => {
    await expect(setup().svc.previewPdf('no-existe', member)).rejects.toThrow(/no encontrado/i);
  });

  it('usa el findOne del papel (misma regla que la pantalla, incluido el modo investigación)', async () => {
    const { svc, findOne } = setup();
    await svc.previewPdf('wp1', member);
    expect(findOne).toHaveBeenCalledWith('wp1', member);
  });

  it('modo investigación: quien no es del equipo no obtiene la vista previa', async () => {
    const fake = new FakeDb();
    fake.seedAudit({ id: AUD, isInvestigationMode: true, team: [{ userId: 'u-team' }] });
    fake.seedPaper({ auditId: AUD, originalFilename: 'a.docx', fileUrl: `https://x.supabase.co/storage/v1/object/public/audit-files/${AUD}/1_a.docx`, fileSize: 10 });
    const papers = new WorkingPapersService(fake.client, null as any, null as any, null as any, null as any, null as any, null as any);
    const svc = new PaperFileViewerService(papers, { convertOfficeToPdf: jest.fn() } as any, { get: () => 'true' } as any);
    (svc as any).storageClient = { storage: { from: () => { throw new Error('no debe tocar el almacenamiento'); } } };
    await expect(svc.previewPdf('wp1', user('AUDIT_MANAGER', 'u-fuera'))).rejects.toThrow(/modo investigación/);
    await expect(svc.officeViewerUrl('wp1', user('AUDIT_MANAGER', 'u-fuera'))).rejects.toThrow(/modo investigación/);
  });

  it('el archivo debe ser del encargo del papel: una ruta de OTRO encargo se rechaza (403) sin descargar', async () => {
    const { svc, calls } = setup({ OFFICE_ONLINE_VIEWER_ENABLED: 'true' }, { fileUrl: 'https://proyecto.supabase.co/storage/v1/object/public/audit-files/otraAuditoria123/1_balance.xlsx' });
    await expect(svc.previewPdf('wp1', member)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.officeViewerUrl('wp1', member)).rejects.toBeInstanceOf(ForbiddenException);
    expect(calls.download).toEqual([]);
    expect(calls.signed).toEqual([]);
  });

  it('un archivo que no es de Office (PDF, imagen) o un papel sin archivo: 400', async () => {
    await expect(setup({}, { originalFilename: 'acta.pdf' }).svc.previewPdf('wp1', member)).rejects.toBeInstanceOf(BadRequestException);
    await expect(setup({}, { originalFilename: 'foto.png' }).svc.previewPdf('wp1', member)).rejects.toBeInstanceOf(BadRequestException);
    await expect(setup({}, { fileUrl: null }).svc.previewPdf('wp1', member)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('vista previa convertida en el servidor: topes y nada guardado', () => {
  it('convierte con el tope de tiempo y entrega el PDF con nombre .pdf; NO sube ni firma nada (el PDF se descarta)', async () => {
    const { svc, calls, pdfTools } = setup();
    const r = await svc.previewPdf('wp1', member);
    expect(r.pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(r.filename).toBe('balance.pdf');
    expect(pdfTools.convertOfficeToPdf).toHaveBeenCalledWith(expect.any(Buffer), 'balance.xlsx', expect.stringContaining('spreadsheetml'), PREVIEW_TIMEOUT_MS);
    expect(PREVIEW_TIMEOUT_MS).toBe(60_000);
    expect(calls.download).toEqual([PATH]);
    expect(calls.upload).toBe(0);
    expect(calls.signed).toEqual([]);
  });

  it('tamaño declarado sobre el tope: 413 antes de descargar nada', async () => {
    const { svc, calls, pdfTools } = setup({}, { fileSize: PREVIEW_MAX_BYTES + 1 });
    await expect(svc.previewPdf('wp1', member)).rejects.toBeInstanceOf(PayloadTooLargeException);
    expect(calls.download).toEqual([]);
    expect(pdfTools.convertOfficeToPdf).not.toHaveBeenCalled();
    expect((await svc.options('wp1', member)).localPreview).toMatchObject({ tooLarge: true, maxMb: 25 });
  });

  it('tamaño real sobre el tope aunque el declarado sea pequeño: 413 sin convertir', async () => {
    const { svc, pdfTools, setDownload } = setup({}, { fileSize: 100 });
    setDownload(Buffer.alloc(PREVIEW_MAX_BYTES + 1));
    await expect(svc.previewPdf('wp1', member)).rejects.toBeInstanceOf(PayloadTooLargeException);
    expect(pdfTools.convertOfficeToPdf).not.toHaveBeenCalled();
    expect(svc.activeConversions).toBe(0);
  });

  it(`máximo ${PREVIEW_MAX_CONCURRENT} conversiones a la vez: la siguiente recibe 429 y al terminar se libera el cupo`, async () => {
    const { svc, pdfTools } = setup();
    const releases: Array<() => void> = [];
    pdfTools.convertOfficeToPdf.mockImplementation(() => new Promise<Buffer>((res) => { releases.push(() => res(Buffer.from('%PDF-1.7'))); }));
    const a = svc.previewPdf('wp1', member);
    const b = svc.previewPdf('wp1', member);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    expect(svc.activeConversions).toBe(PREVIEW_MAX_CONCURRENT);
    const c = svc.previewPdf('wp1', member);
    await expect(c).rejects.toBeInstanceOf(HttpException);
    await expect(c).rejects.toMatchObject({ status: 429 });
    releases.splice(0).forEach((f) => f());
    await Promise.all([a, b]);
    expect(svc.activeConversions).toBe(0);
    pdfTools.convertOfficeToPdf.mockResolvedValue(Buffer.from('%PDF-1.7'));
    await expect(svc.previewPdf('wp1', member)).resolves.toBeDefined(); // el cupo se liberó
  });

  it('si Stirling falla, el cupo se libera de inmediato', async () => {
    const { svc, pdfTools } = setup();
    pdfTools.convertOfficeToPdf.mockRejectedValue(new HttpException('no disponible', 502));
    for (let i = 0; i < PREVIEW_MAX_CONCURRENT + 2; i++) await expect(svc.previewPdf('wp1', member)).rejects.toMatchObject({ status: 502 });
    expect(svc.activeConversions).toBe(0);
  });

  it('si la conversión se pasa del tiempo, el cupo sigue ocupado un minuto más (Stirling no la cancela) y luego se libera', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    try {
      const { svc, pdfTools } = setup();
      pdfTools.convertOfficeToPdf.mockRejectedValue(new HttpException('tardó demasiado', 504));
      await expect(svc.previewPdf('wp1', member)).rejects.toMatchObject({ status: 504 });
      await expect(svc.previewPdf('wp1', member)).rejects.toMatchObject({ status: 504 });
      expect(svc.activeConversions).toBe(PREVIEW_MAX_CONCURRENT); // dos conversiones pasadas de tiempo siguen corriendo en el servidor
      await expect(svc.previewPdf('wp1', member)).rejects.toMatchObject({ status: 429 }); // y la siguiente espera
      jest.advanceTimersByTime(PREVIEW_TIMEOUT_COOLDOWN_MS - 1);
      expect(svc.activeConversions).toBe(PREVIEW_MAX_CONCURRENT);
      jest.advanceTimersByTime(2);
      expect(svc.activeConversions).toBe(0);
      pdfTools.convertOfficeToPdf.mockResolvedValue(Buffer.from('%PDF-1.7'));
      await expect(svc.previewPdf('wp1', member)).resolves.toBeDefined();
    } finally {
      jest.useRealTimers();
    }
  });

  it('la conversión corre solo por el almacenamiento privado del bucket y nunca escribe', async () => {
    const { svc, calls } = setup();
    await svc.previewPdf('wp1', member);
    expect(new Set(calls.from)).toEqual(new Set(['audit-files']));
    expect(calls.upload).toBe(0);
  });
});

describe('ayudas', () => {
  it('officeKindOf: por extensión, sin importar mayúsculas', () => {
    expect(officeKindOf('a.DOCX')).toBe('word');
    expect(officeKindOf('a.doc')).toBe('word');
    expect(officeKindOf('b.xlsx')).toBe('excel');
    expect(officeKindOf('b.XLS')).toBe('excel');
    expect(officeKindOf('c.pptx')).toBe('powerpoint');
    expect(officeKindOf('c.ppt')).toBe('powerpoint');
    for (const n of ['a.pdf', 'a.docm', 'a.xlsm', 'a.csv', 'a.txt', 'a', '', null, undefined]) expect(officeKindOf(n as any)).toBeNull();
  });

  it('storagePathOf: acepta la URL canónica y la firmada del bucket; rechaza otros buckets y rutas con ..', () => {
    expect(storagePathOf(PUBLIC_URL)).toBe(PATH);
    expect(storagePathOf(`https://x.supabase.co/storage/v1/object/sign/audit-files/${PATH}?token=t`)).toBe(PATH);
    expect(storagePathOf('https://x.supabase.co/storage/v1/object/public/otro-bucket/a/b.docx')).toBeNull();
    expect(storagePathOf('https://x.supabase.co/storage/v1/object/public/audit-files/a/../../b.docx')).toBeNull();
    expect(storagePathOf('https://x.supabase.co/storage/v1/object/public/audit-files/a/%E0%A4%A.docx')).toBeNull();
    expect(storagePathOf(null)).toBeNull();
    expect(storagePathOf('https://ejemplo.com/archivo.docx')).toBeNull();
  });
});
