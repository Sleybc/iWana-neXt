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
import {
  PURCHASE_REQUEST_KPI_PRESETS,
  STOCK_COUNT_SUMMARY_STATUSES,
  STOCK_ISSUE_SUMMARY_STATUSES,
  StockCountStatus,
  StockIssueStatus,
  UserRole,
} from '@iwana/shared';
import { TemplatePermissionsGuard } from '../../access-control/tests/template-permissions-guard';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { InventoryController } from '../inventory.controller';
import { PurchasingController } from '../purchasing.controller';
import { CycleCountService } from '../services/cycle-count.service';
import { PurchasingQueryService } from '../services/purchasing-query.service';
import { StockIssueService } from '../services/stock-issue.service';

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: {
    getOrThrow: jest.fn(() => ({ tenantId: 'tenant-001', schemaName: 'tenant_001' })),
  },
  runInTenantSchema: jest.fn(),
}));

function summaryQb(result: { one?: unknown; many?: unknown[] }) {
  const qb = {
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    groupBy: jest.fn().mockReturnThis(),
    setParameters: jest.fn().mockReturnThis(),
    getRawOne: jest.fn().mockResolvedValue(result.one),
    getRawMany: jest.fn().mockResolvedValue(result.many ?? []),
  };
  const createQueryBuilder = jest.fn().mockReturnValue(qb);
  jest
    .mocked(runInTenantSchema)
    .mockImplementation(async (_ds, _schema, fn) =>
      fn({ manager: { createQueryBuilder } } as never),
    );
  return { qb, createQueryBuilder };
}

const purchasing = () =>
  new PurchasingQueryService({} as DataSource, {} as never, {} as never, {} as never);
const issues = () =>
  new StockIssueService({} as DataSource, {} as never, {} as never, {} as never, {} as never);

const counts = () => new CycleCountService({} as DataSource, {} as never, {} as never);

describe('resúmenes de inventario · servicios', () => {
  it('compras: una consulta, filtrada por tenant, con un conteo por preset', async () => {
    const { qb, createQueryBuilder } = summaryQb({ one: { pendingQuotes: '25', urgent: '3' } });

    await expect(purchasing().getRequestSummary()).resolves.toEqual({
      pendingQuotes: 25,
      pendingApproval: 0,
      readyForPo: 0,
      pendingReceipt: 0,
      urgent: 3,
      overdue: 0,
    });
    expect(createQueryBuilder).toHaveBeenCalledTimes(1);
    expect(qb.getRawOne).toHaveBeenCalledTimes(1);
    expect(qb.where).toHaveBeenCalledWith('request.tenant_id = :tenantId', {
      tenantId: 'tenant-001',
    });
    expect(qb.addSelect.mock.calls.map(([, alias]) => alias)).toEqual([
      ...PURCHASE_REQUEST_KPI_PRESETS,
    ]);
    expect(qb.setParameters).toHaveBeenCalledWith(
      expect.objectContaining({ pendingReceiptTenantId: 'tenant-001' }),
    );
    expect(qb.setParameters).toHaveBeenCalledWith(
      expect.objectContaining({ urgentTenantId: 'tenant-001' }),
    );
  });

  it('salidas: agrupa por estado dentro del tenant y completa con cero', async () => {
    const { qb } = summaryQb({ many: [{ status: StockIssueStatus.PICKING, count: '22' }] });

    await expect(issues().getSummary()).resolves.toEqual({
      REQUESTED: 0,
      APPROVED: 0,
      PICKING: 22,
      READY_TO_DISPATCH: 0,
    });
    expect(qb.where).toHaveBeenCalledWith('issue.tenant_id = :tenantId', {
      tenantId: 'tenant-001',
    });
    expect(qb.andWhere).toHaveBeenCalledWith('issue.status IN (:...statuses)', {
      statuses: STOCK_ISSUE_SUMMARY_STATUSES,
    });
  });

  it('conteos: una consulta por tenant, OPEN cuenta como «en conteo» y las partes suman', async () => {
    const { qb, createQueryBuilder } = summaryQb({
      many: [
        { status: StockCountStatus.OPEN, total: '2' },
        { status: StockCountStatus.COUNTING, total: '5' },
        { status: StockCountStatus.CLOSED, total: '7' },
      ],
    });

    await expect(counts().getSummary()).resolves.toEqual({
      COUNTING: 7,
      CLOSED: 7,
      CANCELLED: 0,
      total: 14,
    });
    expect(createQueryBuilder).toHaveBeenCalledTimes(1);
    expect(qb.getRawMany).toHaveBeenCalledTimes(1);
    expect(qb.where).toHaveBeenCalledWith('count.tenant_id = :tenantId', {
      tenantId: 'tenant-001',
    });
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

describe('resúmenes de inventario · HTTP', () => {
  let app: INestApplication;
  const getRequestSummary = jest.fn().mockResolvedValue({ urgent: 1 });
  const getRequestDetail = jest.fn();
  const getSummary = jest.fn().mockResolvedValue({ PICKING: 2 });
  const getById = jest.fn();
  const getCountSummary = jest.fn().mockResolvedValue({ total: 3 });
  const getCountById = jest.fn();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PurchasingController, InventoryController],
    })
      .useMocker((token) => {
        if (token === PurchasingQueryService) return { getRequestSummary, getRequestDetail };
        if (token === StockIssueService) return { getSummary, getById };
        if (token === CycleCountService) {
          return { getSummary: getCountSummary, getById: getCountById };
        }
        return {};
      })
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
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['/purchasing/requests/summary', { urgent: 1 }],
    ['/inventory/issues/summary', { PICKING: 2 }],
    ['/inventory/counts/summary', { total: 3 }],
  ])('%s responde el objeto plano y no cae en la ruta :id', async (path, body) => {
    await request(app.getHttpServer())
      .get(path)
      .set('x-test-role', UserRole.ADMIN)
      .expect(200, body);
    expect(getRequestDetail).not.toHaveBeenCalled();
    expect(getById).not.toHaveBeenCalled();
    expect(getCountById).not.toHaveBeenCalled();
  });

  it.each([
    '/purchasing/requests/summary',
    '/inventory/issues/summary',
    '/inventory/counts/summary',
  ])('%s exige sesión y permiso de lectura', async (path) => {
    await request(app.getHttpServer()).get(path).expect(401);
    await request(app.getHttpServer())
      .get(path)
      .set('x-test-role', UserRole.SUBSCRIBER)
      .expect(403);
  });

  it('documenta las respuestas en OpenAPI', () => {
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const schemas = document.components?.schemas as Record<string, { properties: object }>;

    expect(document.paths['/purchasing/requests/summary']?.get).toBeDefined();
    expect(document.paths['/inventory/issues/summary']?.get).toBeDefined();
    expect(Object.keys(schemas.PurchaseRequestSummaryDto!.properties)).toEqual([
      ...PURCHASE_REQUEST_KPI_PRESETS,
    ]);
    expect(Object.keys(schemas.StockIssueSummaryDto!.properties)).toEqual([
      ...STOCK_ISSUE_SUMMARY_STATUSES,
    ]);
    expect(document.paths['/inventory/counts/summary']?.get).toBeDefined();
    expect(Object.keys(schemas.StockCountSummaryDto!.properties)).toEqual([
      ...STOCK_COUNT_SUMMARY_STATUSES,
      'total',
    ]);
  });
});
