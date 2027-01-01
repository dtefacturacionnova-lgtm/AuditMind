import { BadRequestException } from '@nestjs/common';
import { DataSourcesService } from './data-sources.service';

jest.mock('../common/utils/ssrf.util', () => ({ assertPublicHttpUrl: jest.fn() }));

const user = { id: 'u1', organizationId: 'org1' } as never;
const stored = { id: 'd1', type: 'REST_API', config: { base_url: 'https://api.empresa.com', api_key: 'clave' } };

describe('fuente de datos: la credencial no cambia de servidor', () => {
  const prisma = { dataSource: { findFirst: jest.fn(), update: jest.fn(), create: jest.fn() } };
  const service = new DataSourcesService(prisma as never, { get: () => 'clave-interna-de-prueba-1234567890' } as never);

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.dataSource.findFirst.mockResolvedValue(stored);
    prisma.dataSource.update.mockImplementation(({ data }) => Promise.resolve({ id: 'd1', ...data }));
  });

  it('rechaza cambiar de servidor conservando la credencial guardada', async () => {
    await expect(service.update('d1', { config: { base_url: 'https://otro.com', api_key: '••••••••' } }, user)).rejects.toThrow(BadRequestException);
    await expect(service.update('d1', { config: { base_url: 'https://otro.com' } }, user)).rejects.toThrow(BadRequestException);
    expect(prisma.dataSource.update).not.toHaveBeenCalled();
  });

  it('permite cambiar la ruta del mismo servidor, o de servidor escribiendo la credencial', async () => {
    await service.update('d1', { config: { base_url: 'https://api.empresa.com/v2', api_key: '••••••••' } }, user);
    await service.update('d1', { config: { base_url: 'https://otro.com', api_key: 'clave-nueva' } }, user);
    expect(prisma.dataSource.update).toHaveBeenCalledTimes(2);
  });

  it('rechaza un endpoint de prueba en otro servidor', async () => {
    await expect(service.create({ name: 'x', type: 'REST_API' as never, config: { base_url: 'https://api.empresa.com', health_endpoint: 'https://otro.com/ping' } }, user))
      .rejects.toThrow(BadRequestException);
    expect(prisma.dataSource.create).not.toHaveBeenCalled();
  });
});
