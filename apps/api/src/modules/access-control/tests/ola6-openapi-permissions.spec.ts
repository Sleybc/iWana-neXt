// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import 'reflect-metadata';
import { METHOD_METADATA } from '@nestjs/common/constants';
import { DECORATORS } from '@nestjs/swagger/dist/constants';
import { BundleController } from '../../commercial/controllers/bundle.controller';
import { CatalogController } from '../../commercial/controllers/catalog.controller';
import { CommercialDashboardController } from '../../commercial/controllers/commercial-dashboard.controller';
import { CommercialPickerSearchController } from '../../commercial/controllers/commercial-picker-search.controller';
import { CompatibilityController } from '../../commercial/controllers/compatibility.controller';
import { PromotionController } from '../../commercial/controllers/promotion.controller';
import { CommercialTaxAliasController } from '../../taxation/commercial-tax-alias.controller';
import { TaxRulesController } from '../../taxation/tax-rules.controller';
import { TaxationController } from '../../taxation/taxation.controller';
import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';

const OLA6_CONTROLLERS = [
  BundleController,
  CatalogController,
  CommercialDashboardController,
  CommercialPickerSearchController,
  CompatibilityController,
  PromotionController,
  CommercialTaxAliasController,
  TaxRulesController,
  TaxationController,
];

interface Route {
  name: string;
  handler: object;
  keys: string[];
}

const ROUTES: Route[] = OLA6_CONTROLLERS.flatMap((controller) => {
  const proto = controller.prototype as unknown as Record<string, object>;
  return Object.getOwnPropertyNames(proto).flatMap((name) => {
    const handler = proto[name];
    if (typeof handler !== 'function') return [];
    if (Reflect.getMetadata(METHOD_METADATA, handler) === undefined) return [];
    return [
      {
        name: `${controller.name}.${name}`,
        handler,
        keys: (Reflect.getMetadata(PERMISSIONS_KEY, handler) as string[] | undefined) ?? [],
      },
    ];
  });
});

describe('Ola 6: OpenAPI declara la clave y el 403 de cada ruta de comercial e impuestos', () => {
  it('las 52 rutas llevan clave y ninguna conserva el techo de roles', () => {
    expect(ROUTES.length).toBe(52);
    expect(ROUTES.filter((route) => route.keys.length === 0).map((route) => route.name)).toEqual(
      [],
    );
    expect(
      ROUTES.filter((route) => Reflect.getMetadata(ROLES_KEY, route.handler) !== undefined).map(
        (route) => route.name,
      ),
    ).toEqual([]);
  });

  it('cada ruta lleva x-required-permissions igual a las claves del guard y un 403', () => {
    for (const route of ROUTES) {
      const extension = Reflect.getMetadata(DECORATORS.API_EXTENSION, route.handler) as
        | Record<string, unknown>
        | undefined;
      expect({ route: route.name, value: extension?.['x-required-permissions'] }).toEqual({
        route: route.name,
        value: { allOf: route.keys },
      });
      const responses = Reflect.getMetadata(DECORATORS.API_RESPONSE, route.handler) as
        | Record<string, unknown>
        | undefined;
      expect({ route: route.name, has403: responses?.['403'] !== undefined }).toEqual({
        route: route.name,
        has403: true,
      });
    }
  });
});
