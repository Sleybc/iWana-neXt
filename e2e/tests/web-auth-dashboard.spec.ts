import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  buildTenantSummaryMock,
  DASHBOARD_TENANTS,
  loginToDashboard,
  setupWebApiMocks,
  submitPlatformLogin,
} from './helpers/web-api-mocks';

/** Q-1: WCAG 2.2 AA completo (CA-4). */
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'];

/** Celdas del pulso (CA-PP: sustituye a los chips de la portada de señal). */
const PULSE_CELL_LABELS = [
  'Empresas activas',
  'Altas en curso',
  'Requieren atención',
  // Fase 3 (CA-PP3): la celda de salud instantánea pasa a ser la disponibilidad P2.
  'Disponibilidad, 30 días',
] as const;
const PULSE_REGION = 'Pulso de plataforma';

async function expectNoAxeViolations(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(result.violations).toEqual([]);
}

test.describe('Web auth + dashboard flows', () => {
  test.beforeEach(
    setupWebApiMocks({
      tenants: DASHBOARD_TENANTS,
      onUnhandledApiRoute: '404',
    }),
  );

  for (const width of [320, 360, 390]) {
    test(`en ${width} px el campo de contraseña no se sale de la columna del formulario`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/auth/login');
      const email = page.locator('input[type="email"]');
      const password = page.locator('input[type="password"]');
      await expect(password).toBeVisible();
      const [e, p] = await Promise.all([email.boundingBox(), password.boundingBox()]);
      expect(Math.abs(e!.x + e!.width - (p!.x + p!.width))).toBeLessThanOrEqual(1);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true);
    });
  }

  test('login -> portada de señal -> buscador en /tenants -> logout', async ({ page }) => {
    await page.goto('/auth/login');
    await expect(page.getByRole('heading', { name: 'Bienvenido' })).toBeVisible();
    await page.waitForLoadState('networkidle');

    await expectNoAxeViolations(page);

    await submitPlatformLogin(page);

    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByRole('heading', { name: 'Centro de control' })).toBeVisible();
    await page.waitForLoadState('networkidle');

    const signal = page.getByRole('region', { name: PULSE_REGION });
    await expect(signal).toBeVisible();
    for (const label of PULSE_CELL_LABELS) {
      await expect(signal.getByText(label, { exact: true })).toBeVisible();
    }

    await expect(page.getByText('Directorio de empresas')).toHaveCount(0);
    await expect(page.getByLabel('Buscar empresa')).toHaveCount(0);
    await expect(
      page.getByPlaceholder('Buscar por empresa, contacto o identificador...'),
    ).toHaveCount(0);

    // Fase 4: P4 «Uso por empresa» añade su propio «Ver empresas» (filtrado a ACTIVE);
    // este flujo usa el del bloque Empresas, que lleva al directorio completo.
    await page
      .getByRole('link', { name: 'Ver empresas', exact: true })
      .and(page.locator('a[href="/tenants"]'))
      .click();
    await expect(page).toHaveURL(/\/tenants/);
    await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();

    await page.getByRole('searchbox', { name: 'Buscar empresa' }).fill('fibernet');
    await expect(page.getByRole('cell', { name: /Fibernet Colombia/ })).toBeVisible();
    await expect(page.getByRole('cell', { name: /Demo ISP/ })).toHaveCount(0);

    await page.getByRole('button', { name: 'Menú de usuario' }).click();
    await page.getByRole('menuitem', { name: 'Cerrar sesión' }).click();

    await expect(page).toHaveURL(/\/auth\/login/);
    await expect(page.getByRole('heading', { name: 'Bienvenido' })).toBeVisible();
  });

  for (const viewport of [
    { name: '1280', width: 1280, height: 800 },
    { name: '375', width: 375, height: 812 },
  ]) {
    for (const theme of ['light', 'dark'] as const) {
      test(`D-8 / CA-4: /dashboard sin violaciones WCAG 2.2 AA a ${viewport.name} px, tema ${theme}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.addInitScript((value) => {
          try {
            window.localStorage.setItem('iwana-theme', value);
          } catch {
            /* sin almacenamiento: el tema queda por defecto y la aserción lo detecta */
          }
        }, theme);
        await page.emulateMedia({ colorScheme: theme });

        await loginToDashboard(page);
        await expect(page.getByRole('region', { name: PULSE_REGION })).toBeVisible();
        await page.waitForLoadState('networkidle');
        if (theme === 'dark') {
          await expect(page.locator('html')).toHaveClass(/(^|\s)dark(\s|$)/);
        } else {
          await expect(page.locator('html')).not.toHaveClass(/(^|\s)dark(\s|$)/);
        }

        await expectNoAxeViolations(page);
      });
    }
  }
});

test.describe('Web dashboard — cifras del resumen por estado (E-1)', () => {
  const SUMMARY_233 = buildTenantSummaryMock(DASHBOARD_TENANTS, {
    total: 233,
    byStatus: {
      PROVISIONING: 12,
      ACTIVE: 190,
      SUSPENDED: 9,
      INACTIVE: 7,
      MARKED_FOR_DELETION: 4,
      PROVISIONING_FAILED: 11,
    },
    updatedLast7Days: 37,
  });

  test.beforeEach(
    setupWebApiMocks({
      tenants: DASHBOARD_TENANTS,
      tenantSummary: SUMMARY_233,
      onUnhandledApiRoute: '404',
    }),
  );

  test('con 233 empresas el pulso muestra el resumen y no el tope de 100 de la lista', async ({
    page,
  }) => {
    const listRequests: string[] = [];
    page.on('request', (request) => {
      const { pathname, searchParams } = new URL(request.url());
      if (pathname.endsWith('/api/v1/tenants') && searchParams.get('limit') === '100') {
        listRequests.push(request.url());
      }
    });

    await loginToDashboard(page);
    const signal = page.getByRole('region', { name: PULSE_REGION });
    await expect(signal).toBeVisible();
    await page.waitForLoadState('networkidle');

    // Requieren atención = PROVISIONING_FAILED + SUSPENDED + MARKED_FOR_DELETION.
    // «Cambios esta semana» sale de la pantalla por encargo (Fase 1, §Composición).
    const expected = {
      'Empresas activas': '190',
      'Altas en curso': '12',
      'Requieren atención': '24',
    } as const;
    for (const [label, value] of Object.entries(expected)) {
      // Contrato DS v1.6: el nombre accesible es «rótulo: cifra[. acción]».
      const cell = signal.locator(`[aria-label^="${label}: ${value}"]`);
      await expect(cell).toContainText(value);
    }
    // Fase 2 (CA-PP2-02): con `period` v1.1 la pista de activas es el movimiento del mes.
    await expect(signal.getByText('0 altas · 0 bajas este mes')).toBeVisible();
    expect(listRequests).toEqual([]);
  });
});

// B13: contraste en oscuro de las pantallas que D-8 no cubre (acceso, verificación en dos pasos, Empresas, Usuarios
// de empresa, Historial, Usuarios internos, Ajustes y Mi cuenta). Axe `color-contrast` solo falla por violaciones: en
// el panel de marca del acceso (sobre degradado) axe no puede decidir y deja el texto en «incomplete»; ese panel se
// midió por muestreo de píxeles en B13 (mínimo 10,09:1) y no lo cubre esta aserción.
test.describe('Web — contraste en oscuro (B13)', () => {
  test.beforeEach(
    setupWebApiMocks({
      tenants: DASHBOARD_TENANTS,
      onUnhandledApiRoute: '404',
    }),
  );

  async function useDarkTheme(page: Page) {
    await page.addInitScript(() => {
      try {
        window.localStorage.setItem('iwana-theme', 'dark');
      } catch {
        /* sin almacenamiento: la aserción del tema lo detecta */
      }
    });
    await page.emulateMedia({ colorScheme: 'dark' });
  }

  async function auditContrast(page: Page) {
    await page.waitForLoadState('networkidle');
    await expect(page.locator('html')).toHaveClass(/(^|\s)dark(\s|$)/);
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 812 });
      const result = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
      expect(result.violations, `${width} px`).toEqual([]);
    }
  }

  const DARK_SCREENS = [
    ['Empresas', '/tenants'],
    ['Usuarios de empresa', '/users'],
    ['Historial de cambios', '/audit-logs'],
    ['Usuarios internos', '/platform-users'],
    ['Ajustes', '/settings'],
    ['Mi cuenta', '/profile'],
  ] as const;

  for (const [name, path] of DARK_SCREENS) {
    test(`${name}: sin violaciones de contraste en oscuro`, async ({ page }) => {
      await useDarkTheme(page);
      await loginToDashboard(page);
      await page.goto(path);
      await expect(page.getByRole('heading').first()).toBeVisible();
      await auditContrast(page);
    });
  }

  test('Acceso: sin violaciones de contraste en oscuro', async ({ page }) => {
    await useDarkTheme(page);
    await page.goto('/auth/login');
    await expect(page.getByRole('heading', { name: 'Bienvenido' })).toBeVisible();
    await auditContrast(page);
  });

  test('Verificación en dos pasos: sin violaciones de contraste en oscuro', async ({ page }) => {
    await useDarkTheme(page);
    await page.route('**/api/v1/auth/platform/login', (route) =>
      route.fulfill({ json: { data: { mfaRequired: true } } }),
    );
    await page.goto('/auth/login');
    await submitPlatformLogin(page, { email: 'persona@example.com', password: 'Definitiva123!' });
    await expect(page).toHaveURL(/\/auth\/mfa\/verify$/);
    await expect(page.getByLabel('Código de verificación', { exact: true })).toBeVisible();
    await auditContrast(page);
  });
});
