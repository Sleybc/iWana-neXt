/**
 * D-4…D-6 — Historial de cambios (`/audit-logs`).
 * Selectores por rol/nombre. Capturas sin PII.
 */
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { expectControlHeights } from './helpers/datalist-r3';
import { evidenceDir } from './helpers/evidence';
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
