import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  INestApplication,
  NotFoundException,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  RESCHEDULE_VISIT_ERROR_CODE,
  UserRole,
  ScheduleEventStatus,
  WorkOrderStatus,
  WorkOrderSourceContext,
  WfmWorkType,
} from '@iwana/shared';
import { Reflector } from '@nestjs/core';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { IS_PUBLIC_KEY } from '../../auth/decorators/public.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { EffectivePermissionsService } from '../../access-control/services/effective-permissions.service';
import { categoryKeys } from '../../access-control/tests/category-keys';
import { WfmController } from '../wfm.controller';
import { WfmOrganizationSitesReadPort } from '../ports/wfm-organization-sites-read.port';
import { NonRealizationCausesService } from '../services/non-realization-causes.service';
import { NonRealizationSlaService } from '../services/non-realization-sla.service';
import { ScheduleEventsService } from '../services/schedule-events.service';
import { VisitRequestsService } from '../services/visit-requests.service';
import { WorkOrdersService } from '../services/work-orders.service';
import { TechnicianAvailabilityService } from '../services/technician-availability.service';
import { WfmDashboardService } from '../services/wfm-dashboard.service';
import { ScheduleRecommendationsService } from '../services/schedule-recommendations.service';
import { OperatingWindowResolverService } from '../services/operating-window-resolver.service';
import { BusinessHoursClosuresReadPort } from '../../organization/ports/business-hours-closures-read.port';
import { OperationalEventualitiesService } from '../services/operational-eventualities.service';
import { WfmTenantSettingsReadPort } from '../ports/wfm-tenant-settings-read.port';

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

      if (authHeader === 'Bearer contractor-token') {
        req.user = {
          sub: 'contractor-001',
          email: 'contractor@test.com',
          role: UserRole.CONTRACTOR,
          tenantId: 'tenant-001',
          schemaName: 'tenant_001',
          jti: 'jti-contractor',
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

      if (authHeader === 'Bearer hr-token') {
        req.user = {
          sub: 'hr-001',
          email: 'hr@test.com',
          role: UserRole.HR,
          tenantId: 'tenant-001',
          schemaName: 'tenant_001',
          jti: 'jti-hr',
          type: 'tenant',
        } as any;
        return true;
      }

      if (authHeader === 'Bearer platform-token') {
        req.user = {
          sub: 'platform-001',
          email: 'platform@test.com',
          role: 'SYSTEM_ADMIN',
          jti: 'jti-platform',
          type: 'platform',
        } as any;
        return true;
      }

      throw new UnauthorizedException('Token de acceso invalido o expirado.');
    }
  },
}));

