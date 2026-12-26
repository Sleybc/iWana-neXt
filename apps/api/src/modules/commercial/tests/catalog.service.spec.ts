import { BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { CatalogService } from '../services/catalog.service';
import { PlanActiveContractsCountReadPort } from '../ports/plan-active-contracts-count-read.port';
import { CatalogItemType, NetworkType, VatConcept } from '@iwana/shared';
import { CreateCatalogItemDto } from '../dto/create-catalog-item.dto';
import { PLAN_CATALOG_SORTABLE_FIELDS } from '../dto/catalog-query.dto';
import { PlanDetail } from '../entities/plan-detail.entity';
import { ProductDetail } from '../entities/product-detail.entity';
import {
  encodeActiveNameIdCursor,
  encodeCategoryRankNameIdCursor,
  encodeDateIdCursor,
  encodeNameIdCursor,
} from '../../../common/pagination/cursor-codec';
import { requestChangedFields } from '../../audit/audit-changed-fields';

const mockRunInTenantSchema = jest.fn();
const mockTenantContextGetOrThrow = jest.fn();

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db') as Record<string, unknown>;
  return {
    ...actual,
    runInTenantSchema: (...args: Parameters<typeof mockRunInTenantSchema>) =>
      mockRunInTenantSchema(...args),
    TenantContext: {
      getOrThrow: () => mockTenantContextGetOrThrow(),
    },
  };
});

/** Mock de QueryBuilder para findAll cursor/page */
const buildQueryBuilderMock = (items: unknown[], total: number) => {
  const qb = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    offset: jest.fn().mockReturnThis(),
    leftJoin: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(),
    clone: jest.fn(),
    getCount: jest.fn().mockResolvedValue(total),
    getMany: jest.fn().mockResolvedValue(items),
  };
  qb.clone.mockReturnValue(qb);
  return qb;
};

function hydrateQueryBuilder(details: {
  pd?: unknown[];
  prd?: unknown[];
  sd?: unknown[];
  ph?: unknown[];
  list?: ReturnType<typeof buildQueryBuilderMock>;
}) {
  return (_entity: unknown, alias?: string) => {
    if (!alias || alias === 'ci') {
      return details.list ?? buildQueryBuilderMock([], 0);
    }
    const qb = buildQueryBuilderMock([], 0);
    if (alias === 'pd') qb.getMany.mockResolvedValue(details.pd ?? []);
    else if (alias === 'prd') qb.getMany.mockResolvedValue(details.prd ?? []);
    else if (alias === 'sd') qb.getMany.mockResolvedValue(details.sd ?? []);
    else if (alias === 'ph') qb.getMany.mockResolvedValue(details.ph ?? []);
    return qb;
  };
}

