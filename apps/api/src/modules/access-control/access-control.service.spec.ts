import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import {
  AccessPermissionCatalog,
  AccessProfile,
  AccessProfilePermission,
  TenantContext,
  UserAccessProfile,
  runInTenantSchema,
} from '@iwana/db';
import {
  ACCESS_CONTROL_ERROR_CODES,
  ADMIN_ONLY_PERMISSION_KEYS,
  AccessPermissionAvailability,
  AccessPermissionCatalogVersion,
  AccessPermissionKey,
  UserRole,
  SECTION_CHANGED,
  type UpdateAccessProfileRequest,
} from '@iwana/shared';
import { replaceProfilePermissionsSchema } from './dto/access-control.dto';
import { AuditService } from '../audit/audit.service';
import { AccessControlService } from './access-control.service';
import { requestChangedFields } from '../audit/audit-changed-fields';
import { AccessGovernanceService } from './services/access-governance.service';
import { EffectivePermissionsService } from './services/effective-permissions.service';
import { AccessEscalationService } from './services/access-escalation.service';
import { SUSPENSION_CEILINGS } from './access-control.constants';
import { OLA4_232_CEILINGS } from '../../../../../packages/database/src/migrations/tenant/232_access_tasks_assurance_keys';
import { OLA5_233_CEILINGS } from '../../../../../packages/database/src/migrations/tenant/233_access_crm_keys';
import { OLA6_234_CEILINGS } from '../../../../../packages/database/src/migrations/tenant/234_access_commercial_keys';
import { OLA7_235_CEILINGS } from '../../../../../packages/database/src/migrations/tenant/235_access_governance_keys';
import { OLA8_236_CEILINGS } from '../../../../../packages/database/src/migrations/tenant/236_access_wfm_search_keys';

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db');
  return {
    ...actual,
    TenantContext: { getOrThrow: jest.fn() },
    runInTenantSchema: jest.fn(),
  };
});

