/**
 * D-4…D-6 — Historial de cambios (`/audit-logs`).
 * Selectores por rol/nombre. Capturas sin PII.
 */
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { expectControlHeights } from './helpers/datalist-r3';
import { evidenceDir } from './helpers/evidence';
import { measurePaintedFocusContour, resolveColorToken } from './helpers/painted-contour';
import { loginAsPlatformAdmin, setupWebApiMocks } from './helpers/web-api-mocks';

const EVIDENCE_DIR = evidenceDir('quality/evidence-web-audit-logs');

/** Entradas de la última hora: la pantalla entra en «Últimas 24 h». */
function auditData() {
  const createdAt = new Date(Date.now() - 3_600_000).toISOString();
  const base = {
    oldValue: null,
    newValue: null,
    ipAddress: '127.0.0.1',
    userAgent: 'Playwright',
    createdAt,
  };
  const operator = (id: string, displayName: string, tenantId: string) => ({
    ...base,
    id,
    tenantId,
    userId: id,
    actor: { id, type: 'tenant' as const, displayName },
    action: 'UPDATE',
    entityType: 'subscriber',
    entityId: 'subscriber-1',
    requestId: `req-${id}`,
  });
  return {
    platformAuditData: [
      {
        ...base,
        id: 'platform-audit-1',
        userId: 'platform-user-1',
        actor: {
          id: 'platform-user-1',
          type: 'platform' as const,
          displayName: 'Administrador plataforma',
        },
        action: 'TENANT_ACTIVATED',
        entityType: 'tenant',
        entityId: 'tenant-1',
        newValue: { status: 'ACTIVE' },
        requestId: 'req-platform-1',
      },
    ],
    tenantAuditDataBySlug: {
      'demo-isp': [operator('tenant-audit-demo-1', 'Operador demo', 'tenant-1')],
      'fibernet-col': [operator('tenant-audit-fibernet-1', 'Operador fibernet', 'tenant-2')],
    },
  };
}

const card = (page: Page, label: string) =>
  page.getByRole('group', { name: 'Cifras del historial' }).getByRole('button', { name: label });

async function openHistorialViaSidebar(page: Page) {
  await loginAsPlatformAdmin(page);
  await page.getByRole('link', { name: 'Historial de cambios' }).click();
  await expect(page).toHaveURL(/\/audit-logs/);
  await expect(
    page.getByRole('heading', { name: 'Historial de cambios', exact: true }),
  ).toBeVisible();
}

