/**
 * D-4…D-6 — directorio Empresas (`/tenants`).
 * Selectores por rol/nombre. Capturas sin PII.
 */
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { evidenceDir } from './helpers/evidence';
import { loginToDashboard, setupWebApiMocks } from './helpers/web-api-mocks';

const EVIDENCE_DIR = evidenceDir('quality/evidence-web-empresas-directorio');

const PULSE_LABEL = 'Resumen de empresas por estado';
const DIRECTORY_CHIPS = ['Activas', 'En configuración', 'Requieren atención'] as const;

const DIRECTORIO_TENANTS = [
  {
    id: 'tenant-1',
    name: 'Demo ISP',
    slug: 'demo-isp',
    schemaName: 'tenant_demo_isp',
    status: 'ACTIVE',
    contactEmail: 'hash:contact-1',
    maxSubscribers: 500,
    settings: {},
    createdAt: '2026-03-12T09:00:00.000Z',
    updatedAt: '2026-03-13T10:00:00.000Z',
  },
  {
    id: 'tenant-2',
    name: 'Fibernet Colombia',
    slug: 'fibernet-col',
    schemaName: 'tenant_fibernet_col',
    status: 'ACTIVE',
    contactEmail: 'hash:contact-2',
    maxSubscribers: 1200,
    settings: {},
    createdAt: '2026-03-11T10:00:00.000Z',
    updatedAt: '2026-03-13T09:30:00.000Z',
  },
  {
    id: 'tenant-3',
    name: 'Alta Andina',
    slug: 'alta-andina',
    schemaName: 'tenant_alta_andina',
    status: 'PROVISIONING',
    contactEmail: 'hash:contact-3',
    maxSubscribers: 800,
    settings: {},
    createdAt: '2026-03-10T08:00:00.000Z',
    updatedAt: '2026-03-13T08:00:00.000Z',
  },
  {
    id: 'tenant-4',
    name: 'Empresa Sierra',
    slug: 'empresa-sierra',
    schemaName: 'tenant_empresa_sierra',
    status: 'SUSPENDED',
    contactEmail: 'hash:contact-4',
    maxSubscribers: 800,
    settings: {},
    createdAt: '2026-03-09T08:00:00.000Z',
    updatedAt: '2026-03-13T08:00:00.000Z',
  },
];

async function openEmpresasDirectory(page: Page) {
  await loginToDashboard(page);
  await page
    .getByRole('region', { name: 'Pulso de plataforma' })
    .getByRole('link', { name: 'Altas en curso' })
    .click();
  await expect(page).toHaveURL(/\/tenants\?status=PROVISIONING/);
  await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
  await expect(page.getByText('Cargando el directorio')).toHaveCount(0);
}

async function measureBox(locator: ReturnType<Page['locator']>) {
  const box = await locator.boundingBox();
  expect(box, 'boundingBox disponible').toBeTruthy();
  return box!;
}

