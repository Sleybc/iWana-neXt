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
import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import { PermissionsGuard } from '../guards/permissions.guard';
import { INTERNAL_TENANT_ROLES } from './access-route-inventory';
import { SNAPSHOT_FIXTURE_PATH } from './access-snapshot';
import { AGENDA_ZONE_KEYS_FROZEN } from './agenda-zone-keys';
import { categoryKeys } from './category-keys';
import { OLA8_ROUTES, type Ola8Route } from './ola8-routes';

const K = AccessPermissionKey;

/**
 * ADR-120 ola 8, B3: sin `@Roles`, pasa quien tiene la clave. `PermissionsGuard` real sobre los
 * handlers reales: la tabla ruta → clave queda congelada, las plantillas pasan exactamente las
 * categorías de la foto, y cada clave tiene una categoría que entra y otra con 403.
 */
async function passes(
  route: Ola8Route,
  role: UserRole,
  keys: ReadonlySet<AccessPermissionKey> = categoryKeys(role),
): Promise<boolean> {
  const context = {
    getHandler: () => route.handler,
    getClass: () => (route.controller as { constructor: () => unknown }).constructor,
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
    return await new PermissionsGuard(new Reflector(), {
      getEffectivePermissionsForUser: async () => [...keys],
    } as never).canActivate(context);
  } catch {
    return false;
  }
}

/** Tabla congelada ruta → clave (D-1). Cambiarla es cambiar el contrato de acceso. */
const ROUTE_KEYS: ReadonlyArray<readonly [string, AccessPermissionKey]> = [
  ['DELETE /wfm/events/:id', K.WFM_DISPATCH_MANAGE],
  ['DELETE /wfm/operational-eventualities/:id', K.WFM_EVENTUALITIES_MANAGE],
  ['GET /wfm/dashboard/summary', K.WFM_DISPATCH_READ],
  ['GET /wfm/dispatch-sites', K.WFM_DISPATCH_READ],
  ['GET /wfm/eligible-assignees', K.WFM_PLANNING_READ],
  ['GET /wfm/events', K.WFM_SCHEDULE_READ],
  ['GET /wfm/events/:id', K.WFM_SCHEDULE_READ],
  ['GET /wfm/non-realization-causes', K.WFM_SCHEDULE_READ],
  ['GET /wfm/operational-eventualities', K.WFM_DISPATCH_READ],
  ['GET /wfm/subscribers/:subscriberId/upcoming-visits', K.WFM_DISPATCH_READ],
  ['GET /wfm/technicians/availability', K.WFM_DISPATCH_READ],
  ['GET /wfm/visit-requests', K.WFM_DISPATCH_READ],
  ['GET /wfm/visit-requests/:id', K.WFM_VISIT_REQUESTS_READ],
  ['GET /wfm/visit-requests/filter-options', K.WFM_DISPATCH_READ],
  ['GET /wfm/work-orders', K.WFM_SCHEDULE_READ],
  ['GET /wfm/work-orders/:id', K.WFM_SCHEDULE_READ],
  ['PATCH /wfm/events/:id', K.WFM_DISPATCH_MANAGE],
  ['PATCH /wfm/events/:id/status', K.WFM_WORK_ORDERS_EXECUTE],
  ['PATCH /wfm/operational-eventualities/:id/status', K.WFM_EVENTUALITIES_MANAGE],
  ['PATCH /wfm/visit-requests/:id/context', K.WFM_VISIT_REQUESTS_MANAGE],
  ['PATCH /wfm/work-orders/:id/status', K.WFM_WORK_ORDERS_EXECUTE],
  ['POST /portal/search', K.PORTAL_SEARCH_USE],
  ['POST /wfm/events', K.WFM_VISIT_REQUESTS_MANAGE],
  ['POST /wfm/events/:id/move-to-pending', K.WFM_DISPATCH_MANAGE],
  ['POST /wfm/events/:id/reschedule', K.WFM_DISPATCH_MANAGE],
  ['POST /wfm/events/:id/review-cause', K.WFM_DISPATCH_MANAGE],
  ['POST /wfm/operating-window/resolve', K.WFM_PLANNING_READ],
  ['POST /wfm/operational-eventualities', K.WFM_EVENTUALITIES_MANAGE],
  ['POST /wfm/schedule-recommendations', K.WFM_VISIT_REQUESTS_MANAGE],
  ['POST /wfm/technicians/availability', K.WFM_DISPATCH_MANAGE],
  ['POST /wfm/visit-requests', K.WFM_SCHEDULE_MANAGE],
  ['POST /wfm/visit-requests/:id/cancel', K.WFM_VISIT_REQUESTS_MANAGE],
  ['POST /wfm/visit-requests/:id/reject', K.WFM_VISIT_REQUESTS_MANAGE],
  ['POST /wfm/visit-requests/:id/schedule', K.WFM_VISIT_REQUESTS_MANAGE],
  ['POST /wfm/visit-requests/:id/schedule-recommendations', K.WFM_VISIT_REQUESTS_MANAGE],
];

