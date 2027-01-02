// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DECORATORS } from '@nestjs/swagger/dist/constants';
import { AssuranceController } from '../../assurance/assurance.controller';
import { AssuranceDashboardSeriesController } from '../../assurance/dashboard/assurance-dashboard-series.controller';
import { ExecutionOrderTemplatesController } from '../../tasks/execution-order-templates.controller';
import { ExecutionOrdersController } from '../../tasks/execution-orders.controller';
import { TasksController } from '../../tasks/tasks.controller';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';
import { READ_SCOPE_PERMISSIONS_KEY } from '../decorators/read-scope-permissions.decorator';

const CONTROLLERS = [
  TasksController,
  ExecutionOrdersController,
  ExecutionOrderTemplatesController,
  AssuranceController,
  AssuranceDashboardSeriesController,
];

interface Route {
  verb: string;
  path: string;
  handler: object;
  keys: string[];
  scoped: boolean;
}

const VERBS = ['get', 'post', 'put', 'delete', 'patch'];

function routesOf(controller: { prototype: object }): Route[] {
  const proto = controller.prototype as Record<string, object>;
  const base = String(Reflect.getMetadata(PATH_METADATA, controller));
  return Object.getOwnPropertyNames(proto).flatMap((name) => {
    const handler = proto[name];
    if (typeof handler !== 'function') return [];
    const method = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
    if (method === undefined) return [];
    const sub = String(Reflect.getMetadata(PATH_METADATA, handler)).replace(/^\/|\/$/g, '');
    const path = `/${[base, sub].filter((part) => part && part !== '/').join('/')}`.replace(
      /:(\w+)/g,
      '{$1}',
    );
    return [
      {
        verb: VERBS[method]!,
        path,
        handler,
        keys: (Reflect.getMetadata(PERMISSIONS_KEY, handler) as string[] | undefined) ?? [],
        scoped: Reflect.getMetadata(READ_SCOPE_PERMISSIONS_KEY, handler) !== undefined,
      },
    ];
  });
}

const ROUTES = CONTROLLERS.flatMap(routesOf);

describe('Ola 4: OpenAPI declara la clave y el 403 de cada ruta (B7)', () => {
  // 65 de la ola y las posteriores: `PATCH /assurance/sla-policies/:id` (MOD00 §14.6), las dos
  // de plantillas (§14.3), `POST /tasks/search`,
  // `GET /tasks/:id/links`, `POST :id/unblock-supervised` y `POST :id/extend-retention`.
  it('son las 65 rutas de la ola y las posteriores, todas con clave', () => {
    expect(ROUTES).toHaveLength(72);
    expect(ROUTES.filter((route) => route.keys.length === 0)).toEqual([]);
  });

  it('cada ruta lleva x-required-permissions igual a las claves del guard y un 403', () => {
    for (const route of ROUTES) {
      const extension = Reflect.getMetadata(DECORATORS.API_EXTENSION, route.handler) as
        | Record<string, unknown>
        | undefined;
      expect(extension?.['x-required-permissions']).toEqual(
        route.scoped ? { anyOf: route.keys } : { allOf: route.keys },
      );
      const responses = Reflect.getMetadata(DECORATORS.API_RESPONSE, route.handler) as
        | Record<string, unknown>
        | undefined;
      expect(responses?.['403']).toBeDefined();
    }
  });

  it('el contrato tasks-execution-orders.v1.json coincide con las claves de cada ruta que declara', () => {
    const contract = JSON.parse(
      readFileSync(join(__dirname, '../../../../openapi/tasks-execution-orders.v1.json'), 'utf8'),
    ) as {
      paths: Record<
        string,
        Record<string, { 'x-required-permissions'?: Record<string, string[]> }>
      >;
    };
    // Las rutas de plantillas publican y retiran versiones bajo `execution-order-template-versions`.
    const aliasOf = (path: string) =>
      path.replace('/execution-order-templates/versions/', '/execution-order-template-versions/');
    const byContractPath = new Map(
      ROUTES.map((route) => [`${route.verb} ${aliasOf(route.path)}`, route]),
    );
    let checked = 0;
    for (const [path, operations] of Object.entries(contract.paths)) {
      for (const [verb, operation] of Object.entries(operations)) {
        const route = byContractPath.get(`${verb} ${path}`);
        if (!route) continue;
        expect(operation['x-required-permissions']).toEqual(
          route.scoped ? { anyOf: route.keys } : { allOf: route.keys },
        );
        checked += 1;
      }
    }
    expect(checked).toBe(25);
  });
});
