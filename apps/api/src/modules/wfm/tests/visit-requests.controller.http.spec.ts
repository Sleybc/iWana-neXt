import {
  BadRequestException,
  INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import {
  AccessPermissionKey,
  UserRole,
  VisitRequestStatus,
  WorkOrderSourceContext,
  WfmWorkType,
  WorkOrderPriority,
} from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { IS_PUBLIC_KEY } from '../../auth/decorators/public.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { RequestTemplatePermissionsGuard } from '../../access-control/tests/template-permissions-guard';
import { WfmController } from '../wfm.controller';
import { WfmOrganizationSitesReadPort } from '../ports/wfm-organization-sites-read.port';
import { WfmTenantSettingsReadPort } from '../ports/wfm-tenant-settings-read.port';
import { ScheduleEventsService } from '../services/schedule-events.service';
import { ScheduleRecommendationsService } from '../services/schedule-recommendations.service';
import { VisitRequestsService } from '../services/visit-requests.service';
import { WorkOrdersService } from '../services/work-orders.service';
import { TechnicianAvailabilityService } from '../services/technician-availability.service';
import { WfmDashboardService } from '../services/wfm-dashboard.service';
import { OperatingWindowResolverService } from '../services/operating-window-resolver.service';
import { BusinessHoursClosuresReadPort } from '../../organization/ports/business-hours-closures-read.port';
import { NonRealizationCausesService } from '../services/non-realization-causes.service';
import { NonRealizationSlaService } from '../services/non-realization-sla.service';
import { OperationalEventualitiesService } from '../services/operational-eventualities.service';

const VISIT_REQUEST_ID = '550e8400-e29b-41d4-a716-446655440001';

function expectValidationMessageContains(message: unknown, field: string): void {
  const normalized = Array.isArray(message) ? message.join(' ') : String(message);
  expect(normalized).toContain(field);
}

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

      if (isPublic) return true;

      const req = context.switchToHttp().getRequest();
      const authHeader = req.headers.authorization;

      if (authHeader === 'Bearer admin-token') {
        req.user = {
          sub: 'admin-001',
          email: 'admin@test.com',
          role: UserRole.ADMIN,
          tenantId: 'tenant-001',
          schemaName: 'tenant_001',
          jti: 'jti-admin',
          type: 'tenant',
        } as any;
        return true;
      }

      if (authHeader === 'Bearer noc-token') {
        req.user = {
          sub: 'noc-001',
          email: 'noc@test.com',
          role: UserRole.NOC,
          tenantId: 'tenant-001',
          schemaName: 'tenant_001',
          jti: 'jti-noc',
          type: 'tenant',
        } as any;
        return true;
      }

      if (authHeader === 'Bearer tech-token') {
        req.user = {
          sub: 'tech-001',
          email: 'tech@test.com',
          role: UserRole.TECHNICIAN,
          tenantId: 'tenant-001',
          schemaName: 'tenant_001',
          jti: 'jti-tech',
          type: 'tenant',
        } as any;
        return true;
      }

      if (authHeader === 'Bearer sales-token') {
        req.user = {
          sub: 'sales-001',
          email: 'sales@test.com',
          role: UserRole.SALES,
          tenantId: 'tenant-001',
          schemaName: 'tenant_001',
          jti: 'jti-sales',
          type: 'tenant',
        } as any;
        return true;
      }

      return false;
    }
  },
}));