/** Claves adicionales de las rutas de la tabla que aceptan «cualquiera de». */
const EXTRA_KEYS: Readonly<Record<string, readonly AccessPermissionKey[]>> = {
  // H-11 (deuda D2): la bandeja admite también la clave de las solicitudes.
  'GET /wfm/visit-requests': [K.WFM_VISIT_REQUESTS_READ],
  // Quien lee órdenes necesita las causas para cerrarlas como no ejecutadas.
  'GET /wfm/non-realization-causes': [
    K.OPERATIONS_EXECUTION_ORDERS_READ,
    K.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
  ],
};

/** Por clave: una categoría cuya plantilla la trae (entra) y otra que no (403). */
const KEY_PROBES: ReadonlyArray<readonly [AccessPermissionKey, UserRole, UserRole]> = [
  [K.WFM_SCHEDULE_READ, UserRole.TECHNICIAN, UserRole.SALES],
  [K.WFM_SCHEDULE_MANAGE, UserRole.ADMIN, UserRole.NOC],
  [K.WFM_WORK_ORDERS_EXECUTE, UserRole.CONTRACTOR, UserRole.SALES],
  [K.WFM_DISPATCH_READ, UserRole.SUPPORT, UserRole.TECHNICIAN],
  [K.WFM_DISPATCH_MANAGE, UserRole.NOC, UserRole.TECHNICIAN],
  [K.WFM_VISIT_REQUESTS_READ, UserRole.SALES, UserRole.TECHNICIAN],
  [K.WFM_VISIT_REQUESTS_MANAGE, UserRole.SALES, UserRole.TECHNICIAN],
  [K.WFM_PLANNING_READ, UserRole.CONTRACTOR, UserRole.ACCOUNTANT],
  [K.WFM_EVENTUALITIES_MANAGE, UserRole.ADMIN, UserRole.NOC],
  [K.PORTAL_SEARCH_USE, UserRole.AUDITOR, UserRole.HR],
];

/** Gemelas: la de lectura no abre la de gestión ni al revés, y la agenda no abre el despacho. */
const TWINS: Partial<Record<AccessPermissionKey, AccessPermissionKey[]>> = {
  [K.WFM_DISPATCH_READ]: [K.WFM_DISPATCH_MANAGE, K.WFM_SCHEDULE_READ],
  [K.WFM_DISPATCH_MANAGE]: [K.WFM_DISPATCH_READ, K.WFM_SCHEDULE_MANAGE],
  [K.WFM_VISIT_REQUESTS_READ]: [K.WFM_VISIT_REQUESTS_MANAGE],
  [K.WFM_VISIT_REQUESTS_MANAGE]: [K.WFM_VISIT_REQUESTS_READ],
};

const byId = new Map(OLA8_ROUTES.map((route) => [route.id, route]));
const AGENDA_ROUTE = 'GET /wfm/agenda-settings';
const CLOSURES_ROUTE = 'GET /wfm/calendar-closures';
const RESCHEDULES_ROUTE = 'GET /wfm/events/:id/reschedules';

const FIXTURE_ALLOWED = (
  JSON.parse(readFileSync(SNAPSHOT_FIXTURE_PATH, 'utf8')) as {
    routes: Record<string, { allowed: string[] }>;
  }
).routes;

