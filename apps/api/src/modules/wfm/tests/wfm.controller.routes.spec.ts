import { BadRequestException } from '@nestjs/common';
import { AccessPermissionKey, ScheduleEventStatus } from '@iwana/shared';
import { PERMISSIONS_KEY } from '../../access-control/decorators/permissions.decorator';
import { READ_SCOPE_PERMISSIONS_KEY } from '../../access-control/decorators/read-scope-permissions.decorator';
import {
  SITE_SCOPED_PERMISSIONS_KEY,
  type SiteScopeInput,
} from '../../access-control/decorators/site-scoped-permissions.decorator';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import type { ResolveOperatingWindowDto } from '../dto';
import type { BusinessHoursClosuresReadPort } from '../../organization/ports/business-hours-closures-read.port';
import type { WfmOrganizationSitesReadPort } from '../ports/wfm-organization-sites-read.port';
import type { WfmTenantSettingsReadPort } from '../ports/wfm-tenant-settings-read.port';
import type { NonRealizationCausesService } from '../services/non-realization-causes.service';
import type { NonRealizationSlaService } from '../services/non-realization-sla.service';
import type { OperatingWindowResolverService } from '../services/operating-window-resolver.service';
import type { OperationalEventualitiesService } from '../services/operational-eventualities.service';
import type { ScheduleEventsService } from '../services/schedule-events.service';
import type { ScheduleRecommendationsService } from '../services/schedule-recommendations.service';
import type { TechnicianAvailabilityService } from '../services/technician-availability.service';
import type { VisitRequestsService } from '../services/visit-requests.service';
import type { WfmDashboardService } from '../services/wfm-dashboard.service';
import type { WorkOrdersService } from '../services/work-orders.service';
import { AGENDA_ZONE_KEYS_FROZEN } from '../../access-control/tests/agenda-zone-keys';
import { WfmController } from '../wfm.controller';

const ID = '11111111-1111-4111-8111-111111111111';
const SITE_ID = '22222222-2222-4222-8222-222222222222';
const TECHNICIAN_ID = '33333333-3333-4333-8333-333333333333';

const actor: JwtPayload = {
  sub: 'user-001',
  email: 'hash-sha256-fixture',
  role: 'ADMIN',
  tenantId: 'tenant-001',
  schemaName: 'tenant_001',
  jti: 'jti-fixture',
  type: 'tenant',
};

/** Clave de permiso que protege cada handler. Un cambio aquí es un cambio de autorización. */
const ROUTE_PERMISSIONS: ReadonlyArray<
  readonly [keyof WfmController, AccessPermissionKey | readonly AccessPermissionKey[]]
