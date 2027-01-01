import { BadRequestException, NotFoundException } from '@nestjs/common';
import { DataSource, In, Not } from 'typeorm';
import { TenantContext, runInTenantSchema } from '@iwana/db';
import {
  AccessPermissionKey,
  ScheduleEventStatus,
  UserRole,
  VisitRequestStatus,
  WorkOrderStatus,
} from '@iwana/shared';
import { WfmTenantSettingsReadPort } from '../ports/wfm-tenant-settings-read.port';
import { findInstallationWindowViolation } from '../services/installation-window-violation';
import { OperatingWindowResolverService } from '../services/operating-window-resolver.service';
import { ScheduleEventsService } from '../services/schedule-events.service';
import { ScheduleConflictService } from '../services/schedule-conflict.service';
import { WorkOrdersService } from '../services/work-orders.service';
import type { AuditService } from '../../audit/audit.service';
import { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import { categoryKeys } from '../../access-control/tests/category-keys';
import { permissionsFor } from '../../access-control/tests/role-permissions';

// ADR-120 ola 8 (D-1): el servicio decide con los permisos del request; cada actor usa los de la
// plantilla de su categoría.
const ADMIN_KEYS = [...categoryKeys(UserRole.ADMIN)];
const TECHNICIAN_KEYS = [...categoryKeys(UserRole.TECHNICIAN)];
const CONTRACTOR_KEYS = [...categoryKeys(UserRole.CONTRACTOR)];

jest.mock('@iwana/db', () => ({
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({
      tenantId: 'tenant-001',
      schemaName: 'tenant_001',
    }),
  },
  runInTenantSchema: jest.fn(),
  ScheduleEvent: class {},
  ScheduleRescheduleLog: class {},
  VisitRequest: class {},
  WorkOrder: class {},
  WorkOrderTask: class {},
  TechnicianAvailability: class {},
  Tenant: class {},
  User: class {},
  MediaAsset: class {},
  NonRealizationCause: class {},
  // media.service evalúa MediaUsage a nivel de módulo vía la cadena tasks → users → tenant → media.
  MediaUsage: {
    LOGO: 'logo',
    SEAL: 'seal',
    FAVICON: 'favicon',
    LOGIN_BACKGROUND: 'login_background',
    GENERAL: 'general',
  },
}));

