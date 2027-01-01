import { UpdateVisitRequestContextDto } from '../dto/update-visit-request-context.dto';
import { plainToInstance } from 'class-transformer';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { UsersService } from '../../users/users.service';
import { WfmTenantSettingsReadPort } from '../ports/wfm-tenant-settings-read.port';
import { VisitRequestsService } from './visit-requests.service';
import { ScheduleConflictService } from './schedule-conflict.service';
import { OperatingWindowResolverService } from './operating-window-resolver.service';
import { WorkOrdersService } from './work-orders.service';
import { CrmExpedienteDisplayNameReadPort } from '../../crm/ports/crm-expediente-display-name-read.port';
import { AuditService } from '../../audit/audit.service';
import { EffectivePermissionScopePort } from '../../access-control/ports/effective-permission-scope.port';
import { OrganizationSiteReadPort } from '../../organization/ports/organization-site-read.port';
import { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import { EXECUTION_ORDER_SCHEDULING_PORT } from '../../tasks/ports/execution-order-scheduling.port';
import {
  AccessPermissionKey,
  PlatformRole,
  UserRole,
  VisitRequestStatus,
  WorkOrderPriority,
  WorkOrderSourceContext,
  WfmWorkType,
} from '@iwana/shared';
import { VISIT_REQUEST_MISSING_FILTER_VALUE } from '../dto';
import { categoryKeys } from '../../access-control/tests/category-keys';
import { CrmInstallationSchedulingReadPort } from '../../crm/ports/crm-installation-scheduling-read.port';

/** Permisos efectivos de la plantilla del rol del actor (ADR-120 ola 8). */
const permsOf = (actor: { role?: string }): string[] => [...categoryKeys(actor.role as UserRole)];

const mockRunInTenantSchema = jest.fn();
const mockTenantContextGetOrThrow = jest.fn();

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db') as Record<string, unknown>;
  return {
    ...actual,
    runInTenantSchema: (...args: Parameters<typeof mockRunInTenantSchema>) =>
      mockRunInTenantSchema(...args),
    TenantContext: {
      getOrThrow: () => mockTenantContextGetOrThrow(),
    },
  };
});

const TENANT_CONTEXT = {
  tenantId: 'tenant-001',
  schemaName: 'tenant_test',
};

function buildManager(overrides: Record<string, jest.Mock> = {}) {
  return {
    findOne: jest.fn(),
    createQueryBuilder: jest.fn(),
    query: jest.fn().mockResolvedValue([]),
    create: jest.fn().mockImplementation((_entity, data) => data),
    save: jest.fn().mockImplementation(async (_entity, entity) => ({
      id: 'vr-generated',
      status: VisitRequestStatus.NEEDS_CONTEXT,
      ...entity,
    })),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    ...overrides,
  };
}

function buildRawQueryBuilder(rawRows: Array<Record<string, unknown>>) {
  return {
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    groupBy: jest.fn().mockReturnThis(),
    addGroupBy: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    getRawMany: jest.fn().mockResolvedValue(rawRows),
  };
}

function buildEntityQueryBuilder(items: unknown[], total: number) {
  return {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn().mockResolvedValue([items, total]),
  };
}

/** Cuenta cuántas conexiones hay abiertas a la vez entre todo lo que envuelve `withConnection`. */
function trackConnections() {
  let open = 0;
  const tracker = {
    max: 0,
    withConnection: async <T>(work: () => Promise<T>): Promise<T> => {
      open += 1;
      tracker.max = Math.max(tracker.max, open);
      try {
        return await work();
      } finally {
        open -= 1;
      }
    },
  };
  return tracker;
}

