import {
  BadRequestException,
  ForbiddenException,
  INestApplication,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import {
  CatalogItemType,
  CustomerSegment,
  InstallationRule,
  VatConcept,
  ProductCategory,
  UserRole,
} from '@iwana/shared';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { IS_PUBLIC_KEY } from '../auth/decorators/public.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { CatalogController } from './controllers/catalog.controller';
import { CatalogService } from './services/catalog.service';
import { PriceHistoryService } from './services/price-history.service';
import { PlanPermanenceService } from './services/plan-permanence.service';

jest.mock('../auth/guards/jwt-auth.guard', () => ({
  JwtAuthGuard: class JwtAuthGuard {
    canActivate(context: {
      getHandler: () => unknown;
      getClass: () => unknown;
      switchToHttp: () => {
        getRequest: () => {
          headers: Record<string, string | undefined>;
          user?: JwtPayload & { id?: string };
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

      const request = context.switchToHttp().getRequest();
      const authHeader = request.headers.authorization;

      if (authHeader === 'Bearer sales-token') {
        request.user = {
          id: 'legacy-sales-id',
          sub: 'usr-sales-sub',
          email: 'hash-sales',
          role: UserRole.SALES,
          tenantId: 'tenant-test',
          schemaName: 'tenant_test',
          jti: 'jti-sales',
          type: 'tenant',
        };
        return true;
      }

      if (authHeader !== 'Bearer admin-token') {
        throw new UnauthorizedException('Token de acceso invalido o expirado.');
      }

      request.user = {
        id: 'legacy-admin-id',
        sub: 'usr-admin-sub',
        email: 'hash-admin',
        role: UserRole.ADMIN,
        tenantId: 'tenant-test',
        schemaName: 'tenant_test',
        jti: 'jti-admin',
        type: 'tenant',
      };
      return true;
    }
  },
}));

// ADR-120 ola 6: sin techo de roles, decide la clave con las de la plantilla de la categoría.
jest.mock('../access-control/guards/permissions.guard', () => ({
  PermissionsGuard: jest.requireActual('../access-control/tests/template-permissions-guard')
    .TemplatePermissionsGuard,
}));

jest.mock('../auth/guards/roles.guard', () => ({
  RolesGuard: class RolesGuard {
    canActivate(context: {
      switchToHttp: () => { getRequest: () => { user?: JwtPayload } };
      getHandler: () => unknown;
      getClass: () => unknown;
    }): boolean {
      const request = context.switchToHttp().getRequest();
      const user = request.user;
      const requiredRoles: string[] =
        Reflect.getMetadata('roles', context.getHandler() as object) ??
        Reflect.getMetadata('roles', context.getClass() as object) ??
        [];

      if (requiredRoles.length === 0) {
        return true;
      }

      if (!user || !requiredRoles.includes(user.role)) {
        throw new ForbiddenException('No tiene permisos para ejecutar esta acción.');
      }

      return true;
    }
  },
}));

describe('CatalogController HTTP', () => {
  let app: INestApplication;

  const catalogServiceMock = {
    findAll: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
  };

  const priceHistoryServiceMock = {
    getPriceHistory: jest.fn(),
    getCurrentPrice: jest.fn(),
    createPrice: jest.fn(),
  };

  const planPermanenceServiceMock = {
    getOfferOrThrow: jest.fn(),
    updateOffer: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [CatalogController],
      providers: [
        { provide: CatalogService, useValue: catalogServiceMock },
        { provide: PriceHistoryService, useValue: priceHistoryServiceMock },
        { provide: PlanPermanenceService, useValue: planPermanenceServiceMock },
        JwtAuthGuard,
        RolesGuard,
        PermissionsGuard,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('GET /api/v1/commercial/catalog retorna lista paginada y propaga filtros', async () => {
    catalogServiceMock.findAll.mockResolvedValue({
      data: [],
      meta: { nextCursor: null, total: 0 },
    });

    await request(app.getHttpServer())
      .get('/api/v1/commercial/catalog?type=PLAN&name=fibra&limit=5&isActive=true')
      .set('Authorization', 'Bearer sales-token')
      .expect(200)
      .expect(({ body }) => {
        expect(body.data.meta.total).toBe(0);
        expect(body.data.meta.nextCursor).toBeNull();
        expect(Array.isArray(body.data.data)).toBe(true);
      });

    expect(catalogServiceMock.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        type: CatalogItemType.PLAN,
        name: 'fibra',
        limit: 5,
        isActive: true,
      }),
    );
  });

  it('GET /api/v1/commercial/catalog aplica limit default 20 si se omite', async () => {
    catalogServiceMock.findAll.mockResolvedValue({
      data: [],
      meta: { nextCursor: null, total: 0 },
    });

    await request(app.getHttpServer())
      .get('/api/v1/commercial/catalog?type=PLAN')
      .set('Authorization', 'Bearer sales-token')
      .expect(200);

    expect(catalogServiceMock.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        type: CatalogItemType.PLAN,
        limit: 20,
      }),
    );
  });

  it('GET /api/v1/commercial/catalog propaga el filtro de ítems sin concepto fiscal', async () => {
    catalogServiceMock.findAll.mockResolvedValue({
      data: [{ id: 'legacy-item', vatConcept: null }],
      meta: { nextCursor: null, total: 1 },
    });

    await request(app.getHttpServer())
      .get('/api/v1/commercial/catalog?missingVatConcept=true')
      .set('Authorization', 'Bearer sales-token')
      .expect(200)
      .expect(({ body }) => {
        expect(body.data.data).toEqual([{ id: 'legacy-item', vatConcept: null }]);
      });

    expect(catalogServiceMock.findAll).toHaveBeenCalledWith(
      expect.objectContaining({ missingVatConcept: true }),
    );
  });

  it('GET /api/v1/commercial/catalog propaga page y limit en modo page', async () => {
    catalogServiceMock.findAll.mockResolvedValue({
      data: [],
      meta: { mode: 'page', page: 2, limit: 20, total: 0, totalPages: 0 },
    });

    await request(app.getHttpServer())
      .get('/api/v1/commercial/catalog?type=PLAN&page=2&limit=20')
      .set('Authorization', 'Bearer sales-token')
      .expect(200);

    expect(catalogServiceMock.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        type: CatalogItemType.PLAN,
        page: 2,
        limit: 20,
      }),
    );
  });

  it('GET /api/v1/commercial/catalog propaga sortBy y sortDir', async () => {
    catalogServiceMock.findAll.mockResolvedValue({
      data: [],
      meta: { mode: 'page', page: 1, limit: 20, total: 0, totalPages: 0 },
    });

    await request(app.getHttpServer())
      .get('/api/v1/commercial/catalog?type=PLAN&page=1&limit=20&sortBy=name&sortDir=desc')
      .set('Authorization', 'Bearer sales-token')
      .expect(200);

    expect(catalogServiceMock.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        type: CatalogItemType.PLAN,
        page: 1,
        limit: 20,
        sortBy: 'name',
        sortDir: 'desc',
      }),
    );
  });

  it('GET /api/v1/commercial/catalog rechaza page y cursor juntos', async () => {
    catalogServiceMock.findAll.mockRejectedValue(
      new BadRequestException('Los parámetros page y cursor son excluyentes; envíe solo uno.'),
    );

    await request(app.getHttpServer())
      .get('/api/v1/commercial/catalog?type=PLAN&page=1&cursor=abc')
      .set('Authorization', 'Bearer sales-token')
      .expect(400);

    expect(catalogServiceMock.findAll).toHaveBeenCalled();
  });

  it('GET /api/v1/commercial/catalog rechaza limit=999 en el boundary', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/commercial/catalog?type=PLAN&page=1&limit=999')
      .set('Authorization', 'Bearer sales-token')
      .expect(400);

    expect(catalogServiceMock.findAll).not.toHaveBeenCalled();
  });

  it('GET /api/v1/commercial/catalog retorna 401 sin JWT', async () => {
    await request(app.getHttpServer()).get('/api/v1/commercial/catalog').expect(401);
  });

  it('POST /api/v1/commercial/catalog/plans crea plan y fuerza type PLAN', async () => {
    catalogServiceMock.create.mockResolvedValue({ id: 'plan-1', type: CatalogItemType.PLAN });

    await request(app.getHttpServer())
      .post('/api/v1/commercial/catalog/plans')
      .set('Authorization', 'Bearer admin-token')
      .send({
        name: 'Plan Fibra 300',
        vatConcept: VatConcept.INTERNET_ACCESS,
        technology: 'FTTH',
        downloadSpeedMbps: 300,
        uploadSpeedMbps: 300,
        installationRule: InstallationRule.ON_DEMAND,
      })
      .expect(201)
      .expect(({ body }) => {
        expect(body.data.id).toBe('plan-1');
      });

    expect(catalogServiceMock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        type: CatalogItemType.PLAN,
        name: 'Plan Fibra 300',
      }),
    );
  });

  it('POST /api/v1/commercial/catalog/plans rechaza crear sin concepto fiscal', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/commercial/catalog/plans')
      .set('Authorization', 'Bearer admin-token')
      .send({
        name: 'Plan sin concepto',
        technology: 'FTTH',
        downloadSpeedMbps: 100,
        uploadSpeedMbps: 100,
      })
      .expect(400);

    expect(catalogServiceMock.create).not.toHaveBeenCalled();
  });

  it('POST /api/v1/commercial/catalog/products valida payload segun DTO', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/commercial/catalog/products')
      .set('Authorization', 'Bearer admin-token')
      .send({
        name: 'Router WiFi 6',
        category: 'INVALID_CATEGORY',
      })
      .expect(400);

    expect(catalogServiceMock.create).not.toHaveBeenCalled();
  });

  it('POST /api/v1/commercial/catalog/products crea producto comercial', async () => {
    catalogServiceMock.create.mockResolvedValue({ id: 'prod-1', type: CatalogItemType.PRODUCT });

    await request(app.getHttpServer())
      .post('/api/v1/commercial/catalog/products')
      .set('Authorization', 'Bearer admin-token')
      .send({
        name: 'Router WiFi 6',
        vatConcept: VatConcept.EQUIPMENT_SALE,
        category: ProductCategory.CPE,
        isLoan: true,
        requiresInventory: true,
      })
      .expect(201);

    expect(catalogServiceMock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        type: CatalogItemType.PRODUCT,
        category: ProductCategory.CPE,
      }),
    );
  });

  it('GET /api/v1/commercial/catalog/:id/price consulta precio vigente por segmento', async () => {
    priceHistoryServiceMock.getCurrentPrice.mockResolvedValue({ basePrice: '89900.00' });

    await request(app.getHttpServer())
      .get(
        '/api/v1/commercial/catalog/11111111-1111-1111-1111-111111111111/price?segment=RESIDENTIAL',
      )
      .set('Authorization', 'Bearer sales-token')
      .expect(200)
      .expect(({ body }) => {
        expect(body.data.basePrice).toBe('89900.00');
      });

    expect(priceHistoryServiceMock.getCurrentPrice).toHaveBeenCalledWith(
      '11111111-1111-1111-1111-111111111111',
      CustomerSegment.RESIDENTIAL,
    );
  });

  it('POST /api/v1/commercial/catalog/:id/prices registra un precio SCD con actor autenticado', async () => {
    priceHistoryServiceMock.createPrice.mockResolvedValue({ id: 'price-1' });

    await request(app.getHttpServer())
      .post('/api/v1/commercial/catalog/11111111-1111-1111-1111-111111111111/prices')
      .set('Authorization', 'Bearer admin-token')
      .send({
        customerSegment: CustomerSegment.RESIDENTIAL,
        basePrice: '89900.00',
        installationFee: '0.00',
      })
      .expect(201);

    expect(priceHistoryServiceMock.createPrice).toHaveBeenCalledWith(
      '11111111-1111-1111-1111-111111111111',
      {
        customerSegment: CustomerSegment.RESIDENTIAL,
        basePrice: '89900.00',
        installationFee: '0.00',
      },
      'usr-admin-sub',
    );
  });

  it('POST /api/v1/commercial/catalog/services crea servicio comercial', async () => {
    catalogServiceMock.create.mockResolvedValue({ id: 'svc-1', type: CatalogItemType.SERVICE });

    await request(app.getHttpServer())
      .post('/api/v1/commercial/catalog/services')
      .set('Authorization', 'Bearer admin-token')
      .send({
        name: 'IP pública',
        vatConcept: VatConcept.INDEPENDENT_SERVICE,
        chargeType: 'RECURRING',
      })
      .expect(201);

    expect(catalogServiceMock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        type: CatalogItemType.SERVICE,
        name: 'IP pública',
      }),
    );
  });

  it('PATCH /api/v1/commercial/catalog/:id actualiza el ítem', async () => {
    catalogServiceMock.update.mockResolvedValue({ id: '11111111-1111-1111-1111-111111111111' });

    await request(app.getHttpServer())
      .patch('/api/v1/commercial/catalog/11111111-1111-1111-1111-111111111111')
      .set('Authorization', 'Bearer admin-token')
      .send({ name: 'Plan Fibra 400', vatConcept: VatConcept.INTERNET_ACCESS })
      .expect(200);

    expect(catalogServiceMock.update).toHaveBeenCalledWith(
      '11111111-1111-1111-1111-111111111111',
      expect.objectContaining({ name: 'Plan Fibra 400', vatConcept: VatConcept.INTERNET_ACCESS }),
    );
  });

  it('DELETE /api/v1/commercial/catalog/:id elimina el ítem', async () => {
    catalogServiceMock.remove.mockResolvedValue(undefined);

    await request(app.getHttpServer())
      .delete('/api/v1/commercial/catalog/11111111-1111-1111-1111-111111111111')
      .set('Authorization', 'Bearer admin-token')
      .expect(200);

    expect(catalogServiceMock.remove).toHaveBeenCalledWith('11111111-1111-1111-1111-111111111111');
  });

  it('POST /api/v1/commercial/catalog/plans retorna 403 con rol de solo lectura', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/commercial/catalog/plans')
      .set('Authorization', 'Bearer sales-token')
      .send({
        name: 'Plan Fibra 300',
        technology: 'FTTH',
        downloadSpeedMbps: 300,
        uploadSpeedMbps: 300,
        installationRule: InstallationRule.ON_DEMAND,
      })
      .expect(403);

    expect(catalogServiceMock.create).not.toHaveBeenCalled();
  });

  describe('oferta de permanencia del plan (bloque H)', () => {
    const PLAN = '33333333-3333-4333-8333-333333333333';
    const OFFER = {
      installationFee: 200000,
      offersPermanence: true,
      months: 12,
      discountedOrDeferredAmount: 120000,
    };
    /** El cuerpo del PUT no lleva cargo: es el installation_fee del historial de precios. */
    const BODY = { offersPermanence: true, months: 12, discountedOrDeferredAmount: 120000 };

    it('GET devuelve la oferta', async () => {
      planPermanenceServiceMock.getOfferOrThrow.mockResolvedValue(OFFER);
      const res = await request(app.getHttpServer())
        .get(`/api/v1/commercial/catalog/${PLAN}/permanence-offer`)
        .set('Authorization', 'Bearer admin-token')
        .expect(200);
      expect(res.body).toEqual({ data: OFFER });
    });

    it('PUT valida y pasa el actor del JWT', async () => {
      planPermanenceServiceMock.updateOffer.mockResolvedValue(OFFER);
      await request(app.getHttpServer())
        .put(`/api/v1/commercial/catalog/${PLAN}/permanence-offer`)
        .set('Authorization', 'Bearer admin-token')
        .send(BODY)
        .expect(200);
      expect(planPermanenceServiceMock.updateOffer).toHaveBeenCalledWith(
        PLAN,
        BODY,
        'usr-admin-sub',
      );
    });

    it.each([
      { ...BODY, months: 13 },
      { ...BODY, discountedOrDeferredAmount: 0 },
      { ...BODY, offersPermanence: false },
      { ...BODY, extra: true },
      OFFER,
      { ...BODY, connectionFee: 200000 },
    ])('PUT rechaza %j con 400', async (body) => {
      await request(app.getHttpServer())
        .put(`/api/v1/commercial/catalog/${PLAN}/permanence-offer`)
        .set('Authorization', 'Bearer admin-token')
        .send(body)
        .expect(400);
      expect(planPermanenceServiceMock.updateOffer).not.toHaveBeenCalled();
    });

    it('PUT exige token', async () => {
      await request(app.getHttpServer())
        .put(`/api/v1/commercial/catalog/${PLAN}/permanence-offer`)
        .send(BODY)
        .expect(401);
    });
  });
});