describe('CatalogService', () => {
  let service: CatalogService;
  const mockEventEmitter = { emit: jest.fn() };
  const activeContractsCountPort = { countActiveByPlanIds: jest.fn() };
  const tenantCtx = { tenantId: 'ten-1', schemaName: 'tenant_test' };

  beforeEach(async () => {
    activeContractsCountPort.countActiveByPlanIds.mockReset().mockResolvedValue(new Map());
    mockTenantContextGetOrThrow.mockReturnValue(tenantCtx);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CatalogService,
        { provide: PlanActiveContractsCountReadPort, useValue: activeContractsCountPort },
        { provide: DataSource, useValue: {} },
        { provide: EventEmitter2, useValue: mockEventEmitter },
      ],
    }).compile();

    service = module.get<CatalogService>(CatalogService);
  });

  describe('findAll', () => {
    it('retorna items paginados con meta.nextCursor y total', async () => {
      const items = [{ id: 'item-1', name: 'Plan Básico', type: CatalogItemType.PLAN }];
      const listQb = buildQueryBuilderMock(items, 1);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: hydrateQueryBuilder({
              list: listQb,
              pd: [
                {
                  itemId: 'item-1',
                  downloadSpeedMbps: 100,
                  uploadSpeedMbps: 100,
                  technology: 'FTTH',
                  installationRule: 'ALWAYS',
                },
              ],
              ph: [{ itemId: 'item-1', basePrice: '89900.00', installationFee: '0.00' }],
            }),
          },
        }),
      );

      const result = await service.findAll({ limit: 10 } as any);
      expect(result.data).toHaveLength(1);
      expect(result.meta.total).toBe(1);
      expect(result.meta.nextCursor).toBeNull();
      expect(result.meta.mode).toBe('cursor');
      expect(result.meta.capabilities.randomAccess).toBe(true);
    });

    it('modo page emite ListMeta offset', async () => {
      const items = [{ id: 'item-1', name: 'Plan Básico', type: CatalogItemType.PLAN }];
      const qb = buildQueryBuilderMock(items, 42);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: hydrateQueryBuilder({
              list: qb,
              pd: [
                {
                  itemId: 'item-1',
                  downloadSpeedMbps: 100,
                  uploadSpeedMbps: 100,
                  technology: 'FTTH',
                },
              ],
              ph: [{ itemId: 'item-1', basePrice: '1000.00', installationFee: '0.00' }],
            }),
          },
        }),
      );

      const result = await service.findAll({ page: 2, limit: 10 } as any);
      expect(qb.offset).toHaveBeenCalledWith(10);
      expect(qb.limit).toHaveBeenCalledWith(10);
      expect(result.meta).toMatchObject({
        mode: 'page',
        page: 2,
        limit: 10,
        total: 42,
        totalPages: 5,
        hasMore: true,
      });
    });

    it('catálogo: honra limit=100 en modo page', async () => {
      const items = Array.from({ length: 100 }, (_, i) => ({
        id: `item-${i}`,
        name: `Plan ${i}`,
        type: CatalogItemType.PLAN,
      }));
      const qb = buildQueryBuilderMock(items, 250);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: hydrateQueryBuilder({
              list: qb,
              pd: items.map((item) => ({
                itemId: item.id,
                downloadSpeedMbps: 100,
                uploadSpeedMbps: 100,
                technology: 'FTTH',
              })),
              ph: items.map((item) => ({
                itemId: item.id,
                basePrice: '1000.00',
                installationFee: '0.00',
              })),
            }),
          },
        }),
      );

      const result = await service.findAll({ page: 1, limit: 100 } as any);
      expect(qb.offset).toHaveBeenCalledWith(0);
      expect(qb.limit).toHaveBeenCalledWith(100);
      expect(result.meta).toMatchObject({
        mode: 'page',
        page: 1,
        limit: 100,
        total: 250,
        totalPages: 3,
        hasMore: true,
      });
    });

    it('catálogo: acota limit=101 y limit=999 a 100', async () => {
      const qb = buildQueryBuilderMock([], 0);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { createQueryBuilder: () => qb } }),
      );

      await service.findAll({ page: 1, limit: 101 } as any);
      expect(qb.limit).toHaveBeenCalledWith(100);

      qb.limit.mockClear();
      await service.findAll({ page: 1, limit: 999 } as any);
      expect(qb.limit).toHaveBeenCalledWith(100);
    });

    it('catálogo: honra limit=5 en modo page', async () => {
      const qb = buildQueryBuilderMock([], 0);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { createQueryBuilder: () => qb } }),
      );

      await service.findAll({ page: 1, limit: 5 } as any);
      expect(qb.offset).toHaveBeenCalledWith(0);
      expect(qb.limit).toHaveBeenCalledWith(5);
    });

    it('rechaza page+cursor juntos', async () => {
      await expect(service.findAll({ page: 1, cursor: 'abc', limit: 10 } as any)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('hidrata la página con 4 queries batch independientes del limit', async () => {
      const items = Array.from({ length: 20 }, (_, i) => ({
        id: `item-${i}`,
        name: `Plan ${i}`,
        type: CatalogItemType.PLAN,
      }));
      const listQb = buildQueryBuilderMock(items, 20);
      const hydrateWheres: string[] = [];
      const createQueryBuilder = jest.fn((_entity: unknown, alias?: string) => {
        const qb = hydrateQueryBuilder({
          list: listQb,
          pd: items.map((item) => ({
            itemId: item.id,
            downloadSpeedMbps: 100,
            uploadSpeedMbps: 50,
            technology: 'FTTH',
            installationRule: 'ALWAYS',
          })),
          ph: items.map((item) => ({
            itemId: item.id,
            basePrice: '1000.00',
            installationFee: '0.00',
          })),
        })(_entity, alias);
        if (alias && alias !== 'ci') {
          const originalWhere = qb.where.bind(qb);
          qb.where = jest.fn((sql: string, ...rest: unknown[]) => {
            hydrateWheres.push(sql);
            return originalWhere(sql, ...rest);
          });
        }
        return qb;
      });
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { createQueryBuilder } }),
      );

      const result = await service.findAll({ limit: 20 } as any);

      expect(result.data).toHaveLength(20);
      expect(result.meta.mode).toBe('cursor');
      expect(createQueryBuilder).toHaveBeenCalledTimes(5);
      expect(createQueryBuilder.mock.calls.map((call) => call[1]).sort()).toEqual(
        ['ci', 'pd', 'ph', 'prd', 'sd'].sort(),
      );
      expect(hydrateWheres).toHaveLength(4);
      expect(hydrateWheres.every((sql) => sql.includes('ANY(:ids)'))).toBe(true);
      expect(result.data[0]).toEqual(
        expect.objectContaining({
          id: 'item-0',
          currentPrice: '1000.00',
          downloadSpeedMbps: 100,
        }),
      );
    });

    it('indica nextCursor cuando hay más ítems que el limit', async () => {
      const items = [
        { id: 'item-1', name: 'Plan A', type: CatalogItemType.PLAN },
        { id: 'item-2', name: 'Plan B', type: CatalogItemType.PLAN },
        { id: 'item-3', name: 'Plan C', type: CatalogItemType.PLAN },
      ];
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: hydrateQueryBuilder({
              list: buildQueryBuilderMock(items, 3),
              pd: items.map((item) => ({
                itemId: item.id,
                downloadSpeedMbps: 100,
                uploadSpeedMbps: 100,
                technology: 'FTTH',
              })),
              ph: items.map((item) => ({
                itemId: item.id,
                basePrice: '1000.00',
                installationFee: '0.00',
              })),
            }),
          },
        }),
      );

      const result = await service.findAll({ limit: 2 } as any);
      expect(result.data).toHaveLength(2);
      expect(result.meta.total).toBe(3);
      expect(result.meta.nextCursor).toBeTruthy();
    });

    it.each([
      ['RECENTLY_UPDATED', undefined],
      ['ACTIVE_NAME', undefined],
      ['CATEGORY_NAME', 'NETWORKING'],
      ['CATEGORY_NAME', undefined],
    ] as const)('genera nextCursor válido para sort=%s y categoría=%s', async (sort, category) => {
      const items = [
        {
          id: 'item-1',
          name: 'Elemento A',
          type: sort === 'CATEGORY_NAME' ? CatalogItemType.PRODUCT : CatalogItemType.PLAN,
          isActive: true,
          updatedAt: new Date('2026-10-01T00:00:00.000Z'),
        },
        {
          id: 'item-2',
          name: 'Elemento B',
          type: sort === 'CATEGORY_NAME' ? CatalogItemType.PRODUCT : CatalogItemType.PLAN,
          isActive: true,
          updatedAt: new Date('2026-10-02T00:00:00.000Z'),
        },
      ];
      const qb = buildQueryBuilderMock(items, 2);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: hydrateQueryBuilder({
              list: qb,
              prd: category ? [{ itemId: 'item-1', category }] : [],
            }),
          },
        }),
      );

      const result = await service.findAll({ sort, limit: 1 } as any);

      expect(result.data).toHaveLength(1);
      expect(result.meta.nextCursor).toBeTruthy();
    });

    it('aplica default limit 20 cuando se omite', async () => {
      const qb = buildQueryBuilderMock([], 0);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => qb,
            findOne: async () => null,
          },
        }),
      );

      await service.findAll({} as any);
      expect(qb.limit).toHaveBeenCalledWith(21); // limit+1
    });

    it('aplica missingPrice con NOT EXISTS de precio vigente RESIDENTIAL', async () => {
      const qb = buildQueryBuilderMock([], 0);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => qb,
            findOne: async () => null,
          },
        }),
      );

      await service.findAll({ missingPrice: true } as any);
      expect(qb.andWhere).toHaveBeenCalledWith('ci.is_active = true');
      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('NOT EXISTS'),
        expect.objectContaining({ missingPriceSegment: 'RESIDENTIAL' }),
      );
    });

    it('filtra ítems legacy sin concepto fiscal y los devuelve en la página', async () => {
      const legacyItem = {
        id: 'legacy-item',
        type: CatalogItemType.PRODUCT,
        name: 'Equipo heredado',
        vatConcept: null,
      };
      const qb = buildQueryBuilderMock([legacyItem], 1);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { createQueryBuilder: hydrateQueryBuilder({ list: qb }) } }),
      );

      const result = await service.findAll({ missingVatConcept: true });

      expect(qb.andWhere).toHaveBeenCalledWith('ci.vat_concept IS NULL');
      expect(result.data).toEqual([
        expect.objectContaining({ id: 'legacy-item', vatConcept: null }),
      ]);
    });

    it('combina filtros de negocio sin aplicar joins de otros tipos de ítem', async () => {
      const qb = buildQueryBuilderMock([], 0);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { createQueryBuilder: () => qb } }),
      );

      await service.findAll({
        type: CatalogItemType.PRODUCT,
        name: 'router',
        isActive: false,
        missingVatConcept: true,
        model: 'SALE',
      } as any);

      expect(qb.andWhere).toHaveBeenCalledWith('ci.type = :type', {
        type: CatalogItemType.PRODUCT,
      });
      expect(qb.andWhere).toHaveBeenCalledWith(
        'ci.name ILIKE :name ESCAPE :esc',
        expect.objectContaining({ name: '%router%' }),
      );
      expect(qb.andWhere).toHaveBeenCalledWith('ci.is_active = :isActive', { isActive: false });
      expect(qb.andWhere).toHaveBeenCalledWith('ci.vat_concept IS NULL');
      expect(qb.andWhere).toHaveBeenCalledWith('pd.is_loan = false');
      expect(qb.innerJoin).toHaveBeenCalledWith(expect.anything(), 'pd', 'pd.item_id = ci.id');
    });

    it.each([
      ['RECENTLY_UPDATED', encodeDateIdCursor('2026-10-01T00:00:00.000Z', 'item-1')],
      ['ACTIVE_NAME', encodeActiveNameIdCursor(true, 'Plan A', 'item-1')],
      ['CATEGORY_NAME', encodeCategoryRankNameIdCursor(4, 'Router', 'item-1')],
      [undefined, encodeNameIdCursor('Plan A', 'item-1')],
    ] as const)('aplica el cursor compuesto correspondiente para sort=%p', async (sort, cursor) => {
      const qb = buildQueryBuilderMock([], 0);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { createQueryBuilder: () => qb } }),
      );

      await service.findAll({ sort, cursor, limit: 10 } as any);

      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringMatching(/:(inv)?cursor/i),
        expect.any(Object),
      );
      expect(qb.orderBy).toHaveBeenCalled();
    });

    it('aplica category y model con join a product_details', async () => {
      const qb = buildQueryBuilderMock([], 0);
      (qb as any).innerJoin = jest.fn().mockReturnThis();
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => qb,
            findOne: async () => null,
          },
        }),
      );

      await service.findAll({
        category: 'NETWORKING',
        model: 'LOAN',
      } as any);

      expect((qb as any).innerJoin).toHaveBeenCalled();
      expect(qb.andWhere).toHaveBeenCalledWith('pd.category = :productCategory', {
        productCategory: 'NETWORKING',
      });
      expect(qb.andWhere).toHaveBeenCalledWith('pd.is_loan = true');
    });

    it('aplica charge con join a service_details', async () => {
      const qb = buildQueryBuilderMock([], 0);
      (qb as any).innerJoin = jest.fn().mockReturnValue(qb);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => qb,
            findOne: async () => null,
          },
        }),
      );

      await service.findAll({ charge: 'RECURRING' } as any);
      expect((qb as any).innerJoin).toHaveBeenCalled();
      expect(qb.andWhere).toHaveBeenCalledWith('sd.charge_type = :chargeType', {
        chargeType: 'RECURRING',
      });
    });

    it('sort ACTIVE_NAME ordena is_active DESC + name ASC', async () => {
      const qb = buildQueryBuilderMock([], 0);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => qb,
            findOne: async () => null,
          },
        }),
      );

      await service.findAll({ sort: 'ACTIVE_NAME' } as any);
      expect(qb.orderBy).toHaveBeenCalledWith('ci.is_active', 'DESC');
      expect(qb.addOrderBy).toHaveBeenCalledWith('ci.name', 'ASC');
      expect(qb.addOrderBy).toHaveBeenCalledWith('ci.id', 'ASC');
    });

    it('sort RECENTLY_UPDATED ordena updated_at DESC', async () => {
      const qb = buildQueryBuilderMock([], 0);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => qb,
            findOne: async () => null,
          },
        }),
      );

      await service.findAll({ sort: 'RECENTLY_UPDATED' } as any);
      expect(qb.orderBy).toHaveBeenCalledWith('ci.updated_at', 'DESC');
      expect(qb.addOrderBy).toHaveBeenCalledWith('ci.id', 'DESC');
    });

    it('sort CATEGORY_NAME hace leftJoin product_details y ordena por rank', async () => {
      const qb = buildQueryBuilderMock([], 0);
      (qb as any).leftJoin = jest.fn().mockReturnThis();
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => qb,
            findOne: async () => null,
          },
        }),
      );

      await service.findAll({ sort: 'CATEGORY_NAME' } as any);
      expect((qb as any).leftJoin).toHaveBeenCalled();
      expect(qb.orderBy).toHaveBeenCalledWith(expect.stringContaining('CASE'), 'ASC');
    });

    it('planes en modo page publican sortableFields y ordenan por name DESC', async () => {
      const qb = buildQueryBuilderMock([], 0);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => qb,
            findOne: async () => null,
          },
        }),
      );

      const result = await service.findAll({
        type: CatalogItemType.PLAN,
        page: 1,
        limit: 20,
        sortBy: 'name',
        sortDir: 'desc',
      } as any);

      expect(qb.orderBy).toHaveBeenCalledWith('ci.name', 'DESC');
      expect(qb.addOrderBy).toHaveBeenCalledWith('ci.id', 'DESC');
      expect(result.meta.capabilities.sortableFields).toEqual([...PLAN_CATALOG_SORTABLE_FIELDS]);
      expect(result.meta.sort).toEqual({ by: 'name', dir: 'desc' });
    });

    it('planes: sortBy de velocidad usa subconsulta a plan_details sin leftJoin', async () => {
      const qb = buildQueryBuilderMock([], 0);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => qb,
            findOne: async () => null,
          },
        }),
      );

      const result = await service.findAll({
        type: CatalogItemType.PLAN,
        page: 1,
        limit: 20,
        sortBy: 'downloadSpeedMbps',
        sortDir: 'asc',
      } as any);

      expect(qb.leftJoin).not.toHaveBeenCalled();
      expect(qb.orderBy).toHaveBeenCalledWith(
        expect.stringContaining('plan_details'),
        'ASC',
        'NULLS LAST',
      );
      expect(qb.orderBy).toHaveBeenCalledWith(
        expect.stringContaining('download_speed_mbps'),
        'ASC',
        'NULLS LAST',
      );
      expect(qb.addOrderBy).toHaveBeenCalledWith('ci.id', 'ASC');
      expect(result.meta.sort).toEqual({ by: 'downloadSpeedMbps', dir: 'asc' });
    });

    it('planes: sortBy de tecnología usa subconsulta a plan_details sin leftJoin', async () => {
      const qb = buildQueryBuilderMock([], 0);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => qb,
            findOne: async () => null,
          },
        }),
      );

      const result = await service.findAll({
        type: CatalogItemType.PLAN,
        page: 1,
        limit: 20,
        sortBy: 'technology',
        sortDir: 'desc',
      } as any);

      expect(qb.leftJoin).not.toHaveBeenCalled();
      expect(qb.orderBy).toHaveBeenCalledWith(
        expect.stringContaining('plan_details'),
        'DESC',
        'NULLS LAST',
      );
      expect(qb.orderBy).toHaveBeenCalledWith(
        expect.stringContaining('pld.technology'),
        'DESC',
        'NULLS LAST',
      );
      expect(qb.addOrderBy).toHaveBeenCalledWith('ci.id', 'DESC');
      expect(result.meta.sort).toEqual({ by: 'technology', dir: 'desc' });
    });

    it('planes: sortBy de precio usa subconsulta de precio vigente', async () => {
      const qb = buildQueryBuilderMock([], 0);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => qb,
            findOne: async () => null,
          },
        }),
      );

      await service.findAll({
        type: CatalogItemType.PLAN,
        page: 1,
        limit: 20,
        sortBy: 'basePrice',
        sortDir: 'desc',
      } as any);

      expect(qb.orderBy).toHaveBeenCalledWith(
        expect.stringContaining('catalog_price_history'),
        'DESC',
        'NULLS LAST',
      );
      expect(qb.orderBy).toHaveBeenCalledWith(
        expect.stringContaining('base_price'),
        'DESC',
        'NULLS LAST',
      );
    });

    it('planes: sortBy fuera de lista blanca conserva name ASC y sort=null', async () => {
      const qb = buildQueryBuilderMock([], 0);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => qb,
            findOne: async () => null,
          },
        }),
      );

      const result = await service.findAll({
        type: CatalogItemType.PLAN,
        page: 1,
        limit: 20,
        sortBy: 'hack',
        sortDir: 'asc',
      } as any);

      expect(qb.orderBy).toHaveBeenCalledWith('ci.name', 'ASC');
      expect(result.meta.sort).toBeNull();
      expect(result.meta.capabilities.sortableFields).toEqual([...PLAN_CATALOG_SORTABLE_FIELDS]);
    });

    it('modo page sin type PLAN no publica sortableFields de planes', async () => {
      const qb = buildQueryBuilderMock([], 0);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => qb,
            findOne: async () => null,
          },
        }),
      );

      const result = await service.findAll({
        type: CatalogItemType.PRODUCT,
        page: 1,
        limit: 20,
        sortBy: 'name',
        sortDir: 'asc',
      } as any);

      expect(result.meta.capabilities.sortableFields).toEqual([]);
      expect(result.meta.sort).toBeNull();
      expect(qb.orderBy).toHaveBeenCalledWith('ci.name', 'ASC');
    });

    it('modo cursor ignora sortBy y no publica sortableFields', async () => {
      const qb = buildQueryBuilderMock([], 0);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => qb,
            findOne: async () => null,
          },
        }),
      );

      const result = await service.findAll({
        type: CatalogItemType.PLAN,
        limit: 20,
        sortBy: 'name',
        sortDir: 'desc',
      } as any);

      expect(result.meta.mode).toBe('cursor');
      expect(result.meta.capabilities.sortableFields).toEqual([]);
      expect(qb.orderBy).toHaveBeenCalledWith('ci.name', 'ASC');
    });
  });

  describe('findOne', () => {
    it('lanza NotFoundException si ítem no existe', async () => {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => null } }),
      );

      await expect(service.findOne('non-existent')).rejects.toThrow(NotFoundException);
    });
  });

  describe('activeContractsCount (conteo de contratos activos por plan)', () => {
    const PLAN_A = '0aaaaaaa-0000-4000-8000-00000000000a';
    const PLAN_B = '0bbbbbbb-0000-4000-8000-00000000000b';
    const PRODUCT = '0ccccccc-0000-4000-8000-00000000000c';

    function mockPage(items: unknown[]) {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: hydrateQueryBuilder({
              list: buildQueryBuilderMock(items, items.length),
            }),
          },
        }),
      );
    }

    it('una sola consulta agrupada por página, solo con los planes, y 0 para el plan sin contratos', async () => {
      mockPage([
        { id: PLAN_A, type: CatalogItemType.PLAN, name: 'Plan A' },
        { id: PRODUCT, type: CatalogItemType.PRODUCT, name: 'Router' },
        { id: PLAN_B, type: CatalogItemType.PLAN, name: 'Plan B' },
      ]);
      activeContractsCountPort.countActiveByPlanIds.mockResolvedValue(new Map([[PLAN_A, 3]]));

      const result = await service.findAll({ limit: 10 } as any);

      expect(activeContractsCountPort.countActiveByPlanIds).toHaveBeenCalledTimes(1);
      expect(activeContractsCountPort.countActiveByPlanIds).toHaveBeenCalledWith([PLAN_A, PLAN_B]);
      const byId = new Map(result.data.map((row) => [row.id, row]));
      expect(byId.get(PLAN_A)?.activeContractsCount).toBe(3);
      expect(byId.get(PLAN_B)?.activeContractsCount).toBe(0);
      expect(byId.get(PRODUCT)).not.toHaveProperty('activeContractsCount');
    });

    it('una página sin planes no paga la consulta', async () => {
      mockPage([{ id: PRODUCT, type: CatalogItemType.PRODUCT, name: 'Router' }]);

      await service.findAll({ limit: 10 } as any);

      expect(activeContractsCountPort.countActiveByPlanIds).not.toHaveBeenCalled();
    });

    it('si el puerto falla, los planes llevan null, el listado responde y el log no lleva ids', async () => {
      mockPage([{ id: PLAN_A, type: CatalogItemType.PLAN, name: 'Plan A' }]);
      activeContractsCountPort.countActiveByPlanIds.mockRejectedValue(
        Object.assign(new Error(`falló ${PLAN_A}`), { driverError: { code: '42P01' } }),
      );
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

      const result = await service.findAll({ limit: 10 } as any);

      expect(result.data).toHaveLength(1);
      expect(result.data[0]?.activeContractsCount).toBeNull();
      const logged = warn.mock.calls.map((call) => String(call[0])).join('\n');
      expect(logged).toContain('active_contracts_count_failed');
      expect(logged).toContain('sqlstate=42P01');
      expect(logged).not.toContain(PLAN_A);
      expect(logged).not.toContain('falló');
      warn.mockRestore();
    });

    it('lee el conteo después de cerrar la transacción del listado', async () => {
      const order: string[] = [];
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) => {
        const out = await cb({
          manager: {
            createQueryBuilder: hydrateQueryBuilder({
              list: buildQueryBuilderMock(
                [{ id: PLAN_A, type: CatalogItemType.PLAN, name: 'A' }],
                1,
              ),
            }),
          },
        });
        order.push('transacción cerrada');
        return out;
      });
      activeContractsCountPort.countActiveByPlanIds.mockImplementation(async () => {
        order.push('puerto');
        return new Map();
      });

      await service.findAll({ limit: 10 } as any);

      expect(order).toEqual(['transacción cerrada', 'puerto']);
    });

    it('GET por id: el plan trae el conteo y un producto no', async () => {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async () => ({ id: PLAN_A, type: CatalogItemType.PLAN, name: 'Plan A' }),
            createQueryBuilder: hydrateQueryBuilder({}),
          },
        }),
      );
      activeContractsCountPort.countActiveByPlanIds.mockResolvedValue(new Map([[PLAN_A, 5]]));
      expect((await service.findOne(PLAN_A)).activeContractsCount).toBe(5);

      activeContractsCountPort.countActiveByPlanIds.mockClear();
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async () => ({ id: PRODUCT, type: CatalogItemType.PRODUCT, name: 'Router' }),
            createQueryBuilder: hydrateQueryBuilder({}),
          },
        }),
      );
      const product = await service.findOne(PRODUCT);
      expect(product).not.toHaveProperty('activeContractsCount');
      expect(activeContractsCountPort.countActiveByPlanIds).not.toHaveBeenCalled();
    });
  });

  describe('create', () => {
    it('rechaza un ítem nuevo sin vatConcept', async () => {
      await expect(
        service.create({
          type: CatalogItemType.PRODUCT,
          name: 'Producto sin concepto',
        } as unknown as CreateCatalogItemDto),
      ).rejects.toThrow(BadRequestException);
    });

    it('crea un plan con detalle de velocidades', async () => {
      const dto = {
        type: CatalogItemType.PLAN,
        name: 'Plan Fibra 100MB',
        vatConcept: VatConcept.INTERNET_ACCESS,
        downloadSpeedMbps: 100,
        uploadSpeedMbps: 20,
        technology: 'FIBER',
        installationRule: 'FIRST_MONTH_FREE',
      };
      const savedDetail = { id: 'det-1', itemId: 'item-1', downloadSpeedMbps: 100 };

      const managerCreate = jest.fn((_entity: unknown, data: Record<string, unknown>) => ({
        ...data,
        id: 'item-1',
      }));
      const managerSave = jest.fn().mockResolvedValue(savedDetail);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            // create devuelve el objeto con id simulado
            create: managerCreate,
            save: managerSave,
            findOne: async (entity: { name?: string }) => {
              if (entity?.name === 'PlanDetail') {
                return savedDetail;
              }

              return {
                itemId: 'item-1',
                basePrice: '0.00',
                installationFee: '0.00',
              };
            },
          },
        }),
      );

      const result = await service.create(dto as any);
      expect(result.id).toBe('item-1');
      expect(result.vatConcept).toBe(VatConcept.INTERNET_ACCESS);
      expect(result.networkType).toBe(NetworkType.FIXED);
      expect(managerCreate).toHaveBeenCalledWith(
        PlanDetail,
        expect.objectContaining({ itemId: 'item-1', networkType: NetworkType.FIXED }),
      );
      expect(managerSave).toHaveBeenCalledTimes(2);
    });

    it('lanza BadRequestException si tipo PLAN no incluye velocidades', async () => {
      const dto = {
        type: CatalogItemType.PLAN,
        name: 'Plan incompleto',
        vatConcept: VatConcept.INTERNET_ACCESS,
        // sin downloadSpeedMbps
      };

      await expect(service.create(dto as any)).rejects.toThrow(BadRequestException);
    });

    it('crea un producto con categoria y flags correctos', async () => {
      const dto = {
        type: CatalogItemType.PRODUCT,
        name: 'Router WiFi 6',
        vatConcept: VatConcept.EQUIPMENT_SALE,
        category: 'NETWORKING',
        isLoan: true,
        requiresInventory: true,
      };
      const savedItem = { id: 'item-2', type: CatalogItemType.PRODUCT, name: dto.name };

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            create: (_entity: unknown, data: Record<string, unknown>) => ({
              ...data,
              id: 'item-2',
            }),
            save: jest.fn().mockResolvedValue(savedItem),
            findOne: async () => null,
          },
        }),
      );

      const result = await service.create(dto as any);
      expect(result.id).toBe('item-2');
    });

    it('crea producto de venta con flags conservadores cuando se omiten', async () => {
      const create = jest.fn((_entity: unknown, data: Record<string, unknown>) => ({
        ...data,
        id: 'item-sale',
      }));
      const save = jest.fn().mockResolvedValue({ id: 'item-sale' });
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, cb) =>
        cb({ manager: { create, save } }),
      );

      const result = await service.create({
        type: CatalogItemType.PRODUCT,
        name: 'Router de venta',
        vatConcept: VatConcept.EQUIPMENT_SALE,
        category: 'NETWORKING',
      } as any);

      expect(result.id).toBe('item-sale');
      expect(create).toHaveBeenCalledWith(
        ProductDetail,
        expect.objectContaining({ isLoan: false, requiresInventory: false }),
      );
    });

    it('lanza BadRequestException si tipo PRODUCT no incluye category', async () => {
      const dto = {
        type: CatalogItemType.PRODUCT,
        name: 'Producto sin categoría',
        vatConcept: VatConcept.EQUIPMENT_SALE,
      };
      await expect(service.create(dto as any)).rejects.toThrow(BadRequestException);
    });

    it('crea un servicio adicional con chargeType', async () => {
      const dto = {
        type: CatalogItemType.SERVICE,
        name: 'IP Pública',
        vatConcept: VatConcept.INDEPENDENT_SERVICE,
        chargeType: 'RECURRING',
      };
      const savedItem = { id: 'item-3', type: CatalogItemType.SERVICE, name: dto.name };

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            create: (_entity: unknown, data: Record<string, unknown>) => ({
              ...data,
              id: 'item-3',
            }),
            save: jest.fn().mockResolvedValue(savedItem),
            findOne: async () => null,
          },
        }),
      );

      const result = await service.create(dto as any);
      expect(result.id).toBe('item-3');
    });

    it('lanza BadRequestException si tipo SERVICE no incluye chargeType', async () => {
      const dto = {
        type: CatalogItemType.SERVICE,
        name: 'Servicio sin tipo',
        vatConcept: VatConcept.INDEPENDENT_SERVICE,
      };
      await expect(service.create(dto as any)).rejects.toThrow(BadRequestException);
    });
  });

  describe('findOne', () => {
    it('retorna ítem hidratado con detalle de plan cuando existe', async () => {
      const item = {
        id: 'item-1',
        type: CatalogItemType.PLAN,
        name: 'Plan 100MB',
        tenantId: 'ten-1',
      };

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async () => item,
            createQueryBuilder: hydrateQueryBuilder({
              pd: [
                {
                  itemId: 'item-1',
                  downloadSpeedMbps: 100,
                  uploadSpeedMbps: 20,
                  technology: 'FTTH',
                  installationRule: 'ALWAYS',
                },
              ],
              ph: [{ itemId: 'item-1', basePrice: '89900.00', installationFee: '0.00' }],
            }),
          },
        }),
      );

      const result = await service.findOne('item-1');
      expect(result.id).toBe('item-1');
    });

    it('retorna ítem SERVICE hidratado con precio vigente cuando existe', async () => {
      const item = {
        id: 'item-service-1',
        type: CatalogItemType.SERVICE,
        name: 'IP Pública fija',
        tenantId: 'ten-1',
      };

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async () => item,
            createQueryBuilder: hydrateQueryBuilder({
              sd: [{ itemId: 'item-service-1', chargeType: 'RECURRING' }],
              ph: [{ itemId: 'item-service-1', basePrice: '25000.00', installationFee: '5000.00' }],
            }),
          },
        }),
      );

      const result = await service.findOne('item-service-1');
      expect(result.id).toBe('item-service-1');
      expect(result.chargeType).toBe('RECURRING');
      expect(result.currentPrice).toBe('25000.00');
      expect(result.installationFee).toBe('5000.00');
    });
  });

  describe('update', () => {
    it('preserva el concepto fiscal cuando el PATCH omite campos opcionales', async () => {
      mockRunInTenantSchema.mockReset();
      const item = {
        id: 'plan-1',
        type: CatalogItemType.PLAN,
        name: 'Plan Fibra',
        vatConcept: VatConcept.INTERNET_ACCESS,
        isActive: true,
        tenantId: 'ten-1',
      };
      const update = jest.fn();
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async () => item,
            save: async (_entity: unknown, entity: unknown) => entity,
            update,
            createQueryBuilder: hydrateQueryBuilder({}),
          },
        }),
      );

      const result = await service.update('plan-1', {});

      expect(result.vatConcept).toBe(VatConcept.INTERNET_ACCESS);
      expect(update).not.toHaveBeenCalled();
      expect(item.isActive).toBe(true);
    });

    it('actualiza un plan y retorna ítem hidratado', async () => {
      const item = {
        id: 'item-1',
        type: CatalogItemType.PLAN,
        name: 'Plan viejo',
        vatConcept: null,
        isActive: true,
        tenantId: 'ten-1',
      };
      const updateMock = jest.fn().mockResolvedValue({ affected: 1 });
      const saveMock = jest.fn().mockResolvedValue(item);

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async (entity: { name?: string }, _opts: unknown) => {
              if ((entity as { name?: string })?.name === 'PlanDetail') {
                return {
                  itemId: 'item-1',
                  downloadSpeedMbps: 100,
                  technology: 'FTTH',
                  installationRule: 'ALWAYS',
                  networkType: NetworkType.FIXED,
                };
              }
              if ((entity as { name?: string })?.name === 'CatalogPriceHistory') {
                return { basePrice: '89900.00', installationFee: '0.00' };
              }
              return item;
            },
            save: saveMock,
            update: updateMock,
            createQueryBuilder: hydrateQueryBuilder({
              pd: [
                {
                  itemId: 'item-1',
                  downloadSpeedMbps: 100,
                  technology: 'FTTH',
                  installationRule: 'ALWAYS',
                  networkType: NetworkType.FIXED,
                },
              ],
              ph: [{ itemId: 'item-1', basePrice: '89900.00', installationFee: '0.00' }],
            }),
          },
        }),
      );

      const result = await service.update('item-1', {
        name: 'Plan nuevo',
        downloadSpeedMbps: 200,
        vatConcept: VatConcept.INTERNET_ACCESS,
        networkType: NetworkType.MOBILE,
      } as any);
      expect(saveMock).toHaveBeenCalled();
      expect(saveMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ vatConcept: VatConcept.INTERNET_ACCESS }),
      );
      expect(updateMock).toHaveBeenCalled();
      expect(updateMock).toHaveBeenCalledWith(
        PlanDetail,
        { itemId: 'item-1' },
        expect.objectContaining({ networkType: NetworkType.MOBILE }),
      );
      expect(result).toBeDefined();
    });

    it('actualiza un producto y llama update en ProductDetail', async () => {
      const item = {
        id: 'item-2',
        type: CatalogItemType.PRODUCT,
        name: 'Router',
        isActive: true,
        tenantId: 'ten-1',
      };
      const updateMock = jest.fn().mockResolvedValue({ affected: 1 });
      const saveMock = jest.fn().mockResolvedValue(item);

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async (entity: { name?: string }, _opts: unknown) => {
              if ((entity as { name?: string })?.name === 'ProductDetail') {
                return { itemId: 'item-2', isLoan: false, category: 'NETWORKING' };
              }
              if ((entity as { name?: string })?.name === 'CatalogPriceHistory') {
                return null;
              }
              return item;
            },
            save: saveMock,
            update: updateMock,
            createQueryBuilder: hydrateQueryBuilder({
              prd: [{ itemId: 'item-2', isLoan: false, category: 'NETWORKING' }],
            }),
          },
        }),
      );

      await service.update('item-2', { isLoan: true, category: 'CPE' } as any);
      expect(updateMock).toHaveBeenCalled();
    });

    it('actualiza un servicio y llama update en ServiceDetail', async () => {
      const item = {
        id: 'item-3',
        type: CatalogItemType.SERVICE,
        name: 'IP Pública',
        isActive: true,
        tenantId: 'ten-1',
      };
      const updateMock = jest.fn().mockResolvedValue({ affected: 1 });
      const saveMock = jest.fn().mockResolvedValue(item);

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async (entity: { name?: string }, _opts: unknown) => {
              if ((entity as { name?: string })?.name === 'ServiceDetail') {
                return { itemId: 'item-3', chargeType: 'RECURRING' };
              }
              if ((entity as { name?: string })?.name === 'CatalogPriceHistory') {
                return null;
              }
              return item;
            },
            save: saveMock,
            update: updateMock,
            createQueryBuilder: hydrateQueryBuilder({
              sd: [{ itemId: 'item-3', chargeType: 'RECURRING' }],
            }),
          },
        }),
      );

      await service.update('item-3', { chargeType: 'ON_DEMAND' } as any);
      expect(updateMock).toHaveBeenCalled();
    });

    it('emite evento ITEM_DEACTIVATED cuando isActive cambia de true a false', async () => {
      const item = {
        id: 'item-1',
        type: CatalogItemType.PLAN,
        name: 'Plan A',
        isActive: true,
        tenantId: 'ten-1',
      };
      const saveMock = jest.fn().mockResolvedValue({ ...item, isActive: false });

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async (entity: { name?: string }, _opts: unknown) => {
              if ((entity as { name?: string })?.name === 'PlanDetail') {
                return {
                  itemId: 'item-1',
                  downloadSpeedMbps: 100,
                  technology: 'FTTH',
                  installationRule: 'ALWAYS',
                };
              }
              if ((entity as { name?: string })?.name === 'CatalogPriceHistory') {
                return null;
              }
              return item;
            },
            save: saveMock,
            update: jest.fn().mockResolvedValue({ affected: 1 }),
            createQueryBuilder: hydrateQueryBuilder({
              pd: [
                {
                  itemId: 'item-1',
                  downloadSpeedMbps: 100,
                  technology: 'FTTH',
                  installationRule: 'ALWAYS',
                },
              ],
            }),
          },
        }),
      );

      await service.update('item-1', { isActive: false } as any);
      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        expect.stringContaining('deactivated'),
        expect.objectContaining({ itemId: 'item-1' }),
      );
    });

    it('lanza NotFoundException si ítem no existe en update', async () => {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => null } }),
      );

      await expect(service.update('non-existent', {} as any)).rejects.toThrow(NotFoundException);
    });
  });

  describe('remove', () => {
    it('soft-delete: setea deletedAt e isActive=false', async () => {
      const item = { id: 'item-1', isActive: true, deletedAt: null };
      const saveMock = jest
        .fn()
        .mockResolvedValue({ ...item, isActive: false, deletedAt: expect.any(Date) });

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async () => item,
            save: saveMock,
          },
        }),
      );

      await service.remove('item-1');
      // TypeORM QueryRunner: save se llama con (EntityClass, data)
      expect(saveMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ isActive: false }),
      );
    });

    it('lanza NotFoundException si ítem no existe en remove', async () => {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => null } }),
      );

      await expect(service.remove('non-existent')).rejects.toThrow(NotFoundException);
    });
  });

  describe('searchForPicker', () => {
    const buildPickerQueryBuilder = (items: unknown[], total: number, planDetails?: unknown[]) => {
      const listQb = buildQueryBuilderMock(items, total);
      return {
        listQb,
        createQueryBuilder: (_entity: unknown, alias?: string) => {
          if (!alias || alias === 'ci') {
            return listQb;
          }
          const detailQb = buildQueryBuilderMock([], 0);
          if (alias === 'pd') detailQb.getMany.mockResolvedValue(planDetails ?? []);
          return detailQb;
        },
      };
    };

    it.each(['', undefined])(
      'con q=%p devuelve top-N de planes activos con sublabel enriquecido (ordenado por nombre, máx 20)',
      async (q) => {
        const items = [
          { id: 'plan-1', name: 'Plan A', isActive: true, type: CatalogItemType.PLAN },
          { id: 'plan-2', name: 'Plan B', isActive: true, type: CatalogItemType.PLAN },
        ];
        const { listQb, createQueryBuilder } = buildPickerQueryBuilder(items, 2, [
          {
            itemId: 'plan-1',
            downloadSpeedMbps: 120,
            uploadSpeedMbps: 60,
            technology: 'Fibra Optica',
          },
          {
            itemId: 'plan-2',
            downloadSpeedMbps: 40,
            uploadSpeedMbps: 20,
            technology: 'Radio Enlace',
          },
        ]);
        mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
          cb({ manager: { createQueryBuilder } }),
        );

        const result = await service.searchForPicker({ type: CatalogItemType.PLAN, q });

        expect(mockRunInTenantSchema).toHaveBeenCalled();
        expect(listQb.andWhere).toHaveBeenCalledWith('ci.type = :type', {
          type: CatalogItemType.PLAN,
        });
        expect(listQb.andWhere).toHaveBeenCalledWith('ci.is_active = :isActive', {
          isActive: true,
        });
        expect(listQb.leftJoin).toHaveBeenCalledWith(PlanDetail, 'pd', 'pd.item_id = ci.id');
        expect(listQb.andWhere).toHaveBeenCalledWith(
          '(ci.name ILIKE :like ESCAPE :esc OR pd.technology ILIKE :like ESCAPE :esc)',
          { like: '%%', esc: '\\' },
        );
        expect(listQb.orderBy).toHaveBeenCalledWith('ci.name', 'ASC');
        expect(listQb.take).toHaveBeenCalledWith(20);
        expect(result).toEqual({
          data: [
            { id: 'plan-1', label: 'Plan A', sublabel: 'Fibra Optica · ↓120Mbps · ↑60Mbps' },
            { id: 'plan-2', label: 'Plan B', sublabel: 'Radio Enlace · ↓40Mbps · ↑20Mbps' },
          ],
          total: 2,
        });
      },
    );

    it('busca planes por tecnología y mapea sublabel con detalle del plan', async () => {
      const items = [
        {
          id: 'plan-1',
          name: 'Plan Alto',
          isActive: true,
          type: CatalogItemType.PLAN,
        },
      ];
      const { createQueryBuilder } = buildPickerQueryBuilder(items, 1, [
        {
          itemId: 'plan-1',
          downloadSpeedMbps: 120,
          uploadSpeedMbps: 60,
          technology: 'Fibra Optica',
        },
      ]);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { createQueryBuilder } }),
      );

      const result = await service.searchForPicker({
        type: CatalogItemType.PLAN,
        q: 'fibra',
        limit: 20,
      });

      expect(result.total).toBe(1);
      expect(result.data).toEqual([
        { id: 'plan-1', label: 'Plan Alto', sublabel: 'Fibra Optica · ↓120Mbps · ↑60Mbps' },
      ]);
    });

    it('devuelve lista vacía sin error cuando q no coincide (evita IN () vacío)', async () => {
      const { listQb, createQueryBuilder } = buildPickerQueryBuilder([], 0);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { createQueryBuilder } }),
      );

      const result = await service.searchForPicker({
        type: CatalogItemType.PLAN,
        q: 'zzz-no-existe',
      });

      expect(result).toEqual({ data: [], total: 0 });
      expect(listQb.getMany).toHaveBeenCalled();
      expect(listQb.clone).toHaveBeenCalled();
    });

    it('busca productos solo por nombre y conserva sublabel Activo/Inactivo sin join', async () => {
      const items = [
        { id: 'prod-1', name: 'Router wifi', isActive: true, type: CatalogItemType.PRODUCT },
        { id: 'prod-2', name: 'Router mesh', isActive: true, type: CatalogItemType.PRODUCT },
      ];
      const { listQb, createQueryBuilder } = buildPickerQueryBuilder(items, 2);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { createQueryBuilder } }),
      );

      const result = await service.searchForPicker({ type: CatalogItemType.PRODUCT, q: 'router' });

      expect(listQb.leftJoin).not.toHaveBeenCalled();
      expect(listQb.andWhere).toHaveBeenCalledWith('ci.name ILIKE :like ESCAPE :esc', {
        like: '%router%',
        esc: '\\',
      });
      expect(result).toEqual({
        data: [
          { id: 'prod-1', label: 'Router wifi', sublabel: 'Activo' },
          { id: 'prod-2', label: 'Router mesh', sublabel: 'Activo' },
        ],
        total: 2,
      });
    });

    it('usa sublabel Inactivo para un producto inactivo del resultado', async () => {
      const items = [
        {
          id: 'prod-archived',
          name: 'Router retirado',
          isActive: false,
          type: CatalogItemType.PRODUCT,
        },
      ];
      const { createQueryBuilder } = buildPickerQueryBuilder(items, 1);
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, cb) =>
        cb({ manager: { createQueryBuilder } }),
      );

      const result = await service.searchForPicker({ type: CatalogItemType.PRODUCT, q: 'router' });

      expect(result.data).toEqual([
        { id: 'prod-archived', label: 'Router retirado', sublabel: 'Inactivo' },
      ]);
    });
  });

  describe('auditoría: campos cambiados', () => {
    it.each([
      ['campo ordinario', { name: 'Otro' }, ['name']],
      ['desactivar', { isActive: false }, ['isActive']],
      ['mismo valor', { name: 'Plan', isActive: true }, []],
    ])('%s', async (_name, dto, expected) => {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async () => ({
              id: 'item-1',
              type: CatalogItemType.PLAN,
              name: 'Plan',
              isActive: true,
              tenantId: 'ten-1',
            }),
            save: async (_entity: unknown, value: unknown) => value,
            update: jest.fn(),
            createQueryBuilder: hydrateQueryBuilder({}),
          },
        }),
      );
      const result = await service.update('item-1', dto as any);

      expect(requestChangedFields(dto, result)).toEqual(expected);
    });
  });
});
