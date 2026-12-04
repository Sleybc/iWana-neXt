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
