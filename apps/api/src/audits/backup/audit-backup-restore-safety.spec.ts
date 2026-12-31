/* eslint-disable @typescript-eslint/no-explicit-any */
import * as crypto from 'crypto';
import { AuditBackupPackageService } from './audit-backup-package.service';
import { AuditBackupRestoreService } from './audit-backup-restore.service';
import { construirBackupManifest } from './audit-backup-manifest';

const user: any = { id: 'u1', organizationId: 'o1' };
const config: any = { get: () => 'secreto' };

async function copia() {
  const dataJson = JSON.stringify({ audit: [{ id: 'a1', organizationId: 'o1', title: 'X' }] });
  const manifest = construirBackupManifest('secreto', {
    auditId: 'a1', organizationId: 'o1', auditTitulo: 'X', generadoEn: '2026-12-01T00:00:00.000Z', generadoPor: 'u1',
    conteoPorModelo: {}, hashDatos: crypto.createHash('sha256').update(dataJson).digest('hex'),
  });
  return new AuditBackupPackageService().empaquetar(manifest, dataJson, new Map());
}

describe('restaurar encima de un encargo', () => {
  it('sin copia previa no se borra nada', async () => {
    const borrar = jest.fn();
    const prisma: any = new Proxy({ audit: { findUnique: async () => ({ id: 'a1', organizationId: 'o1', title: 'X' }) } }, {
      get: (base: any, k: string) => base[k] ?? { findMany: async () => [], findUnique: async () => null, deleteMany: borrar },
    });
    const sinCopia: any = { exportar: async () => { throw new Error('sin espacio'); } };
    const servicio = new AuditBackupRestoreService(prisma, new AuditBackupPackageService(), {} as any, config, sinCopia);
    await expect(servicio.restaurarDestructivo('a1', await copia(), user, 'X')).rejects.toThrow(/no se tocó nada/);
    expect(borrar).not.toHaveBeenCalled();
  });
});
