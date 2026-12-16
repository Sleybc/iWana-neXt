import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PlatformRole, AccessPermissionKey, UserRole } from '@iwana/shared';
import { PermissionsGuard } from './permissions.guard';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';
import {
  SITE_SCOPED_PERMISSIONS_KEY,
  type SiteScopeInput,
} from '../decorators/site-scoped-permissions.decorator';
import {
  READ_SCOPE_PERMISSIONS_KEY,
  type ReadScopePermissionsInput,
} from '../decorators/read-scope-permissions.decorator';
import { ANY_OF_PERMISSIONS_KEY } from '../decorators/any-of-permissions.decorator';
import { BLOCKED_DATA_READ_ALTERNATIVE_KEY } from '../decorators/blocked-data-read-alternative.decorator';
import { EffectivePermissionsService } from '../services/effective-permissions.service';

/** Reflector que responde por clave: permisos exigidos y, si se da, el marcador de sede. */
function reflectorFor(
  permissions: AccessPermissionKey[] | undefined,
  siteScope?: SiteScopeInput,
): Reflector {
  return {
    getAllAndOverride: jest.fn((key: string) => {
      if (key === PERMISSIONS_KEY) return permissions;
      if (key === SITE_SCOPED_PERMISSIONS_KEY) return siteScope;
      return undefined;
    }),
  } as unknown as Reflector;
}

function buildExecutionContext(
  user?: {
    sub: string;
    // Los dos dominios de rol (ADR-061 §4): el guard lee el literal del JWT.
    role: UserRole | PlatformRole;
    type?: 'tenant' | 'platform';
  },
  requestOverrides?: { params?: Record<string, string>; body?: Record<string, unknown> },
) {
  return {
    getHandler: () => ({ name: 'handler' }),
    getClass: () => ({ name: 'controller' }),
    switchToHttp: () => ({
      getRequest: () => ({
        user,
        params: requestOverrides?.params ?? {},
        body: requestOverrides?.body ?? {},
      }),
    }),
  } as any;
}

