// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import 'reflect-metadata';
import { DECORATORS } from '@nestjs/swagger/dist/constants';
import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import { OLA7_ROUTES } from './ola7-routes';

describe('Ola 7: OpenAPI declara la clave y el 403 de cada ruta de gobierno y transversales', () => {
  it('cada ruta lleva x-required-permissions igual a las claves del guard y un 403', () => {
    expect(OLA7_ROUTES).toHaveLength(48);
    for (const route of OLA7_ROUTES) {
      const extension = Reflect.getMetadata(DECORATORS.API_EXTENSION, route.handler) as
        | Record<string, unknown>
        | undefined;
      expect({ route: route.id, value: extension?.['x-required-permissions'] }).toEqual({
        route: route.id,
        value: { allOf: route.keys },
      });
      const responses = Reflect.getMetadata(DECORATORS.API_RESPONSE, route.handler) as
        | Record<string, unknown>
        | undefined;
      expect({ route: route.id, has403: responses?.['403'] !== undefined }).toEqual({
        route: route.id,
        has403: true,
      });
    }
  });

  it('solo PATCH /tenants/me/settings conserva el techo de roles', () => {
    expect(
      OLA7_ROUTES.filter(
        (route) => Reflect.getMetadata(ROLES_KEY, route.handler) !== undefined,
      ).map((route) => route.id),
    ).toEqual(['PATCH /tenants/me/settings']);
  });
});