describe('Ola 8: acceso por permiso en WFM y en la búsqueda del portal', () => {
  it('las 38 rutas declaran exactamente la clave de la tabla congelada y ninguna conserva @Roles', () => {
    // Fuera de la tabla: `GET /wfm/agenda-settings` (14 claves congeladas), `GET /wfm/calendar-closures`
    // (`wfm.schedule.read`) y `GET /wfm/events/:id/reschedules` (`wfm.schedule.read`); cada una con su prueba.
    expect(
      OLA8_ROUTES.filter(
        (route) =>
          route.id !== AGENDA_ROUTE &&
          route.id !== CLOSURES_ROUTE &&
          route.id !== RESCHEDULES_ROUTE,
      )
        .map((route) => [route.id, route.keys])
        .sort(),
    ).toEqual(ROUTE_KEYS.map(([id, key]) => [id, [key, ...(EXTRA_KEYS[id] ?? [])]]).sort());
    expect(byId.get(AGENDA_ROUTE)?.keys).toEqual(AGENDA_ZONE_KEYS_FROZEN);
    expect(byId.get(CLOSURES_ROUTE)?.keys).toEqual([K.WFM_SCHEDULE_READ]);
    expect(byId.get(RESCHEDULES_ROUTE)?.keys).toEqual([K.WFM_SCHEDULE_READ]);
    expect(AGENDA_ZONE_KEYS_FROZEN).toHaveLength(14);
    expect(
      OLA8_ROUTES.filter((route) => Reflect.getMetadata(ROLES_KEY, route.handler) !== undefined),
    ).toEqual([]);
  });

  it.each(ROUTE_KEYS)(
    '%s: con las plantillas pasan exactamente las categorías de la foto',
    async (id) => {
      const passing: string[] = [];
      for (const role of INTERNAL_TENANT_ROLES) {
        if (await passes(byId.get(id)!, role)) passing.push(role);
      }
      const expected = FIXTURE_ALLOWED[id]!.allowed.filter((role) =>
        (INTERNAL_TENANT_ROLES as readonly string[]).includes(role),
      );
      // H-11: SALES (con `wfm.visit_requests.read`) también lista la bandeja.
      if (id === 'GET /wfm/visit-requests') {
        expected.push(UserRole.SALES);
      }
      expect(passing.sort()).toEqual(expected.sort());
    },
  );

  it.each(KEY_PROBES)(
    '%s: %s entra con su plantilla y %s recibe 403',
    async (key, inside, outside) => {
      const routes = ROUTE_KEYS.filter(([, routeKey]) => routeKey === key);
      expect(routes.length).toBeGreaterThan(0);
      for (const [id] of routes) {
        expect({ id, inside: await passes(byId.get(id)!, inside) }).toEqual({ id, inside: true });
        expect({ id, outside: await passes(byId.get(id)!, outside) }).toEqual({
          id,
          outside: false,
        });
      }
    },
  );

  it('GET /wfm/agenda-settings: basta una clave de pantalla con horas; sin ninguna, o solo con tenant.read, da 403', async () => {
    const route = byId.get(AGENDA_ROUTE)!;
    const holding = (...keys: AccessPermissionKey[]) => passes(route, UserRole.HR, new Set(keys));
    for (const key of AGENDA_ZONE_KEYS_FROZEN) {
      expect({ key, open: await holding(key) }).toEqual({ key, open: true });
    }
    expect(await holding()).toBe(false);
    // Gestionar no es leer: las gemelas de escritura y `tenant.read` no abren la zona.
    expect(
      await holding(
        K.TENANT_READ,
        K.WFM_VISIT_REQUESTS_MANAGE,
        K.WFM_SCHEDULE_MANAGE,
        K.OPERATIONS_TASKS_CREATE,
        K.COMMERCIAL_PRICING_MANAGE,
        K.INVENTORY_PURCHASING_READ,
      ),
    ).toBe(false);
  });

  it('GET /wfm/non-realization-causes: basta leer la agenda o las órdenes; ejecutar sin leer da 403', async () => {
    const route = byId.get('GET /wfm/non-realization-causes')!;
    const holding = (...keys: AccessPermissionKey[]) => passes(route, UserRole.HR, new Set(keys));
    expect(await holding(K.WFM_SCHEDULE_READ)).toBe(true);
    expect(await holding(K.OPERATIONS_EXECUTION_ORDERS_READ)).toBe(true);
    expect(await holding(K.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED)).toBe(true);
    expect(await holding()).toBe(false);
    expect(
      await holding(K.OPERATIONS_EXECUTION_ORDERS_EXECUTE, K.WFM_DISPATCH_READ, K.TENANT_READ),
    ).toBe(false);
  });

  it('GET /wfm/events/:id/reschedules: la misma clave que GET /wfm/events/:id, wfm.schedule.read', async () => {
    const route = byId.get(RESCHEDULES_ROUTE)!;
    const holding = (...keys: AccessPermissionKey[]) => passes(route, UserRole.HR, new Set(keys));
    expect(await holding(K.WFM_SCHEDULE_READ)).toBe(true);
    expect(await holding()).toBe(false);
    expect(await holding(K.WFM_DISPATCH_READ, K.WFM_SCHEDULE_MANAGE, K.TENANT_READ)).toBe(false);
  });

  it('GET /wfm/calendar-closures: basta wfm.schedule.read, sin wfm.planning.read; con otras claves de WFM da 403', async () => {
    const route = byId.get(CLOSURES_ROUTE)!;
    const holding = (...keys: AccessPermissionKey[]) => passes(route, UserRole.HR, new Set(keys));
    expect(await holding(K.WFM_SCHEDULE_READ)).toBe(true);
    expect(await holding()).toBe(false);
    // Ni el horario (planning.read) ni el despacho ni la gestión de la agenda abren los cierres.
    expect(
      await holding(
        K.WFM_PLANNING_READ,
        K.WFM_DISPATCH_READ,
        K.WFM_SCHEDULE_MANAGE,
        K.WFM_VISIT_REQUESTS_READ,
        K.TENANT_READ,
      ),
    ).toBe(false);
  });

  it.each(Object.entries(TWINS))(
    'las rutas de %s no se abren con su gemela',
    async (key, twins) => {
      for (const [id] of ROUTE_KEYS.filter(([, routeKey]) => routeKey === key)) {
        // Un rol de empresa con la gemela asignada a una categoría sin claves WFM.
        expect({ id, open: await passes(byId.get(id)!, UserRole.HR, new Set(twins)) }).toEqual({
          id,
          open: false,
        });
        expect({
          id,
          open: await passes(byId.get(id)!, UserRole.HR, new Set([key as AccessPermissionKey])),
        }).toEqual({ id, open: true });
      }
    },
  );
});