describe('PermissionsGuard', () => {
  it('permite el acceso cuando no hay metadata de permisos', async () => {
    const reflector = reflectorFor(undefined);
    const effectivePermissionsService = {
      getEffectivePermissionsForUser: jest.fn(),
    } as unknown as EffectivePermissionsService;

    const guard = new PermissionsGuard(reflector, effectivePermissionsService);

    await expect(
      guard.canActivate(buildExecutionContext({ sub: 'usr-1', role: UserRole.ADMIN })),
    ).resolves.toBe(true);
    expect(effectivePermissionsService.getEffectivePermissionsForUser).not.toHaveBeenCalled();
  });

  it('rechaza al usuario sin el permiso granular requerido', async () => {
    const reflector = reflectorFor([AccessPermissionKey.ACCESS_PROFILES_MANAGE]);
    const effectivePermissionsService = {
      getEffectivePermissionsForUser: jest
        .fn()
        .mockResolvedValue([AccessPermissionKey.SETTINGS_READ]),
    } as unknown as EffectivePermissionsService;

    const guard = new PermissionsGuard(reflector, effectivePermissionsService);

    await expect(
      guard.canActivate(buildExecutionContext({ sub: 'usr-2', role: UserRole.ADMIN })),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('permite al usuario cuando todos los permisos requeridos estan presentes', async () => {
    const reflector = reflectorFor([
      AccessPermissionKey.SETTINGS_READ,
      AccessPermissionKey.ACCESS_PROFILES_MANAGE,
    ]);
    const effectivePermissionsService = {
      getEffectivePermissionsForUser: jest
        .fn()
        .mockResolvedValue([
          AccessPermissionKey.SETTINGS_READ,
          AccessPermissionKey.ACCESS_PROFILES_MANAGE,
        ]),
    } as unknown as EffectivePermissionsService;

    const guard = new PermissionsGuard(reflector, effectivePermissionsService);

    await expect(
      guard.canActivate(buildExecutionContext({ sub: 'usr-3', role: UserRole.ADMIN })),
    ).resolves.toBe(true);
  });

  it('omite el chequeo granular para usuarios de plataforma', async () => {
    const reflector = reflectorFor([AccessPermissionKey.USERS_MANAGE]);
    const effectivePermissionsService = {
      getEffectivePermissionsForUser: jest.fn(),
    } as unknown as EffectivePermissionsService;

    const guard = new PermissionsGuard(reflector, effectivePermissionsService);

    await expect(
      guard.canActivate(
        buildExecutionContext({
          sub: 'usr-platform',
          role: PlatformRole.SYSTEM_ADMIN,
          type: 'platform',
        }),
      ),
    ).resolves.toBe(true);
    expect(effectivePermissionsService.getEffectivePermissionsForUser).not.toHaveBeenCalled();
  });

  describe('alcance por sede solo en handlers marcados (ADR-120 D4, S-10)', () => {
    const SITE_A = 'site-a';
    // Perfil con alcance de sede A: el permiso solo aparece al pedir con esa sede.
    const scopedToSiteA = () =>
      ({
        getEffectivePermissionsForUser: jest.fn(async (_userId: string, siteId?: string) =>
          siteId === SITE_A ? [AccessPermissionKey.BILLING_INVOICES_READ] : [],
        ),
      }) as unknown as EffectivePermissionsService;
    const user = { sub: 'usr-site-a', role: UserRole.ACCOUNTANT, type: 'tenant' as const };

    it('ruta no marcada: ignora ?siteId, decide sin sede y rechaza con 403', async () => {
      const service = scopedToSiteA();
      const guard = new PermissionsGuard(
        reflectorFor([AccessPermissionKey.BILLING_INVOICES_READ]),
        service,
      );
      const request = { user, query: { siteId: SITE_A }, body: { siteId: SITE_A }, params: {} };
      const context = {
        getHandler: () => ({ name: 'handler' }),
        getClass: () => ({ name: 'controller' }),
        switchToHttp: () => ({ getRequest: () => request }),
      } as any;

      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
      expect(service.getEffectivePermissionsForUser).toHaveBeenCalledWith('usr-site-a', undefined);
    });

    it('ruta marcada: usa la sede del campo declarado y deja pasar', async () => {
      const service = scopedToSiteA();
      const guard = new PermissionsGuard(
        reflectorFor([AccessPermissionKey.BILLING_INVOICES_READ], {
          from: 'params',
          key: 'siteId',
        }),
        service,
      );

      await expect(
        guard.canActivate(buildExecutionContext(user, { params: { siteId: SITE_A } })),
      ).resolves.toBe(true);
      expect(service.getEffectivePermissionsForUser).toHaveBeenCalledWith('usr-site-a', SITE_A);
    });

    it('ruta marcada: la sede en otro campo no cuenta (solo el que filtra el servicio)', async () => {
      const service = scopedToSiteA();
      const guard = new PermissionsGuard(
        reflectorFor([AccessPermissionKey.BILLING_INVOICES_READ], {
          from: 'query',
          key: 'organizationSiteId',
        }),
        service,
      );
      const request = { user, query: { siteId: SITE_A }, body: { organizationSiteId: SITE_A } };
      const context = {
        getHandler: () => ({ name: 'handler' }),
        getClass: () => ({ name: 'controller' }),
        switchToHttp: () => ({ getRequest: () => request }),
      } as any;

      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
      expect(service.getEffectivePermissionsForUser).toHaveBeenCalledWith('usr-site-a', undefined);
    });

    it('ruta marcada sin sede o con un valor que no es texto: decide sin sede, como hoy', async () => {
      const service = scopedToSiteA();
      const guard = new PermissionsGuard(
        reflectorFor([AccessPermissionKey.BILLING_INVOICES_READ], {
          from: 'query',
          key: 'organizationSiteId',
        }),
        service,
      );
      for (const query of [{}, { organizationSiteId: '' }, { organizationSiteId: [SITE_A] }]) {
        const context = {
          getHandler: () => ({ name: 'handler' }),
          getClass: () => ({ name: 'controller' }),
          switchToHttp: () => ({ getRequest: () => ({ user, query }) }),
        } as any;
        await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
      }
      expect(service.getEffectivePermissionsForUser).toHaveBeenCalledTimes(3);
      expect(service.getEffectivePermissionsForUser).not.toHaveBeenCalledWith('usr-site-a', SITE_A);
    });

    it('ruta marcada con sede: deja los permisos de empresa en `tenantEffectivePermissions`, no los de sede (ADR-120 ola 8, SR8-02)', async () => {
      const service = {
        getEffectivePermissionsForUser: jest.fn(async (_userId: string, siteId?: string) =>
          siteId === SITE_A
            ? [AccessPermissionKey.WFM_SCHEDULE_MANAGE, AccessPermissionKey.WFM_DISPATCH_READ]
            : [AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE],
        ),
      } as unknown as EffectivePermissionsService;
      const guard = new PermissionsGuard(
        reflectorFor([AccessPermissionKey.WFM_SCHEDULE_MANAGE], {
          from: 'body',
          key: 'organizationSiteId',
        }),
        service,
      );
      const request: Record<string, unknown> = {
        user,
        params: {},
        body: { organizationSiteId: SITE_A },
      };
      const context = {
        getHandler: () => ({ name: 'handler' }),
        getClass: () => ({ name: 'controller' }),
        switchToHttp: () => ({ getRequest: () => request }),
      } as any;

      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(request['effectivePermissions']).toBeUndefined();
      expect(request['tenantEffectivePermissions']).toEqual([
        AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE,
      ]);
      const calls = (service.getEffectivePermissionsForUser as jest.Mock).mock.calls;
      expect(calls).toHaveLength(2);
      expect(calls[1]?.[1]).toBeUndefined();
    });

    it('ruta marcada sin sede: `tenantEffectivePermissions` son los mismos con que decidió', async () => {
      const granted = [AccessPermissionKey.WFM_SCHEDULE_MANAGE];
      const service = {
        getEffectivePermissionsForUser: jest.fn().mockResolvedValue(granted),
      } as unknown as EffectivePermissionsService;
      const guard = new PermissionsGuard(
        reflectorFor([AccessPermissionKey.WFM_SCHEDULE_MANAGE], {
          from: 'body',
          key: 'organizationSiteId',
        }),
        service,
      );
      const request: Record<string, unknown> = { user, params: {}, body: {} };
      const context = {
        getHandler: () => ({ name: 'handler' }),
        getClass: () => ({ name: 'controller' }),
        switchToHttp: () => ({ getRequest: () => request }),
      } as any;

      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(request['tenantEffectivePermissions']).toBe(granted);
      expect(service.getEffectivePermissionsForUser).toHaveBeenCalledTimes(1);
    });
  });

  it('deja en el request los permisos con que decidió; plataforma no recibe ninguno (ADR-120 D4)', async () => {
    const granted = [
      AccessPermissionKey.BILLING_INVOICES_READ,
      AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
    ];
    const reflector = reflectorFor([AccessPermissionKey.BILLING_INVOICES_READ]);
    const effectivePermissionsService = {
      getEffectivePermissionsForUser: jest.fn().mockResolvedValue(granted),
    } as unknown as EffectivePermissionsService;
    const guard = new PermissionsGuard(reflector, effectivePermissionsService);
    const contextFor = (request: Record<string, unknown>) =>
      ({
        getHandler: () => ({ name: 'handler' }),
        getClass: () => ({ name: 'controller' }),
        switchToHttp: () => ({ getRequest: () => request }),
      }) as any;

    const tenantRequest: Record<string, unknown> = {
      user: { sub: 'usr-tenant', role: UserRole.AUDITOR, type: 'tenant' },
    };
    await expect(guard.canActivate(contextFor(tenantRequest))).resolves.toBe(true);
    expect(tenantRequest['effectivePermissions']).toEqual(granted);

    const platformRequest: Record<string, unknown> = {
      user: { sub: 'usr-platform', role: PlatformRole.SYSTEM_ADMIN, type: 'platform' },
    };
    await expect(guard.canActivate(contextFor(platformRequest))).resolves.toBe(true);
    expect(platformRequest).not.toHaveProperty('effectivePermissions');
    expect(effectivePermissionsService.getEffectivePermissionsForUser).toHaveBeenCalledTimes(1);

    // Sin marcador la sede del cliente se ignora: decide y deja los permisos sin sede (S-10).
    const ignoredSiteRequest: Record<string, unknown> = {
      user: { sub: 'usr-tenant', role: UserRole.AUDITOR, type: 'tenant' },
      query: { siteId: 'site-norte' },
    };
    await expect(guard.canActivate(contextFor(ignoredSiteRequest))).resolves.toBe(true);
    expect(ignoredSiteRequest['effectivePermissions']).toEqual(granted);
    expect(effectivePermissionsService.getEffectivePermissionsForUser).toHaveBeenLastCalledWith(
      'usr-tenant',
      undefined,
    );

    // Con marcador y sede decide con ella, pero no deja permisos: el lector enmascara (SEC-2).
    const siteGuard = new PermissionsGuard(
      reflectorFor([AccessPermissionKey.BILLING_INVOICES_READ], { from: 'query', key: 'siteId' }),
      effectivePermissionsService,
    );
    const siteRequest: Record<string, unknown> = {
      user: { sub: 'usr-tenant', role: UserRole.AUDITOR, type: 'tenant' },
      query: { siteId: 'site-norte' },
    };
    await expect(siteGuard.canActivate(contextFor(siteRequest))).resolves.toBe(true);
    expect(siteRequest).not.toHaveProperty('effectivePermissions');
  });

  describe('«cualquiera de» con alcance (ADR-120 D4, SR-03)', () => {
    const scope: ReadScopePermissionsInput = {
      all: AccessPermissionKey.CRM_SUBSCRIBERS_READ,
      assigned: AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED,
    };
    const scopedReflector = {
      getAllAndOverride: jest.fn((key: string) => {
        if (key === PERMISSIONS_KEY) return [scope.all, scope.assigned];
        if (key === READ_SCOPE_PERMISSIONS_KEY) return scope;
        return undefined;
      }),
    } as unknown as Reflector;
    const run = async (granted: AccessPermissionKey[]) => {
      const guard = new PermissionsGuard(scopedReflector, {
        getEffectivePermissionsForUser: jest.fn().mockResolvedValue(granted),
      } as unknown as EffectivePermissionsService);
      const request: Record<string, unknown> = {
        user: { sub: 'usr-scope', role: UserRole.TECHNICIAN, type: 'tenant' },
      };
      const context = {
        getHandler: () => ({ name: 'handler' }),
        getClass: () => ({ name: 'controller' }),
        switchToHttp: () => ({ getRequest: () => request }),
      } as any;
      return { result: guard.canActivate(context), request };
    };

    it('con la clave «asignados» deja pasar con alcance ASSIGNED', async () => {
      const { result, request } = await run([scope.assigned]);
      await expect(result).resolves.toBe(true);
      expect(request['readAccessScope']).toBe('ASSIGNED');
    });

    it('con la clave «todos», sola o con la otra, deja alcance ALL', async () => {
      for (const granted of [[scope.all], [scope.assigned, scope.all]]) {
        const { result, request } = await run(granted);
        await expect(result).resolves.toBe(true);
        expect(request['readAccessScope']).toBe('ALL');
      }
    });

    it('sin ninguna de las dos responde 403 y no deja alcance', async () => {
      const { result, request } = await run([AccessPermissionKey.CRM_SUBSCRIBERS_LIST]);
      await expect(result).rejects.toBeInstanceOf(ForbiddenException);
      expect(request).not.toHaveProperty('readAccessScope');
    });
  });
  it('H8: en un handler con sede y alcance, deja el alcance y no deja los permisos efectivos (fail-closed para quien los lea)', async () => {
    const scope: ReadScopePermissionsInput = {
      all: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
      assigned: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
    };
    const reflector = {
      getAllAndOverride: jest.fn((key: string) => {
        if (key === PERMISSIONS_KEY) return [scope.all, scope.assigned];
        if (key === READ_SCOPE_PERMISSIONS_KEY) return scope;
        if (key === SITE_SCOPED_PERMISSIONS_KEY)
          return { from: 'query', key: 'organizationSiteId' };
        return undefined;
      }),
    } as unknown as Reflector;
    const service = {
      getEffectivePermissionsForUser: jest.fn().mockResolvedValue([scope.assigned]),
    } as unknown as EffectivePermissionsService;
    const request: Record<string, unknown> = {
      user: { sub: 'usr-site', role: UserRole.TECHNICIAN, type: 'tenant' },
      query: { organizationSiteId: 'site-1' },
    };
    const context = {
      getHandler: () => ({ name: 'handler' }),
      getClass: () => ({ name: 'controller' }),
      switchToHttp: () => ({ getRequest: () => request }),
    } as any;

    await expect(new PermissionsGuard(reflector, service).canActivate(context)).resolves.toBe(true);
    expect(service.getEffectivePermissionsForUser).toHaveBeenCalledWith('usr-site', 'site-1');
    expect(request['readAccessScope']).toBe('ASSIGNED');
    expect(request).not.toHaveProperty('effectivePermissions');
  });

  describe('@BlockedDataReadAlternative (H3)', () => {
    const guardWith = (granted: AccessPermissionKey[], alternative: boolean) => {
      const reflector = {
        getAllAndOverride: jest.fn((key: string) => {
          if (key === PERMISSIONS_KEY) return [AccessPermissionKey.CRM_EXPEDIENTES_READ];
          if (key === BLOCKED_DATA_READ_ALTERNATIVE_KEY) return alternative ? true : undefined;
          return undefined;
        }),
      } as unknown as Reflector;
      const service = {
        getEffectivePermissionsForUser: jest.fn().mockResolvedValue(granted),
      } as unknown as EffectivePermissionsService;
      return new PermissionsGuard(reflector, service);
    };
    const user = { sub: 'usr-1', role: UserRole.TECHNICIAN };

    it('deja pasar a quien ve titulares bloqueados sin la clave de la ruta', async () => {
      for (const key of [
        AccessPermissionKey.CRM_BLOCKED_DATA_READ,
        AccessPermissionKey.PRIVACY_READ,
      ]) {
        await expect(guardWith([key], true).canActivate(buildExecutionContext(user))).resolves.toBe(
          true,
        );
      }
    });

    it('rechaza sin la marca o sin ninguna de las dos claves', async () => {
      await expect(
        guardWith([AccessPermissionKey.CRM_BLOCKED_DATA_READ], false).canActivate(
          buildExecutionContext(user),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        guardWith([], true).canActivate(buildExecutionContext(user)),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('@AnyOfPermissions', () => {
    const KEYS = [
      AccessPermissionKey.OPERATIONS_TASKS_READ,
      AccessPermissionKey.INVENTORY_STOCK_READ,
    ];
    const guardWith = (granted: AccessPermissionKey[], anyOf: boolean) =>
      new PermissionsGuard(
        {
          getAllAndOverride: jest.fn((key: string) => {
            if (key === PERMISSIONS_KEY) return KEYS;
            if (key === ANY_OF_PERMISSIONS_KEY) return anyOf ? true : undefined;
            return undefined;
          }),
        } as unknown as Reflector,
        {
          getEffectivePermissionsForUser: jest.fn().mockResolvedValue(granted),
        } as unknown as EffectivePermissionsService,
      );
    const tenantUser = buildExecutionContext({ sub: 'u1', role: UserRole.HR, type: 'tenant' });

    it('deja pasar a quien tiene solo una de las claves', async () => {
      await expect(
        guardWith([AccessPermissionKey.INVENTORY_STOCK_READ], true).canActivate(tenantUser),
      ).resolves.toBe(true);
    });

    it('niega a quien no tiene ninguna, aunque tenga otras', async () => {
      await expect(
        guardWith([AccessPermissionKey.TENANT_READ], true).canActivate(tenantUser),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(guardWith([], true).canActivate(tenantUser)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('sin el marcador sigue exigiendo todas las claves', async () => {
      await expect(
        guardWith([AccessPermissionKey.INVENTORY_STOCK_READ], false).canActivate(tenantUser),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    /** Reflector que responde por objetivo: el marcador y las claves solo donde se declaran. */
    function guardTargets(opts: {
      granted: AccessPermissionKey[];
      markerOn: 'handler' | 'class';
      readScope?: ReadScopePermissionsInput;
      blocked?: boolean;
    }) {
      const handler = { name: 'handler' };
      const klass = { name: 'controller' };
      const reflector = {
        getAllAndOverride: jest.fn((key: string, targets: unknown[]) => {
          if (key === PERMISSIONS_KEY) return KEYS;
          if (key === ANY_OF_PERMISSIONS_KEY) {
            return targets.includes(opts.markerOn === 'handler' ? handler : klass)
              ? true
              : undefined;
          }
          if (key === READ_SCOPE_PERMISSIONS_KEY) return opts.readScope;
          if (key === BLOCKED_DATA_READ_ALTERNATIVE_KEY) return opts.blocked ? true : undefined;
          return undefined;
        }),
      } as unknown as Reflector;
      const guard = new PermissionsGuard(reflector, {
        getEffectivePermissionsForUser: jest.fn().mockResolvedValue(opts.granted),
      } as unknown as EffectivePermissionsService);
      const context = {
        getHandler: () => handler,
        getClass: () => klass,
        switchToHttp: () => ({
          getRequest: () => ({
            user: { sub: 'u1', role: UserRole.HR, type: 'tenant' },
            params: {},
            body: {},
          }),
        }),
      } as any;
      return { guard, context };
    }

    it('declarado en la clase no abre la ruta', async () => {
      const { guard, context } = guardTargets({
        granted: [AccessPermissionKey.INVENTORY_STOCK_READ],
        markerOn: 'class',
      });
      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('con @ReadScopePermissions decide el alcance, no el «cualquiera de»', async () => {
      const readScope: ReadScopePermissionsInput = {
        all: AccessPermissionKey.INVENTORY_STOCK_READ,
        assigned: AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED,
      };
      const denied = guardTargets({
        granted: [AccessPermissionKey.OPERATIONS_TASKS_READ],
        markerOn: 'handler',
        readScope,
      });
      await expect(denied.guard.canActivate(denied.context)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      const allowed = guardTargets({
        granted: [AccessPermissionKey.INVENTORY_STOCK_READ],
        markerOn: 'handler',
        readScope,
      });
      await expect(allowed.guard.canActivate(allowed.context)).resolves.toBe(true);
    });

    it('con el marcador, blockedAlternative no abre la ruta', async () => {
      const { guard, context } = guardTargets({
        granted: [AccessPermissionKey.PRIVACY_READ],
        markerOn: 'handler',
        blocked: true,
      });
      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});
