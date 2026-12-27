// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga; se importa vía AppModule.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import {
  ACCESS_OLA4_232_CATALOG,
  ACCESS_OLA4_232_PROFILE_RULES,
  ACCESS_OLA4_232_TEMPLATE_ADDED,
  ACCESS_OLA4_232_TEMPLATE_REMOVED,
  OLA4_232_CEILINGS,
} from '../../../../../../packages/database/src/migrations/tenant/232_access_tasks_assurance_keys';
import { AssuranceController } from '../../assurance/assurance.controller';
import { ExecutionOrderAccessGuard } from '../../tasks/guards/execution-order-access.guard';
import { ExecutionOrdersController } from '../../tasks/execution-orders.controller';
import { TasksController } from '../../tasks/tasks.controller';
import {
  MOD00_ACCESS_V2_CATALOG,
  MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES,
  PERSONAL_DATA_PERMISSION_PURPOSES,
  SUSPENSION_CEILINGS,
} from '../access-control.constants';
import { requestAccessScopeFactory } from '../decorators/read-scope-permissions.decorator';
import { collectRoutes } from './access-route-inventory';

const TENANT_ROLES: string[] = Object.values(UserRole);
const templateKeys = (role: UserRole): readonly AccessPermissionKey[] =>
  MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find((template) => template.baseRoleConstraint === role)
    ?.permissionKeys ?? [];