test.describe('Web Historial — audit-logs alineación', () => {
  test.beforeEach(setupWebApiMocks({ ...auditData(), onUnhandledApiRoute: '404' }));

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

  test('D-5: 375 H1 + tabs + cifras + tabla', async ({ page }) => {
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
    await expect(card(page, 'Cambios críticos')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Últimas 24 h', pressed: true })).toBeVisible();

    await page.screenshot({
      path: path.join(EVIDENCE_DIR, '375.png'),
      fullPage: true,
    });

    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  });

  test('D-5: 1280 chrome Lectura y tarjetas', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await loginAsPlatformAdmin(page);
    await page.goto('/audit-logs');
    await expect(
      page.getByRole('heading', { name: 'Historial de cambios', exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Administrador plataforma', { exact: true })).toBeVisible();

    await expect(page.getByRole('button', { name: 'Lectura', pressed: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Descargar CSV' })).toBeVisible();
    await expect(card(page, 'Total')).toHaveAttribute('aria-pressed', 'true');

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

  test('permite reintentar las cifras fallidas sin ocultar el listado', async ({ page }) => {
    let summaryUnavailable = true;
    await page.route('**/api/v1/platform-audit-logs/summary**', (route) => {
      if (!summaryUnavailable) return route.fallback();
      return route.fulfill({ status: 503, json: {} });
    });
    await openHistorialViaSidebar(page);

    await expect(page.getByText('No se pudieron cargar las cifras')).toBeVisible();
    await expect(card(page, 'Cambios críticos')).toContainText('Sin dato');
    await expect(page.getByRole('button', { name: 'Ver detalle' })).toBeVisible();
    summaryUnavailable = false;
    await page.getByRole('button', { name: 'Volver a cargar' }).click();
    await expect(card(page, 'Total')).not.toContainText('Sin dato');
    await expect(card(page, 'Total')).toBeFocused();
  });

  // Contrato DS v2.42 §3.41.12 y §3.41.15: el aviso que recibe el foco programático pinta el color de foco del sistema, no
  // el contorno nativo de Chromium. Se mide el contorno pintado (píxeles con y sin foco), no la clase ni el color
  // declarado: WCAG 1.4.11 pide ≥ 3:1.
  for (const theme of ['dark', 'light'] as const) {
    test(`el contorno de foco del listado fallido se pinta con ≥ 3:1 contra su fondo (${theme})`, async ({
      page,
    }) => {
      await page.addInitScript((value: string) => {
        window.localStorage.setItem('iwana-theme', value);
      }, theme);
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.route(/\/api\/v1\/platform-audit-logs\?/, (route) =>
        route.fulfill({ status: 503, json: {} }),
      );
      await openHistorialViaSidebar(page);
      await expect(page.locator('html')).toHaveClass(
        theme === 'dark' ? /(^|\s)dark(\s|$)/ : /^((?!\bdark\b).)*$/,
      );

      // «Reintentar» por teclado: el reintento vuelve a fallar y el foco programático cae en el aviso.
      const retry = page.getByRole('button', { name: 'Reintentar' });
      await retry.focus();
      await page.keyboard.press('Enter');
      const notice = page.locator('div[tabindex="-1"]').filter({ has: retry });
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

  test('tarjeta y chip filtran el listado, la dirección y el CSV', async ({ page }) => {
    await loginAsPlatformAdmin(page);
    await page.goto('/audit-logs');
    await expect(
      page.getByRole('heading', { name: 'Historial de cambios', exact: true }),
    ).toBeVisible();

    await card(page, 'Seguridad').click();
    const parts = page.getByRole('group', { name: 'Reparto de Seguridad' });
    await parts.getByRole('button', { name: /^Empresas/ }).click();

    await expect(page.getByRole('table', { name: 'Cambios: Seguridad, Empresas' })).toBeAttached();
    await expect(page).toHaveURL(/group=security&part=companies/);
    await expect(page.getByRole('button', { name: 'Descargar CSV' })).toHaveAccessibleDescription(
      'El CSV incluye los cambios del listado',
    );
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
    test.beforeEach(setupWebApiMocks({ ...auditData(), onUnhandledApiRoute: '404' }));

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
        // Los chips de periodo miden como los demás: 32 con ratón y 44 táctil.
        ...(pointer === 'coarse'
          ? {
              'Últimas 24 h': page.getByRole('button', { name: 'Últimas 24 h' }),
              'Últimos 7 días': page.getByRole('button', { name: 'Últimos 7 días' }),
            }
          : {}),
        Lectura: page.getByRole('button', { name: 'Lectura' }),
        Detalle: page.getByRole('button', { name: 'Detalle', exact: true }),
        'Fecha desde': page.getByRole('button', { name: 'Fecha desde' }),
        'Descargar CSV': page.getByRole('button', { name: 'Descargar CSV' }),
        'Ver detalle': page.getByRole('button', { name: 'Ver detalle' }),
      });
    });
  });
}

test.describe('Web Historial — campos cambiados del servidor', () => {
  const data = auditData();
  test.beforeEach(
    setupWebApiMocks({
      ...data,
      platformAuditData: [
        {
          ...data.platformAuditData[0]!,
          action: 'UPDATE',
          newValue: { name: 'Empresa Demo', status: 'ACTIVE' },
          changedFields: ['name', 'contactEmail'],
        },
      ],
      onUnhandledApiRoute: '404',
    }),
  );

  test('muestra solo los campos de la lista, sin inventar un «antes»', async ({ page }) => {
    await openHistorialViaSidebar(page);
    const list = page.getByRole('table');

    await expect(list.getByText('Medio', { exact: true })).toBeVisible();
    await expect(list.getByText('Crítico', { exact: true })).toHaveCount(0);
    await list.getByRole('button', { name: 'Ver detalle' }).click();

    await expect(list.getByText('Cambios (2 campos modificados)')).toBeVisible();
    await expect(list.getByText('Correo de contacto', { exact: true })).toBeVisible();
    await expect(list.getByText('Valor no registrado')).toBeVisible();
    await expect(list.getByText('Estado', { exact: true })).toHaveCount(0);
    await expect(list.getByText('→')).toHaveCount(0);
  });
});

test.describe('Web Historial — el panel abierto cabe en la pantalla', () => {
  const data = auditData();
  Object.assign(data.platformAuditData[0]!, {
    action: 'UPDATE',
    oldValue: { commercialName: 'Nombre anterior bastante largo de la empresa', status: 'ACTIVE' },
    newValue: { commercialName: 'Nombre nuevo bastante largo de la empresa', status: 'SUSPENDED' },
  });
  test.beforeEach(setupWebApiMocks({ ...data, onUnhandledApiRoute: '404' }));

  const open = async (page: Page, width: number, mode: 'Lectura' | 'Detalle') => {
    await page.setViewportSize({ width, height: 800 });
    await loginAsPlatformAdmin(page);
    await page.goto('/audit-logs');
    await page.getByRole('button', { name: mode, exact: true }).click();
    await page.getByRole('button', { name: 'Ver detalle' }).click();
    const panel = page.getByText(/^Cambios \(/);
    await expect(panel).toBeVisible();
    return panel.locator('xpath=ancestor::div[contains(@class,"sticky")][1]');
  };
  const overflow = (page: Page) =>
    page
      .getByRole('table')
      .evaluate((table) => table.parentElement!.scrollWidth - table.parentElement!.clientWidth);
  const assertFits = async (page: Page, panel: Locator, width: number) => {
    const box = (await panel.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    // Nada dentro del panel se sale de él.
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  };

  for (const width of [320, 768]) {
    test(`Detalle a ${width} px: el panel queda a la vista`, async ({ page }) => {
      const panel = await open(page, width, 'Detalle');
      // Con la fila de cabecera la tabla sigue desplazando; el panel no viaja con ella.
      await assertFits(page, panel, width);
    });
  }

  for (const width of [320, 375]) {
    test(`Lectura a ${width} px: la lista no se ensancha y «Ocultar» se ve`, async ({ page }) => {
      const panel = await open(page, width, 'Lectura');
      await assertFits(page, panel, width);
      expect(await overflow(page)).toBe(0);
      const toggle = (await page
        .getByRole('button', { name: 'Ocultar', exact: true })
        .boundingBox())!;
      expect(toggle.x + toggle.width).toBeLessThanOrEqual(width);
    });
  }
});
