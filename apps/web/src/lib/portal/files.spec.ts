import { readFileSync } from 'fs';
import { join } from 'path';
import { MAX_PORTAL_FILE_BYTES, deliveredWithoutMessage, filesOfMessage, localFileProblem, pendingFiles, receivedFileName } from './files';
import { portalApi } from '../portal-api';
import type { PbcFileInfo } from '@/hooks/usePbc';

const f = (over: Partial<PbcFileInfo>): PbcFileInfo => ({ id: 'f1', originalName: 'a.pdf', sizeBytes: 10, messageId: null, submitted: false, createdAt: '2026-11-30T12:00:00Z', ...over });

describe('archivos del portal: revisión previa en el navegador', () => {
  it('solo PDF, JPG o PNG (sin importar mayúsculas), no vacíos y hasta 10 MB; lo demás da un mensaje con el nombre del archivo', () => {
    for (const name of ['a.pdf', 'FOTO.JPG', 'x.jpeg', 'escaneo.PNG']) expect(localFileProblem({ name, size: 1000 })).toBeNull();
    expect(localFileProblem({ name: 'libro.xlsx', size: 1000 })).toMatch(/«libro.xlsx»: solo se aceptan archivos PDF, JPG o PNG/);
    expect(localFileProblem({ name: 'programa.exe', size: 1000 })).not.toBeNull();
    expect(localFileProblem({ name: 'sin-extension', size: 1000 })).not.toBeNull();
    expect(localFileProblem({ name: 'a.pdf.exe', size: 1000 })).not.toBeNull();
    expect(localFileProblem({ name: 'vacio.pdf', size: 0 })).toMatch(/vacío/);
    expect(localFileProblem({ name: 'grande.pdf', size: MAX_PORTAL_FILE_BYTES })).toBeNull();
    expect(localFileProblem({ name: 'grande.pdf', size: MAX_PORTAL_FILE_BYTES + 1 })).toMatch(/10 MB/);
  });

  it('pendientes, de un mensaje y entregados sin mensaje se separan sin solaparse', () => {
    const files = [
      f({ id: 'pendiente' }),
      f({ id: 'del-mensaje', messageId: 'm1' }),
      f({ id: 'de-las-notas', messageId: 'm2', submitted: true }),
      f({ id: 'entrega-sin-notas', submitted: true }),
    ];
    expect(pendingFiles(files).map((x) => x.id)).toEqual(['pendiente']);
    expect(filesOfMessage(files, 'm1').map((x) => x.id)).toEqual(['del-mensaje']);
    expect(filesOfMessage(files, 'm2').map((x) => x.id)).toEqual(['de-las-notas']);
    expect(deliveredWithoutMessage(files).map((x) => x.id)).toEqual(['entrega-sin-notas']);
    expect(pendingFiles(undefined)).toEqual([]);
    expect(filesOfMessage(undefined, 'm1')).toEqual([]);
  });

  it('el nombre de descarga es el del cliente con .pdf (se entrega la copia limpia)', () => {
    expect(receivedFileName('Estados de cuenta.png')).toBe('Estados de cuenta.pdf');
    expect(receivedFileName('libro')).toBe('libro.pdf');
    expect(receivedFileName('.pdf')).toBe('archivo.pdf');
  });
});

describe('cliente del portal: subir y quitar archivos', () => {
  const TOKEN = 'T'.repeat(43);
  const SESSION = 'S'.repeat(43);
  const mock = (status: number, body: unknown) => {
    const fn = jest.fn(async (_url: string, _init: RequestInit) => ({ ok: status < 300, status, json: async () => body }) as unknown as Response);
    (global as unknown as { fetch: typeof fn }).fetch = fn;
    return fn;
  };

  it('subir: multipart con el archivo, token y sesión SOLO en cabeceras, sin Content-Type manual (lo pone el navegador con su límite) y sin credenciales', async () => {
    const fn = mock(201, { id: 'f1' });
    const file = new File([new Uint8Array([1, 2, 3])], 'estados.pdf', { type: 'application/pdf' });
    await portalApi.uploadFile(TOKEN, SESSION, file);
    const [url, init] = fn.mock.calls[0];
    expect(url).toMatch(/\/pbc-portal\/files$/);
    expect(url).not.toContain(TOKEN);
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers['X-Portal-Token']).toBe(TOKEN);
    expect(headers['X-Portal-Session']).toBe(SESSION);
    expect(headers['Content-Type']).toBeUndefined();
    expect(init.body).toBeInstanceOf(FormData);
    expect((init.body as FormData).get('file')).toBeInstanceOf(File);
    expect(init.credentials).toBe('omit');
    expect(init.referrerPolicy).toBe('no-referrer');
  });

  it('quitar: DELETE a la ruta del archivo con el id codificado y la sesión en su cabecera', async () => {
    const fn = mock(200, { removed: true });
    await portalApi.removeFile(TOKEN, SESSION, 'a/b c');
    const [url, init] = fn.mock.calls[0];
    expect(url).toMatch(/\/pbc-portal\/files\/a%2Fb%20c$/);
    expect(init.method).toBe('DELETE');
    expect((init.headers as Record<string, string>)['X-Portal-Session']).toBe(SESSION);
  });

  it('un error del servidor (antivirus, tipo, tope) llega con su mensaje', async () => {
    mock(422, { message: 'El archivo fue rechazado por el antivirus.' });
    await expect(portalApi.uploadFile(TOKEN, SESSION, new File([new Uint8Array([1])], 'x.pdf'))).rejects.toMatchObject({ status: 422, message: 'El archivo fue rechazado por el antivirus.' });
  });
});

describe('pantallas: el portal sube archivos de verdad y el equipo los descarga', () => {
  const read = (...p: string[]) => readFileSync(join(__dirname, '..', '..', ...p), 'utf-8');

  it('el portal ya no guarda nombres escritos a mano: sin campo de URL, sube cada archivo, los envía por id y avisa la regla', () => {
    const page = read('app', 'portal', 'page.tsx');
    expect(page).not.toContain('pega una URL');
    expect(page).not.toContain('handleAddFile');
    expect(page).not.toContain('Los nombres de archivo quedarán registrados');
    expect(page).not.toMatch(/file\.name\]\)/); // antes: setFiles(prev => [...prev, file.name])
    expect(page).toContain('uploadFile.mutateAsync(file)');
    expect(page).toContain('fileIds: pending.length ? pending.map((f) => f.id) : undefined');
    expect(page).toContain('accept={PORTAL_FILE_ACCEPT}');
    expect(page).toContain('PORTAL_FILE_RULE');
    // no se puede enviar mientras algo se está subiendo
    expect(page).toContain('|| uploading');
  });

  it('el equipo descarga la copia limpia por la API autenticada y ve aparte los nombres de envíos anteriores', () => {
    const detail = read('app', 'dashboard', 'pbc', '[id]', 'page.tsx');
    expect(detail).toContain('apiClient.downloadFile(`/pbc/files/${encodeURIComponent(file.id)}/download`');
    expect(detail).toContain('el portal anterior no guardaba el archivo');
    expect(detail).toContain('filesOfMessage(request.files, msg.id)');
  });
});
