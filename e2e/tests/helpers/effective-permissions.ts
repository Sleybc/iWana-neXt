import type { Page, Route } from '@playwright/test';

interface EffectivePermissionsMockOptions {
  userId: string;
  role: string;
  effectivePermissions: readonly string[];
}

/** Claves de Comercial e Impuestos de ADMIN tras la ola 6 de ADR-120 (D-5). */
export const COMMERCIAL_TAX_ADMIN_PERMISSIONS = [
  'commercial.catalog.read',
  'commercial.catalog.manage',
  'commercial.offers.read',
  'commercial.prices.read',
  'commercial.compatibility.read',
  'commercial.pricing.manage',
  'taxation.read',
  'taxation.manage',
  'taxation.definitions.delete',
  'taxation.simulate',
] as const;

/**
 * Claves con las que ADMIN abre Accesos tras la ola 7 de ADR-120 (D-9): lectura con las dos
 * lecturas de access-control, escritura con las `ADMIN_ONLY` y política de autenticación con
 * `tenant.read` y `tenant.settings.manage`.
 */
export const ACCESS_SETTINGS_ADMIN_PERMISSIONS = [
  'settings.read',
  'access.permissions.read',
  'access.profiles.read',
  'access.profiles.manage',
  'access.assignments.manage',
  'tenant.read',
  'tenant.settings.manage',
] as const;

/**
 * Claves con las que ADMIN usa la búsqueda global tras la ola 8 de ADR-120 (D-8): la caja sale de
 * `portal.search.use` y cada grupo, del ítem del menú o la clave de su tipo. Se suma a
 * `CRM_SUBSCRIBER_KEYS.ADMIN` (suscriptores, oportunidades y contratos).
 */
export const PORTAL_SEARCH_ADMIN_PERMISSIONS = [
  'portal.search.use',
  'assurance.tickets.read',
] as const;

/**
 * Claves de WFM de ADMIN tras la ola 8 de ADR-120: las nueve de Programación más las dos de
 * tareas que pide crear una solicitud de visita. Espejo de `wfm-permissions.ts` del portal.
 */
export const WFM_ADMIN_PERMISSIONS = [
  'wfm.schedule.read',
  'wfm.schedule.manage',
  'wfm.work_orders.execute',
  'wfm.dispatch.read',
  'wfm.dispatch.manage',
  'wfm.visit_requests.read',
  'wfm.visit_requests.manage',
  'wfm.planning.read',
  'wfm.eventualities.manage',
  'operations.tasks.create',
  'operations.tasks.manage',
] as const;

/** Claves de WFM de TECHNICIAN en su plantilla estándar (ola 8): solo lo suyo. */
export const WFM_TECHNICIAN_PERMISSIONS = [
  'wfm.schedule.read',
  'wfm.work_orders.execute',
  'wfm.planning.read',
] as const;

/** Claves de Inventario y Compras de NOC en su plantilla estándar (migraciones 231 y 249). */
export const INVENTORY_NOC_PERMISSIONS = [
  'inventory.stock.read',
  'inventory.stock.manage',
  'inventory.purchasing.read',
  'inventory.purchasing.manage',
  'inventory.costs.read',
] as const;

export async function mockEffectivePermissions(
  page: Page,
  options: EffectivePermissionsMockOptions,
): Promise<void> {
  await page.route('**/api/v1/access-control/me/effective-permissions', async (route: Route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          userId: options.userId,
          role: options.role,
          effectivePermissions: options.effectivePermissions,
          recoveryPermissions: [],
          profileSources: [],
        },
      }),
    });
  });
}
