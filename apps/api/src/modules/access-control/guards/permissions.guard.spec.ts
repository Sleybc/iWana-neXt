import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PlatformRole, AccessPermissionKey, UserRole } from '@iwana/shared';
import { PermissionsGuard } from './permissions.guard';
import { EffectivePermissionsService } from '../services/effective-permissions.service';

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
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(undefined),
    } as unknown as Reflector;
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
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue([AccessPermissionKey.ACCESS_PROFILES_MANAGE]),
    } as unknown as Reflector;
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
    const reflector = {
      getAllAndOverride: jest
        .fn()
        .mockReturnValue([
          AccessPermissionKey.SETTINGS_READ,
          AccessPermissionKey.ACCESS_PROFILES_MANAGE,
        ]),
    } as unknown as Reflector;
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
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue([AccessPermissionKey.USERS_MANAGE]),
    } as unknown as Reflector;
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

  it('propaga siteId al resolver permisos efectivos cuando la ruta es site-scoped', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue([AccessPermissionKey.ORGANIZATION_SITES_MANAGE]),
    } as unknown as Reflector;
    const effectivePermissionsService = {
      getEffectivePermissionsForUser: jest
        .fn()
        .mockResolvedValue([AccessPermissionKey.ORGANIZATION_SITES_MANAGE]),
    } as unknown as EffectivePermissionsService;

    const guard = new PermissionsGuard(reflector, effectivePermissionsService);

    await expect(
      guard.canActivate(
        buildExecutionContext(
          { sub: 'usr-site-admin', role: UserRole.ADMIN, type: 'tenant' },
          { params: { siteId: 'site-norte' } },
        ),
      ),
    ).resolves.toBe(true);
    expect(effectivePermissionsService.getEffectivePermissionsForUser).toHaveBeenCalledWith(
      'usr-site-admin',
      'site-norte',
    );
  });

  it('deja en el request los permisos con que decidió; plataforma no recibe ninguno (ADR-120 D4)', async () => {
    const granted = [
      AccessPermissionKey.BILLING_INVOICES_READ,
      AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
    ];
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue([AccessPermissionKey.BILLING_INVOICES_READ]),
    } as unknown as Reflector;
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

    // Con sede (la envía el cliente) decide, pero no deja permisos: el lector enmascara (SEC-2).
    const siteRequest: Record<string, unknown> = {
      user: { sub: 'usr-tenant', role: UserRole.AUDITOR, type: 'tenant' },
      query: { siteId: 'site-norte' },
    };
    await expect(guard.canActivate(contextFor(siteRequest))).resolves.toBe(true);
    expect(siteRequest).not.toHaveProperty('effectivePermissions');
  });
});