> = [
  ['listDispatchSites', AccessPermissionKey.WFM_DISPATCH_READ],
  ['getAgendaSettings', AGENDA_ZONE_KEYS_FROZEN],
  ['listCalendarClosures', AccessPermissionKey.WFM_SCHEDULE_READ],
  ['resolveOperatingWindow', AccessPermissionKey.WFM_PLANNING_READ],
  // H-11: «todos los orígenes» con dispatch.read; la clave reducida limita al origen CRM.
  [
    'listVisitRequests',
    [AccessPermissionKey.WFM_DISPATCH_READ, AccessPermissionKey.WFM_VISIT_REQUESTS_READ],
  ],
  ['listEligibleOperationalAssignees', AccessPermissionKey.WFM_PLANNING_READ],
  ['createVisitRequest', AccessPermissionKey.WFM_SCHEDULE_MANAGE],
  ['getVisitRequestFilterOptions', AccessPermissionKey.WFM_DISPATCH_READ],
  ['getVisitRequest', AccessPermissionKey.WFM_VISIT_REQUESTS_READ],
  ['updateVisitRequestContext', AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE],
  ['recommendVisitRequest', AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE],
  ['scheduleVisitRequest', AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE],
  ['cancelVisitRequest', AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE],
  ['rejectVisitRequest', AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE],
  ['recommendSchedule', AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE],
  ['listEvents', AccessPermissionKey.WFM_SCHEDULE_READ],
  ['createEvent', AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE],
  ['transitionEventStatus', AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE],
  ['rescheduleEvent', AccessPermissionKey.WFM_DISPATCH_MANAGE],
  ['moveEventToPending', AccessPermissionKey.WFM_DISPATCH_MANAGE],
  ['getEvent', AccessPermissionKey.WFM_SCHEDULE_READ],
  ['listEventReschedules', AccessPermissionKey.WFM_SCHEDULE_READ],
  ['updateEvent', AccessPermissionKey.WFM_DISPATCH_MANAGE],
  ['deleteEvent', AccessPermissionKey.WFM_DISPATCH_MANAGE],
  ['listWorkOrders', AccessPermissionKey.WFM_SCHEDULE_READ],
  ['transitionWorkOrderStatus', AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE],
  ['getWorkOrder', AccessPermissionKey.WFM_SCHEDULE_READ],
  ['getDashboardSummary', AccessPermissionKey.WFM_DISPATCH_READ],
  ['listAvailability', AccessPermissionKey.WFM_DISPATCH_READ],
  ['createAvailability', AccessPermissionKey.WFM_DISPATCH_MANAGE],
  ['createOperationalEventuality', AccessPermissionKey.WFM_EVENTUALITIES_MANAGE],
  ['listOperationalEventualities', AccessPermissionKey.WFM_DISPATCH_READ],
  ['updateOperationalEventualityStatus', AccessPermissionKey.WFM_EVENTUALITIES_MANAGE],
  ['deleteOperationalEventuality', AccessPermissionKey.WFM_EVENTUALITIES_MANAGE],
  [
    'listNonRealizationCauses',
    [
      AccessPermissionKey.WFM_SCHEDULE_READ,
      AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
      AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
    ],
  ],
  ['reviewNonRealizationCause', AccessPermissionKey.WFM_DISPATCH_MANAGE],
];

