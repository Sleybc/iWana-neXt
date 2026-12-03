import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AccessPermissionKey, ExecutionOrderStatus, UserRole, WfmWorkType } from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { PERMISSIONS_KEY } from '../../access-control/decorators/permissions.decorator';
import { ExecutionOrdersController } from '../execution-orders.controller';
import { ExecutionOrdersService } from '../services/execution-orders.service';
import { permissionsFor } from '../../access-control/tests/role-permissions';

/**
 * H6 — Paridad del contratista en `POST :id/unblock`
 * (dictamen sec-eng §H6, ADR-091 §D6 condición 2, spec §8 deuda 5).
 *
 * El defecto: `block` admitía CONTRACTOR en `@Roles` y `unblock` lo excluía,
 * mientras `computeAllowedActions` ofrecía UNBLOCK al contratista asignado.
 * La consola ofrecía lo que el API rechazaba.
 *
 * Este spec fija la paridad en los tres niveles —decorador, permiso sembrado
 * y veredicto del guard— y el test de la divergencia (lo ofrecido == lo
 * aceptado para el mismo actor y estado).
 *
 * Alcance: solo lectura del servicio (`computeAllowedActions`,
 * `assertActorAccess` con `@iwana/db` simulado). No toca
 * `execution-orders.service.ts` (serie T0 en paralelo).
 */

let currentOrder: Record<string, unknown> | null = null;

jest.mock('../services/tasks.service', () => ({
  TasksService: class TasksService {},
}));

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db');
  return {
    ...actual,
    TenantContext: {
      getOrThrow: jest.fn().mockReturnValue({
        tenantId: 'tenant-001',
        schemaName: 'tenant_001',
      }),
    },
    runInTenantSchema: jest.fn(
      async (_dataSource: unknown, _schemaName: string, callback: (qr: unknown) => unknown) =>
        callback({
          manager: {
            findOne: jest.fn().mockImplementation(async () => currentOrder),
          },
        }),
    ),
  };
});

// ─── Actores y OT de prueba (sin PII real) ────────────────────────────────────

function contractorActor(sub = 'contractor-001'): JwtPayload {
  return {
    sub,
    email: `${sub}@example.test`,
    role: UserRole.CONTRACTOR,
    tenantId: 'tenant-001',
    schemaName: 'tenant_001',
    jti: `jti-${sub}`,
    type: 'tenant',
  };
}

function technicianActor(sub = 'tech-001'): JwtPayload {
  return {
    sub,
    email: `${sub}@example.test`,
    role: UserRole.TECHNICIAN,
    tenantId: 'tenant-001',
    schemaName: 'tenant_001',
    jti: `jti-${sub}`,
    type: 'tenant',
  };
}

function foreignActor(role: UserRole, sub = 'outsider-001'): JwtPayload {
  return {
    sub,
    email: `${sub}@example.test`,
    role,
    tenantId: 'tenant-001',
    schemaName: 'tenant_001',
    jti: `jti-${sub}`,
    type: 'tenant',
  };
}

function blockedOrderAssignedTo(sub: string) {
  return {
    id: 'eo-h6-001',
    tenantId: 'tenant-001',
    executionOrderNumber: 'OTE-H6-001',
    version: 2,
    status: ExecutionOrderStatus.BLOCKED,
    result: null,
    workType: WfmWorkType.INSTALLATION,
    scheduleEventId: '11111111-1111-4111-8111-111111111111',
    plannedWindowStartAt: new Date('2026-09-10T14:00:00.000Z'),
    plannedWindowEndAt: new Date('2026-09-10T16:00:00.000Z'),
    assignedTechnicianId: sub,
    assignedCrewId: null,
    municipality: 'Bogotá',
    sector: 'Centro',
    organizationSiteId: '22222222-2222-4222-8222-222222222222',
    startedAt: new Date('2026-09-10T14:05:00.000Z'),
    closedAt: null,
    createdAt: new Date('2026-09-10T10:00:00.000Z'),
    updatedAt: new Date('2026-09-10T15:00:00.000Z'),
  };
}

function buildPermissionsContext(actor: JwtPayload, handlerName: 'block' | 'unblock') {
  const handler = ExecutionOrdersController.prototype[
    handlerName as keyof ExecutionOrdersController
  ] as object;
  return {
    getHandler: () => handler,
    getClass: () => ExecutionOrdersController,
    switchToHttp: () => ({
      getRequest: () => ({ user: actor, params: {}, method: 'POST' }),
    }),
  } as never;
}

