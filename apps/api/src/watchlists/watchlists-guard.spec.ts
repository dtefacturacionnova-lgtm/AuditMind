import { implausibleDownload } from './watchlists.service';

describe('descarga de listas de sanciones', () => {
  it('rechaza una descarga vacía, aunque la lista nunca se haya cargado', () => {
    expect(implausibleDownload(0, 19000)).toMatch(/0 registros/);
    expect(implausibleDownload(0, 0)).toMatch(/0 registros/);
  });

  it('rechaza una lista recortada en más del 20 %', () => {
    expect(implausibleDownload(15000, 19000)).toMatch(/incompleta/);
  });

  it('acepta la primera carga y las variaciones normales', () => {
    expect(implausibleDownload(19000, 0)).toBeNull();
    expect(implausibleDownload(18800, 19000)).toBeNull();
    expect(implausibleDownload(20000, 19000)).toBeNull();
  });
});
