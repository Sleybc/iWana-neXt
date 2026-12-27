import { ConflictException, ForbiddenException, Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import {
  OrganizationSite,
  OrganizationSiteCapabilityEntity,
  TenantContext,
  runInTenantSchema,
} from '@iwana/db';
import {
  AuditAction,
  BusinessHoursWeekday,
  OrganizationSiteAssignmentType,
  OrganizationSiteCapability,
  OrganizationSiteResponsibility,
  OrganizationSiteType,
} from '@iwana/shared';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AuditService } from '../audit/audit.service';
import { COMPANY_SATURDAY_CHANGED_EVENT } from './events/company-business-hours.events';
import { OrganizationService } from './organization.service';
import type { OrganizationSiteSummary } from './ports/organization-site-read.port';
import { AccessEscalationService } from '../access-control/services/access-escalation.service';
import { requestChangedFields } from '../audit/audit-changed-fields';

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db');
  return {
    ...actual,
    TenantContext: { getOrThrow: jest.fn() },
    runInTenantSchema: jest.fn(),
  };
});

describe('OrganizationService', () => {
  let service: OrganizationService;
  const auditServiceMock = { log: jest.fn() };
  const eventEmitterMock = { emitAsync: jest.fn().mockResolvedValue([]) };
  // Actor ADMIN por defecto: sin techo de anti escalada.
  const accessEscalationMock = {
    ceilingFor: jest.fn().mockResolvedValue(null),
    assertSiteScopeWithin: jest.fn(),
    assertInternalActiveUsers: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        OrganizationService,
        { provide: getDataSourceToken(), useValue: {} },
        { provide: AuditService, useValue: auditServiceMock },
        { provide: EventEmitter2, useValue: eventEmitterMock },
        { provide: AccessEscalationService, useValue: accessEscalationMock },
      ],
    }).compile();

    service = moduleRef.get(OrganizationService);

    (TenantContext.getOrThrow as jest.Mock).mockReturnValue({
      tenantId: 'tenant-test',
      schemaName: 'tenant_test',
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  function mockTenantRun<TManager extends object>(manager: TManager) {
    if (!('query' in manager)) Object.assign(manager, { query: jest.fn().mockResolvedValue([]) });
    (runInTenantSchema as jest.Mock).mockImplementation(
      async (_dataSource, _schemaName, callback: (queryRunner: { manager: TManager }) => unknown) =>
        callback({ manager }),
    );
  }

  function createSiteDetail(
    overrides: Partial<Awaited<ReturnType<OrganizationService['findOne']>>> = {},
  ) {
    return {
      id: 'site-1',
      name: 'Sede norte',
      code: 'NORTE',
      capabilities: [],
      isActive: true,
      siteType: OrganizationSiteType.OFFICE,
      address: null,
      municipality: null,
      department: null,
      country: 'CO',
      latitude: null,
      longitude: null,
      contactName: null,
      contactPhone: null,
      isPrimary: false,
      businessHoursMode: 'BASE' as const,
      businessHours: [],
      businessHoursResolved: [],
      assignments: [],
      responsibilities: [],
      createdAt: new Date('2026-05-23T00:00:00.000Z'),
      updatedAt: new Date('2026-05-23T00:00:00.000Z'),
      ...overrides,
    };
  }

  function createSiteSummary(overrides: Partial<OrganizationSiteSummary> = {}) {
    return {
      id: 'site-1',
      name: 'Sede norte',
      code: 'NORTE',
      siteType: OrganizationSiteType.OFFICE,
      address: 'Cra 10 # 10-10',
      municipality: 'Bogotá',
      department: 'Cundinamarca',
      capabilities: [],
      isActive: true,
      ...overrides,
    };
  }

  it('should return enriched summary fields in findAll', async () => {
    const siteEntity = {
      id: 'site-1',
      tenantId: 'tenant-test',
      name: 'Sede norte',
      code: 'NORTE',
      siteType: OrganizationSiteType.OFFICE,
      address: 'Cra 10 # 10-10',
      municipality: 'Bogotá',
      department: 'Cundinamarca',
      isActive: true,
    };
    const capabilityEntity = {
      siteId: 'site-1',
      capability: OrganizationSiteCapability.NOC,
      isEnabled: true,
    };
    const manager = {
      createQueryBuilder: () => ({
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[siteEntity], 1]),
      }),
      find: jest.fn().mockImplementation(async (entity) => {
        if (entity === OrganizationSiteCapabilityEntity) {
          return [capabilityEntity];
        }

        return [];
      }),
    };
    mockTenantRun(manager);

    const result = await service.findAll();

    expect(result.data).toEqual([
      createSiteSummary({
        capabilities: [OrganizationSiteCapability.NOC],
      }),
    ]);
    expect(result.meta.total).toBe(1);
    expect(result.meta.capabilities.sortableFields).toEqual([]);
  });

  it.each([
    ['Nodo Santandercito', 'NS01'],
    ['Sede Bogotá centro', 'SBC01'],
    ['!!!', 'SEDE01'],
  ])('genera el código desde %s', async (name, expectedCode) => {
    const manager = {
      query: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((_entity, value) => value),
      save: jest.fn().mockImplementation(async (_entity, value) => ({ id: 'site-1', ...value })),
    };
    mockTenantRun(manager);
    jest.spyOn(service as never, 'loadSiteDetail').mockResolvedValue(createSiteDetail() as never);
    await service.create({
      name,
      siteType: OrganizationSiteType.OFFICE,
      latitude: 4,
      longitude: -74,
      contactName: 'Contacto',
      contactPhone: '123',
    });
    expect(manager.create).toHaveBeenCalledWith(
      OrganizationSite,
      expect.objectContaining({ code: expectedCode }),
    );
  });

  it('genera un código normalizado y agrega sufijo cuando ya existe', async () => {
    const manager = {
      query: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValueOnce({ id: 'existente' }).mockResolvedValue(null),
      create: jest.fn((_entity, value) => value),
      save: jest.fn().mockImplementation(async (_entity, value) => ({ id: 'site-1', ...value })),
    };
    mockTenantRun(manager);
    jest.spyOn(service as never, 'loadSiteDetail').mockResolvedValue(createSiteDetail() as never);
    await service.create({
      name: 'Nodo Santanderíto',
      siteType: OrganizationSiteType.OFFICE,
      latitude: 4,
      longitude: -74,
      contactName: 'Contacto',
      contactPhone: '123',
    });
    expect(manager.query).toHaveBeenCalledWith(
      'SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))',
      ['organization-site-code', 'tenant-test'],
    );
    expect(manager.create).toHaveBeenCalledWith(
      OrganizationSite,
      expect.objectContaining({ code: 'NS02' }),
    );
  });

  it('should reject creating a second primary site for the tenant', async () => {
    const manager = {
      query: jest.fn().mockResolvedValue([]),
      findOne: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'site-primary', isPrimary: true }),
    };

    (runInTenantSchema as jest.Mock).mockImplementation(
      async (
        _dataSource,
        _schemaName,
        callback: (queryRunner: { manager: typeof manager }) => unknown,
      ) => callback({ manager }),
    );

    await expect(
      service.create({
        name: 'Sede norte',
        code: 'NORTE',
        siteType: OrganizationSiteType.OFFICE,
        latitude: 4.6486259,
        longitude: -74.0651466,
        contactName: 'Mesa tecnica centro',
        contactPhone: '+573001112233',
        isPrimary: true,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('should persist capabilities during create when provided', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((_entity, value) => value),
      save: jest.fn().mockImplementation(async (_entity, value) => ({
        id: 'site-1',
        ...(Array.isArray(value) ? value[0] : value),
      })),
      delete: jest.fn().mockResolvedValue(undefined),
      update: jest.fn().mockResolvedValue(undefined),
    };
    mockTenantRun(manager);

    jest
      .spyOn(service as never, 'loadSiteDetail')
      .mockResolvedValue(
        createSiteDetail({ capabilities: [OrganizationSiteCapability.NOC] }) as never,
      );

    const result = await service.create({
      name: 'Sede norte',
      code: 'NORTE',
      siteType: OrganizationSiteType.OFFICE,
      latitude: 4.6486259,
      longitude: -74.0651466,
      contactName: 'Mesa tecnica centro',
      contactPhone: '+573001112233',
      capabilities: [OrganizationSiteCapability.NOC],
    });

    expect(manager.delete).toHaveBeenCalledWith(OrganizationSiteCapabilityEntity, {
      tenantId: 'tenant-test',
      siteId: 'site-1',
    });
    expect(manager.save).toHaveBeenCalledWith(
      OrganizationSiteCapabilityEntity,
      expect.arrayContaining([
        expect.objectContaining({
          tenantId: 'tenant-test',
          siteId: 'site-1',
          capability: OrganizationSiteCapability.NOC,
          isEnabled: true,
        }),
      ]),
    );
    expect(auditServiceMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.CREATE,
        newValue: expect.objectContaining({
          capabilities: [OrganizationSiteCapability.NOC],
        }),
      }),
    );
    expect(result.capabilities).toEqual([OrganizationSiteCapability.NOC]);
  });

  it('should persist capabilities during update when provided', async () => {
    const existingSite = {
      id: 'site-1',
      tenantId: 'tenant-test',
      name: 'Sede norte',
      code: 'NORTE',
      siteType: OrganizationSiteType.OFFICE,
      address: null,
      municipality: null,
      department: null,
      country: 'CO',
      latitude: null,
      longitude: null,
      isPrimary: false,
      isActive: true,
      updatedAt: new Date('2026-05-23T00:00:00.000Z'),
    };
    const manager = {
      findOne: jest.fn().mockResolvedValueOnce(existingSite).mockResolvedValueOnce(existingSite),
      create: jest.fn((_entity, value) => value),
      save: jest.fn().mockImplementation(async (_entity, value) => value),
      delete: jest.fn().mockResolvedValue(undefined),
      update: jest.fn().mockResolvedValue(undefined),
    };
    mockTenantRun(manager);

    jest
      .spyOn(service as never, 'loadSiteDetail')
      .mockResolvedValueOnce(
        createSiteDetail({ capabilities: [OrganizationSiteCapability.CUSTOMER_SERVICE] }) as never,
      )
      .mockResolvedValueOnce(
        createSiteDetail({ capabilities: [OrganizationSiteCapability.TECH_DISPATCH] }) as never,
      );

    const result = await service.update('site-1', {
      expectedUpdatedAt: '2026-05-23T00:00:00.000Z',
      capabilities: [OrganizationSiteCapability.TECH_DISPATCH],
    });

    expect(manager.delete).toHaveBeenCalledWith(OrganizationSiteCapabilityEntity, {
      tenantId: 'tenant-test',
      siteId: 'site-1',
    });
    expect(manager.save).toHaveBeenCalledWith(
      OrganizationSiteCapabilityEntity,
      expect.arrayContaining([
        expect.objectContaining({
          tenantId: 'tenant-test',
          siteId: 'site-1',
          capability: OrganizationSiteCapability.TECH_DISPATCH,
          isEnabled: true,
        }),
      ]),
    );
    expect(auditServiceMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.UPDATE,
        oldValue: expect.objectContaining({
          capabilities: [OrganizationSiteCapability.CUSTOMER_SERVICE],
        }),
        newValue: expect.objectContaining({
          capabilities: [OrganizationSiteCapability.TECH_DISPATCH],
        }),
      }),
    );
    expect(result.capabilities).toEqual([OrganizationSiteCapability.TECH_DISPATCH]);
  });

  it('should preserve capabilities during update when omitted', async () => {
    const existingSite = {
      id: 'site-1',
      tenantId: 'tenant-test',
      name: 'Sede norte',
      code: 'NORTE',
      siteType: OrganizationSiteType.OFFICE,
      address: null,
      municipality: null,
      department: null,
      country: 'CO',
      latitude: null,
      longitude: null,
      isPrimary: false,
      isActive: true,
      updatedAt: new Date('2026-05-23T00:00:00.000Z'),
    };
    const manager = {
      findOne: jest.fn().mockResolvedValue(existingSite),
      create: jest.fn((_entity, value) => value),
      save: jest.fn().mockImplementation(async (_entity, value) => value),
      delete: jest.fn().mockResolvedValue(undefined),
      update: jest.fn().mockResolvedValue(undefined),
    };
    mockTenantRun(manager);

    jest
      .spyOn(service as never, 'loadSiteDetail')
      .mockResolvedValueOnce(
        createSiteDetail({ capabilities: [OrganizationSiteCapability.CUSTOMER_SERVICE] }) as never,
      )
      .mockResolvedValueOnce(
        createSiteDetail({ capabilities: [OrganizationSiteCapability.CUSTOMER_SERVICE] }) as never,
      );

    await service.update('site-1', {
      expectedUpdatedAt: '2026-05-23T00:00:00.000Z',
      name: 'Sede norte actualizada',
    });

    expect(manager.delete).not.toHaveBeenCalledWith(OrganizationSiteCapabilityEntity, {
      tenantId: 'tenant-test',
      siteId: 'site-1',
    });
    expect(manager.save).toHaveBeenCalledWith(
      OrganizationSite,
      expect.objectContaining({ name: 'Sede norte actualizada' }),
    );
  });

  it('should clear capabilities during update when provided as empty array', async () => {
    const existingSite = {
      id: 'site-1',
      tenantId: 'tenant-test',
      name: 'Sede norte',
      code: 'NORTE',
      siteType: OrganizationSiteType.OFFICE,
      address: null,
      municipality: null,
      department: null,
      country: 'CO',
      latitude: null,
      longitude: null,
      isPrimary: false,
      isActive: true,
      updatedAt: new Date('2026-05-23T00:00:00.000Z'),
    };
    const manager = {
      findOne: jest.fn().mockResolvedValueOnce(existingSite).mockResolvedValueOnce(existingSite),
      create: jest.fn((_entity, value) => value),
      save: jest.fn().mockImplementation(async (_entity, value) => value),
      delete: jest.fn().mockResolvedValue(undefined),
      update: jest.fn().mockResolvedValue(undefined),
    };
    mockTenantRun(manager);

    jest
      .spyOn(service as never, 'loadSiteDetail')
      .mockResolvedValueOnce(
        createSiteDetail({ capabilities: [OrganizationSiteCapability.TECH_DISPATCH] }) as never,
      )
      .mockResolvedValueOnce(createSiteDetail({ capabilities: [] }) as never);

    const result = await service.update('site-1', {
      expectedUpdatedAt: '2026-05-23T00:00:00.000Z',
      capabilities: [],
    });

    expect(manager.delete).toHaveBeenCalledWith(OrganizationSiteCapabilityEntity, {
      tenantId: 'tenant-test',
      siteId: 'site-1',
    });
    expect(manager.save).not.toHaveBeenCalledWith(
      OrganizationSiteCapabilityEntity,
      expect.any(Array),
    );
    expect(result.capabilities).toEqual([]);
  });

  it('should persist coordinates and site contact during create', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((_entity, value) => value),
      save: jest.fn().mockImplementation(async (_entity, value) => ({
        id: 'site-1',
        ...(Array.isArray(value) ? value[0] : value),
      })),
      delete: jest.fn().mockResolvedValue(undefined),
    };
    mockTenantRun(manager);

    jest.spyOn(service as never, 'loadSiteDetail').mockResolvedValue(
      createSiteDetail({
        latitude: 4.6486259,
        longitude: -74.0651466,
        contactName: 'Mesa tecnica centro',
        contactPhone: '+573001112233',
      }) as never,
    );

    const result = await service.create({
      name: 'Sede norte',
      code: 'NORTE',
      siteType: OrganizationSiteType.OFFICE,
      latitude: 4.6486259,
      longitude: -74.0651466,
      contactName: 'Mesa tecnica centro',
      contactPhone: '+573001112233',
    });

    expect(manager.save).toHaveBeenCalledWith(
      OrganizationSite,
      expect.objectContaining({
        contactName: 'Mesa tecnica centro',
        contactPhone: '+573001112233',
      }),
    );
    expect(result.contactName).toBe('Mesa tecnica centro');
    expect(result.contactPhone).toBe('+573001112233');
  });

  it('should persist contact fields during update when provided', async () => {
    const existingSite = {
      id: 'site-1',
      tenantId: 'tenant-test',
      name: 'Sede norte',
      code: 'NORTE',
      siteType: OrganizationSiteType.OFFICE,
      address: null,
      municipality: null,
      department: null,
      country: 'CO',
      latitude: null,
      longitude: null,
      isPrimary: false,
      isActive: true,
      updatedAt: new Date('2026-05-23T00:00:00.000Z'),
    };
    const manager = {
      findOne: jest.fn().mockResolvedValue(existingSite),
      create: jest.fn((_entity, value) => value),
      save: jest.fn().mockImplementation(async (_entity, value) => value),
      delete: jest.fn().mockResolvedValue(undefined),
      update: jest.fn().mockResolvedValue(undefined),
    };
    mockTenantRun(manager);

    jest
      .spyOn(service as never, 'loadSiteDetail')
      .mockResolvedValueOnce(
        createSiteDetail({
          contactName: 'Contacto anterior',
          contactPhone: '+571234567',
        }) as never,
      )
      .mockResolvedValueOnce(
        createSiteDetail({
          contactName: 'Mesa tecnica actualizada',
          contactPhone: '+573009998877',
        }) as never,
      );

    const result = await service.update('site-1', {
      expectedUpdatedAt: '2026-05-23T00:00:00.000Z',
      contactName: 'Mesa tecnica actualizada',
      contactPhone: '+573009998877',
    });

    expect(result.contactName).toBe('Mesa tecnica actualizada');
    expect(result.contactPhone).toBe('+573009998877');
  });

  describe('anti escalada en asignaciones y responsables de sede (RF-ACC-27)', () => {
    const siteId = 'site-1';
    function mockTransaction(scopeCount: number) {
      const manager = {
        findOne: jest.fn().mockResolvedValue({ id: siteId, tenantId: 'tenant-test' }),
        find: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(scopeCount),
        save: jest.fn(),
        create: jest.fn(),
      };
      (runInTenantSchema as jest.Mock).mockImplementation(
        async (_ds, _schema, callback: (qr: { manager: typeof manager }) => unknown) =>
          callback({ manager }),
      );
      return manager;
    }

    afterEach(() => {
      accessEscalationMock.ceilingFor.mockResolvedValue(null);
      accessEscalationMock.assertSiteScopeWithin.mockReset();
    });

    it('entrega a la regla común el actor, los usuarios y si el actor tiene alcance en la sede', async () => {
      const manager = mockTransaction(1);
      const ceiling = new Set(['settings.read']);
      accessEscalationMock.ceilingFor.mockResolvedValue(ceiling);
      accessEscalationMock.assertSiteScopeWithin.mockImplementation(() => {
        throw new ForbiddenException({ code: 'FORBIDDEN' });
      });

      await expect(
        service.replaceAssignments(
          siteId,
          {
            assignments: [
              { userId: 'otro', assignmentType: OrganizationSiteAssignmentType.SUPERVISOR },
            ],
          },
          { userId: 'actor', actorType: 'tenant' },
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(accessEscalationMock.ceilingFor).toHaveBeenCalledWith(manager, 'tenant-test', {
        id: 'actor',
        type: 'tenant',
      });
      expect(accessEscalationMock.assertSiteScopeWithin).toHaveBeenCalledWith(ceiling, {
        actorId: 'actor',
        userIds: ['otro'],
        actorHasSiteScope: true,
      });
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('sin alcance propio en la sede, los responsables tampoco se conceden', async () => {
      mockTransaction(0);
      accessEscalationMock.ceilingFor.mockResolvedValue(new Set());

      await service
        .replaceResponsibilities(
          siteId,
          {
            responsibilities: [
              { userId: 'otro', responsibility: OrganizationSiteResponsibility.FIELD_OPERATIONS },
            ],
          },
          { userId: 'actor', actorType: 'tenant' },
        )
        .catch(() => undefined);

      expect(accessEscalationMock.assertSiteScopeWithin).toHaveBeenCalledWith(new Set(), {
        actorId: 'actor',
        userIds: ['otro'],
        actorHasSiteScope: false,
      });
    });
  });

  // ADR-120 ola 3, D-5(a) y SR3-04: la anti escalada evalúa el delta completo del reemplazo, con la
  // regla real de Control de Acceso (no su doble) y antes de cualquier escritura.
  describe('SR3-04: delta del reemplazo de asignaciones y responsables', () => {
    const siteId = 'site-1';
    const actor = { userId: 'actor', actorType: 'tenant' as const };
    let realService: OrganizationService;
    let manager: {
      findOne: jest.Mock;
      find: jest.Mock;
      count: jest.Mock;
      save: jest.Mock;
      create: jest.Mock;
    };

    async function build(options: { previousUserIds: string[]; actorScopeCount: number }) {
      const moduleRef = await Test.createTestingModule({
        providers: [
          OrganizationService,
          { provide: getDataSourceToken(), useValue: {} },
          { provide: AuditService, useValue: auditServiceMock },
          {
            provide: AccessEscalationService,
            // Actor que no es ADMIN: su techo son los permisos que le da su perfil.
            useValue: new AccessEscalationService({
              computeForUserWithin: jest.fn().mockResolvedValue(['organization.sites.read']),
            } as never),
          },
        ],
      }).compile();
      realService = moduleRef.get(OrganizationService);
      jest
        .spyOn(realService as never, 'loadSiteDetail')
        .mockResolvedValue(createSiteDetail() as never);
      manager = {
        findOne: jest.fn(async (entity: { name?: string }) =>
          entity?.name === 'User'
            ? { id: 'actor', role: 'SUPPORT', status: 'ACTIVE' }
            : { id: siteId, tenantId: 'tenant-test' },
        ),
        // Los usuarios consultados por B-16 son todos elegibles; lo demás son las asignaciones previas.
        find: jest.fn(
          async (entity: { name?: string }, query?: { where?: { id?: { value: string[] } } }) =>
            entity?.name === 'User'
              ? (query?.where?.id?.value ?? []).map((id) => ({
                  id,
                  role: 'SUPPORT',
                  status: 'ACTIVE',
                }))
              : options.previousUserIds.map((userId) => ({
                  userId,
                  isActive: true,
                  validTo: null,
                })),
        ),
        count: jest.fn().mockResolvedValue(options.actorScopeCount),
        save: jest.fn(),
        create: jest.fn((_entity: unknown, value: unknown) => value),
      };
      mockTenantRun(manager);
    }

    const replaceAssignments = (
      userIds: string[],
      context: { userId?: string; actorType?: 'tenant' | 'platform' } | undefined,
    ) =>
      realService.replaceAssignments(
        siteId,
        {
          assignments: userIds.map((userId) => ({
            userId,
            assignmentType: OrganizationSiteAssignmentType.SUPERVISOR,
          })),
        },
        context,
      );
    const replaceResponsibilities = (
      userIds: string[],
      context: { userId?: string; actorType?: 'tenant' | 'platform' } | undefined,
    ) =>
      realService.replaceResponsibilities(
        siteId,
        {
          responsibilities: userIds.map((userId) => ({
            userId,
            responsibility: OrganizationSiteResponsibility.FIELD_OPERATIONS,
          })),
        },
        context,
      );

    describe.each([
      ['replaceAssignments', replaceAssignments],
      ['replaceResponsibilities', replaceResponsibilities],
    ] as const)('%s', (_name, replace) => {
      it('con lista vacía y asignaciones propias: 403 y ninguna escritura', async () => {
        await build({ previousUserIds: ['actor', 'otro'], actorScopeCount: 1 });

        await expect(replace([], actor)).rejects.toBeInstanceOf(ForbiddenException);

        expect(manager.save).not.toHaveBeenCalled();
      });

      it('la baja de otro usuario con alcance propio en la sede pasa', async () => {
        await build({ previousUserIds: ['otro'], actorScopeCount: 1 });

        await expect(replace([], actor)).resolves.toBeDefined();

        expect(manager.save).toHaveBeenCalled();
      });

      it('la baja de otro usuario sin alcance propio en la sede se deniega', async () => {
        await build({ previousUserIds: ['otro'], actorScopeCount: 0 });

        await expect(replace([], actor)).rejects.toBeInstanceOf(ForbiddenException);

        expect(manager.save).not.toHaveBeenCalled();
      });

      it('sin actor se deniega siempre, también con lista vacía', async () => {
        await build({ previousUserIds: ['otro'], actorScopeCount: 1 });

        await expect(replace([], undefined)).rejects.toBeInstanceOf(ForbiddenException);
        await expect(replace(['otro'], { userId: null as never })).rejects.toBeInstanceOf(
          ForbiddenException,
        );

        expect(manager.save).not.toHaveBeenCalled();
      });

      it('el ADMIN no tiene techo: vacía la lista aunque tenga asignaciones propias', async () => {
        await build({ previousUserIds: ['actor'], actorScopeCount: 0 });
        manager.findOne.mockImplementation(async (entity: { name?: string }) =>
          entity?.name === 'User'
            ? { id: 'actor', role: 'ADMIN', status: 'ACTIVE' }
            : { id: siteId, tenantId: 'tenant-test' },
        );

        await expect(replace([], actor)).resolves.toBeDefined();
      });

      // Ola 7 (P-5 opción A, SR7-08): la plataforma ya no está exenta; su techo es el catálogo
      // `ASSIGNABLE`, sin claves de gobierno. Las rutas de Organización no admiten plataforma por audiencia.
      it('la plataforma ya no queda exenta: su techo es el catálogo ASSIGNABLE (SR7-08)', async () => {
        await build({ previousUserIds: ['actor'], actorScopeCount: 0 });

        await expect(
          replace([], { userId: 'plataforma', actorType: 'platform' }),
        ).rejects.toBeInstanceOf(ForbiddenException);
      });
    });
  });

  // ADR-120 ola 3, D-5(b) y SR3-03: con la clave solo en alcance de sede no se toca el código ni la
  // sede primaria, y el 409 no revela códigos de otras sedes.
  describe('SR3-03: código y sede primaria solo con la clave de toda la empresa', () => {
    const siteId = 'site-1';
    const existing = {
      id: siteId,
      tenantId: 'tenant-test',
      name: 'Sede norte',
      code: 'NORTE',
      isPrimary: false,
      isActive: true,
      updatedAt: new Date('2026-05-23T00:00:00.000Z'),
    };
    let manager: { findOne: jest.Mock; save: jest.Mock; query: jest.Mock; delete: jest.Mock };

    function arrange(ceiling: Set<string> | null | Error) {
      manager = {
        findOne: jest.fn().mockResolvedValue(existing),
        save: jest.fn().mockImplementation(async (_entity, value) => value),
        query: jest.fn().mockResolvedValue([]),
        delete: jest.fn(),
      };
      mockTenantRun(manager);
      if (ceiling instanceof Error) accessEscalationMock.ceilingFor.mockRejectedValue(ceiling);
      else accessEscalationMock.ceilingFor.mockResolvedValue(ceiling);
      jest.spyOn(service as never, 'loadSiteDetail').mockResolvedValue(createSiteDetail() as never);
    }
    const siteProfile = new Set(['organization.sites.read']);
    const codeQueries = () =>
      manager.findOne.mock.calls.filter(
        ([, options]: [unknown, { where?: { code?: string } }]) =>
          options?.where?.code !== undefined,
      );

    afterEach(() => accessEscalationMock.ceilingFor.mockResolvedValue(null));

    it('con perfil de sede y el mismo código: 403 y ninguna consulta por código', async () => {
      arrange(siteProfile);

      await expect(
        service.update(
          siteId,
          { code: 'NORTE', expectedUpdatedAt: '2026-05-23T00:00:00.000Z' },
          { userId: 'actor', actorType: 'tenant' },
        ),
      ).rejects.toMatchObject({ response: { code: 'ORGANIZATION_SITE_SCOPE_FIELD_FORBIDDEN' } });

      expect(codeQueries()).toHaveLength(0);
      expect(manager.query).not.toHaveBeenCalled();
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('con perfil de sede, isPrimary en el cuerpo responde 403 aunque no cambie', async () => {
      arrange(siteProfile);

      await expect(
        service.update(
          siteId,
          { isPrimary: false, expectedUpdatedAt: '2026-05-23T00:00:00.000Z' },
          { userId: 'actor', actorType: 'tenant' },
        ),
      ).rejects.toMatchObject({ response: { code: 'ORGANIZATION_SITE_SCOPE_FIELD_FORBIDDEN' } });

      expect(manager.findOne).not.toHaveBeenCalled();
    });

    it('con perfil de sede el resto de la sede sí se edita', async () => {
      arrange(siteProfile);

      await expect(
        service.update(
          siteId,
          { name: 'Sede norte 2', expectedUpdatedAt: '2026-05-23T00:00:00.000Z' },
          { userId: 'actor', actorType: 'tenant' },
        ),
      ).resolves.toBeDefined();
    });

    it('si el cálculo de permisos de empresa falla, se deniega', async () => {
      arrange(new Error('sin conexión'));

      await expect(
        service.update(
          siteId,
          { code: 'OTRO', expectedUpdatedAt: '2026-05-23T00:00:00.000Z' },
          { userId: 'actor', actorType: 'tenant' },
        ),
      ).rejects.toMatchObject({ response: { code: 'ORGANIZATION_SITE_SCOPE_FIELD_FORBIDDEN' } });
    });

    it('sin actor se deniega', async () => {
      arrange(null);

      await expect(
        service.update(siteId, { code: 'OTRO', expectedUpdatedAt: '2026-05-23T00:00:00.000Z' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it.each([
      ['con la clave de toda la empresa', new Set(['organization.sites.manage'])],
      ['siendo ADMIN o plataforma (sin techo)', null],
    ])('%s y código repetido: 409', async (_label, ceiling) => {
      arrange(ceiling);
      manager.findOne
        .mockResolvedValueOnce(existing)
        .mockResolvedValueOnce({ ...existing, id: 'site-2', code: 'SUR' });

      await expect(
        service.update(
          siteId,
          { code: 'SUR', expectedUpdatedAt: '2026-05-23T00:00:00.000Z' },
          { userId: 'actor', actorType: 'tenant' },
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('replaceCompanyHours — sábado hábil para PQR (spec 2026-11-29 §3.7)', () => {
    const saturday = (isOpen: boolean) => ({
      tenantId: 'tenant-test',
      weekday: BusinessHoursWeekday.SATURDAY,
      isOpen,
      opensAt: isOpen ? '08:00:00' : null,
      closesAt: isOpen ? '12:00:00' : null,
    });
    const monday = {
      tenantId: 'tenant-test',
      weekday: BusinessHoursWeekday.MONDAY,
      isOpen: true,
      opensAt: '08:00:00',
      closesAt: '17:00:00',
    };

    function mockHours(previous: object[], after: object[]) {
      const find = jest.fn().mockResolvedValueOnce(previous).mockResolvedValueOnce(after);
      mockTenantRun({
        find,
        delete: jest.fn(),
        save: jest.fn(),
        create: jest.fn((_entity, payload) => payload),
      });
    }

    // La decisión sale del horario leído antes y después de guardar, no del DTO.
    const dtoFor = (loaded: object[]) =>
      ({ businessHours: [], expectedBusinessHours: loaded }) as never;

    it('emite el cambio del sábado tras guardar cuando pasa de cerrado a abierto', async () => {
      mockHours([monday, saturday(false)], [monday, saturday(true)]);

      await service.replaceCompanyHours(dtoFor([monday, saturday(false)]));

      expect(eventEmitterMock.emitAsync).toHaveBeenCalledWith(COMPANY_SATURDAY_CHANGED_EVENT, {
        tenantId: 'tenant-test',
        schemaName: 'tenant_test',
      });
    });

    it('emite también al cerrar el sábado', async () => {
      mockHours([monday, saturday(true)], [monday]);

      await service.replaceCompanyHours(dtoFor([monday, saturday(true)]));

      expect(eventEmitterMock.emitAsync).toHaveBeenCalledTimes(1);
    });

    it('emite con el sábado abierto aunque no cambie: guardar de nuevo repara un evento perdido', async () => {
      mockHours([monday, saturday(true)], [{ ...monday, closesAt: '18:00:00' }, saturday(true)]);

      await service.replaceCompanyHours(dtoFor([monday, saturday(true)]));

      expect(eventEmitterMock.emitAsync).toHaveBeenCalledWith(COMPANY_SATURDAY_CHANGED_EVENT, {
        tenantId: 'tenant-test',
        schemaName: 'tenant_test',
      });
    });

    it('no emite si el sábado sigue cerrado', async () => {
      mockHours([monday, saturday(false)], [{ ...monday, closesAt: '18:00:00' }]);

      await service.replaceCompanyHours(dtoFor([monday, saturday(false)]));

      expect(eventEmitterMock.emitAsync).not.toHaveBeenCalled();
    });

    it('un fallo del recálculo no revierte el horario guardado', async () => {
      mockHours([monday], [monday, saturday(true)]);
      eventEmitterMock.emitAsync.mockRejectedValueOnce(new Error('fallo'));

      const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      await expect(service.replaceCompanyHours(dtoFor([monday]))).resolves.toHaveLength(2);
      expect(logError).toHaveBeenCalledWith(
        expect.stringContaining(
          'organization.company_saturday_listener_failed tenantId=tenant-test',
        ),
      );
      logError.mockRestore();
      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({ entityType: 'organization_company_business_hours' }),
      );
    });
  });

  describe('getExceptions: filtro por la sede que marca @SiteScopedPermissions (S-10)', () => {
    it('con sede solo lee las de esa sede y las de empresa; nunca las de otra sede', async () => {
      const find = jest.fn().mockResolvedValue([]);
      mockTenantRun({ find });

      await service.getExceptions('site-a');

      const where = find.mock.calls[0]?.[1]?.where as Array<Record<string, unknown>>;
      expect(where).toHaveLength(2);
      expect(where[0]).toEqual({ tenantId: 'tenant-test', organizationSiteId: 'site-a' });
      expect(where[1]?.['tenantId']).toBe('tenant-test');
      expect(where[1]?.['organizationSiteId']).toMatchObject({ _type: 'isNull' });
    });
  });

  describe('auditoría: campos cambiados de una sede', () => {
    it.each([
      ['campo ordinario', { name: 'Sede sur' }, ['name']],
      ['desactivar', { isActive: false }, ['isActive']],
      ['mismo valor', { name: 'Sede norte', isActive: true }, []],
    ])('%s', async (_name, dto, expected) => {
      const site = createSiteDetail();
      mockTenantRun({
        findOne: jest.fn().mockResolvedValue({ ...site, tenantId: 'tenant-test' }),
        save: jest.fn(async (_entity, value) => value),
      });
      jest
        .spyOn(service as never, 'loadSiteDetail')
        .mockResolvedValueOnce(site as never)
        .mockResolvedValueOnce(createSiteDetail(dto) as never);

      const body = { ...dto, expectedUpdatedAt: '2026-05-23T00:00:00.000Z' };
      const result = await service.update('site-1', body);

      expect(requestChangedFields(body, result)).toEqual(expected);
    });
  });
});
