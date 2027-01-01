import { AuditBackupFilesService } from './audit-backup-files.service';

describe('copias previas a una restauración: se conservan las más recientes', () => {
  it('borra solo las que sobran, por nombre (fecha)', async () => {
    const names = ['2026-01-01T00-00-00-000Z.zip', '2027-01-01T00-00-00-000Z.zip', '2026-06-01T00-00-00-000Z.zip', '2026-09-01T00-00-00-000Z.zip'];
    const removed: string[] = [];
    const service = Object.create(AuditBackupFilesService.prototype) as any;
    service.logger = { log: jest.fn(), warn: jest.fn() };
    service.supabaseAdmin = {
      storage: { from: () => ({
        list: async () => ({ data: names.map((name, i) => ({ id: String(i), name })), error: null }),
        remove: async (paths: string[]) => { removed.push(...paths); return { data: paths, error: null }; },
      }) },
    };
    await service.podarCarpeta('restore-snapshots/a1', 3);
    expect(removed).toEqual(['restore-snapshots/a1/2026-01-01T00-00-00-000Z.zip']);
  });
});
