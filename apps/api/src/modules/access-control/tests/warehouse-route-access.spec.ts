// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga; se importa vía AppModule.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { collectRoutes, isAllowedToday, isTenantRoute } from './access-route-inventory';
import { categoryKeys } from './category-keys';

/** Qué abre la categoría «Compras y almacén»: la revisión de acceso que la foto congelada no hace. */
describe('Acceso por ruta de Compras y almacén (WAREHOUSE)', () => {
  const routes = collectRoutes().filter(isTenantRoute);
  const keys = categoryKeys(UserRole.WAREHOUSE);
  const allowed = routes.filter((route) => isAllowedToday(route, UserRole.WAREHOUSE, keys));
  const isStockOrPurchasing = (id: string) => /^[A-Z]+ \/(inventory|purchasing)(\/|$)/u.test(id);

  it('pasa todo inventario y compras salvo ajustar existencias y «Mi unidad»: ningún @Roles lo corta', () => {
    const blocked = routes.filter(
      (route) => isStockOrPurchasing(route.id) && !allowed.includes(route),
    );
    expect(
      blocked.filter(
        (route) =>
          !route.permissions?.includes(AccessPermissionKey.INVENTORY_STOCK_ADJUST) &&
          // «Mi unidad», y nada más, es de quien trabaja en ella (ADR-123 D8).
          !(
            /^[A-Z]+ \/inventory\/my-unit(\/|$)/u.test(route.id) &&
            route.permissions?.includes(AccessPermissionKey.INVENTORY_OWN_UNIT_CONFIRM)
          ),
      ),
    ).toEqual([]);
    expect(allowed.filter((route) => isStockOrPurchasing(route.id)).length).toBeGreaterThan(90);
  });

  it('fuera de inventario y compras pasa solo lo que dan sus claves y sus permisos propios', () => {
    expect(
      allowed
        .map((route) => route.id)
        .filter((id) => !isStockOrPurchasing(id) && !/^[A-Z]+ \/auth\//u.test(id))
        .sort(),
    ).toEqual([
      'GET /access-control/me/effective-permissions',
      'GET /commercial/additional-products/search',
      'GET /commercial/additional-services/search',
      'GET /commercial/catalog',
      'GET /commercial/catalog/:id',
      'GET /commercial/catalog/:id/permanence-offer',
      'GET /commercial/dashboard/summary',
      'GET /commercial/plans/search',
      'GET /users',
      'GET /users/:id',
      'GET /users/me',
      'GET /users/search',
      'GET /wfm/agenda-settings',
      'PATCH /users/:id/login-email',
      'PATCH /users/me',
    ]);
  });
});
