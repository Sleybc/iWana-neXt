/**
 * E2E con red simulada — zona de carga de «Importar desde UISP» (`MigrationImportsClient` con
 * `FileDropzone`, contrato DS v2.42 §3.35 y §3.41.10).
 *
 * Las `*-live` de la importación necesitan API y UISP reales y no corren en local; esta spec mide en
 * navegador lo que cambió con la zona de arrastre: nombre accesible por etiqueta, teclado, arrastre con
 * `DataTransfer` real (eventos `dragenter`/`dragover`/`drop` sobre la zona, no `setInputFiles`), rechazo por
 * formato y por tamaño, y estado deshabilitado mientras se sube. Todos los endpoints se mockean con
 * `page.route()`; los archivos son sintéticos y sin PII.
 *
 * Cubre además la retención de los archivos de un lote (spec 2026-11-10 §3.4): aplazar el borrado y
 * borrar a mano desde el informe.
 */
import { expect, test, type FileChooser, type Locator, type Page } from '@playwright/test';
import { dragFiles, type SyntheticFile } from './helpers/drag-files';
import { seedPortalSession } from './helpers/portal-session';

const TENANT_SLUG = 'isp-demo';
const TENANT_ID = 'tenant-uuid-test';
const USER_ID = 'user-uuid-admin-test';
const BATCH_ID = '5b0e3a52-3c3a-4d58-8f0a-6a3d2f1c9e01';
const MIB = 1024 * 1024;
/** `MIGRATION_IMPORT_LIMITS.maxZipBytes` (100 MiB) más un byte. */
const OVER_ZIP_LIMIT = 100 * MIB + 1;
const FIELD_LABEL = 'Archivos ZIP de clientes de UISP';

function accessToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: USER_ID,
      email: 'aabbccdd11223344',
      role: 'ADMIN',
      tenantId: TENANT_ID,
      schemaName: 'tenant_test_isp',
      jti: 'jti-admin',
      type: 'tenant',
      exp: Math.floor(Date.now() / 1000) + 900,
    }),
  ).toString('base64url');
  return `eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.${payload}.fakesig`;
}

interface UploadMocks {
  /** Nombres de archivo de cada `POST /migration/batches` recibido. */
  uploads: string[][];
  /** Mientras no se llame, la subida queda en curso (estado deshabilitado). */
  releaseUpload: () => void;
  /** Cuerpo de cada `POST .../postpone-purge` y número de `POST .../purge-files`. */
  postpones: unknown[];
  purges: () => number;
}

const DAY_MS = 86_400_000;

/** Lote promovido cuyos archivos se borran en tres días: lo que responden las acciones. */
function promotedSummary() {
  return {
    id: BATCH_ID,
    source: 'UISP_ZIP',
    status: 'PROMOVIDO',
    processing: 'COMPLETADO',
    promotionProcessing: 'COMPLETADO',
    filesReceived: 1,
    createdBy: USER_ID,
    createdAt: new Date(Date.now() - 27 * DAY_MS).toISOString(),
    purgeAfter: new Date(Date.now() + 3 * DAY_MS).toISOString(),
    purgedAt: null as string | null,
  };
}

/** Lo que el informe añade al resumen del lote. */
function reportDetail() {
  return {
    counts: {
      procesamiento: 'COMPLETADO',
      archivos: { recibidos: 1, leidos: 1, rechazados: {} },
      entidades: { SUSCRIPTOR: { leidos: 1, validos: 1, rechazados: 0 } },
      observaciones: {},
      tareasSinFuente: 0,
      pendientesEquivalencia: [],
      procesadoEn: new Date(Date.now() - 27 * DAY_MS).toISOString(),
    },
    rejections: {},
    promotion: null,
    reconciliation: null,
  };
}

