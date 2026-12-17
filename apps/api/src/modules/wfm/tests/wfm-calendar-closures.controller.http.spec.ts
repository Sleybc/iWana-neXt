import { INestApplication, UnauthorizedException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { categoriesHoldingAny } from '../../access-control/tests/category-keys';
import { RequestTemplatePermissionsGuard } from '../../access-control/tests/template-permissions-guard';
import { BusinessHoursClosuresReadPort } from '../../organization/ports/business-hours-closures-read.port';
import { createGlobalValidationPipe } from '../../../common/pipes/global-validation.pipe';
import { WfmController } from '../wfm.controller';
import { WfmOrganizationSitesReadPort } from '../ports/wfm-organization-sites-read.port';
import { WfmTenantSettingsReadPort } from '../ports/wfm-tenant-settings-read.port';
import { OperatingWindowResolverService } from '../services/operating-window-resolver.service';
import { OperationalEventualitiesService } from '../services/operational-eventualities.service';
import { ScheduleEventsService } from '../services/schedule-events.service';
import { ScheduleRecommendationsService } from '../services/schedule-recommendations.service';
import { TechnicianAvailabilityService } from '../services/technician-availability.service';
import { VisitRequestsService } from '../services/visit-requests.service';
import { WfmDashboardService } from '../services/wfm-dashboard.service';
import { WorkOrdersService } from '../services/work-orders.service';
import { NonRealizationCausesService } from '../services/non-realization-causes.service';
import { NonRealizationSlaService } from '../services/non-realization-sla.service';

// Token de prueba `<ROL>@<tenantId>`: el tenant y el esquema salen siempre del JWT.
jest.mock('../../auth/guards/jwt-auth.guard', () => ({
  JwtAuthGuard: class JwtAuthGuard {
    canActivate(context: {
      switchToHttp: () => {
        getRequest: () => { headers: Record<string, string | undefined>; user?: JwtPayload };
      };
    }): boolean {
      const req = context.switchToHttp().getRequest();
      const match = /^Bearer (\w+)@([\w-]+)$/.exec(req.headers.authorization ?? '');
      if (!match) {
        throw new UnauthorizedException('Token de acceso invalido o expirado.');
      }
      req.user = {
        sub: `user-${match[1]}`,
        email: 'hash-sha256-fixture',
        role: match[1],
        tenantId: match[2],
        schemaName: `schema_${match[2]}`,
        jti: 'jti-fixture',
        type: 'tenant',
      } as JwtPayload;
      return true;
    }
  },
}));

const SITE_ID = '22222222-2222-4222-8222-222222222222';
const ROLES_WITH_SCHEDULE_READ = categoriesHoldingAny(AccessPermissionKey.WFM_SCHEDULE_READ);
const EXPECTED_ROLES = [
  UserRole.ADMIN,
  UserRole.CONTRACTOR,
  UserRole.NOC,
  UserRole.SUPPORT,
  UserRole.TECHNICIAN,
];

describe('GET /wfm/calendar-closures', () => {
  let app: INestApplication;
  const listClosures = jest.fn();

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [WfmController],
      providers: [
        { provide: NonRealizationCausesService, useValue: {} },
        { provide: NonRealizationSlaService, useValue: {} },
        { provide: ScheduleEventsService, useValue: {} },
        { provide: VisitRequestsService, useValue: {} },
        { provide: ScheduleRecommendationsService, useValue: {} },
        { provide: WorkOrdersService, useValue: {} },
        { provide: TechnicianAvailabilityService, useValue: {} },
        { provide: WfmDashboardService, useValue: {} },
        { provide: OperationalEventualitiesService, useValue: {} },
        { provide: WfmTenantSettingsReadPort, useValue: {} },
        { provide: OperatingWindowResolverService, useValue: {} },
        { provide: WfmOrganizationSitesReadPort, useValue: {} },
        { provide: BusinessHoursClosuresReadPort, useValue: { listClosures } },
        { provide: PermissionsGuard, useValue: { canActivate: () => true } },
        JwtAuthGuard,
      ],
    })
      .overrideGuard(PermissionsGuard)
      .useValue(new RequestTemplatePermissionsGuard())
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  beforeEach(() => {
    listClosures.mockReset().mockResolvedValue([]);
  });

  const get = (query: Record<string, string>, token?: string) => {
    const call = request(app.getHttpServer()).get('/api/v1/wfm/calendar-closures').query(query);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };
  const range = { from: '2026-12-01', to: '2027-01-11' };

  it('congela las categorías que ven la agenda', () => {
    expect([...ROLES_WITH_SCHEDULE_READ].sort()).toEqual([...EXPECTED_ROLES].sort());
  });

  it.each([...ROLES_WITH_SCHEDULE_READ])('200 con fecha y nombre para %s', async (role) => {
    listClosures.mockResolvedValue([{ date: '2026-12-25', name: 'Navidad' }]);

    await get(range, `${role}@tenant-a`)
      .expect(200)
      .expect(({ body }) =>
        expect(body).toEqual({ data: [{ date: '2026-12-25', name: 'Navidad' }] }),
      );
  });

  it.each(Object.values(UserRole).filter((role) => !ROLES_WITH_SCHEDULE_READ.includes(role)))(
    '403 para %s, sin wfm.schedule.read',
    async (role) => {
      await get(range, `${role}@tenant-a`).expect(403);
      expect(listClosures).not.toHaveBeenCalled();
    },
  );

  it('401 sin token', async () => {
    await get(range).expect(401);
    expect(listClosures).not.toHaveBeenCalled();
  });

  it('aísla por empresa: tenant y esquema salen del JWT, no del encabezado de la petición', async () => {
    await get({ ...range, organizationSiteId: SITE_ID }, `${UserRole.TECHNICIAN}@tenant-a`)
      .set('X-Tenant-Slug', 'tenant-b')
      .expect(200);

    expect(listClosures).toHaveBeenCalledTimes(1);
    expect(listClosures).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      schemaName: 'schema_tenant-a',
      ...range,
      organizationSiteId: SITE_ID,
    });
  });

  it.each([
    ['tenantId', 'tenant-b'],
    ['schemaName', 'schema_tenant-b'],
  ])('400 si la URL trae %s: no se acepta un tenant del cliente', async (name, value) => {
    await get({ ...range, [name]: value }, `${UserRole.TECHNICIAN}@tenant-a`).expect(400);
    expect(listClosures).not.toHaveBeenCalled();
  });

  it.each([
    ['sin from', { to: '2026-12-31' }],
    ['sin to', { from: '2026-12-01' }],
    ['formato inválido', { from: '01/12/2026', to: '2026-12-31' }],
    ['fecha inexistente', { from: '2026-02-30', to: '2026-03-05' }],
    ['rango invertido', { from: '2026-12-31', to: '2026-12-01' }],
    ['más de 62 días', { from: '2026-01-01', to: '2026-03-04' }],
    ['año 9999 (límite del calendario)', { from: '9999-12-31', to: '9999-12-31' }],
    ['año anterior a 2000', { from: '1999-12-31', to: '2000-01-02' }],
    ['sede que no es UUID', { ...range, organizationSiteId: 'sede-1' }],
  ])('400 %s, sin leer cierres', async (_label, query) => {
    await get(query, `${UserRole.ADMIN}@tenant-a`).expect(400);
    expect(listClosures).not.toHaveBeenCalled();
  });

  it('acepta 62 días exactos', async () => {
    await get({ from: '2026-01-01', to: '2026-03-03' }, `${UserRole.ADMIN}@tenant-a`).expect(200);
    expect(listClosures).toHaveBeenCalledTimes(1);
  });

  it('si la lectura falla responde error, nunca una lista vacía', async () => {
    listClosures.mockRejectedValue(new Error('base no disponible'));

    await get(range, `${UserRole.ADMIN}@tenant-a`)
      .expect(500)
      .expect(({ body }) => expect(body.data).toBeUndefined());
  });
});
