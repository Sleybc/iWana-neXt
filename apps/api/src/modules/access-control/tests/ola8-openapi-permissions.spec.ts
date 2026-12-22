// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import 'reflect-metadata';
import { DECORATORS } from '@nestjs/swagger/dist/constants';
import { OLA8_ROUTES } from './ola8-routes';

describe('Ola 8: OpenAPI declara la clave y el 403 de cada ruta de WFM y de la búsqueda', () => {
  it('cada ruta lleva x-required-permissions igual a las claves del guard y un 403', () => {
    expect(OLA8_ROUTES).toHaveLength(38);
    for (const route of OLA8_ROUTES) {
      const extension = Reflect.getMetadata(DECORATORS.API_EXTENSION, route.handler) as
        | Record<string, unknown>
        | undefined;
      expect({ route: route.id, value: extension?.['x-required-permissions'] }).toEqual({
        route: route.id,
        // H-11: la bandeja de solicitudes (dos claves), la zona de la empresa (14 claves de pantallas) y las causas de no realización (agenda u órdenes) aceptan «cualquiera de».
        value:
          route.id === 'GET /wfm/visit-requests' ||
          route.id === 'GET /wfm/agenda-settings' ||
          route.id === 'GET /wfm/non-realization-causes'
            ? { anyOf: route.keys }
            : { allOf: route.keys },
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
});
