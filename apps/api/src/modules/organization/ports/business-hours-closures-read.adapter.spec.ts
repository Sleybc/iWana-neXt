import { DataSource } from 'typeorm';
import { OrganizationBusinessHoursException } from '@iwana/db';
import { BusinessHoursClosuresReadAdapter } from './business-hours-closures-read.adapter';

const mockRunInTenantSchema = jest.fn();

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db') as Record<string, unknown>;
  return {
    ...actual,
    runInTenantSchema: (...args: Parameters<typeof mockRunInTenantSchema>) =>
      mockRunInTenantSchema(...args),
  };
});

describe('BusinessHoursClosuresReadAdapter', () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const schemaName = 'tenant_demo';
  const adapter = new BusinessHoursClosuresReadAdapter({} as DataSource);
  const find = jest.fn();
  const getRepository = jest.fn(() => ({ find }));

  beforeEach(() => {
    jest.clearAllMocks();
    mockRunInTenantSchema.mockImplementation(async (_dataSource, _schemaName, callback) =>
      callback({ manager: { getRepository } }),
    );
  });

  it('lee solo los cierres del tenant en su esquema y los expande al rango', async () => {
    find.mockResolvedValue([
      {
        id: 'e-1',
        organizationSiteId: null,
        exceptionDate: '2000-12-25',
        isRecurring: true,
        isOpen: false,
        name: 'Navidad',
      },
    ]);

    await expect(
      adapter.listClosures({
        tenantId,
        schemaName,
        from: '2026-12-24',
        to: '2026-12-26',
        organizationSiteId: null,
      }),
    ).resolves.toEqual([{ date: '2026-12-25', name: 'Navidad' }]);
    expect(mockRunInTenantSchema).toHaveBeenCalledWith(
      expect.anything(),
      schemaName,
      expect.any(Function),
    );
    expect(getRepository).toHaveBeenCalledWith(OrganizationBusinessHoursException);
    expect(find).toHaveBeenCalledWith({ where: { tenantId, isOpen: false } });
  });

  it('sin cierres cargados responde una lista vacía', async () => {
    find.mockResolvedValue([]);
    await expect(
      adapter.listClosures({
        tenantId,
        schemaName,
        from: '2026-12-01',
        to: '2026-12-31',
        organizationSiteId: null,
      }),
    ).resolves.toEqual([]);
  });
});
