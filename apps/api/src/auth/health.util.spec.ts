import { checkHealth } from './health.util';

describe('salud del API', () => {
  it('dice que la base falla cuando falla o no responde', async () => {
    expect(await checkHealth({ $queryRaw: () => Promise.resolve(1) }, undefined, 50)).toEqual({ db: true, ai: false });
    expect(await checkHealth({ $queryRaw: () => Promise.reject(new Error('caída')) }, undefined, 50)).toEqual({ db: false, ai: false });
    expect(await checkHealth({ $queryRaw: () => new Promise(() => undefined) }, undefined, 50)).toEqual({ db: false, ai: false });
  });
});