describe('WfmController HTTP', () => {
  let app: INestApplication;

  const scheduleEventsServiceMock = {
    list: jest.fn(),
    create: jest.fn(),
    getById: jest.fn(),
    update: jest.fn(),
    transitionStatus: jest.fn(),
    reschedule: jest.fn(),
    moveToPending: jest.fn(),
    cancel: jest.fn(),
  };

  const workOrdersServiceMock = {
    list: jest.fn(),
    getById: jest.fn(),
    transitionStatus: jest.fn(),
    create: jest.fn(),
    generateCode: jest.fn(),
  };

  const technicianAvailabilityServiceMock = {
    list: jest.fn(),
    create: jest.fn(),
  };

  const visitRequestsServiceMock = {
    listVisitRequests: jest.fn(),
    listEligibleOperationalAssignees: jest.fn(),
    createVisitRequest: jest.fn(),
    getVisitRequestById: jest.fn(),
    updateVisitRequestContext: jest.fn(),
    scheduleVisitRequest: jest.fn(),
    cancelVisitRequest: jest.fn(),
    rejectVisitRequest: jest.fn(),
  };

  const dashboardServiceMock = {
    getSummary: jest.fn(),
  };

  const scheduleRecommendationsServiceMock = {
    recommend: jest.fn(),
  };
  const effectivePermissionsServiceMock = {
    getEffectivePermissionsForUser: jest.fn(),
  };

  const ROLE_BY_USER: Record<string, UserRole> = {
    'admin-001': UserRole.ADMIN,
    'noc-001': UserRole.NOC,
    'tech-001': UserRole.TECHNICIAN,
    'contractor-001': UserRole.CONTRACTOR,
    'sales-001': UserRole.SALES,
    'hr-001': UserRole.HR,
  };

  const EVENT_UUID = '11111111-1111-1111-1111-111111111111';
  const EXPEDIENTE_UUID = '5acea022-2419-453a-a324-1a762853383f';

  const mockEvent = {
    id: EVENT_UUID,
    tenantId: 'tenant-001',
    type: 'INSTALLATION',
    status: ScheduleEventStatus.DRAFT,
    title: 'Instalacion fibra',
    scheduledStartAt: new Date('2026-06-01T09:00:00Z'),
    scheduledEndAt: new Date('2026-06-01T11:00:00Z'),
    assignedUserId: 'tech-001',
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [WfmController],
      providers: [
        {
          provide: NonRealizationCausesService,
          useValue: { listActive: jest.fn().mockResolvedValue([]) },
        },
        {
          provide: NonRealizationSlaService,
          useValue: {
            evaluateSlaAction: jest.fn(),
            consumesRetry: jest.fn(),
            isCustomerCause: jest.fn(),
            computeReclassificationRetryDelta: jest.fn(),
          },
        },
        { provide: ScheduleEventsService, useValue: scheduleEventsServiceMock },
        { provide: VisitRequestsService, useValue: visitRequestsServiceMock },
        { provide: WorkOrdersService, useValue: workOrdersServiceMock },
        { provide: TechnicianAvailabilityService, useValue: technicianAvailabilityServiceMock },
        { provide: WfmDashboardService, useValue: dashboardServiceMock },
        { provide: ScheduleRecommendationsService, useValue: scheduleRecommendationsServiceMock },
        {
          provide: OperationalEventualitiesService,
          useValue: {
            create: jest.fn(),
            findAllByTenant: jest.fn(),
            updateStatus: jest.fn(),
            softDelete: jest.fn(),
          },
        },
        { provide: WfmOrganizationSitesReadPort, useValue: { listDispatchSites: jest.fn() } },
        { provide: WfmTenantSettingsReadPort, useValue: { getTimezone: jest.fn() } },
        { provide: OperatingWindowResolverService, useValue: { resolve: jest.fn() } },
        { provide: BusinessHoursClosuresReadPort, useValue: {} },
        { provide: EffectivePermissionsService, useValue: effectivePermissionsServiceMock },
        Reflector,
        PermissionsGuard,
        JwtAuthGuard,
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
    // ADR-120 ola 8: sin `@Roles`, decide la plantilla de la categoría de cada token (ADMIN, su
    // acceso completo); las pruebas que fijaban el techo de roles lo fijan ahora por permiso.
    effectivePermissionsServiceMock.getEffectivePermissionsForUser.mockImplementation(
      async (userId: string) => [...categoryKeys(ROLE_BY_USER[userId] ?? UserRole.HR)],
    );
  });

  describe('Permisos de agenda', () => {
    it('deniega GET visit-requests con solo WFM_SCHEDULE_READ aunque el rol esté permitido (SR8-06)', async () => {
      effectivePermissionsServiceMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.WFM_SCHEDULE_READ,
      ]);

      await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests')
        .query({ subscriberId: '11111111-1111-4111-8111-111111111111' })
        .set('Authorization', 'Bearer admin-token')
        .expect(403);
      expect(visitRequestsServiceMock.listVisitRequests).not.toHaveBeenCalled();
    });

    it('permite GET visit-requests con WFM_DISPATCH_READ', async () => {
      effectivePermissionsServiceMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.WFM_DISPATCH_READ,
      ]);
      visitRequestsServiceMock.listVisitRequests.mockResolvedValue({
        items: [],
        meta: { total: 0, page: 1, limit: 20, totalPages: 0 },
      });

      await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests')
        .query({ subscriberId: '11111111-1111-4111-8111-111111111111' })
        .set('Authorization', 'Bearer admin-token')
        .expect(200);
      expect(visitRequestsServiceMock.listVisitRequests).toHaveBeenCalled();
    });

    it('H-11: permite GET visit-requests con solo WFM_VISIT_REQUESTS_READ y pasa sus permisos al servicio', async () => {
      effectivePermissionsServiceMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.WFM_VISIT_REQUESTS_READ,
      ]);
      visitRequestsServiceMock.listVisitRequests.mockResolvedValue({
        items: [],
        meta: { total: 0, page: 1, limit: 20, totalPages: 0 },
      });

      await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests')
        .set('Authorization', 'Bearer sales-token')
        .expect(200);
      // Sin `wfm.dispatch.read` el servicio limita el listado al origen CRM.
      expect(visitRequestsServiceMock.listVisitRequests).toHaveBeenCalledWith(expect.anything(), [
        AccessPermissionKey.WFM_VISIT_REQUESTS_READ,
      ]);
    });

    it('deniega GET events sin WFM_SCHEDULE_READ', async () => {
      effectivePermissionsServiceMock.getEffectivePermissionsForUser.mockResolvedValue([]);

      await request(app.getHttpServer())
        .get('/api/v1/wfm/events')
        .query({ subscriberId: '11111111-1111-4111-8111-111111111111' })
        .set('Authorization', 'Bearer admin-token')
        .expect(403);
      expect(scheduleEventsServiceMock.list).not.toHaveBeenCalled();
    });

    it('deniega POST visit-requests sin WFM_SCHEDULE_MANAGE', async () => {
      effectivePermissionsServiceMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.WFM_SCHEDULE_READ,
      ]);

      await request(app.getHttpServer())
        .post('/api/v1/wfm/visit-requests')
        .set('Authorization', 'Bearer admin-token')
        .send({
          originContext: WorkOrderSourceContext.ASSURANCE,
          workType: WfmWorkType.SUPPORT,
          title: 'Visita vinculada',
          ticketId: 'ticket-001',
        })
        .expect(403);
      expect(visitRequestsServiceMock.createVisitRequest).not.toHaveBeenCalled();
    });

    it('permite POST visit-requests con WFM_SCHEDULE_MANAGE', async () => {
      effectivePermissionsServiceMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.WFM_SCHEDULE_MANAGE,
      ]);
      visitRequestsServiceMock.createVisitRequest.mockResolvedValue({ id: 'visit-001' });

      await request(app.getHttpServer())
        .post('/api/v1/wfm/visit-requests')
        .set('Authorization', 'Bearer admin-token')
        .send({
          originContext: WorkOrderSourceContext.ASSURANCE,
          workType: WfmWorkType.SUPPORT,
          title: 'Visita vinculada',
          ticketId: 'ticket-001',
        })
        .expect(201);
      expect(visitRequestsServiceMock.createVisitRequest).toHaveBeenCalled();
    });
  });

  describe('POST /api/v1/wfm/schedule-recommendations', () => {
    it('returns ordered territorial recommendations for ADMIN', async () => {
      scheduleRecommendationsServiceMock.recommend.mockResolvedValue([
        {
          technicianId: '22222222-2222-4222-8222-222222222222',
          scheduledStartAt: '2026-06-01T09:00:00.000Z',
          scheduledEndAt: '2026-06-01T11:00:00.000Z',
          score: 95,
          labels: ['Recomendado', 'Mismo sector/vereda'],
          scoreBreakdown: {
            distance: 35,
            municipality: 25,
            sector: 20,
            routeContinuity: 10,
            load: 3,
            earliest: 2,
          },
          distanceKm: 1.2,
          nearestEventId: 'evt-near',
          totalScheduledMinutes: 180,
          eventCount: 2,
        },
      ]);

      await request(app.getHttpServer())
        .post('/api/v1/wfm/schedule-recommendations')
        .set('Authorization', 'Bearer admin-token')
        .send({
          workType: 'INSTALLATION',
          durationMinutes: 120,
          windowStartAt: '2026-06-01T07:00:00.000Z',
          windowEndAt: '2026-06-01T18:00:00.000Z',
          candidateUserIds: ['22222222-2222-4222-8222-222222222222'],
          municipality: 'Soacha',
          sector: 'Vereda Primavera',
          latitude: 4.583,
          longitude: -74.216,
        })
        .expect(201)
        .expect(({ body }) => {
          expect(body[0].labels).toContain('Recomendado');
          expect(scheduleRecommendationsServiceMock.recommend).toHaveBeenCalledWith(
            expect.objectContaining({ sector: 'Vereda Primavera' }),
          );
        });
    });

    it('returns 403 for TECHNICIAN because recommendations are coordinator-only', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/wfm/schedule-recommendations')
        .set('Authorization', 'Bearer tech-token')
        .send({
          workType: 'INSTALLATION',
          durationMinutes: 60,
          windowStartAt: '2026-06-01T07:00:00.000Z',
          windowEndAt: '2026-06-01T18:00:00.000Z',
          candidateUserIds: ['22222222-2222-4222-8222-222222222222'],
        })
        .expect(403);
    });
  });

  describe('GET /api/v1/wfm/eligible-assignees', () => {
    it('returns 200 with eligible operational assignees for ADMIN', async () => {
      visitRequestsServiceMock.listEligibleOperationalAssignees.mockResolvedValue([
        {
          id: 'tech-eligible-001',
          email: 'tecnica@test.com',
          firstName: 'Paula',
          lastName: 'Plaza',
          role: UserRole.TECHNICIAN,
          status: 'ACTIVE',
          tenantId: 'tenant-1',
          isOperationalResource: true,
          jobTitle: 'Técnica de campo',
          deletedAt: null,
        },
      ]);

      await request(app.getHttpServer())
        .get('/api/v1/wfm/eligible-assignees')
        .set('Authorization', 'Bearer admin-token')
        .expect(200)
        .expect(({ body }) => {
          expect(body).toEqual([
            expect.objectContaining({
              id: 'tech-eligible-001',
              email: 'tecnica@test.com',
            }),
          ]);
        });

      // El correo sale solo con `users.read` (B-14): el controlador pasa los permisos del request.
      expect(visitRequestsServiceMock.listEligibleOperationalAssignees).toHaveBeenCalledWith(
        expect.arrayContaining([AccessPermissionKey.USERS_READ]),
      );
    });

    it('returns 200 for SALES because assisted scheduling depends on this source', async () => {
      visitRequestsServiceMock.listEligibleOperationalAssignees.mockResolvedValue([]);

      await request(app.getHttpServer())
        .get('/api/v1/wfm/eligible-assignees')
        .set('Authorization', 'Bearer sales-token')
        .expect(200);
    });

    it('returns 200 for TECHNICIAN because agenda viewers need the operational directory', async () => {
      visitRequestsServiceMock.listEligibleOperationalAssignees.mockResolvedValue([]);

      await request(app.getHttpServer())
        .get('/api/v1/wfm/eligible-assignees')
        .set('Authorization', 'Bearer tech-token')
        .expect(200);
    });
  });

  // ─── GET /wfm/events ─────────────────────────────────────────────────────

  describe('GET /api/v1/wfm/events', () => {
    it('returns 401 when no token is provided', async () => {
      await request(app.getHttpServer()).get('/api/v1/wfm/events').expect(401);
    });

    it('returns 200 with list of events for ADMIN', async () => {
      scheduleEventsServiceMock.list.mockResolvedValue({ data: [mockEvent], meta: {} });

      await request(app.getHttpServer())
        .get('/api/v1/wfm/events')
        .set('Authorization', 'Bearer admin-token')
        .expect(200)
        .expect(({ body }) => {
          expect(Array.isArray(body.data)).toBe(true);
          expect(body.data).toHaveLength(1);
        });
    });

    it('returns 200 for TECHNICIAN (restricted role)', async () => {
      scheduleEventsServiceMock.list.mockResolvedValue({ data: [mockEvent], meta: {} });

      await request(app.getHttpServer())
        .get('/api/v1/wfm/events')
        .set('Authorization', 'Bearer tech-token')
        .expect(200);
    });

    it('returns 200 for CONTRACTOR (restricted role)', async () => {
      scheduleEventsServiceMock.list.mockResolvedValue({ data: [mockEvent], meta: {} });

      await request(app.getHttpServer())
        .get('/api/v1/wfm/events')
        .set('Authorization', 'Bearer contractor-token')
        .expect(200);
    });

    describe('SECD2-02: datos del suscriptor en los eventos por grupos crm.subscribers.*', () => {
      const withPii = (assignedUserId: string) => ({
        ...mockEvent,
        assignedUserId,
        title: 'Soporte a Cliente Sintético',
        address: 'Cra 1 # 2-3',
        latitude: '4.6',
        longitude: '-74.1',
        subscriberId: '33333333-3333-4333-8333-333333333333',
      });

      it('NOC (dispatch.read y schedule.read, sin address) no ve la dirección ni las coordenadas', async () => {
        scheduleEventsServiceMock.list.mockResolvedValue({
          data: [withPii('tech-001')],
          meta: {},
        });
        const { body } = await request(app.getHttpServer())
          .get('/api/v1/wfm/events')
          .set('Authorization', 'Bearer noc-token')
          .expect(200);
        expect(body.data[0]).toMatchObject({ address: null, latitude: null, longitude: null });
      });

      it('CONTRACTOR no ve PII en su propio evento', async () => {
        scheduleEventsServiceMock.getById.mockResolvedValue(withPii('contractor-001'));
        const { body } = await request(app.getHttpServer())
          .get(`/api/v1/wfm/events/${EVENT_UUID}`)
          .set('Authorization', 'Bearer contractor-token')
          .expect(200);
        expect(body).toMatchObject({
          address: null,
          latitude: null,
          longitude: null,
          subscriberId: null,
          title: 'Instalación',
        });
      });

      it('TECHNICIAN conserva la dirección y la identidad de su evento asignado', async () => {
        scheduleEventsServiceMock.getById.mockResolvedValue(withPii('tech-001'));
        const { body } = await request(app.getHttpServer())
          .get(`/api/v1/wfm/events/${EVENT_UUID}`)
          .set('Authorization', 'Bearer tech-token')
          .expect(200);
        expect(body).toMatchObject({
          address: 'Cra 1 # 2-3',
          title: 'Soporte a Cliente Sintético',
        });
      });
    });

    it('accepts expedienteId as filter for CRM scheduling flows', async () => {
      scheduleEventsServiceMock.list.mockResolvedValue({
        data: [{ ...mockEvent, expedienteId: EXPEDIENTE_UUID }],
        meta: {},
      });

      await request(app.getHttpServer())
        .get('/api/v1/wfm/events')
        .query({ expedienteId: EXPEDIENTE_UUID })
        .set('Authorization', 'Bearer admin-token')
        .expect(200)
        .expect(() => {
          expect(scheduleEventsServiceMock.list).toHaveBeenCalledWith(
            expect.objectContaining({ expedienteId: EXPEDIENTE_UUID }),
            expect.objectContaining({ sub: 'admin-001', role: UserRole.ADMIN }),
            expect.arrayContaining([AccessPermissionKey.WFM_DISPATCH_READ]),
          );
        });
    });

    it('accepts subscriberId as a UUID filter', async () => {
      const subscriberId = '550e8400-e29b-41d4-a716-446655440011';
      scheduleEventsServiceMock.list.mockResolvedValue({ data: [], meta: {} });

      await request(app.getHttpServer())
        .get('/api/v1/wfm/events')
        .query({ subscriberId })
        .set('Authorization', 'Bearer admin-token')
        .expect(200);

      expect(scheduleEventsServiceMock.list).toHaveBeenCalledWith(
        expect.objectContaining({ subscriberId }),
        expect.objectContaining({ sub: 'admin-001', role: UserRole.ADMIN }),
        expect.arrayContaining([AccessPermissionKey.WFM_DISPATCH_READ]),
      );
    });

    it('rejects invalid subscriberId filters', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/wfm/events')
        .query({ subscriberId: 'not-a-uuid' })
        .set('Authorization', 'Bearer admin-token')
        .expect(400);
    });

    it('rejects invalid expedienteId filters', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/wfm/events')
        .query({ expedienteId: 'not-a-uuid' })
        .set('Authorization', 'Bearer admin-token')
        .expect(400);
    });
  });

  // ─── POST /wfm/events ────────────────────────────────────────────────────

  describe('POST /api/v1/wfm/events', () => {
    const validPayload = {
      type: 'INSTALLATION',
      title: 'Instalacion fibra optica',
      scheduledStartAt: '2026-06-01T09:00:00Z',
      scheduledEndAt: '2026-06-01T11:00:00Z',
      assignedUserId: 'a0a0a0a0-a0a0-4a0a-a0a0-a0a0a0a0a0a0',
    };

    it('returns 401 when no token is provided', async () => {
      await request(app.getHttpServer()).post('/api/v1/wfm/events').send(validPayload).expect(401);
    });

    it('returns 403 when TECHNICIAN tries to create an event', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/wfm/events')
        .set('Authorization', 'Bearer tech-token')
        .send(validPayload)
        .expect(403);
    });

    it('returns 403 when CONTRACTOR tries to create an event', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/wfm/events')
        .set('Authorization', 'Bearer contractor-token')
        .send(validPayload)
        .expect(403);
    });

    it('returns 400 when required fields are missing', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/wfm/events')
        .set('Authorization', 'Bearer admin-token')
        .send({ title: 'Solo titulo sin horario' })
        .expect(400);
    });

    it('returns 201 when ADMIN creates a valid event', async () => {
      scheduleEventsServiceMock.create.mockResolvedValue({ ...mockEvent, id: EVENT_UUID });

      await request(app.getHttpServer())
        .post('/api/v1/wfm/events')
        .set('Authorization', 'Bearer admin-token')
        .send(validPayload)
        .expect(201);
    });

    const fromTask = {
      ...validPayload,
      type: 'SUPPORT',
      workOrder: {
        summary: 'Trabajo sintético',
        sourceContext: 'TASKS',
        sourceRef: '88888888-8888-4888-8888-888888888888',
      },
    };

    it('entrega al servicio los permisos efectivos del actor', async () => {
      scheduleEventsServiceMock.create.mockResolvedValue({ ...mockEvent, id: EVENT_UUID });

      await request(app.getHttpServer())
        .post('/api/v1/wfm/events')
        .set('Authorization', 'Bearer sales-token')
        .send(validPayload)
        .expect(201);

      expect(scheduleEventsServiceMock.create).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ sub: 'sales-001' }),
        [...categoryKeys(UserRole.SALES)],
      );
    });

    it('ventas no agenda trabajo originado en una tarea: 403 con mensaje para el usuario', async () => {
      const createQueryRunner = jest.fn();
      const real = new ScheduleEventsService(
        { createQueryRunner } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        undefined,
        {} as never,
        {} as never,
      );
      scheduleEventsServiceMock.create.mockImplementation((...args: unknown[]) =>
        TenantContext.run(
          { tenantId: 'tenant-001', schemaName: 'tenant_001', tenantSlug: 'test' },
          () => (real.create as (...a: unknown[]) => Promise<unknown>)(...args),
        ),
      );

      await request(app.getHttpServer())
        .post('/api/v1/wfm/events')
        .set('Authorization', 'Bearer sales-token')
        .send(fromTask)
        .expect(403)
        .expect(({ body }) => {
          expect(body.message).toBe(
            'No tienes permiso para agendar trabajo originado en una tarea. Pídelo a quien coordina la agenda.',
          );
          expect(JSON.stringify(body)).not.toContain('wfm.');
        });
      expect(createQueryRunner).not.toHaveBeenCalled();
    });

    it('returns 400 when service detects a schedule conflict', async () => {
      scheduleEventsServiceMock.create.mockRejectedValue(
        new BadRequestException(
          'La persona asignada ya tiene un evento activo en ese rango horario',
        ),
      );

      await request(app.getHttpServer())
        .post('/api/v1/wfm/events')
        .set('Authorization', 'Bearer admin-token')
        .send(validPayload)
        .expect(400);
    });

    it('returns 400 when installation is outside tenant business hours', async () => {
      scheduleEventsServiceMock.create.mockRejectedValue(
        new BadRequestException('Las instalaciones solo pueden programarse entre 07:00 y 18:00.'),
      );

      await request(app.getHttpServer())
        .post('/api/v1/wfm/events')
        .set('Authorization', 'Bearer admin-token')
        .send(validPayload)
        .expect(400)
        .expect(({ body }) => {
          expect(body.message).toBe(
            'Las instalaciones solo pueden programarse entre 07:00 y 18:00.',
          );
        });
    });
  });

  // ─── PATCH /wfm/events/:id/status ─────────────────────────────────────────

  describe('PATCH /api/v1/wfm/events/:id/status', () => {
    it('returns 200 when ADMIN transitions event status', async () => {
      scheduleEventsServiceMock.transitionStatus.mockResolvedValue({
        ...mockEvent,
        status: ScheduleEventStatus.SCHEDULED,
      });

      await request(app.getHttpServer())
        .patch(`/api/v1/wfm/events/${EVENT_UUID}/status`)
        .set('Authorization', 'Bearer admin-token')
        .send({ status: ScheduleEventStatus.SCHEDULED })
        .expect(200);
    });

    it('returns 404 when event does not exist', async () => {
      scheduleEventsServiceMock.transitionStatus.mockRejectedValue(
        new NotFoundException('Evento no encontrado'),
      );

      await request(app.getHttpServer())
        .patch(`/api/v1/wfm/events/${EVENT_UUID}/status`)
        .set('Authorization', 'Bearer admin-token')
        .send({ status: ScheduleEventStatus.SCHEDULED })
        .expect(404);
    });
  });

  // ─── POST /wfm/events/:id/reschedule ──────────────────────────────────────

  describe('POST /api/v1/wfm/events/:id/reschedule', () => {
    it('returns 403 when TECHNICIAN tries to reschedule', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/wfm/events/${EVENT_UUID}/reschedule`)
        .set('Authorization', 'Bearer tech-token')
        .send({
          scheduledStartAt: '2026-06-02T09:00:00Z',
          scheduledEndAt: '2026-06-02T11:00:00Z',
          reason: 'Solicitud del cliente',
          expectedUpdatedAt: '2026-06-01T15:00:00.000Z',
        })
        .expect(403);
    });

    it('returns 400 when reason is missing', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/wfm/events/${EVENT_UUID}/reschedule`)
        .set('Authorization', 'Bearer admin-token')
        .send({
          scheduledStartAt: '2026-06-02T09:00:00Z',
          scheduledEndAt: '2026-06-02T11:00:00Z',
          // reason ausente
          expectedUpdatedAt: '2026-06-01T15:00:00.000Z',
        })
        .expect(400);
    });

    it('returns 400 when expectedUpdatedAt is missing (contrato: obligatorio)', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/wfm/events/${EVENT_UUID}/reschedule`)
        .set('Authorization', 'Bearer admin-token')
        .send({
          scheduledStartAt: '2026-06-02T09:00:00Z',
          scheduledEndAt: '2026-06-02T11:00:00Z',
          reason: 'Solicitud del cliente',
        })
        .expect(400);
      expect(scheduleEventsServiceMock.reschedule).not.toHaveBeenCalled();
    });

    it('trims the reason and forwards the new assignee to the service', async () => {
      scheduleEventsServiceMock.reschedule.mockResolvedValue({ ...mockEvent });
      const assignedUserId = '6f1c2a7e-0b8d-4c1e-9f3a-1d2e3f4a5b6c';

      await request(app.getHttpServer())
        .post(`/api/v1/wfm/events/${EVENT_UUID}/reschedule`)
        .set('Authorization', 'Bearer noc-token')
        .send({
          scheduledStartAt: '2026-06-02T09:00:00Z',
          scheduledEndAt: '2026-06-02T11:00:00Z',
          reason: '  Solicitud del cliente  ',
          assignedUserId,
          expectedUpdatedAt: '2026-06-01T15:00:00.000Z',
        })
        .expect(201);

      expect(scheduleEventsServiceMock.reschedule).toHaveBeenCalledWith(
        EVENT_UUID,
        expect.objectContaining({ reason: 'Solicitud del cliente', assignedUserId }),
        expect.anything(),
      );
    });

    it('returns 201 when NOC reschedules with reason and keeps the status', async () => {
      scheduleEventsServiceMock.reschedule.mockResolvedValue({
        ...mockEvent,
        status: ScheduleEventStatus.SCHEDULED,
        scheduledStartAt: new Date('2026-06-02T09:00:00Z'),
        scheduledEndAt: new Date('2026-06-02T11:00:00Z'),
      });

      await request(app.getHttpServer())
        .post(`/api/v1/wfm/events/${EVENT_UUID}/reschedule`)
        .set('Authorization', 'Bearer noc-token')
        .send({
          scheduledStartAt: '2026-06-02T09:00:00Z',
          scheduledEndAt: '2026-06-02T11:00:00Z',
          reason: 'Solicitud del cliente',
          expectedUpdatedAt: '2026-06-01T15:00:00.000Z',
        })
        .expect(201);
    });

    it('returns the contract body (code, message, details) when installation is outside the window', async () => {
      scheduleEventsServiceMock.reschedule.mockRejectedValue(
        new BadRequestException({
          code: RESCHEDULE_VISIT_ERROR_CODE.INSTALLATION_OUTSIDE_WINDOW,
          message: 'La instalación debe quedar dentro del horario operativo configurado.',
          details: { window: { startTime: '07:00', endTime: '18:00' } },
        }),
      );

      await request(app.getHttpServer())
        .post(`/api/v1/wfm/events/${EVENT_UUID}/reschedule`)
        .set('Authorization', 'Bearer admin-token')
        .send({
          scheduledStartAt: '2026-06-02T09:00:00Z',
          scheduledEndAt: '2026-06-02T11:00:00Z',
          reason: 'Solicitud del cliente',
          expectedUpdatedAt: '2026-06-01T15:00:00.000Z',
        })
        .expect(400)
        .expect(({ body }) => {
          expect(body).toMatchObject({
            code: 'INSTALLATION_OUTSIDE_WINDOW',
            details: { window: { startTime: '07:00', endTime: '18:00' } },
          });
        });
    });

    describe('con el servicio real detrás del controlador (cuerpo del contrato por HTTP)', () => {
      const tenantContext = { tenantId: 'tenant-001', schemaName: 'tenant_http', tenantSlug: 't' };
      const body = {
        scheduledStartAt: '2099-06-02T09:00:00-05:00',
        scheduledEndAt: '2099-06-02T11:00:00-05:00',
        reason: 'Solicitud del cliente',
        expectedUpdatedAt: '2026-06-01T15:00:00.000Z',
      };
      const eventRow = {
        ...mockEvent,
        organizationSiteId: null,
        executionOrderId: null,
        updatedAt: new Date('2026-06-01T15:00:00.000Z'),
      };
      let getTimezone: jest.Mock;

      beforeEach(() => {
        getTimezone = jest.fn().mockResolvedValue('America/Bogota');
        const manager = {
          findOne: jest.fn().mockResolvedValue(eventRow),
          query: jest.fn().mockResolvedValue(undefined),
        };
        const queryRunner = {
          connect: jest.fn(),
          startTransaction: jest.fn(),
          commitTransaction: jest.fn(),
          rollbackTransaction: jest.fn(),
          release: jest.fn(),
          query: jest.fn(),
          manager,
        };
        const real = new ScheduleEventsService(
          { createQueryRunner: () => queryRunner } as never,
          { getTimezone } as never,
          {} as never,
          {} as never,
          {} as never,
          {} as never,
          {} as never,
          undefined,
          {
            findAccountStateWithManager: jest
              .fn()
              .mockResolvedValue({ status: 'ACTIVE', role: 'TECHNICIAN', deletedAt: null }),
          } as never,
          {} as never,
        );
        scheduleEventsServiceMock.reschedule.mockImplementation((...args: unknown[]) =>
          TenantContext.run(tenantContext, () =>
            (real.reschedule as (...a: unknown[]) => Promise<unknown>)(...args),
          ),
        );
      });

      it.each([
        ['una duración menor a 15 minutos', { scheduledEndAt: '2099-06-02T09:10:00-05:00' }],
        ['un instante sin desfase horario', { scheduledStartAt: '2099-06-02T09:00:00' }],
      ])('%s responde 400 con la forma de validación del repo, no 500', async (_name, patch) => {
        await request(app.getHttpServer())
          .post(`/api/v1/wfm/events/${EVENT_UUID}/reschedule`)
          .set('Authorization', 'Bearer admin-token')
          .send({ ...body, ...patch })
          .expect(400)
          .expect(({ body: response }) => {
            expect(response).toMatchObject({
              code: 'VALIDATION_ERROR',
              message: expect.any(String),
              details: expect.any(Object),
            });
          });
      });

      it('sin ajustes de la empresa, reagendar una instalación responde 503 con TENANT_SETTINGS_UNAVAILABLE', async () => {
        getTimezone.mockRejectedValue(new Error('sin ajustes'));
        scheduleEventsServiceMock.reschedule.mockClear();

        await request(app.getHttpServer())
          .post(`/api/v1/wfm/events/${EVENT_UUID}/reschedule`)
          .set('Authorization', 'Bearer admin-token')
          .send(body)
          .expect(503)
          .expect(({ body: response }) => {
            expect(response).toMatchObject({
              code: RESCHEDULE_VISIT_ERROR_CODE.TENANT_SETTINGS_UNAVAILABLE,
              message: expect.any(String),
            });
          });
      });
    });
  });

  describe('DELETE /api/v1/wfm/events/:id', () => {
    it('entrega el código del rechazo cuando la visita ya está en progreso', async () => {
      scheduleEventsServiceMock.cancel.mockRejectedValueOnce(
        new ConflictException({
          code: 'EXECUTION_ORDER_IN_EXECUTION',
          message: 'La visita ya está en progreso y no se puede cancelar.',
        }),
      );

      await request(app.getHttpServer())
        .delete(`/api/v1/wfm/events/${EVENT_UUID}`)
        .set('Authorization', 'Bearer admin-token')
        .expect(409)
        .expect(({ body }) => {
          expect(body).toMatchObject({
            code: 'EXECUTION_ORDER_IN_EXECUTION',
            message: 'La visita ya está en progreso y no se puede cancelar.',
          });
        });
    });
  });

  describe('POST /api/v1/wfm/events/:id/move-to-pending', () => {
    it('returns 403 when TECHNICIAN tries to move an event to pending', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/wfm/events/${EVENT_UUID}/move-to-pending`)
        .set('Authorization', 'Bearer tech-token')
        .send({ intent: 'REPROGRAM' })
        .expect(403);
    });

    it('returns 200 when ADMIN moves an event back to pending without reason', async () => {
      scheduleEventsServiceMock.moveToPending.mockResolvedValue({
        id: 'vr-001',
        status: 'READY_TO_SCHEDULE',
        scheduleEventId: null,
        workOrderId: 'wo-001',
      });

      await request(app.getHttpServer())
        .post(`/api/v1/wfm/events/${EVENT_UUID}/move-to-pending`)
        .set('Authorization', 'Bearer admin-token')
        .send({ intent: 'REPROGRAM' })
        .expect(200)
        .expect(({ body }) => {
          expect(body).toEqual(
            expect.objectContaining({
              id: 'vr-001',
              status: 'READY_TO_SCHEDULE',
              scheduleEventId: null,
              workOrderId: 'wo-001',
            }),
          );
          expect(scheduleEventsServiceMock.moveToPending).toHaveBeenCalledWith(
            EVENT_UUID,
            { intent: 'REPROGRAM' },
            expect.objectContaining({ sub: 'admin-001', role: UserRole.ADMIN }),
          );
        });
    });

    it('returns 400 when the linked event cannot be returned to pending', async () => {
      scheduleEventsServiceMock.moveToPending.mockRejectedValue(
        new BadRequestException(
          'El evento no tiene una solicitud de visita vinculada para devolver a pendiente',
        ),
      );

      await request(app.getHttpServer())
        .post(`/api/v1/wfm/events/${EVENT_UUID}/move-to-pending`)
        .set('Authorization', 'Bearer noc-token')
        .send({ intent: 'REPROGRAM', reason: 'Revisar contexto antes de reagendar' })
        .expect(400)
        .expect(({ body }) => {
          expect(body.message).toBe(
            'El evento no tiene una solicitud de visita vinculada para devolver a pendiente',
          );
        });
    });
  });

  // ─── GET /wfm/dashboard/summary ───────────────────────────────────────────

  describe('GET /api/v1/wfm/dashboard/summary', () => {
    it('returns 403 when TECHNICIAN requests dashboard', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/wfm/dashboard/summary')
        .set('Authorization', 'Bearer tech-token')
        .expect(403);
    });

    it('returns 403 when CONTRACTOR requests dashboard', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/wfm/dashboard/summary')
        .set('Authorization', 'Bearer contractor-token')
        .expect(403);
    });

    it('returns 200 with summary structure for NOC', async () => {
      dashboardServiceMock.getSummary.mockResolvedValue({
        todayCount: 10,
        overdueCount: 2,
        upcomingCount: 15,
        activeCount: 8,
        enRouteCount: 3,
        atRiskCount: 4,
        pendingInbox: {
          totalOpen: 7,
          readyToScheduleCount: 4,
          needsContextCount: 2,
          overdueSlaCount: 1,
          highPriorityOpenCount: 3,
        },
        alerts: [],
        technicianLoad: [{ assignedUserId: 'tech-001', todayCount: 5 }],
      });

      await request(app.getHttpServer())
        .get('/api/v1/wfm/dashboard/summary')
        .set('Authorization', 'Bearer noc-token')
        .expect(200)
        .expect(({ body }) => {
          expect(body).toHaveProperty('todayCount', 10);
          expect(body).toHaveProperty('overdueCount', 2);
          expect(body).toHaveProperty('upcomingCount', 15);
          expect(body).toHaveProperty('pendingInbox.totalOpen', 7);
          expect(Array.isArray(body.technicianLoad)).toBe(true);
        });
    });

    it('returns command center additive fields for ADMIN', async () => {
      dashboardServiceMock.getSummary.mockResolvedValue({
        todayCount: 10,
        overdueCount: 2,
        upcomingCount: 15,
        activeCount: 8,
        enRouteCount: 3,
        atRiskCount: 4,
        pendingInbox: {
          totalOpen: 7,
          readyToScheduleCount: 4,
          needsContextCount: 2,
          overdueSlaCount: 1,
          highPriorityOpenCount: 3,
        },
        alerts: [
          {
            id: 'overdue-evt-001',
            type: 'OVERDUE_EVENT',
            severity: 'critical',
            title: 'Visita atrasada',
            description: 'Instalacion pendiente',
            eventId: 'evt-001',
            assignedUserId: 'tech-001',
            scheduledStartAt: '2026-05-09T08:00:00.000Z',
          },
        ],
        technicianLoad: [
          {
            assignedUserId: 'tech-001',
            todayCount: 5,
            overdueCount: 1,
            totalScheduledMinutes: 420,
            utilizationPercent: 88,
            riskLevel: 'HIGH',
          },
        ],
      });

      await request(app.getHttpServer())
        .get('/api/v1/wfm/dashboard/summary')
        .set('Authorization', 'Bearer admin-token')
        .expect(200)
        .expect(({ body }) => {
          expect(body).toHaveProperty('activeCount', 8);
          expect(body).toHaveProperty('enRouteCount', 3);
          expect(body).toHaveProperty('atRiskCount', 4);
          expect(body.alerts[0]).toHaveProperty('severity', 'critical');
          expect(body.technicianLoad[0]).toHaveProperty('riskLevel', 'HIGH');
        });
    });
  });

  // ─── PATCH /wfm/work-orders/:id/status ────────────────────────────────────

  describe('PATCH /api/v1/wfm/work-orders/:id/status', () => {
    const WO_UUID = '33333333-3333-3333-3333-333333333333';

    it('returns 200 when TECHNICIAN transitions own WO to IN_PROGRESS', async () => {
      workOrdersServiceMock.transitionStatus.mockResolvedValue({
        id: WO_UUID,
        status: WorkOrderStatus.IN_PROGRESS,
      });

      await request(app.getHttpServer())
        .patch(`/api/v1/wfm/work-orders/${WO_UUID}/status`)
        .set('Authorization', 'Bearer tech-token')
        .send({ status: WorkOrderStatus.IN_PROGRESS })
        .expect(200);
    });

    it('returns 200 when CONTRACTOR transitions own WO to IN_PROGRESS', async () => {
      workOrdersServiceMock.transitionStatus.mockResolvedValue({
        id: WO_UUID,
        status: WorkOrderStatus.IN_PROGRESS,
      });

      await request(app.getHttpServer())
        .patch(`/api/v1/wfm/work-orders/${WO_UUID}/status`)
        .set('Authorization', 'Bearer contractor-token')
        .send({ status: WorkOrderStatus.IN_PROGRESS })
        .expect(200);
    });

    it('returns 400 when status is invalid', async () => {
      await request(app.getHttpServer())
        .patch(`/api/v1/wfm/work-orders/${WO_UUID}/status`)
        .set('Authorization', 'Bearer admin-token')
        .send({ status: 'INVALID_STATUS' })
        .expect(400);
    });
  });

  // ─── ADR-120 ola 8: el permiso es la única autoridad ─────────────────────

  describe('Ola 8: sin techo de roles', () => {
    const routes = Object.getOwnPropertyNames(WfmController.prototype)
      // `constructor` es la clase, que también lleva PATH_METADATA ('wfm').
      .filter((name) => name !== 'constructor')
      .map((name) => (WfmController.prototype as unknown as Record<string, object>)[name]!)
      .filter((handler) => Reflect.getMetadata(PATH_METADATA, handler) !== undefined)
      .map((handler) => {
        const verb = ['get', 'post', 'put', 'delete', 'patch'][
          Reflect.getMetadata(METHOD_METADATA, handler) as number
        ] as 'get' | 'post' | 'put' | 'delete' | 'patch';
        const path = (Reflect.getMetadata(PATH_METADATA, handler) as string).replace(
          /:\w+/gu,
          EVENT_UUID,
        );
        return [`${verb.toUpperCase()} /wfm/${path}`, verb, `/api/v1/wfm/${path}`] as const;
      });

    it('cubre las 36 rutas del controlador', () => {
      expect(routes).toHaveLength(36);
    });

    it.each(routes)(
      '%s: un rol sin clave WFM recibe 403 sin llegar al servicio',
      async (_id, verb, path) => {
        // HR: su plantilla no trae ninguna clave de WFM.
        await request(app.getHttpServer())
          [verb](path)
          .set('Authorization', 'Bearer hr-token')
          .expect(403);
      },
    );

    it.each(routes)(
      '%s: un token de plataforma queda fuera por audiencia',
      async (_id, verb, path) => {
        await request(app.getHttpServer())
          [verb](path)
          .set('Authorization', 'Bearer platform-token')
          .expect(403);
        expect(
          effectivePermissionsServiceMock.getEffectivePermissionsForUser,
        ).not.toHaveBeenCalled();
      },
    );

    it('un rol de empresa con wfm.dispatch.read sin ser NOC pasa los permisos a la agenda completa', async () => {
      effectivePermissionsServiceMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.WFM_SCHEDULE_READ,
        AccessPermissionKey.WFM_DISPATCH_READ,
      ]);
      scheduleEventsServiceMock.list.mockResolvedValue({ data: [], meta: {} });
      visitRequestsServiceMock.listVisitRequests.mockResolvedValue({
        items: [],
        meta: { total: 0, page: 1, limit: 20, totalPages: 0 },
      });

      await request(app.getHttpServer())
        .get('/api/v1/wfm/events')
        .set('Authorization', 'Bearer hr-token')
        .expect(200);
      await request(app.getHttpServer())
        .get('/api/v1/wfm/visit-requests')
        .set('Authorization', 'Bearer hr-token')
        .expect(200);
      expect(scheduleEventsServiceMock.list).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ sub: 'hr-001' }),
        [AccessPermissionKey.WFM_SCHEDULE_READ, AccessPermissionKey.WFM_DISPATCH_READ],
      );
      expect(visitRequestsServiceMock.listVisitRequests).toHaveBeenCalledWith(expect.anything(), [
        AccessPermissionKey.WFM_SCHEDULE_READ,
        AccessPermissionKey.WFM_DISPATCH_READ,
      ]);
    });

    it('SALES con su plantilla opera las 6 rutas de solicitudes con visit_requests.manage (SR8-01)', async () => {
      const id = EVENT_UUID;
      for (const mock of [
        visitRequestsServiceMock.updateVisitRequestContext,
        visitRequestsServiceMock.scheduleVisitRequest,
        visitRequestsServiceMock.cancelVisitRequest,
        visitRequestsServiceMock.rejectVisitRequest,
      ]) {
        mock.mockResolvedValue({ id });
      }
      scheduleRecommendationsServiceMock.recommend.mockResolvedValue([]);
      const agent = (verb: 'post' | 'patch', path: string) =>
        request(app.getHttpServer())
          [verb](`/api/v1/wfm/${path}`)
          .set('Authorization', 'Bearer sales-token');

      // Solo cuenta que el guard deja pasar: el cuerpo lo valida cada DTO después.
      const statuses = [
        (await agent('patch', `visit-requests/${id}/context`).send({})).status,
        (await agent('post', `visit-requests/${id}/schedule-recommendations`).send({})).status,
        (await agent('post', `visit-requests/${id}/schedule`).send({})).status,
        (await agent('post', `visit-requests/${id}/cancel`).send({})).status,
        (await agent('post', `visit-requests/${id}/reject`).send({})).status,
        (await agent('post', 'schedule-recommendations').send({})).status,
      ];
      expect(statuses.filter((status) => status === 403 || status === 401)).toEqual([]);
    });

    it('POST visit-requests con perfil de sede: el guard decide con la sede y el servicio recibe los de empresa (SR8-02, SEC8-01)', async () => {
      const SITE_A = '7d0f4c6e-3b0a-4f8e-9c1d-2a5b6c7d8e9f';
      // SALES: su plantilla en empresa; en la sede A, además `schedule.manage` por un rol de sede.
      effectivePermissionsServiceMock.getEffectivePermissionsForUser.mockImplementation(
        async (_userId: string, siteId?: string) => [
          ...categoryKeys(UserRole.SALES),
          ...(siteId === SITE_A
            ? [AccessPermissionKey.WFM_SCHEDULE_MANAGE, AccessPermissionKey.WFM_DISPATCH_READ]
            : []),
        ],
      );
      visitRequestsServiceMock.createVisitRequest.mockResolvedValue({ id: 'visit-001' });
      const body = {
        originContext: WorkOrderSourceContext.CRM,
        workType: WfmWorkType.INSTALLATION,
        title: 'Instalación en sede A',
        organizationSiteId: SITE_A,
      };

      await request(app.getHttpServer())
        .post('/api/v1/wfm/visit-requests')
        .set('Authorization', 'Bearer sales-token')
        .send(body)
        .expect(201);

      const tenantPermissions = visitRequestsServiceMock.createVisitRequest.mock
        .calls[0]?.[2] as string[];
      expect([...tenantPermissions].sort()).toEqual([...categoryKeys(UserRole.SALES)].sort());
      expect(tenantPermissions).not.toContain(AccessPermissionKey.WFM_SCHEDULE_MANAGE);
      expect(tenantPermissions).not.toContain(AccessPermissionKey.WFM_DISPATCH_READ);

      // Sede B y sede nula: el rol de sede A no cuenta.
      for (const organizationSiteId of ['8e1a5d7f-4c1b-4a9f-8d2e-3b6c7d8e9f0a', undefined]) {
        await request(app.getHttpServer())
          .post('/api/v1/wfm/visit-requests')
          .set('Authorization', 'Bearer sales-token')
          .send({ ...body, organizationSiteId })
          .expect(403);
      }
      expect(visitRequestsServiceMock.createVisitRequest).toHaveBeenCalledTimes(1);
    });

    it('PATCH events/:id/status pasa los permisos para que el servicio decida lo ajeno (SR8-09)', async () => {
      scheduleEventsServiceMock.transitionStatus.mockRejectedValue(
        new NotFoundException(`Evento ${EVENT_UUID} no encontrado`),
      );

      await request(app.getHttpServer())
        .patch(`/api/v1/wfm/events/${EVENT_UUID}/status`)
        .set('Authorization', 'Bearer tech-token')
        .send({ status: ScheduleEventStatus.EN_ROUTE })
        .expect(404);
      expect(scheduleEventsServiceMock.transitionStatus).toHaveBeenCalledWith(
        EVENT_UUID,
        expect.anything(),
        expect.objectContaining({ sub: 'tech-001' }),
        expect.not.arrayContaining([AccessPermissionKey.WFM_DISPATCH_MANAGE]),
      );
    });
  });
});
