import {
  INestApplication,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { runInTenantSchema } from '@iwana/db';
import { StockLocationType, UserRole } from '@iwana/shared';
import { createGlobalValidationPipe } from '../../../common/pipes/global-validation.pipe';
import { TemplatePermissionsGuard } from '../../access-control/tests/template-permissions-guard';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { StockOverviewService } from '../services/stock-overview.service';
import { InventoryController } from '../inventory.controller';

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: {
    getOrThrow: jest.fn(() => ({ tenantId: 'tenant-001', schemaName: 'tenant_001' })),
  },
  runInTenantSchema: jest.fn(),
}));

const ITEM_ID = '7f1f9a3e-2b7a-4c7e-9d55-0d6b0a8c1f10';

function withQuery(...results: unknown[][]) {
  const query = jest.fn();
  for (const result of results) {
    query.mockResolvedValueOnce(result);
  }
  jest
    .mocked(runInTenantSchema)
    .mockImplementation(async (_ds, _schema, fn) => fn({ manager: { query } } as never));
  return query;
}

const service = () => new StockOverviewService({} as DataSource);

const listQuery = {
  sortBy: 'urgency' as const,
  sortDir: 'asc' as const,
  page: 1,
  limit: 20,
};

const counts = { all: 7, belowMinimum: 3, belowReorder: 2, ok: 2, out: 1 };

