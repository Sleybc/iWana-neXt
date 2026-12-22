// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga; se importa vía AppModule.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import { collectRoutes } from './access-route-inventory';

/**
 * `@AnyOfPermissions` abre una ruta con una sola de varias claves y no limita lo que responde.
 * Su uso es una lista cerrada: otra ruta que lo quiera pasa por el orquestador y por este archivo.
 */
const ALLOWED_ROUTES = ['GET /wfm/agenda-settings', 'GET /wfm/non-realization-causes'];

describe('Uso de @AnyOfPermissions', () => {
  const marked = collectRoutes().filter((route) => route.anyOf);

  it('solo lo usan las rutas de la lista cerrada', () => {
    expect(marked.map((route) => route.id).sort()).toEqual(ALLOWED_ROUTES);
  });

  it('cada ruta marcada declara claves, sin alcance y con audiencia de tenant', () => {
    for (const route of marked) {
      expect((route.permissions ?? []).length).toBeGreaterThan(0);
      expect(route.readScope).toBeNull();
      expect(route.audience?.tenant).toBe(true);
      expect(route.audience?.platformRoles ?? []).toEqual([]);
    }
  });
});
