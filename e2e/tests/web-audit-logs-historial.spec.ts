/**
 * D-4…D-6 — Historial de cambios (`/audit-logs`).
 * Selectores por rol/nombre. Capturas sin PII.
 */
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { expectControlHeights } from './helpers/datalist-r3';
import { evidenceDir } from './helpers/evidence';
import { measurePaintedFocusContour, resolveColorToken } from './helpers/painted-contour';
import { loginAsPlatformAdmin, setupWebApiMocks } from './helpers/web-api-mocks';

const EVIDENCE_DIR = evidenceDir('quality/evidence-web-audit-logs');

async function openHistorialViaSidebar(page: Page) {
  await loginAsPlatformAdmin(page);
  await page.getByRole('link', { name: 'Historial de cambios' }).click();
  await expect(page).toHaveURL(/\/audit-logs/);
  await expect(
    page.getByRole('heading', { name: 'Historial de cambios', exact: true }),
  ).toBeVisible();
}

test.describe('Web Historial — audit-logs alineación', () => {
  test.beforeEach(
    setupWebApiMocks({
      onUnhandledApiRoute: '404',
    }),
  );

  test('D-4: sidebar → H1, tabs, chrome Lectura/Descargar, picker empresa', async ({ page }) => {
    await openHistorialViaSidebar(page);

    await expect(page.getByRole('tab', { name: 'Cambios de plataforma' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Cambios por empresa' })).toBeVisible();

    await expect(page.getByRole('button', { name: 'Lectura', pressed: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Detalle', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Descargar CSV' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ver detalle' })).toBeVisible();

    await expect(page.getByText('Técnico', { exact: true })).toHaveCount(0);
    await expect(page.getByText('CSV', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Exportar CSV')).toHaveCount(0);
    await expect(page.getByText('Básico', { exact: true })).toHaveCount(0);

    await expect(page.getByText('Administrador plataforma', { exact: true })).toBeVisible();

    await page.getByRole('tab', { name: 'Cambios por empresa' }).click();
    await expect(page.getByRole('combobox', { name: 'Seleccionar empresa' })).toBeVisible();
    await expect(page.getByText('Operador demo', { exact: true })).toBeVisible();
  });

  test('D-5: 375 H1 + tabs + resumen + tabla', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await loginAsPlatformAdmin(page);
    await page.goto('/audit-logs');
    await expect(
      page.getByRole('heading', { name: 'Historial de cambios', exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Administrador plataforma', { exact: true })).toBeVisible();

    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByRole('tab', { name: 'Cambios de plataforma' })).toBeVisible();
    await expect(page.getByText('Cambios críticos')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Últimas 24 h' })).toBeVisible();

    await page.screenshot({
      path: path.join(EVIDENCE_DIR, '375.png'),
      fullPage: true,
    });

    const jump = page.getByRole('button', { name: 'Ir al listado de cambios' });
    await expect(jump).toBeInViewport();
    await jump.press('Enter');
    const title = page.getByRole('heading', { name: 'Listado de cambios' });
    await expect(title).toBeFocused();
    await expect(title).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  });

  test('D-5: 1280 chrome Lectura y señales en fila', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await loginAsPlatformAdmin(page);
    await page.goto('/audit-logs');
    await expect(
      page.getByRole('heading', { name: 'Historial de cambios', exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Administrador plataforma', { exact: true })).toBeVisible();

    await expect(page.getByRole('button', { name: 'Lectura', pressed: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Descargar CSV' })).toBeVisible();
    await expect(page.getByText('Empresas con cambios')).toBeVisible();

    await page.screenshot({
      path: path.join(EVIDENCE_DIR, '1280.png'),
      fullPage: true,
    });
  });

  test('D-6: axe WCAG 2.2 AA en /audit-logs y cero tr[role=button]', async ({ page }) => {
    await loginAsPlatformAdmin(page);
    await page.goto('/audit-logs');
    await expect(
      page.getByRole('heading', { name: 'Historial de cambios', exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Administrador plataforma', { exact: true })).toBeVisible();

    await expect(page.locator('tr[role="button"]')).toHaveCount(0);

    const auditA11y = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(auditA11y.violations).toEqual([]);
  });

  test('permite reintentar un resumen fallido sin ocultar el listado', async ({ page }) => {
    let summaryUnavailable = true;
    await page.route('**/api/v1/platform-audit-logs?limit=100', (route) => {
      if (!summaryUnavailable) return route.fallback();
      return route.fulfill({ status: 503, json: {} });
    });
    await openHistorialViaSidebar(page);

    const summary = page.getByRole('region', { name: 'Resumen' });
    await expect(summary.getByText('No pudimos cargar el resumen de cambios.')).toBeVisible();
    await expect(summary.getByText('Cambios críticos')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Ver detalle' })).toBeVisible();
    summaryUnavailable = false;
    await summary.getByRole('button', { name: 'Reintentar' }).click();
    await expect(summary.getByText('Cambios críticos')).toBeVisible();
  });

  // Contrato DS v2.42 §3.41.12 y §3.41.15: `AuditSummary` conserva `interactiveFocusClassName` (sin cambio respecto de
  // `bef07f66`) para pintar el color de foco del sistema; sin ella Chromium dibuja su contorno nativo. Ese contorno también
  // pasa 3:1 (en píxeles: 17,76:1 en oscuro y 18,07:1 en claro; el 1,07:1 anotado era el `outline-color` declarado, no
  // el pintado), pero no es el color del DS, y `Panel titleRef` quita el contorno y `ErrorState` no tiene `ref`.
  // Se mide el contorno pintado (píxeles con y sin foco), no la clase ni el color declarado: WCAG 1.4.11 pide ≥ 3:1.
  for (const theme of ['dark', 'light'] as const) {
    test(`el contorno de foco del resumen fallido se pinta con ≥ 3:1 contra su fondo (${theme})`, async ({
      page,
    }) => {
      await page.addInitScript((value: string) => {
        window.localStorage.setItem('iwana-theme', value);
      }, theme);
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.route('**/api/v1/platform-audit-logs?limit=100', (route) =>
        route.fulfill({ status: 503, json: {} }),
      );
      await openHistorialViaSidebar(page);
      await expect(page.locator('html')).toHaveClass(
        theme === 'dark' ? /(^|\s)dark(\s|$)/ : /^((?!\bdark\b).)*$/,
      );

      const summary = page.getByRole('region', { name: 'Resumen' });
      await expect(summary.getByText('No pudimos cargar el resumen de cambios.')).toBeVisible();
      // «Reintentar» por teclado: el reintento vuelve a fallar y el foco programático cae en el aviso.
      const retry = summary.getByRole('button', { name: 'Reintentar' });
      await retry.focus();
      await page.keyboard.press('Enter');
      const notice = summary.locator('[tabindex="-1"]');
      await expect(notice).toBeFocused();
      expect(await notice.evaluate((element) => element.matches(':focus-visible'))).toBe(true);

      const focusToken = await resolveColorToken(page, '--color-focus');
      const contour = await measurePaintedFocusContour(page, notice);
      expect(contour.changedPixels, 'no se pinta ningún contorno de foco').toBeGreaterThan(50);
      expect(contour.ratio, `contraste del contorno en ${theme}`).toBeGreaterThanOrEqual(3);
      // Chromium pinta un anillo propio, con filo blanco, aunque el componente no declare ninguno: ese
      // contorno también pasa 3:1 y taparía la pérdida del anillo del sistema. El trazo debe ser el del DS.
      contour.stroke.forEach((channel, index) => {
        expect(
          Math.abs(channel - (focusToken[index] ?? 0)),
          'el trazo no es el color de foco del sistema (¿se pinta el contorno nativo?)',
        ).toBeLessThanOrEqual(3);
      });
    });
  }

  test('FR smoke: chip lote del resumen + Quitar filtro (CA-FR-12/13)', async ({ page }) => {
    await loginAsPlatformAdmin(page);
    await page.goto('/audit-logs');
    await expect(
      page.getByRole('heading', { name: 'Historial de cambios', exact: true }),
    ).toBeVisible();

    // Mock platform audit está a −2d → fuera de 24 h; 7d habilita CTA de seguridad.
    await page.getByRole('button', { name: 'Últimos 7 días' }).click();
    await page.getByRole('button', { name: 'Ver seguridad' }).click();

    await expect(page.getByText(/Mostrando: Acceso y seguridad · lote del resumen/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Quitar filtro' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Descargar CSV' })).toHaveAccessibleDescription(
      /usa los filtros de acción y fechas.*solo se aplica al listado/,
    );
    // Pager oculto con preset (DS v1.2)
    await expect(page.getByRole('button', { name: /Anterior/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Siguiente/ })).toHaveCount(0);

    await page.getByRole('button', { name: 'Quitar filtro' }).click();
    await expect(page.getByText(/Mostrando: Acceso y seguridad · lote del resumen/)).toHaveCount(0);
  });
});

// CA-AUD-07 (UX spec §7): la ventana temporal y los controles operativos del chrome miden ≥ 44 px. Antes solo lo
// comprobaba Jest por la clase (`h-11`); aquí se mide el rectángulo, con ratón (`lg` y `min-h-11` fijan 44 con cualquier
// puntero) y con puntero táctil. `expectControlHeights` falla si el navegador no reporta el puntero esperado.
for (const pointer of ['fine', 'coarse'] as const) {
  test.describe(`Web Historial — 44 px con puntero ${pointer}`, () => {
    if (pointer === 'coarse') {
      test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
    }
    test.beforeEach(setupWebApiMocks({ onUnhandledApiRoute: '404' }));

    test('CA-AUD-07: ventana, pestañas y chrome operativo miden 44 px', async ({ page }) => {
      await loginAsPlatformAdmin(page);
      await page.goto('/audit-logs');
      await expect(
        page.getByRole('heading', { name: 'Historial de cambios', exact: true }),
      ).toBeVisible();
      await expect(page.getByText('Administrador plataforma', { exact: true })).toBeVisible();

      await expectControlHeights(page, pointer, {
        'Cambios de plataforma': page.getByRole('tab', { name: 'Cambios de plataforma' }),
        'Cambios por empresa': page.getByRole('tab', { name: 'Cambios por empresa' }),
        'Últimas 24 h': page.getByRole('button', { name: 'Últimas 24 h' }),
        'Últimos 7 días': page.getByRole('button', { name: 'Últimos 7 días' }),
        Lectura: page.getByRole('button', { name: 'Lectura' }),
        Detalle: page.getByRole('button', { name: 'Detalle', exact: true }),
        'Fecha desde': page.getByRole('button', { name: 'Fecha desde' }),
        'Descargar CSV': page.getByRole('button', { name: 'Descargar CSV' }),
        'Ver detalle': page.getByRole('button', { name: 'Ver detalle' }),
      });

      // El preset del resumen muestra «Ver seguridad» y «Quitar filtro»: también son chrome operativo.
      await page.getByRole('button', { name: 'Últimos 7 días' }).click();
      await page.getByRole('button', { name: 'Ver seguridad' }).click();
      await expectControlHeights(page, pointer, {
        'Ver seguridad': page.getByRole('button', { name: 'Ver seguridad' }),
        'Quitar filtro': page.getByRole('button', { name: 'Quitar filtro' }),
      });
    });
  });
}