async function setupMocks(page: Page): Promise<UploadMocks> {
  const uploads: string[][] = [];
  const postpones: unknown[] = [];
  let purges = 0;
  const summary = promotedSummary();
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const ok = (data: unknown, status = 200) => ({
    status,
    contentType: 'application/json',
    body: JSON.stringify({ data }),
  });

  await page.route('**/api/v1/**', async (route) => {
    const url = route.request().url();
    const method = route.request().method();

    if (url.includes('/tenants/public-branding') && method === 'GET') {
      return route.fulfill(
        ok({
          displayName: 'ISP Prueba Colombia',
          showTenantName: true,
          logoLightUrl: null,
          logoDarkUrl: null,
          sealLightUrl: null,
          sealDarkUrl: null,
          faviconLightUrl: null,
          faviconDarkUrl: null,
          loginBackgroundLightUrl: null,
          loginBackgroundDarkUrl: null,
        }),
      );
    }
    if (url.includes('/auth/me') && method === 'GET') {
      return route.fulfill(
        ok({
          sub: USER_ID,
          email: 'aabbccdd11223344',
          role: 'ADMIN',
          tenantId: TENANT_ID,
          schemaName: 'tenant_test_isp',
          jti: 'jti-admin',
          type: 'tenant',
        }),
      );
    }
    if (url.endsWith('/users/me') && method === 'GET') {
      return route.fulfill(
        ok({
          id: USER_ID,
          role: 'ADMIN',
          status: 'ACTIVE',
          firstName: 'Ana',
          lastName: 'Prueba',
          phone: '+573001234567',
          jobTitle: 'Operaciones',
          avatarUrl: null,
          mfaEnabled: false,
          emailVerified: true,
          createdAt: '2026-01-15T00:00:00.000Z',
        }),
      );
    }
    if (url.includes('/access-control/me/effective-permissions') && method === 'GET') {
      return route.fulfill(
        ok({
          userId: USER_ID,
          role: 'ADMIN',
          effectivePermissions: ['settings.read', 'migration.clients.import.manage'],
          recoveryPermissions: [],
          profileSources: [],
        }),
      );
    }
    if (url.includes('/configuration/settings-sections') && method === 'GET') {
      return route.fulfill(ok([]));
    }
    if (url.endsWith('/migration/batches') && method === 'POST') {
      const body = route.request().postDataBuffer()?.toString('latin1') ?? '';
      uploads.push([...body.matchAll(/filename="([^"]+)"/g)].map((match) => match[1] ?? ''));
      await gate;
      return route.fulfill(
        ok(
          {
            id: BATCH_ID,
            source: 'UISP',
            status: 'CARGADO',
            processing: 'PENDIENTE',
            promotionProcessing: null,
            filesReceived: 1,
            createdBy: USER_ID,
            createdAt: '2026-12-15T12:00:00.000Z',
            purgeAfter: '2027-01-14T12:00:00.000Z',
            purgedAt: null,
          },
          201,
        ),
      );
    }
    if (url.endsWith(`/migration/batches/${BATCH_ID}/postpone-purge`) && method === 'POST') {
      const body = route.request().postDataJSON() as { days: number };
      postpones.push(body);
      summary.purgeAfter = new Date(
        Date.parse(summary.purgeAfter) + body.days * DAY_MS,
      ).toISOString();
      return route.fulfill(ok(summary));
    }
    if (url.endsWith(`/migration/batches/${BATCH_ID}/purge-files`) && method === 'POST') {
      purges += 1;
      summary.purgedAt = new Date().toISOString();
      return route.fulfill(ok(summary));
    }
    if (url.endsWith(`/migration/batches/${BATCH_ID}`) && method === 'GET') {
      return route.fulfill(ok({ ...summary, ...reportDetail() }));
    }
    if (url.endsWith(`/migration/batches/${BATCH_ID}/pending-mappings`) && method === 'GET') {
      return route.fulfill(ok([]));
    }
    if (url.includes('/migration/batches') && method === 'GET') {
      // `listBatches` lee el cuerpo completo (`returnFullResponse`): la lista y su `meta`, sin otro sobre.
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { page: 1, limit: 50, total: 0, totalPages: 0 } }),
      });
    }
    if (url.includes('/auth/logout') && method === 'POST') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    return route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'E2E_UNMOCKED', message: url }),
    });
  });

  return { uploads, releaseUpload: () => release(), postpones, purges: () => purges };
}

async function openImports(page: Page): Promise<{ field: Locator; zone: Locator }> {
  await seedPortalSession(page, { token: accessToken(), tenantSlug: TENANT_SLUG });
  await page.goto('/dashboard/settings/imports');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 });
  const field = page.getByLabel(FIELD_LABEL);
  await expect(field).toHaveCount(1);
  return { field, zone: page.locator('label:has(input[type="file"])') };
}

const ZIP: SyntheticFile = { name: 'cliente-001.zip', type: 'application/zip' };