describe('existencias agregadas · servicio', () => {
  it('parametriza tenant, búsqueda y ubicación; el total sale del conteo del nivel', async () => {
    const query = withQuery([counts], []);

    const result = await service().list({
      ...listQuery,
      level: 'below-minimum',
      search: "100%_o'",
      stockLocationId: ITEM_ID,
      custody: true,
    });

    expect(result.meta).toMatchObject({ total: 3, mode: 'page', page: 1, limit: 20 });
    expect(result.meta.sort).toEqual({ by: 'urgency', dir: 'asc' });
    expect(result.levelCounts).toEqual({ all: 7, belowMinimum: 3, belowReorder: 2, ok: 2 });
    for (const [sql, params] of query.mock.calls) {
      expect(params).toEqual(['tenant-001', ITEM_ID, "%100\\%\\_o'%"]);
      expect(sql).not.toContain("100%_o'");
      expect(sql).not.toContain(ITEM_ID);
      expect(sql).not.toMatch(/cost/i);
    }
  });

  it('sin filtro de ubicación no informa existencia de ubicación', async () => {
    withQuery(
      [counts],
      [
        {
          id: ITEM_ID,
          categoryId: 'cat',
          categoryName: 'Cables',
          selectedOnHand: '4.00',
          level: 'out',
        },
      ],
    );

    const { data } = await service().list(listQuery);

    expect(data).toEqual([
      { id: ITEM_ID, category: { id: 'cat', name: 'Cables' }, locationOnHand: null, level: 'out' },
    ]);
  });

  it('el desglose de un producto ajeno o inexistente responde 404', async () => {
    const query = withQuery([]);

    await expect(service().getBreakdown(ITEM_ID)).rejects.toMatchObject({ status: 404 });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('el desglose agrupa la ubicación y deja en cero un producto sin saldos', async () => {
    withQuery(
      [{}],
      [
        {
          id: 'loc',
          type: StockLocationType.MOBILE_CREW,
          onHand: '2.00',
          totalOnHand: '2.00',
          totalReserved: '0.00',
          totalAvailable: '2.00',
        },
      ],
    );
    await expect(service().getBreakdown(ITEM_ID)).resolves.toMatchObject({
      onHand: '2.00',
      locations: [{ id: 'loc', group: 'custody' }],
    });

    withQuery([{}], []);
    await expect(service().getBreakdown(ITEM_ID)).resolves.toEqual({
      itemId: ITEM_ID,
      onHand: '0.00',
      reserved: '0.00',
      available: '0.00',
      unavailable: '0.00',
      locations: [],
    });
  });

  it('custodia vacía no consulta fechas', async () => {
    const query = withQuery([{ total: 0 }], []);

    await expect(service().getCustodySummary({ page: 1, limit: 20 })).resolves.toMatchObject({
      data: [],
      meta: { total: 0 },
    });
    expect(query).toHaveBeenCalledTimes(2);
  });
});

const allow: CanActivate = { canActivate: () => true };

/** El rol llega en una cabecera de prueba; sin ella no hay sesión. */
const roleFromHeader: CanActivate = {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    if (!req.headers['x-test-role']) {
      throw new UnauthorizedException();
    }
    req.user = { role: req.headers['x-test-role'], type: 'tenant' };
    return true;
  },
};

describe('existencias agregadas · HTTP', () => {
  let app: INestApplication;
  const list = jest.fn().mockResolvedValue({});
  const getBreakdown = jest.fn().mockResolvedValue({});
  const getCustodySummary = jest.fn().mockResolvedValue({});
  const paths = [
    '/inventory/stock-overview',
    `/inventory/stock-overview/${ITEM_ID}/breakdown`,
    '/inventory/custody/summary',
  ];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [InventoryController],
    })
      .useMocker((token) =>
        token === StockOverviewService ? { list, getBreakdown, getCustodySummary } : {},
      )
      .overrideGuard(JwtAuthGuard)
      .useValue(roleFromHeader)
      .overrideGuard(AudienceGuard)
      .useValue(allow)
      .overrideGuard(RolesGuard)
      .useValue(allow)
      .overrideGuard(PermissionsGuard)
      .useValue(new TemplatePermissionsGuard())
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => jest.clearAllMocks());

  const get = (path: string) =>
    request(app.getHttpServer()).get(path).set('x-test-role', UserRole.ADMIN);

  it.each(paths)('%s exige sesión y permiso de lectura', async (path) => {
    await request(app.getHttpServer()).get(path).expect(401);
    await request(app.getHttpServer())
      .get(path)
      .set('x-test-role', UserRole.SUBSCRIBER)
      .expect(403);
    await get(path).expect(200);
  });

  it('aplica los valores por defecto', async () => {
    await get('/inventory/stock-overview').expect(200);

    expect(list).toHaveBeenCalledWith({
      sortBy: 'urgency',
      sortDir: 'asc',
      page: 1,
      limit: 20,
    });
  });

  it('convierte los filtros y respeta custody=false', async () => {
    await get(
      `/inventory/stock-overview?level=ok&custody=false&stockLocationId=${ITEM_ID}&page=2&limit=50&sortBy=onHand&sortDir=desc&search=%20onu%20`,
    ).expect(200);

    expect(list).toHaveBeenCalledWith({
      level: 'ok',
      custody: false,
      stockLocationId: ITEM_ID,
      page: 2,
      limit: 50,
      sortBy: 'onHand',
      sortDir: 'desc',
      search: 'onu',
    });
  });

  it.each([
    'level=critico',
    'sortBy=sku;drop',
    'sortDir=up',
    'custody=1',
    'stockLocationId=abc',
    'limit=101',
    'page=0',
    'tenantId=otro',
  ])('rechaza %s', async (query) => {
    await get(`/inventory/stock-overview?${query}`).expect(400);
    expect(list).not.toHaveBeenCalled();
  });

  it('valida el id del desglose y la paginación de custodia', async () => {
    await get('/inventory/stock-overview/abc/breakdown').expect(400);
    await get('/inventory/custody/summary?limit=101').expect(400);
    expect(getBreakdown).not.toHaveBeenCalled();
    expect(getCustodySummary).not.toHaveBeenCalled();
  });

  it('documenta las tres rutas y no expone costos', async () => {
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());

    for (const path of [
      '/inventory/custody/summary',
      '/inventory/stock-overview',
      '/inventory/stock-overview/{itemId}/breakdown',
    ]) {
      expect(document.paths[path]?.get).toBeDefined();
    }
    const schemas = Object.entries(document.components?.schemas ?? {}).filter(([name]) =>
      /^(StockOverview|StockLevel|StockBreakdown|CustodySummary)/u.test(name),
    );
    expect(schemas.length).toBeGreaterThanOrEqual(7);
    expect(JSON.stringify(schemas)).not.toMatch(/cost/i);
  });
});
