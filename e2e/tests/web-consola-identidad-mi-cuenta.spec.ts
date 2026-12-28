import { expect, test, type Page } from '@playwright/test';
import { loginToDashboard, setupWebApiMocks } from './helpers/web-api-mocks';

// Plan 2026-11-25 (T2, T3, T7): Identidad con borrador sin guardar, pestañas con activación
// manual y mensaje de éxito de Mi cuenta, contra la API simulada de la consola.

test.beforeEach(setupWebApiMocks({ onUnhandledApiRoute: '404' }));

const SAVED_LOGO = '/brand/iwiso6.png';
const DRAFT_LOGO = '/brand/favicon-gecko.svg';

async function openIdentity(page: Page) {
  await loginToDashboard(page);
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Identidad de la consola' })).toBeVisible();
  await expect(page.getByLabel('Producto', { exact: false }).first()).toHaveValue('iWana neXt');
}

/** Abre «Opciones avanzadas» del logo si está cerrado (al volver, Next.js puede conservar el DOM). */
async function openLogoAdvanced(page: Page) {
  const details = page.locator('details').first();
  if (!(await details.evaluate((node) => (node as HTMLDetailsElement).open))) {
    await details.getByText('Opciones avanzadas de la imagen').click();
  }
}

async function draftLogo(page: Page) {
  await openLogoAdvanced(page);
  const logoUrl = page.getByRole('textbox', { name: 'Logo', exact: true });
  await expect(logoUrl).toHaveValue(SAVED_LOGO);
  await logoUrl.fill(DRAFT_LOGO);
  await expect(page.getByRole('img', { name: 'Logo de plataforma' })).toHaveAttribute(
    'src',
    DRAFT_LOGO,
  );
  return logoUrl;
}

const identityTab = (page: Page) => page.getByRole('tab', { name: /^Identidad/ });
const leaveDialog = (page: Page) => page.getByRole('alertdialog', { name: '¿Salir sin guardar?' });
const sidebarCompanies = (page: Page) =>
  page.getByRole('navigation').getByRole('link', { name: 'Empresas', exact: true }).first();