test.describe('Importación UISP · zona de carga', () => {
  test('la zona se localiza por la etiqueta del campo y su nombre contiene «Seleccionar archivo»', async ({
    page,
  }) => {
    await setupMocks(page);
    const { field } = await openImports(page);

    await expect(field).toHaveAttribute('type', 'file');
    await expect(field).toHaveAttribute('multiple', '');
    await expect(field).toHaveAttribute('accept', '.zip,application/zip');
    await expect(field).toHaveAccessibleName(
      /^Archivos ZIP de clientes de UISP.*Seleccionar archivo/,
    );
    // Sin archivos, el envío está cerrado.
    await expect(page.getByRole('button', { name: 'Subir y simular' })).toBeDisabled();
  });

  test('teclado: Tab llega al campo y Espacio abre el selector de archivos', async ({ page }) => {
    await setupMocks(page);
    const { field } = await openImports(page);

    await page.locator('main').getByRole('heading', { name: 'Nuevo lote' }).waitFor();
    // Playwright activa la intercepción del selector de forma asíncrona: armada en el mismo instante que
    // la pulsación, el navegador abre el diálogo nativo (se descarta solo) y `filechooser` nunca llega.
    // Se arma antes de recorrer con Tab, que da tiempo de sobra a que quede activa.
    const chooserOpened = new Promise<FileChooser>((resolve) => page.once('filechooser', resolve));
    // El campo es alcanzable con Tab desde el comienzo de la página.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    let reached = false;
    for (let step = 0; step < 60 && !reached; step += 1) {
      await page.keyboard.press('Tab');
      reached = await field.evaluate((input) => input === document.activeElement);
    }
    expect(reached, 'Tab no llegó al campo de archivos').toBe(true);
    expect(await field.evaluate((input) => input.matches(':focus-visible'))).toBe(true);

    await page.keyboard.press('Space');
    const chooser = await chooserOpened;
    expect(chooser.isMultiple()).toBe(true);
    await chooser.setFiles([{ name: ZIP.name, mimeType: ZIP.type, buffer: Buffer.from('PK') }]);
    await expect(page.getByText('1 archivo seleccionado.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Subir y simular' })).toBeEnabled();
  });

  test('arrastre real: marca la zona al pasar por encima, impide que el navegador abra el archivo y entrega el ZIP al soltarlo', async ({
    page,
  }) => {
    await setupMocks(page);
    const { zone } = await openImports(page);

    const [enter, over] = await dragFiles(zone, [ZIP], ['dragenter', 'dragover']);
    expect(enter && over, 'dragenter y dragover deben llamar a preventDefault').toBe(true);
    await expect(zone).toHaveAttribute('data-drag', 'true');

    const [dropped] = await dragFiles(zone, [ZIP], ['drop']);
    expect(dropped, 'drop debe llamar a preventDefault').toBe(true);
    await expect(zone).not.toHaveAttribute('data-drag', 'true');
    await expect(page.getByText('1 archivo seleccionado.')).toBeVisible();
    await expect(page.locator('form [role="alert"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Subir y simular' })).toBeEnabled();
  });

  test('un archivo que no es ZIP se rechaza al soltarlo y al elegirlo, sin entregarlo', async ({
    page,
  }) => {
    await setupMocks(page);
    const { field, zone } = await openImports(page);
    const submit = page.getByRole('button', { name: 'Subir y simular' });

    await dragFiles(zone, [{ name: 'notas.pdf', type: 'application/pdf' }], ['dragover', 'drop']);
    await expect(page.getByText('«notas.pdf» no es un formato admitido.')).toBeVisible();
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText(/archivos? seleccionados?\./)).toHaveCount(0);
    await expect(submit).toBeDisabled();

    // El mismo rechazo desde el selector (`accept` no filtra lo que llega por `setInputFiles`).
    await field.setInputFiles({
      name: 'clientes.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('a,b'),
    });
    await expect(page.getByText('«clientes.csv» no es un formato admitido.')).toBeVisible();
    await expect(submit).toBeDisabled();

    // Un ZIP válido limpia el error.
    await dragFiles(zone, [ZIP], ['drop']);
    await expect(page.getByText('no es un formato admitido.')).toHaveCount(0);
    await expect(submit).toBeEnabled();
  });

  test('un ZIP que supera los 100 MB se rechaza al subir, sin enviar nada al servidor', async ({
    page,
  }) => {
    const { uploads } = await setupMocks(page);
    const { zone } = await openImports(page);

    await dragFiles(zone, [{ ...ZIP, name: 'cliente-grande.zip', size: OVER_ZIP_LIMIT }], ['drop']);
    await expect(page.getByText('1 archivo seleccionado.')).toBeVisible();
    await page.getByRole('button', { name: 'Subir y simular' }).click();

    await expect(page.getByText('«cliente-grande.zip» supera 100 MB.')).toBeVisible();
    expect(uploads).toEqual([]);
  });

  test('deshabilitado mientras se sube: el campo no recibe foco ni archivos, y al terminar abre el informe del lote', async ({
    page,
  }) => {
    const { uploads, releaseUpload } = await setupMocks(page);
    const { field, zone } = await openImports(page);

    await dragFiles(zone, [ZIP], ['drop']);
    await page.getByRole('button', { name: 'Subir y simular' }).click();
    await expect.poll(() => uploads.length).toBe(1);
    expect(uploads[0]).toEqual([ZIP.name]);

    await expect(field).toBeDisabled();
    await expect(zone).toHaveAttribute('data-disabled', 'true');
    expect(await zone.evaluate((element) => getComputedStyle(element).opacity)).toBe('0.5');
    expect(await zone.evaluate((element) => getComputedStyle(element).cursor)).toBe('not-allowed');
    await field.focus({ timeout: 1_000 }).catch(() => undefined);
    expect(await field.evaluate((input) => input === document.activeElement)).toBe(false);

    // Soltar otro archivo no lo marca, no lo entrega ni muestra error; el navegador no lo abre.
    const [enter, over, dropped] = await dragFiles(
      zone,
      [{ name: 'cliente-002.zip', type: 'application/zip' }],
      ['dragenter', 'dragover', 'drop'],
    );
    expect(enter && over && dropped, 'el navegador abriría el archivo soltado').toBe(true);
    await expect(zone).not.toHaveAttribute('data-drag', 'true');
    await expect(page.locator('form [role="alert"]')).toHaveCount(0);

    releaseUpload();
    await expect(page).toHaveURL(new RegExp(`/dashboard/settings/imports/${BATCH_ID}`));
  });
});