describe('VisitRequestsService', () => {
  let service: VisitRequestsService;
  let workOrdersService: { createWithinManager: jest.Mock };
  let expedienteService: {
    findDisplayNamesByIds: jest.Mock;
    findDisplayNameByShortCode: jest.Mock;
  };
  let tenantService: { getTimezone: jest.Mock };
  let operatingWindowResolver: { resolveWithManager: jest.Mock };
  let usersService: { findAll: jest.Mock; findAccountStateWithManager: jest.Mock };
  let executionOrdersService: {
    createFromSchedulingWithManager: jest.Mock;
    taskReferenceExistsWithManager: jest.Mock;
  };
  let crmSubscriberReadPort: { findExpedienteId: jest.Mock };
  let auditService: { logWithin: jest.Mock };
  const installationPort = { assertCanScheduleInstallation: jest.fn() };
  let sitePermissionScope: { evaluateSite: jest.Mock };
  let organizationSiteReadPort: { findReferenceById: jest.Mock };

  beforeEach(async () => {
    jest.useFakeTimers({ advanceTimers: true });
    jest.setSystemTime(new Date('2026-06-01T08:00:00Z'));

    mockRunInTenantSchema.mockReset();
    installationPort.assertCanScheduleInstallation.mockReset().mockResolvedValue(undefined);
    mockTenantContextGetOrThrow.mockReset();
    mockTenantContextGetOrThrow.mockReturnValue(TENANT_CONTEXT);

    workOrdersService = {
      createWithinManager: jest.fn(),
    };

    expedienteService = {
      findDisplayNamesByIds: jest.fn().mockResolvedValue(new Map()),
      findDisplayNameByShortCode: jest.fn().mockResolvedValue(null),
    };

    tenantService = {
      getTimezone: jest.fn().mockResolvedValue('America/Bogota'),
    };

    operatingWindowResolver = {
      resolveWithManager: jest.fn().mockResolvedValue({
        status: 'OPEN',
        source: 'COMPANY_HOURS',
        startTime: '07:00',
        endTime: '18:00',
        reason: null,
      }),
    };

    usersService = {
      findAll: jest.fn().mockResolvedValue({
        data: [
          buildUserResponse({ id: '550e8400-e29b-41d4-a716-446655440000' }),
          buildUserResponse({ id: '550e8400-e29b-41d4-a716-446655440010' }),
        ],
        meta: {
          nextCursor: null,
          total: 2,
        },
      }),
      findAccountStateWithManager: jest
        .fn()
        .mockResolvedValue({ status: 'ACTIVE', role: UserRole.TECHNICIAN, deletedAt: null }),
    };

    executionOrdersService = {
      createFromSchedulingWithManager: jest.fn(),
      taskReferenceExistsWithManager: jest.fn().mockResolvedValue(true),
    };
    crmSubscriberReadPort = {
      findExpedienteId: jest.fn().mockResolvedValue(null),
    };
    auditService = { logWithin: jest.fn().mockResolvedValue(undefined) };
    sitePermissionScope = { evaluateSite: jest.fn().mockResolvedValue('OUT_OF_SCOPE') };
    organizationSiteReadPort = {
      findReferenceById: jest.fn().mockResolvedValue({ id: 'site', isActive: true }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        VisitRequestsService,
        {
          provide: CrmInstallationSchedulingReadPort,
          useValue: installationPort,
        },
        { provide: DataSource, useValue: {} },
        { provide: WfmTenantSettingsReadPort, useValue: tenantService },
        { provide: OperatingWindowResolverService, useValue: operatingWindowResolver },
        { provide: ScheduleConflictService, useValue: { hasConflictWithManager: jest.fn() } },
        { provide: WorkOrdersService, useValue: workOrdersService },
        { provide: CrmExpedienteDisplayNameReadPort, useValue: expedienteService },
        { provide: UsersService, useValue: usersService },
        { provide: AuditService, useValue: auditService },
        { provide: EffectivePermissionScopePort, useValue: sitePermissionScope },
        { provide: OrganizationSiteReadPort, useValue: organizationSiteReadPort },
        { provide: CrmSubscriberReadPort, useValue: crmSubscriberReadPort },
        { provide: EXECUTION_ORDER_SCHEDULING_PORT, useValue: executionOrdersService },
      ],
    }).compile();

    service = module.get<VisitRequestsService>(VisitRequestsService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function buildUserResponse(overrides: Record<string, unknown> = {}) {
    return {
      id: 'user-001',
      email: 'operativo@test.com',
      firstName: 'Olga',
      lastName: 'Operativa',
      role: UserRole.TECHNICIAN,
      status: 'ACTIVE',
      tenantId: TENANT_CONTEXT.tenantId,
      mfaEnabled: false,
      mfaRequired: false,
      isOperationalResource: true,
      emailVerified: true,
      passwordResetRequired: false,
      lastLoginAt: null,
      createdAt: new Date('2026-06-01T00:00:00.000Z'),
      updatedAt: new Date('2026-06-01T00:00:00.000Z'),
      deletedAt: null,
      jobTitle: 'Técnica de campo',
      phone: null,
      documentType: null,
      avatarUrl: null,
      documentNumber: null,
      ...overrides,
    };
  }

  it('restringe a SALES para crear solicitudes no originadas en CRM', async () => {
    await expect(
      service.createVisitRequest(
        {
          originContext: WorkOrderSourceContext.ASSURANCE,
          workType: WfmWorkType.SUPPORT,
          title: 'Visita Assurance',
          priority: WorkOrderPriority.NORMAL,
        },
        {
          sub: 'sales-001',
          role: UserRole.SALES,
        } as never,
        permsOf({
          sub: 'sales-001',
          role: UserRole.SALES,
        } as never),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('creates a task-originated visit request without opening a second intake model', async () => {
    const duplicateQb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(null),
    };
    const manager = buildManager({
      createQueryBuilder: jest.fn().mockReturnValue(duplicateQb),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    const actor = {
      sub: 'admin-001',
      role: UserRole.ADMIN,
    } as never;

    const result = await service.createVisitRequest(
      {
        originContext: WorkOrderSourceContext.TASKS,
        originRef: 'task-001',
        originLabel: 'Tarea OT-001',
        workType: WfmWorkType.TECHNICAL_VISIT,
        title: 'Visita derivada de tarea',
        municipality: 'Bogotá',
        address: 'Cra 1 # 2-3',
        priority: WorkOrderPriority.NORMAL,
      },
      actor,
      permsOf(actor),
    );

    expect(result.originContext).toBe(WorkOrderSourceContext.TASKS);
    expect(result.originRef).toBe('task-001');
  });

  it('creates an execution order when a visit request is scheduled', async () => {
    const visitRequest = {
      id: 'vr-001',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.READY_TO_SCHEDULE,
      originContext: WorkOrderSourceContext.TASKS,
      originRef: 'task-001',
      originLabel: 'Tarea task-001',
      workType: WfmWorkType.TECHNICAL_VISIT,
      priority: WorkOrderPriority.NORMAL,
      title: 'Visita derivada',
      description: 'Atender novedad',
      organizationSiteId: null,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
      sector: 'Centro',
      latitude: null,
      longitude: null,
      expedienteId: null,
      subscriberId: null,
      ticketId: null,
      contractId: null,
      scheduleEventId: null,
      workOrderId: null,
      executionOrderId: null,
    };

    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
      save: jest
        .fn()
        .mockImplementationOnce(async (_entity, entity) => ({ id: 'se-001', ...entity }))
        .mockImplementationOnce(async (_entity, entity) => entity),
    });

    executionOrdersService.createFromSchedulingWithManager.mockResolvedValue({
      id: 'eo-001',
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    const result = await service.scheduleVisitRequest(
      'vr-001',
      {
        assignedUserId: '550e8400-e29b-41d4-a716-446655440000',
        scheduledStartAt: '2026-06-24T14:00:00.000Z',
        scheduledEndAt: '2026-06-24T16:00:00.000Z',
        createWorkOrder: false,
      },
      {
        sub: 'support-001',
        role: UserRole.SUPPORT,
      } as never,
      permsOf({
        sub: 'support-001',
        role: UserRole.SUPPORT,
      } as never),
    );

    expect(executionOrdersService.createFromSchedulingWithManager).toHaveBeenCalledWith(
      manager,
      TENANT_CONTEXT.tenantId,
      expect.objectContaining({
        visitRequestId: 'vr-001',
        scheduleEventId: 'se-001',
      }),
      expect.objectContaining({ sub: 'support-001' }),
      true,
    );
    expect(result.executionOrderId).toBe('eo-001');
  });

  it('rechaza con 409 cuando el indice unico detecta carrera (safety net)', async () => {
    const duplicate = {
      id: 'vr-dup',
      tenantId: TENANT_CONTEXT.tenantId,
      originContext: WorkOrderSourceContext.CRM,
      originRef: 'exp-001',
      workType: WfmWorkType.INSTALLATION,
      status: VisitRequestStatus.NEEDS_CONTEXT,
    };

    const qb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      // 1) guarda VR no terminal, 2) guarda D2 VR SCHEDULED, 3) safety net post-23505
      getOne: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(duplicate),
    };
    const manager = buildManager({
      createQueryBuilder: jest.fn().mockReturnValue(qb),
      save: jest.fn().mockRejectedValue({
        code: '23505',
        constraint: 'idx_visit_requests_active_origin_unique',
      }),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    await expect(
      service.createVisitRequest(
        {
          originContext: WorkOrderSourceContext.CRM,
          originRef: 'exp-001',
          workType: WfmWorkType.INSTALLATION,
          title: 'Instalación expediente',
          priority: WorkOrderPriority.NORMAL,
        },
        {
          sub: 'admin-001',
          role: UserRole.ADMIN,
        } as never,
        permsOf({
          sub: 'admin-001',
          role: UserRole.ADMIN,
        } as never),
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('enriquece solicitudes CRM con el nombre del cliente desde expedienteId', async () => {
    const visitRequest = {
      id: 'vr-crm-name',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.READY_TO_SCHEDULE,
      originContext: WorkOrderSourceContext.CRM,
      originRef: null,
      originLabel: 'Oportunidad ABCD1234',
      workType: WfmWorkType.INSTALLATION,
      priority: WorkOrderPriority.NORMAL,
      title: 'Instalación ABCD1234',
      expedienteId: '550e8400-e29b-41d4-a716-446655440000',
    };
    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
    });

    expedienteService.findDisplayNamesByIds.mockResolvedValue(
      new Map([['550e8400-e29b-41d4-a716-446655440000', 'Cliente Operativo']]),
    );

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    const result = await service.getVisitRequestById(
      'vr-crm-name',
      permsOf({
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never),
    );

    expect(expedienteService.findDisplayNamesByIds).toHaveBeenCalledWith(manager, [
      '550e8400-e29b-41d4-a716-446655440000',
    ]);
    expect(result.customerDisplayName).toBe('Cliente Operativo');
  });

  it('enriquece solicitudes CRM legacy con nombre por codigo de oportunidad', async () => {
    const visitRequest = {
      id: 'vr-crm-code',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.READY_TO_SCHEDULE,
      originContext: WorkOrderSourceContext.CRM,
      originRef: null,
      originLabel: 'Oportunidad 30CE4263',
      workType: WfmWorkType.INSTALLATION,
      priority: WorkOrderPriority.NORMAL,
      title: 'Instalación 30CE4263',
      expedienteId: null,
    };
    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
    });

    expedienteService.findDisplayNameByShortCode.mockResolvedValue(
      'Alcaldía San Antonio del Tequendama',
    );

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    const result = await service.getVisitRequestById(
      'vr-crm-code',
      permsOf({
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never),
    );

    expect(expedienteService.findDisplayNameByShortCode).toHaveBeenCalledWith(manager, '30CE4263');
    expect(result.customerDisplayName).toBe('Alcaldía San Antonio del Tequendama');
  });

  it('normaliza a READY_TO_SCHEDULE una solicitud stale al obtenerla por id', async () => {
    const visitRequest = {
      id: 'vr-stale-get',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.NEEDS_CONTEXT,
      originContext: WorkOrderSourceContext.CRM,
      originRef: null,
      originLabel: 'Oportunidad STALE001',
      workType: WfmWorkType.INSTALLATION,
      priority: WorkOrderPriority.NORMAL,
      title: 'Instalación stale',
      expedienteId: null,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
    };
    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    const result = await service.getVisitRequestById(
      'vr-stale-get',
      permsOf({
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never),
    );

    expect(result.status).toBe(VisitRequestStatus.READY_TO_SCHEDULE);
    expect(manager.query).not.toHaveBeenCalled();
  });

  it('normaliza estados stale al listar solicitudes', async () => {
    const staleVisitRequest = {
      id: 'vr-stale-list',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.NEEDS_CONTEXT,
      originContext: WorkOrderSourceContext.CRM,
      originRef: 'exp-003',
      originLabel: 'Oportunidad STALE-LIST',
      workType: WfmWorkType.INSTALLATION,
      priority: WorkOrderPriority.NORMAL,
      title: 'Instalación stale list',
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
    };
    const qb = buildEntityQueryBuilder([staleVisitRequest], 1);
    const manager = buildManager({
      createQueryBuilder: jest.fn().mockReturnValue(qb),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    const result = await service.listVisitRequests(
      { page: 1, limit: 20 },
      permsOf({
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never),
    );

    expect(result.items[0]?.status).toBe(VisitRequestStatus.READY_TO_SCHEDULE);
    expect(manager.query).not.toHaveBeenCalled();
  });

  it('filtra listado por originRef normalizado (ADR-076 pre-búsqueda)', async () => {
    const qb = buildEntityQueryBuilder([], 0);
    const manager = buildManager({
      createQueryBuilder: jest.fn().mockReturnValue(qb),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    await service.listVisitRequests(
      {
        page: 1,
        limit: 20,
        originRef: '  550e8400-e29b-41d4-a716-446655440000  ',
        originContext: WorkOrderSourceContext.CRM,
        workType: WfmWorkType.INSTALLATION,
      },
      permsOf({
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never),
    );

    expect(qb.andWhere).toHaveBeenCalledWith('TRIM(vr.origin_ref) = :originRef', {
      originRef: '550e8400-e29b-41d4-a716-446655440000',
    });
    expect(qb.andWhere).toHaveBeenCalledWith('vr.origin_context = :originContext', {
      originContext: WorkOrderSourceContext.CRM,
    });
    expect(qb.andWhere).toHaveBeenCalledWith('vr.work_type = :workType', {
      workType: WfmWorkType.INSTALLATION,
    });
  });

  it('filtra listado por expedienteId', async () => {
    const expedienteId = '550e8400-e29b-41d4-a716-446655440099';
    const qb = buildEntityQueryBuilder([], 0);
    const manager = buildManager({
      createQueryBuilder: jest.fn().mockReturnValue(qb),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    await service.listVisitRequests(
      { page: 1, limit: 5, expedienteId },
      permsOf({
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never),
    );

    expect(qb.andWhere).toHaveBeenCalledWith('vr.expediente_id = :expedienteId', {
      expedienteId,
    });
  });

  it('filtra por suscriptor o expediente CRM y excluye las visitas originadas en tickets', async () => {
    const subscriberId = '550e8400-e29b-41d4-a716-446655440011';
    const expedienteId = '550e8400-e29b-41d4-a716-446655440012';
    crmSubscriberReadPort.findExpedienteId.mockResolvedValue(expedienteId);
    const qb = buildEntityQueryBuilder([], 0);
    const manager = buildManager({ createQueryBuilder: jest.fn().mockReturnValue(qb) });
    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    await service.listVisitRequests(
      { page: 1, limit: 20, subscriberId } as never,
      permsOf({ sub: 'admin-001', role: UserRole.ADMIN } as never),
    );

    expect(crmSubscriberReadPort.findExpedienteId).toHaveBeenCalledWith(
      TENANT_CONTEXT.tenantId,
      TENANT_CONTEXT.schemaName,
      subscriberId,
    );
    expect(qb.andWhere).toHaveBeenCalledWith(
      '(vr.subscriber_id = :subscriberId OR vr.expediente_id = :subscriberExpedienteId)',
      { subscriberId, subscriberExpedienteId: expedienteId },
    );
    expect(qb.andWhere).toHaveBeenCalledWith('vr.ticket_id IS NULL');
  });

  it('restringe listado de SALES a orígenes CRM', async () => {
    const qb = buildEntityQueryBuilder([], 0);
    const manager = buildManager({
      createQueryBuilder: jest.fn().mockReturnValue(qb),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    await service.listVisitRequests(
      { page: 1, limit: 20, originRef: 'exp-sales-1' },
      permsOf({
        sub: 'sales-001',
        role: UserRole.SALES,
      } as never),
    );

    expect(qb.andWhere).toHaveBeenCalledWith('vr.origin_context = :salesOriginContext', {
      salesOriginContext: WorkOrderSourceContext.CRM,
    });
    expect(qb.andWhere).toHaveBeenCalledWith('TRIM(vr.origin_ref) = :originRef', {
      originRef: 'exp-sales-1',
    });
  });

  it('rechaza listado SALES con originContext distinto de CRM', async () => {
    await expect(
      service.listVisitRequests(
        {
          page: 1,
          limit: 20,
          originContext: WorkOrderSourceContext.ASSURANCE,
        },
        permsOf({
          sub: 'sales-001',
          role: UserRole.SALES,
        } as never),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('persiste organizationSiteId cuando llega en la solicitud', async () => {
    const duplicateQb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(null),
    };
    const manager = buildManager({
      createQueryBuilder: jest.fn().mockReturnValue(duplicateQb),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    const result = await service.createVisitRequest(
      {
        originContext: WorkOrderSourceContext.CRM,
        originRef: 'exp-002',
        workType: WfmWorkType.INSTALLATION,
        title: 'Instalación con sede organization',
        organizationSiteId: '77777777-7777-4777-8777-777777777777',
        priority: WorkOrderPriority.NORMAL,
      },
      {
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never,
      permsOf({
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never),
    );

    expect(manager.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        organizationSiteId: '77777777-7777-4777-8777-777777777777',
      }),
    );
    expect(result.organizationSiteId).toBe('77777777-7777-4777-8777-777777777777');
  });

  it('lista personas activas agendables y excluye roles de plataforma para WFM', async () => {
    usersService.findAll.mockResolvedValueOnce({
      data: [
        buildUserResponse({
          id: 'eligible-001',
          firstName: 'Paula',
          lastName: 'Plaza',
          isOperationalResource: true,
          deletedAt: null,
        }),
        buildUserResponse({
          id: 'support-001',
          role: UserRole.SUPPORT,
          isOperationalResource: false,
        }),
        buildUserResponse({
          id: 'inactive-001',
          status: 'INACTIVE',
        }),
        buildUserResponse({
          id: 'deleted-001',
          deletedAt: new Date('2026-06-10T00:00:00.000Z'),
        }),
        buildUserResponse({
          id: 'platform-001',
          role: PlatformRole.IWANA_SUPPORT,
          isOperationalResource: true,
        }),
      ],
      meta: {
        nextCursor: null,
        total: 5,
      },
    });

    const result = await service.listEligibleOperationalAssignees([AccessPermissionKey.USERS_READ]);

    expect(result).toEqual([
      expect.objectContaining({
        id: 'eligible-001',
        firstName: 'Paula',
        lastName: 'Plaza',
      }),
      expect.objectContaining({
        id: 'support-001',
        role: UserRole.SUPPORT,
        isOperationalResource: false,
      }),
    ]);
    expect(usersService.findAll).toHaveBeenCalledWith({
      cursor: undefined,
      limit: 100,
      status: 'ACTIVE',
    });
  });

  it('agenda sin crear Work Order cuando createWorkOrder=false', async () => {
    const visitRequest = {
      id: 'vr-ready',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.READY_TO_SCHEDULE,
      workType: WfmWorkType.INSTALLATION,
      priority: WorkOrderPriority.HIGH,
      title: 'Instalación prioritaria',
      description: 'Coordinar visita con portería',
      organizationSiteId: null,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
      sector: 'Centro',
      latitude: null,
      longitude: null,
      expedienteId: null,
      subscriberId: null,
      ticketId: null,
      contractId: null,
      originContext: WorkOrderSourceContext.CRM,
      originRef: 'exp-001',
    };
    const savedEvent = { id: 'se-001', workOrderId: null };
    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
      save: jest.fn().mockResolvedValue(savedEvent),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    const result = await service.scheduleVisitRequest(
      'vr-ready',
      {
        assignedUserId: '550e8400-e29b-41d4-a716-446655440000',
        scheduledStartAt: '2026-06-01T14:00:00Z',
        scheduledEndAt: '2026-06-01T15:00:00Z',
        createWorkOrder: false,
      },
      {
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never,
      permsOf({
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never),
    );

    expect(workOrdersService.createWithinManager).not.toHaveBeenCalled();
    expect(result.workOrderId).toBeNull();
    expect(result.scheduleEventId).toBe('se-001');
  });

  it('rechaza agendar solicitudes en el pasado', async () => {
    jest.setSystemTime(new Date('2026-06-10T12:00:00Z'));
    mockRunInTenantSchema.mockClear();

    await expect(
      service.scheduleVisitRequest(
        'vr-ready',
        {
          assignedUserId: '550e8400-e29b-41d4-a716-446655440000',
          scheduledStartAt: '2026-06-01T14:00:00Z',
          scheduledEndAt: '2026-06-01T15:00:00Z',
          createWorkOrder: false,
        },
        {
          sub: 'admin-001',
          role: UserRole.ADMIN,
        } as never,
        permsOf({
          sub: 'admin-001',
          role: UserRole.ADMIN,
        } as never),
      ),
    ).rejects.toThrow('No se pueden agendar tareas en una fecha u hora anterior al momento actual');

    expect(mockRunInTenantSchema).not.toHaveBeenCalled();
  });

  it('propaga expediente CRM desde originRef al agendar cuando expedienteId es null', async () => {
    const expedienteId = '550e8400-e29b-41d4-a716-446655440000';
    const visitRequest = {
      id: 'vr-crm-origin-ref',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.READY_TO_SCHEDULE,
      workType: WfmWorkType.INSTALLATION,
      priority: WorkOrderPriority.HIGH,
      title: 'Instalación para cliente CRM',
      description: 'Coordinar visita con portería',
      organizationSiteId: null,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
      sector: 'Centro',
      latitude: null,
      longitude: null,
      expedienteId: null,
      subscriberId: null,
      ticketId: null,
      contractId: null,
      originContext: WorkOrderSourceContext.CRM,
      originRef: expedienteId,
      originLabel: 'Cliente Luis Alberto Segura Corredor',
    };
    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
      save: jest.fn().mockImplementation(async (_entity, entity) => ({
        id: 'se-crm',
        workOrderId: null,
        ...entity,
      })),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    await service.scheduleVisitRequest(
      'vr-crm-origin-ref',
      {
        assignedUserId: '550e8400-e29b-41d4-a716-446655440000',
        scheduledStartAt: '2026-06-01T14:00:00Z',
        scheduledEndAt: '2026-06-01T15:00:00Z',
        createWorkOrder: false,
      },
      {
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never,
      permsOf({
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never),
    );

    expect(manager.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        expedienteId,
      }),
    );
    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'vr-crm-origin-ref', tenantId: TENANT_CONTEXT.tenantId },
      expect.objectContaining({
        expedienteId,
      }),
    );
  });

  it.each([
    [WfmWorkType.INSTALLATION, 1],
    [WfmWorkType.SUPPORT, 0],
  ])(
    'MOD05 §5.1: agendar una solicitud %s consulta los requisitos %d veces y no escribe si se rechaza',
    async (workType, calls) => {
      const expedienteId = '550e8400-e29b-41d4-a716-446655440000';
      const visitRequest = {
        id: 'vr-install-rules',
        tenantId: TENANT_CONTEXT.tenantId,
        status: VisitRequestStatus.READY_TO_SCHEDULE,
        workType,
        priority: WorkOrderPriority.NORMAL,
        title: 'Visita sintética',
        address: 'Cra 1 # 2-3',
        municipality: 'Bogotá',
        originContext: WorkOrderSourceContext.CRM,
        originRef: expedienteId,
      };
      const manager = buildManager({
        findOne: jest.fn().mockResolvedValue(visitRequest),
        save: jest.fn().mockImplementation(async (_entity, entity) => ({ id: 'se', ...entity })),
      });
      mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
        callback({ manager }),
      );
      installationPort.assertCanScheduleInstallation.mockRejectedValue(new Error('sin requisitos'));
      const actor = { sub: 'admin-001', role: UserRole.ADMIN } as never;

      const result = service.scheduleVisitRequest(
        visitRequest.id,
        {
          assignedUserId: '550e8400-e29b-41d4-a716-446655440000',
          scheduledStartAt: '2026-06-01T14:00:00Z',
          scheduledEndAt: '2026-06-01T15:00:00Z',
          createWorkOrder: false,
        },
        actor,
        permsOf(actor),
      );

      if (calls === 0) {
        await result;
      } else {
        await expect(result).rejects.toThrow('sin requisitos');
        expect(installationPort.assertCanScheduleInstallation).toHaveBeenCalledWith(
          manager,
          TENANT_CONTEXT.tenantId,
          expedienteId,
        );
        expect(manager.create).not.toHaveBeenCalled();
        expect(manager.save).not.toHaveBeenCalled();
        expect(manager.update).not.toHaveBeenCalled();
      }
      expect(installationPort.assertCanScheduleInstallation).toHaveBeenCalledTimes(calls);
    },
  );

  it('MOD05 §5.1: con vínculo directo apto y origen comercial no apto rechaza y no escribe', async () => {
    const eligible = '550e8400-e29b-41d4-a716-446655440001';
    const notEligible = '550e8400-e29b-41d4-a716-446655440002';
    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue({
        id: 'vr-two-expedientes',
        tenantId: TENANT_CONTEXT.tenantId,
        status: VisitRequestStatus.READY_TO_SCHEDULE,
        workType: WfmWorkType.INSTALLATION,
        priority: WorkOrderPriority.NORMAL,
        title: 'Visita sintética',
        address: 'Cra 1 # 2-3',
        municipality: 'Bogotá',
        expedienteId: eligible,
        originContext: WorkOrderSourceContext.CRM,
        originRef: notEligible,
      }),
    });
    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );
    installationPort.assertCanScheduleInstallation.mockImplementation(async (_m, _t, id) => {
      if (id === notEligible) throw new Error('sin requisitos');
    });
    const actor = { sub: 'admin-001', role: UserRole.ADMIN } as never;

    await expect(
      service.scheduleVisitRequest(
        'vr-two-expedientes',
        {
          assignedUserId: '550e8400-e29b-41d4-a716-446655440000',
          scheduledStartAt: '2026-06-01T14:00:00Z',
          scheduledEndAt: '2026-06-01T15:00:00Z',
          createWorkOrder: false,
        },
        actor,
        permsOf(actor),
      ),
    ).rejects.toThrow('sin requisitos');

    expect(
      installationPort.assertCanScheduleInstallation.mock.calls.map((call) => call[2]),
    ).toEqual([eligible, notEligible]);
    expect(manager.create).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
    expect(manager.update).not.toHaveBeenCalled();
  });

  it('no toma el ticket de Mesa de ayuda (originRef) como expediente al agendar', async () => {
    const ticketId = '86416cee-14f1-433b-9307-d9ab14bde1a6';
    const visitRequest = {
      id: 'vr-assurance-origin-ref',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.READY_TO_SCHEDULE,
      workType: WfmWorkType.SUPPORT,
      priority: WorkOrderPriority.LOW,
      title: 'Visita desde ticket',
      description: null,
      organizationSiteId: null,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
      sector: 'Centro',
      latitude: null,
      longitude: null,
      expedienteId: null,
      subscriberId: null,
      ticketId,
      contractId: null,
      originContext: WorkOrderSourceContext.ASSURANCE,
      originRef: ticketId,
      originLabel: 'Ticket TK-20261117-003',
    };
    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
      save: jest.fn().mockImplementation(async (_entity, entity) => ({
        id: 'se-assurance',
        workOrderId: null,
        ...entity,
      })),
    });
    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    await service.scheduleVisitRequest(
      'vr-assurance-origin-ref',
      {
        assignedUserId: '550e8400-e29b-41d4-a716-446655440000',
        scheduledStartAt: '2026-06-01T14:00:00Z',
        scheduledEndAt: '2026-06-01T15:00:00Z',
        createWorkOrder: false,
      },
      { sub: 'admin-001', role: UserRole.ADMIN } as never,
      permsOf({ sub: 'admin-001', role: UserRole.ADMIN } as never),
    );

    expect(manager.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ expedienteId: null, ticketId }),
    );
    const updates = (manager.update as jest.Mock).mock.calls[0][2];
    expect(updates).not.toHaveProperty('expedienteId');
  });

  it('permite agendar una solicitud stale cuando el contexto real ya está listo', async () => {
    const visitRequest = {
      id: 'vr-stale-schedule',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.NEEDS_CONTEXT,
      workType: WfmWorkType.INSTALLATION,
      priority: WorkOrderPriority.HIGH,
      title: 'Instalación stale schedule',
      description: 'Coordinar visita con portería',
      organizationSiteId: null,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
      sector: 'Centro',
      latitude: null,
      longitude: null,
      expedienteId: null,
      subscriberId: null,
      ticketId: null,
      contractId: null,
      originContext: WorkOrderSourceContext.CRM,
      originRef: 'exp-stale-schedule',
    };
    const savedEvent = { id: 'se-002', workOrderId: null };
    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
      save: jest.fn().mockResolvedValue(savedEvent),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    const result = await service.scheduleVisitRequest(
      'vr-stale-schedule',
      {
        assignedUserId: '550e8400-e29b-41d4-a716-446655440000',
        scheduledStartAt: '2026-06-01T14:00:00Z',
        scheduledEndAt: '2026-06-01T15:00:00Z',
        createWorkOrder: false,
      },
      {
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never,
      permsOf({
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never),
    );

    expect(result.scheduleEventId).toBe('se-002');
    expect(result.status).toBe(VisitRequestStatus.SCHEDULED);
  });

  it('rechaza candidatos no operativos al preparar recomendaciones', async () => {
    const visitRequest = {
      id: 'vr-ready-invalid-candidate',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.READY_TO_SCHEDULE,
      workType: WfmWorkType.INSTALLATION,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
      sector: 'Centro',
      latitude: null,
      longitude: null,
      requestedWindowStartAt: new Date('2026-06-02T13:00:00.000Z'),
      requestedWindowEndAt: new Date('2026-06-02T18:00:00.000Z'),
      originContext: WorkOrderSourceContext.CRM,
    };
    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
    });

    usersService.findAll.mockResolvedValue({
      data: [buildUserResponse({ id: '550e8400-e29b-41d4-a716-446655440000' })],
      meta: { nextCursor: null, total: 1 },
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    await expect(
      service.prepareVisitRequestRecommendation(
        'vr-ready-invalid-candidate',
        {
          durationMinutes: 120,
          candidateUserIds: [
            '550e8400-e29b-41d4-a716-446655440000',
            '550e8400-e29b-41d4-a716-446655440099',
          ],
        },
        {
          sub: 'admin-001',
          role: UserRole.ADMIN,
        } as never,
        permsOf({
          sub: 'admin-001',
          role: UserRole.ADMIN,
        } as never),
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'Los candidatos seleccionados deben ser personas activas y agendables del tenant: 550e8400-e29b-41d4-a716-446655440099.',
      ),
    );
  });

  it('rechaza asignar una solicitud a un usuario no operativo', async () => {
    const visitRequest = {
      id: 'vr-ready-invalid-assignee',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.READY_TO_SCHEDULE,
      workType: WfmWorkType.INSTALLATION,
      priority: WorkOrderPriority.NORMAL,
      title: 'Instalación inválida',
      description: null,
      organizationSiteId: null,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
      sector: 'Centro',
      latitude: null,
      longitude: null,
      expedienteId: null,
      subscriberId: null,
      ticketId: null,
      contractId: null,
      originContext: WorkOrderSourceContext.CRM,
      originRef: 'exp-invalid-assignee',
    };
    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
    });

    usersService.findAccountStateWithManager.mockResolvedValue(null);

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    await expect(
      service.scheduleVisitRequest(
        'vr-ready-invalid-assignee',
        {
          assignedUserId: '550e8400-e29b-41d4-a716-446655440000',
          scheduledStartAt: '2026-06-01T14:00:00Z',
          scheduledEndAt: '2026-06-01T15:00:00Z',
          createWorkOrder: false,
        },
        {
          sub: 'admin-001',
          role: UserRole.ADMIN,
        } as never,
        permsOf({
          sub: 'admin-001',
          role: UserRole.ADMIN,
        } as never),
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'La persona asignada debe ser una persona activa y agendable del tenant.',
      ),
    );
  });

  it('rechaza agendar instalaciones fuera del horario operativo del tenant', async () => {
    const visitRequest = {
      id: 'vr-ready-outside-window',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.READY_TO_SCHEDULE,
      workType: WfmWorkType.INSTALLATION,
      priority: WorkOrderPriority.NORMAL,
      title: 'Instalación fuera de ventana',
      description: null,
      organizationSiteId: null,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
      sector: 'Centro',
      latitude: null,
      longitude: null,
      expedienteId: null,
      subscriberId: null,
      ticketId: null,
      contractId: null,
      originContext: WorkOrderSourceContext.CRM,
      originRef: 'exp-002',
    };
    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    operatingWindowResolver.resolveWithManager.mockResolvedValueOnce({
      status: 'CLOSED',
      source: 'HOLIDAY_BLACKOUT',
      startTime: null,
      endTime: null,
      reason: 'Festivo nacional',
    });

    await expect(
      service.scheduleVisitRequest(
        'vr-ready-outside-window',
        {
          assignedUserId: '550e8400-e29b-41d4-a716-446655440000',
          scheduledStartAt: '2026-06-01T11:00:00Z',
          scheduledEndAt: '2026-06-01T13:00:00Z',
          createWorkOrder: false,
        },
        {
          sub: 'admin-001',
          role: UserRole.ADMIN,
        } as never,
        permsOf({
          sub: 'admin-001',
          role: UserRole.ADMIN,
        } as never),
      ),
    ).rejects.toThrow('La instalación debe quedar dentro del horario operativo configurado.');
  });

  it('acepta agendar una solicitud en REQUIRES_RESCHEDULE (F1.1)', async () => {
    const visitRequest = {
      id: 'vr-requires-reschedule',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.REQUIRES_RESCHEDULE,
      retryCount: 1,
      workType: WfmWorkType.TECHNICAL_VISIT,
      priority: WorkOrderPriority.NORMAL,
      title: 'Visita que vuelve tras intento fallido',
      description: null,
      organizationSiteId: null,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
      sector: 'Centro',
      latitude: null,
      longitude: null,
      expedienteId: null,
      subscriberId: null,
      ticketId: null,
      contractId: null,
      originContext: WorkOrderSourceContext.CRM,
      originRef: 'exp-reschedule',
    };

    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
      save: jest.fn().mockImplementation(async (_entity, data) => ({
        id: 'evt-reschedule',
        status: 'SCHEDULED',
        ...data,
      })),
    });

    // Agendabilidad: REQUIRES_RESCHEDULE es agendable sin degradar el status emitido (ADR-077 D3)
    operatingWindowResolver.resolveWithManager.mockResolvedValue({
      status: 'OPEN',
      source: 'COMPANY_HOURS',
      startTime: '07:00',
      endTime: '18:00',
      reason: null,
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    const result = await service.scheduleVisitRequest(
      'vr-requires-reschedule',
      {
        assignedUserId: '550e8400-e29b-41d4-a716-446655440000',
        scheduledStartAt: '2026-06-01T14:00:00Z',
        scheduledEndAt: '2026-06-01T15:00:00Z',
        createWorkOrder: false,
      },
      {
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never,
      permsOf({
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never),
    );

    expect(result.status).toBe(VisitRequestStatus.SCHEDULED);
    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'vr-requires-reschedule', tenantId: TENANT_CONTEXT.tenantId },
      expect.objectContaining({ status: VisitRequestStatus.SCHEDULED }),
    );
  });

  it('preserva REQUIRES_RESCHEDULE al obtener por id (B1 / ADR-077 D3)', async () => {
    const visitRequest = {
      id: 'vr-requires-get',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.REQUIRES_RESCHEDULE,
      retryCount: 2,
      originContext: WorkOrderSourceContext.CRM,
      originRef: null,
      originLabel: 'Oportunidad RETRY001',
      workType: WfmWorkType.INSTALLATION,
      priority: WorkOrderPriority.NORMAL,
      title: 'Reintento visible',
      expedienteId: null,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
    };
    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    const result = await service.getVisitRequestById(
      'vr-requires-get',
      permsOf({
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never),
    );

    expect(result.status).toBe(VisitRequestStatus.REQUIRES_RESCHEDULE);
    expect(result.retryCount).toBe(2);
  });

  it('preserva REQUIRES_RESCHEDULE al corregir contexto (B1)', async () => {
    const visitRequest = {
      id: 'vr-requires-ctx',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.REQUIRES_RESCHEDULE,
      retryCount: 1,
      address: 'Calle vieja',
      municipality: 'Bogotá',
      requestedWindowStartAt: null,
      requestedWindowEndAt: null,
      description: null,
      sector: null,
      latitude: null,
      longitude: null,
      organizationSiteId: null,
      expedienteId: null,
      subscriberId: null,
      ticketId: null,
      contractId: null,
      originContext: WorkOrderSourceContext.CRM,
      originRef: '550e8400-e29b-41d4-a716-446655440000',
      workType: WfmWorkType.INSTALLATION,
      slaDueAt: null,
    };
    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    const result = await service.updateVisitRequestContext(
      'vr-requires-ctx',
      { address: 'Calle nueva 10' },
      { sub: 'admin-001', role: UserRole.ADMIN } as never,
      permsOf({ sub: 'admin-001', role: UserRole.ADMIN } as never),
    );

    expect(result.status).toBe(VisitRequestStatus.REQUIRES_RESCHEDULE);
    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'vr-requires-ctx', tenantId: TENANT_CONTEXT.tenantId },
      expect.objectContaining({ status: VisitRequestStatus.REQUIRES_RESCHEDULE }),
    );
    // Completar datos sin dar fecha no consulta los requisitos (MOD05 §5.1).
    expect(installationPort.assertCanScheduleInstallation).not.toHaveBeenCalled();
  });

  it('PATCH parcial de contexto con la instancia del DTO no borra los campos no enviados (D11)', async () => {
    const visitRequest = {
      id: 'vr-ticket-ctx',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.NEEDS_CONTEXT,
      retryCount: 0,
      address: null,
      municipality: null,
      requestedWindowStartAt: null,
      requestedWindowEndAt: null,
      description: 'Notas del ticket',
      sector: null,
      latitude: null,
      longitude: null,
      organizationSiteId: null,
      expedienteId: null,
      subscriberId: '33333333-3333-4333-8333-333333333333',
      ticketId: '86416cee-14f1-433b-9307-d9ab14bde1a6',
      contractId: null,
      originContext: WorkOrderSourceContext.ASSURANCE,
      slaDueAt: null,
    };
    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
    });
    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );
    // Lo que entrega el ValidationPipe global: instancia con todas las propiedades declaradas.
    const dto = plainToInstance(UpdateVisitRequestContextDto, {
      address: 'Calle 10 # 20-30',
      municipality: 'Bogotá',
      subscriberId: null,
    });

    await service.updateVisitRequestContext(
      'vr-ticket-ctx',
      dto,
      {
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never,
      permsOf({
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never),
    );

    const updates = (manager.update as jest.Mock).mock.calls[0][2];
    expect(updates).toMatchObject({
      address: 'Calle 10 # 20-30',
      municipality: 'Bogotá',
      ticketId: '86416cee-14f1-433b-9307-d9ab14bde1a6',
      description: 'Notas del ticket',
      // null explícito sí borra.
      subscriberId: null,
    });
  });

  it('exige attemptDecision cuando retryCount >= 3 (B4)', async () => {
    const visitRequest = {
      id: 'vr-limit',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.REQUIRES_RESCHEDULE,
      retryCount: 3,
      workType: WfmWorkType.TECHNICAL_VISIT,
      priority: WorkOrderPriority.NORMAL,
      title: 'Límite de intentos',
      description: null,
      organizationSiteId: null,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
      sector: null,
      latitude: null,
      longitude: null,
      expedienteId: null,
      subscriberId: null,
      ticketId: null,
      contractId: null,
      originContext: WorkOrderSourceContext.CRM,
      originRef: 'exp-limit',
      scheduleEventId: null,
      slaPausedAt: null,
    };

    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    await expect(
      service.scheduleVisitRequest(
        'vr-limit',
        {
          assignedUserId: '550e8400-e29b-41d4-a716-446655440000',
          scheduledStartAt: '2026-06-01T14:00:00Z',
          scheduledEndAt: '2026-06-01T15:00:00Z',
          createWorkOrder: false,
        },
        { sub: 'admin-001', role: UserRole.ADMIN } as never,
        permsOf({ sub: 'admin-001', role: UserRole.ADMIN } as never),
      ),
    ).rejects.toThrow(/attemptDecision/);
  });

  it('FORCE_RESCHEDULE agenda con retryCount >= 3 (B4)', async () => {
    const visitRequest = {
      id: 'vr-force',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.REQUIRES_RESCHEDULE,
      retryCount: 3,
      workType: WfmWorkType.TECHNICAL_VISIT,
      priority: WorkOrderPriority.NORMAL,
      title: 'Forzar reprogramación',
      description: null,
      organizationSiteId: null,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
      sector: null,
      latitude: null,
      longitude: null,
      expedienteId: null,
      subscriberId: null,
      ticketId: null,
      contractId: null,
      originContext: WorkOrderSourceContext.CRM,
      originRef: 'exp-force',
      scheduleEventId: null,
      slaPausedAt: null,
    };

    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
      save: jest.fn().mockImplementation(async (_entity, data) => ({
        id: 'evt-force',
        status: 'SCHEDULED',
        ...data,
      })),
    });

    operatingWindowResolver.resolveWithManager.mockResolvedValue({
      status: 'OPEN',
      source: 'COMPANY_HOURS',
      startTime: '07:00',
      endTime: '18:00',
      reason: null,
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    const result = await service.scheduleVisitRequest(
      'vr-force',
      {
        assignedUserId: '550e8400-e29b-41d4-a716-446655440000',
        scheduledStartAt: '2026-06-01T14:00:00Z',
        scheduledEndAt: '2026-06-01T15:00:00Z',
        createWorkOrder: false,
        attemptDecision: 'FORCE_RESCHEDULE',
      },
      { sub: 'admin-001', role: UserRole.ADMIN } as never,
      permsOf({ sub: 'admin-001', role: UserRole.ADMIN } as never),
    );

    expect(result.status).toBe(VisitRequestStatus.SCHEDULED);
  });

  it('CLOSE_CASE cierra sin agendar cuando retryCount >= 3 (B4)', async () => {
    const visitRequest = {
      id: 'vr-close',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.REQUIRES_RESCHEDULE,
      retryCount: 3,
      workType: WfmWorkType.TECHNICAL_VISIT,
      priority: WorkOrderPriority.NORMAL,
      title: 'Cerrar caso',
      description: null,
      organizationSiteId: null,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
      sector: null,
      latitude: null,
      longitude: null,
      expedienteId: null,
      subscriberId: null,
      ticketId: null,
      contractId: null,
      originContext: WorkOrderSourceContext.CRM,
      originRef: 'exp-close',
      scheduleEventId: null,
      slaPausedAt: null,
    };

    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    const result = await service.scheduleVisitRequest(
      'vr-close',
      {
        assignedUserId: '550e8400-e29b-41d4-a716-446655440000',
        scheduledStartAt: '2026-06-01T14:00:00Z',
        scheduledEndAt: '2026-06-01T15:00:00Z',
        createWorkOrder: false,
        attemptDecision: 'CLOSE_CASE',
        closeReason: 'El cliente desistió tras tres intentos',
      },
      { sub: 'admin-001', role: UserRole.ADMIN } as never,
      permsOf({ sub: 'admin-001', role: UserRole.ADMIN } as never),
    );

    expect(result.status).toBe(VisitRequestStatus.CANCELLED);
    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'vr-close', tenantId: TENANT_CONTEXT.tenantId },
      expect.objectContaining({
        status: VisitRequestStatus.CANCELLED,
        // El motivo del coordinador se persiste, no un literal fijo (spec E5 CA3).
        cancelReason: 'El cliente desistió tras tres intentos',
      }),
    );
  });

  it('CLOSE_CASE exige motivo de cierre cuando retryCount >= 3 (N2)', async () => {
    const visitRequest = {
      id: 'vr-close-sin-motivo',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.REQUIRES_RESCHEDULE,
      retryCount: 3,
      workType: WfmWorkType.TECHNICAL_VISIT,
      priority: WorkOrderPriority.NORMAL,
      title: 'Cerrar caso sin motivo',
      description: null,
      organizationSiteId: null,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
      sector: null,
      latitude: null,
      longitude: null,
      expedienteId: null,
      subscriberId: null,
      ticketId: null,
      contractId: null,
      originContext: WorkOrderSourceContext.CRM,
      originRef: 'exp-close-sin-motivo',
      scheduleEventId: null,
      slaPausedAt: null,
    };

    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    await expect(
      service.scheduleVisitRequest(
        'vr-close-sin-motivo',
        {
          assignedUserId: '550e8400-e29b-41d4-a716-446655440000',
          scheduledStartAt: '2026-06-01T14:00:00Z',
          scheduledEndAt: '2026-06-01T15:00:00Z',
          createWorkOrder: false,
          attemptDecision: 'CLOSE_CASE',
        },
        { sub: 'admin-001', role: UserRole.ADMIN } as never,
        permsOf({ sub: 'admin-001', role: UserRole.ADMIN } as never),
      ),
    ).rejects.toThrow(/closeReason/);

    expect(manager.update).not.toHaveBeenCalled();
  });

  it('rechaza agendar cuando el evento vinculado está EXPIRED (B2)', async () => {
    const visitRequest = {
      id: 'vr-expired-link',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.SCHEDULED,
      retryCount: 0,
      scheduleEventId: 'evt-expired',
      workType: WfmWorkType.TECHNICAL_VISIT,
      priority: WorkOrderPriority.NORMAL,
      title: 'Agendada con evento vencido',
      description: null,
      organizationSiteId: null,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
      sector: null,
      latitude: null,
      longitude: null,
      expedienteId: null,
      subscriberId: null,
      ticketId: null,
      contractId: null,
      originContext: WorkOrderSourceContext.CRM,
      originRef: 'exp-expired',
    };

    const manager = buildManager({
      findOne: jest
        .fn()
        .mockResolvedValueOnce(visitRequest)
        .mockResolvedValueOnce({ id: 'evt-expired', status: 'EXPIRED' }),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    await expect(
      service.scheduleVisitRequest(
        'vr-expired-link',
        {
          assignedUserId: '550e8400-e29b-41d4-a716-446655440000',
          scheduledStartAt: '2026-06-01T14:00:00Z',
          scheduledEndAt: '2026-06-01T15:00:00Z',
          createWorkOrder: false,
        },
        { sub: 'admin-001', role: UserRole.ADMIN } as never,
        permsOf({ sub: 'admin-001', role: UserRole.ADMIN } as never),
      ),
    ).rejects.toThrow(/vencido/);
  });

  it('mueve una solicitud PENDING a READY_TO_SCHEDULE cuando ya tiene direccion y municipio', async () => {
    const visitRequest = {
      id: 'vr-pending',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.PENDING,
      address: null,
      municipality: null,
      requestedWindowStartAt: null,
      requestedWindowEndAt: null,
      description: null,
      sector: null,
      latitude: null,
      longitude: null,
      expedienteId: null,
      subscriberId: null,
      ticketId: null,
      contractId: null,
      originContext: WorkOrderSourceContext.CRM,
    };
    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    const result = await service.updateVisitRequestContext(
      'vr-pending',
      {
        address: 'Cra 8 # 10-20',
        municipality: 'Bogotá',
      },
      {
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never,
      permsOf({
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never),
    );

    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'vr-pending', tenantId: TENANT_CONTEXT.tenantId },
      expect.objectContaining({ status: VisitRequestStatus.READY_TO_SCHEDULE }),
    );
    expect(result.status).toBe(VisitRequestStatus.READY_TO_SCHEDULE);
  });

  it('limpia campos de contexto cuando recibe null explicito', async () => {
    const visitRequest = {
      id: 'vr-clear-context',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.READY_TO_SCHEDULE,
      address: 'Cra 8 # 10-20',
      municipality: 'Bogotá',
      requestedWindowStartAt: new Date('2026-06-01T13:00:00.000Z'),
      requestedWindowEndAt: new Date('2026-06-01T18:00:00.000Z'),
      description: 'Coordinar con portería',
      sector: 'Centro',
      latitude: null,
      longitude: null,
      expedienteId: null,
      subscriberId: null,
      ticketId: null,
      contractId: null,
      organizationSiteId: null,
      originContext: WorkOrderSourceContext.CRM,
    };
    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    const result = await service.updateVisitRequestContext(
      'vr-clear-context',
      {
        address: null,
        municipality: null,
        description: null,
        requestedWindowStartAt: null,
        requestedWindowEndAt: null,
        sector: null,
      },
      {
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never,
      permsOf({
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never),
    );

    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'vr-clear-context', tenantId: TENANT_CONTEXT.tenantId },
      expect.objectContaining({
        address: null,
        municipality: null,
        description: null,
        requestedWindowStartAt: null,
        requestedWindowEndAt: null,
        sector: null,
        status: VisitRequestStatus.NEEDS_CONTEXT,
      }),
    );
    expect(result.address).toBeNull();
    expect(result.municipality).toBeNull();
    expect(result.requestedWindowStartAt).toBeNull();
    expect(result.requestedWindowEndAt).toBeNull();
    expect(result.status).toBe(VisitRequestStatus.NEEDS_CONTEXT);
  });

  it('retorna opciones territoriales activas con conteos y datos faltantes', async () => {
    const municipalityQb = buildRawQueryBuilder([
      { value: 'Bogotá', count: '3' },
      { value: VISIT_REQUEST_MISSING_FILTER_VALUE, count: '2' },
    ]);
    const sectorQb = buildRawQueryBuilder([
      { value: 'Chapinero', municipality: 'Bogotá', count: '2' },
      {
        value: VISIT_REQUEST_MISSING_FILTER_VALUE,
        municipality: VISIT_REQUEST_MISSING_FILTER_VALUE,
        count: '1',
      },
    ]);
    const manager = buildManager({
      createQueryBuilder: jest
        .fn()
        .mockReturnValueOnce(municipalityQb)
        .mockReturnValueOnce(sectorQb),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    const result = await service.getFilterOptions({});

    expect(result.municipalities).toEqual([
      { value: 'Bogotá', label: 'Bogotá', count: 3 },
      { value: VISIT_REQUEST_MISSING_FILTER_VALUE, label: 'Sin dato', count: 2 },
    ]);
    expect(result.sectors).toEqual([
      { value: 'Chapinero', label: 'Chapinero', count: 2, municipality: 'Bogotá' },
      {
        value: VISIT_REQUEST_MISSING_FILTER_VALUE,
        label: 'Sin dato',
        count: 1,
        municipality: VISIT_REQUEST_MISSING_FILTER_VALUE,
      },
    ]);
    expect(manager.query).not.toHaveBeenCalled();
    expect(municipalityQb.andWhere).toHaveBeenCalledWith(
      'vr.status NOT IN (:...excludedStatuses)',
      {
        excludedStatuses: [
          VisitRequestStatus.SCHEDULED,
          VisitRequestStatus.CANCELLED,
          VisitRequestStatus.REJECTED,
          VisitRequestStatus.EXPIRED,
        ],
      },
    );
  });

  it('filtra sectores por municipio al cargar opciones territoriales', async () => {
    const municipalityQb = buildRawQueryBuilder([{ value: 'Bogotá', count: '3' }]);
    const sectorQb = buildRawQueryBuilder([
      { value: 'Chapinero', municipality: 'Bogotá', count: '2' },
    ]);
    const manager = buildManager({
      createQueryBuilder: jest
        .fn()
        .mockReturnValueOnce(municipalityQb)
        .mockReturnValueOnce(sectorQb),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    await service.getFilterOptions({ municipality: 'Bogotá' });

    expect(sectorQb.andWhere).toHaveBeenCalledWith('vr.municipality ILIKE :municipality', {
      municipality: '%Bogotá%',
    });
  });

  it('prepara recomendaciones con horizonte de busqueda sin ventana persistida', async () => {
    const visitRequest = {
      id: 'vr-ready',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.READY_TO_SCHEDULE,
      workType: WfmWorkType.INSTALLATION,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
      sector: 'Centro',
      latitude: null,
      longitude: null,
      requestedWindowStartAt: null,
      requestedWindowEndAt: null,
      originContext: WorkOrderSourceContext.CRM,
    };
    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    const result = await service.prepareVisitRequestRecommendation(
      'vr-ready',
      {
        durationMinutes: 120,
        candidateUserIds: ['550e8400-e29b-41d4-a716-446655440000'],
        searchHorizonDays: 7,
        maxResults: 5,
      },
      {
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never,
      permsOf({
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never),
    );

    expect(result).toEqual(
      expect.objectContaining({
        workType: WfmWorkType.INSTALLATION,
        durationMinutes: 120,
        candidateUserIds: ['550e8400-e29b-41d4-a716-446655440000'],
        municipality: 'Bogotá',
        sector: 'Centro',
        maxResults: 5,
      }),
    );
    expect(result.windowStartAt).toEqual(expect.any(String));
    expect(result.windowEndAt).toEqual(expect.any(String));
    expect(new Date(result.windowEndAt).getTime()).toBeGreaterThan(
      new Date(result.windowStartAt).getTime(),
    );
  });

  it('prioriza el horizonte de busqueda sobre la ventana persistida cuando no llega ventana explicita', async () => {
    const persistedStartAt = new Date('2030-01-01T08:00:00.000Z');
    const persistedEndAt = new Date('2030-01-02T18:00:00.000Z');
    const visitRequest = {
      id: 'vr-ready-with-window',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.READY_TO_SCHEDULE,
      workType: WfmWorkType.INSTALLATION,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
      sector: 'Centro',
      latitude: null,
      longitude: null,
      requestedWindowStartAt: persistedStartAt,
      requestedWindowEndAt: persistedEndAt,
      originContext: WorkOrderSourceContext.CRM,
    };
    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    const result = await service.prepareVisitRequestRecommendation(
      'vr-ready-with-window',
      {
        durationMinutes: 120,
        candidateUserIds: ['550e8400-e29b-41d4-a716-446655440000'],
        searchHorizonDays: 1,
      },
      {
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never,
      permsOf({
        sub: 'admin-001',
        role: UserRole.ADMIN,
      } as never),
    );

    expect(result.windowStartAt).not.toBe(persistedStartAt.toISOString());
    expect(result.windowEndAt).not.toBe(persistedEndAt.toISOString());
    expect(new Date(result.windowEndAt).getTime()).toBeGreaterThan(
      new Date(result.windowStartAt).getTime(),
    );
  });

  it('limita el horizonte Hoy al cierre del dia local del tenant', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-06-05T15:00:00.000Z'));

    const visitRequest = {
      id: 'vr-ready-today',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.READY_TO_SCHEDULE,
      workType: WfmWorkType.INSTALLATION,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
      sector: 'Centro',
      latitude: null,
      longitude: null,
      requestedWindowStartAt: null,
      requestedWindowEndAt: null,
      originContext: WorkOrderSourceContext.CRM,
    };
    const manager = buildManager({
      findOne: jest.fn().mockResolvedValue(visitRequest),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
      callback({ manager }),
    );

    try {
      const result = await service.prepareVisitRequestRecommendation(
        'vr-ready-today',
        {
          durationMinutes: 120,
          candidateUserIds: ['550e8400-e29b-41d4-a716-446655440000'],
          searchHorizonDays: 1,
        },
        {
          sub: 'admin-001',
          role: UserRole.ADMIN,
        } as never,
        permsOf({
          sub: 'admin-001',
          role: UserRole.ADMIN,
        } as never),
      );

      expect(result.windowStartAt).toBe('2026-06-05T15:00:00.000Z');
      expect(result.windowEndAt).toBe('2026-06-06T04:59:59.999Z');
    } finally {
      jest.useRealTimers();
    }
  });

  describe('prepareVisitRequestRecommendation: validación de candidatos fuera de la transacción', () => {
    const eligibleId = '550e8400-e29b-41d4-a716-446655440000';
    const ineligibleId = '550e8400-e29b-41d4-a716-446655440099';
    const readyRequest = {
      id: 'vr-ready',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.READY_TO_SCHEDULE,
      workType: WfmWorkType.INSTALLATION,
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
      originContext: WorkOrderSourceContext.MANUAL,
    };
    const prepare = (candidateUserIds: string[], permissions: string[]) =>
      service.prepareVisitRequestRecommendation(
        'vr-ready',
        { durationMinutes: 120, candidateUserIds, searchHorizonDays: 7 },
        { sub: 'admin-001', role: UserRole.ADMIN } as never,
        permissions,
      );

    it('lee los usuarios con la conexión de la solicitud ya liberada', async () => {
      const connections = trackConnections();
      const manager = buildManager({ findOne: jest.fn().mockResolvedValue(readyRequest) });
      mockRunInTenantSchema.mockImplementation((_ds, _schemaName, callback) =>
        connections.withConnection(() => callback({ manager })),
      );
      // `findAll` abre su propia conexión.
      usersService.findAll.mockImplementation(() =>
        connections.withConnection(async () => ({
          data: [buildUserResponse({ id: eligibleId })],
          meta: { nextCursor: null, total: 1 },
        })),
      );

      await prepare([eligibleId], permsOf({ role: UserRole.ADMIN }));

      expect(usersService.findAll).toHaveBeenCalledTimes(1);
      expect(connections.max).toBe(1);
    });

    it.each([
      ['inexistente', null, 'Visit request not found'],
      ['sin acceso', readyRequest, 'Sin el permiso wfm.dispatch.read'],
      [
        'terminal',
        { ...readyRequest, status: VisitRequestStatus.CANCELLED },
        'La solicitud esta cerrada',
      ],
      ['incompleta', { ...readyRequest, address: null }, 'La solicitud no esta lista'],
    ])(
      'el error de la solicitud %s precede al de candidatos no válidos',
      async (caseName, visitRequest, message) => {
        const manager = buildManager({ findOne: jest.fn().mockResolvedValue(visitRequest) });
        mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
          callback({ manager }),
        );
        const permissions = caseName === 'sin acceso' ? [] : permsOf({ role: UserRole.ADMIN });

        await expect(prepare([ineligibleId], permissions)).rejects.toThrow(message);
      },
    );
  });

  describe('agendar y detalle CRM: una sola conexión a la vez', () => {
    const assigneeId = '550e8400-e29b-41d4-a716-446655440000';
    const expedienteId = '550e8400-e29b-41d4-a716-446655440077';
    const admin = { sub: 'admin-001', role: UserRole.ADMIN } as never;
    const crmRequest = {
      id: 'vr-crm',
      tenantId: TENANT_CONTEXT.tenantId,
      status: VisitRequestStatus.READY_TO_SCHEDULE,
      originContext: WorkOrderSourceContext.CRM,
      originRef: null,
      originLabel: 'Oportunidad 30CE4263',
      workType: WfmWorkType.INSTALLATION,
      priority: WorkOrderPriority.NORMAL,
      title: 'Instalación',
      address: 'Cra 1 # 2-3',
      municipality: 'Bogotá',
      expedienteId,
      retryCount: 0,
      slaPausedAt: null,
    };
    const schedule = () =>
      service.scheduleVisitRequest(
        'vr-crm',
        {
          assignedUserId: assigneeId,
          scheduledStartAt: '2026-06-01T14:00:00Z',
          scheduledEndAt: '2026-06-01T15:00:00Z',
          createWorkOrder: false,
        },
        admin,
        permsOf(admin),
      );

    function setup(visitRequest: Record<string, unknown> | null) {
      const connections = trackConnections();
      const manager = buildManager({ findOne: jest.fn().mockResolvedValue(visitRequest) });
      mockRunInTenantSchema.mockImplementation((_ds, _schemaName, callback) =>
        connections.withConnection(() => callback({ manager })),
      );
      // Con la caché vencida, la zona horaria se lee de la base.
      tenantService.getTimezone.mockImplementation(() =>
        connections.withConnection(async () => 'America/Bogota'),
      );
      usersService.findAll.mockImplementation(() =>
        connections.withConnection(async () => ({
          data: [buildUserResponse({ id: assigneeId })],
          meta: { nextCursor: null, total: 1 },
        })),
      );
      // Sin el `manager` abierto, el puerto de CRM abriría otra conexión.
      expedienteService.findDisplayNameByShortCode.mockImplementation((received: unknown) =>
        received === manager
          ? Promise.resolve('Cliente por código')
          : connections.withConnection(async () => 'Cliente por código'),
      );
      // Como la base: las claves van en minúsculas aunque el id se pida en mayúsculas.
      expedienteService.findDisplayNamesByIds.mockImplementation((received: unknown) => {
        const names = new Map([[expedienteId, 'Cliente por expediente']]);
        return received === manager
          ? Promise.resolve(names)
          : connections.withConnection(async () => names);
      });
      return { connections, manager };
    }

    it('agenda con el FOR UPDATE tomado y una sola conexión', async () => {
      const { connections, manager } = setup(crmRequest);

      const result = await schedule();

      expect(result).toMatchObject({
        status: VisitRequestStatus.SCHEDULED,
        customerDisplayName: 'Cliente por expediente',
      });
      expect(manager.findOne).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
      );
      expect(usersService.findAccountStateWithManager).toHaveBeenCalledWith(manager, assigneeId);
      expect(connections.max).toBe(1);
    });

    it('lee el detalle por expediente con el manager de la transacción y una sola conexión', async () => {
      const { connections, manager } = setup(crmRequest);

      const result = await service.getVisitRequestById('vr-crm', permsOf(admin));

      expect(result.customerDisplayName).toBe('Cliente por expediente');
      expect(expedienteService.findDisplayNamesByIds.mock.calls).toEqual([
        [manager, [expedienteId]],
      ]);
      expect(expedienteService.findDisplayNamesByIds.mock.calls[0]?.[0]).toBe(manager);
      expect(connections.max).toBe(1);
    });

    it('lee el detalle por código corto con una sola conexión', async () => {
      const { connections } = setup({ ...crmRequest, expedienteId: null });

      const result = await service.getVisitRequestById('vr-crm', permsOf(admin));

      expect(result.customerDisplayName).toBe('Cliente por código');
      expect(connections.max).toBe(1);
    });

    describe.each([
      ['originRef', { expedienteId: null, originRef: expedienteId.toUpperCase() }],
      ['expedienteId', { expedienteId: expedienteId.toUpperCase() }],
    ])('con %s en mayúsculas', (_field, reference) => {
      const visitRequest = { ...crmRequest, ...reference };

      it('el detalle conserva el nombre del cliente', async () => {
        setup(visitRequest);

        await expect(service.getVisitRequestById('vr-crm', permsOf(admin))).resolves.toMatchObject({
          customerDisplayName: 'Cliente por expediente',
        });
      });

      it('agendar guarda el nombre del cliente en la OT, no la etiqueta de origen', async () => {
        const { manager } = setup(visitRequest);

        await schedule();

        expect(executionOrdersService.createFromSchedulingWithManager).toHaveBeenCalledWith(
          manager,
          TENANT_CONTEXT.tenantId,
          expect.objectContaining({ customerDisplayLabel: 'Cliente por expediente' }),
          admin,
          true,
        );
      });

      it('el listado conserva el nombre del cliente', async () => {
        const { manager } = setup(visitRequest);
        manager.createQueryBuilder.mockReturnValue(buildEntityQueryBuilder([visitRequest], 1));

        const result = await service.listVisitRequests({ page: 1, limit: 20 }, permsOf(admin));

        expect(result.items[0]?.customerDisplayName).toBe('Cliente por expediente');
      });
    });

    it.each([
      ['activa', { status: 'ACTIVE', role: UserRole.TECHNICIAN, deletedAt: null }, true],
      [
        'activa sin rol operativo',
        { status: 'ACTIVE', role: UserRole.SUPPORT, deletedAt: null },
        true,
      ],
      ['inexistente', null, false],
      ['inactiva', { status: 'INACTIVE', role: UserRole.TECHNICIAN, deletedAt: null }, false],
      [
        'eliminada',
        { status: 'ACTIVE', role: UserRole.TECHNICIAN, deletedAt: new Date('2026-05-01') },
        false,
      ],
      [
        'con rol de plataforma',
        { status: 'ACTIVE', role: PlatformRole.IWANA_SUPPORT, deletedAt: null },
        false,
      ],
    ])('persona asignada %s: aceptada o rechazada como antes', async (_case, account, accepted) => {
      const { manager } = setup(crmRequest);
      usersService.findAccountStateWithManager.mockResolvedValue(account);

      if (accepted) {
        await expect(schedule()).resolves.toMatchObject({ status: VisitRequestStatus.SCHEDULED });
        return;
      }
      await expect(schedule()).rejects.toThrow(
        new BadRequestException(
          'La persona asignada debe ser una persona activa y agendable del tenant.',
        ),
      );
      expect(manager.save).not.toHaveBeenCalled();
      expect(manager.update).not.toHaveBeenCalled();
    });
  });

  describe('ADR-120 ola 8: origen por permiso, no por rol (D-1, SR8-08)', () => {
    function crmAndAssurance(originContext: WorkOrderSourceContext) {
      return {
        id: `vr-${originContext.toLowerCase()}`,
        tenantId: TENANT_CONTEXT.tenantId,
        status: VisitRequestStatus.READY_TO_SCHEDULE,
        originContext,
        originRef: 'origen-001',
        originLabel: null,
        workType: WfmWorkType.SUPPORT,
        priority: WorkOrderPriority.NORMAL,
        title: 'Visita',
      };
    }

    function withVisitRequest(originContext: WorkOrderSourceContext) {
      const manager = buildManager({
        findOne: jest.fn().mockResolvedValue(crmAndAssurance(originContext)),
      });
      mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
        callback({ manager }),
      );
    }

    const sales = { sub: 'sales-001', role: UserRole.SALES } as never;

    it('SALES: `GET visit-requests/:id` de origen no CRM → 403', async () => {
      withVisitRequest(WorkOrderSourceContext.ASSURANCE);
      await expect(
        service.getVisitRequestById('vr-assurance', permsOf(sales)),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('SALES: `GET visit-requests/:id` de origen CRM → la solicitud', async () => {
      withVisitRequest(WorkOrderSourceContext.CRM);
      const result = await service.getVisitRequestById('vr-crm', permsOf(sales));
      expect(result.originContext).toBe(WorkOrderSourceContext.CRM);
    });

    it('sin permisos en el request (SR8-08): solo origen CRM en la ficha y en el listado', async () => {
      withVisitRequest(WorkOrderSourceContext.ASSURANCE);
      await expect(service.getVisitRequestById('vr-assurance', undefined)).rejects.toBeInstanceOf(
        ForbiddenException,
      );

      const qb = buildEntityQueryBuilder([], 0);
      const manager = buildManager({ createQueryBuilder: jest.fn().mockReturnValue(qb) });
      mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
        callback({ manager }),
      );
      await service.listVisitRequests({ page: 1, limit: 20 }, undefined);
      expect(qb.andWhere).toHaveBeenCalledWith('vr.origin_context = :salesOriginContext', {
        salesOriginContext: WorkOrderSourceContext.CRM,
      });
    });

    it('rol de empresa con `wfm.dispatch.read` sin ser NOC: ve todos los orígenes', async () => {
      const permissions = [
        ...permsOf({ role: UserRole.SALES }),
        AccessPermissionKey.WFM_DISPATCH_READ,
      ];
      withVisitRequest(WorkOrderSourceContext.ASSURANCE);
      const record = await service.getVisitRequestById('vr-assurance', permissions);
      expect(record.originContext).toBe(WorkOrderSourceContext.ASSURANCE);

      const qb = buildEntityQueryBuilder([], 0);
      const manager = buildManager({ createQueryBuilder: jest.fn().mockReturnValue(qb) });
      mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
        callback({ manager }),
      );
      await service.listVisitRequests(
        { page: 1, limit: 20, originContext: WorkOrderSourceContext.ASSURANCE },
        permissions,
      );
      expect(qb.andWhere).not.toHaveBeenCalledWith(
        'vr.origin_context = :salesOriginContext',
        expect.anything(),
      );
    });

    // H-04 (SR8-01): SALES con su plantilla opera las solicitudes de origen CRM de punta a punta.
    describe('SALES con su plantilla sobre una solicitud de origen CRM', () => {
      const salesPerms = () => permsOf({ role: UserRole.SALES });
      const crmRequest = (overrides: Record<string, unknown> = {}) => ({
        id: 'vr-crm-sales',
        tenantId: TENANT_CONTEXT.tenantId,
        status: VisitRequestStatus.READY_TO_SCHEDULE,
        originContext: WorkOrderSourceContext.CRM,
        originRef: 'exp-sales-001',
        originLabel: null,
        workType: WfmWorkType.INSTALLATION,
        priority: WorkOrderPriority.NORMAL,
        title: 'Instalación CRM',
        description: null,
        organizationSiteId: null,
        address: 'Cra 1 # 2-3',
        municipality: 'Bogotá',
        sector: 'Centro',
        latitude: null,
        longitude: null,
        requestedWindowStartAt: null,
        requestedWindowEndAt: null,
        expedienteId: null,
        subscriberId: null,
        ticketId: null,
        contractId: null,
        scheduleEventId: null,
        workOrderId: null,
        executionOrderId: null,
        retryCount: 0,
        slaDueAt: null,
        ...overrides,
      });
      function withManager(overrides: Record<string, jest.Mock> = {}) {
        const manager = buildManager({
          findOne: jest.fn().mockResolvedValue(crmRequest()),
          ...overrides,
        });
        mockRunInTenantSchema.mockImplementation(async (_ds, _schemaName, callback) =>
          callback({ manager }),
        );
        return manager;
      }

      it('PATCH context', async () => {
        const manager = withManager();
        const result = await service.updateVisitRequestContext(
          'vr-crm-sales',
          { address: 'Calle nueva 10' },
          sales,
          salesPerms(),
        );
        expect(result.originContext).toBe(WorkOrderSourceContext.CRM);
        expect(manager.update).toHaveBeenCalled();
      });

      it('POST schedule-recommendations', async () => {
        withManager();
        const result = await service.prepareVisitRequestRecommendation(
          'vr-crm-sales',
          {
            durationMinutes: 120,
            candidateUserIds: ['550e8400-e29b-41d4-a716-446655440000'],
            searchHorizonDays: 7,
            maxResults: 5,
          },
          sales,
          salesPerms(),
        );
        expect(result).toEqual(expect.objectContaining({ workType: WfmWorkType.INSTALLATION }));
      });

      it('POST schedule', async () => {
        withManager({
          save: jest
            .fn()
            .mockImplementationOnce(async (_entity, entity) => ({ id: 'se-sales', ...entity }))
            .mockImplementationOnce(async (_entity, entity) => entity),
        });
        executionOrdersService.createFromSchedulingWithManager.mockResolvedValue({
          id: 'eo-sales',
        });
        const result = await service.scheduleVisitRequest(
          'vr-crm-sales',
          {
            assignedUserId: '550e8400-e29b-41d4-a716-446655440000',
            scheduledStartAt: '2026-06-24T14:00:00.000Z',
            scheduledEndAt: '2026-06-24T16:00:00.000Z',
            createWorkOrder: false,
          },
          sales,
          salesPerms(),
        );
        expect(result.status).toBe(VisitRequestStatus.SCHEDULED);
      });

      it('POST cancel', async () => {
        withManager();
        const result = await service.cancelVisitRequest(
          'vr-crm-sales',
          { cancelReason: 'El cliente desistió' },
          sales,
          salesPerms(),
        );
        expect(result.status).toBe(VisitRequestStatus.CANCELLED);
      });

      it('POST reject', async () => {
        withManager();
        const result = await service.rejectVisitRequest(
          'vr-crm-sales',
          { rejectReason: 'Fuera de cobertura' },
          sales,
          salesPerms(),
        );
        expect(result.status).toBe(VisitRequestStatus.REJECTED);
      });
    });
  });
});
