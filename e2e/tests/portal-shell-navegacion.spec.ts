/**
 * Navegación del shell del portal (contrato DS 2026-12-08 v2.34 §3.6, §3.7, §3.16, §3.26, §3.38).
 *
 * Cubre lo que el shell nuevo promete y las pruebas de componente no pueden medir en un navegador real:
 * contraer/expandir (botón y Ctrl+B, persistencia sin salto de ancho), cajón a 390 px, capas, Ctrl+K,
 * campana y marco (cabecera de 64 px, `<main>` enfocable, cabecera y menú pegajosos).
 *
 * El flyout del menú contraído no se ejecuta aquí: el menú del portal es plano y ninguna app monta
 * `SidebarSubmenu` hoy; su teclado (Enter, flechas, Escape) lo cubre `SidebarSubmenu.spec.tsx` de `@iwana/ui`.
 *
 * SEGURIDAD: sesión mock (JWT sintético, sin PII real ni credenciales productivas).
 */
import { expect, test, type Page } from '@playwright/test';
import { mockEffectivePermissions } from './helpers/effective-permissions';
import { seedPortalSession } from './helpers/portal-session';

const COLLAPSED_KEY = 'iwana-portal-sidebar-collapsed';
const MOCK_TENANT_SLUG = 'isp-demo';
const MOCK_USER_ID = 'user-uuid-admin-test';
const MOCK_ACCESS_TOKEN =
  'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.' +
  btoa(
    JSON.stringify({
      sub: MOCK_USER_ID,
      email: 'hash-admin-test',
      role: 'ADMIN',
      tenantId: 'tenant-uuid-test',
      schemaName: 'tenant_test_isp',
      jti: 'jti-shell-nav-1',
      type: 'tenant',
      exp: Math.floor(Date.now() / 1000) + 900,
    }),
  ) +
  '.fakesig';

const MOCK_USERS = [
  {
    id: 'usr-001',
    email: 'operador1@prueba.local',
    firstName: 'Carlos',
    lastName: 'López',
    role: 'NOC',
    status: 'ACTIVE',
    mfaEnabled: false,
    mfaRequired: false,
    emailVerified: true,
    lastLoginAt: '2026-03-01T08:00:00Z',
    createdAt: '2026-01-15T10:00:00Z',
  },
];

async function setupShellMocks(page: Page) {
  await seedPortalSession(page, { token: MOCK_ACCESS_TOKEN, tenantSlug: MOCK_TENANT_SLUG });
  await page.route('**/api/v1/**', async (route) => {
    const url = route.request().url();
    const method = route.request().method();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (url.includes('/tenants/public-branding') && method === 'GET') {
      return json({
        data: {
          displayName: 'ISP Prueba',
          showTenantName: true,
          logoLightUrl: null,
          logoDarkUrl: null,
          sealLightUrl: null,
          sealDarkUrl: null,
          faviconLightUrl: null,
          faviconDarkUrl: null,
          loginBackgroundLightUrl: null,
          loginBackgroundDarkUrl: null,
        },
      });
    }
    if (url.includes('/auth/me') && method === 'GET') {
      return json({
        data: {
          sub: MOCK_USER_ID,
          email: 'hash-admin-test',
          role: 'ADMIN',
          tenantId: 'tenant-uuid-test',
          schemaName: 'tenant_test_isp',
          jti: 'jti-shell-nav-1',
          type: 'tenant',
          passwordResetRequired: false,
        },
      });
    }
    if (/\/tenants\/me(\?|$)/.test(url) && method === 'GET') {
      return json({
        data: {
          id: 'tenant-uuid-test',
          name: 'ISP Prueba',
          slug: MOCK_TENANT_SLUG,
          status: 'ACTIVE',
          showTenantName: true,
        },
      });
    }
    if (url.includes('/audit-logs') && method === 'GET') return json({ data: [] });
    if (url.includes('/access-control/') && method === 'GET') return json({ data: [] });
    if (/\/users(\?|$)/.test(url) && method === 'GET') {
      return json({
        data: {
          data: MOCK_USERS,
          meta: {
            nextCursor: null,
            total: 1,
            totalIsEstimate: false,
            page: null,
            limit: 20,
            totalPages: null,
            hasMore: false,
            mode: 'cursor',
            capabilities: { randomAccess: false, sortableFields: [] },
            sort: null,
          },
        },
      });
    }
    if (/\/users\/[^/]+$/.test(url) && method === 'GET') {
      return json({
        data: {
          id: MOCK_USER_ID,
          email: 'admin@test-isp.co',
          role: 'ADMIN',
          status: 'ACTIVE',
          firstName: 'Ana',
          lastName: 'Prueba',
          mfaEnabled: true,
          emailVerified: true,
        },
      });
    }
    return json({ code: 'E2E_UNMOCKED', message: url }, 404);
  });
  // Se registra después del comodín para que mande sobre él.
  await mockEffectivePermissions(page, {
    userId: MOCK_USER_ID,
    role: 'ADMIN',
    effectivePermissions: [
      'portal.search.use',
      'audit.logs.read',
      'settings.read',
      'users.read',
      'users.manage',
    ],
  });
}

