// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import 'reflect-metadata';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { TenantController } from '../../tenant/tenant.controller';
import { UsersController } from '../../users/users.controller';
import { PermissionsGuard } from '../guards/permissions.guard';
import { OLA7_ROUTES } from './ola7-routes';

const K = AccessPermissionKey;

/**
 * ADR-120 ola 7, B4: con `@Roles` retirado, pasa quien tiene la clave. Guards reales sobre los
 * handlers reales: por cada ruta de la ola, una categoría con su clave entra y una sin ella recibe
 * 403. Las rutas `ADMIN_ONLY` conservan `@Roles(ADMIN)` y rechazan a quien no es ADMIN aunque
 * tenga la clave.
 */
async function passes(
  controller: object,
  method: string,
  role: UserRole,
  keys: ReadonlySet<AccessPermissionKey>,
): Promise<boolean> {
  const reflector = new Reflector();
  const handler = (controller as Record<string, () => unknown>)[method]!;
  const context = {
    getHandler: () => handler,
    getClass: () => (controller as { constructor: () => unknown }).constructor,
    switchToHttp: () => ({
      getRequest: () => ({
        user: { sub: `usr-${role}`, role, type: 'tenant' },
        params: {},
        query: {},
        body: {},
      }),
    }),
  } as unknown as ExecutionContext;
  try {
    const roleOk = new RolesGuard(reflector).canActivate(context);
    const permissionOk = await new PermissionsGuard(reflector, {
      getEffectivePermissionsForUser: async () => [...keys],
    } as never).canActivate(context);
    return roleOk && permissionOk;
  } catch {
    return false;
  }
}

// Una categoría de tenant que no es ADMIN, sin clave propia en las rutas de esta ola.
const NON_ADMIN = UserRole.NOC;

describe('Ola 7: acceso por permiso en gobierno y transversales', () => {
  // 48 de la ola y `GET /audit-logs/summary`, añadida después con la misma clave del listado.
  it('encuentra las 49 rutas de la ola y solo una conserva @Roles', () => {
    expect(OLA7_ROUTES).toHaveLength(49);
    expect(
      OLA7_ROUTES.filter((route) => route.adminOnly)
        .map((route) => route.id)
        .sort(),
    ).toEqual(['PATCH /tenants/me/settings']);
  });

  it.each(OLA7_ROUTES.map((route) => [route.id, route] as const))(
    '%s: la clave entra y sin ella, 403',
    async (_id, route) => {
      const actor = route.adminOnly ? UserRole.ADMIN : NON_ADMIN;
      expect(await passes(route.controller, route.method, actor, new Set(route.keys))).toBe(true);
      // Una clave ajena a la ruta no la abre.
      const other = route.keys.includes(K.CRM_SUBSCRIBERS_LIST)
        ? K.CRM_SUBSCRIBERS_READ
        : K.CRM_SUBSCRIBERS_LIST;
      expect(await passes(route.controller, route.method, actor, new Set([other]))).toBe(false);
      expect(await passes(route.controller, route.method, actor, new Set())).toBe(false);
    },
  );

  it('PATCH /tenants/me/settings es ADMIN_ONLY: un rol de empresa con la clave se rechaza', async () => {
    const proto = TenantController.prototype;
    const keys = new Set([K.TENANT_SETTINGS_MANAGE]);
    expect(await passes(proto, 'patchMeSettings', NON_ADMIN, keys)).toBe(false);
    expect(await passes(proto, 'patchMeSettings', UserRole.ADMIN, keys)).toBe(true);
  });

  it('un rol de empresa con perfil propio de lectura de usuarios pasa GET /users; sin él, no', async () => {
    const proto = UsersController.prototype;
    expect(await passes(proto, 'findAll', UserRole.SUPPORT, new Set([K.USERS_READ]))).toBe(true);
    expect(await passes(proto, 'findAll', UserRole.SUPPORT, new Set())).toBe(false);
  });

  it('las plantillas estándar entran en las lecturas de usuarios solo con ADMIN y Compras y almacén (D7.2, migración 253)', async () => {
    const { categoryKeys } = await import('./category-keys');
    const proto = UsersController.prototype;
    const passing: string[] = [];
    for (const role of Object.values(UserRole)) {
      if (await passes(proto, 'findAll', role, categoryKeys(role))) passing.push(role);
    }
    expect(passing).toEqual([UserRole.ADMIN, UserRole.WAREHOUSE]);
  });
});
