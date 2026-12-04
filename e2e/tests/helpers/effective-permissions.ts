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
