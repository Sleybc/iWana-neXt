// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import 'reflect-metadata';
import { METHOD_METADATA } from '@nestjs/common/constants';
import { DECORATORS } from '@nestjs/swagger/dist/constants';
import { AttributionsController } from '../../crm/attributions/attributions.controller';
import { BillingCyclesController } from '../../crm/contracts/billing-cycles.controller';
import { ContractPermanenceController } from '../../crm/contracts/contract-permanence.controller';
import { ContractsController } from '../../crm/contracts/contracts.controller';
import {
  ContractDocumentsController,
  ExecutionOrderContractController,
} from '../../crm/contracts/documents/contract-documents.controller';
import { ContractSignatureController } from '../../crm/contracts/documents/contract-signature.controller';
import {
  ExpedientesController,
  PipelineController,
} from '../../crm/expedientes/expedientes.controller';
import { HabeasDataController } from '../../crm/habeas-data/habeas-data.controller';
import { QuotesController } from '../../crm/quotes/quotes.controller';
import { ResponsibilitiesController } from '../../crm/responsibilities/responsibilities.controller';
import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';
import { READ_SCOPE_PERMISSIONS_KEY } from '../decorators/read-scope-permissions.decorator';

const CONTROLLERS = [
  ExpedientesController,
  PipelineController,
  ContractsController,
  ContractPermanenceController,
  BillingCyclesController,
  ContractDocumentsController,
  ExecutionOrderContractController,
  ContractSignatureController,
  QuotesController,
  AttributionsController,
  ResponsibilitiesController,
  HabeasDataController,
];

interface Route {
  name: string;
  handler: object;
  keys: string[];
  scoped: boolean;
}

function routesOf(controller: { prototype: object; name: string }): Route[] {
  const proto = controller.prototype as Record<string, object>;
  return Object.getOwnPropertyNames(proto).flatMap((name) => {
    const handler = proto[name];
    if (typeof handler !== 'function') return [];
    if (Reflect.getMetadata(METHOD_METADATA, handler) === undefined) return [];
    return [
      {
        name: `${controller.name}.${name}`,
        handler,
        keys: (Reflect.getMetadata(PERMISSIONS_KEY, handler) as string[] | undefined) ?? [],
        scoped: Reflect.getMetadata(READ_SCOPE_PERMISSIONS_KEY, handler) !== undefined,
      },
    ];
  });
}

const ROUTES = CONTROLLERS.flatMap(routesOf);

describe('Ola 5: OpenAPI declara la clave y el 403 de cada ruta del CRM restante', () => {
  it('todas las rutas de los controladores de la ola llevan clave y ninguna conserva el techo de roles', () => {
    // 72 de la ola + las dos `GET …/plan-price` (riesgo 299, tarifa del alta y del cambio de plan).
    // Más `PATCH /crm/expedientes/:id/next-contact` (ficha de oportunidad, seguimiento).
    expect(ROUTES.length).toBe(75);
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
        value: route.scoped ? { anyOf: route.keys } : { allOf: route.keys },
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
