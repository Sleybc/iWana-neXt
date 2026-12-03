import { TenantContext, runInTenantSchema } from '@iwana/db';
import { OrganizationSiteType } from '@iwana/shared';
import { DataSource } from 'typeorm';
import type { OrganizationService } from '../organization.service';
import { OrganizationSiteReadAdapter } from './organization-site-read.adapter';

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db');
  return {
    ...actual,
    TenantContext: { getOrThrow: jest.fn() },
    runInTenantSchema: jest.fn(),
  };
});

describe('OrganizationSiteReadAdapter', () => {
  const listByCapabilityForTenant = jest.fn();
  const adapter = new OrganizationSiteReadAdapter(
    { listByCapabilityForTenant } as unknown as OrganizationService,
    {} as DataSource,
  );

  function withManager(manager: object) {
    (runInTenantSchema as jest.Mock).mockImplementation(
      async (_ds: unknown, _schema: string, cb: (qr: { manager: object }) => unknown) =>
        cb({ manager }),
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
    (TenantContext.getOrThrow as jest.Mock).mockReturnValue({
      tenantId: 'tenant-1',
      schemaName: 'tenant_one',
    });
  });

  it('delega listByCapability en el servicio', async () => {
    listByCapabilityForTenant.mockResolvedValue([{ id: 's1' }]);
    const input = { tenantId: 'tenant-1', capability: 'NOC' } as never;
    await expect(adapter.listByCapability(input)).resolves.toEqual([{ id: 's1' }]);
    expect(listByCapabilityForTenant).toHaveBeenCalledWith(input);
  });

  it('findReferenceById devuelve id y estado, y null si la sede no es del tenant', async () => {
    const findOne = jest
      .fn()
      .mockResolvedValueOnce({ id: 's1', isActive: true, name: 'no sale' })
      .mockResolvedValueOnce(null);
    withManager({ findOne });

    await expect(adapter.findReferenceById('s1')).resolves.toEqual({ id: 's1', isActive: true });
    expect(findOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ where: { id: 's1', tenantId: 'tenant-1' } }),
    );
    await expect(adapter.findReferenceById('otra')).resolves.toBeNull();
  });

  it('findRouterSummaryById proyecta nombre, tipo y estado, o null', async () => {
    const findOne = jest
      .fn()
      .mockResolvedValueOnce({
        id: 's1',
        name: 'Norte',
        siteType: OrganizationSiteType.OFFICE,
        isActive: false,
      })
      .mockResolvedValueOnce(null);
    withManager({ findOne });

    await expect(adapter.findRouterSummaryById('s1')).resolves.toEqual({
      name: 'Norte',
      siteType: OrganizationSiteType.OFFICE,
      isActive: false,
    });
    await expect(adapter.findRouterSummaryById('x')).resolves.toBeNull();
  });

  it('findRouterSummariesByIds deduplica, no consulta con lista vacía y proyecta', async () => {
    const find = jest
      .fn()
      .mockResolvedValue([
        { id: 's1', name: 'Norte', siteType: OrganizationSiteType.OFFICE, isActive: true },
      ]);
    withManager({ find });

    await expect(adapter.findRouterSummariesByIds([])).resolves.toEqual([]);
    expect(find).not.toHaveBeenCalled();

    const result = await adapter.findRouterSummariesByIds(['s1', 's1']);
    expect(result).toEqual([
      { id: 's1', name: 'Norte', siteType: OrganizationSiteType.OFFICE, isActive: true },
    ]);
    expect(find).toHaveBeenCalledTimes(1);
  });

  describe('listRouterOptions', () => {
    function builderMock(total: number, rows: unknown[]) {
      const builder = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        clone: jest.fn(),
        getCount: jest.fn().mockResolvedValue(total),
        getMany: jest.fn().mockResolvedValue(rows),
      };
      builder.clone.mockReturnValue(builder);
      return builder;
    }

    it('alcance de empresa: sin filtro de sedes, con paginación', async () => {
      const row = {
        id: 's1',
        name: 'Norte',
        siteType: OrganizationSiteType.OFFICE,
        isActive: true,
      };
      const builder = builderMock(11, [row]);
      withManager({ createQueryBuilder: () => builder });

      const result = await adapter.listRouterOptions({
        page: 2,
        limit: 10,
        scope: { kind: 'COMPANY' },
      } as never);

      expect(builder.andWhere).not.toHaveBeenCalled();
      expect(builder.skip).toHaveBeenCalledWith(10);
      expect(builder.take).toHaveBeenCalledWith(10);
      expect(result.data).toEqual([row]);
      expect(result.meta).toMatchObject({ total: 11 });
    });

    it('alcance por sedes: filtra por los ids dados', async () => {
      const builder = builderMock(1, []);
      withManager({ createQueryBuilder: () => builder });

      await adapter.listRouterOptions({
        page: 1,
        limit: 10,
        scope: { kind: 'SITE_IDS', siteIds: ['s1', 's2'] },
      } as never);

      expect(builder.andWhere).toHaveBeenCalledWith('site.id IN (:...siteIds)', {
        siteIds: ['s1', 's2'],
      });
    });

    it('alcance por sedes vacío: no devuelve ninguna sede', async () => {
      const builder = builderMock(0, []);
      withManager({ createQueryBuilder: () => builder });

      const result = await adapter.listRouterOptions({
        page: 1,
        limit: 10,
        scope: { kind: 'SITE_IDS', siteIds: [] },
      } as never);

      expect(builder.andWhere).toHaveBeenCalledWith('1 = 0');
      expect(result.data).toEqual([]);
    });
  });
});
