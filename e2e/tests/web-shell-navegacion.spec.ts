/**
 * Navegación del shell de la consola (contrato DS 2026-12-08 v2.34 §3.6, §3.7, §3.16, §3.26, §3.37, §3.38).
 *
 * Cubre lo que el shell nuevo promete y las pruebas de componente no pueden medir en un navegador real:
 * contraer/expandir (botón y Ctrl+B, persistencia sin salto de ancho), cajón a 390 px, capas, Ctrl+K,
 * campana y marco (cabecera de 64 px, `<main>` enfocable, desplazamiento del documento).
 *
 * El flyout del menú contraído no se ejecuta aquí: el menú de la consola es plano y ninguna app monta
 * `SidebarSubmenu` hoy; su teclado (Enter, flechas, Escape) lo cubre `SidebarSubmenu.spec.tsx` de `@iwana/ui`.
 *
 * SEGURIDAD: sesión por login contra la API simulada; sin PII ni credenciales reales.
 */
import { expect, test, type Page } from '@playwright/test';
import { DASHBOARD_TENANTS, loginToDashboard, setupWebApiMocks } from './helpers/web-api-mocks';

const COLLAPSED_KEY = 'iwana-portal-sidebar-collapsed';

const sidebar = (page: Page) => page.locator('#sidebar');
const dataNav = (page: Page) =>
  page.evaluate(() => document.documentElement.getAttribute('data-nav'));
const storedPreference = (page: Page) =>
  page.evaluate((key) => localStorage.getItem(key), COLLAPSED_KEY);
const asideWidth = async (page: Page) => (await sidebar(page).boundingBox())?.width ?? 0;
const searchField = (page: Page) => page.getByRole('combobox', { name: 'Buscar en la plataforma' });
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

test.describe('Consola — navegación del shell', () => {
  test.beforeEach(
    setupWebApiMocks({
      tenants: DASHBOARD_TENANTS.filter((tenant) => tenant.status === 'ACTIVE'),
      onUnhandledApiRoute: '404',
    }),
  );

  test('el botón y Ctrl+B expanden y contraen el menú, y la preferencia sobrevive a la recarga sin salto de ancho', async ({
    page,
  }) => {
    await loginToDashboard(page);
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
    const expand = page.getByRole('button', { name: 'Expandir menú lateral' });
    await expect(expand).toHaveAttribute('aria-expanded', 'false');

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
    await loginToDashboard(page);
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
    await loginToDashboard(page);
    await page.keyboard.press('Control+b');
    await expect.poll(() => dataNav(page)).toBe('collapsed');

    // El rótulo pasa a `sr-only` pero sigue siendo el nombre accesible del enlace.
    const home = sidebar(page)
      .getByRole('link', { name: /Inicio|Centro de control/ })
      .first();
    await expect(home).toBeVisible();
    const label = (await home.innerText()).trim() || (await home.textContent())?.trim() || '';
    expect(label.length).toBeGreaterThan(0);

    // Foco por teclado: del logo al primer ítem del menú.
    await sidebar(page).locator('a').first().focus();
    await page.keyboard.press('Tab');
    const tooltip = page.getByRole('tooltip');
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText(label);
    await page.keyboard.press('Escape');
    await expect(tooltip).toBeHidden();
  });

  test('a 390 px el cajón se abre modal, atrapa Tab, deja inerte lo de atrás y Escape devuelve el foco al botón de menú', async ({
    page,
  }) => {
    await loginToDashboard(page);
    await page.setViewportSize({ width: 390, height: 844 });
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
    await loginToDashboard(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Abrir menú de navegación' }).click();
    await expect(page.getByRole('dialog', { name: 'Navegación principal' })).toBeVisible();

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByRole('dialog', { name: 'Navegación principal' })).toHaveCount(0);
    await expect(sidebar(page)).not.toHaveAttribute('inert', '');
    await expect(sidebar(page)).toHaveAttribute('data-open', 'false');
  });

  test('Escape con dos capas cierra solo la superior: campana y diálogo de «Crear cuenta»', async ({
    page,
  }) => {
    await page.route('**/api/v1/platform-users?page=*', (route) =>
      route.fulfill({ json: { data: { total: 0, pageSize: 20, items: [] } } }),
    );
    await loginToDashboard(page);
    await page.goto('/platform-users');
    const createButton = page.getByRole('button', { name: 'Crear cuenta' });
    await expect(createButton).toBeVisible();

    await bellButton(page).click();
    await expect(bellDialog(page)).toBeVisible();

    // Un diálogo que se abre por código mientras la campana sigue abierta (sin puntero: el clic fuera
    // no la cierra). `click()` por script emula esa apertura (p. ej. la respuesta de una red).
    await createButton.evaluate((element) => (element as HTMLElement).click());
    const createDialog = page.getByRole('dialog', { name: 'Crear cuenta' });
    await expect(createDialog).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(createDialog).toHaveCount(0);
    await expect(bellDialog(page)).toBeVisible(); // §3.16: Escape no cierra la capa de abajo

    await page.keyboard.press('Escape');
    await expect(bellDialog(page)).toHaveCount(0);
    await expect(bellButton(page)).toBeFocused(); // §3.26: Escape devuelve el foco a la campana
  });

  test('la campana: nombre único con estado, foco atrapado y Escape o × devuelven el foco', async ({
    page,
  }) => {
    await loginToDashboard(page);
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
    await loginToDashboard(page);

    // Desde lg: abre el panel, enfoca el campo y selecciona su texto.
    const field = searchField(page);
    await field.fill('empresa');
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

  test('el marco: cabecera de 64 px sticky, <main> enfocable y desplazamiento del documento en una pantalla larga', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    await loginToDashboard(page);

    const header = page.getByRole('banner');
    expect(Math.round((await header.boundingBox())?.height ?? 0)).toBe(64);
    expect(await header.evaluate((el) => getComputedStyle(el).position)).toBe('sticky');

    const main = page.locator('main#main');
    await expect(main).toHaveAttribute('tabindex', '-1');
    await main.focus();
    await expect(main).toBeFocused();

    // Pantalla larga protegida (portada de la consola): desplaza el documento, no el `<main>`.
    const metrics = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      clientHeight: document.documentElement.clientHeight,
      clippingAncestors: (() => {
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
      })(),
    }));
    expect(metrics.scrollHeight, 'la portada es más alta que la ventana').toBeGreaterThan(
      metrics.clientHeight + 300,
    );
    expect(metrics.clippingAncestors, 'ningún ancestro de <main> recorta ni desplaza').toEqual([]);

    await page.mouse.move(700, 400);
    await page.mouse.wheel(0, 500);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
    expect(await main.evaluate((el) => el.scrollTop)).toBe(0);
    expect(Math.round((await header.boundingBox())?.y ?? -1)).toBe(0);
    expect(Math.round((await sidebar(page).boundingBox())?.y ?? -1)).toBe(0);
  });
});