const sidebar = (page: Page) => page.locator('#sidebar');
const dataNav = (page: Page) =>
  page.evaluate(() => document.documentElement.getAttribute('data-nav'));
const storedPreference = (page: Page) =>
  page.evaluate((key) => localStorage.getItem(key), COLLAPSED_KEY);
const asideWidth = async (page: Page) => (await sidebar(page).boundingBox())?.width ?? 0;
const searchField = (page: Page) => page.getByRole('combobox', { name: 'Buscar en el portal' });
const bellButton = (page: Page) => page.getByRole('button', { name: /^Actividad reciente/ });
const bellDialog = (page: Page) => page.getByRole('dialog', { name: 'Actividad reciente' });

/** Registra el estado y el ancho de la barra desde antes del primer pintado, para detectar saltos. */
async function recordNavFlicker(page: Page) {
  await page.addInitScript(() => {
    const seen: { navStates: string[]; widths: number[] } = { navStates: [], widths: [] };
    (window as unknown as { __navFlicker: typeof seen }).__navFlicker = seen;
    // Al correr este script el `<html>` aún no existe: se observa el documento entero.
    const note = () => {
      const value = document.documentElement?.getAttribute('data-nav');
      if (value && seen.navStates.at(-1) !== value) seen.navStates.push(value);
    };
    new MutationObserver(note).observe(document, {
      attributes: true,
      attributeFilter: ['data-nav'],
      subtree: true,
    });
    note();
    const sample = () => {
      const aside = document.getElementById('sidebar');
      if (aside) seen.widths.push(Math.round(aside.getBoundingClientRect().width));
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

async function openDashboard(page: Page, path = '/dashboard') {
  await page.goto(path);
  await expect(sidebar(page)).toBeAttached();
  await expect(page.getByRole('banner')).toBeVisible();
}

test.describe('Portal — navegación del shell', () => {
  test.beforeEach(async ({ page }) => {
    await setupShellMocks(page);
  });

  test('el botón y Ctrl+B expanden y contraen el menú, y la preferencia sobrevive a la recarga sin salto de ancho', async ({
    page,
  }) => {
    await openDashboard(page);
    await expect(sidebar(page)).toBeVisible();
    expect(await dataNav(page)).toBe('expanded');
    expect(Math.round(await asideWidth(page))).toBe(288);

    const collapse = page.getByRole('button', { name: 'Contraer menú lateral' });
    await expect(collapse).toHaveAttribute('aria-expanded', 'true');
    await expect(collapse).toHaveAttribute('aria-controls', 'sidebar');
    await collapse.click();
    await expect.poll(() => dataNav(page)).toBe('collapsed');
    await expect.poll(async () => Math.round(await asideWidth(page))).toBe(88);
    expect(await storedPreference(page)).toBe('true');
    await expect(page.getByRole('button', { name: 'Expandir menú lateral' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    // Recarga: el script previo al pintado fija el estado y la barra nunca pasa por el ancho expandido.
    await recordNavFlicker(page);
    await page.reload();
    await expect(sidebar(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Expandir menú lateral' })).toBeVisible();
    await page.waitForTimeout(400); // más de la transición de 200 ms: un salto tardío se vería
    const seen = await page.evaluate(
      () =>
        (window as unknown as { __navFlicker: { navStates: string[]; widths: number[] } })
          .__navFlicker,
    );
    expect(seen.navStates).toEqual(['collapsed']);
    expect(seen.widths.length).toBeGreaterThan(0);
    expect([...new Set(seen.widths)]).toEqual([88]);

    // Ctrl+B con el foco fuera de un campo expande y guarda; otra vez, contrae.
    await page.keyboard.press('Control+b');
    await expect.poll(() => dataNav(page)).toBe('expanded');
    expect(await storedPreference(page)).toBe('false');
    await expect.poll(async () => Math.round(await asideWidth(page))).toBe(288);
    await page.keyboard.press('Control+b');
    await expect.poll(() => dataNav(page)).toBe('collapsed');
  });

  test('Ctrl+B no actúa con el foco en un campo de texto ni con Mayús', async ({ page }) => {
    await openDashboard(page);
    await expect(sidebar(page)).toBeVisible();

    await searchField(page).focus();
    await page.keyboard.press('Control+b'); // §3.6 «Atajo»: en un campo es negrita, no atajo
    expect(await dataNav(page)).toBe('expanded');

    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+Shift+b');
    expect(await dataNav(page)).toBe('expanded');
  });

  test('contraído, el foco de teclado muestra el rótulo en un tooltip y Escape lo cierra; el nombre accesible se conserva', async ({
    page,
  }) => {
    await openDashboard(page);
    await page.keyboard.press('Control+b');
    await expect.poll(() => dataNav(page)).toBe('collapsed');

    // El rótulo pasa a `sr-only` pero sigue siendo el nombre accesible del enlace.
    await expect(sidebar(page).getByRole('link', { name: 'Inicio' })).toBeVisible();

    // Foco por teclado: del logo al primer ítem del menú.
    await sidebar(page).locator('a').first().focus();
    await page.keyboard.press('Tab');
    const tooltip = page.getByRole('tooltip');
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText('Inicio');
    await page.keyboard.press('Escape');
    await expect(tooltip).toBeHidden();
  });

  test('a 390 px el cajón se abre modal, atrapa Tab, deja inerte lo de atrás y Escape devuelve el foco al botón de menú', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDashboard(page);
    const menuButton = page.getByRole('button', { name: 'Abrir menú de navegación' });
    await expect(menuButton).toBeVisible();
    await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
    // Cerrado: inerte y sin exponer enlaces (§3.6 «Cerrado»).
    await expect(sidebar(page)).toHaveAttribute('inert', '');

    await menuButton.click();
    const drawer = page.getByRole('dialog', { name: 'Navegación principal' });
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute('aria-modal', 'true');
    await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
    await expect(drawer.getByRole('button', { name: 'Cerrar menú de navegación' })).toBeFocused();

    // Lo de atrás queda inerte: cabecera, franja, avisos y `<main>`.
    const behindIsInert = await page.evaluate(() =>
      ['header', 'main'].map((selector) => !!document.querySelector(selector)?.closest('[inert]')),
    );
    expect(behindIsInert).toEqual([true, true]);

    // Tab y Shift+Tab rotan dentro del cajón: el foco nunca sale.
    const insideDrawer = () => page.evaluate(() => !!document.activeElement?.closest('#sidebar'));
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press('Tab');
      expect(await insideDrawer(), `Tab ${i + 1}`).toBe(true);
    }
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press('Shift+Tab');
      expect(await insideDrawer(), `Shift+Tab ${i + 1}`).toBe(true);
    }

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Navegación principal' })).toHaveCount(0);
    await expect(menuButton).toBeFocused();
    await expect(sidebar(page)).toHaveAttribute('inert', '');
    expect(await page.evaluate(() => !!document.querySelector('main')?.closest('[inert]'))).toBe(
      false,
    );

    // El velo también cierra y devuelve el foco.
    await menuButton.click();
    await expect(drawer).toBeVisible();
    await page.locator('[data-sidebar-veil]').click({ position: { x: 380, y: 400 } });
    await expect(drawer).toHaveCount(0);
    await expect(menuButton).toBeFocused();
  });

  test('cruzar 1024 px cierra el cajón', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDashboard(page);
    await page.getByRole('button', { name: 'Abrir menú de navegación' }).click();
    await expect(page.getByRole('dialog', { name: 'Navegación principal' })).toBeVisible();

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByRole('dialog', { name: 'Navegación principal' })).toHaveCount(0);
    await expect(sidebar(page)).not.toHaveAttribute('inert', '');
    await expect(sidebar(page)).toHaveAttribute('data-open', 'false');
  });

  test('Escape con dos capas cierra solo la superior: campana y diálogo de «Crear usuario interno»', async ({
    page,
  }) => {
    await openDashboard(page, '/dashboard/users');
    const newUser = page.getByRole('button', { name: 'Nuevo usuario' });
    await expect(newUser).toBeVisible();

    await bellButton(page).click();
    await expect(bellDialog(page)).toBeVisible();

    // Un diálogo que se abre por código mientras la campana sigue abierta (sin puntero: el clic fuera
    // no la cierra). `click()` por script emula esa apertura (p. ej. la respuesta de una red).
    await newUser.evaluate((element) => (element as HTMLElement).click());
    const userDialog = page.getByRole('dialog', { name: 'Crear usuario interno' });
    await expect(userDialog).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(userDialog).toHaveCount(0);
    await expect(bellDialog(page)).toBeVisible(); // §3.16: Escape no cierra la capa de abajo

    await page.keyboard.press('Escape');
    await expect(bellDialog(page)).toHaveCount(0);
    await expect(bellButton(page)).toBeFocused(); // §3.26: Escape devuelve el foco a la campana
  });

  test('la campana: nombre único con estado, foco atrapado y Escape o × devuelven el foco', async ({
    page,
  }) => {
    await openDashboard(page);
    const bell = bellButton(page);
    await expect(bell).toHaveAttribute('aria-haspopup', 'dialog');
    await expect(bell).toHaveAttribute('aria-expanded', 'false');

    await bell.click();
    const dialog = bellDialog(page);
    await expect(dialog).toBeVisible();
    await expect(bell).toHaveAttribute('aria-expanded', 'true');
    await expect(dialog).toBeFocused();
    await expect(dialog.getByRole('link', { name: /^Ver todo/ })).toBeVisible();

    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(
        true,
      );
    }

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(bell).toBeFocused();

    await bell.click();
    await dialog.getByRole('button', { name: 'Cerrar actividad reciente' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(bell).toBeFocused();
  });

  test('Ctrl+K abre el panel de búsqueda desde lg y la hoja bajo lg; con el cajón abierto no hace nada', async ({
    page,
  }) => {
    await openDashboard(page);

    // Desde lg: abre el panel, enfoca el campo y selecciona su texto.
    const field = searchField(page);
    await field.fill('cliente');
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+k');
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute('aria-expanded', 'true');
    expect(
      await field.evaluate((input: HTMLInputElement) => [
        input.selectionStart,
        input.selectionEnd,
        input.value.length,
      ]),
    ).toEqual([0, 7, 7]);

    // Bajo lg: la hoja es un diálogo «Buscar» con el campo enfocado; Escape devuelve el foco al botón.
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+k');
    const sheet = page.getByRole('dialog', { name: 'Buscar' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('combobox')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Buscar', exact: true })).toBeFocused();

    // Con el cajón (capa modal) abierto, Ctrl+K no abre nada ni se secuestra (§3.38).
    await page.getByRole('button', { name: 'Abrir menú de navegación' }).click();
    await expect(page.getByRole('dialog', { name: 'Navegación principal' })).toBeVisible();
    await page.evaluate(() => {
      (window as unknown as { __ctrlKPrevented?: boolean }).__ctrlKPrevented = undefined;
      window.addEventListener('keydown', (event) => {
        if (event.key.toLowerCase() === 'k')
          (window as unknown as { __ctrlKPrevented?: boolean }).__ctrlKPrevented =
            event.defaultPrevented;
      });
    });
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog', { name: 'Buscar' })).toHaveCount(0);
    expect(
      await page.evaluate(
        () => (window as unknown as { __ctrlKPrevented?: boolean }).__ctrlKPrevented,
      ),
    ).toBe(false);
  });

  test('el marco: cabecera de 64 px pegajosa, <main> enfocable y desplazamiento del documento', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    await openDashboard(page);

    const header = page.getByRole('banner');
    expect(Math.round((await header.boundingBox())?.height ?? 0)).toBe(64);
    expect(await header.evaluate((el) => getComputedStyle(el).position)).toBe('sticky');

    const main = page.locator('main#main');
    await expect(main).toHaveAttribute('tabindex', '-1');
    await main.focus();
    await expect(main).toBeFocused();

    // Un relleno de 2000 px dentro del lienzo fuerza el desplazamiento (el Inicio con la API simulada es corto).
    await main.evaluate((el) => {
      const filler = document.createElement('div');
      filler.style.height = '2000px';
      el.appendChild(filler);
    });
    const clippingAncestors = await page.evaluate(() => {
      const found: string[] = [];
      for (
        let node = document.querySelector('main')?.parentElement ?? null;
        node && node !== document.documentElement;
        node = node.parentElement
      ) {
        const { overflowX, overflowY } = getComputedStyle(node);
        // §3.7: `overflow-x: clip` de la columna del contenido no crea contenedor de scroll ni rompe `sticky`; solo `hidden`/`auto`/`scroll` lo harían.
        if ((overflowX !== 'visible' && overflowX !== 'clip') || overflowY !== 'visible')
          found.push(`${node.tagName.toLowerCase()}:${overflowX}/${overflowY}`);
      }
      return found;
    });
    expect(clippingAncestors, 'ningún ancestro de <main> recorta ni desplaza').toEqual([]);

    await page.mouse.move(700, 400);
    await page.mouse.wheel(0, 500);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
    expect(await main.evaluate((el) => el.scrollTop)).toBe(0);
    expect(Math.round((await header.boundingBox())?.y ?? -1)).toBe(0);
    expect(Math.round((await sidebar(page).boundingBox())?.y ?? -1)).toBe(0);
  });
});
