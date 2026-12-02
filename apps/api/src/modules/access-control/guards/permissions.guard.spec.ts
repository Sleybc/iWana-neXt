import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PlatformRole, AccessPermissionKey, UserRole } from '@iwana/shared';
import { PermissionsGuard } from './permissions.guard';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';
import {
  SITE_SCOPED_PERMISSIONS_KEY,
  type SiteScopeInput,
} from '../decorators/site-scoped-permissions.decorator';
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
});