describe('VisitRequestsController (HTTP Contract)', () => {
  let app: INestApplication;
  const mockScheduleRecommendationsService = {
    recommend: jest.fn(),
  };
  const mockVisitRequestsService = {
    listVisitRequests: jest.fn(),
    getFilterOptions: jest.fn(),
    createVisitRequest: jest.fn(),
    getVisitRequestById: jest.fn(),
    updateVisitRequestContext: jest.fn(),
    prepareVisitRequestRecommendation: jest.fn(),
    scheduleVisitRequest: jest.fn(),
    cancelVisitRequest: jest.fn(),
    rejectVisitRequest: jest.fn(),
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [WfmController],
      providers: [
        { provide: NonRealizationCausesService, useValue: {} },
        { provide: NonRealizationSlaService, useValue: {} },
        { provide: ScheduleEventsService, useValue: {} },
        { provide: VisitRequestsService, useValue: mockVisitRequestsService },
        { provide: ScheduleRecommendationsService, useValue: mockScheduleRecommendationsService },
        { provide: WorkOrdersService, useValue: {} },
        { provide: TechnicianAvailabilityService, useValue: {} },
        { provide: WfmDashboardService, useValue: {} },
        { provide: OperationalEventualitiesService, useValue: {} },
        { provide: WfmOrganizationSitesReadPort, useValue: { listDispatchSites: jest.fn() } },
        { provide: WfmTenantSettingsReadPort, useValue: { getTimezone: jest.fn() } },
        { provide: OperatingWindowResolverService, useValue: { resolve: jest.fn() } },
        { provide: BusinessHoursClosuresReadPort, useValue: {} },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(new (JwtAuthGuard as any)())
      .overrideGuard(PermissionsGuard)
      .useValue(new RequestTemplatePermissionsGuard())
      .compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('GET /api/v1/wfm/visit-requests — list with filters', () => {
    it('should return 400 when invalid status enum is provided', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests')
        .query({ status: 'INVALID_STATUS' })
        .set('Authorization', 'Bearer admin-token')
        .expect(400);

      expectValidationMessageContains(response.body.message, 'status');
    });

    it('should return 400 when invalid originContext enum is provided', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests')
        .query({ originContext: 'INVALID_CONTEXT' })
        .set('Authorization', 'Bearer admin-token')
        .expect(400);

      expectValidationMessageContains(response.body.message, 'originContext');
    });

    it('should return 400 when invalid workType enum is provided', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests')
        .query({ workType: 'INVALID_TYPE' })
        .set('Authorization', 'Bearer admin-token')
        .expect(400);

      expectValidationMessageContains(response.body.message, 'workType');
    });

    it('should return 400 when invalid priority enum is provided', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests')
        .query({ priority: 'INVALID_PRIORITY' })
        .set('Authorization', 'Bearer admin-token')
        .expect(400);

      expectValidationMessageContains(response.body.message, 'priority');
    });

    it('should return 400 when page is less than 1', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests')
        .query({ page: 0 })
        .set('Authorization', 'Bearer admin-token')
        .expect(400);

      expectValidationMessageContains(response.body.message, 'page');
    });

    it('should return 400 when limit exceeds 100', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests')
        .query({ limit: 101 })
        .set('Authorization', 'Bearer admin-token')
        .expect(400);

      expectValidationMessageContains(response.body.message, 'limit');
    });

    it('should return 403 when TECHNICIAN role tries to list global visit requests', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests')
        .set('Authorization', 'Bearer tech-token')
        .expect(403);
    });

    it('should allow ADMIN to list visit requests with valid filters', async () => {
      mockVisitRequestsService.listVisitRequests.mockResolvedValue({
        items: [],
        meta: { total: 0, page: 1, limit: 20, totalPages: 0 },
      });

      await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests')
        .query({
          status: VisitRequestStatus.PENDING,
          workType: WfmWorkType.INSTALLATION,
          priority: WorkOrderPriority.HIGH,
          page: 1,
          limit: 20,
        })
        .set('Authorization', 'Bearer admin-token')
        .expect(200);

      expect(mockVisitRequestsService.listVisitRequests).toHaveBeenCalledWith(
        expect.objectContaining({
          status: VisitRequestStatus.PENDING,
          workType: WfmWorkType.INSTALLATION,
          priority: WorkOrderPriority.HIGH,
          page: 1,
          limit: 20,
        }),
        expect.arrayContaining([AccessPermissionKey.WFM_DISPATCH_READ]),
      );
    });

    it('accepts subscriberId as a UUID filter', async () => {
      const subscriberId = '550e8400-e29b-41d4-a716-446655440011';
      mockVisitRequestsService.listVisitRequests.mockResolvedValue({
        items: [],
        meta: { total: 0, page: 1, limit: 20, totalPages: 0 },
      });

      await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests')
        .query({ subscriberId })
        .set('Authorization', 'Bearer admin-token')
        .expect(200);

      expect(mockVisitRequestsService.listVisitRequests).toHaveBeenCalledWith(
        expect.objectContaining({ subscriberId }),
        expect.arrayContaining([AccessPermissionKey.WFM_DISPATCH_READ]),
      );
    });

    it('rejects subscriberId when it is not a UUID', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests')
        .query({ subscriberId: 'not-a-uuid' })
        .set('Authorization', 'Bearer admin-token')
        .expect(400);

      expectValidationMessageContains(response.body.message, 'subscriberId');
    });

    it('should allow NOC to list visit requests with municipality filter', async () => {
      mockVisitRequestsService.listVisitRequests.mockResolvedValue({
        items: [],
        meta: { total: 0, page: 1, limit: 20, totalPages: 0 },
      });

      await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests')
        .query({ municipality: 'Bogota' })
        .set('Authorization', 'Bearer noc-token')
        .expect(200);

      expect(mockVisitRequestsService.listVisitRequests).toHaveBeenCalledWith(
        expect.objectContaining({ municipality: 'Bogota' }),
        expect.arrayContaining([AccessPermissionKey.WFM_DISPATCH_READ]),
      );
    });

    it('should allow ADMIN to pre-search by originRef and expedienteId (ADR-076)', async () => {
      const expedienteId = '550e8400-e29b-41d4-a716-446655440000';
      mockVisitRequestsService.listVisitRequests.mockResolvedValue({
        items: [],
        meta: { total: 0, page: 1, limit: 5, totalPages: 0 },
      });

      await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests')
        .query({
          originRef: expedienteId,
          expedienteId,
          originContext: WorkOrderSourceContext.CRM,
          workType: WfmWorkType.INSTALLATION,
          page: 1,
          limit: 5,
        })
        .set('Authorization', 'Bearer admin-token')
        .expect(200);

      expect(mockVisitRequestsService.listVisitRequests).toHaveBeenCalledWith(
        expect.objectContaining({
          originRef: expedienteId,
          expedienteId,
          originContext: WorkOrderSourceContext.CRM,
          workType: WfmWorkType.INSTALLATION,
          page: 1,
          limit: 5,
        }),
        expect.arrayContaining([AccessPermissionKey.WFM_DISPATCH_READ]),
      );
    });

    // Ola 8 (SR8-06): la bandeja de todos los orígenes es de `wfm.dispatch.read`. H-11 (deuda D2): la
    // plantilla de SALES trae `wfm.visit_requests.read`, que ahora también abre la ruta; el servicio,
    // sin `dispatch.read`, limita el listado al origen CRM. Antes era 403 (la spec anulaba el guard).
    it('H-11: SALES con solo wfm.visit_requests.read entra a la bandeja y el servicio recibe sus permisos', async () => {
      mockVisitRequestsService.listVisitRequests.mockResolvedValue({
        items: [],
        meta: { total: 0, page: 1, limit: 5, totalPages: 0 },
      });

      await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests')
        .query({ originRef: '550e8400-e29b-41d4-a716-446655440010', page: 1, limit: 5 })
        .set('Authorization', 'Bearer sales-token')
        .expect(200);

      const permissions = mockVisitRequestsService.listVisitRequests.mock.calls[0][1] as string[];
      expect(permissions).toContain(AccessPermissionKey.WFM_VISIT_REQUESTS_READ);
      expect(permissions).not.toContain(AccessPermissionKey.WFM_DISPATCH_READ);
    });

    it('H-11: TECHNICIAN, sin ninguna de las dos claves, sigue en 403 sin llegar al servicio', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests')
        .set('Authorization', 'Bearer tech-token')
        .expect(403);

      expect(mockVisitRequestsService.listVisitRequests).not.toHaveBeenCalled();
    });

    describe('SR8-11: datos del suscriptor por grupos crm.subscribers.*', () => {
      const row = {
        id: 'vr-1',
        status: VisitRequestStatus.READY_TO_SCHEDULE,
        municipality: 'Bogotá',
        address: 'Cra 1 # 2-3',
        latitude: 4.6,
        longitude: -74.1,
        subscriberId: '550e8400-e29b-41d4-a716-446655440011',
        customerDisplayName: 'Cliente de prueba',
      };
      const page = () => ({
        items: [{ ...row }],
        meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
      });

      it('el listado de NOC (crm.subscribers.list, sin direcciones) oculta dirección y coordenadas y deja la identidad', async () => {
        mockVisitRequestsService.listVisitRequests.mockResolvedValue(page());

        const { body } = await request(app.getHttpServer())
          .get('/api/v1/wfm/visit-requests')
          .set('Authorization', 'Bearer noc-token')
          .expect(200);

        expect(body.items[0]).toMatchObject({
          customerDisplayName: 'Cliente de prueba',
          subscriberId: row.subscriberId,
          municipality: 'Bogotá',
          address: null,
          latitude: null,
          longitude: null,
        });
        expect(body.meta.total).toBe(1);
      });

      it('el listado de ADMIN, con todos los grupos, no se toca', async () => {
        mockVisitRequestsService.listVisitRequests.mockResolvedValue(page());

        const { body } = await request(app.getHttpServer())
          .get('/api/v1/wfm/visit-requests')
          .set('Authorization', 'Bearer admin-token')
          .expect(200);

        expect(body.items[0]).toMatchObject({ address: 'Cra 1 # 2-3', latitude: 4.6 });
      });

      it('la ficha de SALES (read y address.read) conserva todo; la bandeja no trae la dirección (address.list)', async () => {
        mockVisitRequestsService.getVisitRequestById.mockResolvedValue({ ...row });
        mockVisitRequestsService.listVisitRequests.mockResolvedValue(page());

        const detail = await request(app.getHttpServer())
          .get(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}`)
          .set('Authorization', 'Bearer sales-token')
          .expect(200);
        const list = await request(app.getHttpServer())
          .get('/api/v1/wfm/visit-requests')
          .set('Authorization', 'Bearer sales-token')
          .expect(200);

        expect(detail.body).toMatchObject({
          address: 'Cra 1 # 2-3',
          customerDisplayName: 'Cliente de prueba',
        });
        expect(list.body.items[0]).toMatchObject({
          customerDisplayName: 'Cliente de prueba',
          address: null,
        });
      });

      it('la ficha de NOC no trae la dirección (sin address.read) pero sí el nombre', async () => {
        mockVisitRequestsService.getVisitRequestById.mockResolvedValue({ ...row });

        const { body } = await request(app.getHttpServer())
          .get(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}`)
          .set('Authorization', 'Bearer noc-token')
          .expect(200);

        expect(body).toMatchObject({ customerDisplayName: 'Cliente de prueba', address: null });
      });
    });

    it('should return 400 when expedienteId is not a UUID', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests')
        .query({ expedienteId: 'not-a-uuid' })
        .set('Authorization', 'Bearer admin-token')
        .expect(400);

      expectValidationMessageContains(response.body.message, 'expedienteId');
    });
  });

  describe('POST /api/v1/wfm/visit-requests — create', () => {
    const validPayload = {
      originContext: WorkOrderSourceContext.CRM,
      originRef: 'EXP-2026-001',
      originLabel: 'Expediente EXP-2026-001',
      workType: WfmWorkType.INSTALLATION,
      priority: WorkOrderPriority.NORMAL,
      title: 'Instalacion fibra optica',
      description: 'Instalacion residencial',
      address: 'Calle 123 #45-67',
      municipality: 'Bogota',
      sector: 'Chapinero',
      latitude: 4.711,
      longitude: -74.0721,
    };

    it('should return 400 when originContext is missing', async () => {
      const { originContext, ...payload } = validPayload;
      const response = await request(app.getHttpServer())
        .post('/api/v1/wfm/visit-requests')
        .send(payload)
        .set('Authorization', 'Bearer admin-token')
        .expect(400);

      expectValidationMessageContains(response.body.message, 'originContext');
    });

    it('should return 400 when workType is missing', async () => {
      const { workType, ...payload } = validPayload;
      const response = await request(app.getHttpServer())
        .post('/api/v1/wfm/visit-requests')
        .send(payload)
        .set('Authorization', 'Bearer admin-token')
        .expect(400);

      expectValidationMessageContains(response.body.message, 'workType');
    });

    it('should return 400 when title is missing', async () => {
      const { title, ...payload } = validPayload;
      const response = await request(app.getHttpServer())
        .post('/api/v1/wfm/visit-requests')
        .send(payload)
        .set('Authorization', 'Bearer admin-token')
        .expect(400);

      expectValidationMessageContains(response.body.message, 'title');
    });

    it('should return 400 when title exceeds max length', async () => {
      const payload = { ...validPayload, title: 'a'.repeat(161) };
      const response = await request(app.getHttpServer())
        .post('/api/v1/wfm/visit-requests')
        .send(payload)
        .set('Authorization', 'Bearer admin-token')
        .expect(400);

      expectValidationMessageContains(response.body.message, 'title');
    });

    it('should return 201 and create visit request with valid payload', async () => {
      mockVisitRequestsService.createVisitRequest.mockResolvedValue({
        id: 'vr-001',
        ...validPayload,
        status: VisitRequestStatus.PENDING,
        tenantId: 'tenant-001',
        requestedByUserId: 'admin-001',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const response = await request(app.getHttpServer())
        .post('/api/v1/wfm/visit-requests')
        .send(validPayload)
        .set('Authorization', 'Bearer admin-token')
        .expect(201);

      expect(response.body.id).toBe('vr-001');
      expect(response.body.status).toBe(VisitRequestStatus.PENDING);
      expect(mockVisitRequestsService.createVisitRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          originContext: WorkOrderSourceContext.CRM,
          workType: WfmWorkType.INSTALLATION,
          title: 'Instalacion fibra optica',
        }),
        expect.objectContaining({ sub: 'admin-001' }),
        expect.arrayContaining([AccessPermissionKey.WFM_SCHEDULE_MANAGE]),
      );
    });

    it('should return 403 when TECHNICIAN role tries to create visit request', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/wfm/visit-requests')
        .send(validPayload)
        .set('Authorization', 'Bearer tech-token')
        .expect(403);
    });
  });

  describe('GET /api/v1/wfm/visit-requests/filter-options — territorial options', () => {
    it('should return 200 with territorial options for ADMIN', async () => {
      mockVisitRequestsService.getFilterOptions.mockResolvedValue({
        municipalities: [{ value: 'Bogota', label: 'Bogota', count: 4 }],
        sectors: [{ value: 'Chapinero', label: 'Chapinero', municipality: 'Bogota', count: 2 }],
      });

      const response = await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests/filter-options')
        .query({ municipality: 'Bogota' })
        .set('Authorization', 'Bearer admin-token')
        .expect(200);

      expect(response.body.municipalities).toHaveLength(1);
      expect(response.body.sectors).toHaveLength(1);
      expect(mockVisitRequestsService.getFilterOptions).toHaveBeenCalledWith(
        expect.objectContaining({ municipality: 'Bogota' }),
      );
    });

    it('should return 403 when TECHNICIAN tries to load filter options', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests/filter-options')
        .set('Authorization', 'Bearer tech-token')
        .expect(403);
    });
  });

  describe('GET /api/v1/wfm/visit-requests/:id — get by ID', () => {
    it('should return 404 when visit request is not found', async () => {
      mockVisitRequestsService.getVisitRequestById.mockRejectedValue(
        new NotFoundException('Visit request not found'),
      );

      await request(app.getHttpServer())
        .get(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}`)
        .set('Authorization', 'Bearer admin-token')
        .expect(404);
    });

    it('should return 200 and visit request when found', async () => {
      const mockVisitRequest = {
        id: VISIT_REQUEST_ID,
        status: VisitRequestStatus.PENDING,
        originContext: WorkOrderSourceContext.CRM,
        workType: WfmWorkType.INSTALLATION,
        priority: WorkOrderPriority.NORMAL,
        title: 'Instalacion fibra optica',
        tenantId: 'tenant-001',
      };

      mockVisitRequestsService.getVisitRequestById.mockResolvedValue(mockVisitRequest);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}`)
        .set('Authorization', 'Bearer admin-token')
        .expect(200);

      expect(response.body.id).toBe(VISIT_REQUEST_ID);
      expect(response.body.status).toBe(VisitRequestStatus.PENDING);
    });
  });

  describe('PATCH /api/v1/wfm/visit-requests/:id/context — update context', () => {
    const updatePayload = {
      description: 'Informacion adicional',
      address: 'Calle 123 #45-67',
      municipality: 'Bogota',
      sector: 'Chapinero',
      latitude: 4.711,
      longitude: -74.0721,
    };

    it('should return 404 when visit request is not found', async () => {
      mockVisitRequestsService.updateVisitRequestContext.mockRejectedValue(
        new NotFoundException('Visit request not found'),
      );

      await request(app.getHttpServer())
        .patch(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}/context`)
        .send(updatePayload)
        .set('Authorization', 'Bearer admin-token')
        .expect(404);
    });

    it('should return 200 and updated visit request', async () => {
      const mockUpdated = {
        id: VISIT_REQUEST_ID,
        status: VisitRequestStatus.READY_TO_SCHEDULE,
        ...updatePayload,
      };

      mockVisitRequestsService.updateVisitRequestContext.mockResolvedValue(mockUpdated);

      const response = await request(app.getHttpServer())
        .patch(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}/context`)
        .send(updatePayload)
        .set('Authorization', 'Bearer admin-token')
        .expect(200);

      expect(response.body.id).toBe(VISIT_REQUEST_ID);
      expect(response.body.status).toBe(VisitRequestStatus.READY_TO_SCHEDULE);
    });
  });

  describe('POST /api/v1/wfm/visit-requests/:id/schedule-recommendations', () => {
    const recommendationPayload = {
      durationMinutes: 120,
      candidateUserIds: ['550e8400-e29b-41d4-a716-446655440010'],
      searchHorizonDays: 7,
      maxResults: 5,
    };

    it('should return 400 when candidateUserIds is missing', async () => {
      const response = await request(app.getHttpServer())
        .post(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}/schedule-recommendations`)
        .send({ durationMinutes: 120 })
        .set('Authorization', 'Bearer admin-token')
        .expect(400);

      expectValidationMessageContains(response.body.message, 'candidateUserIds');
    });

    it('should return 200 with ordered recommendations for ADMIN', async () => {
      mockVisitRequestsService.prepareVisitRequestRecommendation.mockResolvedValue({
        workType: WfmWorkType.INSTALLATION,
        durationMinutes: 120,
        candidateUserIds: recommendationPayload.candidateUserIds,
        windowStartAt: '2026-06-01T13:00:00.000Z',
        windowEndAt: '2026-06-01T18:00:00.000Z',
        municipality: 'Bogota',
        sector: 'Chapinero',
        maxResults: 5,
      });
      mockScheduleRecommendationsService.recommend.mockResolvedValue([
        {
          technicianId: '550e8400-e29b-41d4-a716-446655440010',
          scheduledStartAt: '2026-06-01T14:00:00.000Z',
          scheduledEndAt: '2026-06-01T16:00:00.000Z',
          score: 92,
          labels: ['Recomendado', 'Misma zona'],
          scoreBreakdown: {
            distance: 30,
            municipality: 25,
            sector: 20,
            routeContinuity: 10,
            load: 5,
            earliest: 2,
          },
          distanceKm: 1.2,
          nearestEventId: '550e8400-e29b-41d4-a716-446655440099',
          totalScheduledMinutes: 180,
          eventCount: 2,
        },
      ]);

      const response = await request(app.getHttpServer())
        .post(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}/schedule-recommendations`)
        .send(recommendationPayload)
        .set('Authorization', 'Bearer admin-token')
        .expect(201);

      expect(response.body).toHaveLength(1);
      expect(mockVisitRequestsService.prepareVisitRequestRecommendation).toHaveBeenCalledWith(
        VISIT_REQUEST_ID,
        expect.objectContaining(recommendationPayload),
        expect.objectContaining({ role: UserRole.ADMIN }),
        expect.arrayContaining([AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE]),
      );
      expect(mockScheduleRecommendationsService.recommend).toHaveBeenCalledWith(
        expect.objectContaining({
          workType: WfmWorkType.INSTALLATION,
          candidateUserIds: recommendationPayload.candidateUserIds,
        }),
      );
    });

    it('should return 400 when no operating hours are configured', async () => {
      mockVisitRequestsService.prepareVisitRequestRecommendation.mockResolvedValue({
        workType: WfmWorkType.INSTALLATION,
        durationMinutes: 120,
        candidateUserIds: recommendationPayload.candidateUserIds,
        windowStartAt: '2026-06-01T13:00:00.000Z',
        windowEndAt: '2026-06-01T18:00:00.000Z',
        municipality: 'Bogota',
        sector: 'Chapinero',
        maxResults: 5,
      });
      mockScheduleRecommendationsService.recommend.mockRejectedValue(
        new BadRequestException(
          'No existe una configuracion de horario operativo para las fechas evaluadas.',
        ),
      );

      const response = await request(app.getHttpServer())
        .post(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}/schedule-recommendations`)
        .send(recommendationPayload)
        .set('Authorization', 'Bearer admin-token')
        .expect(400);

      expect(response.body.message).toBe(
        'No existe una configuracion de horario operativo para las fechas evaluadas.',
      );
    });

    it('should return 403 when TECHNICIAN tries to request recommendations from the inbox', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}/schedule-recommendations`)
        .send(recommendationPayload)
        .set('Authorization', 'Bearer tech-token')
        .expect(403);
    });
  });

  describe('POST /api/v1/wfm/visit-requests/:id/schedule — schedule', () => {
    const schedulePayload = {
      scheduledStartAt: '2026-06-01T09:00:00Z',
      scheduledEndAt: '2026-06-01T11:00:00Z',
      assignedUserId: '550e8400-e29b-41d4-a716-446655440000',
    };

    it('should return 400 when scheduledStartAt is missing', async () => {
      const { scheduledStartAt, ...payload } = schedulePayload;
      const response = await request(app.getHttpServer())
        .post(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}/schedule`)
        .send(payload)
        .set('Authorization', 'Bearer admin-token')
        .expect(400);

      expectValidationMessageContains(response.body.message, 'scheduledStartAt');
    });

    it('should return 400 when assignedUserId is missing', async () => {
      const { assignedUserId, ...payload } = schedulePayload;
      const response = await request(app.getHttpServer())
        .post(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}/schedule`)
        .send(payload)
        .set('Authorization', 'Bearer admin-token')
        .expect(400);

      expectValidationMessageContains(response.body.message, 'assignedUserId');
    });

    it('should return 201 and schedule visit request', async () => {
      const mockScheduled = {
        id: VISIT_REQUEST_ID,
        status: VisitRequestStatus.SCHEDULED,
        scheduleEventId: 'se-001',
        workOrderId: 'wo-001',
      };

      mockVisitRequestsService.scheduleVisitRequest.mockResolvedValue(mockScheduled);

      const response = await request(app.getHttpServer())
        .post(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}/schedule`)
        .send(schedulePayload)
        .set('Authorization', 'Bearer admin-token')
        .expect(201);

      expect(response.body.status).toBe(VisitRequestStatus.SCHEDULED);
      expect(response.body.scheduleEventId).toBe('se-001');
      expect(response.body.workOrderId).toBe('wo-001');
    });

    it('should return 400 when installation schedule is outside tenant business hours', async () => {
      mockVisitRequestsService.scheduleVisitRequest.mockRejectedValue(
        new BadRequestException('Las instalaciones solo pueden agendarse entre 07:00 y 18:00.'),
      );

      await request(app.getHttpServer())
        .post(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}/schedule`)
        .send(schedulePayload)
        .set('Authorization', 'Bearer admin-token')
        .expect(400)
        .expect(({ body }) => {
          expect(body.message).toBe('Las instalaciones solo pueden agendarse entre 07:00 y 18:00.');
        });
    });

    it('should return 403 when TECHNICIAN role tries to schedule', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}/schedule`)
        .send(schedulePayload)
        .set('Authorization', 'Bearer tech-token')
        .expect(403);
    });
  });

  describe('POST /api/v1/wfm/visit-requests/:id/cancel — cancel', () => {
    const cancelPayload = {
      cancelReason: 'Suscriptor solicito cancelacion',
    };

    it('should return 400 when cancelReason is missing', async () => {
      const response = await request(app.getHttpServer())
        .post(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}/cancel`)
        .send({})
        .set('Authorization', 'Bearer admin-token')
        .expect(400);

      expectValidationMessageContains(response.body.message, 'cancelReason');
    });

    it('should return 200 and cancel visit request', async () => {
      const mockCancelled = {
        id: VISIT_REQUEST_ID,
        status: VisitRequestStatus.CANCELLED,
        cancelReason: 'Suscriptor solicito cancelacion',
      };

      mockVisitRequestsService.cancelVisitRequest.mockResolvedValue(mockCancelled);

      const response = await request(app.getHttpServer())
        .post(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}/cancel`)
        .send(cancelPayload)
        .set('Authorization', 'Bearer admin-token')
        .expect(200);

      expect(response.body.status).toBe(VisitRequestStatus.CANCELLED);
    });
  });

  describe('POST /api/v1/wfm/visit-requests/:id/reject — reject', () => {
    const rejectPayload = {
      rejectReason: 'Direccion invalida o sin cobertura',
    };

    it('should return 400 when rejectReason is missing', async () => {
      const response = await request(app.getHttpServer())
        .post(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}/reject`)
        .send({})
        .set('Authorization', 'Bearer admin-token')
        .expect(400);

      expectValidationMessageContains(response.body.message, 'rejectReason');
    });

    it('should return 200 and reject visit request', async () => {
      const mockRejected = {
        id: VISIT_REQUEST_ID,
        status: VisitRequestStatus.REJECTED,
        rejectReason: 'Direccion invalida o sin cobertura',
      };

      mockVisitRequestsService.rejectVisitRequest.mockResolvedValue(mockRejected);

      const response = await request(app.getHttpServer())
        .post(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}/reject`)
        .send(rejectPayload)
        .set('Authorization', 'Bearer admin-token')
        .expect(200);

      expect(response.body.status).toBe(VisitRequestStatus.REJECTED);
    });

    it('should return 403 when TECHNICIAN role tries to reject', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/wfm/visit-requests/${VISIT_REQUEST_ID}/reject`)
        .send(rejectPayload)
        .set('Authorization', 'Bearer tech-token')
        .expect(403);
    });
  });
});
