import {
  ForbiddenException,
  INestApplication,
  Logger,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { EffectivePermissionsService } from '../../access-control/services/effective-permissions.service';
import { categoriesHoldingAny } from '../../access-control/tests/category-keys';
import { RequestTemplatePermissionsGuard } from '../../access-control/tests/template-permissions-guard';
import { AGENDA_ZONE_KEYS_FROZEN } from '../../access-control/tests/agenda-zone-keys';
import { WfmController } from '../wfm.controller';
import { WfmOrganizationSitesReadPort } from '../ports/wfm-organization-sites-read.port';
import { WfmTenantSettingsReadPort } from '../ports/wfm-tenant-settings-read.port';
import { OperatingWindowResolverService } from '../services/operating-window-resolver.service';
import { BusinessHoursClosuresReadPort } from '../../organization/ports/business-hours-closures-read.port';
import { OperationalEventualitiesService } from '../services/operational-eventualities.service';
import { ScheduleEventsService } from '../services/schedule-events.service';
import { ScheduleRecommendationsService } from '../services/schedule-recommendations.service';
import { TechnicianAvailabilityService } from '../services/technician-availability.service';
import { VisitRequestsService } from '../services/visit-requests.service';
import { WfmDashboardService } from '../services/wfm-dashboard.service';
import { WorkOrdersService } from '../services/work-orders.service';
import { NonRealizationCausesService } from '../services/non-realization-causes.service';
import { NonRealizationSlaService } from '../services/non-realization-sla.service';

// Token de prueba `<ROL>@<tenantId>`: el tenant sale siempre del JWT.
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

// Quien tiene la clave de alguna pantalla que pinta o guarda horas (`AGENDA_ZONE_KEYS_FROZEN`).
const ROLES_THAT_OPEN_THE_AGENDA = categoriesHoldingAny(...AGENDA_ZONE_KEYS_FROZEN);

describe('GET /wfm/agenda-settings', () => {
  let app: INestApplication;
  const timezoneByTenant: Record<string, string> = {
    'tenant-bogota': 'America/Bogota',
    'tenant-ny': 'America/New_York',
  };
  const getTimezone = jest.fn<Promise<string>, [string]>();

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
        { provide: WfmTenantSettingsReadPort, useValue: { getTimezone } },
        { provide: OperatingWindowResolverService, useValue: {} },
        { provide: BusinessHoursClosuresReadPort, useValue: {} },
        { provide: WfmOrganizationSitesReadPort, useValue: {} },
        { provide: PermissionsGuard, useValue: { canActivate: () => true } },
        JwtAuthGuard,
      ],
    })
      .overrideGuard(PermissionsGuard)
      .useValue(new RequestTemplatePermissionsGuard())
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  beforeEach(() => {
    getTimezone.mockReset().mockImplementation(async (tenantId) => {
      const timezone = timezoneByTenant[tenantId];
      if (!timezone) throw new Error('Tenant sin configuración.');
      return timezone;
    });
  });

  const get = (token?: string) => {
    const call = request(app.getHttpServer()).get('/api/v1/wfm/agenda-settings');
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };

  it('congela los roles que abren alguna pantalla con horas', () => {
    expect([...ROLES_THAT_OPEN_THE_AGENDA]).toEqual([
      UserRole.ACCOUNTANT,
      UserRole.ADMIN,
      UserRole.AUDITOR,
      UserRole.CONTRACTOR,
      UserRole.NOC,
      UserRole.SALES,
      UserRole.SUPPORT,
      UserRole.TECHNICIAN,
      // Migración 253: abre inventario y compras, que muestran horas.
      UserRole.WAREHOUSE,
    ]);
  });

  it.each([...ROLES_THAT_OPEN_THE_AGENDA])(
    '200 con la zona de la empresa para %s',
    async (role) => {
      await get(`${role}@tenant-bogota`)
        .expect(200)
        .expect(({ body }) => expect(body).toEqual({ timezone: 'America/Bogota' }));
    },
  );

  it.each(Object.values(UserRole).filter((role) => !ROLES_THAT_OPEN_THE_AGENDA.includes(role)))(
    '403 para %s, que no abre ninguna pantalla con horas',
    async (role) => {
      await get(`${role}@tenant-bogota`).expect(403);
      expect(getTimezone).not.toHaveBeenCalled();
    },
  );

  it('401 sin token', async () => {
    await get().expect(401);
    expect(getTimezone).not.toHaveBeenCalled();
  });

  it('aísla por tenant: cada empresa recibe su zona y el tenant sale del JWT, no del cliente', async () => {
    await get(`${UserRole.TECHNICIAN}@tenant-ny`)
      .query({ tenantId: 'tenant-bogota' })
      .set('X-Tenant-Slug', 'tenant-bogota')
      .expect(200)
      .expect(({ body }) => expect(body).toEqual({ timezone: 'America/New_York' }));
    expect(getTimezone).toHaveBeenCalledTimes(1);
    expect(getTimezone).toHaveBeenCalledWith('tenant-ny');

    await get(`${UserRole.TECHNICIAN}@tenant-bogota`)
      .expect(200)
      .expect(({ body }) => expect(body).toEqual({ timezone: 'America/Bogota' }));
  });

  it('responde un error claro si la zona guardada no es válida, sin inventar una', async () => {
    getTimezone.mockResolvedValue('Marte/Olympus');

    await get(`${UserRole.NOC}@tenant-bogota`)
      .expect(500)
      .expect(({ body }) => {
        expect(body.code).toBe('TENANT_TIMEZONE_INVALID');
        expect(body.timezone).toBeUndefined();
      });
  });

  it('registra con el logger la zona inválida, sin datos personales', async () => {
    const errorLog = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    getTimezone.mockResolvedValue('Marte/Olympus');

    await get(`${UserRole.NOC}@tenant-bogota`).expect(500);

    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(String(errorLog.mock.calls[0]?.[0])).toBe(
      'La zona horaria guardada del tenant tenant-bogota no es válida.',
    );
    errorLog.mockRestore();
  });

  it('no responde zona alguna si la lectura de la configuración falla', async () => {
    await get(`${UserRole.NOC}@tenant-desconocido`)
      .expect(500)
      .expect(({ body }) => expect(body.timezone).toBeUndefined());
  });
});