describe('ScheduleEventsService', () => {
  let service: ScheduleEventsService;
  let mockDataSource: Partial<DataSource>;
  let mockConflictService: jest.Mocked<ScheduleConflictService>;
  let mockWorkOrdersService: jest.Mocked<WorkOrdersService>;
  let mockTenantService: {
    getTimezone: jest.Mock;
  };
  let mockOperatingWindowResolver: {
    resolve: jest.Mock;
    resolveWithManager: jest.Mock;
  };
  const mockUsersService = { findAccountStateWithManager: jest.fn() };
  let mockRunInTenantSchema: jest.MockedFunction<typeof runInTenantSchema>;

  let mockExecutionOrdersService: {
    createFromSchedulingWithManager: jest.Mock;
    taskReferenceExistsWithManager: jest.Mock;
    linkFromSchedulingWithManager: jest.Mock;
    rescheduleFromSchedulingWithManager: jest.Mock;
    cancelFromSchedulingWithManager: jest.Mock;
  };
  let mockCrmSubscriberReadPort: { findExpedienteId: jest.Mock };
  let mockAuditService: { logWithin: jest.Mock };
  const installationPort = { assertCanScheduleInstallation: jest.fn() };

  const adminActor = {
    sub: 'admin-001',
    email: 'admin@test.com',
    tenantId: 'tenant-001',
    schemaName: 'tenant_001',
    role: UserRole.ADMIN,
    iat: 0,
    exp: 9999999999,
  };

  const technicianActor = {
    sub: 'tech-001',
    email: 'tech@test.com',
    tenantId: 'tenant-001',
    schemaName: 'tenant_001',
    role: UserRole.TECHNICIAN,
    iat: 0,
    exp: 9999999999,
  };

  const contractorActor = {
    sub: 'contractor-001',
    email: 'contractor@test.com',
    tenantId: 'tenant-001',
    schemaName: 'tenant_001',
    role: UserRole.CONTRACTOR,
    iat: 0,
    exp: 9999999999,
  };

  const validCreateInput = {
    type: 'INSTALLATION' as any,
    title: 'Instalacion fibra',
    scheduledStartAt: '2026-06-01T14:00:00Z',
    scheduledEndAt: '2026-06-01T16:00:00Z',
    assignedUserId: '22222222-2222-2222-2222-222222222222',
  };

  beforeEach(() => {
    jest.useFakeTimers({ advanceTimers: true });
    jest.setSystemTime(new Date('2026-06-01T08:00:00Z'));

    mockDataSource = {};
    mockRunInTenantSchema = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;

    mockConflictService = {
      hasConflictWithManager: jest.fn().mockResolvedValue(false),
    } as any;

    mockTenantService = {
      getTimezone: jest.fn().mockResolvedValue('America/Bogota'),
    };

    mockOperatingWindowResolver = {
      resolve: jest.fn().mockResolvedValue({
        status: 'OPEN',
        source: 'COMPANY_HOURS',
        startTime: '07:00',
        endTime: '18:00',
        reason: null,
      }),
      resolveWithManager: jest.fn().mockResolvedValue({
        status: 'OPEN',
        source: 'COMPANY_HOURS',
        startTime: '07:00',
        endTime: '18:00',
        reason: null,
      }),
    };

    mockWorkOrdersService = {
      create: jest.fn(),
      createWithinManager: jest.fn(),
      list: jest.fn(),
      getById: jest.fn(),
      transitionStatus: jest.fn(),
      generateCode: jest.fn(),
    } as any;

    mockExecutionOrdersService = {
      taskReferenceExistsWithManager: jest.fn().mockResolvedValue(true),
      createFromSchedulingWithManager: jest.fn(),
      linkFromSchedulingWithManager: jest
        .fn()
        .mockResolvedValue({ id: 'eo-linked', status: 'ASSIGNED' }),
      rescheduleFromSchedulingWithManager: jest
        .fn()
        .mockResolvedValue({ id: 'eo-linked', status: 'ASSIGNED' }),
      cancelFromSchedulingWithManager: jest
        .fn()
        .mockResolvedValue({ id: 'eo-test', status: 'CANCELLED' }),
    };
    mockCrmSubscriberReadPort = {
      findExpedienteId: jest.fn().mockResolvedValue(null),
    };
    mockAuditService = { logWithin: jest.fn().mockResolvedValue(undefined) };
    installationPort.assertCanScheduleInstallation.mockReset().mockResolvedValue(undefined);

    mockUsersService.findAccountStateWithManager.mockReset();
    mockUsersService.findAccountStateWithManager.mockResolvedValue({
      status: 'ACTIVE',
      role: 'TECHNICIAN',
      deletedAt: null,
    });
    service = new ScheduleEventsService(
      mockDataSource as DataSource,
      mockTenantService as unknown as WfmTenantSettingsReadPort,
      mockOperatingWindowResolver as unknown as OperatingWindowResolverService,
      mockConflictService,
      mockWorkOrdersService,
      mockCrmSubscriberReadPort as unknown as CrmSubscriberReadPort,
      mockAuditService as unknown as AuditService,
      mockExecutionOrdersService,
      mockUsersService as never,
      installationPort,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('create', () => {
    it('should create an event successfully when there is no conflict', async () => {
      const savedEvent = {
        id: 'evt-001',
        tenantId: 'tenant-001',
        status: ScheduleEventStatus.DRAFT,
        ...validCreateInput,
      };

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            query: jest.fn().mockResolvedValue(undefined), // bloqueo de la persona
            create: jest.fn().mockReturnValue(savedEvent),
            save: jest.fn().mockResolvedValue(savedEvent),
          },
        };
        return fn(mockQr as any);
      });

      const result = await service.create(validCreateInput, adminActor as any, [
        ...permissionsFor(adminActor),
      ]);
      expect(result.id).toBe('evt-001');
      expect(mockConflictService.hasConflictWithManager).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          tenantId: adminActor.tenantId,
          assignedUserId: validCreateInput.assignedUserId,
        }),
      );
    });

    it('B-08: audita el alta una sola vez, con el manager de la transacción y sin datos del suscriptor', async () => {
      const savedEvent = {
        id: 'evt-aud',
        tenantId: 'tenant-001',
        status: ScheduleEventStatus.DRAFT,
        type: validCreateInput.type,
        assignedUserId: validCreateInput.assignedUserId,
        organizationSiteId: null,
        scheduledStartAt: new Date(validCreateInput.scheduledStartAt),
        scheduledEndAt: new Date(validCreateInput.scheduledEndAt),
        address: 'Calle 1 # 2-3',
        subscriberId: '33333333-3333-4333-8333-333333333333',
      };
      const manager = {
        query: jest.fn().mockResolvedValue(undefined), // bloqueo de la persona
        create: jest.fn().mockReturnValue(savedEvent),
        save: jest.fn().mockResolvedValue(savedEvent),
      };
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({ manager } as any),
      );

      await service.create(validCreateInput, adminActor as any, [...permissionsFor(adminActor)]);

      expect(mockAuditService.logWithin).toHaveBeenCalledTimes(1);
      const [entry, auditManager] = mockAuditService.logWithin.mock.calls[0];
      expect(auditManager).toBe(manager);
      expect(entry).toMatchObject({
        action: 'CREATE',
        entityType: 'ScheduleEvent',
        entityId: 'evt-aud',
        userId: adminActor.sub,
        oldValue: null,
      });
      const serialized = JSON.stringify(entry);
      expect(serialized).not.toContain('Calle 1');
      expect(serialized).not.toContain('33333333');
    });

    it('B-08: la repetición exacta de una orden de ejecución no crea ni audita otro evento', async () => {
      const existing = {
        id: 'evt-replay',
        tenantId: 'tenant-001',
        type: validCreateInput.type,
        title: validCreateInput.title,
        description: null,
        scheduledStartAt: new Date(validCreateInput.scheduledStartAt),
        scheduledEndAt: new Date(validCreateInput.scheduledEndAt),
        assignedUserId: validCreateInput.assignedUserId,
        organizationSiteId: null,
        address: null,
        municipality: null,
        sector: null,
        latitude: null,
        longitude: null,
        expedienteId: null,
        subscriberId: null,
        ticketId: null,
        contractId: null,
      };
      const manager = {
        query: jest.fn().mockResolvedValue(undefined), // bloqueo de la persona
        findOne: jest.fn().mockResolvedValue(existing),
        create: jest.fn(),
      };
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({ manager } as any),
      );

      // La persona del alta guardada ya no es elegible: repetir el alta no debe dar 400.
      mockUsersService.findAccountStateWithManager.mockResolvedValue(null);

      const result = await service.create(
        {
          ...validCreateInput,
          description: undefined,
          executionOrderId: '88888888-8888-4888-8888-888888888888',
        },
        adminActor as any,
        [...permissionsFor(adminActor)],
      );

      expect(result.id).toBe('evt-replay');
      expect(manager.create).not.toHaveBeenCalled();
      expect(mockUsersService.findAccountStateWithManager).not.toHaveBeenCalled();
      expect(mockAuditService.logWithin).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException when conflict is detected', async () => {
      mockConflictService.hasConflictWithManager.mockResolvedValue(true);
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: { query: jest.fn().mockResolvedValue(undefined) },
        };
        return fn(mockQr as any);
      });

      await expect(
        service.create(validCreateInput, adminActor as any, [...permissionsFor(adminActor)]),
      ).rejects.toThrow(BadRequestException);
    });

    it('CA-09: checks conflicts before linking a dispatched order and never creates a second one', async () => {
      const input = {
        ...validCreateInput,
        organizationSiteId: '99999999-9999-4999-8999-999999999999',
        executionOrderId: '88888888-8888-4888-8888-888888888888',
      };
      mockConflictService.hasConflictWithManager.mockResolvedValue(true);
      const manager = {
        query: jest.fn().mockResolvedValue(undefined), // bloqueo de la persona
        findOne: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
        save: jest.fn(),
      };
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({ manager } as any),
      );

      await expect(
        service.create(input, adminActor as any, [...permissionsFor(adminActor)]),
      ).rejects.toThrow(BadRequestException);

      expect(mockConflictService.hasConflictWithManager).toHaveBeenCalledTimes(1);
      expect(mockConflictService.hasConflictWithManager).toHaveBeenCalledWith(
        manager,
        expect.objectContaining({
          assignedUserId: input.assignedUserId,
          scheduledStartAt: input.scheduledStartAt,
          scheduledEndAt: input.scheduledEndAt,
        }),
      );
      expect(manager.save).not.toHaveBeenCalled();
      expect(mockExecutionOrdersService.linkFromSchedulingWithManager).not.toHaveBeenCalled();
      expect(mockExecutionOrdersService.createFromSchedulingWithManager).not.toHaveBeenCalled();
    });

    it('links an existing order through MOD11 without creating a new order', async () => {
      const input = {
        ...validCreateInput,
        organizationSiteId: '99999999-9999-4999-8999-999999999999',
        executionOrderId: '88888888-8888-4888-8888-888888888888',
      };
      const event = { id: 'evt-existing-order', ...input, executionOrderId: null };
      const linkedEvent = { ...event, executionOrderId: 'eo-linked', updatedBy: adminActor.sub };
      const manager = {
        query: jest.fn().mockResolvedValue(undefined), // bloqueo de la persona
        findOne: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockReturnValue(event),
        save: jest.fn().mockResolvedValueOnce(event).mockResolvedValueOnce(linkedEvent),
      };
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({ manager } as any),
      );

      const result = await service.create(input, adminActor as any, [
        ...permissionsFor(adminActor),
      ]);

      expect(result.executionOrderId).toBe('eo-linked');
      expect(mockExecutionOrdersService.linkFromSchedulingWithManager).toHaveBeenCalledWith(
        manager,
        adminActor.tenantId,
        expect.objectContaining({
          executionOrderId: input.executionOrderId,
          scheduleEventId: event.id,
          assignedTechnicianId: input.assignedUserId,
          organizationSiteId: input.organizationSiteId,
        }),
        adminActor,
      );
      expect(mockExecutionOrdersService.createFromSchedulingWithManager).not.toHaveBeenCalled();
    });

    it('replays the same executionOrderId and payload after rechecking other conflicts', async () => {
      const canonicalAssignedUserId = 'abcdefab-cdef-4abc-8def-abcdefabcdef';
      const canonicalOrganizationSiteId = '012345ab-cdef-4abc-8def-abcdefabcdef';
      const canonicalExpedienteId = '123456ab-cdef-4abc-8def-abcdefabcdef';
      const canonicalSubscriberId = '234567ab-cdef-4abc-8def-abcdefabcdef';
      const canonicalContractId = '345678ab-cdef-4abc-8def-abcdefabcdef';
      const input = {
        ...validCreateInput,
        assignedUserId: canonicalAssignedUserId.toUpperCase(),
        organizationSiteId: canonicalOrganizationSiteId.toUpperCase(),
        expedienteId: canonicalExpedienteId.toUpperCase(),
        subscriberId: canonicalSubscriberId.toUpperCase(),
        contractId: canonicalContractId.toUpperCase(),
        latitude: 4.71123456,
        longitude: -74.0721,
        ticketId: 'Ticket-Case-Sensitive',
        executionOrderId: '88888888-8888-4888-8888-888888888888',
      };
      const existingEvent = {
        id: 'evt-existing-order',
        tenantId: adminActor.tenantId,
        executionOrderId: input.executionOrderId,
        type: input.type,
        title: input.title,
        description: null,
        scheduledStartAt: new Date(input.scheduledStartAt),
        scheduledEndAt: new Date(input.scheduledEndAt),
        assignedUserId: canonicalAssignedUserId,
        organizationSiteId: canonicalOrganizationSiteId,
        address: null,
        municipality: null,
        sector: null,
        latitude: '4.7112346',
        longitude: '-74.0721000',
        expedienteId: canonicalExpedienteId,
        subscriberId: canonicalSubscriberId,
        ticketId: 'Ticket-Case-Sensitive',
        contractId: canonicalContractId,
      };
      const manager = {
        query: jest.fn().mockResolvedValue(undefined), // bloqueo de la persona
        findOne: jest.fn().mockResolvedValue(existingEvent),
        create: jest.fn(),
        save: jest.fn(),
      };
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({ manager } as any),
      );

      const result = await service.create(input, adminActor as any, [
        ...permissionsFor(adminActor),
      ]);

      expect(result).toBe(existingEvent);
      expect(mockConflictService.hasConflictWithManager).toHaveBeenCalledWith(
        manager,
        expect.objectContaining({
          assignedUserId: input.assignedUserId,
          excludeEventId: existingEvent.id,
        }),
      );
      expect(manager.create).not.toHaveBeenCalled();
      expect(manager.save).not.toHaveBeenCalled();
      expect(mockExecutionOrdersService.linkFromSchedulingWithManager).not.toHaveBeenCalled();
      // Repetir un alta ya guardada no vuelve a juzgar la oportunidad (MOD05 §5.1).
      expect(installationPort.assertCanScheduleInstallation).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException for event duration < 15 minutes', async () => {
      const shortInput = {
        ...validCreateInput,
        scheduledStartAt: '2026-06-01T09:00:00Z',
        scheduledEndAt: '2026-06-01T09:10:00Z', // solo 10 minutos
      };

      await expect(
        service.create(shortInput, adminActor as any, [...permissionsFor(adminActor)]),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject schedules in the past', async () => {
      jest.setSystemTime(new Date('2026-06-10T12:00:00Z'));
      mockRunInTenantSchema.mockClear();

      await expect(
        service.create(validCreateInput, adminActor as any, [...permissionsFor(adminActor)]),
      ).rejects.toThrow(
        'No se pueden agendar tareas en una fecha u hora anterior al momento actual',
      );
      expect(mockRunInTenantSchema).not.toHaveBeenCalled();
    });

    it('should reject installation schedules outside tenant business hours', async () => {
      const outOfRangeInput = {
        ...validCreateInput,
        scheduledStartAt: '2026-06-01T11:00:00Z',
        scheduledEndAt: '2026-06-01T13:00:00Z',
      };

      mockOperatingWindowResolver.resolve.mockResolvedValueOnce({
        status: 'CLOSED',
        source: 'HOLIDAY_BLACKOUT',
        startTime: null,
        endTime: null,
        reason: 'Festivo nacional',
      });

      mockRunInTenantSchema.mockClear();

      await expect(
        service.create(outOfRangeInput, adminActor as any, [...permissionsFor(adminActor)]),
      ).rejects.toThrow('La instalación debe quedar dentro del horario operativo configurado.');
      expect(mockRunInTenantSchema).not.toHaveBeenCalled();
    });

    it('explica en llano que no se pudo determinar el día de una instalación', async () => {
      const unresolved =
        'No se pudo determinar el día de la instalación. Revisa la fecha y la zona horaria de la empresa.';
      mockTenantService.getTimezone.mockResolvedValueOnce(null);
      await expect(
        service.create(validCreateInput, adminActor as any, [...permissionsFor(adminActor)]),
      ).rejects.toThrow(unresolved);
      await expect(
        findInstallationWindowViolation({} as never, {} as never, {
          tenantId: 'tenant-001',
          organizationSiteId: null,
          technicianId: 'tech-001',
          startAt: new Date(NaN),
          endAt: new Date(NaN),
          timezone: 'America/Bogota',
        }),
      ).rejects.toThrow(unresolved);
    });

    it('should create a WorkOrder when workOrder is embedded in input', async () => {
      const inputWithWo = {
        ...validCreateInput,
        workOrder: { summary: 'Instalacion cliente nuevo' },
      };

      const mockWo = { id: 'wo-001' };
      mockWorkOrdersService.createWithinManager.mockResolvedValue(mockWo as any);

      const savedEvent = { id: 'evt-002', ...inputWithWo, workOrderId: null };
      const linkedEvent = { ...savedEvent, workOrderId: 'wo-001', updatedBy: adminActor.sub };

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            query: jest.fn().mockResolvedValue(undefined), // bloqueo de la persona
            create: jest.fn().mockReturnValue(savedEvent),
            save: jest.fn().mockResolvedValueOnce(savedEvent).mockResolvedValueOnce(linkedEvent),
          },
        };
        return fn(mockQr as any);
      });

      await service.create(inputWithWo as any, adminActor as any, [...permissionsFor(adminActor)]);
      expect(mockWorkOrdersService.createWithinManager).toHaveBeenCalled();
    });

    it('should keep organizationSiteId when provided', async () => {
      const inputWithSite = {
        ...validCreateInput,
        organizationSiteId: '99999999-9999-4999-8999-999999999999',
      };
      const savedEvent = {
        id: 'evt-site',
        tenantId: 'tenant-001',
        status: ScheduleEventStatus.DRAFT,
        ...inputWithSite,
      };

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            query: jest.fn().mockResolvedValue(undefined), // bloqueo de la persona
            create: jest.fn().mockReturnValue(savedEvent),
            save: jest.fn().mockResolvedValue(savedEvent),
          },
        };
        return fn(mockQr as any);
      });

      const result = await service.create(inputWithSite, adminActor as any, [
        ...permissionsFor(adminActor),
      ]);

      expect(result.organizationSiteId).toBe('99999999-9999-4999-8999-999999999999');
    });
  });

  describe('requisitos de instalación (MOD05 §5.1)', () => {
    const expedienteId = 'abcdef33-3333-4333-8333-abcdefabcdef';
    const origin = (sourceContext: string, sourceRef: string) => ({
      workOrder: { type: 'INSTALLATION', sourceContext, sourceRef, summary: 'Orden sintética' },
    });
    const run = (manager: Record<string, jest.Mock>) =>
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({ manager } as any),
      );
    const managerMock = (event: unknown = null) => ({
      query: jest.fn().mockResolvedValue(undefined),
      findOne: jest.fn().mockResolvedValue(event),
      create: jest.fn(),
      save: jest.fn(),
      update: jest.fn(),
    });

    beforeEach(() => {
      installationPort.assertCanScheduleInstallation.mockRejectedValue(new Error('sin requisitos'));
    });

    it.each([
      ['el vínculo directo', { expedienteId }],
      ['el origen comercial de la orden', origin('CRM', expedienteId.toUpperCase())],
    ])('crear una instalación consulta por %s antes de escribir', async (_label, link) => {
      const manager = managerMock();
      run(manager);

      await expect(
        service.create({ ...validCreateInput, ...link } as never, adminActor as any, [
          ...permissionsFor(adminActor),
        ]),
      ).rejects.toThrow('sin requisitos');

      expect(installationPort.assertCanScheduleInstallation).toHaveBeenCalledWith(
        manager,
        'tenant-001',
        expedienteId,
      );
      expect(manager.create).not.toHaveBeenCalled();
      expect(manager.save).not.toHaveBeenCalled();
    });

    it.each([
      ['otro tipo de trabajo', { type: 'SUPPORT', expedienteId }],
      ['un origen que no es comercial', origin('ASSURANCE', expedienteId)],
      ['una referencia comercial que no es un identificador', origin('CRM', 'EXP-SINTETICO')],
    ])('crear con %s no consulta los requisitos', async (_label, link) => {
      const manager = managerMock();
      manager.create.mockImplementation(() => {
        throw new Error('llegó a escribir');
      });
      run(manager);

      await expect(
        service.create({ ...validCreateInput, ...link } as never, adminActor as any, [
          ...permissionsFor(adminActor),
        ]),
      ).rejects.toThrow('llegó a escribir');
      expect(installationPort.assertCanScheduleInstallation).not.toHaveBeenCalled();
    });

    it('con vínculo directo apto y origen comercial no apto rechaza y no escribe', async () => {
      const eligible = '44444444-4444-4444-8444-444444444444';
      installationPort.assertCanScheduleInstallation.mockImplementation(async (_m, _t, id) => {
        if (id !== eligible) throw new Error('sin requisitos');
      });
      const manager = managerMock();
      run(manager);

      await expect(
        service.create(
          { ...validCreateInput, expedienteId: eligible, ...origin('CRM', expedienteId) } as never,
          adminActor as any,
          [...permissionsFor(adminActor)],
        ),
      ).rejects.toThrow('sin requisitos');

      expect(
        installationPort.assertCanScheduleInstallation.mock.calls.map((call) => call[2]),
      ).toEqual([eligible, expedienteId]);
      expect(manager.create).not.toHaveBeenCalled();
      expect(manager.save).not.toHaveBeenCalled();
    });

    const otherExpedienteId = '44444444-4444-4444-8444-444444444444';
    it.each([
      ['de origen comercial', 'CRM', undefined, [expedienteId]],
      ['de otra oportunidad', 'CRM', otherExpedienteId, [otherExpedienteId, expedienteId]],
      ['de la misma oportunidad', 'CRM', expedienteId, [expedienteId]],
      ['manual', 'MANUAL', undefined, []],
    ])(
      'ligar una orden existente %s consulta las oportunidades que corresponden',
      async (_label, originContext, requested, checked) => {
        // Solo rechaza la de la orden: la de la petición pasa y la orden llega a ligarse.
        installationPort.assertCanScheduleInstallation.mockImplementation(async (_m, _t, id) => {
          if (id === expedienteId) throw new Error('sin requisitos');
        });
        mockExecutionOrdersService.linkFromSchedulingWithManager.mockResolvedValue({
          id: 'eo-linked',
          status: 'ASSIGNED',
          originContext,
          originRefId: expedienteId.toUpperCase(),
        });
        const manager = managerMock();
        manager.create.mockReturnValue({ id: 'evt-new', type: 'INSTALLATION' });
        manager.save.mockImplementation(async (_entity, value) => value);
        run(manager);

        const result = service.create(
          {
            ...validCreateInput,
            executionOrderId: '88888888-8888-4888-8888-888888888888',
            ...(requested ? { expedienteId: requested } : {}),
          } as never,
          adminActor as any,
          [...permissionsFor(adminActor)],
        );

        if (checked.includes(expedienteId)) await expect(result).rejects.toThrow('sin requisitos');
        else await expect(result).resolves.toMatchObject({ executionOrderId: 'eo-linked' });
        expect(
          installationPort.assertCanScheduleInstallation.mock.calls.map((call) => call[2]),
        ).toEqual(checked);
      },
    );

    const stored = {
      id: 'evt-install',
      tenantId: 'tenant-001',
      type: 'INSTALLATION',
      status: ScheduleEventStatus.SCHEDULED,
      expedienteId,
      assignedUserId: validCreateInput.assignedUserId,
      organizationSiteId: null,
      executionOrderId: null,
    };

    it('ligar la visita a otra oportunidad consulta antes de escribir', async () => {
      const other = '44444444-4444-4444-8444-444444444444';
      const manager = managerMock(stored);
      run(manager);

      await expect(
        service.update(stored.id, { expedienteId: other }, adminActor as any),
      ).rejects.toThrow('sin requisitos');

      expect(installationPort.assertCanScheduleInstallation).toHaveBeenCalledWith(
        manager,
        'tenant-001',
        other,
      );
      expect(manager.update).not.toHaveBeenCalled();
    });

    it.each([
      ['la misma oportunidad', { expedienteId: expedienteId.toUpperCase() }],
      ['sin oportunidad', { expedienteId: null }],
      ['otro dato', { title: 'Otro título' }],
    ])('editar con %s no consulta los requisitos', async (_label, change) => {
      run(managerMock(stored));

      await service.update(stored.id, change, adminActor as any);

      expect(installationPort.assertCanScheduleInstallation).not.toHaveBeenCalled();
    });
  });

  describe('list — ownership rule for TECHNICIAN', () => {
    it('should restrict the query to assigned events of the current technician', async () => {
      const andWhereMock = jest.fn().mockReturnThis();

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            createQueryBuilder: () => ({
              where: jest.fn().mockReturnThis(),
              andWhere: andWhereMock,
              orderBy: jest.fn().mockReturnThis(),
              addOrderBy: jest.fn().mockReturnThis(),
              skip: jest.fn().mockReturnThis(),
              take: jest.fn().mockReturnThis(),
              getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
            }),
          },
        };
        return fn(mockQr as any);
      });

      await service.list({}, technicianActor as any, TECHNICIAN_KEYS);

      expect(andWhereMock).toHaveBeenCalledWith('se.assigned_user_id = :uid', {
        uid: technicianActor.sub,
      });
    });
  });

  describe('list — ownership rule for CONTRACTOR', () => {
    it('should restrict the query to assigned events of the current contractor', async () => {
      const andWhereMock = jest.fn().mockReturnThis();

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            createQueryBuilder: () => ({
              where: jest.fn().mockReturnThis(),
              andWhere: andWhereMock,
              orderBy: jest.fn().mockReturnThis(),
              addOrderBy: jest.fn().mockReturnThis(),
              skip: jest.fn().mockReturnThis(),
              take: jest.fn().mockReturnThis(),
              getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
            }),
          },
        };
        return fn(mockQr as any);
      });

      await service.list({}, contractorActor as any, CONTRACTOR_KEYS);

      expect(andWhereMock).toHaveBeenCalledWith('se.assigned_user_id = :uid', {
        uid: contractorActor.sub,
      });
    });
  });

  describe('ADR-120 ola 8: alcance por permiso, no por categoría (D-1, SR8-08, SR8-09)', () => {
    const listWith = async (actor: object, permissions: readonly string[] | undefined) => {
      const andWhereMock = jest.fn().mockReturnThis();
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({
          manager: {
            createQueryBuilder: () => ({
              where: jest.fn().mockReturnThis(),
              andWhere: andWhereMock,
              orderBy: jest.fn().mockReturnThis(),
              addOrderBy: jest.fn().mockReturnThis(),
              skip: jest.fn().mockReturnThis(),
              take: jest.fn().mockReturnThis(),
              getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
            }),
          },
        } as any),
      );
      await service.list({}, actor as any, permissions);
      return andWhereMock;
    };
    const othersEvent = {
      id: 'evt-020',
      tenantId: 'tenant-001',
      assignedUserId: 'another-tech-999',
      status: ScheduleEventStatus.SCHEDULED,
    };

    it('sin permisos en el request, solo lo asignado (SR8-08)', async () => {
      const andWhereMock = await listWith(adminActor, undefined);
      expect(andWhereMock).toHaveBeenCalledWith('se.assigned_user_id = :uid', {
        uid: adminActor.sub,
      });
    });

    it('un TECHNICIAN con wfm.dispatch.read ve la agenda completa', async () => {
      const andWhereMock = await listWith(technicianActor, [
        ...TECHNICIAN_KEYS,
        AccessPermissionKey.WFM_DISPATCH_READ,
      ]);
      expect(andWhereMock).not.toHaveBeenCalledWith(
        'se.assigned_user_id = :uid',
        expect.anything(),
      );
    });

    it('un ADMIN sin wfm.dispatch.read solo ve lo asignado: decide el permiso', async () => {
      const andWhereMock = await listWith(adminActor, [AccessPermissionKey.WFM_SCHEDULE_READ]);
      expect(andWhereMock).toHaveBeenCalledWith('se.assigned_user_id = :uid', {
        uid: adminActor.sub,
      });
    });

    it('getById ajeno sin permisos en el request → 404 igual que inexistente (SR8-08, CA-9)', async () => {
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({ manager: { findOne: jest.fn().mockResolvedValue(othersEvent) } } as any),
      );
      await expect(service.getById('evt-020', adminActor as any, undefined)).rejects.toThrow(
        new NotFoundException('Evento evt-020 no encontrado'),
      );
    });

    it('transitionStatus de un evento ajeno pasa con wfm.dispatch.manage', async () => {
      const update = jest.fn();
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({ manager: { findOne: jest.fn().mockResolvedValue(othersEvent), update } } as any),
      );
      const result = await service.transitionStatus(
        'evt-020',
        { status: ScheduleEventStatus.IN_PROGRESS } as any,
        technicianActor as any,
        [...TECHNICIAN_KEYS, AccessPermissionKey.WFM_DISPATCH_MANAGE],
      );
      expect(result.status).toBe(ScheduleEventStatus.IN_PROGRESS);
      expect(update).toHaveBeenCalled();
    });

    it('transitionStatus ajeno sin wfm.dispatch.manage → 404 con el cuerpo de un id inexistente (SR8-09)', async () => {
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({
          manager: { findOne: jest.fn().mockResolvedValue(othersEvent), update: jest.fn() },
        } as any),
      );
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({ manager: { findOne: jest.fn().mockResolvedValue(null), update: jest.fn() } } as any),
      );
      const others = await service
        .transitionStatus(
          'evt-020',
          { status: ScheduleEventStatus.IN_PROGRESS } as any,
          technicianActor as any,
          TECHNICIAN_KEYS,
        )
        .catch((error: NotFoundException) => error.getResponse());
      const missing = await service
        .transitionStatus(
          'evt-020',
          { status: ScheduleEventStatus.IN_PROGRESS } as any,
          technicianActor as any,
          TECHNICIAN_KEYS,
        )
        .catch((error: NotFoundException) => error.getResponse());
      expect(others).toEqual(missing);
    });
  });

  describe('list — expediente filter', () => {
    it('should restrict the query to events linked to the requested expediente', async () => {
      const expedienteId = '5acea022-2419-453a-a324-1a762853383f';
      const andWhereMock = jest.fn().mockReturnThis();

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            createQueryBuilder: () => ({
              where: jest.fn().mockReturnThis(),
              andWhere: andWhereMock,
              orderBy: jest.fn().mockReturnThis(),
              addOrderBy: jest.fn().mockReturnThis(),
              skip: jest.fn().mockReturnThis(),
              take: jest.fn().mockReturnThis(),
              getManyAndCount: jest
                .fn()
                .mockResolvedValue([[{ id: 'evt-expediente', expedienteId }], 1]),
            }),
          },
        };
        return fn(mockQr as any);
      });

      const result = await service.list({ expedienteId }, adminActor as any, ADMIN_KEYS);

      expect(andWhereMock).toHaveBeenCalledWith('se.expediente_id = :expedienteId', {
        expedienteId,
      });
      expect(result.data).toEqual([{ id: 'evt-expediente', expedienteId }]);
      expect(result.meta.total).toBe(1);
      expect(result.meta.mode).toBe('page');
    });
  });

  describe('list — subscriber filter', () => {
    it('matches subscriber or CRM expediente and excludes ticket-origin events', async () => {
      const subscriberId = '550e8400-e29b-41d4-a716-446655440011';
      const expedienteId = '550e8400-e29b-41d4-a716-446655440012';
      mockCrmSubscriberReadPort.findExpedienteId.mockResolvedValue(expedienteId);
      const andWhereMock = jest.fn().mockReturnThis();

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            createQueryBuilder: () => ({
              where: jest.fn().mockReturnThis(),
              andWhere: andWhereMock,
              orderBy: jest.fn().mockReturnThis(),
              addOrderBy: jest.fn().mockReturnThis(),
              skip: jest.fn().mockReturnThis(),
              take: jest.fn().mockReturnThis(),
              getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
            }),
          },
        };
        return fn(mockQr as any);
      });

      await service.list({ subscriberId } as never, adminActor as any, ADMIN_KEYS);

      expect(mockCrmSubscriberReadPort.findExpedienteId).toHaveBeenCalledWith(
        adminActor.tenantId,
        adminActor.schemaName,
        subscriberId,
      );
      expect(andWhereMock).toHaveBeenCalledWith(
        '(se.subscriber_id = :subscriberId OR se.expediente_id = :subscriberExpedienteId)',
        { subscriberId, subscriberExpedienteId: expedienteId },
      );
      expect(andWhereMock).toHaveBeenCalledWith('se.ticket_id IS NULL');
    });
  });

  describe('list — overlap range filters', () => {
    it('should include events that overlap the requested window when from and to are provided', async () => {
      const from = '2026-06-01T08:00:00Z';
      const to = '2026-06-01T18:00:00Z';
      const andWhereMock = jest.fn().mockReturnThis();

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            createQueryBuilder: () => ({
              where: jest.fn().mockReturnThis(),
              andWhere: andWhereMock,
              orderBy: jest.fn().mockReturnThis(),
              addOrderBy: jest.fn().mockReturnThis(),
              skip: jest.fn().mockReturnThis(),
              take: jest.fn().mockReturnThis(),
              getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
            }),
          },
        };
        return fn(mockQr as any);
      });

      await service.list({ from, to }, adminActor as any, ADMIN_KEYS);

      expect(andWhereMock).toHaveBeenCalledWith(
        'se.scheduled_start_at < :to AND se.scheduled_end_at > :from',
        { from, to },
      );
    });

    it('should keep overlapping events that started before the lower bound', async () => {
      const from = '2026-06-01T08:00:00Z';
      const andWhereMock = jest.fn().mockReturnThis();

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            createQueryBuilder: () => ({
              where: jest.fn().mockReturnThis(),
              andWhere: andWhereMock,
              orderBy: jest.fn().mockReturnThis(),
              addOrderBy: jest.fn().mockReturnThis(),
              skip: jest.fn().mockReturnThis(),
              take: jest.fn().mockReturnThis(),
              getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
            }),
          },
        };
        return fn(mockQr as any);
      });

      await service.list({ from }, adminActor as any, ADMIN_KEYS);

      expect(andWhereMock).toHaveBeenCalledWith('se.scheduled_end_at > :from', { from });
    });
  });

  describe('transitionStatus — ownership rule for TECHNICIAN', () => {
    it('should throw NotFoundException (not 403) when TECHNICIAN transitions event of another user', async () => {
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            findOne: jest.fn().mockResolvedValue({
              id: 'evt-009',
              tenantId: 'tenant-001',
              assignedUserId: 'another-tech-999',
              status: ScheduleEventStatus.SCHEDULED,
            }),
            update: jest.fn(),
          },
        };
        return fn(mockQr as any);
      });

      await expect(
        service.transitionStatus(
          'evt-009',
          { status: ScheduleEventStatus.IN_PROGRESS } as any,
          technicianActor as any,
          TECHNICIAN_KEYS,
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('getById — ownership rule for TECHNICIAN', () => {
    it('should throw NotFoundException (not 403) when TECHNICIAN requests event of another user', async () => {
      const eventBelongingToOther = {
        id: 'evt-003',
        tenantId: 'tenant-001',
        assignedUserId: 'another-tech-999',
        status: ScheduleEventStatus.SCHEDULED,
      };

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            findOne: jest.fn().mockResolvedValue(eventBelongingToOther),
          },
        };
        return fn(mockQr as any);
      });

      await expect(
        service.getById('evt-003', technicianActor as any, TECHNICIAN_KEYS),
      ).rejects.toThrow(NotFoundException);
    });

    it('should return the event when TECHNICIAN requests their own event', async () => {
      const ownEvent = {
        id: 'evt-004',
        tenantId: 'tenant-001',
        assignedUserId: technicianActor.sub,
        status: ScheduleEventStatus.SCHEDULED,
      };

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: { findOne: jest.fn().mockResolvedValue(ownEvent) },
        };
        return fn(mockQr as any);
      });

      const result = await service.getById('evt-004', technicianActor as any, TECHNICIAN_KEYS);
      expect(result.id).toBe('evt-004');
    });
  });

  describe('getById — ownership rule for CONTRACTOR', () => {
    it('should throw NotFoundException (not 403) when CONTRACTOR requests event of another user', async () => {
      const eventBelongingToOther = {
        id: 'evt-005',
        tenantId: 'tenant-001',
        assignedUserId: 'another-contractor-999',
        status: ScheduleEventStatus.SCHEDULED,
      };

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            findOne: jest.fn().mockResolvedValue(eventBelongingToOther),
          },
        };
        return fn(mockQr as any);
      });

      await expect(
        service.getById('evt-005', contractorActor as any, CONTRACTOR_KEYS),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('moveToPending', () => {
    const baseEvent = {
      id: 'evt-200',
      tenantId: 'tenant-001',
      workOrderId: 'wo-200',
      executionOrderId: 'eo-200',
      status: ScheduleEventStatus.SCHEDULED,
      scheduledStartAt: new Date('2026-06-02T14:00:00Z'),
      scheduledEndAt: new Date('2026-06-02T15:00:00Z'),
      address: 'Dirección sintética corregida',
      latitude: '4.6',
      longitude: null,
    };
    const baseVisitRequest = {
      id: 'vr-200',
      tenantId: 'tenant-001',
      status: VisitRequestStatus.SCHEDULED,
      scheduleEventId: 'evt-200',
      workOrderId: 'wo-200',
      executionOrderId: 'eo-200',
      retryCount: 0,
      scheduledByUserId: 'admin-previous',
      scheduledAt: new Date('2026-06-01T08:00:00Z'),
    };

    it('REPROGRAM: retira el evento de la agenda, conserva su vínculo y no cancela OT ni EO (ADR-076 D7)', async () => {
      const updateMock = jest.fn().mockResolvedValue({ affected: 1 });
      const softDeleteMock = jest.fn().mockResolvedValue({ affected: 1 });
      const findOneMock = jest
        .fn()
        .mockResolvedValueOnce({ ...baseEvent })
        .mockResolvedValueOnce({ ...baseVisitRequest });

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            findOne: findOneMock,
            update: updateMock,
            softDelete: softDeleteMock,
            query: jest.fn(),
          },
        };
        return fn(mockQr as any);
      });

      const result = await service.moveToPending(
        'evt-200',
        { intent: 'REPROGRAM' },
        adminActor as any,
      );

      expect(findOneMock.mock.calls[0][1]).toMatchObject({ lock: { mode: 'pessimistic_write' } });
      // La orden solo se comprueba: sigue abierta y sin cambios.
      expect(mockExecutionOrdersService.rescheduleFromSchedulingWithManager).toHaveBeenCalledWith(
        expect.anything(),
        'tenant-001',
        expect.objectContaining({
          executionOrderId: 'eo-200',
          scheduleEventId: 'evt-200',
          checkOnly: true,
        }),
        adminActor,
      );
      expect(mockExecutionOrdersService.cancelFromSchedulingWithManager).not.toHaveBeenCalled();
      expect(updateMock).toHaveBeenCalledTimes(2);
      // Evento: SCHEDULED y fuera de la agenda (borrado lógico)
      expect(softDeleteMock).toHaveBeenCalledWith(expect.any(Function), {
        id: 'evt-200',
        tenantId: 'tenant-001',
      });
      expect(updateMock).toHaveBeenNthCalledWith(
        1,
        expect.any(Function),
        { id: 'evt-200', tenantId: 'tenant-001' },
        expect.objectContaining({ status: ScheduleEventStatus.SCHEDULED }),
      );
      // VisitRequest: READY_TO_SCHEDULE, conserva evento, OT y EO
      expect(updateMock).toHaveBeenNthCalledWith(
        2,
        expect.any(Function),
        { id: 'vr-200', tenantId: 'tenant-001' },
        expect.objectContaining({
          status: VisitRequestStatus.READY_TO_SCHEDULE,
          workOrderId: 'wo-200',
          executionOrderId: 'eo-200',
          scheduledByUserId: null,
          scheduledAt: null,
          address: 'Dirección sintética corregida',
          latitude: 4.6,
          longitude: null,
        }),
      );
      expect(updateMock.mock.calls[1][2]).not.toHaveProperty('scheduleEventId');
      expect(result).toEqual(
        expect.objectContaining({
          id: 'vr-200',
          status: VisitRequestStatus.READY_TO_SCHEDULE,
          scheduleEventId: 'evt-200',
          workOrderId: 'wo-200',
        }),
      );
    });

    it('FAILED_ATTEMPT CUSTOMER: evento → NO_SHOW, VisitRequest → REQUIRES_RESCHEDULE, retryCount++', async () => {
      const updateMock = jest.fn().mockResolvedValue({ affected: 1 });
      const softDeleteMock = jest.fn().mockResolvedValue({ affected: 1 });
      const queryMock = jest.fn().mockResolvedValue([]);

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            findOne: jest
              .fn()
              .mockResolvedValueOnce({ ...baseEvent })
              .mockResolvedValueOnce({ ...baseVisitRequest }),
            update: updateMock,
            softDelete: softDeleteMock,
            query: queryMock,
          },
        };
        return fn(mockQr as any);
      });

      const result = await service.moveToPending(
        'evt-200',
        { intent: 'FAILED_ATTEMPT', failureCause: 'CUSTOMER', failureReason: 'Cliente ausente' },
        adminActor as any,
      );

      // Evento → NO_SHOW + soft-delete
      expect(updateMock).toHaveBeenCalledWith(
        expect.any(Function),
        { id: 'evt-200', tenantId: 'tenant-001' },
        expect.objectContaining({ status: ScheduleEventStatus.NO_SHOW }),
      );
      expect(softDeleteMock).toHaveBeenCalled();

      // WorkOrder → CANCELLED
      expect(updateMock).toHaveBeenCalledWith(
        expect.any(Function),
        {
          id: 'wo-200',
          tenantId: 'tenant-001',
          status: Not(In([WorkOrderStatus.DONE, WorkOrderStatus.CANCELLED])),
        },
        expect.objectContaining({
          status: WorkOrderStatus.CANCELLED,
          scheduledEventId: null,
        }),
      );

      // ExecutionOrder → cancelada via port
      expect(mockExecutionOrdersService.cancelFromSchedulingWithManager).toHaveBeenCalledWith(
        expect.anything(),
        'tenant-001',
        'eo-200',
        'evt-200',
        expect.stringContaining('Cliente ausente'),
        adminActor,
      );

      // VisitRequest → REQUIRES_RESCHEDULE
      expect(updateMock).toHaveBeenCalledWith(
        expect.any(Function),
        { id: 'vr-200', tenantId: 'tenant-001' },
        expect.objectContaining({
          status: VisitRequestStatus.REQUIRES_RESCHEDULE,
          scheduleEventId: null,
          workOrderId: null,
          executionOrderId: null,
        }),
      );

      // retry_count incrementado via SQL nativo
      expect(queryMock).toHaveBeenCalledWith(
        expect.stringContaining('retry_count = retry_count + 1'),
        ['vr-200', 'tenant-001'],
      );

      expect(result.status).toBe(VisitRequestStatus.REQUIRES_RESCHEDULE);
    });

    it('FAILED_ATTEMPT OPERATIONAL: evento → CANCELLED, VisitRequest → REQUIRES_RESCHEDULE, NO incrementa retryCount', async () => {
      const updateMock = jest.fn().mockResolvedValue({ affected: 1 });
      const softDeleteMock = jest.fn().mockResolvedValue({ affected: 1 });
      const queryMock = jest.fn().mockResolvedValue([]);

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            findOne: jest
              .fn()
              .mockResolvedValueOnce({ ...baseEvent })
              .mockResolvedValueOnce({ ...baseVisitRequest }),
            update: updateMock,
            softDelete: softDeleteMock,
            query: queryMock,
          },
        };
        return fn(mockQr as any);
      });

      const result = await service.moveToPending(
        'evt-200',
        {
          intent: 'FAILED_ATTEMPT',
          failureCause: 'OPERATIONAL',
          failureReason: 'Falla de vehiculo',
        },
        adminActor as any,
      );

      // Evento → CANCELLED
      expect(updateMock).toHaveBeenCalledWith(
        expect.any(Function),
        { id: 'evt-200', tenantId: 'tenant-001' },
        expect.objectContaining({ status: ScheduleEventStatus.CANCELLED }),
      );

      // VisitRequest → REQUIRES_RESCHEDULE
      expect(updateMock).toHaveBeenCalledWith(
        expect.any(Function),
        { id: 'vr-200', tenantId: 'tenant-001' },
        expect.objectContaining({ status: VisitRequestStatus.REQUIRES_RESCHEDULE }),
      );

      // retry_count NO se incrementa (causa operacional)
      expect(queryMock).not.toHaveBeenCalled();

      expect(result.status).toBe(VisitRequestStatus.REQUIRES_RESCHEDULE);
    });

    it('should throw when FAILED_ATTEMPT without failureCause', async () => {
      await expect(
        service.moveToPending('evt-200', { intent: 'FAILED_ATTEMPT' } as any, adminActor as any),
      ).rejects.toThrow('Para un intento fallido es obligatorio indicar la causa');
    });

    it('should reject events that are already in execution', async () => {
      const existingEvent = {
        id: 'evt-201',
        tenantId: 'tenant-001',
        status: ScheduleEventStatus.IN_PROGRESS,
      };

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            findOne: jest.fn().mockResolvedValue(existingEvent),
          },
        };
        return fn(mockQr as any);
      });

      await expect(
        service.moveToPending('evt-201', { intent: 'REPROGRAM' }, adminActor as any),
      ).rejects.toThrow('El evento esta en estado IN_PROGRESS y no puede devolverse a pendiente');
    });
  });

  describe('cancel', () => {
    it('should cancel event, work order, execution order, and set visit request to READY_TO_SCHEDULE', async () => {
      const existingEvent = {
        id: 'evt-cancel',
        tenantId: 'tenant-001',
        workOrderId: 'wo-cancel',
        executionOrderId: 'eo-cancel',
        status: ScheduleEventStatus.SCHEDULED,
      };
      const linkedVisitRequest = {
        id: 'vr-cancel',
        tenantId: 'tenant-001',
        status: VisitRequestStatus.SCHEDULED,
        scheduleEventId: 'evt-cancel',
        workOrderId: 'wo-cancel',
        executionOrderId: 'eo-cancel',
        scheduledByUserId: 'admin-previous',
        scheduledAt: new Date('2026-06-01T08:00:00Z'),
      };

      const updateMock = jest.fn().mockResolvedValue({ affected: 1 });
      const softDeleteMock = jest.fn().mockResolvedValue({ affected: 1 });

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            findOne: jest
              .fn()
              .mockResolvedValueOnce(existingEvent)
              .mockResolvedValueOnce(linkedVisitRequest),
            update: updateMock,
            softDelete: softDeleteMock,
          },
        };
        return fn(mockQr as any);
      });

      await service.cancel('evt-cancel', adminActor as any);

      // WorkOrder → CANCELLED
      expect(updateMock).toHaveBeenCalledWith(
        expect.any(Function),
        {
          id: 'wo-cancel',
          tenantId: 'tenant-001',
          status: Not(In([WorkOrderStatus.DONE, WorkOrderStatus.CANCELLED])),
        },
        expect.objectContaining({
          status: WorkOrderStatus.CANCELLED,
          scheduledEventId: null,
        }),
      );

      // ExecutionOrder → cancelada via port
      expect(mockExecutionOrdersService.cancelFromSchedulingWithManager).toHaveBeenCalledWith(
        expect.anything(),
        'tenant-001',
        'eo-cancel',
        'evt-cancel',
        'Cancelado desde agenda',
        adminActor,
        { rejectInExecution: true },
      );

      // Evento → CANCELLED + soft-delete
      expect(updateMock).toHaveBeenCalledWith(
        expect.any(Function),
        { id: 'evt-cancel', tenantId: 'tenant-001' },
        expect.objectContaining({ status: ScheduleEventStatus.CANCELLED }),
      );
      expect(softDeleteMock).toHaveBeenCalled();

      // B-08: la baja queda auditada como DELETE, en la misma transacción
      expect(mockAuditService.logWithin).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'DELETE',
          entityType: 'ScheduleEvent',
          entityId: 'evt-cancel',
          userId: adminActor.sub,
          newValue: null,
        }),
        expect.anything(),
      );

      // VisitRequest → READY_TO_SCHEDULE
      expect(updateMock).toHaveBeenCalledWith(
        expect.any(Function),
        { id: 'vr-cancel', tenantId: 'tenant-001' },
        expect.objectContaining({
          status: VisitRequestStatus.READY_TO_SCHEDULE,
          scheduleEventId: null,
        }),
      );
    });

    it('should reject cancellation of terminal events', async () => {
      const terminalEvent = {
        id: 'evt-term',
        tenantId: 'tenant-001',
        status: ScheduleEventStatus.COMPLETED,
      };

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            findOne: jest.fn().mockResolvedValue(terminalEvent),
          },
        };
        return fn(mockQr as any);
      });

      await expect(service.cancel('evt-term', adminActor as any)).rejects.toThrow(
        'La visita ya está cerrada y no se puede cancelar.',
      );
    });

    it('rechaza cancelar una visita vencida y remite a «Visitas sin realizar» (ADR-077 D7)', async () => {
      const updateMock = jest.fn();
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({
          manager: {
            findOne: jest.fn().mockResolvedValue({
              id: 'evt-exp',
              tenantId: 'tenant-001',
              status: ScheduleEventStatus.EXPIRED,
            }),
            update: updateMock,
          },
        } as any),
      );

      await expect(service.cancel('evt-exp', adminActor as any)).rejects.toMatchObject({
        status: 409,
        response: {
          code: 'SCHEDULE_EVENT_EXPIRED',
          message: expect.stringContaining('«Visitas sin realizar»'),
        },
      });
      expect(updateMock).not.toHaveBeenCalled();
    });

    it('should cancel event without linked visit request gracefully', async () => {
      const existingEvent = {
        id: 'evt-no-vr',
        tenantId: 'tenant-001',
        workOrderId: null,
        executionOrderId: null,
        status: ScheduleEventStatus.SCHEDULED,
      };

      const updateMock = jest.fn().mockResolvedValue({ affected: 1 });
      const softDeleteMock = jest.fn().mockResolvedValue({ affected: 1 });

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            findOne: jest.fn().mockResolvedValueOnce(existingEvent).mockResolvedValueOnce(null), // No VisitRequest
            update: updateMock,
            softDelete: softDeleteMock,
          },
        };
        return fn(mockQr as any);
      });

      await service.cancel('evt-no-vr', adminActor as any);

      // Evento cancelado normalmente
      expect(softDeleteMock).toHaveBeenCalled();
    });
  });

  /**
   * QA-red — Remediación auditoría MOD09 (B2 / A3).
   * Se espera RED hasta que AI-SR-FULL extienda review/Reprogramar sobre EXPIRED
   * y persista notes del coordinador.
   */
  describe('reviewNonRealizationCause — remediación B2/A3', () => {
    const expiredEvent = {
      id: 'evt-expired-001',
      tenantId: 'tenant-001',
      status: ScheduleEventStatus.EXPIRED,
      reviewedCauseId: null,
      nonRealizationCauseId: null,
      evidenceSubmitted: false,
    };

    const stuckVisitRequest = {
      id: 'vr-stuck-scheduled',
      tenantId: 'tenant-001',
      status: VisitRequestStatus.SCHEDULED,
      scheduleEventId: 'evt-expired-001',
      retryCount: 1,
      slaPausedAt: null,
    };

    const customerCause = {
      id: '11111111-1111-4111-8111-111111111111',
      tenantId: 'tenant-001',
      category: 'CUSTOMER',
      label: 'Cliente ausente',
      requiresEvidence: false,
      pausesSla: true,
      closesWork: false,
    };

    it('sin decision sobre EXPIRED responde 400 accionable (B2 / D7)', async () => {
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const findOne = jest
          .fn()
          .mockResolvedValueOnce(expiredEvent)
          .mockResolvedValueOnce(customerCause);

        return fn({
          manager: {
            findOne,
            update: jest.fn(),
            query: jest.fn().mockResolvedValue([]),
          },
        } as never);
      });

      await expect(
        service.reviewNonRealizationCause(
          'evt-expired-001',
          { nonRealizationCauseId: customerCause.id, notes: null },
          adminActor as never,
        ),
      ).rejects.toThrow(/decision.*(RESCHEDULE|CLOSE_CASE)/i);
    });

    it('Reprogramar vía review (decision RESCHEDULE) sobre EXPIRED deja VR en REQUIRES_RESCHEDULE (B2)', async () => {
      const updateMock = jest.fn().mockResolvedValue({ affected: 1 });

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const findOne = jest
          .fn()
          .mockResolvedValueOnce(expiredEvent)
          .mockResolvedValueOnce(customerCause)
          .mockResolvedValue(stuckVisitRequest);

        return fn({
          manager: {
            findOne,
            update: updateMock,
            query: jest.fn().mockResolvedValue([]),
          },
        } as never);
      });

      await service.reviewNonRealizationCause(
        'evt-expired-001',
        {
          nonRealizationCauseId: customerCause.id,
          notes: null,
          decision: 'RESCHEDULE',
        },
        adminActor as never,
      );

      // Evento permanece terminal EXPIRED; la VR deja de estar "agendada viva"
      expect(updateMock).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'vr-stuck-scheduled', tenantId: 'tenant-001' },
        expect.objectContaining({
          status: VisitRequestStatus.REQUIRES_RESCHEDULE,
          scheduleEventId: null,
        }),
      );
    });

    it('CLOSE_CASE sobre EXPIRED deja VisitRequest CANCELLED (B2)', async () => {
      const updateMock = jest.fn().mockResolvedValue({ affected: 1 });

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const findOne = jest
          .fn()
          .mockResolvedValueOnce(expiredEvent)
          .mockResolvedValueOnce(customerCause)
          .mockResolvedValue(stuckVisitRequest);

        return fn({
          manager: {
            findOne,
            update: updateMock,
            query: jest.fn().mockResolvedValue([]),
          },
        } as never);
      });

      await service.reviewNonRealizationCause(
        'evt-expired-001',
        {
          nonRealizationCauseId: customerCause.id,
          notes: 'Caso cerrado',
          decision: 'CLOSE_CASE',
        },
        adminActor as never,
      );

      expect(updateMock).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'vr-stuck-scheduled', tenantId: 'tenant-001' },
        expect.objectContaining({
          status: VisitRequestStatus.CANCELLED,
          scheduleEventId: null,
        }),
      );
    });

    it('persiste notes del coordinador en la revisión del evento (A3)', async () => {
      const updateMock = jest.fn().mockResolvedValue({ affected: 1 });
      const coordinatorNotes = 'Confirmado por el cliente vía telefónica.';

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const findOne = jest
          .fn()
          .mockResolvedValueOnce({
            ...expiredEvent,
            status: ScheduleEventStatus.NO_SHOW,
          })
          .mockResolvedValueOnce(customerCause)
          .mockResolvedValue(stuckVisitRequest);

        return fn({
          manager: {
            findOne,
            update: updateMock,
            query: jest.fn().mockResolvedValue([]),
          },
        } as never);
      });

      await service.reviewNonRealizationCause(
        'evt-expired-001',
        { nonRealizationCauseId: customerCause.id, notes: coordinatorNotes },
        adminActor as never,
      );

      const eventUpdateCall = updateMock.mock.calls.find((call) => {
        const criteria = call[1] as { id?: string } | undefined;
        return criteria?.id === 'evt-expired-001';
      });

      expect(eventUpdateCall).toBeDefined();
      const payload = eventUpdateCall?.[2] as Record<string, unknown>;
      // Contrato A3: las notes del DTO no se validan-y-tiran; deben persistirse
      // (columna acordada: reviewNotes — SR-FULL puede alinear nombre en migración).
      expect(payload).toEqual(
        expect.objectContaining({
          reviewedCauseId: customerCause.id,
          reviewNotes: coordinatorNotes,
        }),
      );
    });

    it('CA-14: al cancelar la OT por decisión, el motivo lleva la causa reclasificada (no el literal fijo)', async () => {
      const cause = { ...customerCause, code: 'CLI-AUSENTE', label: 'Cliente ausente' };
      const eventWithEO = { ...expiredEvent, executionOrderId: 'eo-001' };
      const vrWithEO = { ...stuckVisitRequest, executionOrderId: 'eo-001' };

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const findOne = jest
          .fn()
          .mockResolvedValueOnce(eventWithEO)
          .mockResolvedValueOnce(cause)
          .mockResolvedValue(vrWithEO);

        return fn({
          manager: {
            findOne,
            update: jest.fn().mockResolvedValue({ affected: 1 }),
            query: jest.fn().mockResolvedValue([]),
          },
        } as never);
      });

      await service.reviewNonRealizationCause(
        'evt-expired-001',
        { nonRealizationCauseId: cause.id, notes: null, decision: 'CLOSE_CASE' },
        adminActor as never,
      );

      expect(mockExecutionOrdersService.cancelFromSchedulingWithManager).toHaveBeenCalledWith(
        expect.anything(),
        'tenant-001',
        'eo-001',
        'evt-expired-001',
        expect.stringContaining('[CLI-AUSENTE]'),
        adminActor,
        { acceptAlreadyUnperformed: true },
      );
      const reason = String(
        mockExecutionOrdersService.cancelFromSchedulingWithManager.mock.calls[0]?.[4] ?? '',
      );
      expect(reason).toContain('Cliente ausente');
    });
  });
});