test.describe('Web Empresas — directorio', () => {
  test.beforeEach(
    setupWebApiMocks({
      tenants: DIRECTORIO_TENANTS,
      onUnhandledApiRoute: '404',
    }),
  );

  test('D-4: centro → En configuración → heading, filtro y búsqueda', async ({ page }) => {
    await openEmpresasDirectory(page);

    // Desde B11 el filtro son chips: el grupo contiene todos los nombres, así que se comprueba el chip activo.
    await expect(
      page.getByRole('button', { name: 'En configuración', pressed: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Todas', pressed: false })).toBeVisible();
    await expect(
      page
        .getByRole('region', { name: PULSE_LABEL })
        .getByText('En configuración', { exact: true }),
    ).toBeVisible();
    await expect(
      page
        .getByRole('table', { name: 'Lista de empresas' })
        .getByRole('cell', { name: 'En configuración', exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Configurando', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Configuración fallida')).toHaveCount(0);
    await expect(page.getByText('En puesta en marcha')).toHaveCount(0);

    await page.getByRole('button', { name: 'Limpiar filtro' }).click();
    await expect(page.getByRole('searchbox', { name: 'Buscar empresa' })).toBeVisible();
    await page.getByRole('searchbox', { name: 'Buscar empresa' }).fill('Fibernet');

    await expect(page.getByRole('cell', { name: /Fibernet Colombia/ })).toBeVisible();
    await expect(page.getByRole('cell', { name: /Demo ISP/ })).toHaveCount(0);
    await expect(page.getByRole('cell', { name: /Alta Andina/ })).toHaveCount(0);
  });

  test('D-5: 375 y 320 px: pulso y directorio en una columna', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await loginToDashboard(page);
    await page.goto('/tenants');
    await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
    await expect(page.getByRole('cell', { name: /Fibernet Colombia/ })).toBeVisible();

    const heading = page.getByRole('heading', { name: 'Empresas', exact: true });
    const chips = page.getByRole('region', { name: PULSE_LABEL });
    const table = page.getByRole('table', { name: 'Lista de empresas' });

    await expect(heading).toBeVisible();
    await expect(chips).toBeVisible();
    await expect(table).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Directorio' })).toBeVisible();

    const headingBox = await measureBox(heading);
    const chipsBox = await measureBox(chips);
    const tableBox = await measureBox(table);

    expect(chipsBox.y, 'chips debajo del H1').toBeGreaterThan(headingBox.y);
    expect(tableBox.y, 'tabla debajo de chips').toBeGreaterThan(chipsBox.y + chipsBox.height - 8);
    // La tabla arranca bajo el pulso, dentro del borde de su tarjeta.
    const offset = tableBox.x - chipsBox.x;
    expect(offset, 'una columna chips/tabla').toBeGreaterThanOrEqual(0);
    expect(offset, 'una columna chips/tabla').toBeLessThan(chipsBox.width / 4);

    const chipBoxes = [];
    for (const label of DIRECTORY_CHIPS) {
      chipBoxes.push(await measureBox(chips.getByText(label, { exact: true })));
    }
    for (let index = 1; index < chipBoxes.length; index += 1) {
      expect(chipBoxes[index].y, `chip ${index} debajo en 375`).toBeGreaterThan(
        chipBoxes[index - 1].y,
      );
    }

    await page.screenshot({
      path: path.join(EVIDENCE_DIR, '375.png'),
      fullPage: true,
    });

    await page.setViewportSize({ width: 320, height: 812 });
    for (const control of [
      page.getByRole('searchbox', { name: 'Buscar empresa' }),
      page.getByLabel('Filtrar por estado'),
      page.getByRole('link', { name: 'Nueva empresa' }),
    ]) {
      const box = await measureBox(control);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
    }
    const tableRegion = page.getByRole('region', { name: 'Directorio', exact: true });
    expect(await tableRegion.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(
      true,
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });

  test('Requieren atención revela el directorio con movimiento reducido', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 540 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await loginToDashboard(page);
    await page.goto('/tenants');
    const attention = page.getByRole('button', { name: /requieren atención.*directorio/i });
    await attention.press('Enter');

    const heading = page.getByRole('heading', { level: 2, name: 'Directorio' });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
  });

  test('D-5: 1280 chips en fila', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await loginToDashboard(page);
    await page.goto('/tenants');
    await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
    await expect(page.getByRole('cell', { name: /Fibernet Colombia/ })).toBeVisible();

    const chips = page.getByRole('region', { name: PULSE_LABEL });
    await expect(chips).toBeVisible();

    const chipBoxes = [];
    for (const label of DIRECTORY_CHIPS) {
      chipBoxes.push(await measureBox(chips.getByText(label, { exact: true })));
    }
    const chipYs = chipBoxes.map((box) => box.y);
    const chipRowSpread = Math.max(...chipYs) - Math.min(...chipYs);
    expect(chipRowSpread, 'chips en una fila').toBeLessThan(24);
    for (let index = 1; index < chipBoxes.length; index += 1) {
      expect(chipBoxes[index].x, `chip ${index} a la derecha`).toBeGreaterThan(
        chipBoxes[index - 1].x,
      );
    }

    await page.screenshot({
      path: path.join(EVIDENCE_DIR, '1280.png'),
      fullPage: true,
    });
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`D-6: axe WCAG 2.2 AA y aria-sort en tema ${theme}`, async ({ page }) => {
      await page.addInitScript((value) => {
        window.localStorage.setItem('iwana-theme', value);
      }, theme);
      await page.emulateMedia({ colorScheme: theme });
      await loginToDashboard(page);
      await page.goto('/tenants');
      await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
      await expect(page.getByRole('cell', { name: /Fibernet Colombia/ })).toBeVisible();
      if (theme === 'dark') {
        await expect(page.locator('html')).toHaveClass(/\bdark\b/);
      } else {
        await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
      }

      const sortedHeaders = page.locator('th[aria-sort]');
      await expect(sortedHeaders).not.toHaveCount(0);
      await expect(page.locator('th[aria-sort]:not([aria-sort="none"])')).toHaveCount(1);

      const tenantsA11y = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(tenantsA11y.violations).toEqual([]);
    });
  }
});