// Decisión del dueño (2026-12-20, ADR-120 D1): quien tiene permisos de Oportunidades lee la zona.
// Guard real y metadatos reales del handler: decide por las claves efectivas, no por la categoría.
describe('GET /wfm/agenda-settings: claves de Oportunidades', () => {
  const decide = (granted: AccessPermissionKey[]) =>
    new PermissionsGuard(new Reflector(), {
      getEffectivePermissionsForUser: jest.fn().mockResolvedValue(granted),
    } as unknown as EffectivePermissionsService).canActivate({
      getHandler: () => WfmController.prototype.getAgendaSettings,
      getClass: () => WfmController,
      switchToHttp: () => ({
        getRequest: () => ({
          user: { sub: 'u1', role: UserRole.HR, type: 'tenant' },
          params: {},
          body: {},
        }),
      }),
    } as never);

  it.each([AccessPermissionKey.CRM_EXPEDIENTES_LIST, AccessPermissionKey.CRM_EXPEDIENTES_READ])(
    'un perfil con solo %s la lee',
    async (key) => {
      await expect(decide([key])).resolves.toBe(true);
    },
  );

  it('un perfil sin ninguna clave de la lista recibe 403, aunque tenga otras del CRM', async () => {
    await expect(decide([])).rejects.toBeInstanceOf(ForbiddenException);
    await expect(decide([AccessPermissionKey.CRM_EXPEDIENTES_MANAGE])).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
