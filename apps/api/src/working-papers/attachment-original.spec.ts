import { createHash } from 'node:crypto';
import { WorkingPapersService } from './working-papers.service';

function armar(procesado: (b: Buffer) => Buffer) {
  const subidas: Array<[string, string]> = [];
  const svc: any = Object.create(WorkingPapersService.prototype);
  svc.preprocessUploadedFile = async (f: any) => ({ ...f, buffer: procesado(f.buffer) });
  svc.supabaseAdmin = { storage: { from: () => ({
    upload: async (path: string, b: Buffer) => { subidas.push([path, b.toString()]); return { error: null }; },
    getPublicUrl: (path: string) => ({ data: { publicUrl: `http://x/${path}` } }),
  }) } };
  const archivo = { buffer: Buffer.from('firmado'), originalname: 'carta del banco.pdf', mimetype: 'application/pdf', size: 7 };
  return { subidas, subir: () => svc.subirAdjunto('docevidence/p1/r1', archivo, { id: 'u1', organizationId: 'o1' }) };
}

describe('adjuntos de evidencia', () => {
  it('guarda lo recibido intacto, con su huella y quién lo subió', async () => {
    const { subidas, subir } = armar(() => Buffer.from('ocr'));
    const att = await subir();
    expect(subidas.map(s => s[1])).toEqual(['firmado', 'ocr']);
    expect(subidas[0][0]).toContain('docevidence/p1/r1/originales/');
    expect(att).toMatchObject({ uploadedById: 'u1', sha256: createHash('sha256').update('firmado').digest('hex') });
    expect(att.originalUrl).toContain('/originales/');
    expect(att.url).not.toContain('/originales/');
  });

  it('si no se procesa no guarda dos copias', async () => {
    const { subidas, subir } = armar(b => b);
    const att = await subir();
    expect(subidas).toHaveLength(1);
    expect(att).not.toHaveProperty('originalUrl');
  });
});
