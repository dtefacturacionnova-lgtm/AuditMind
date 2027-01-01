import JSZip from 'jszip';
import { AuditBackupPackageService, BACKUP_LIMITS } from './audit-backup-package.service';

describe('abrir un respaldo con topes', () => {
  const service = new AuditBackupPackageService();

  it('abre un paquete normal y entrega los adjuntos cuando se piden', async () => {
    const buffer = await service.empaquetar({ auditId: 'a' } as never, '{"audit":[]}', new Map([['x/y.txt', Buffer.from('hola')]]));
    const { manifestCrudo, dataJson, leerArchivos } = await service.desempaquetar(buffer);
    expect(manifestCrudo).toEqual({ auditId: 'a' });
    expect(dataJson).toBe('{"audit":[]}');
    expect((await leerArchivos()).get('x/y.txt')?.toString()).toBe('hola');
  });

  it('rechaza lo que al descomprimir supera el tope', async () => {
    const zip = new JSZip();
    zip.file('manifest.json', ' '.repeat(BACKUP_LIMITS.manifiesto + 1));
    zip.file('data.json', '{}');
    const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    await expect(service.desempaquetar(buffer)).rejects.toThrow(/supera el tamaño/);
  });

  it('rechaza demasiadas entradas', async () => {
    const zip = new JSZip();
    zip.file('manifest.json', '{}');
    zip.file('data.json', '{}');
    for (let i = 0; i <= BACKUP_LIMITS.entradas; i++) zip.file(`files/${i}`, 'x');
    await expect(service.desempaquetar(await zip.generateAsync({ type: 'nodebuffer' }))).rejects.toThrow(/supera el tamaño/);
  });
});