describe('AccessControlService', () => {
  let service: AccessControlService;

  beforeEach(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AccessControlService,
        { provide: getDataSourceToken(), useValue: {} },
        { provide: AuditService, useValue: { log: jest.fn() } },
        { provide: AccessGovernanceService, useValue: { assertAdminRemains: jest.fn() } },
        {
          // Actor ADMIN: sin techo; las pruebas propias de la anti escalada viven en su spec.
          provide: AccessEscalationService,
          useValue: {
            ceilingFor: jest.fn().mockResolvedValue(null),
            assertKeysWithin: jest.fn(),
            assertUsersWithin: jest.fn(),
          },
        },
        {
          provide: EffectivePermissionsService,
          useValue: {
            invalidateUserPermissions: jest.fn().mockResolvedValue(undefined),
            invalidateUsersPermissions: jest.fn().mockResolvedValue(undefined),
            invalidateByProfile: jest.fn().mockResolvedValue(undefined),
            invalidateByProfiles: jest.fn().mockResolvedValue(undefined),
            computeForUserWithin: jest.fn().mockResolvedValue([]),
          },
        },
      ],
    }).compile();

    service = moduleRef.get(AccessControlService);

    (TenantContext.getOrThrow as jest.Mock).mockReturnValue({
      tenantId: 'tenant-test',
      schemaName: 'tenant_test',
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should seed MOD00_ACCESS_V2 idempotently when listing permissions', async () => {
    const existingCatalogRows = [
      {
        tenantId: 'tenant-test',
        permissionKey: AccessPermissionKey.SETTINGS_READ,
        moduleKey: 'settings',
        action: 'read',
        description: 'Ver centro de Configuración',
        catalogVersion: AccessPermissionCatalogVersion.MOD00_ACCESS_V1,
        availability: AccessPermissionAvailability.ASSIGNABLE,
        isSystem: true,
        isActive: false,
      },
    ];
    const catalogRows = [{ ...existingCatalogRows[0], isActive: true }];

    const manager = {
      find: jest.fn().mockResolvedValueOnce(existingCatalogRows).mockResolvedValueOnce(catalogRows),
      create: jest.fn((_entity, value) => value),
      save: jest.fn().mockResolvedValue(undefined),
    };

    (runInTenantSchema as jest.Mock).mockImplementation(
      async (
        _dataSource,
        _schemaName,
        callback: (queryRunner: { manager: typeof manager }) => unknown,
      ) => callback({ manager }),
    );

    const result = await service.listPermissions();

    expect(manager.save).toHaveBeenCalledTimes(1);
    expect(manager.save).toHaveBeenCalledWith(
      AccessPermissionCatalog,
      expect.arrayContaining([
        expect.objectContaining({
          permissionKey: AccessPermissionKey.SETTINGS_READ,
          isActive: true,
        }),
      ]),
    );
    expect(result.version).toBe(AccessPermissionCatalogVersion.MOD00_ACCESS_V2);
    expect(result.permissions[0]?.isActive).toBe(true);
    expect(result.permissions).toEqual(catalogRows);
    // El catálogo pasa de 100 claves: con tope, el editor de roles perdería las últimas.
    expect(manager.find.mock.calls.at(-1)?.[1]).not.toHaveProperty('take');
  });

  it('should exclude inactive profiles when listing profiles', async () => {
    const activeProfile = {
      id: 'profile-active',
      tenantId: 'tenant-test',
      name: 'Perfil activo',
      description: 'Perfil vigente.',
      baseRoleConstraint: UserRole.NOC,
      scopeSiteId: null,
      isSystem: false,
      isActive: true,
      createdAt: new Date('2026-05-25T00:00:00.000Z'),
      updatedAt: new Date('2026-05-25T00:00:00.000Z'),
    };
    const existingTemplates = [
      {
        id: 'template-admin',
        tenantId: 'tenant-test',
        name: 'Administrador general',
        description: 'Plantilla estándar para administración general (MOD00_ACCESS_V2).',
        baseRoleConstraint: UserRole.ADMIN,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
      {
        id: 'template-noc',
        tenantId: 'tenant-test',
        name: 'Acceso estándar NOC',
        description: 'Plantilla estándar NOC (MOD00_ACCESS_V2).',
        baseRoleConstraint: UserRole.NOC,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
      {
        id: 'template-support',
        tenantId: 'tenant-test',
        name: 'Acceso estándar Soporte',
        description: 'Plantilla estándar Soporte (MOD00_ACCESS_V2).',
        baseRoleConstraint: UserRole.SUPPORT,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
      {
        id: 'template-tech',
        tenantId: 'tenant-test',
        name: 'Acceso estándar Técnico',
        description: 'Plantilla estándar Técnico (MOD00_ACCESS_V2).',
        baseRoleConstraint: UserRole.TECHNICIAN,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
      {
        id: 'template-contractor',
        tenantId: 'tenant-test',
        name: 'Acceso estándar Contratista',
        description: 'Plantilla estándar Contratista (MOD00_ACCESS_V2).',
        baseRoleConstraint: UserRole.CONTRACTOR,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
      {
        id: 'template-auditor',
        tenantId: 'tenant-test',
        name: 'Acceso estándar Auditoría',
        description: 'Plantilla estándar Auditoría (MOD00_ACCESS_V2).',
        baseRoleConstraint: UserRole.AUDITOR,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
    ];

    const manager = {
      find: jest.fn(async (entity: unknown, options?: { where?: Record<string, unknown> }) => {
        if (entity === AccessPermissionCatalog) {
          return Object.values(AccessPermissionKey).map((permissionKey) => ({
            tenantId: 'tenant-test',
            permissionKey,
            moduleKey: 'mock',
            action: 'mock',
            description: String(permissionKey),
            catalogVersion: AccessPermissionCatalogVersion.MOD00_ACCESS_V1,
            availability: AccessPermissionAvailability.ASSIGNABLE,
            isSystem: true,
            isActive: true,
          }));
        }

        if (entity === AccessProfile) {
          if (Array.isArray(options?.where) || (options?.where && 'name' in options.where)) {
            return existingTemplates;
          }

          if (options?.where && 'isActive' in options.where) {
            expect(options.where).toMatchObject({ tenantId: 'tenant-test', isActive: true });
            return [activeProfile];
          }

          return [activeProfile];
        }

        if (entity === AccessProfilePermission) {
          return [];
        }

        return [];
      }),
      create: jest.fn((_entity, value) => value),
      delete: jest.fn().mockResolvedValue(undefined),
      query: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (entity, value) => {
        if (entity === AccessProfile || entity === AccessPermissionCatalog) return value;
        return value;
      }),
    };

    (runInTenantSchema as jest.Mock).mockImplementation(
      async (
        _dataSource,
        _schemaName,
        callback: (queryRunner: { manager: typeof manager }) => unknown,
      ) => callback({ manager }),
    );

    const result = await service.listProfiles();

    expect(result).toEqual([
      expect.objectContaining({ id: 'profile-active', name: 'Perfil activo', isActive: true }),
    ]);
    // Contrato v1.1: la lista expone la clave de plantilla estándar (nula en un rol propio).
    expect(result[0]).toHaveProperty('standardTemplateRole', null);
  });

  it('contrato v1.1: listProfiles marca la plantilla estándar con su categoría', async () => {
    const template = {
      id: 'tpl-tech',
      tenantId: 'tenant-test',
      name: 'Acceso estándar Técnico',
      description: 'Para agenda y trabajo de campo.',
      baseRoleConstraint: UserRole.TECHNICIAN,
      standardTemplateRole: UserRole.TECHNICIAN,
      purpose: 'Ejecutar el trabajo de campo en el domicilio de los clientes.',
      scopeSiteId: null,
      isSystem: true,
      isActive: true,
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    };
    const manager = {
      find: jest.fn(async (entity: unknown, options?: { where?: Record<string, unknown> }) => {
        if (entity === AccessPermissionCatalog) {
          return Object.values(AccessPermissionKey).map((permissionKey) => ({
            permissionKey,
            availability: AccessPermissionAvailability.ASSIGNABLE,
            personalData: false,
            isActive: true,
          }));
        }
        return entity === AccessProfile && options?.where && 'isActive' in options.where
          ? [template]
          : [];
      }),
      create: jest.fn((_entity, value) => value),
      delete: jest.fn().mockResolvedValue(undefined),
      query: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (_entity, value) => value),
    };
    (runInTenantSchema as jest.Mock).mockImplementation(
      async (_ds, _schema, callback: (qr: { manager: typeof manager }) => unknown) =>
        callback({ manager }),
    );

    const [view] = await service.listProfiles();

    expect(view).toMatchObject({ id: 'tpl-tech', standardTemplateRole: UserRole.TECHNICIAN });
  });

  it('should seed system templates when listing profiles for a tenant without roles', async () => {
    const savedProfiles = [
      {
        id: 'template-admin',
        tenantId: 'tenant-test',
        name: 'Administrador general',
        description: 'Plantilla estándar para administración general (MOD00_ACCESS_V2).',
        baseRoleConstraint: UserRole.ADMIN,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
      {
        id: 'template-noc',
        tenantId: 'tenant-test',
        name: 'Acceso estándar NOC',
        description: 'Plantilla estándar NOC (MOD00_ACCESS_V2).',
        baseRoleConstraint: UserRole.NOC,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
      {
        id: 'template-support',
        tenantId: 'tenant-test',
        name: 'Acceso estándar Soporte',
        description: 'Plantilla estándar Soporte (MOD00_ACCESS_V2).',
        baseRoleConstraint: UserRole.SUPPORT,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
      {
        id: 'template-sales',
        tenantId: 'tenant-test',
        name: 'Acceso estándar Comercial',
        description: 'Plantilla estándar Comercial (MOD00_ACCESS_V2).',
        baseRoleConstraint: UserRole.SALES,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
      {
        id: 'template-tech',
        tenantId: 'tenant-test',
        name: 'Acceso estándar Técnico',
        description: 'Plantilla estándar Técnico (MOD00_ACCESS_V2).',
        baseRoleConstraint: UserRole.TECHNICIAN,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
      {
        id: 'template-accountant',
        tenantId: 'tenant-test',
        name: 'Acceso estándar Contable',
        description: 'Plantilla estándar Contable (MOD00_ACCESS_V2).',
        baseRoleConstraint: UserRole.ACCOUNTANT,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
      {
        id: 'template-hr',
        tenantId: 'tenant-test',
        name: 'Acceso estándar RRHH',
        description: 'Plantilla estándar RRHH (MOD00_ACCESS_V2).',
        baseRoleConstraint: UserRole.HR,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
      {
        id: 'template-contractor',
        tenantId: 'tenant-test',
        name: 'Acceso estándar Contratista',
        description: 'Plantilla estándar Contratista (MOD00_ACCESS_V2).',
        baseRoleConstraint: UserRole.CONTRACTOR,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
      {
        id: 'template-auditor',
        tenantId: 'tenant-test',
        name: 'Acceso estándar Auditoría',
        description: 'Plantilla estándar Auditoría (MOD00_ACCESS_V2).',
        baseRoleConstraint: UserRole.AUDITOR,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
    ];

    let profileReadCount = 0;
    const manager = {
      find: jest.fn(async (entity: unknown) => {
        if (entity === AccessPermissionCatalog) {
          return Object.values(AccessPermissionKey).map((permissionKey) => ({
            tenantId: 'tenant-test',
            permissionKey,
            moduleKey: 'mock',
            action: 'mock',
            description: String(permissionKey),
            catalogVersion: AccessPermissionCatalogVersion.MOD00_ACCESS_V1,
            availability: AccessPermissionAvailability.ASSIGNABLE,
            isSystem: true,
            isActive: true,
          }));
        }

        if (entity === AccessProfile) {
          profileReadCount += 1;
          return profileReadCount === 1 ? [] : savedProfiles;
        }

        if (entity === AccessProfilePermission) {
          return [];
        }

        return [];
      }),
      create: jest.fn((_entity, value) => value),
      delete: jest.fn().mockResolvedValue(undefined),
      query: jest.fn().mockResolvedValue([]),
      save: jest
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(savedProfiles)
        .mockResolvedValue(undefined),
    };

    (runInTenantSchema as jest.Mock).mockImplementation(
      async (
        _dataSource,
        _schemaName,
        callback: (queryRunner: { manager: typeof manager }) => unknown,
      ) => callback({ manager }),
    );

    const result = await service.listProfiles();

    expect(manager.save).toHaveBeenNthCalledWith(
      2,
      AccessProfile,
      expect.arrayContaining([
        expect.objectContaining({ name: 'Administrador general', isSystem: true }),
        expect.objectContaining({ name: 'Acceso estándar NOC', isSystem: true }),
        expect.objectContaining({ name: 'Acceso estándar Soporte', isSystem: true }),
        expect.objectContaining({ name: 'Acceso estándar Comercial', isSystem: true }),
        expect.objectContaining({ name: 'Acceso estándar Técnico', isSystem: true }),
        expect.objectContaining({ name: 'Acceso estándar Contable', isSystem: true }),
        expect.objectContaining({ name: 'Acceso estándar RRHH', isSystem: true }),
        expect.objectContaining({ name: 'Acceso estándar Contratista', isSystem: true }),
        expect.objectContaining({ name: 'Acceso estándar Auditoría', isSystem: true }),
      ]),
    );
    expect(result).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Administrador general', isSystem: true }),
        expect.objectContaining({ name: 'Acceso estándar NOC', isSystem: true }),
        expect.objectContaining({ name: 'Acceso estándar Soporte', isSystem: true }),
        expect.objectContaining({ name: 'Acceso estándar Comercial', isSystem: true }),
        expect.objectContaining({ name: 'Acceso estándar Técnico', isSystem: true }),
        expect.objectContaining({ name: 'Acceso estándar Contable', isSystem: true }),
        expect.objectContaining({ name: 'Acceso estándar RRHH', isSystem: true }),
        expect.objectContaining({ name: 'Acceso estándar Contratista', isSystem: true }),
        expect.objectContaining({ name: 'Acceso estándar Auditoría', isSystem: true }),
      ]),
    );
  });

  it('should reactivate inactive system templates when listing profiles', async () => {
    const reactivatedTemplate = {
      id: 'template-admin',
      tenantId: 'tenant-test',
      name: 'Administrador general',
      description: 'descripcion vieja',
      baseRoleConstraint: UserRole.ADMIN,
      scopeSiteId: 'legacy-site',
      isSystem: false,
      isActive: false,
      createdAt: new Date('2026-05-25T00:00:00.000Z'),
      updatedAt: new Date('2026-05-25T00:00:00.000Z'),
    };
    const activeTemplates = [
      {
        id: 'template-noc',
        tenantId: 'tenant-test',
        name: 'Acceso estándar NOC',
        description: 'Plantilla estándar NOC (MOD00_ACCESS_V2).',
        baseRoleConstraint: UserRole.NOC,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
      {
        id: 'template-support',
        tenantId: 'tenant-test',
        name: 'Soporte inicial',
        description: 'Plantilla inicial para soporte operativo.',
        baseRoleConstraint: UserRole.SUPPORT,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
      {
        id: 'template-tech',
        tenantId: 'tenant-test',
        name: 'Técnico de campo',
        description: 'Plantilla inicial para agenda y ejecucion de trabajo de campo.',
        baseRoleConstraint: UserRole.TECHNICIAN,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
      {
        id: 'template-contractor',
        tenantId: 'tenant-test',
        name: 'Contratista',
        description: 'Plantilla inicial para operacion de campo limitada.',
        baseRoleConstraint: UserRole.CONTRACTOR,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
      {
        id: 'template-auditor',
        tenantId: 'tenant-test',
        name: 'Auditor',
        description: 'Plantilla inicial de consulta para auditoría.',
        baseRoleConstraint: UserRole.AUDITOR,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
    ];
    const visibleProfiles = [
      {
        ...reactivatedTemplate,
        description: 'Plantilla estándar para administración general (MOD00_ACCESS_V2).',
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
      },
      ...activeTemplates,
    ];

    const manager = {
      find: jest.fn(async (entity: unknown, options?: { where?: Record<string, unknown> }) => {
        if (entity === AccessPermissionCatalog) {
          return Object.values(AccessPermissionKey).map((permissionKey) => ({
            tenantId: 'tenant-test',
            permissionKey,
            moduleKey: 'mock',
            action: 'mock',
            description: String(permissionKey),
            catalogVersion: AccessPermissionCatalogVersion.MOD00_ACCESS_V1,
            availability: AccessPermissionAvailability.ASSIGNABLE,
            isSystem: true,
            isActive: true,
          }));
        }

        if (entity === AccessProfile) {
          if (Array.isArray(options?.where) || (options?.where && 'name' in options.where)) {
            return [reactivatedTemplate, ...activeTemplates];
          }

          if (options?.where && 'isActive' in options.where) {
            return visibleProfiles;
          }
        }

        if (entity === AccessProfilePermission) {
          return [];
        }

        return [];
      }),
      create: jest.fn((_entity, value) => value),
      delete: jest.fn().mockResolvedValue(undefined),
      query: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (entity, value) => {
        if (entity === AccessProfile) {
          return value;
        }

        return undefined;
      }),
    };

    (runInTenantSchema as jest.Mock).mockImplementation(
      async (
        _dataSource,
        _schemaName,
        callback: (queryRunner: { manager: typeof manager }) => unknown,
      ) => callback({ manager }),
    );

    const result = await service.listProfiles();

    expect(manager.save).toHaveBeenCalled();
    expect(result).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'template-admin',
          isSystem: true,
          isActive: true,
        }),
      ]),
    );
  });

  it('should refresh active system templates when canonical copy changes', async () => {
    const staleTemplate = {
      id: 'template-admin',
      tenantId: 'tenant-test',
      name: 'Administrador general',
      description: 'Plantilla vieja',
      baseRoleConstraint: UserRole.ADMIN,
      scopeSiteId: null,
      isSystem: true,
      isActive: true,
      createdAt: new Date('2026-05-25T00:00:00.000Z'),
      updatedAt: new Date('2026-05-25T00:00:00.000Z'),
    };

    const refreshedTemplate = {
      ...staleTemplate,
      description: 'Plantilla estándar para administración general (MOD00_ACCESS_V2).',
    };

    const manager = {
      find: jest.fn(async (entity: unknown, options?: { where?: Record<string, unknown> }) => {
        if (entity === AccessPermissionCatalog) {
          return Object.values(AccessPermissionKey).map((permissionKey) => ({
            tenantId: 'tenant-test',
            permissionKey,
            moduleKey: 'mock',
            action: 'mock',
            description: String(permissionKey),
            catalogVersion: AccessPermissionCatalogVersion.MOD00_ACCESS_V1,
            availability: AccessPermissionAvailability.ASSIGNABLE,
            isSystem: true,
            isActive: true,
          }));
        }

        if (entity === AccessProfile) {
          if (Array.isArray(options?.where) || (options?.where && 'name' in options.where)) {
            return [staleTemplate];
          }

          if (options?.where && 'isActive' in options.where) {
            return [refreshedTemplate];
          }
        }

        if (entity === AccessProfilePermission) {
          return [];
        }

        return [];
      }),
      create: jest.fn((_entity, value) => value),
      delete: jest.fn().mockResolvedValue(undefined),
      query: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (entity, value) => {
        if (entity === AccessProfile) {
          return value;
        }

        return undefined;
      }),
    };

    (runInTenantSchema as jest.Mock).mockImplementation(
      async (
        _dataSource,
        _schemaName,
        callback: (queryRunner: { manager: typeof manager }) => unknown,
      ) => callback({ manager }),
    );

    const result = await service.listProfiles();

    expect(manager.save).toHaveBeenCalled();
    expect(result).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'template-admin',
          description: 'Plantilla estándar para administración general (MOD00_ACCESS_V2).',
        }),
      ]),
    );
  });

  it('should repair system template permissions without reinserting ADMIN_ONLY keys', async () => {
    const timestamp = new Date('2026-05-25T00:00:00.000Z');
    const existingTemplates = [
      {
        id: 'template-admin',
        tenantId: 'tenant-test',
        name: 'Administrador general',
        description: 'Plantilla estándar para administración general (MOD00_ACCESS_V2).',
        baseRoleConstraint: UserRole.ADMIN,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      },
      {
        id: 'template-noc',
        tenantId: 'tenant-test',
        name: 'Monitoreo operativo',
        description: 'Plantilla inicial para monitoreo operativo.',
        baseRoleConstraint: UserRole.NOC,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      },
      {
        id: 'template-support',
        tenantId: 'tenant-test',
        name: 'Soporte inicial',
        description: 'Plantilla inicial para soporte operativo.',
        baseRoleConstraint: UserRole.SUPPORT,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      },
      {
        id: 'template-tech',
        tenantId: 'tenant-test',
        name: 'Técnico de campo',
        description: 'Plantilla inicial para agenda y ejecucion de trabajo de campo.',
        baseRoleConstraint: UserRole.TECHNICIAN,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      },
      {
        id: 'template-contractor',
        tenantId: 'tenant-test',
        name: 'Contratista',
        description: 'Plantilla inicial para operacion de campo limitada.',
        baseRoleConstraint: UserRole.CONTRACTOR,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      },
      {
        id: 'template-auditor',
        tenantId: 'tenant-test',
        name: 'Auditor',
        description: 'Plantilla inicial de consulta para auditoría.',
        baseRoleConstraint: UserRole.AUDITOR,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    ];

    const manager = {
      find: jest.fn(
        async (
          entity: unknown,
          options?: { where?: Record<string, unknown> | Record<string, unknown>[] },
        ) => {
          if (entity === AccessPermissionCatalog) {
            return Object.values(AccessPermissionKey).map((permissionKey) => ({
              tenantId: 'tenant-test',
              permissionKey,
              moduleKey: 'mock',
              action: 'mock',
              description: String(permissionKey),
              catalogVersion: AccessPermissionCatalogVersion.MOD00_ACCESS_V1,
              availability: AccessPermissionAvailability.ASSIGNABLE,
              isSystem: true,
              isActive: true,
            }));
          }

          if (entity === AccessProfile) {
            return existingTemplates;
          }

          if (entity === AccessProfilePermission) {
            if (
              options?.where &&
              !Array.isArray(options.where) &&
              options.where.profileId === 'template-admin'
            ) {
              return [];
            }

            return [];
          }

          return [];
        },
      ),
      create: jest.fn((_entity, value) => value),
      delete: jest.fn().mockResolvedValue(undefined),
      query: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (_entity, value) => value),
    };

    (runInTenantSchema as jest.Mock).mockImplementation(
      async (
        _dataSource,
        _schemaName,
        callback: (queryRunner: { manager: typeof manager }) => unknown,
      ) => callback({ manager }),
    );

    await service.listProfiles();

    expect(manager.delete).toHaveBeenCalledWith(AccessProfilePermission, {
      tenantId: 'tenant-test',
      profileId: 'template-admin',
    });
    expect(manager.save).toHaveBeenCalledWith(
      AccessProfilePermission,
      expect.arrayContaining([
        expect.objectContaining({
          tenantId: 'tenant-test',
          profileId: 'template-admin',
          permissionKey: AccessPermissionKey.SETTINGS_READ,
        }),
      ]),
    );
    // «Administrador general» lleva solo ASSIGNABLE: la resincronización no reinserta el gobierno (SR-2).
    const adminTemplateKeys = manager.save.mock.calls
      .filter(([entity]) => entity === AccessProfilePermission)
      .flatMap(([, rows]) => rows as Array<{ profileId: string; permissionKey: string }>)
      .filter((row) => row.profileId === 'template-admin')
      .map((row) => row.permissionKey);
    expect(adminTemplateKeys.length).toBeGreaterThan(0);
    for (const key of ADMIN_ONLY_PERMISSION_KEYS) expect(adminTemplateKeys).not.toContain(key);
  });

  it('should allow assignable permissions outside the base role baseline for custom profiles', async () => {
    const savedProfile = {
      id: 'profile-custom',
      tenantId: 'tenant-test',
      name: 'Perfil NOC ampliado',
      description: null,
      baseRoleConstraint: UserRole.NOC,
      scopeSiteId: null,
      isSystem: false,
      isActive: true,
      createdAt: new Date('2026-05-25T00:00:00.000Z'),
      updatedAt: new Date('2026-05-25T00:00:00.000Z'),
    };

    const manager = {
      find: jest.fn(async (entity: unknown, options?: { where?: Record<string, unknown> }) => {
        if (entity === AccessPermissionCatalog) {
          if (options?.where && 'permissionKey' in options.where) {
            return [
              {
                tenantId: 'tenant-test',
                permissionKey: AccessPermissionKey.SETTINGS_MANAGE,
                moduleKey: 'settings',
                action: 'manage',
                description: 'Administrar la configuración general',
                catalogVersion: AccessPermissionCatalogVersion.MOD00_ACCESS_V1,
                availability: AccessPermissionAvailability.ASSIGNABLE,
                isSystem: true,
                isActive: true,
              },
            ];
          }

          return [];
        }

        if (entity === AccessProfilePermission) {
          return [
            {
              tenantId: 'tenant-test',
              profileId: 'profile-custom',
              permissionKey: AccessPermissionKey.SETTINGS_MANAGE,
            },
          ];
        }

        return [];
      }),
      save: jest.fn(async (entity, value) => {
        if (entity === AccessProfile) {
          return savedProfile;
        }

        return value;
      }),
      findOne: jest.fn(async (_entity, options?: { where?: Record<string, unknown> }) => {
        if (options?.where && 'name' in options.where) {
          return null;
        }

        return savedProfile;
      }),
      create: jest.fn((_entity, value) => value),
      delete: jest.fn().mockResolvedValue(undefined),
    };

    (runInTenantSchema as jest.Mock).mockImplementation(
      async (
        _dataSource,
        _schemaName,
        callback: (queryRunner: { manager: typeof manager }) => unknown,
      ) => callback({ manager }),
    );

    const result = await service.createProfile({
      name: 'Perfil NOC ampliado',
      baseRoleConstraint: UserRole.NOC,
      permissionKeys: [AccessPermissionKey.SETTINGS_MANAGE],
    });

    expect(result.permissions).toEqual([AccessPermissionKey.SETTINGS_MANAGE]);
    expect(manager.delete).toHaveBeenCalledWith(AccessProfilePermission, {
      tenantId: 'tenant-test',
      profileId: 'profile-custom',
    });
  });

  function mockCatalogManager(catalog: Array<Record<string, unknown>>) {
    const manager = {
      find: jest.fn(async (entity: unknown, options?: { where?: Record<string, unknown> }) =>
        entity === AccessPermissionCatalog && options?.where && 'isActive' in options.where
          ? catalog
          : [],
      ),
      save: jest.fn(async (_entity, value) => value),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((_entity, value) => value),
      delete: jest.fn().mockResolvedValue(undefined),
    };
    (runInTenantSchema as jest.Mock).mockImplementation(
      async (
        _dataSource,
        _schemaName,
        callback: (queryRunner: { manager: typeof manager }) => unknown,
      ) => callback({ manager }),
    );
    return manager;
  }

  it.each([UserRole.ADMIN, UserRole.SUPPORT, null])(
    'should reject every ADMIN_ONLY key in a company role with ACCESS_PERMISSION_ADMIN_ONLY (category %s)',
    async (baseRoleConstraint) => {
      for (const permissionKey of ADMIN_ONLY_PERMISSION_KEYS) {
        const manager = mockCatalogManager([
          { permissionKey, availability: AccessPermissionAvailability.ADMIN_ONLY, isActive: true },
        ]);

        await expect(
          service.createProfile({
            name: 'Rol con gobierno',
            baseRoleConstraint,
            permissionKeys: [permissionKey],
            purpose: 'Administrar el acceso de los usuarios internos',
          }),
        ).rejects.toMatchObject({
          response: { code: ACCESS_CONTROL_ERROR_CODES.PERMISSION_ADMIN_ONLY },
        });
        expect(manager.save).not.toHaveBeenCalledWith(AccessProfile, expect.anything());
      }
    },
  );

  it('ola 7, D-5: un rol de empresa con tenant.settings.manage se rechaza aunque el catálogo la marque ASSIGNABLE', async () => {
    expect(ADMIN_ONLY_PERMISSION_KEYS).toContain(AccessPermissionKey.TENANT_SETTINGS_MANAGE);
    const manager = mockCatalogManager([
      {
        permissionKey: AccessPermissionKey.TENANT_SETTINGS_MANAGE,
        availability: AccessPermissionAvailability.ASSIGNABLE,
        isActive: true,
      },
    ]);

    await expect(
      service.createProfile({
        name: 'Rol con ajustes de la empresa',
        baseRoleConstraint: UserRole.SUPPORT,
        permissionKeys: [AccessPermissionKey.TENANT_SETTINGS_MANAGE],
        purpose: 'Administrar los ajustes generales de la empresa',
      }),
    ).rejects.toMatchObject({
      response: { code: ACCESS_CONTROL_ERROR_CODES.PERMISSION_ADMIN_ONLY },
    });
    expect(manager.save).not.toHaveBeenCalledWith(AccessProfile, expect.anything());
  });

  it('should reject an ADMIN_ONLY key even if a stale catalog row still says ASSIGNABLE', async () => {
    mockCatalogManager([
      {
        permissionKey: AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
        availability: AccessPermissionAvailability.ASSIGNABLE,
        isActive: true,
      },
    ]);

    await expect(
      service.createProfile({
        name: 'Rol con asignación',
        permissionKeys: [AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE],
      }),
    ).rejects.toMatchObject({
      response: { code: ACCESS_CONTROL_ERROR_CODES.PERMISSION_ADMIN_ONLY },
    });
  });

  it('should require a purpose when a company role includes a personal-data permission', async () => {
    const catalog = [
      {
        permissionKey: AccessPermissionKey.CRM_SUBSCRIBERS_READ,
        availability: AccessPermissionAvailability.ASSIGNABLE,
        personalData: true,
        isActive: true,
      },
    ];
    mockCatalogManager(catalog);

    for (const purpose of [undefined, null, '   ']) {
      await expect(
        service.createProfile({
          name: 'Consulta de suscriptores',
          permissionKeys: [AccessPermissionKey.CRM_SUBSCRIBERS_READ],
          purpose,
        }),
      ).rejects.toMatchObject({
        response: { code: ACCESS_CONTROL_ERROR_CODES.PROFILE_PURPOSE_REQUIRED },
      });
    }
  });

  it('should create a company role without category when it declares its purpose', async () => {
    const manager = mockCatalogManager([
      {
        permissionKey: AccessPermissionKey.CRM_SUBSCRIBERS_READ,
        availability: AccessPermissionAvailability.ASSIGNABLE,
        personalData: true,
        isActive: true,
      },
    ]);
    const purpose = 'Consultar la ficha de los clientes que atiende la mesa de ayuda';
    manager.findOne.mockImplementation(async (_entity, options?: { where?: object }) =>
      options?.where && 'name' in options.where
        ? null
        : {
            id: 'profile-new',
            name: 'Consulta',
            baseRoleConstraint: null,
            purpose,
            isSystem: false,
            isActive: true,
          },
    );

    const result = await service.createProfile({
      name: 'Consulta',
      permissionKeys: [AccessPermissionKey.CRM_SUBSCRIBERS_READ],
      purpose,
    });

    expect(manager.save).toHaveBeenCalledWith(
      AccessProfile,
      expect.objectContaining({ baseRoleConstraint: null, purpose, isSystem: false }),
    );
    expect(result.purpose).toBe(purpose);
    // Contrato v1.1: un rol propio no es plantilla estándar.
    expect(result.standardTemplateRole).toBeNull();
  });

  it('should reject ADMIN_ONLY keys when replacing the permissions of a system template', async () => {
    const manager = mockCatalogManager([
      {
        permissionKey: AccessPermissionKey.USERS_MANAGE,
        availability: AccessPermissionAvailability.ADMIN_ONLY,
        isActive: true,
      },
    ]);
    manager.findOne.mockResolvedValue({
      id: 'template-admin',
      name: 'Administrador general',
      baseRoleConstraint: UserRole.ADMIN,
      purpose: 'Administrar la operación completa de la empresa y su personal.',
      isSystem: true,
      isActive: true,
    });

    await expect(
      service.replaceProfilePermissions('template-admin', {
        expectedPermissionKeys: [],
        permissionKeys: [AccessPermissionKey.USERS_MANAGE],
      }),
    ).rejects.toMatchObject({
      response: { code: ACCESS_CONTROL_ERROR_CODES.PERMISSION_ADMIN_ONLY },
    });
    expect(manager.delete).not.toHaveBeenCalled();
  });

  describe('B-13/F-22: las claves wfm.dispatch.* solo se conceden a nivel de empresa', () => {
    const SITE_ID = '00000000-0000-4000-8000-000000000001';
    const DISPATCH_KEYS = [
      AccessPermissionKey.WFM_DISPATCH_READ,
      AccessPermissionKey.WFM_DISPATCH_MANAGE,
    ];
    const catalog = DISPATCH_KEYS.map((permissionKey) => ({
      permissionKey,
      availability: AccessPermissionAvailability.ASSIGNABLE,
      personalData: false,
      isActive: true,
    }));
    const companyWideRejection = {
      response: { code: ACCESS_CONTROL_ERROR_CODES.PERMISSION_COMPANY_WIDE_ONLY },
    };

    it('crear un rol de sede con una clave de despacho se rechaza con 400 y no guarda', async () => {
      const manager = mockCatalogManager(catalog);

      await expect(
        service.createProfile({
          name: 'Despacho de sede',
          permissionKeys: [AccessPermissionKey.WFM_DISPATCH_READ],
          scopeSiteId: SITE_ID,
        }),
      ).rejects.toMatchObject({ status: 400, ...companyWideRejection });
      expect(manager.save).not.toHaveBeenCalledWith(AccessProfile, expect.anything());
    });

    it('crear un rol de sede sin claves de despacho, o uno de empresa con ellas, no se rechaza', async () => {
      const manager = mockCatalogManager(catalog);
      manager.findOne.mockImplementation(async (_entity, options?: { where?: object }) =>
        options?.where && 'name' in options.where
          ? null
          : { id: 'profile-new', isSystem: false, isActive: true },
      );

      await service.createProfile({ name: 'Sede vacía', permissionKeys: [], scopeSiteId: SITE_ID });
      await service.createProfile({ name: 'Empresa', permissionKeys: DISPATCH_KEYS });

      expect(manager.save).toHaveBeenCalledWith(
        AccessProfile,
        expect.objectContaining({ name: 'Empresa', scopeSiteId: null }),
      );
    });

    it('reemplazar los permisos de un rol de sede con una clave de despacho se rechaza antes de borrar', async () => {
      const manager = mockCatalogManager(catalog);
      manager.findOne.mockResolvedValue({
        id: 'profile-site',
        isSystem: false,
        isActive: true,
        baseRoleConstraint: null,
        purpose: null,
        scopeSiteId: SITE_ID,
      });

      await expect(
        service.replaceProfilePermissions('profile-site', {
          expectedPermissionKeys: [],
          permissionKeys: [AccessPermissionKey.WFM_DISPATCH_MANAGE],
        }),
      ).rejects.toMatchObject(companyWideRejection);
      expect(manager.delete).not.toHaveBeenCalled();
    });

    it('reactivar un rol de sede inactivo que conserva claves de despacho se rechaza (SECD7-01)', async () => {
      const manager = mockCatalogManager(catalog);
      manager.findOne.mockResolvedValue({
        id: 'profile-site-off',
        name: 'Despacho de sede',
        isSystem: false,
        isActive: false,
        baseRoleConstraint: null,
        purpose: null,
        scopeSiteId: SITE_ID,
      });
      jest
        .spyOn(service as unknown as { loadProfileView: () => Promise<unknown> }, 'loadProfileView')
        .mockResolvedValue({ permissions: DISPATCH_KEYS, standardTemplateRole: null });

      await expect(
        service.updateProfile('profile-site-off', { isActive: true }),
      ).rejects.toMatchObject(companyWideRejection);
      expect(manager.save).not.toHaveBeenCalledWith(AccessProfile, expect.anything());
    });

    describe('un rol de sede anterior que ya trae wfm.dispatch.read', () => {
      function legacySiteProfile() {
        const manager = mockCatalogManager(catalog);
        manager.findOne.mockResolvedValue({
          id: 'profile-legacy',
          name: 'Despacho de sede',
          isSystem: false,
          isActive: true,
          baseRoleConstraint: null,
          purpose: null,
          scopeSiteId: SITE_ID,
        });
        jest
          .spyOn(
            service as unknown as { loadProfileView: () => Promise<unknown> },
            'loadProfileView',
          )
          .mockResolvedValue({
            permissions: [AccessPermissionKey.WFM_DISPATCH_READ],
            standardTemplateRole: null,
          });
        return manager;
      }

      it.each([
        ['renombrarlo', { name: 'Despacho renombrado' }],
        ['desactivarlo', { isActive: false }],
        ['quitarle la sede', { scopeSiteId: null }],
      ])('se puede %s', async (_caso, dto) => {
        const manager = legacySiteProfile();

        await service.updateProfile('profile-legacy', dto);

        expect(manager.save).toHaveBeenCalledWith(
          AccessProfile,
          expect.objectContaining({ id: 'profile-legacy' }),
        );
      });

      it('reemplazar sus permisos sin la clave pasa', async () => {
        const manager = legacySiteProfile();

        await service.replaceProfilePermissions('profile-legacy', {
          expectedPermissionKeys: [AccessPermissionKey.WFM_DISPATCH_READ],
          permissionKeys: [],
        });

        expect(manager.delete).toHaveBeenCalled();
      });

      it('reemplazarlos manteniendo la clave da 400', async () => {
        const manager = legacySiteProfile();

        await expect(
          service.replaceProfilePermissions('profile-legacy', {
            expectedPermissionKeys: [],
            permissionKeys: [AccessPermissionKey.WFM_DISPATCH_READ],
          }),
        ).rejects.toMatchObject({ status: 400, ...companyWideRejection });
        expect(manager.delete).not.toHaveBeenCalled();
      });
    });

    it('fijar una sede a un rol que ya trae claves de despacho se rechaza; renombrarlo sin tocar la sede no', async () => {
      const manager = mockCatalogManager(catalog);
      const profile = {
        id: 'profile-company',
        name: 'Despacho',
        isSystem: false,
        isActive: true,
        baseRoleConstraint: null,
        purpose: null,
        scopeSiteId: null,
      };
      manager.findOne.mockResolvedValue(profile);
      jest
        .spyOn(service as unknown as { loadProfileView: () => Promise<unknown> }, 'loadProfileView')
        .mockResolvedValue({ permissions: DISPATCH_KEYS, standardTemplateRole: null });

      await expect(
        service.updateProfile('profile-company', { scopeSiteId: SITE_ID }),
      ).rejects.toMatchObject(companyWideRejection);
      expect(manager.save).not.toHaveBeenCalledWith(AccessProfile, expect.anything());

      await service.updateProfile('profile-company', { name: 'Despacho general' });
      expect(manager.save).toHaveBeenCalledWith(
        AccessProfile,
        expect.objectContaining({ name: 'Despacho general' }),
      );
    });
  });

  describe('confirmación de suspensiones D7.4 (ADR-120 ola 2, SR2-05)', () => {
    const NETWORK_KEYS = [
      AccessPermissionKey.NETWORK_CATALOG_READ,
      AccessPermissionKey.NETWORK_PROVISIONING_EXECUTE,
    ];

    function confirmationManager(existingKeys: AccessPermissionKey[]) {
      const manager = {
        find: jest.fn(async (entity: unknown): Promise<unknown[]> => {
          if (entity === AccessProfile) return [{ id: 'profile-162', isActive: true }];
          if (entity === AccessProfilePermission) {
            return [...existingKeys, AccessPermissionKey.SETTINGS_READ].map((permissionKey) => ({
              profileId: 'profile-162',
              permissionKey,
            }));
          }
          return [];
        }),
        findOne: jest.fn(async (entity: unknown) =>
          entity === AccessProfile
            ? {
                id: 'profile-162',
                name: 'Acceso estándar Aprovisionamiento',
                baseRoleConstraint: UserRole.NOC,
                purpose: 'Operar el aprovisionamiento de red de los clientes.',
                isSystem: true,
                isActive: true,
              }
            : { id: 'tech-1', role: UserRole.TECHNICIAN },
        ),
        save: jest.fn(async (_entity, value) => value),
        create: jest.fn((_entity, value) => value),
        delete: jest.fn().mockResolvedValue(undefined),
        query: jest.fn().mockResolvedValue([]),
      };
      (runInTenantSchema as jest.Mock).mockImplementation(
        async (_ds, _schema, callback: (qr: { manager: typeof manager }) => unknown) =>
          callback({ manager }),
      );
      return manager;
    }

    it('asignar el perfil levanta la suspensión de sus claves antes de calcular el delta auditado', async () => {
      const manager = confirmationManager(NETWORK_KEYS);
      const effective = (
        service as unknown as {
          effectivePermissionsService: { computeForUserWithin: jest.Mock };
        }
      ).effectivePermissionsService;

      await service.replaceUserProfiles(
        'tech-1',
        { profileIds: ['profile-162'] },
        { userId: 'admin' },
      );

      expect(manager.query).toHaveBeenCalledTimes(1);
      const [sql, params] = manager.query.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('DELETE FROM access_permission_suspensions');
      expect(params).toEqual(['tenant-test', ['tech-1'], NETWORK_KEYS]);
      // Antes del «después» (segunda lectura de permisos efectivos), para que el delta lo muestre.
      const deleteOrder = manager.query.mock.invocationCallOrder[0]!;
      const afterOrder = effective.computeForUserWithin.mock.invocationCallOrder.at(-1)!;
      expect(deleteOrder).toBeLessThan(afterOrder);
    });

    it('sin claves suspendibles en el perfil asignado no toca las suspensiones', async () => {
      const manager = confirmationManager([]);
      await service.replaceUserProfiles(
        'tech-1',
        { profileIds: ['profile-162'] },
        { userId: 'admin' },
      );
      expect(manager.query).not.toHaveBeenCalled();
    });

    it('auditoría: nombra accessProfiles solo si cambian las asignaciones', async () => {
      const manager = confirmationManager([]);
      const assign = () =>
        service.replaceUserProfiles('tech-1', { profileIds: ['profile-162'] }, { userId: 'admin' });

      const added = await assign();
      expect(requestChangedFields({ profileIds: ['profile-162'] }, added)).toEqual([
        'accessProfiles',
      ]);

      const baseFind = manager.find.getMockImplementation()!;
      manager.find.mockImplementation(async (entity: unknown) =>
        entity === UserAccessProfile
          ? [{ userId: 'tech-1', profileId: 'profile-162', isActive: true, validTo: null }]
          : baseFind(entity),
      );
      expect(requestChangedFields({ profileIds: ['profile-162'] }, await assign())).toEqual([]);
    });

    describe('edición simultánea (spec 2026-12-26 §15)', () => {
      const loaded = [
        AccessPermissionKey.NETWORK_CATALOG_READ,
        AccessPermissionKey.NETWORK_PROVISIONING_READ,
      ];
      // `confirmationManager` añade SETTINGS_READ a las claves guardadas.
      const stored = [...loaded, AccessPermissionKey.SETTINGS_READ];

      it.each([
        ['falta una clave que hay', loaded],
        ['sobra una que ya no está', [...stored, AccessPermissionKey.NETWORK_PROVISIONING_EXECUTE]],
        ['otra clave', [...loaded, AccessPermissionKey.NETWORK_PROVISIONING_EXECUTE]],
      ])('409 sin escribir ni auditar si %s', async (_case, expectedPermissionKeys) => {
        const manager = confirmationManager(loaded);
        const auditLog = jest.spyOn(
          (service as unknown as { auditService: AuditService }).auditService,
          'log',
        );

        await expect(
          service.replaceProfilePermissions('profile-162', {
            permissionKeys: [],
            expectedPermissionKeys,
          }),
        ).rejects.toMatchObject({ status: 409, response: { code: SECTION_CHANGED } });

        expect(manager.delete).not.toHaveBeenCalled();
        expect(manager.save).not.toHaveBeenCalledWith(AccessProfilePermission, expect.anything());
        expect(auditLog).not.toHaveBeenCalled();
      });

      it('el orden no cuenta y la fila del perfil se bloquea', async () => {
        const manager = confirmationManager(loaded);

        await service.replaceProfilePermissions('profile-162', {
          permissionKeys: [],
          expectedPermissionKeys: [...stored].reverse(),
        });

        expect(manager.findOne).toHaveBeenCalledWith(
          AccessProfile,
          expect.objectContaining({ lock: { mode: 'for_no_key_update' } }),
        );
      });

      it('400 sin expectedPermissionKeys', () => {
        const body = { permissionKeys: [] };
        expect(replaceProfilePermissionsSchema.safeParse(body).success).toBe(false);
        expect(
          replaceProfilePermissionsSchema.safeParse({ ...body, expectedPermissionKeys: [] })
            .success,
        ).toBe(true);
      });
    });

    describe('datos del perfil, edición simultánea (spec 2026-12-26 §15)', () => {
      const stored = {
        id: 'profile-162',
        name: 'Soporte de zona ',
        description: '',
        baseRoleConstraint: UserRole.NOC,
        purpose: null,
        scopeSiteId: null,
        isSystem: false,
        isActive: true,
      };

      function profileManager() {
        const manager = confirmationManager([]);
        // Con la clave guardada en el catálogo, cambiar categoría o finalidad llega a comparar.
        const baseFind = manager.find.getMockImplementation()!;
        manager.find.mockImplementation(async (entity: unknown) =>
          entity === AccessPermissionCatalog
            ? [
                {
                  permissionKey: AccessPermissionKey.SETTINGS_READ,
                  availability: AccessPermissionAvailability.ASSIGNABLE,
                  isActive: true,
                  personalData: false,
                },
              ]
            : baseFind(entity),
        );
        (manager.findOne as jest.Mock).mockImplementation(async (entity, options?: unknown) => {
          const where = (options as { where?: { name?: string } } | undefined)?.where;
          return entity === AccessProfile && !where?.name ? { ...stored } : null;
        });
        const auditLog = jest.spyOn(
          (service as unknown as { auditService: AuditService }).auditService,
          'log',
        );
        const invalidate = jest.spyOn(
          (service as unknown as { effectivePermissionsService: EffectivePermissionsService })
            .effectivePermissionsService,
          'invalidateByProfile',
        );
        return { manager, auditLog, invalidate };
      }

      it.each<[string, UpdateAccessProfileRequest]>([
        ['nombre', { name: 'Otro', expected: { name: 'Nombre anterior' } }],
        ['descripción', { description: 'Nueva', expected: { description: 'La que cargó' } }],
        [
          'categoría',
          { baseRoleConstraint: null, expected: { baseRoleConstraint: UserRole.SUPPORT } },
        ],
        ['finalidad', { purpose: null, expected: { purpose: 'Finalidad que ya no está' } }],
        ['sede', { scopeSiteId: null, expected: { scopeSiteId: 'sede-anterior' } }],
        ['estado', { isActive: false, expected: { isActive: false } }],
      ])('409 sin escribir, auditar ni invalidar si cambió %s', async (_field, dto) => {
        const { manager, auditLog, invalidate } = profileManager();

        await expect(service.updateProfile('profile-162', dto)).rejects.toMatchObject({
          status: 409,
          response: { code: SECTION_CHANGED },
        });

        expect(manager.save).not.toHaveBeenCalledWith(AccessProfile, expect.anything());
        expect(auditLog).not.toHaveBeenCalled();
        expect(invalidate).not.toHaveBeenCalled();
      });

      it('sin cambios ajenos guarda: recorte, null frente a vacío y campos no enviados', async () => {
        const { manager } = profileManager();
        const body = {
          name: 'Soporte',
          description: null,
          purpose: null,
          scopeSiteId: null,
          isActive: true,
          expected: {
            name: 'Soporte de zona',
            description: null,
            purpose: '',
            scopeSiteId: null,
            isActive: true,
            // No se envía la categoría: un valor viejo no cuenta.
            baseRoleConstraint: UserRole.SUPPORT,
          },
        };

        const result = await service.updateProfile('profile-162', body);

        expect(manager.save).toHaveBeenCalledWith(AccessProfile, expect.anything());
        expect(requestChangedFields(body, result)).not.toContain('expected');
        expect(manager.findOne).toHaveBeenCalledWith(
          AccessProfile,
          expect.objectContaining({ lock: { mode: 'for_no_key_update' } }),
        );
      });
    });

    it('auditoría: los permisos de un rol de empresa se nombran permissions', async () => {
      const manager = confirmationManager([AccessPermissionKey.NETWORK_CATALOG_READ]);
      // Tras borrar, la relectura ya no ve las claves anteriores.
      const baseFind = manager.find.getMockImplementation()!;
      manager.find.mockImplementation(async (entity: unknown) =>
        entity === AccessProfilePermission && manager.delete.mock.calls.length > 0
          ? []
          : baseFind(entity),
      );

      const result = await service.replaceProfilePermissions('profile-162', {
        permissionKeys: [],
        expectedPermissionKeys: [
          AccessPermissionKey.NETWORK_CATALOG_READ,
          AccessPermissionKey.SETTINGS_READ,
        ],
      });
      const changed = requestChangedFields({ permissionKeys: [] }, result);

      expect(changed).toEqual(['permissions']);
    });

    it('mantener el perfil ya asignado deja la suspensión intacta: ni la levanta ni la borra', async () => {
      const manager = confirmationManager(NETWORK_KEYS);
      const baseFind = manager.find.getMockImplementation()!;
      manager.find.mockImplementation(async (entity: unknown) =>
        entity === UserAccessProfile
          ? [{ userId: 'tech-1', profileId: 'profile-162', isActive: true, validTo: null }]
          : baseFind(entity),
      );

      await service.replaceUserProfiles(
        'tech-1',
        { profileIds: ['profile-162'] },
        { userId: 'admin' },
      );

      expect(manager.query).not.toHaveBeenCalled();
      // La asignación vigente no se recrea ni se desactiva.
      expect(manager.save).not.toHaveBeenCalledWith(UserAccessProfile, expect.anything());
    });

    it('añadir una clave al rol la confirma para sus asignados; las que ya tenía, no', async () => {
      const manager = confirmationManager([AccessPermissionKey.NETWORK_CATALOG_READ]);
      manager.find.mockImplementation(async (entity: unknown): Promise<unknown[]> => {
        if (entity === UserAccessProfile) return [{ userId: 'tech-1', profileId: 'profile-162' }];
        if (entity === AccessProfilePermission) {
          return [
            { profileId: 'profile-162', permissionKey: AccessPermissionKey.NETWORK_CATALOG_READ },
          ];
        }
        if (entity === AccessPermissionCatalog) {
          return [...NETWORK_KEYS].map((permissionKey) => ({
            permissionKey,
            availability: AccessPermissionAvailability.ASSIGNABLE,
            isActive: true,
            personalData: false,
          }));
        }
        return [];
      });

      await service.replaceProfilePermissions(
        'profile-162',
        {
          permissionKeys: NETWORK_KEYS,
          expectedPermissionKeys: [AccessPermissionKey.NETWORK_CATALOG_READ],
        },
        { userId: 'admin' },
      );

      expect(manager.query).toHaveBeenCalledWith(
        expect.stringContaining('DELETE FROM access_permission_suspensions'),
        ['tenant-test', ['tech-1'], [AccessPermissionKey.NETWORK_PROVISIONING_EXECUTE]],
      );
    });
  });

  it('RF-ACC-22: rejects company roles for external users (SUBSCRIBER) before touching assignments', async () => {
    const manager = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue({ id: 'sub-1', role: UserRole.SUBSCRIBER }),
      save: jest.fn(),
      create: jest.fn((_entity, value) => value),
    };
    (runInTenantSchema as jest.Mock).mockImplementation(
      async (_ds, _schema, callback: (qr: { manager: typeof manager }) => unknown) =>
        callback({ manager }),
    );

    await expect(
      service.replaceUserProfiles('sub-1', { profileIds: ['profile-1'] }, { userId: 'admin' }),
    ).rejects.toMatchObject({ response: { code: 'FORBIDDEN' } });
    expect(manager.save).not.toHaveBeenCalledWith(UserAccessProfile, expect.anything());
  });

  it('B6-1: an empty list for an external user is accepted and idempotent', async () => {
    const manager = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue({ id: 'sub-1', role: UserRole.SUBSCRIBER }),
      save: jest.fn(),
      create: jest.fn((_entity, value) => value),
    };
    (runInTenantSchema as jest.Mock).mockImplementation(
      async (_ds, _schema, callback: (qr: { manager: typeof manager }) => unknown) =>
        callback({ manager }),
    );

    await expect(
      service.replaceUserProfiles('sub-1', { profileIds: [] }, { userId: 'admin' }),
    ).resolves.toEqual({ userId: 'sub-1', role: UserRole.SUBSCRIBER, profileIds: [] });
    expect(manager.save).not.toHaveBeenCalledWith(UserAccessProfile, expect.anything());
  });

  it('RF-ACC-26: on category change replaces only the standard template and keeps own roles', async () => {
    const templates: Record<string, { id: string }> = {
      SUPPORT: { id: 'tpl-support' },
      NOC: { id: 'tpl-noc' },
    };
    const supportAssignment = { profileId: 'tpl-support', isActive: true, validTo: null };
    const manager = {
      findOne: jest.fn(async (entity: unknown, options: { where: Record<string, unknown> }) => {
        if (entity === AccessProfile) {
          return templates[String(options.where['standardTemplateRole'])] ?? null;
        }
        return null;
      }),
      find: jest.fn(async (_entity: unknown, options: { where: Record<string, unknown> }) =>
        options.where['profileId'] === 'tpl-support' ? [supportAssignment] : [],
      ),
      save: jest.fn(async (_entity, value) => value),
      create: jest.fn((_entity, value) => value),
      query: jest.fn().mockResolvedValue([[], 0]),
    };

    await expect(
      service.replaceStandardTemplateWithin(
        manager as never,
        'tenant-test',
        'user-1',
        UserRole.SUPPORT,
        UserRole.NOC,
      ),
    ).resolves.toEqual({
      removedProfileId: 'tpl-support',
      addedProfileId: 'tpl-noc',
      liftedSuspensions: [],
    });

    expect(supportAssignment.isActive).toBe(false);
    // Solo se tocó la plantilla anterior: la consulta de asignaciones filtra por su id.
    expect(manager.find).toHaveBeenCalledTimes(1);
    expect(manager.save).toHaveBeenLastCalledWith(
      UserAccessProfile,
      expect.objectContaining({ userId: 'user-1', profileId: 'tpl-noc', isActive: true }),
    );
  });

  describe('C4 (ADR-120 ola 2, D7.4): el cambio de categoría levanta las suspensiones que admite', () => {
    const ola4KeysFor = (role: UserRole): AccessPermissionKey[] =>
      Object.entries({
        ...OLA4_232_CEILINGS,
        ...OLA5_233_CEILINGS,
        ...OLA6_234_CEILINGS,
        ...OLA7_235_CEILINGS,
        ...OLA8_236_CEILINGS,
      })
        .filter(([, roles]) => roles.includes(role))
        .map(([key]) => key as AccessPermissionKey);

    const managerWith = (lifted: string[]) => ({
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (_entity, value) => value),
      create: jest.fn((_entity, value) => value),
      query: jest
        .fn()
        .mockResolvedValue([lifted.map((key) => ({ permission_key: key })), lifted.length]),
    });

    it('a NOC levanta solo las claves de red, en la transacción del cambio', async () => {
      const manager = managerWith([AccessPermissionKey.NETWORK_CATALOG_READ]);
      const result = await service.replaceStandardTemplateWithin(
        manager as never,
        'tenant-test',
        'user-1',
        UserRole.TECHNICIAN,
        UserRole.NOC,
      );
      expect(result.liftedSuspensions).toEqual([AccessPermissionKey.NETWORK_CATALOG_READ]);
      const [sql, params] = manager.query.mock.calls[0] as [string, unknown[]];
      expect(sql).toMatch(/DELETE FROM access_permission_suspensions/u);
      expect(params[0]).toBe('tenant-test');
      expect(params[1]).toBe('user-1');
      expect([...(params[2] as string[])].sort()).toEqual(
        [
          AccessPermissionKey.NETWORK_CATALOG_READ,
          AccessPermissionKey.NETWORK_CATALOG_MANAGE,
          AccessPermissionKey.NETWORK_PROVISIONING_READ,
          AccessPermissionKey.NETWORK_PROVISIONING_EXECUTE,
          AccessPermissionKey.NETWORK_PROVISIONING_CERTIFY,
          AccessPermissionKey.NETWORK_PROVISIONING_REGULARIZE,
          // Ola 3 (231): claves con techo que admite NOC.
          AccessPermissionKey.INVENTORY_PURCHASING_MANAGE,
          AccessPermissionKey.INVENTORY_PURCHASING_READ,
          AccessPermissionKey.INVENTORY_COSTS_READ,
          AccessPermissionKey.INVENTORY_STOCK_MANAGE,
          AccessPermissionKey.INVENTORY_STOCK_READ,
          AccessPermissionKey.ORGANIZATION_SITES_READ,
          // Olas 4 (232), 5 (233), 6 (234) y 7 (235): claves con techo que admite NOC.
          ...ola4KeysFor(UserRole.NOC),
        ].sort(),
      );
    });

    it('a AUDITOR levanta las de privacidad y las de la ola 3 que admite; a ADMIN, todas', async () => {
      const auditor = managerWith([]);
      await service.replaceStandardTemplateWithin(
        auditor as never,
        'tenant-test',
        'user-1',
        UserRole.SUPPORT,
        UserRole.AUDITOR,
      );
      expect([...(auditor.query.mock.calls[0]![1][2] as string[])].sort()).toEqual(
        [
          AccessPermissionKey.PRIVACY_READ,
          AccessPermissionKey.PRIVACY_MANAGE,
          AccessPermissionKey.PRIVACY_REQUESTS_SENSITIVE_READ,
          AccessPermissionKey.BILLING_INVOICES_READ,
          AccessPermissionKey.BILLING_PAYMENTS_READ,
          AccessPermissionKey.BILLING_PAYMENTS_REGISTER,
          AccessPermissionKey.INVENTORY_PURCHASING_READ,
          AccessPermissionKey.INVENTORY_COSTS_READ,
          AccessPermissionKey.INVENTORY_STOCK_READ,
          ...ola4KeysFor(UserRole.AUDITOR),
        ].sort(),
      );
      const admin = managerWith([]);
      await service.replaceStandardTemplateWithin(
        admin as never,
        'tenant-test',
        'user-1',
        UserRole.SUPPORT,
        UserRole.ADMIN,
      );
      expect(admin.query.mock.calls[0]![1][2]).toContain(
        AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE,
      );
    });

    it('a CONTRACTOR levanta solo las claves de la ola 4 que su techo admite (ADR-120 ola 4)', async () => {
      const manager = managerWith([]);
      await service.replaceStandardTemplateWithin(
        manager as never,
        'tenant-test',
        'user-1',
        UserRole.NOC,
        UserRole.CONTRACTOR,
      );
      expect([...(manager.query.mock.calls[0]![1][2] as string[])].sort()).toEqual(
        ola4KeysFor(UserRole.CONTRACTOR).sort(),
      );
    });

    it('a una categoría sin techo en ninguna ola no toca las suspensiones', async () => {
      const withoutCeiling = Object.values(UserRole).find(
        (role) =>
          role !== UserRole.ADMIN &&
          !Object.values(SUSPENSION_CEILINGS).some((roles) => roles.includes(role)),
      );
      expect(withoutCeiling).toBeDefined();
      const manager = managerWith([]);
      const result = await service.replaceStandardTemplateWithin(
        manager as never,
        'tenant-test',
        'user-1',
        UserRole.NOC,
        withoutCeiling!,
      );
      expect(manager.query).not.toHaveBeenCalled();
      expect(result.liftedSuspensions).toEqual([]);
    });
  });

  it('should reject a reserved permission even for custom profiles', async () => {
    const manager = {
      find: jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            permissionKey: AccessPermissionKey.ACCESS_PROFILES_MANAGE,
            availability: AccessPermissionAvailability.RESERVED,
          },
        ]),
      save: jest.fn().mockResolvedValue(undefined),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((_entity, value) => value),
    };

    (runInTenantSchema as jest.Mock).mockImplementation(
      async (
        _dataSource,
        _schemaName,
        callback: (queryRunner: { manager: typeof manager }) => unknown,
      ) => callback({ manager }),
    );

    await expect(
      service.createProfile({
        name: 'Perfil NOC inválido',
        baseRoleConstraint: UserRole.NOC,
        permissionKeys: [AccessPermissionKey.ACCESS_PROFILES_MANAGE],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should include full admin baseline in effective permissions summary', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'user-admin',
        tenantId: 'tenant-test',
        role: UserRole.ADMIN,
      }),
      find: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([]),
    };

    (runInTenantSchema as jest.Mock).mockImplementation(
      async (
        _dataSource,
        _schemaName,
        callback: (queryRunner: { manager: typeof manager }) => unknown,
      ) => callback({ manager }),
    );

    const result = await service.getEffectivePermissionsSummary('user-admin');

    expect(result.role).toBe(UserRole.ADMIN);
    expect(result.effectivePermissions).toEqual(
      expect.arrayContaining([
        AccessPermissionKey.SETTINGS_READ,
        AccessPermissionKey.ACCESS_PERMISSIONS_READ,
        AccessPermissionKey.ACCESS_PROFILES_READ,
        AccessPermissionKey.ACCESS_PROFILES_MANAGE,
        AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
        AccessPermissionKey.ORGANIZATION_SITES_READ,
        AccessPermissionKey.ORGANIZATION_SITES_MANAGE,
        AccessPermissionKey.WFM_SCHEDULE_READ,
        AccessPermissionKey.WFM_SCHEDULE_MANAGE,
        AccessPermissionKey.OPERATIONS_TASKS_READ,
        AccessPermissionKey.OPERATIONS_TASKS_MANAGE,
      ]),
    );
    expect(result.recoveryPermissions).toEqual(
      expect.arrayContaining([
        AccessPermissionKey.ACCESS_PROFILES_MANAGE,
        AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
        AccessPermissionKey.ORGANIZATION_SITES_MANAGE,
      ]),
    );
    // ADMIN conserva las seis claves de gobierno por su acceso completo (SR-2).
    expect(result.effectivePermissions).toEqual(
      expect.arrayContaining([...ADMIN_ONLY_PERMISSION_KEYS]),
    );
  });

  it('should drop ADMIN_ONLY keys left in a profile from the summary of a non-admin user', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue({ id: 'user-support', role: UserRole.SUPPORT }),
      find: jest
        .fn()
        .mockResolvedValueOnce([
          { profileId: 'legacy', isActive: true, validFrom: '2026-01-01', validTo: null },
        ])
        .mockResolvedValueOnce([
          {
            id: 'legacy',
            name: 'Perfil antiguo',
            baseRoleConstraint: UserRole.SUPPORT,
            isActive: true,
          },
        ])
        .mockResolvedValueOnce([
          { profileId: 'legacy', permissionKey: AccessPermissionKey.USERS_MANAGE },
          { profileId: 'legacy', permissionKey: AccessPermissionKey.USERS_READ },
        ]),
    };
    (runInTenantSchema as jest.Mock).mockImplementation(
      async (
        _dataSource,
        _schemaName,
        callback: (queryRunner: { manager: typeof manager }) => unknown,
      ) => callback({ manager }),
    );

    const result = await service.getEffectivePermissionsSummary('user-support');

    expect(result.effectivePermissions).toEqual([AccessPermissionKey.USERS_READ]);
    expect(result.profileSources[0]?.permissions).toEqual([AccessPermissionKey.USERS_READ]);
  });
});
