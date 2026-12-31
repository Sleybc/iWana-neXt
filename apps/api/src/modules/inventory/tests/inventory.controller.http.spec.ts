import {
  BadRequestException,
  ForbiddenException,
  INestApplication,
  UnauthorizedException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import {
  InventoryItemCategory,
  InventoryCategoryStatus,
  InventoryItemKind,
  InventoryTrackingMode,
  PurchaseRequestLineSourceKind,
  PurchaseRequestType,
  SerializedAssetStatus,
  StockAdjustmentReason,
  StockLocationType,
  StockMovementOrigin,
  UserRole,
} from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { IS_PUBLIC_KEY } from '../../auth/decorators/public.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { InventoryController } from '../inventory.controller';
import { PurchasingController } from '../purchasing.controller';
import { GoodsReceiptService } from '../services/goods-receipt.service';
import { InventoryDashboardService } from '../services/inventory-dashboard.service';
import { StockOverviewService } from '../services/stock-overview.service';
import { InventoryCategoryService } from '../services/inventory-category.service';
import { InventoryItemService } from '../services/inventory-item.service';
import { PurchasingService } from '../services/purchasing.service';
import { PurchasingQueryService } from '../services/purchasing-query.service';
import { SerializedAssetService } from '../services/serialized-asset.service';
import { StockBalanceService } from '../services/stock-balance.service';
import { ExecutorCustodyService } from '../services/executor-custody.service';
import { StockLedgerService } from '../services/stock-ledger.service';
import { StockMovementQueryService } from '../services/stock-movement-query.service';
import { StockLocationService } from '../services/stock-location.service';
import { StockIssueService } from '../services/stock-issue.service';
import { StockIssuePickingService } from '../services/stock-issue-picking.service';
import { AssetLoanService } from '../services/asset-loan.service';
import { CounterPurchaseService } from '../services/counter-purchase.service';
import { RfqPdfService } from '../services/rfq-pdf.service';
import { PurchaseOrderPdfService } from '../services/purchase-order-pdf.service';
import { ReplenishmentService } from '../services/replenishment.service';
import { CycleCountService } from '../services/cycle-count.service';
import { SupplierProfileService } from '../services/supplier-profile.service';
import { RfqService } from '../services/rfq.service';
import { WriteOffService } from '../services/write-off.service';

jest.mock('../../auth/guards/jwt-auth.guard', () => ({
  JwtAuthGuard: class JwtAuthGuard {
    canActivate(context: {
      getHandler: () => unknown;
      getClass: () => unknown;
      switchToHttp: () => {
        getRequest: () => {
          headers: Record<string, string | undefined>;
          user?: JwtPayload;
        };
      };
    }): boolean {
      const handler = context.getHandler() as object;
      const classRef = context.getClass() as object;
      const isPublic =
        Reflect.getMetadata(IS_PUBLIC_KEY, handler) ?? Reflect.getMetadata(IS_PUBLIC_KEY, classRef);

      if (isPublic) {
        return true;
      }

      const req = context.switchToHttp().getRequest();
      const authHeader = req.headers.authorization;

      if (authHeader === 'Bearer support-token') {
        req.user = {
          sub: 'support-001',
          email: 'support@example.test',
          role: UserRole.SUPPORT,
          tenantId: 'tenant-001',
          schemaName: 'tenant_001',
          jti: 'jti-support',
          type: 'tenant',
        } as JwtPayload;
        return true;
      }

      if (authHeader === 'Bearer tech-token') {
        req.user = {
          sub: 'tech-001',
          email: 'tech@example.test',
          role: UserRole.TECHNICIAN,
          tenantId: 'tenant-001',
          schemaName: 'tenant_001',
          jti: 'jti-tech',
          type: 'tenant',
        } as JwtPayload;
        return true;
      }

      if (authHeader === 'Bearer admin-token') {
        req.user = {
          sub: 'admin-001',
          email: 'admin@example.test',
          role: UserRole.ADMIN,
          tenantId: 'tenant-001',
          schemaName: 'tenant_001',
          jti: 'jti-admin',
          type: 'tenant',
        } as JwtPayload;
        return true;
      }

      if (authHeader === 'Bearer noc-token') {
        req.user = {
          sub: 'noc-001',
          email: 'noc@example.test',
          role: UserRole.NOC,
          tenantId: 'tenant-001',
          schemaName: 'tenant_001',
          jti: 'jti-noc',
          type: 'tenant',
        } as JwtPayload;
        return true;
      }

      throw new UnauthorizedException('Token de acceso invalido o expirado.');
    }
  },
}));

jest.mock('../../access-control/guards/permissions.guard', () => ({
  // Claves de la plantilla de cada categoría: los 403 por categoría se mantienen sin techo @Roles.
  PermissionsGuard: jest.requireActual('../../access-control/tests/template-permissions-guard')
    .RequestTemplatePermissionsGuard,
}));

jest.mock('../../auth/guards/roles.guard', () => ({
  RolesGuard: class RolesGuard {
    canActivate(context: {
      switchToHttp: () => { getRequest: () => { user?: JwtPayload } };
      getHandler: () => unknown;
      getClass: () => unknown;
    }): boolean {
      const req = context.switchToHttp().getRequest();
      const user = req.user;
      const requiredRoles: string[] =
        Reflect.getMetadata('roles', context.getHandler() as object) ??
        Reflect.getMetadata('roles', context.getClass() as object) ??
        [];

      if (requiredRoles.length === 0) {
        return true;
      }

      if (!user || !requiredRoles.includes(user.role)) {
        throw new ForbiddenException('No tiene permisos para ejecutar esta accion.');
      }

      return true;
    }
  },
}));

const assetLoanServiceMock = {
  list: jest.fn(),
  getSubscriberEquipment: jest.fn(),
};

describe('InventoryController HTTP', () => {
  let app: INestApplication;

  const inventoryItemServiceMock = {
    list: jest.fn().mockResolvedValue({ data: [], meta: { nextCursor: null, total: 0 } }),
    create: jest.fn().mockResolvedValue({ id: 'item-001' }),
    getById: jest.fn().mockResolvedValue({ id: 'item-001' }),
    update: jest.fn().mockResolvedValue({ id: 'item-001', purchasable: false }),
    delete: jest.fn().mockResolvedValue(undefined),
    listCatalogOptions: jest.fn().mockResolvedValue([]),
    searchForPicker: jest.fn().mockResolvedValue({ data: [], total: 0 }),
  };
  const inventoryCategoryServiceMock = {
    list: jest.fn().mockResolvedValue({ data: [], meta: { nextCursor: null, total: 0 } }),
    suggestPrefix: jest.fn().mockResolvedValue({
      code: 'CONSUMIBLESRD',
      codePrefix: 'CRD',
      sortOrder: 2,
    }),
    getById: jest.fn().mockResolvedValue({ id: 'cat-001', productCount: 0 }),
    create: jest.fn().mockResolvedValue({ id: 'cat-001', productCount: 0 }),
    update: jest.fn().mockResolvedValue({ id: 'cat-001', productCount: 2 }),
  };
  const stockLocationServiceMock = {
    list: jest.fn().mockResolvedValue({ data: [], meta: { nextCursor: null, total: 0 } }),
    create: jest.fn().mockResolvedValue({ id: 'loc-001' }),
    update: jest.fn().mockResolvedValue({ id: 'loc-001', status: 'ACTIVE' }),
    searchForPicker: jest.fn().mockResolvedValue({ data: [], total: 0 }),
  };
  const serializedAssetServiceMock = {
    list: jest.fn().mockResolvedValue({ data: [], meta: { nextCursor: null, total: 0 } }),
    getById: jest.fn().mockResolvedValue({ id: 'asset-001' }),
    searchForPicker: jest.fn().mockResolvedValue({ data: [], total: 0 }),
    listUsefulLifeAlerts: jest.fn().mockResolvedValue({
      data: [],
      total: 0,
      page: 1,
      pageSize: 20,
    }),
  };
  const stockBalanceServiceMock = {
    list: jest.fn().mockResolvedValue({ data: [], meta: { nextCursor: null, total: 0 } }),
  };
  const executorCustodyServiceMock = {
    getCustody: jest.fn().mockResolvedValue({
      location: null,
      assets: {
        items: [],
        meta: {
          nextCursor: null,
          total: 0,
          totalIsEstimate: false,
          page: 1,
          limit: 25,
          totalPages: 0,
          hasMore: false,
          mode: 'page',
          capabilities: { randomAccess: true, sortableFields: [] },
          sort: null,
        },
      },
      balances: {
        items: [],
        meta: {
          nextCursor: null,
          total: 0,
          totalIsEstimate: false,
          page: 1,
          limit: 25,
          totalPages: 0,
          hasMore: false,
          mode: 'page',
          capabilities: { randomAccess: true, sortableFields: [] },
          sort: null,
        },
      },
    }),
  };
  const stockLedgerServiceMock = {
    transfer: jest.fn().mockResolvedValue({ movement: { id: 'mov-001' } }),
    recordSale: jest.fn().mockResolvedValue({ movement: { id: 'mov-003' } }),
    recordInternalConsumption: jest.fn().mockResolvedValue({ movement: { id: 'mov-004' } }),
    recordReturn: jest.fn().mockResolvedValue({ movement: { id: 'mov-005' } }),
    recordWriteOffWithManager: jest.fn().mockResolvedValue({ movement: { id: 'mov-006' } }),
    recordAdjustment: jest.fn().mockResolvedValue({
      movement: { id: 'mov-adj', movementNumber: 'MOV-000200' },
      lines: [],
    }),
  };
  const stockMovementQueryServiceMock = {
    list: jest.fn().mockResolvedValue({ data: [], total: 0, page: 1, limit: 20 }),
    getById: jest.fn().mockResolvedValue({
      id: '11111111-1111-4111-8111-111111111111',
      movementNumber: 'MOV-000001',
      lines: [],
    }),
  };
  const inventoryDashboardServiceMock = {
    getSummary: jest.fn().mockResolvedValue({
      itemsCount: 0,
      locationsCount: 0,
      serializedAssetsCount: 0,
      balancesCount: 0,
      totalOnHand: 0,
      estimatedTotalValue: 0,
      balancesByLocation: [],
      balancesByCategory: [],
      serializedAssetsByStatus: [],
      serializedAssetsByResponsibleType: [],
    }),
  };
  const replenishmentServiceMock = {
    listSuggestions: jest.fn().mockResolvedValue([]),
  };
  const cycleCountServiceMock = {
    list: jest.fn().mockResolvedValue({ data: [], meta: { nextCursor: null, total: 0 } }),
    create: jest.fn().mockResolvedValue({ id: 'count-001', lines: [] }),
    getById: jest.fn().mockResolvedValue({ id: 'count-001', lines: [] }),
    update: jest.fn().mockResolvedValue({ id: 'count-001', lines: [] }),
    close: jest.fn().mockResolvedValue({ id: 'count-001', status: 'CLOSED', lines: [] }),
    cancel: jest.fn().mockResolvedValue({ id: 'count-001', status: 'CANCELLED', lines: [] }),
  };
  const purchasingServiceMock = {
    listRequests: jest.fn().mockResolvedValue([]),
    listOrders: jest.fn().mockResolvedValue({
      data: [],
      meta: {
        nextCursor: null,
        total: 0,
        totalIsEstimate: false,
        page: 1,
        limit: 20,
        totalPages: 0,
        hasMore: false,
        mode: 'page',
        capabilities: { randomAccess: true, sortableFields: [] },
        sort: null,
      },
    }),
    getOrderById: jest.fn().mockResolvedValue({ id: 'po-001', lines: [] }),
    createPurchaseRequest: jest.fn().mockResolvedValue({ id: 'pr-001' }),
    addSupplierQuote: jest.fn().mockResolvedValue({ id: 'quote-001' }),
    approvePurchaseRequest: jest.fn().mockResolvedValue({ id: 'pr-001', status: 'APPROVED' }),
    createPurchaseOrderFromRequest: jest.fn().mockResolvedValue({ id: 'po-001' }),
  };
  const purchasingQueryServiceMock = {
    searchSuppliers: jest.fn().mockResolvedValue({ data: [], total: 0, page: 1, limit: 20 }),
    getProviderSummary: jest
      .fn()
      .mockResolvedValue({ partyRefId: 'party-001', displayName: 'Proveedor Demo' }),
  };
  const goodsReceiptServiceMock = {
    receivePurchaseOrder: jest.fn().mockResolvedValue({ id: 'gr-001' }),
  };
  const counterPurchaseServiceMock = {
    record: jest.fn().mockResolvedValue({
      movement: { id: 'mov-counter-001', movementNumber: 'MOV-000099' },
      lines: [],
    }),
  };
  const rfqServiceMock = {
    createFromRequest: jest.fn().mockResolvedValue({ id: 'rfq-001', rfqNumber: 'RFQ-000001' }),
    invite: jest.fn().mockResolvedValue([]),
    send: jest.fn().mockResolvedValue({ id: 'rfq-001', status: 'SENT' }),
    decline: jest.fn().mockResolvedValue({ id: 'inv-001', status: 'DECLINED' }),
    close: jest.fn().mockResolvedValue({ id: 'rfq-001', status: 'CLOSED' }),
    getById: jest
      .fn()
      .mockResolvedValue({ rfq: { id: 'rfq-001' }, invitations: [], request: {}, lines: [] }),
  };
  const rfqPdfServiceMock = {
    renderForInvitation: jest.fn().mockResolvedValue({
      buffer: Buffer.from('%PDF-1.4\n'),
      filename: 'RFQ-000001-proveedor.pdf',
    }),
    renderAllInvitationsZip: jest.fn().mockResolvedValue({
      buffer: Buffer.from('PK'),
      filename: 'RFQ-000001-cotizaciones.zip',
    }),
  };
  const purchaseOrderPdfServiceMock = {
    renderForOrder: jest.fn().mockResolvedValue({
      buffer: Buffer.from('%PDF-1.4\n'),
      filename: 'OC-000001.pdf',
    }),
    renderRequestOrdersZip: jest.fn().mockResolvedValue({
      buffer: Buffer.from('PK'),
      filename: 'SOL-000001-ordenes.zip',
    }),
  };
  const stockIssueServiceMock = {
    list: jest.fn().mockResolvedValue({ data: [], meta: { nextCursor: null, total: 0 } }),
    create: jest.fn().mockResolvedValue({ id: 'issue-001' }),
    getById: jest.fn().mockResolvedValue({ id: 'issue-001', lines: [] }),
    update: jest.fn().mockResolvedValue({ id: 'issue-001', status: 'DRAFT' }),
    cancel: jest.fn().mockResolvedValue({ id: 'issue-001', status: 'CANCELLED' }),
    dispatch: jest.fn().mockResolvedValue({ id: 'issue-001', status: 'DISPATCHED' }),
  };
  const writeOffServiceMock = {
    createRequest: jest.fn().mockResolvedValue({
      id: 'wo-001',
      status: 'PENDING_APPROVAL',
    }),
    list: jest.fn().mockResolvedValue({
      data: [],
      meta: {
        nextCursor: null,
        total: 0,
        totalIsEstimate: false,
        page: 1,
        limit: 20,
        totalPages: 0,
        hasMore: false,
        mode: 'page',
        capabilities: { randomAccess: false, sortableFields: [] },
        sort: null,
      },
    }),
    getById: jest.fn().mockResolvedValue({ id: 'wo-001', status: 'PENDING_APPROVAL' }),
    approve: jest.fn().mockResolvedValue({
      writeOff: { id: 'wo-001', status: 'COMPLETED', stockMovementId: 'mov-006' },
      movementResult: { movement: { id: 'mov-006' }, lines: [] },
    }),
    reject: jest.fn().mockResolvedValue({ id: 'wo-001', status: 'REJECTED' }),
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [InventoryController, PurchasingController],
      providers: [
        { provide: InventoryItemService, useValue: inventoryItemServiceMock },
        { provide: InventoryCategoryService, useValue: inventoryCategoryServiceMock },
        { provide: StockLocationService, useValue: stockLocationServiceMock },
        { provide: SerializedAssetService, useValue: serializedAssetServiceMock },
        { provide: StockBalanceService, useValue: stockBalanceServiceMock },
        { provide: ExecutorCustodyService, useValue: executorCustodyServiceMock },
        { provide: StockLedgerService, useValue: stockLedgerServiceMock },
        { provide: StockMovementQueryService, useValue: stockMovementQueryServiceMock },
        { provide: StockIssueService, useValue: stockIssueServiceMock },
        { provide: StockIssuePickingService, useValue: { listPickableItems: jest.fn() } },
        { provide: InventoryDashboardService, useValue: inventoryDashboardServiceMock },
        { provide: StockOverviewService, useValue: {} },
        { provide: ReplenishmentService, useValue: replenishmentServiceMock },
        { provide: CycleCountService, useValue: cycleCountServiceMock },
        { provide: WriteOffService, useValue: writeOffServiceMock },
        { provide: AssetLoanService, useValue: assetLoanServiceMock },
        { provide: PurchasingService, useValue: purchasingServiceMock },
        { provide: PurchasingQueryService, useValue: purchasingQueryServiceMock },
        { provide: GoodsReceiptService, useValue: goodsReceiptServiceMock },
        { provide: CounterPurchaseService, useValue: counterPurchaseServiceMock },
        { provide: RfqService, useValue: rfqServiceMock },
        { provide: RfqPdfService, useValue: rfqPdfServiceMock },
        { provide: PurchaseOrderPdfService, useValue: purchaseOrderPdfServiceMock },
        { provide: SupplierProfileService, useValue: {} },
        JwtAuthGuard,
        RolesGuard,
        PermissionsGuard,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns 401 when listing items without token', async () => {
    await request(app.getHttpServer()).get('/api/v1/inventory/items').expect(401);
  });

  it('creates inventory item for support role', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/inventory/items')
      .set('Authorization', 'Bearer support-token')
      .send({
        sku: 'ONU-HG8145',
        name: 'ONU Huawei',
        categoryId: '11111111-1111-4111-8111-111111111111',
        itemKind: InventoryItemKind.SERIALIZED,
        trackingMode: InventoryTrackingMode.SERIALIZED,
        unitOfMeasure: 'UNIT',
      })
      .expect(201);

    expect(inventoryItemServiceMock.create).toHaveBeenCalled();
  });

  describe('código de barras del artículo (MOD12 · F4)', () => {
    const basePayload = {
      sku: 'ONU-HG8145',
      name: 'ONU Huawei',
      categoryId: '11111111-1111-4111-8111-111111111111',
      // S2: el cruce itemKind ↔ trackingMode exige pareja coherente en el alta.
      itemKind: InventoryItemKind.SERIALIZED,
      trackingMode: InventoryTrackingMode.SERIALIZED,
      unitOfMeasure: 'UNIT',
    };

    it('acepta el par barcode/barcodeType con EAN-13 válido y lo propaga al servicio', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/inventory/items')
        .set('Authorization', 'Bearer support-token')
        .send({ ...basePayload, barcode: '8412345678905', barcodeType: 'EAN13' })
        .expect(201);

      expect(inventoryItemServiceMock.create).toHaveBeenCalledWith(
        expect.objectContaining({ barcode: '8412345678905', barcodeType: 'EAN13' }),
        expect.objectContaining({ sub: 'support-001' }),
        true,
      );
    });

    it('rechaza un EAN-13 con dígito de control inválido con 400 (CA-F4-03)', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/inventory/items')
        .set('Authorization', 'Bearer support-token')
        .send({ ...basePayload, barcode: '8412345678904', barcodeType: 'EAN13' })
        .expect(400);

      expect(JSON.stringify(response.body)).toContain('dígito de control');
      expect(inventoryItemServiceMock.create).not.toHaveBeenCalled();
    });

    it('rechaza barcode sin barcodeType con 400 (CA-F4-08)', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/inventory/items')
        .set('Authorization', 'Bearer support-token')
        .send({ ...basePayload, barcode: '8412345678905' })
        .expect(400);

      expect(inventoryItemServiceMock.create).not.toHaveBeenCalled();
    });

    it('rechaza barcodeType sin barcode con 400 (CA-F4-08)', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/inventory/items')
        .set('Authorization', 'Bearer support-token')
        .send({ ...basePayload, barcodeType: 'EAN13' })
        .expect(400);

      expect(inventoryItemServiceMock.create).not.toHaveBeenCalled();
    });

    it('rechaza la pareja a medias en null con 400 (CA-F4-08)', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/inventory/items')
        .set('Authorization', 'Bearer support-token')
        .send({ ...basePayload, barcode: '8412345678905', barcodeType: null })
        .expect(400);

      await request(app.getHttpServer())
        .post('/api/v1/inventory/items')
        .set('Authorization', 'Bearer support-token')
        .send({ ...basePayload, barcode: null, barcodeType: 'EAN13' })
        .expect(400);

      expect(inventoryItemServiceMock.create).not.toHaveBeenCalled();
    });

    it('acepta actualizar el par barcode/barcodeType (editable tras crear)', async () => {
      const itemId = '11111111-1111-4111-8111-111111111111';

      await request(app.getHttpServer())
        .patch(`/api/v1/inventory/items/${itemId}`)
        .set('Authorization', 'Bearer support-token')
        .send({ barcode: '036000291452', barcodeType: 'UPCA' })
        .expect(200);

      expect(inventoryItemServiceMock.update).toHaveBeenCalledWith(
        itemId,
        expect.objectContaining({ barcode: '036000291452', barcodeType: 'UPCA' }),
        expect.objectContaining({ sub: 'support-001' }),
        true,
      );
    });
  });

  describe('coherencia del maestro: cruce itemKind ↔ trackingMode (Fase S2 · CA-S2-01)', () => {
    it('rechaza con 400 crear "Con serial" + "Consumible" con el mensaje que nombra ambos campos', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/inventory/items')
        .set('Authorization', 'Bearer support-token')
        .send({
          sku: 'CPE-SER-ONU-TPL-XC220',
          name: 'Onu Tp Link',
          categoryId: '11111111-1111-4111-8111-111111111111',
          itemKind: 'SERIALIZED',
          trackingMode: 'CONSUMABLE',
          unitOfMeasure: 'UNIT',
        })
        .expect(400);

      expect(JSON.stringify(response.body)).toContain(
        'Tipo de producto y Control de material no coinciden',
      );
      expect(inventoryItemServiceMock.create).not.toHaveBeenCalled();
    });

    it('rechaza con 400 crear "Consumible" (tipo) + "Con serial" (control), dirección inversa', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/inventory/items')
        .set('Authorization', 'Bearer support-token')
        .send({
          sku: 'CPE-STK-ONU-TPL-XC220',
          name: 'Onu Tp Link',
          categoryId: '11111111-1111-4111-8111-111111111111',
          itemKind: 'CONSUMABLE',
          trackingMode: 'SERIALIZED',
          unitOfMeasure: 'UNIT',
        })
        .expect(400);

      expect(inventoryItemServiceMock.create).not.toHaveBeenCalled();
    });

    it('rechaza con 400 editar con la contradicción explícita en el payload', async () => {
      const itemId = '11111111-1111-4111-8111-111111111111';

      const response = await request(app.getHttpServer())
        .patch(`/api/v1/inventory/items/${itemId}`)
        .set('Authorization', 'Bearer support-token')
        .send({ itemKind: 'SERIALIZED', trackingMode: 'CONSUMABLE' })
        .expect(400);

      expect(JSON.stringify(response.body)).toContain(
        'Tipo de producto y Control de material no coinciden',
      );
      expect(inventoryItemServiceMock.update).not.toHaveBeenCalled();
    });

    it('acepta crear la combinación coherente "Con serial" + "Activo fijo"', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/inventory/items')
        .set('Authorization', 'Bearer support-token')
        .send({
          sku: 'CPE-SER-ONU-TPL-XC220',
          name: 'Onu Tp Link',
          categoryId: '11111111-1111-4111-8111-111111111111',
          itemKind: 'SERIALIZED',
          trackingMode: 'FIXED_ASSET',
          unitOfMeasure: 'UNIT',
        })
        .expect(201);

      expect(inventoryItemServiceMock.create).toHaveBeenCalled();
    });
  });

  it('creates inventory category for support role', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/inventory/categories')
      .set('Authorization', 'Bearer support-token')
      .send({
        code: 'FIBER',
        codePrefix: 'FIB',
        name: 'Fibra optica',
        status: InventoryCategoryStatus.ACTIVE,
      })
      .expect(201);

    expect(inventoryCategoryServiceMock.create).toHaveBeenCalled();
  });

  it('lists inventory categories for support role', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/inventory/categories?search=fibra')
      .set('Authorization', 'Bearer support-token')
      .expect(200);

    expect(inventoryCategoryServiceMock.list).toHaveBeenCalledWith({
      search: 'fibra',
      limit: 20,
    });
  });

  it('suggests inventory category prefix for support role', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/inventory/categories/suggest-prefix?name=Consumibles%20RD')
      .set('Authorization', 'Bearer support-token')
      .expect(200);

    expect(inventoryCategoryServiceMock.suggestPrefix).toHaveBeenCalledWith({
      name: 'Consumibles RD',
    });
  });

  it('lists catalog options for support role', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/inventory/items/catalog/options?search=ont')
      .set('Authorization', 'Bearer support-token')
      .expect(200);

    expect(inventoryItemServiceMock.listCatalogOptions).toHaveBeenCalledWith(
      { search: 'ont' },
      expect.objectContaining({ sub: 'support-001' }),
      true,
      true,
    );
  });

  it('returns item detail for support role', async () => {
    const itemId = '11111111-1111-4111-8111-111111111111';

    await request(app.getHttpServer())
      .get(`/api/v1/inventory/items/${itemId}`)
      .set('Authorization', 'Bearer support-token')
      .expect(200);

    expect(inventoryItemServiceMock.getById).toHaveBeenCalledWith(itemId, true);
  });

  it('updates inventory item for support role', async () => {
    const itemId = '11111111-1111-4111-8111-111111111111';

    await request(app.getHttpServer())
      .patch(`/api/v1/inventory/items/${itemId}`)
      .set('Authorization', 'Bearer support-token')
      .send({ purchasable: false })
      .expect(200);

    expect(inventoryItemServiceMock.update).toHaveBeenCalledWith(
      itemId,
      { purchasable: false },
      expect.objectContaining({ sub: 'support-001' }),
      true,
    );
  });

  it('deletes inventory item for support role', async () => {
    const itemId = '11111111-1111-4111-8111-111111111111';

    await request(app.getHttpServer())
      .delete(`/api/v1/inventory/items/${itemId}`)
      .set('Authorization', 'Bearer support-token')
      .expect(204);

    expect(inventoryItemServiceMock.delete).toHaveBeenCalledWith(
      itemId,
      expect.objectContaining({ sub: 'support-001' }),
    );
  });

  it('filters inventory items by purchasable query param', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/inventory/items?purchasable=true&search=ont')
      .set('Authorization', 'Bearer support-token')
      .expect(200);

    expect(inventoryItemServiceMock.list).toHaveBeenCalledWith(
      { purchasable: true, search: 'ont', limit: 20 },
      true,
    );
  });

  it('returns 403 when technician tries to create items', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/inventory/items')
      .set('Authorization', 'Bearer tech-token')
      .send({
        sku: 'ONU-HG8145',
        name: 'ONU Huawei',
        category: InventoryItemCategory.CPE,
        trackingMode: InventoryTrackingMode.SERIALIZED,
        unitOfMeasure: 'UNIT',
      })
      .expect(403);
  });

  it('returns 400 for invalid transfer payload', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/inventory/transfers')
      .set('Authorization', 'Bearer support-token')
      .send({
        itemId: 'item-001',
        sourceLocationId: 'loc-001',
        destinationLocationId: 'loc-002',
        quantity: 0,
      })
      .expect(400);
  });

  it('creates purchase requests for support role', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/purchasing/requests')
      .set('Authorization', 'Bearer support-token')
      .send({
        title: 'Compra de cable drop',
        requestType: PurchaseRequestType.REPLENISHMENT,
        requestingArea: 'Operaciones',
        justification: 'Reposición programada de cable para cuadrillas de campo',
        lines: [
          {
            sourceKind: PurchaseRequestLineSourceKind.INVENTORY_ITEM,
            inventoryItemId: '11111111-1111-4111-8111-111111111111',
            quantityRequested: 10,
            unitOfMeasure: 'metro',
          },
        ],
      })
      .expect(201);

    expect(purchasingServiceMock.createPurchaseRequest).toHaveBeenCalled();
  });

  it('returns purchase order detail with lines for support role', async () => {
    const orderId = '11111111-1111-4111-8111-111111111111';
    purchasingServiceMock.getOrderById.mockResolvedValue({
      id: orderId,
      orderNumber: 'PO-000001',
      lines: [
        {
          id: '22222222-2222-4222-8222-222222222222',
          itemId: '33333333-3333-4333-8333-333333333333',
          quantity: '10.00',
          receivedQuantity: '0.00',
        },
      ],
    });

    const response = await request(app.getHttpServer())
      .get(`/api/v1/purchasing/orders/${orderId}`)
      .set('Authorization', 'Bearer support-token')
      .expect(200);

    expect(response.body.lines).toHaveLength(1);
    expect(purchasingServiceMock.getOrderById).toHaveBeenCalledWith(orderId);
  });

  it('returns 400 when creating stock location with invalid type', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/inventory/locations')
      .set('Authorization', 'Bearer support-token')
      .send({
        code: 'BOD-01',
        name: 'Bodega principal',
        type: 'INVALID_TYPE',
      })
      .expect(400);
  });

  it('creates stock location with valid payload', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/inventory/locations')
      .set('Authorization', 'Bearer support-token')
      .send({
        code: 'BOD-01',
        name: 'Bodega principal',
        type: StockLocationType.MAIN_WAREHOUSE,
      })
      .expect(201);
  });

  it('updates stock location name and capacity', async () => {
    const locationId = '11111111-1111-4111-8111-111111111111';
    const responsibleRefId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

    await request(app.getHttpServer())
      .patch(`/api/v1/inventory/locations/${locationId}`)
      .set('Authorization', 'Bearer support-token')
      .send({
        name: 'Bodega principal ajustada',
        responsibleRefId,
        maxCapacity: 25,
      })
      .expect(200);

    expect(stockLocationServiceMock.update).toHaveBeenCalledWith(locationId, {
      name: 'Bodega principal ajustada',
      responsibleRefId,
      maxCapacity: 25,
    });
  });

  it('returns 400 when stock location responsibleRefId is not a uuid', async () => {
    const locationId = '11111111-1111-4111-8111-111111111111';

    await request(app.getHttpServer())
      .patch(`/api/v1/inventory/locations/${locationId}`)
      .set('Authorization', 'Bearer support-token')
      .send({
        responsibleRefId: 'tech-001',
      })
      .expect(400);
  });

  it('archives stock location', async () => {
    const locationId = '11111111-1111-4111-8111-111111111111';

    await request(app.getHttpServer())
      .patch(`/api/v1/inventory/locations/${locationId}`)
      .set('Authorization', 'Bearer support-token')
      .send({
        status: 'ARCHIVED',
      })
      .expect(200);

    expect(stockLocationServiceMock.update).toHaveBeenCalledWith(locationId, {
      status: 'ARCHIVED',
    });
  });

  it('returns 400 when a return tries to set a terminal status directly', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/inventory/returns')
      .set('Authorization', 'Bearer support-token')
      .send({
        itemId: '11111111-1111-4111-8111-111111111111',
        sourceLocationId: '22222222-2222-4222-8222-222222222222',
        destinationLocationId: '33333333-3333-4333-8333-333333333333',
        quantity: 1,
        targetStatus: SerializedAssetStatus.AVAILABLE,
      })
      .expect(400);
  });

  it('creates stock issue for support role', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/inventory/issues')
      .set('Authorization', 'Bearer support-token')
      .send({
        type: 'TECHNICIAN_CUSTODY',
        sourceLocationId: '11111111-1111-4111-8111-111111111111',
        destinationLocationId: '22222222-2222-4222-8222-222222222222',
        lines: [
          {
            itemId: '33333333-3333-4333-8333-333333333333',
            requestedQty: 1,
          },
        ],
      })
      .expect(201);

    expect(stockIssueServiceMock.create).toHaveBeenCalled();
  });

  it('returns 400 for invalid stock issue payload', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/inventory/issues')
      .set('Authorization', 'Bearer support-token')
      .send({
        type: 'TECHNICIAN_CUSTODY',
        sourceLocationId: '11111111-1111-4111-8111-111111111111',
        lines: [],
      })
      .expect(400);
  });

  it('returns 400 when stock issue uses the same source and destination', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/inventory/issues')
      .set('Authorization', 'Bearer support-token')
      .send({
        type: 'WAREHOUSE_TO_WAREHOUSE',
        sourceLocationId: '11111111-1111-4111-8111-111111111111',
        destinationLocationId: '11111111-1111-4111-8111-111111111111',
        lines: [
          {
            itemId: '33333333-3333-4333-8333-333333333333',
            requestedQty: 1,
          },
        ],
      })
      .expect(400);
  });

  it('returns 400 when stock issue targets another MAIN_WAREHOUSE location', async () => {
    stockIssueServiceMock.create.mockRejectedValueOnce(
      new BadRequestException('La transferencia entre bodegas requiere un destino permitido.'),
    );

    await request(app.getHttpServer())
      .post('/api/v1/inventory/issues')
      .set('Authorization', 'Bearer support-token')
      .send({
        type: 'WAREHOUSE_TO_WAREHOUSE',
        sourceLocationId: '11111111-1111-4111-8111-111111111111',
        destinationLocationId: '22222222-2222-4222-8222-222222222222',
        lines: [
          {
            itemId: '33333333-3333-4333-8333-333333333333',
            requestedQty: 1,
          },
        ],
      })
      .expect(400);
  });

  it('lists stock issues for support role', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/inventory/issues?status=DRAFT&type=CREW_CUSTODY')
      .set('Authorization', 'Bearer support-token')
      .expect(200);

    expect(stockIssueServiceMock.list).toHaveBeenCalledWith({
      status: 'DRAFT',
      type: 'CREW_CUSTODY',
      limit: 20,
    });
  });

  it('gets stock issue detail for support role', async () => {
    const issueId = '11111111-1111-4111-8111-111111111111';
    await request(app.getHttpServer())
      .get(`/api/v1/inventory/issues/${issueId}`)
      .set('Authorization', 'Bearer support-token')
      .expect(200);

    expect(stockIssueServiceMock.getById).toHaveBeenCalledWith(issueId);
  });

  it('cancels stock issue for support role', async () => {
    const issueId = '11111111-1111-4111-8111-111111111111';
    await request(app.getHttpServer())
      .post(`/api/v1/inventory/issues/${issueId}/cancel`)
      .set('Authorization', 'Bearer support-token')
      .send({})
      .expect(201);

    expect(stockIssueServiceMock.cancel).toHaveBeenCalledWith(
      issueId,
      expect.objectContaining({ sub: 'support-001' }),
    );
  });

  it('dispatches stock issue for support role', async () => {
    const issueId = '11111111-1111-4111-8111-111111111111';
    await request(app.getHttpServer())
      .post(`/api/v1/inventory/issues/${issueId}/dispatch`)
      .set('Authorization', 'Bearer support-token')
      .send({ handoffMethod: 'ACTA', handoffNotes: 'Entrega a técnico' })
      .expect(201);

    expect(stockIssueServiceMock.dispatch).toHaveBeenCalledWith(
      issueId,
      expect.objectContaining({ handoffMethod: 'ACTA' }),
      expect.objectContaining({ sub: 'support-001' }),
    );
  });

  describe('kardex and adjustments', () => {
    it('lists stock movements with parsed query for support', async () => {
      await request(app.getHttpServer())
        .get(
          '/api/v1/inventory/movements?origin=ADJUSTMENT&search=MOV&page=2&limit=10&itemId=11111111-1111-4111-8111-111111111111',
        )
        .set('Authorization', 'Bearer support-token')
        .expect(200);

      expect(stockMovementQueryServiceMock.list).toHaveBeenCalledWith(
        expect.objectContaining({
          origin: StockMovementOrigin.ADJUSTMENT,
          search: 'MOV',
          page: 2,
          limit: 10,
          itemId: '11111111-1111-4111-8111-111111111111',
        }),
        true,
      );
    });

    it('rejects invalid movement id', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/inventory/movements/not-a-uuid')
        .set('Authorization', 'Bearer support-token')
        .expect(400);
    });

    it('gets movement detail for support', async () => {
      const movementId = '11111111-1111-4111-8111-111111111111';
      await request(app.getHttpServer())
        .get(`/api/v1/inventory/movements/${movementId}`)
        .set('Authorization', 'Bearer support-token')
        .expect(200);

      expect(stockMovementQueryServiceMock.getById).toHaveBeenCalledWith(movementId, true);
    });

    it('no expone el consumo directo desde una orden de trabajo', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/inventory/movements/execution-order')
        .set('Authorization', 'Bearer admin-token')
        .send({})
        .expect(404);
    });

    it('allows admin to create adjustment', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/inventory/adjustments')
        .set('Authorization', 'Bearer admin-token')
        .send({
          itemId: '11111111-1111-4111-8111-111111111111',
          locationId: '22222222-2222-4222-8222-222222222222',
          quantityDelta: -1,
          reason: StockAdjustmentReason.DAMAGE,
          idempotencyKey: 'idempotency-key-01',
        })
        .expect(201);

      expect(stockLedgerServiceMock.recordAdjustment).toHaveBeenCalledWith(
        expect.objectContaining({
          quantityDelta: -1,
          reason: StockAdjustmentReason.DAMAGE,
          idempotencyKey: 'idempotency-key-01',
        }),
        expect.objectContaining({ sub: 'admin-001' }),
      );
    });

    it('forbids support from creating adjustments', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/inventory/adjustments')
        .set('Authorization', 'Bearer support-token')
        .send({
          itemId: '11111111-1111-4111-8111-111111111111',
          locationId: '22222222-2222-4222-8222-222222222222',
          quantityDelta: 1,
          reason: StockAdjustmentReason.FOUND,
          idempotencyKey: 'idempotency-key-02',
        })
        .expect(403);
    });

    it('forbids noc from creating adjustments', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/inventory/adjustments')
        .set('Authorization', 'Bearer noc-token')
        .send({
          itemId: '11111111-1111-4111-8111-111111111111',
          locationId: '22222222-2222-4222-8222-222222222222',
          quantityDelta: 1,
          reason: StockAdjustmentReason.FOUND,
          idempotencyKey: 'idempotency-key-03',
        })
        .expect(403);
    });

    it('rejects invalid adjustment body', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/inventory/adjustments')
        .set('Authorization', 'Bearer admin-token')
        .send({
          itemId: '11111111-1111-4111-8111-111111111111',
          locationId: '22222222-2222-4222-8222-222222222222',
          quantityDelta: 0,
          reason: StockAdjustmentReason.OTHER,
          idempotencyKey: 'short',
        })
        .expect(400);
    });
  });

  describe('replenishment suggestions', () => {
    it('returns 401 without token', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/inventory/replenishment/suggestions')
        .expect(401);
    });

    it('allows admin to list suggestions', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/inventory/replenishment/suggestions')
        .set('Authorization', 'Bearer admin-token')
        .expect(200);

      expect(replenishmentServiceMock.listSuggestions).toHaveBeenCalled();
    });

    it('allows noc to list suggestions', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/inventory/replenishment/suggestions')
        .set('Authorization', 'Bearer noc-token')
        .expect(200);
    });

    it('allows support to list suggestions', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/inventory/replenishment/suggestions')
        .set('Authorization', 'Bearer support-token')
        .expect(200);
    });

    it('allows technician to list suggestions after Fase2 ampliación', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/inventory/replenishment/suggestions')
        .set('Authorization', 'Bearer tech-token')
        .expect(200);
    });
  });

  describe('cycle counts', () => {
    const countId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

    it('allows support to create and list counts', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/inventory/counts')
        .set('Authorization', 'Bearer support-token')
        .expect(200);

      await request(app.getHttpServer())
        .post('/api/v1/inventory/counts')
        .set('Authorization', 'Bearer support-token')
        .send({ locationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' })
        .expect(201);

      expect(cycleCountServiceMock.create).toHaveBeenCalled();
    });

    it('forbids noc and support from closing counts', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/inventory/counts/${countId}/close`)
        .set('Authorization', 'Bearer noc-token')
        .send({})
        .expect(403);

      await request(app.getHttpServer())
        .post(`/api/v1/inventory/counts/${countId}/close`)
        .set('Authorization', 'Bearer support-token')
        .send({})
        .expect(403);
    });

    it('allows admin to close counts', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/inventory/counts/${countId}/close`)
        .set('Authorization', 'Bearer admin-token')
        .send({})
        .expect(201);

      expect(cycleCountServiceMock.close).toHaveBeenCalledWith(countId, expect.any(Object));
    });
  });

  describe('write-offs', () => {
    const locationId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const itemId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const writeOffId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

    it('crea solicitud pendiente sin invocar ledger directo', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/inventory/write-offs')
        .set('Authorization', 'Bearer support-token')
        .send({
          itemId,
          locationId,
          quantity: 2,
          reason: 'DAMAGED',
        })
        .expect(201);

      expect(writeOffServiceMock.createRequest).toHaveBeenCalled();
      expect(stockLedgerServiceMock.recordWriteOffWithManager).not.toHaveBeenCalled();
    });

    it('permite listar solicitudes a SUPPORT y aprobar a ADMIN distinto (CA-H6-01)', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/inventory/write-offs')
        .set('Authorization', 'Bearer support-token')
        .expect(200);

      await request(app.getHttpServer())
        .get(`/api/v1/inventory/write-offs/${writeOffId}`)
        .set('Authorization', 'Bearer support-token')
        .expect(200);

      await request(app.getHttpServer())
        .post(`/api/v1/inventory/write-offs/${writeOffId}/approve`)
        .set('Authorization', 'Bearer admin-token')
        .send({})
        .expect(201);

      expect(writeOffServiceMock.list).toHaveBeenCalled();
      expect(writeOffServiceMock.getById).toHaveBeenCalledWith(writeOffId, false);
      expect(writeOffServiceMock.approve).toHaveBeenCalledWith(
        writeOffId,
        expect.any(Object),
        true,
      );
    });

    it('forbids NOC from approving write-offs (CA-H6-01)', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/inventory/write-offs/${writeOffId}/approve`)
        .set('Authorization', 'Bearer noc-token')
        .send({})
        .expect(403);

      expect(writeOffServiceMock.approve).not.toHaveBeenCalled();
    });

    it('forbids SUPPORT from approving write-offs (CA-H6-01)', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/inventory/write-offs/${writeOffId}/approve`)
        .set('Authorization', 'Bearer support-token')
        .send({})
        .expect(403);

      expect(writeOffServiceMock.approve).not.toHaveBeenCalled();
    });

    it('forbids NOC from rejecting write-offs (CA-H6-01)', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/inventory/write-offs/${writeOffId}/reject`)
        .set('Authorization', 'Bearer noc-token')
        .send({ notes: 'Motivo de rechazo suficientemente largo' })
        .expect(403);

      expect(writeOffServiceMock.reject).not.toHaveBeenCalled();
    });

    it('forbids SUPPORT from rejecting write-offs (CA-H6-01)', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/inventory/write-offs/${writeOffId}/reject`)
        .set('Authorization', 'Bearer support-token')
        .send({ notes: 'Motivo de rechazo suficientemente largo' })
        .expect(403);

      expect(writeOffServiceMock.reject).not.toHaveBeenCalled();
    });

    it('allows ADMIN to reject write-offs', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/inventory/write-offs/${writeOffId}/reject`)
        .set('Authorization', 'Bearer admin-token')
        .send({ notes: 'Motivo de rechazo suficientemente largo' })
        .expect(201);

      expect(writeOffServiceMock.reject).toHaveBeenCalledWith(
        writeOffId,
        expect.objectContaining({ notes: 'Motivo de rechazo suficientemente largo' }),
        expect.any(Object),
        true,
      );
    });
  });

  describe('GET subscribers/:subscriberRefId/equipment (spec 2026-11-16 §4)', () => {
    const subscriberRefId = '9b2f7a10-1c2d-4e3f-8a9b-0c1d2e3f4a5b';

    beforeEach(() => {
      assetLoanServiceMock.getSubscriberEquipment.mockResolvedValue({
        equipment: [],
        materials: { items: [], meta: {} },
        history: { items: [], meta: {} },
      });
    });

    it('delega con la paginación por defecto y sin historyAssetId', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/inventory/subscribers/${subscriberRefId}/equipment`)
        .set('Authorization', 'Bearer tech-token')
        .expect(200);

      expect(assetLoanServiceMock.getSubscriberEquipment).toHaveBeenCalledWith(subscriberRefId, {
        materialsPage: 1,
        materialsLimit: 20,
        historyPage: 1,
        historyLimit: 20,
      });
    });

    it('rechaza con 400 un subscriberRefId que no es UUID', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/inventory/subscribers/no-es-uuid/equipment')
        .set('Authorization', 'Bearer support-token')
        .expect(400);

      expect(assetLoanServiceMock.getSubscriberEquipment).not.toHaveBeenCalled();
    });

    it('rechaza con 400 un historyAssetId que no es UUID', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/inventory/subscribers/${subscriberRefId}/equipment`)
        .query({ historyAssetId: '1 OR 1=1' })
        .set('Authorization', 'Bearer support-token')
        .expect(400);

      expect(assetLoanServiceMock.getSubscriberEquipment).not.toHaveBeenCalled();
    });

    it.each([
      ['materialsLimit', '101'],
      ['historyLimit', '101'],
      ['materialsPage', '0'],
      ['historyLimit', 'abc'],
    ])('rechaza con 400 %s=%s (límite máximo 100 validado en el servidor)', async (key, value) => {
      await request(app.getHttpServer())
        .get(`/api/v1/inventory/subscribers/${subscriberRefId}/equipment`)
        .query({ [key]: value })
        .set('Authorization', 'Bearer support-token')
        .expect(400);

      expect(assetLoanServiceMock.getSubscriberEquipment).not.toHaveBeenCalled();
    });

    it('devuelve 401 sin token', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/inventory/subscribers/${subscriberRefId}/equipment`)
        .expect(401);
    });
  });
});