test.describe('Importación UISP · retención de los archivos del lote', () => {
  async function openReport(page: Page): Promise<void> {
    await seedPortalSession(page, { token: accessToken(), tenantSlug: TENANT_SLUG });
    await page.goto(`/dashboard/settings/imports/${BATCH_ID}`);
    await expect(
      page.getByRole('heading', { name: /^Los archivos se eliminan a partir del / }),
    ).toBeVisible({
      timeout: 15_000,
    });
  }

  test('aplazar el borrado pide días y motivo y quita el aviso', async ({ page }) => {
    const { postpones } = await setupMocks(page);
    await openReport(page);

    await page.getByRole('button', { name: 'Aplazar borrado' }).click();
    const dialog = page.getByRole('dialog', { name: 'Aplazar borrado' });
    await dialog.getByRole('combobox', { name: /Días que se aplaza/ }).click();
    await page.getByRole('option', { name: '15 días' }).click();
    await dialog.getByRole('combobox', { name: /Motivo/ }).click();
    await page.getByRole('option', { name: 'Falta revisar lo importado' }).click();
    await dialog.getByRole('button', { name: 'Aplazar borrado', exact: true }).click();

    await expect(page.getByText(/^Borrado aplazado\./)).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByRole('heading', { name: /^Los archivos se eliminan a partir del / }),
    ).toHaveCount(0);
    expect(postpones).toEqual([{ days: 15, reason: 'REVISION_PENDIENTE' }]);
  });

  test('borrar los archivos pide confirmación y conserva el informe', async ({ page }) => {
    const { purges } = await setupMocks(page);
    await openReport(page);

    await page.getByRole('button', { name: 'Borrar archivos ahora' }).click();
    const confirm = page.getByRole('alertdialog', {
      name: '¿Borrar los archivos de este lote ahora?',
    });
    await expect(confirm).toContainText('No se puede deshacer.');
    expect(purges()).toBe(0);
    await confirm.getByRole('button', { name: 'Borrar archivos ahora' }).click();

    await expect(page.getByText(/^Se borraron los archivos del lote\./)).toBeVisible();
    await expect(page.getByRole('table', { name: 'Registros por entidad' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Borrar archivos ahora' })).toHaveCount(0);
    expect(purges()).toBe(1);
  });
});