describe('WfmController: permiso por ruta y paso de parámetros', () => {
  let schedule: Record<'update' | 'cancel' | 'reviewNonRealizationCause', jest.Mock>;
  let workOrders: Record<'list' | 'transitionStatus' | 'getById', jest.Mock>;
  let eventualities: Record<
    'create' | 'findAllByTenant' | 'updateStatus' | 'softDelete',
    jest.Mock
  >;
  let availability: Record<'list' | 'create', jest.Mock>;
  let dashboard: { getSummary: jest.Mock };
  let causes: { listActive: jest.Mock };
  let sites: { listDispatchSites: jest.Mock };
  let settings: { getTimezone: jest.Mock };
  let resolver: { resolve: jest.Mock };
  let closures: { listClosures: jest.Mock };
  let controller: WfmController;

  beforeEach(() => {
    schedule = {
      update: jest.fn().mockResolvedValue({ id: ID }),
      cancel: jest.fn().mockResolvedValue(undefined),
      reviewNonRealizationCause: jest.fn().mockResolvedValue({ id: ID }),
    };
    workOrders = {
      list: jest.fn().mockResolvedValue({ data: [] }),
      transitionStatus: jest.fn().mockResolvedValue({ id: ID }),
      getById: jest.fn().mockResolvedValue({ id: ID }),
    };
    eventualities = {
      create: jest.fn().mockResolvedValue({ id: ID }),
      findAllByTenant: jest.fn().mockResolvedValue({ data: [] }),
      updateStatus: jest.fn().mockResolvedValue({ id: ID }),
      softDelete: jest.fn().mockResolvedValue(undefined),
    };
    availability = {
      list: jest.fn().mockResolvedValue({ data: [] }),
      create: jest.fn().mockResolvedValue({ id: ID }),
    };
    dashboard = { getSummary: jest.fn().mockResolvedValue({ total: 0 }) };
    causes = { listActive: jest.fn().mockResolvedValue([]) };
    sites = { listDispatchSites: jest.fn().mockResolvedValue([]) };
    settings = { getTimezone: jest.fn().mockResolvedValue('America/Bogota') };
    resolver = { resolve: jest.fn().mockResolvedValue({ status: 'OPEN' }) };
    closures = { listClosures: jest.fn().mockResolvedValue([]) };

    controller = new WfmController(
      causes as unknown as NonRealizationCausesService,
      {} as NonRealizationSlaService,
      schedule as unknown as ScheduleEventsService,
      {} as VisitRequestsService,
      {} as ScheduleRecommendationsService,
      workOrders as unknown as WorkOrdersService,
      availability as unknown as TechnicianAvailabilityService,
      dashboard as unknown as WfmDashboardService,
      eventualities as unknown as OperationalEventualitiesService,
      sites as unknown as WfmOrganizationSitesReadPort,
      settings as unknown as WfmTenantSettingsReadPort,
      resolver as unknown as OperatingWindowResolverService,
      closures as unknown as BusinessHoursClosuresReadPort,
    );
  });

  describe('permiso por ruta', () => {
    it.each(ROUTE_PERMISSIONS)('%s exige exactamente %s', (handler, key) => {
      expect(Reflect.getMetadata(PERMISSIONS_KEY, WfmController.prototype[handler])).toEqual(
        [key].flat(),
      );
    });

    it('cubre todas las rutas del controlador, ninguna sin clave', () => {
      const handlers = Object.getOwnPropertyNames(WfmController.prototype).filter(
        (name) =>
          name !== 'constructor' &&
          Reflect.hasMetadata('path', WfmController.prototype[name as keyof WfmController]),
      );

      expect(handlers.sort()).toEqual(
        ROUTE_PERMISSIONS.map(([handler]) => handler as string).sort(),
      );
    });

    it('crear una solicitud lee la sede del cuerpo para activar perfiles con alcance de sede', () => {
      const scope: SiteScopeInput | undefined = Reflect.getMetadata(
        SITE_SCOPED_PERMISSIONS_KEY,
        WfmController.prototype.createVisitRequest,
      );

      expect(scope).toEqual({ from: 'body', key: 'organizationSiteId' });
    });

    it('ninguna otra ruta de WFM declara alcance por sede', () => {
      const scoped = ROUTE_PERMISSIONS.map(([handler]) => handler).filter((handler) =>
        Reflect.hasMetadata(SITE_SCOPED_PERMISSIONS_KEY, WfmController.prototype[handler]),
      );

      expect(scoped).toEqual(['createVisitRequest', 'updateVisitRequestContext']);
    });

    it('B-06: corregir el contexto lee la sede nueva del cuerpo; el servicio exige también la actual', () => {
      const scope: SiteScopeInput | undefined = Reflect.getMetadata(
        SITE_SCOPED_PERMISSIONS_KEY,
        WfmController.prototype.updateVisitRequestContext,
      );

      expect(scope).toEqual({ from: 'body', key: 'organizationSiteId' });
    });

    it('H-11: el listado acepta dispatch.read (todos) o visit_requests.read (reducida)', () => {
      expect(
        Reflect.getMetadata(READ_SCOPE_PERMISSIONS_KEY, WfmController.prototype.listVisitRequests),
      ).toEqual({
        all: AccessPermissionKey.WFM_DISPATCH_READ,
        assigned: AccessPermissionKey.WFM_VISIT_REQUESTS_READ,
      });
    });
  });

  describe('cierres del calendario', () => {
    const range = { from: '2026-12-01', to: '2027-01-11' };

    it('sin tenant o esquema en el token responde 400 y no lee cierres', async () => {
      await expect(
        controller.listCalendarClosures(range, { ...actor, tenantId: null }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        controller.listCalendarClosures(range, { ...actor, schemaName: null }),
      ).rejects.toThrow(BadRequestException);
      expect(closures.listClosures).not.toHaveBeenCalled();
    });

    it('lee con el tenant y el esquema del token, sin sede si no se filtra', async () => {
      closures.listClosures.mockResolvedValue([{ date: '2026-12-25', name: 'Navidad' }]);

      await expect(controller.listCalendarClosures(range, actor)).resolves.toEqual({
        data: [{ date: '2026-12-25', name: 'Navidad' }],
      });
      expect(closures.listClosures).toHaveBeenCalledWith({
        tenantId: 'tenant-001',
        schemaName: 'tenant_001',
        ...range,
        organizationSiteId: null,
      });
    });

    it('pasa la sede filtrada', async () => {
      await controller.listCalendarClosures({ ...range, organizationSiteId: SITE_ID }, actor);

      expect(closures.listClosures).toHaveBeenCalledWith(
        expect.objectContaining({ organizationSiteId: SITE_ID }),
      );
    });

    it.each([
      ['fecha inexistente', { from: '2026-02-30', to: '2026-03-05' }],
      ['rango invertido', { from: '2026-03-05', to: '2026-03-01' }],
      ['63 días', { from: '2026-01-01', to: '2026-03-04' }],
      ['año fuera de 2000 a 2100', { from: '9999-12-31', to: '9999-12-31' }],
      ['año anterior a 2000', { from: '1999-12-31', to: '2000-01-02' }],
    ])('400 por %s, sin tocar la lectura', async (_label, query) => {
      await expect(controller.listCalendarClosures(query, actor)).rejects.toThrow(
        BadRequestException,
      );
      expect(closures.listClosures).not.toHaveBeenCalled();
    });

    it('acepta 62 días exactos, ambos extremos incluidos', async () => {
      await controller.listCalendarClosures({ from: '2026-01-01', to: '2026-03-03' }, actor);

      expect(closures.listClosures).toHaveBeenCalledTimes(1);
    });
  });

  describe('ventana operativa', () => {
    it('sin tenant en el token responde 400 y no consulta zona horaria ni ventana', async () => {
      const dto: ResolveOperatingWindowDto = { dateLocal: '2026-06-01' };

      await expect(
        controller.resolveOperatingWindow(dto, { ...actor, tenantId: null }),
      ).rejects.toThrow(BadRequestException);
      expect(settings.getTimezone).not.toHaveBeenCalled();
      expect(resolver.resolve).not.toHaveBeenCalled();
    });

    it('sin sede ni técnico resuelve con nulos y la zona horaria del tenant del token', async () => {
      await controller.resolveOperatingWindow({ dateLocal: '2026-06-01' }, actor);

      expect(settings.getTimezone).toHaveBeenCalledWith('tenant-001');
      expect(resolver.resolve).toHaveBeenCalledWith({
        tenantId: 'tenant-001',
        organizationSiteId: null,
        technicianId: null,
        dateLocal: '2026-06-01',
        timezone: 'America/Bogota',
      });
    });

    it('con sede y técnico los pasa tal cual al resolvedor', async () => {
      await controller.resolveOperatingWindow(
        { dateLocal: '2026-06-01', organizationSiteId: SITE_ID, technicianId: TECHNICIAN_ID },
        actor,
      );

      expect(resolver.resolve).toHaveBeenCalledWith(
        expect.objectContaining({ organizationSiteId: SITE_ID, technicianId: TECHNICIAN_ID }),
      );
    });
  });

  describe('listas con paginación opcional', () => {
    it('las órdenes de trabajo sin page ni limit no envían paginación y pasan los permisos del request', async () => {
      const permissions = [AccessPermissionKey.WFM_SCHEDULE_READ];

      await controller.listWorkOrders(actor, permissions);

      expect(workOrders.list).toHaveBeenCalledWith(actor, permissions, {});
    });

    it('las órdenes de trabajo convierten page y limit de texto a número', async () => {
      await controller.listWorkOrders(
        actor,
        undefined,
        '2' as unknown as number,
        '25' as unknown as number,
      );

      expect(workOrders.list).toHaveBeenCalledWith(actor, undefined, { page: 2, limit: 25 });
    });

    it('las eventualidades sin filtros llaman al servicio con un objeto vacío', async () => {
      await controller.listOperationalEventualities();

      expect(eventualities.findAllByTenant).toHaveBeenCalledWith({});
    });

    it('las eventualidades con todos los filtros los reenvían y convierten la paginación a número', async () => {
      await controller.listOperationalEventualities(
        TECHNICIAN_ID,
        SITE_ID,
        '3' as unknown as number,
        '10' as unknown as number,
      );

      expect(eventualities.findAllByTenant).toHaveBeenCalledWith({
        userId: TECHNICIAN_ID,
        organizationSiteId: SITE_ID,
        page: 3,
        limit: 10,
      });
    });

    it('las eventualidades ignoran filtros vacíos en vez de enviarlos como cadena vacía', async () => {
      await controller.listOperationalEventualities('', '');

      expect(eventualities.findAllByTenant).toHaveBeenCalledWith({});
    });
  });

  describe('delegación al servicio dueño', () => {
    it('actualizar un evento pasa id, cuerpo y actor', async () => {
      await controller.updateEvent(ID, { title: 'Nuevo título' }, actor, []);

      expect(schedule.update).toHaveBeenCalledWith(ID, { title: 'Nuevo título' }, actor);
    });

    it('eliminar un evento lo cancela y no devuelve cuerpo', async () => {
      await expect(controller.deleteEvent(ID, actor)).resolves.toBeUndefined();

      expect(schedule.cancel).toHaveBeenCalledWith(ID, actor);
    });

    it('la revisión de causa delega con el actor que revisa', async () => {
      const dto = { nonRealizationCauseId: ID };

      await controller.reviewNonRealizationCause(ID, dto, actor, []);

      expect(schedule.reviewNonRealizationCause).toHaveBeenCalledWith(ID, dto, actor);
    });

    it('transicionar y leer una orden de trabajo pasan los permisos del request, no un rol', async () => {
      const permissions = [AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE];
      const dto = { status: ScheduleEventStatus.IN_PROGRESS } as unknown as Parameters<
        WfmController['transitionWorkOrderStatus']
      >[1];

      await controller.transitionWorkOrderStatus(ID, dto, actor, permissions);
      await controller.getWorkOrder(ID, actor, permissions);

      expect(workOrders.transitionStatus).toHaveBeenCalledWith(ID, dto, actor, permissions);
      expect(workOrders.getById).toHaveBeenCalledWith(ID, actor, permissions);
    });

    it('crear una eventualidad registra al usuario del token como autor', async () => {
      const dto = { reason: 'Corte de energía' } as unknown as Parameters<
        WfmController['createOperationalEventuality']
      >[0];

      await controller.createOperationalEventuality(dto, actor);

      expect(eventualities.create).toHaveBeenCalledWith('user-001', dto);
    });

    it('cambiar el estado y eliminar una eventualidad delegan por id', async () => {
      const dto = { status: 'RESOLVED' } as unknown as Parameters<
        WfmController['updateOperationalEventualityStatus']
      >[1];

      await controller.updateOperationalEventualityStatus(ID, dto);
      await expect(controller.deleteOperationalEventuality(ID)).resolves.toBeUndefined();

      expect(eventualities.updateStatus).toHaveBeenCalledWith(ID, dto);
      expect(eventualities.softDelete).toHaveBeenCalledWith(ID);
    });

    it('disponibilidad, resumen, causas y sedes de despacho delegan a su servicio', async () => {
      const createDto = { userId: TECHNICIAN_ID } as unknown as Parameters<
        WfmController['createAvailability']
      >[0];

      await controller.listAvailability({});
      await controller.createAvailability(createDto, actor);
      await controller.getDashboardSummary();
      await controller.listNonRealizationCauses();
      await controller.listDispatchSites(actor);

      expect(availability.list).toHaveBeenCalledWith({});
      expect(availability.create).toHaveBeenCalledWith(createDto, actor);
      expect(dashboard.getSummary).toHaveBeenCalledTimes(1);
      expect(causes.listActive).toHaveBeenCalledTimes(1);
      expect(sites.listDispatchSites).toHaveBeenCalledWith(actor);
    });
  });
});
