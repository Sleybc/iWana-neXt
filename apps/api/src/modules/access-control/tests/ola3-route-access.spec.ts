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
import { BillingDashboardController } from '../../billing/dashboard/billing-dashboard.controller';
import { InventoryController } from '../../inventory/inventory.controller';
import { PurchasingController } from '../../inventory/purchasing.controller';
import { PermissionsGuard } from '../guards/permissions.guard';
import { categoryKeys } from './category-keys';

/**
 * ADR-120 ola 3, B4: con `@Roles` retirado, pasa quien tiene la clave. Se ejercen los guards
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

const inventory = InventoryController.prototype;
const purchasing = PurchasingController.prototype;
const dashboard = BillingDashboardController.prototype;

describe('Ola 3: acceso por permiso en las rutas retiradas del techo de roles', () => {
  describe('D-1: ajustes, cierre de conteo y bajas piden inventory.stock.adjust', () => {
    it.each([
      ['POST inventory/adjustments', 'createAdjustment'],
      ['POST inventory/counts/:id/close', 'closeCount'],
      ['POST inventory/write-offs/:id/approve', 'approveWriteOff'],
      ['POST inventory/write-offs/:id/reject', 'rejectWriteOff'],
    ])('%s: NOC recibe 403 y un rol de empresa con la clave pasa', async (_route, method) => {
      expect(await passes(inventory, method, UserRole.NOC)).toBe(false);
      expect(
        await passes(
          inventory,
          method,
          UserRole.TECHNICIAN,
          new Set([AccessPermissionKey.INVENTORY_STOCK_ADJUST]),
        ),
      ).toBe(true);
      expect(await passes(inventory, method, UserRole.ADMIN)).toBe(true);
    });
  });

  describe('D-3: el resumen de facturación pide billing.dashboard.read', () => {
    it('SUPPORT y AUDITOR reciben 403; SALES, ACCOUNTANT y ADMIN pasan', async () => {
      expect(await passes(dashboard, 'summary', UserRole.SUPPORT)).toBe(false);
      expect(await passes(dashboard, 'summary', UserRole.AUDITOR)).toBe(false);
      expect(await passes(dashboard, 'summary', UserRole.SALES)).toBe(true);
      expect(await passes(dashboard, 'summary', UserRole.ACCOUNTANT)).toBe(true);
      expect(await passes(dashboard, 'summary', UserRole.ADMIN)).toBe(true);
    });
  });

  describe('D-2: los presets de tributos piden inventory.purchasing.manage', () => {
    it('AUDITOR recibe 403 en tax-presets y 200 en purchasing/orders', async () => {
      expect(await passes(purchasing, 'listTaxPresets', UserRole.AUDITOR)).toBe(false);
      expect(await passes(purchasing, 'listOrders', UserRole.AUDITOR)).toBe(true);
    });
  });
});
