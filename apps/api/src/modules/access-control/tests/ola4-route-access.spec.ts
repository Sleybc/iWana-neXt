// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import 'reflect-metadata';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { AssuranceController } from '../../assurance/assurance.controller';
import { AssuranceDashboardSeriesController } from '../../assurance/dashboard/assurance-dashboard-series.controller';
import { ExecutionOrdersController } from '../../tasks/execution-orders.controller';
import { ExecutionOrderTemplatesController } from '../../tasks/execution-order-templates.controller';
import { PermissionsGuard } from '../guards/permissions.guard';
import { categoryKeys } from './category-keys';

/**
 * ADR-120 ola 4, B3/H6: con `@Roles` retirado, pasa quien tiene la clave. Se ejercen los guards
 * reales sobre los handlers reales y las claves de cada plantilla estándar, o las de un rol de
 * empresa que las recibe sin categoría.
 */
async function passes(
  controller: object,
  method: string,
  role: UserRole,
  keys: ReadonlySet<AccessPermissionKey> = categoryKeys(role),
): Promise<boolean> {
  const reflector = new Reflector();
  const handler = (controller as Record<string, () => unknown>)[method]!;
  const context = {
    getHandler: () => handler,
    getClass: () => (controller as { constructor: () => unknown }).constructor,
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
    const roleOk = new RolesGuard(reflector).canActivate(context);
    const permissionOk = await new PermissionsGuard(reflector, {
      getEffectivePermissionsForUser: async () => [...keys],
    } as never).canActivate(context);
    return roleOk && permissionOk;
  } catch {
    return false;
  }
}

const K = AccessPermissionKey;
const assurance = AssuranceController.prototype;
const series = AssuranceDashboardSeriesController.prototype;
const orders = ExecutionOrdersController.prototype;

describe('Ola 4: acceso por permiso en las rutas retiradas del techo de roles', () => {
  describe('claves de ADMIN solamente: corregir la presentación de una PQR y crear o cambiar políticas de SLA', () => {
    it.each([
      [
        'PATCH tickets/:id/pqr-received-at',
        'correctPqrReceivedAt',
        K.ASSURANCE_TICKETS_PQR_RECEIVED_AT_CORRECT,
      ],
      ['POST sla-policies', 'createSlaPolicy', K.ASSURANCE_SLA_POLICIES_MANAGE],
      ['PATCH sla-policies/:id', 'updateSlaPolicy', K.ASSURANCE_SLA_POLICIES_MANAGE],
    ])(
      '%s: NOC recibe 403, ADMIN pasa y un rol de empresa con la clave pasa',
      async (_route, method, key) => {
        expect(await passes(assurance, method, UserRole.NOC)).toBe(false);
        expect(await passes(assurance, method, UserRole.ADMIN)).toBe(true);
        expect(await passes(assurance, method, UserRole.SUPPORT, new Set([key]))).toBe(true);
      },
    );
  });

  describe('plantillas de órdenes de trabajo', () => {
    const templates = ExecutionOrderTemplatesController.prototype;

    it('publicar exige el permiso de cambio; ver la plantilla en uso, el de consulta', async () => {
      const onlyRead = new Set([K.OPERATIONS_EXECUTION_ORDER_TEMPLATES_READ]);
      expect(await passes(templates, 'publishTemplate', UserRole.SUPPORT, onlyRead)).toBe(false);
      expect(await passes(templates, 'listInUse', UserRole.SUPPORT, onlyRead)).toBe(true);
      expect(await passes(templates, 'listInUse', UserRole.TECHNICIAN, new Set())).toBe(false);
      expect(
        await passes(
          templates,
          'publishTemplate',
          UserRole.SUPPORT,
          new Set([K.OPERATIONS_EXECUTION_ORDER_TEMPLATES_MANAGE]),
        ),
      ).toBe(true);
    });
  });

  describe('serie del tablero de aseguramiento', () => {
    it('NOC y SUPPORT pasan; AUDITOR y TECHNICIAN reciben 403', async () => {
      expect(await passes(series, 'getSeries', UserRole.NOC)).toBe(true);
      expect(await passes(series, 'getSeries', UserRole.SUPPORT)).toBe(true);
      expect(await passes(series, 'getSeries', UserRole.AUDITOR)).toBe(false);
      expect(await passes(series, 'getSeries', UserRole.TECHNICIAN)).toBe(false);
    });
  });

  describe('conciliación y salud del relay: claves propias, distintas de supervise y read', () => {
    it('reconciliation: SUPPORT con supervise recibe 403; NOC, ADMIN y quien tenga reconcile pasan', async () => {
      const supportWithSupervise = new Set([
        ...categoryKeys(UserRole.SUPPORT),
        K.OPERATIONS_EXECUTION_ORDERS_SUPERVISE,
      ]);
      expect(await passes(orders, 'reconcileOrder', UserRole.SUPPORT, supportWithSupervise)).toBe(
        false,
      );
      expect(await passes(orders, 'reconcileOrder', UserRole.NOC)).toBe(true);
      expect(await passes(orders, 'reconcileOrder', UserRole.ADMIN)).toBe(true);
      expect(
        await passes(
          orders,
          'reconcileOrder',
          UserRole.TECHNICIAN,
          new Set([K.OPERATIONS_EXECUTION_ORDERS_RECONCILE]),
        ),
      ).toBe(true);
    });

    it('health/relay: `read` no basta; pasa NOC, ADMIN y quien tenga relay_health.read', async () => {
      const onlyRead = new Set([K.OPERATIONS_EXECUTION_ORDERS_READ]);
      expect(await passes(orders, 'getRelayHealth', UserRole.NOC, onlyRead)).toBe(false);
      expect(await passes(orders, 'getRelayHealth', UserRole.NOC)).toBe(true);
      expect(await passes(orders, 'getRelayHealth', UserRole.ADMIN)).toBe(true);
      expect(
        await passes(
          orders,
          'getRelayHealth',
          UserRole.CONTRACTOR,
          new Set([K.OPERATIONS_EXECUTION_ORDERS_RELAY_HEALTH_READ]),
        ),
      ).toBe(true);
    });
  });
});