describe('Constante = migración tenant 232 (ADR-120 ola 4)', () => {
  it('el catálogo de la migración da el mismo módulo, acción, descripción y finalidad', () => {
    for (const [key, moduleKey, action, description, purpose] of ACCESS_OLA4_232_CATALOG) {
      const entry = MOD00_ACCESS_V2_CATALOG.find((candidate) => candidate.permissionKey === key);
      expect({
        key,
        moduleKey: entry?.moduleKey,
        action: entry?.action,
        description: entry?.description,
        purpose: PERSONAL_DATA_PERMISSION_PURPOSES[key as AccessPermissionKey] ?? null,
      }).toEqual({ key, moduleKey, action, description, purpose });
      expect(entry?.availability).toBe('ASSIGNABLE');
    }
  });

  it('cada plantilla trae las claves que la migración añade y no las que quita', () => {
    for (const [role, keys] of Object.entries(ACCESS_OLA4_232_TEMPLATE_ADDED)) {
      for (const key of keys)
        expect({
          role,
          key,
          has: templateKeys(role as UserRole).includes(key as AccessPermissionKey),
        }).toEqual({ role, key, has: true });
    }
    for (const [role, keys] of Object.entries(ACCESS_OLA4_232_TEMPLATE_REMOVED)) {
      for (const key of keys)
        expect({
          role,
          key,
          has: templateKeys(role as UserRole).includes(key as AccessPermissionKey),
        }).toEqual({ role, key, has: false });
    }
  });

  it('ninguna plantilla trae una clave de la ola fuera de su techo', () => {
    const offenders: string[] = [];
    for (const role of TENANT_ROLES.filter((candidate) => candidate !== UserRole.ADMIN)) {
      for (const key of templateKeys(role as UserRole)) {
        const ceiling = OLA4_232_CEILINGS[key];
        if (ceiling && !ceiling.includes(role)) offenders.push(`${role}: ${key}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('la regla de traducción de cada clave es su techo (D7.4)', () => {
    for (const [key, , categories] of ACCESS_OLA4_232_PROFILE_RULES) {
      expect({ key, categories: [...categories].sort() }).toEqual({
        key,
        categories: [...(OLA4_232_CEILINGS[key] ?? [])].sort(),
      });
    }
  });

  it('SUSPENSION_CEILINGS trae los techos de la ola 4 de la migración', () => {
    const sorted = (map: Record<string, readonly string[]>) =>
      Object.fromEntries(Object.entries(map).map(([key, roles]) => [key, [...roles].sort()]));
    const ola4 = Object.fromEntries(
      Object.entries(SUSPENSION_CEILINGS).filter(([key]) => key in OLA4_232_CEILINGS),
    ) as Record<string, readonly string[]>;
    expect(sorted(ola4)).toEqual(sorted(OLA4_232_CEILINGS));
  });

  it('las dos claves sin traducción (pqr_received_at.correct y sla_policies.manage) solo las trae ADMIN', () => {
    for (const key of [
      AccessPermissionKey.ASSURANCE_TICKETS_PQR_RECEIVED_AT_CORRECT,
      AccessPermissionKey.ASSURANCE_SLA_POLICIES_MANAGE,
    ]) {
      expect(TENANT_ROLES.filter((role) => templateKeys(role as UserRole).includes(key))).toEqual([
        'ADMIN',
      ]);
    }
  });

  it('manage_assigned no está en ninguna plantilla (solo destino de traducción de perfiles propios)', () => {
    expect(
      TENANT_ROLES.filter(
        (role) =>
          role !== 'ADMIN' &&
          templateKeys(role as UserRole).includes(
            AccessPermissionKey.ASSURANCE_TICKETS_MANAGE_ASSIGNED,
          ),
      ),
    ).toEqual([]);
  });
});

describe('D-1 y D-2: alcance por recurso en tareas y soporte', () => {
  const routes = collectRoutes().filter(
    (route) =>
      route.readScope !== null &&
      (route.permissions ?? []).some(
        (key) => key.startsWith('operations.') || key.startsWith('assurance.'),
      ),
  );
  const controllers: Record<string, Function> = {
    TasksController,
    ExecutionOrdersController,
    AssuranceController,
  };

  it('hay rutas con alcance «asignados» o «propias» en tareas, órdenes y soporte', () => {
    expect(routes.length).toBeGreaterThanOrEqual(25);
  });

  it('cada una pasa el alcance a su servicio, o la autoriza `ExecutionOrderAccessGuard` por recurso', () => {
    const missing = routes
      .filter((route) => {
        const controller = controllers[route.controller];
        const args = (Reflect.getMetadata(
          ROUTE_ARGS_METADATA,
          controller as Function,
          route.handler,
        ) ?? {}) as Record<string, { factory?: unknown }>;
        const hasScopeParam = Object.values(args).some(
          (arg) => arg.factory === requestAccessScopeFactory,
        );
        const guardedByResource =
          route.id.includes('/:id') && route.guards.includes(ExecutionOrderAccessGuard.name);
        return !hasScopeParam && !guardedByResource;
      })
      .map((route) => `${route.id} (${route.controller}.${route.handler})`);
    expect(missing).toEqual([]);
  });
});

describe('D-2 y D-8: ninguna decisión por rol del actor en tareas y soporte', () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return name === 'tests' ? [] : walk(path);
      return path.endsWith('.ts') && !path.endsWith('.spec.ts') ? [path] : [];
    });
  const sources = [
    ...walk(join(__dirname, '../../tasks')),
    ...walk(join(__dirname, '../../assurance')),
  ];

  it('ningún archivo lee `actor.role` ni conserva los techos por rol retirados', () => {
    const offenders = sources.filter((file) =>
      /\bactor\??\.role\b|LIST_RESTRICTED_ROLES|TICKET_OWNERSHIP_RESTRICTED_ROLES|TICKET_STATUS_CHANGE_ROLES|ROLES_RESTRICTED_FROM_INTERNAL_COMMENTS|ROLES_ALLOWED_ASSIGNMENT_NOTE/u.test(
        readFileSync(file, 'utf8'),
      ),
    );
    expect(offenders).toEqual([]);
  });

  it('`UserRole` solo se usa para la elegibilidad del responsable de una tarea (D-8)', () => {
    const withRole = sources
      .filter((file) => /\bUserRole\b/u.test(readFileSync(file, 'utf8')))
      .map((file) => file.slice(file.lastIndexOf('/') + 1))
      .sort();
    expect(withRole).toEqual(['task-assignment.service.ts', 'tasks.service.ts']);
  });

  it('ninguna ruta de tareas ni de soporte conserva `@Roles` (el permiso es la única autoridad)', () => {
    const withRoles = collectRoutes()
      .filter((route) =>
        [
          'TasksController',
          'ExecutionOrdersController',
          'ExecutionOrderTemplatesController',
          'AssuranceController',
          'AssuranceDashboardSeriesController',
        ].includes(route.controller),
      )
      .filter((route) => route.roles !== null)
      .map((route) => route.id);
    expect(withRoles).toEqual([]);
  });
});

describe('Clave por ruta y categorías que la reciben (ADR-120 ola 4)', () => {
  const routes = collectRoutes();
  const keysOf = (id: string): string[] => {
    const route = routes.find((candidate) => candidate.id === id);
    expect(route).toBeDefined();
    return route!.readScope
      ? [route!.readScope.all, route!.readScope.assigned, route!.readScope.own].filter(
          (key): key is AccessPermissionKey => key !== undefined,
        )
      : (route!.permissions ?? []);
  };
  const holders = (key: string): string[] =>
    TENANT_ROLES.filter((role) =>
      templateKeys(role as UserRole).includes(key as AccessPermissionKey),
    );

  it.each([
    [
      'PATCH /assurance/tickets/:id/pqr-received-at',
      AccessPermissionKey.ASSURANCE_TICKETS_PQR_RECEIVED_AT_CORRECT,
      ['ADMIN'],
    ],
    ['POST /assurance/sla-policies', AccessPermissionKey.ASSURANCE_SLA_POLICIES_MANAGE, ['ADMIN']],
    [
      'PATCH /assurance/sla-policies/:id',
      AccessPermissionKey.ASSURANCE_SLA_POLICIES_MANAGE,
      ['ADMIN'],
    ],
    [
      'GET /assurance/dashboard/series',
      AccessPermissionKey.ASSURANCE_DASHBOARD_SERIES_READ,
      ['ADMIN', 'NOC', 'SUPPORT'],
    ],
    [
      'GET /tasks/execution-orders/:id/reconciliation',
      AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_RECONCILE,
      ['ADMIN', 'NOC'],
    ],
    [
      'GET /tasks/execution-orders/health/relay',
      AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_RELAY_HEALTH_READ,
      ['ADMIN', 'NOC'],
    ],
  ])(
    '%s pide solo %s y la reciben %j (AUDITOR, NOC o SOPORTE sin ella dan 403)',
    (id, key, expected) => {
      expect(keysOf(id)).toEqual([key]);
      expect(holders(key).sort()).toEqual([...expected].sort());
    },
  );

  it('la lectura de tickets y de órdenes acepta «todas» o «asignadas»; el técnico solo trae «asignadas»', () => {
    expect(keysOf('GET /assurance/tickets')).toEqual([
      AccessPermissionKey.ASSURANCE_TICKETS_READ,
      AccessPermissionKey.ASSURANCE_TICKETS_READ_ASSIGNED,
    ]);
    expect(keysOf('GET /tasks/execution-orders/:id')).toEqual([
      AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
      AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
    ]);
    for (const [all, assigned] of [
      [
        AccessPermissionKey.ASSURANCE_TICKETS_READ,
        AccessPermissionKey.ASSURANCE_TICKETS_READ_ASSIGNED,
      ],
      [
        AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
        AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
      ],
      [
        AccessPermissionKey.OPERATIONS_TASKS_READ,
        AccessPermissionKey.OPERATIONS_TASKS_READ_ASSIGNED,
      ],
    ] as const) {
      expect(templateKeys(UserRole.TECHNICIAN)).toContain(assigned);
      expect(templateKeys(UserRole.TECHNICIAN)).not.toContain(all);
      expect(templateKeys(UserRole.CONTRACTOR)).not.toContain(all);
    }
  });

  it('SUPPORT no trae `supervise` ni `reconcile`: coordina con `read` y no reasigna (D-4)', () => {
    const support = templateKeys(UserRole.SUPPORT);
    expect(support).not.toContain(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE);
    expect(support).not.toContain(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_RECONCILE);
  });
});