describe('H6 — paridad del contratista en block/unblock', () => {
  let service: ExecutionOrdersService;
  let permissionsGuard: PermissionsGuard;

  beforeEach(() => {
    service = new ExecutionOrdersService({} as DataSource);
    // Guard real: los permisos efectivos son los de la plantilla de la categoría (ADR-120 ola 4).
    permissionsGuard = new PermissionsGuard(new Reflector(), {
      getEffectivePermissionsForUser: async (sub: string) => [
        ...permissionsFor({
          role: sub.startsWith('tech-')
            ? UserRole.TECHNICIAN
            : sub.replace(/-\d+$/u, '').toUpperCase(),
        }),
      ],
    } as never);
    currentOrder = null;
    jest.clearAllMocks();
  });

  // ── Nivel 1: el decorador iguala al par ────────────────────────────────────

  describe('nivel 1 — block y unblock piden el mismo permiso y ninguno declara @Roles', () => {
    it('declaran exactamente la misma clave', () => {
      const reflector = new Reflector();
      const read = (handlerName: 'block' | 'unblock') => {
        const handler = ExecutionOrdersController.prototype[handlerName] as (
          ...args: never[]
        ) => unknown;
        return {
          permissions: reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
            handler,
            ExecutionOrdersController,
          ]),
          roles: reflector.getAllAndOverride<string[]>('roles', [
            handler,
            ExecutionOrdersController,
          ]),
        };
      };

      expect(read('unblock').permissions).toEqual(read('block').permissions);
      expect(read('unblock').permissions).toEqual([
        AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE,
      ]);
      expect(read('unblock').roles).toBeUndefined();
      expect(read('block').roles).toBeUndefined();
    });
  });

  // ── Nivel 2: el permiso está en la plantilla del rol ───────────────────────

  describe('nivel 2 — plantilla de CONTRACTOR: ejecuta sus órdenes asignadas', () => {
    it('trae EXECUTE y read_assigned, sin read ni SUPERVISE', () => {
      const granted = permissionsFor({ role: UserRole.CONTRACTOR });
      expect(granted.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE)).toBe(true);
      expect(granted.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED)).toBe(true);
      expect(granted.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ)).toBe(false);
      expect(granted.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE)).toBe(false);
      // Paridad con el técnico: las mismas claves de ejecución.
      const technician = permissionsFor({ role: UserRole.TECHNICIAN });
      for (const key of [
        AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE,
        AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
      ]) {
        expect(technician.has(key)).toBe(true);
      }
    });
  });

  // ── Nivel 3: el guard resuelve el mismo veredicto en ambos comandos ────────

  describe('nivel 3 — veredicto del guard para contratista asignado en BLOCKED', () => {
    it('PermissionsGuard acepta a CONTRACTOR en unblock (igual que en block)', async () => {
      const actor = contractorActor();

      await expect(
        permissionsGuard.canActivate(buildPermissionsContext(actor, 'unblock')),
      ).resolves.toBe(true);
      await expect(
        permissionsGuard.canActivate(buildPermissionsContext(actor, 'block')),
      ).resolves.toBe(true);
    });

    it('assertActorAccess resuelve igual para contratista y técnico asignados', async () => {
      currentOrder = blockedOrderAssignedTo('contractor-001');
      await expect(
        service.assertActorAccess(
          'eo-h6-001',
          contractorActor(),
          permissionsFor(contractorActor()),
          true,
          true,
          false,
        ),
      ).resolves.toBeUndefined();

      currentOrder = blockedOrderAssignedTo('tech-001');
      await expect(
        service.assertActorAccess(
          'eo-h6-001',
          technicianActor(),
          permissionsFor(technicianActor()),
          true,
          true,
          false,
        ),
      ).resolves.toBeUndefined();
    });
  });

  // ── El test de la divergencia: lo ofrecido == lo aceptado ──────────────────

  describe('divergencia política↔endpoint (el test que faltaba)', () => {
    it('contratista asignado en BLOCKED: UNBLOCK ofrecido y aceptado', async () => {
      const actor = contractorActor();
      currentOrder = blockedOrderAssignedTo(actor.sub);

      // Lo ofrecido por la política de UI.
      const offered = service.computeAllowedActions(
        currentOrder as never,
        actor,
        permissionsFor(actor),
      );
      expect(offered).toContain('UNBLOCK');

      // Lo aceptado por el endpoint: permiso + ABAC.
      await expect(
        permissionsGuard.canActivate(buildPermissionsContext(actor, 'unblock')),
      ).resolves.toBe(true);
      await expect(
        service.assertActorAccess('eo-h6-001', actor, permissionsFor(actor), true, true, false),
      ).resolves.toBeUndefined();
    });

    it('técnico asignado en BLOCKED: el mismo ofrecido y el mismo aceptado (paridad)', async () => {
      const actor = technicianActor();
      currentOrder = blockedOrderAssignedTo(actor.sub);

      const offered = service.computeAllowedActions(
        currentOrder as never,
        actor,
        permissionsFor(actor),
      );
      expect(offered).toContain('UNBLOCK');
      await expect(
        permissionsGuard.canActivate(buildPermissionsContext(actor, 'unblock')),
      ).resolves.toBe(true);
      await expect(
        service.assertActorAccess('eo-h6-001', actor, permissionsFor(actor), true, true, false),
      ).resolves.toBeUndefined();
    });
  });

  // ── Ningún rol gana alcance ────────────────────────────────────────────────

  describe('sin ampliación de alcance', () => {
    it('contratista NO asignado: sin UNBLOCK ofrecido y ABAC lo rechaza', async () => {
      const actor = contractorActor();
      currentOrder = blockedOrderAssignedTo('tech-001');

      const offered = service.computeAllowedActions(
        currentOrder as never,
        actor,
        permissionsFor(actor),
      );
      expect(offered).not.toContain('UNBLOCK');

      await expect(
        service.assertActorAccess('eo-h6-001', actor, permissionsFor(actor), true, true, false),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it.each([UserRole.SUBSCRIBER, UserRole.PARTNER, UserRole.AUDITOR, UserRole.SALES])(
      'rol ajeno %s: sin EXECUTE en su plantilla, PermissionsGuard rechaza unblock y block',
      async (role) => {
        for (const handler of ['unblock', 'block'] as const) {
          await expect(
            permissionsGuard.canActivate(
              buildPermissionsContext(foreignActor(role, `${role.toLowerCase()}-001`), handler),
            ),
          ).rejects.toThrow(ForbiddenException);
        }
      },
    );
  });
});