test('el borrador de imagen avisa al salir, se conserva al seguir y se descarta al salir', async ({
  page,
}) => {
  await openIdentity(page);
  const logoUrl = await draftLogo(page);
  await expect(identityTab(page)).toHaveAccessibleName('Identidad (cambios sin guardar)');

  // Cambiar de pestaña no pregunta y conserva el borrador.
  await page.getByRole('tab', { name: 'Seguridad' }).click();
  await expect(page).toHaveURL(/[?&]seccion=seguridad(?:&|$)/);
  await expect(leaveDialog(page)).toBeHidden();
  await identityTab(page).click();
  await expect(page).toHaveURL(/[?&]seccion=identidad(?:&|$)/);
  await expect(identityTab(page)).toHaveAttribute('aria-selected', 'true');
  await expect(logoUrl).toBeVisible();
  await expect(logoUrl).toHaveValue(DRAFT_LOGO);

  // Enlace interno: «Seguir editando» (y Esc) se quedan con el borrador.
  await sidebarCompanies(page).click();
  await expect(leaveDialog(page)).toBeVisible();
  await expect(leaveDialog(page).getByRole('button', { name: 'Seguir editando' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(leaveDialog(page)).toBeHidden();
  await expect(page).toHaveURL(/\/settings/);
  await expect(logoUrl).toHaveValue(DRAFT_LOGO);

  // Atrás del navegador también pregunta y deja la página donde está.
  await page.goBack();
  await expect(leaveDialog(page)).toBeVisible();
  await leaveDialog(page).getByRole('button', { name: 'Seguir editando' }).click();
  await expect(page).toHaveURL(/\/settings/);
  await expect(logoUrl).toHaveValue(DRAFT_LOGO);

  // «Salir sin guardar» navega; al volver, la imagen guardada se restablece.
  await sidebarCompanies(page).click();
  await leaveDialog(page).getByRole('button', { name: 'Salir sin guardar' }).click();
  await expect(page).toHaveURL(/\/tenants/);
  await page.goBack();
  await expect(page).toHaveURL(/\/settings/);
  await openLogoAdvanced(page);
  await expect(page.getByRole('textbox', { name: 'Logo', exact: true })).toHaveValue(SAVED_LOGO);
  await expect(identityTab(page)).toHaveAccessibleName('Identidad');
});

test('tras guardar no hay aviso al salir', async ({ page }) => {
  await openIdentity(page);
  await draftLogo(page);
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByText('Identidad guardada.')).toBeVisible();
  await expect(identityTab(page)).toHaveAccessibleName('Identidad');

  await sidebarCompanies(page).click();
  await expect(page).toHaveURL(/\/tenants/);
  await expect(leaveDialog(page)).toBeHidden();
});

// Contrato real de `GET /search/global` en la consola: desde 6dea2ede la vista solo lee los grupos
// `tenants` y `users`, y la «Mejor coincidencia» sale de `exactMatch`. El resultado queda activo por
// sí solo, así que Enter lo abre sin bajar con las flechas (igual que con un usuario real).
const SEARCH_RESULT_TITLE = 'Empresa de prueba';

async function mockGlobalSearch(page: Page) {
  await page.route('**/api/v1/search/global?**', (route) =>
    route.fulfill({
      json: {
        data: {
          query: 'empresas',
          tookMs: 1,
          groups: [
            {
              type: 'tenants',
              label: 'Empresas',
              total: 1,
              items: [
                {
                  id: 'tenant-prueba',
                  type: 'tenant',
                  title: SEARCH_RESULT_TITLE,
                  subtitle: 'Empresa de prueba S.A.S.',
                  meta: 'Active',
                  // Ruta simple: el spec solo comprueba que el buscador navega a Empresas.
                  route: '/tenants',
                  highlights: [],
                  matchedBy: null,
                },
              ],
            },
          ],
          exactMatch: { type: 'tenants', id: 'tenant-prueba' },
        },
      },
    }),
  );
}

async function searchAndOpenFirst(page: Page) {
  const search = page.getByRole('combobox', { name: 'Buscar en la plataforma' });
  await search.click();
  await search.fill('empresas');
  // Se espera la fila del servidor: la opción local «Ir a → Empresas» aparece antes y no prueba el contrato.
  await expect(page.getByRole('option', { name: new RegExp(SEARCH_RESULT_TITLE) })).toBeVisible();
  await search.press('Enter');
}

async function logout(page: Page) {
  await page.getByRole('button', { name: 'Menú de usuario' }).click();
  await page.getByRole('menuitem', { name: 'Cerrar sesión' }).click();
}

test('buscador global y «Cerrar sesión» piden confirmación con cambios en Identidad', async ({
  page,
}) => {
  await mockGlobalSearch(page);
  await openIdentity(page);
  const logoUrl = await draftLogo(page);

  // Buscador: «Seguir editando» se queda con el borrador.
  await searchAndOpenFirst(page);
  await expect(leaveDialog(page)).toBeVisible();
  await leaveDialog(page).getByRole('button', { name: 'Seguir editando' }).click();
  await expect(page).toHaveURL(/\/settings/);
  await expect(logoUrl).toHaveValue(DRAFT_LOGO);

  // Cerrar sesión: «Seguir editando» no cierra la sesión.
  await logout(page);
  await expect(leaveDialog(page)).toBeVisible();
  await leaveDialog(page).getByRole('button', { name: 'Seguir editando' }).click();
  await expect(page).toHaveURL(/\/settings/);
  await expect(logoUrl).toHaveValue(DRAFT_LOGO);

  // Buscador: «Salir sin guardar» completa la navegación al resultado.
  await searchAndOpenFirst(page);
  await leaveDialog(page).getByRole('button', { name: 'Salir sin guardar' }).click();
  await expect(page).toHaveURL(/\/tenants/);
});

test('«Salir sin guardar» desde «Cerrar sesión» termina la sesión', async ({ page }) => {
  await openIdentity(page);
  await draftLogo(page);
  await logout(page);
  await leaveDialog(page).getByRole('button', { name: 'Salir sin guardar' }).click();
  await expect(page).toHaveURL(/\/auth\/login/);
});

test('sin cambios, buscador y «Cerrar sesión» no preguntan', async ({ page }) => {
  await mockGlobalSearch(page);
  await openIdentity(page);
  await searchAndOpenFirst(page);
  await expect(page).toHaveURL(/\/tenants/);
  await expect(leaveDialog(page)).toBeHidden();
  await logout(page);
  await expect(page).toHaveURL(/\/auth\/login/);
  await expect(leaveDialog(page)).toBeHidden();
});

test('las flechas mueven el foco entre secciones y Enter cambia la URL', async ({ page }) => {
  await openIdentity(page);
  await identityTab(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Seguridad' })).toBeFocused();
  await expect(identityTab(page)).toHaveAttribute('aria-selected', 'true');
  await expect(page).not.toHaveURL(/seccion=/);

  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/[?&]seccion=seguridad(?:&|$)/);
  await expect(page.getByRole('tab', { name: 'Seguridad' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('Mi cuenta anuncia el perfil guardado en una región de estado', async ({ page }) => {
  await loginToDashboard(page);
  await page.goto('/profile');
  const firstName = page.getByLabel('Nombres');
  await expect(firstName).toHaveValue('Admin');
  await firstName.fill('Administradora');
  await page.getByRole('button', { name: 'Guardar cambios' }).first().click();

  await expect(
    page.getByRole('status').filter({ hasText: 'Perfil actualizado correctamente.' }),
  ).toBeVisible();
});

// Equipo compartido: cambios sin guardar no dejan a la vista datos de una sesión que ya no está.
const OTHER_USER_ID = '8f145de2-2222-4abc-9e08-3b768a194002';

/** `/auth/me` responde con la persona indicada; por encima de la simulación común. */
async function mockIdentity(page: Page, sub: () => string) {
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: {
        data: {
          sub: sub(),
          email: 'sha256:admin-hash',
          role: 'SYSTEM_ADMIN',
          tenantId: null,
          schemaName: null,
          jti: 'jti-e2e',
          type: 'platform',
        },
      },
    }),
  );
}

/** Contesta el aviso nativo como quien pulsa «Cancelar» y anota que salió. */
function dismissNativeDialogs(page: Page): string[] {
  const dialogs: string[] = [];
  page.on('dialog', async (dialog) => {
    dialogs.push(dialog.type());
    await dialog.dismiss();
  });
  return dialogs;
}

test('si otra persona entra en otra pestaña, recarga el inicio sin preguntar', async ({ page }) => {
  let current = '8f145de2-1111-4abc-9e08-3b768a194001';
  await mockIdentity(page, () => current);
  await openIdentity(page);
  await draftLogo(page);
  const dialogs = dismissNativeDialogs(page);

  // Control: una recarga normal sigue preguntando.
  await page.evaluate(() => window.location.reload());
  await expect.poll(() => dialogs).toEqual(['beforeunload']);
  dialogs.length = 0;

  const other = await page.context().newPage();
  await setupWebApiMocks({ onUnhandledApiRoute: '404' })({ page: other });
  await mockIdentity(other, () => OTHER_USER_ID);
  current = OTHER_USER_ID;
  await loginToDashboard(other);

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole('heading', { name: 'Centro de control' })).toBeVisible();
  expect(dialogs).toEqual([]);
});

test('con la sesión expirada sale al ingreso sin preguntar y conserva el destino', async ({
  page,
}) => {
  let expired = false;
  await openIdentity(page);
  await page.route('**/api/v1/**', (route) =>
    expired
      ? route.fulfill({ status: 401, json: { code: 'UNAUTHORIZED', message: 'No autenticado' } })
      : route.fallback(),
  );
  await draftLogo(page);
  const dialogs = dismissNativeDialogs(page);

  expired = true;
  await page.getByRole('button', { name: 'Guardar cambios' }).click();

  await expect(page).toHaveURL(/\/auth\/login\?next=%2Fsettings[^&]*&reason=session-expired$/);
  await expect(page.getByRole('button', { name: /ingresar|continuar/i }).first()).toBeVisible();
  expect(dialogs).toEqual([]);
});

test('un 503 al renovar no saca de la pantalla: conserva lo escrito y muestra el error', async ({
  page,
}) => {
  let failing = false;
  await openIdentity(page);
  await page.route('**/api/v1/**', (route) => {
    if (!failing) return route.fallback();
    const renewing = route.request().url().endsWith('/auth/refresh');
    return route.fulfill({ status: renewing ? 503 : 401, json: {} });
  });
  const logoUrl = await draftLogo(page);
  const dialogs = dismissNativeDialogs(page);

  failing = true;
  await page.getByRole('button', { name: 'Guardar cambios' }).click();

  await expect(
    page.getByText('No pudimos renovar la sesión. Intenta de nuevo en un momento.'),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/settings/);
  await expect(logoUrl).toHaveValue(DRAFT_LOGO);
  expect(dialogs).toEqual([]);
});

const logoutFailure = (page: Page) =>
  page.getByRole('alertdialog', { name: '¿Reintentar el cierre de sesión?' });

/** Los primeros `failures` cierres de sesión responden 503; después, la simulación común. */
async function failLogout(page: Page, failures: number) {
  let remaining = failures;
  await page.route('**/api/v1/auth/logout', (route) =>
    remaining-- > 0 ? route.fulfill({ status: 503, json: {} }) : route.fallback(),
  );
}

test('si el cierre de sesión falla, lo dice, sigue en la pantalla y permite reintentar', async ({
  page,
}) => {
  await openIdentity(page);
  const logoUrl = await draftLogo(page);
  await failLogout(page, 2);

  await logout(page);
  await leaveDialog(page).getByRole('button', { name: 'Salir sin guardar' }).click();

  const failure = logoutFailure(page);
  await expect(failure).toContainText('No se pudo cerrar la sesión. Sigue abierta en este equipo.');
  await expect(failure.getByRole('button', { name: 'Seguir aquí' })).toBeFocused();
  await expect(page).toHaveURL(/\/settings/);
  await expect(logoUrl).toHaveValue(DRAFT_LOGO);

  const retry = failure.getByRole('button', { name: 'Reintentar' });
  await retry.click();
  await expect(failure.getByRole('status')).toHaveText(
    'Tampoco se pudo cerrar. La sesión sigue abierta.',
  );
  await retry.click();
  await expect(page).toHaveURL(/\/auth\/login/);
  await expect(leaveDialog(page)).toBeHidden();
});

test('al descartar el aviso del cierre fallido, el foco vuelve al menú de usuario', async ({
  page,
}) => {
  await openIdentity(page);
  await failLogout(page, 1);

  await logout(page);
  await logoutFailure(page).getByRole('button', { name: 'Seguir aquí' }).click();

  await expect(page.getByRole('button', { name: 'Menú de usuario' })).toBeFocused();
  await expect(page).toHaveURL(/\/settings/);
  // La pantalla sigue usable: se puede volver a cerrar la sesión.
  await logout(page);
  await expect(page).toHaveURL(/\/auth\/login/);
});

test('si la sesión ya no existe, cerrar sesión termina en el ingreso sin avisos', async ({
  page,
}) => {
  await openIdentity(page);
  await page.route(/\/api\/v1\/auth\/(logout|refresh|me)$/, (route) =>
    route.fulfill({ status: 401, json: {} }),
  );

  await logout(page);

  await expect(page).toHaveURL(/\/auth\/login/);
  await expect(logoutFailure(page)).toBeHidden();
});
