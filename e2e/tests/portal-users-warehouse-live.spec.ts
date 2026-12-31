/**
 * Categoría «Compras y almacén» (WAREHOUSE, migración tenant 253) con API y base reales:
 * el alta desde la UI marca su acceso estándar y deja 7 accesos, y la persona entra, crea una
 * bodega sin recibir 403 y no puede ajustar existencias ni abrir Accesos.
 *
 * pnpm exec playwright test e2e/tests/portal-users-warehouse-live.spec.ts \
 *   --config e2e/playwright.portal.config.ts --retries=0   (con API arriba; en CI, R4.1)
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { chooseSelectOption } from './helpers/select-option';

const TENANT_SLUG = process.env.E2E_TENANT_SLUG;
const ADMIN_EMAIL = process.env.E2E_TENANT_ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.E2E_TENANT_ADMIN_PASSWORD;
const missingEnv = Object.entries({
  E2E_TENANT_SLUG: TENANT_SLUG,
  E2E_TENANT_ADMIN_EMAIL: ADMIN_EMAIL,
  E2E_TENANT_ADMIN_PASSWORD: ADMIN_PASSWORD,
})
  .filter(([, value]) => !value?.trim())
  .map(([name]) => name);

// Credenciales efímeras en pantalla y en red: sin traza, captura ni video.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

const headers = () => ({
  'X-Tenant-Slug': TENANT_SLUG!,
  'X-Requested-With': 'XMLHttpRequest',
  'Idempotency-Key': randomUUID(),
});

async function loginInPortal(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/auth/login');
  await page.getByLabel('Empresa').fill(TENANT_SLUG!);
  await page.getByLabel('Correo electrónico').fill(email);
  await page.locator('input[autocomplete="current-password"]').fill(password);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).toHaveURL(/\/dashboard$/u);
}

test.describe('Usuarios · categoría Compras y almacén (live)', () => {
  test.skip(missingEnv.length > 0, `Faltan variables de entorno: ${missingEnv.join(', ')}`);

  test('alta con su acceso estándar y sesión limitada a inventario y compras', async ({
    page,
    browser,
    request,
  }) => {
    test.setTimeout(120_000);
    const suffix = randomUUID().slice(0, 8);
    const email = `qa-almacen-${suffix}@example.invalid`;
    let userId: string | null = null;

    try {
      await loginInPortal(page, ADMIN_EMAIL!, ADMIN_PASSWORD!);
      await page.goto('/dashboard/users');
      await page.getByRole('button', { name: 'Nuevo usuario' }).first().click();
      const dialog = page.getByRole('dialog', { name: 'Crear usuario interno' });
      await dialog.getByLabel('Correo electrónico').fill(email);
      await chooseSelectOption(page, dialog, /Categoría base/u, 'Compras y almacén');
      await expect(
        dialog.getByRole('checkbox', { name: 'Compras y almacén', exact: true }),
      ).toBeChecked();

      const created = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          new URL(response.url()).pathname === '/api/v1/users',
      );
      await dialog.getByRole('button', { name: 'Crear usuario', exact: true }).click();
      const response = await created;
      expect(response.status()).toBe(201);
      const user = (
        (await response.json()) as {
          data: { id: string; role: string; temporaryPassword: string };
        }
      ).data;
      userId = user.id;
      expect(user.role).toBe('WAREHOUSE');
      // El aviso de éxito llega cuando ya se asignaron los perfiles.
      await expect(page.getByRole('alertdialog', { name: 'Usuario creado' })).toBeVisible();
      await expect(page.getByText('Asignación de roles incompleta')).toHaveCount(0);

      const effective = await page.request.get(
        `/api/v1/access-control/users/${userId}/effective-permissions`,
        { headers: headers() },
      );
      expect(effective.status()).toBe(200);
      const { effectivePermissions } = (
        (await effective.json()) as { data: { effectivePermissions: string[] } }
      ).data;
      expect([...effectivePermissions].sort()).toEqual([
        'commercial.catalog.read',
        'inventory.costs.read',
        'inventory.mobile_units.manage',
        'inventory.purchasing.manage',
        'inventory.purchasing.read',
        'inventory.stock.manage',
        'inventory.stock.read',
        'users.read',
      ]);

      const activated = await page.request.patch(`/api/v1/users/${userId}`, {
        headers: headers(),
        data: { status: 'ACTIVE' },
      });
      expect(activated.status()).toBe(200);

      // Primer ingreso por API: cambiar la clave temporal no es lo que se prueba aquí.
      const password = `E2eAlmacen1!${randomBytes(18).toString('hex')}`;
      const scoped = await request.post('/api/v1/auth/login', {
        headers: headers(),
        data: { email, password: user.temporaryPassword },
      });
      expect(scoped.status()).toBe(200);
      const { accessToken } = ((await scoped.json()) as { data: { accessToken: string } }).data;
      const changed = await request.post('/api/v1/auth/change-password', {
        headers: { ...headers(), Authorization: `Bearer ${accessToken}` },
        data: { currentPassword: user.temporaryPassword, newPassword: password },
      });
      expect(changed.status()).toBe(200);

      const context = await browser.newContext();
      try {
        const warehouse = await context.newPage();
        const problems: string[] = [];
        // atajo: `TenantFavicon` pide la ficha de la empresa sin `tenant.read` (anterior a esta
        // categoría, también en Ventas o Técnico); quitar la excepción cuando se corrija.
        const known = (url: string) => new URL(url).pathname === '/api/v1/tenants/me';
        warehouse.on('console', (message) => {
          const { url } = message.location();
          if (message.type() !== 'error' || (url && known(url))) return;
          // Antes de iniciar sesión el portal consulta la sesión y recibe 401.
          if (/status of 401/u.test(message.text())) return;
          problems.push(`consola: ${message.text()} ${url}`);
        });
        warehouse.on('pageerror', (error) => problems.push(`error de página: ${error.message}`));
        warehouse.on('response', (res) => {
          if ((res.status() === 403 && !known(res.url())) || res.status() >= 500) {
            problems.push(`${res.status()} ${new URL(res.url()).pathname}`);
          }
        });

        await loginInPortal(warehouse, email, password);
        await warehouse.goto('/dashboard/inventory?tab=suppliers');
        await expect(
          warehouse.getByRole('button', { name: 'Nuevo proveedor' }).first(),
        ).toBeVisible();
        await warehouse.goto('/dashboard/inventory?tab=purchasing');
        await expect(warehouse.getByRole('tabpanel', { name: 'Compras' })).toBeVisible();

        await warehouse.goto('/dashboard/inventory?tab=locations');
        await warehouse.getByRole('button', { name: 'Crear bodega' }).first().click();
        const form = warehouse.getByRole('dialog', { name: 'Crear bodega' });
        await form.getByLabel('Nombre de la bodega').fill(`Bodega de prueba ${suffix}`);
        const location = warehouse.waitForResponse(
          (res) =>
            res.request().method() === 'POST' &&
            new URL(res.url()).pathname === '/api/v1/inventory/locations',
        );
        await form.getByRole('button', { name: 'Crear bodega', exact: true }).click();
        expect((await location).status()).toBe(201);
        await expect(form).toBeHidden();
        expect(problems, 'sin 403, 5xx ni errores de consola').toEqual([]);

        // El API niega lo que la categoría no tiene; la pantalla de Accesos no se monta.
        const adjust = await warehouse.request.post('/api/v1/inventory/adjustments', {
          headers: headers(),
          data: {},
        });
        expect(adjust.status()).toBe(403);
        const profiles = await warehouse.request.get('/api/v1/access-control/profiles', {
          headers: headers(),
        });
        expect(profiles.status()).toBe(403);
        await warehouse.goto('/dashboard/settings/access');
        await expect(
          warehouse.getByRole('heading', { name: 'No tienes permiso para ver esta página' }),
        ).toBeVisible();
      } finally {
        await context.close();
      }
    } finally {
      // La empresa E2E se comparte con otros specs: el usuario no queda.
      if (userId) {
        const removed = await page.request.delete(`/api/v1/users/${userId}`, {
          headers: headers(),
        });
        expect.soft(removed.status(), 'baja del usuario de prueba').toBe(204);
      }
    }
  });
});
