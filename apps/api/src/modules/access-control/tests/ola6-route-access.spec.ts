// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { BundleController } from '../../commercial/controllers/bundle.controller';
import { CatalogController } from '../../commercial/controllers/catalog.controller';
import { CommercialDashboardController } from '../../commercial/controllers/commercial-dashboard.controller';
import { CommercialPickerSearchController } from '../../commercial/controllers/commercial-picker-search.controller';
import { CompatibilityController } from '../../commercial/controllers/compatibility.controller';
import { PromotionController } from '../../commercial/controllers/promotion.controller';
import { CommercialTaxAliasController } from '../../taxation/commercial-tax-alias.controller';
import { TaxRulesController } from '../../taxation/tax-rules.controller';
import { TaxationController } from '../../taxation/taxation.controller';
import { PermissionsGuard } from '../guards/permissions.guard';
import { INTERNAL_TENANT_ROLES } from './access-route-inventory';
import { categoryKeys } from './category-keys';
import { SNAPSHOT_FIXTURE_PATH } from './access-snapshot';

/**
 * ADR-120 ola 6, B3: con `@Roles` retirado, pasa quien tiene la clave. Guards reales sobre los
 * handlers reales con las claves de cada plantilla estándar: cada categoría que pasa es la que la
 * foto congelada deja pasar hoy (techo sin cambios).
 */
async function passes(
  controller: object,
  method: string,
  role: UserRole,
  keys: ReadonlySet<AccessPermissionKey> = categoryKeys(role),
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

const CONTROLLERS: Record<string, object> = Object.fromEntries(
  [
    BundleController,
    CatalogController,
    CommercialDashboardController,
    CommercialPickerSearchController,
    CompatibilityController,
    PromotionController,
    CommercialTaxAliasController,
    TaxRulesController,
    TaxationController,
  ].map((controller) => [controller.name, controller.prototype]),
);

const OLA6_ROUTES = Object.entries(
  (
    JSON.parse(readFileSync(SNAPSHOT_FIXTURE_PATH, 'utf8')) as {
      routes: Record<string, { source: string; allowed: string[] }>;
    }
  ).routes,
).filter(([id]) => /^[A-Z]+ \/(commercial|taxation)(\/|$)/u.test(id));

describe('Ola 6: acceso por permiso en comercial e impuestos', () => {
  it('la foto tiene las 52 rutas de la ola', () => {
    expect(OLA6_ROUTES).toHaveLength(52);
  });

  it.each(OLA6_ROUTES)(
    '%s: pasan exactamente las categorías que la foto deja pasar hoy',
    async (_id, route) => {
      const [controllerName, method] = route.source.split('.') as [string, string];
      const passing: string[] = [];
      for (const role of INTERNAL_TENANT_ROLES) {
        if (await passes(CONTROLLERS[controllerName]!, method, role)) {
          passing.push(role);
        }
      }
      expect(passing.sort()).toEqual(
        route.allowed
          .filter((role) => (INTERNAL_TENANT_ROLES as readonly string[]).includes(role))
          .sort(),
      );
    },
  );

  it('un rol de empresa con commercial.prices.read asignado a NOC ve el precio; un NOC estándar no', async () => {
    const catalog = CatalogController.prototype;
    expect(
      await passes(
        catalog,
        'getCurrentPrice',
        UserRole.NOC,
        new Set([AccessPermissionKey.COMMERCIAL_PRICES_READ]),
      ),
    ).toBe(true);
    expect(await passes(catalog, 'getCurrentPrice', UserRole.NOC)).toBe(false);
  });
});
