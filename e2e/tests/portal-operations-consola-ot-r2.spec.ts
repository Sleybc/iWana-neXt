import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type Route } from '@playwright/test';
import { seedSession, selectRequirementLine, setupMocks } from './helpers/consola-ot-fixtures';
import { dragFiles } from './helpers/drag-files';

// R2 (Ola 2b) — evidencia y firma de la consola de OT en el navegador.
//
// QUÉ ES REAL: el portal del dev server en 127.0.0.1:3002, un Chromium auténtico
// (el lienzo, `toBlob` y los eventos de puntero son los del navegador) y el PNG
// que produce el lienzo, que se inspecciona byte a byte.
// QUÉ ESTÁ SIMULADO: el backend (`page.route`): la carga, el sondeo del análisis
// y el registro. Esto NO mide la latencia real del análisis (BullMQ): la
// condición del plan sobre el p95 se mide por otra vía y se declara aparte.
//
// R2_SCREENSHOT_DIR (opcional) guarda capturas; sin ella no se escribe nada.

const SHOT_DIR = process.env.R2_SCREENSHOT_DIR;
const EXPIRES_AT = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface Backend {
  uploads: Buffer[];
  polls: number;
  registers: Array<Record<string, unknown>>;
}

/** Simula carga, sondeo y registro; `pendingPolls` lecturas devuelven PENDING_ANALYSIS. */
async function mockEvidenceBackend(
  page: Page,
  options: { pendingPolls: number; pollDelayMs?: number; resumeAfterTimeout?: boolean },
): Promise<Backend> {
  const backend: Backend = { uploads: [], polls: 0, registers: [] };
  const receipt = (status: string) => ({
    intentId: 'intent-r2',
    mediaAssetId: 'asset-r2',
    status,
    expiresAt: EXPIRES_AT,
  });
  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

  await page.route(
    /\/tasks\/execution-orders\/[^/]+\/evidence-assets(\/[^/?]+)?(\?.*)?$/,
    async (route) => {
      const request = route.request();
      if (request.method() === 'POST') {
        backend.uploads.push(request.postDataBuffer() ?? Buffer.alloc(0));
        return json(route, receipt('PENDING_ANALYSIS'), 202);
      }
      backend.polls += 1;
      if (options.pollDelayMs)
        await new Promise((resolve) => setTimeout(resolve, options.pollDelayMs));
      return json(
        route,
        receipt(backend.polls <= options.pendingPolls ? 'PENDING_ANALYSIS' : 'AVAILABLE'),
      );
    },
  );
  await page.route(/\/tasks\/execution-orders\/[^/]+\/evidence(\?.*)?$/, async (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    backend.registers.push(request.postDataJSON() as Record<string, unknown>);
    return json(route, { id: 'ev-r2', mediaAssetId: 'asset-r2', status: 'AVAILABLE' }, 201);
  });
  return backend;
}

async function openConsole(page: Page) {
  await setupMocks(page);
  await seedSession(page);
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function shot(page: Page, name: string) {
  if (!SHOT_DIR) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: join(SHOT_DIR, name) });
}

async function sign(page: Page) {
  const surface = page.getByRole('img', { name: 'Área de firma' });
  // Con el índice activo el acto queda más abajo en el panel: el trazo se
  // dibuja con coordenadas absolutas y necesita el lienzo en pantalla.
  await surface.scrollIntoViewIfNeeded();
  const box = (await surface.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.3, { steps: 8 });
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.7, { steps: 8 });
  await page.mouse.move(box.x + box.width * 0.85, box.y + box.height * 0.4, { steps: 8 });
  await page.mouse.up();
}

const SIGNATURE_TRIGGER = /^Capturar firma del cliente para /;
const PHOTO_FILE = {
  name: 'trabajo.jpg',
  mimeType: 'image/jpeg',
  buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]),
};
const DROPPED_PHOTO = { name: 'trabajo.jpg', type: 'image/jpeg' };

test.describe('R2 evidencia y firma (backend simulado, navegador real)', () => {
  test('firma: lienzo, análisis y registro SIGNATURE con la clave del requisito', async ({
    page,
  }) => {
    await openConsole(page);
    const backend = await mockEvidenceBackend(page, { pendingPolls: 2, pollDelayMs: 600 });
    await page.goto('/dashboard/operations/execution-orders?executionOrderId=eo-audit');
    const drawer = page.getByRole('dialog');
    await selectRequirementLine(drawer, 'Firma del cliente');
    const trigger = drawer.getByRole('button', { name: SIGNATURE_TRIGGER });

    await trigger.click();
    await expect(
      drawer.getByRole('heading', { level: 4, name: 'Capturar firma del cliente' }),
    ).toBeFocused();
    await expect(
      drawer.getByText(/Pide al cliente que firme el acta de conformidad/),
    ).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Limpiar' })).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Guardar firma' })).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Cancelar' })).toHaveCount(1);
    await expect(drawer.locator('input[type="file"]')).toHaveCount(0);

    // Sin trazo no hay firma: ni nombre escrito ni envío.
    await drawer.getByRole('button', { name: 'Guardar firma' }).click();
    await expect(
      drawer.getByRole('alert').filter({ hasText: 'Dibuja la firma antes de guardarla.' }),
    ).toBeVisible();
    expect(backend.uploads).toHaveLength(0);

    await sign(page);
    await expect(drawer.getByText('Firma dibujada. Puedes guardarla o limpiarla.')).toBeVisible();
    await shot(page, 'r2-navegador-firma-trazo.png');

    await drawer.getByRole('button', { name: 'Guardar firma' }).click();
    await expect(drawer.getByText('Analizando archivo')).toBeVisible();
    await shot(page, 'r2-navegador-firma-analizando.png');

    await expect(drawer.getByRole('img', { name: 'Área de firma' })).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(drawer.getByText('Firma guardada')).toBeVisible();
    await shot(page, 'r2-navegador-firma-guardada.png');

    // Un solo envío; el PNG es un PNG real del lienzo.
    expect(backend.uploads).toHaveLength(1);
    const body = backend.uploads[0]!;
    const text = body.toString('latin1');
    expect(text).toContain('filename="firma-cliente.png"');
    expect(text).toContain('Content-Type: image/png');
    const pngStart = body.indexOf(PNG_MAGIC);
    expect(pngStart).toBeGreaterThan(0);
    expect(body.readUInt32BE(pngStart + 16)).toBe(800);
    expect(body.readUInt32BE(pngStart + 20)).toBe(320);

    expect(backend.polls).toBe(3);
    expect(backend.registers).toEqual([
      {
        mediaAssetId: 'asset-r2',
        evidenceType: 'SIGNATURE',
        requirementKey: 'CUSTOMER_SIGNATURE',
        expiresAt: EXPIRES_AT,
      },
    ]);
  });

  test('firma: teclado y foco de Limpiar, Guardar firma y Cancelar', async ({ page }) => {
    await openConsole(page);
    const backend = await mockEvidenceBackend(page, { pendingPolls: 0 });
    await page.goto('/dashboard/operations/execution-orders?executionOrderId=eo-audit');
    const drawer = page.getByRole('dialog');
    await selectRequirementLine(drawer, 'Firma del cliente');
    const trigger = drawer.getByRole('button', { name: SIGNATURE_TRIGGER });
    await trigger.click();
    await sign(page);

    // «Aceptación del cliente» también es un h4 desde la spec 2027-01-01 §11 V11.
    await drawer.getByRole('heading', { name: 'Capturar firma del cliente' }).focus();
    await page.keyboard.press('Tab');
    await expect(drawer.getByRole('button', { name: 'Limpiar' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(drawer.getByRole('button', { name: 'Guardar firma' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(drawer.getByRole('button', { name: 'Cancelar' })).toBeFocused();

    // Limpiar con el teclado deja el lienzo vacío y lo anuncia.
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(drawer.getByRole('button', { name: 'Limpiar' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(drawer.getByText('Firma limpiada. Puedes volver a firmar.')).toBeVisible();

    // Cancelar con Escape cierra la hoja sin cerrar el drawer y devuelve el foco.
    await drawer.getByRole('button', { name: 'Cancelar' }).focus();
    await page.keyboard.press('Escape');
    await expect(drawer.getByRole('img', { name: 'Área de firma' })).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(drawer).toBeVisible();
    expect(backend.uploads).toHaveLength(0);
  });

  test('firma: si el análisis no termina conserva el trazo y reanuda el mismo asset sin subir de nuevo', async ({
    page,
  }) => {
    await openConsole(page);
    // El primer intento agota las 6 lecturas; la lectura siguiente ya es AVAILABLE.
    const backend = await mockEvidenceBackend(page, { pendingPolls: 6 });
    await page.goto('/dashboard/operations/execution-orders?executionOrderId=eo-audit');
    const drawer = page.getByRole('dialog');
    await selectRequirementLine(drawer, 'Firma del cliente');
    await drawer.getByRole('button', { name: SIGNATURE_TRIGGER }).click();
    await sign(page);

    await drawer.getByRole('button', { name: 'Guardar firma' }).click();
    await expect(
      drawer.getByText(/La firma sigue en revisión y aún no se guardó/).first(),
    ).toBeVisible({ timeout: 15_000 });
    await shot(page, 'r2-navegador-firma-en-revision.png');
    expect(backend.registers).toHaveLength(0);
    await expect(drawer.getByRole('img', { name: 'Área de firma' })).toBeVisible();

    await expect(drawer.getByRole('button', { name: 'Guardar firma' })).toBeEnabled();
    await drawer.getByRole('button', { name: 'Guardar firma' }).click();
    await expect(drawer.getByRole('img', { name: 'Área de firma' })).toHaveCount(0);

    expect(backend.uploads).toHaveLength(1);
    expect(backend.registers).toHaveLength(1);
    expect(backend.registers[0]).toMatchObject({
      mediaAssetId: 'asset-r2',
      evidenceType: 'SIGNATURE',
      requirementKey: 'CUSTOMER_SIGNATURE',
    });
  });

  // Decisión del dueño (2026-12-15, vía el orquestador): «Permitir arrastrar (Recomendado)». La evidencia usa
  // `FileDropzone` (contrato DS v2.42 §3.35 y §3.41.10); la spec MOD11 `2026-10-05-mod11-consola-ot-requisito-ux`
  // (:107 y :215) se enmienda en consecuencia. Antes este caso exigía lo contrario («no ofrece arrastre»).
  test('foto: publica la clave y el tipo del requisito y ofrece selector y arrastre', async ({
    page,
  }) => {
    await openConsole(page);
    const backend = await mockEvidenceBackend(page, { pendingPolls: 1 });
    await page.goto('/dashboard/operations/execution-orders?executionOrderId=eo-audit');
    const drawer = page.getByRole('dialog');

    await drawer.getByRole('button', { name: /^Añadir fotos del trabajo para / }).click();
    await expect(drawer.getByText('Selecciona una foto.')).toBeVisible();
    await expect(drawer.getByText('Seleccionar archivo', { exact: true })).toBeVisible();
    await expect(drawer.getByText('o arrástralo aquí')).toBeVisible();
    await expect(drawer.locator('canvas')).toHaveCount(0);

    await drawer.getByLabel('Seleccionar archivo: evidencia').setInputFiles(PHOTO_FILE);
    await expect.poll(() => backend.registers.length, { timeout: 15_000 }).toBe(1);
    expect(backend.registers[0]).toMatchObject({
      mediaAssetId: 'asset-r2',
      evidenceType: 'PHOTO',
      requirementKey: 'work-photo',
    });
  });

  test('foto: soltar un archivo real lo sube una vez y lo registra con la clave y el tipo del requisito', async ({
    page,
  }) => {
    await openConsole(page);
    const backend = await mockEvidenceBackend(page, { pendingPolls: 1 });
    await page.goto('/dashboard/operations/execution-orders?executionOrderId=eo-audit');
    const drawer = page.getByRole('dialog');
    await drawer.getByRole('button', { name: /^Añadir fotos del trabajo para / }).click();
    const zone = drawer.locator('label:has(input[type="file"])');

    const [enter, over] = await dragFiles(zone, [DROPPED_PHOTO], ['dragenter', 'dragover']);
    expect(enter && over, 'el navegador abriría el archivo al pasar por encima').toBe(true);
    await expect(zone).toHaveAttribute('data-drag', 'true');
    const [dropped] = await dragFiles(zone, [DROPPED_PHOTO], ['drop']);
    expect(dropped, 'el navegador abriría el archivo soltado').toBe(true);

    await expect.poll(() => backend.registers.length, { timeout: 15_000 }).toBe(1);
    expect(backend.uploads).toHaveLength(1);
    expect(backend.uploads[0]!.toString('latin1')).toContain('filename="trabajo.jpg"');
    expect(backend.registers[0]).toMatchObject({
      mediaAssetId: 'asset-r2',
      evidenceType: 'PHOTO',
      requirementKey: 'work-photo',
    });
    await expect(zone).not.toHaveAttribute('data-drag', 'true');
  });

  test('foto: un tipo que el requisito no admite se rechaza al soltarlo, con aviso y sin enviar nada', async ({
    page,
  }) => {
    await openConsole(page);
    const backend = await mockEvidenceBackend(page, { pendingPolls: 0 });
    await page.goto('/dashboard/operations/execution-orders?executionOrderId=eo-audit');
    const drawer = page.getByRole('dialog');
    await drawer.getByRole('button', { name: /^Añadir fotos del trabajo para / }).click();
    const zone = drawer.locator('label:has(input[type="file"])');

    await dragFiles(zone, [{ name: 'acta.pdf', type: 'application/pdf' }], ['dragover', 'drop']);
    await expect(
      drawer.getByRole('alert').filter({ hasText: '«acta.pdf» no es un formato admitido.' }),
    ).toBeVisible();
    await expect(drawer.getByLabel('Seleccionar archivo: evidencia')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expect(drawer.getByText(/Archivo seleccionado:/)).toHaveCount(0);
    expect(backend.uploads).toHaveLength(0);
    expect(backend.registers).toHaveLength(0);
  });

  test('foto: sin conexión la zona queda deshabilitada y soltar un archivo no envía nada ni lo abre el navegador', async ({
    page,
  }) => {
    await openConsole(page);
    const backend = await mockEvidenceBackend(page, { pendingPolls: 0 });
    await page.goto('/dashboard/operations/execution-orders?executionOrderId=eo-audit');
    const drawer = page.getByRole('dialog');
    await drawer.getByRole('button', { name: /^Añadir fotos del trabajo para / }).click();
    const zone = drawer.locator('label:has(input[type="file"])');
    const input = drawer.getByLabel('Seleccionar archivo: evidencia');
    await expect(input).toBeEnabled();

    await page.context().setOffline(true);
    await expect(input).toBeDisabled();
    await expect(zone).toHaveAttribute('data-disabled', 'true');
    const [enter, over, dropped] = await dragFiles(
      zone,
      [DROPPED_PHOTO],
      ['dragenter', 'dragover', 'drop'],
    );
    expect(enter && over && dropped, 'el navegador abriría el archivo soltado').toBe(true);
    await expect(zone).not.toHaveAttribute('data-drag', 'true');
    await expect(drawer.getByText(/Archivo seleccionado:/)).toHaveCount(0);
    await expect(drawer.getByRole('alert').filter({ hasText: /formato admitido/ })).toHaveCount(0);
    expect(backend.uploads).toHaveLength(0);
    expect(backend.registers).toHaveLength(0);

    await page.context().setOffline(false);
    await expect(input).toBeEnabled();
  });

  test('foto: mientras se analiza un archivo la zona queda deshabilitada y un segundo archivo soltado no se envía', async ({
    page,
  }) => {
    await openConsole(page);
    const backend = await mockEvidenceBackend(page, { pendingPolls: 2, pollDelayMs: 800 });
    await page.goto('/dashboard/operations/execution-orders?executionOrderId=eo-audit');
    const drawer = page.getByRole('dialog');
    await drawer.getByRole('button', { name: /^Añadir fotos del trabajo para / }).click();
    const zone = drawer.locator('label:has(input[type="file"])');

    await dragFiles(zone, [DROPPED_PHOTO], ['drop']);
    await expect(drawer.getByText('Analizando archivo')).toBeVisible();
    await expect(drawer.getByLabel('Seleccionar archivo: evidencia')).toBeDisabled();
    const [dropped] = await dragFiles(zone, [{ name: 'otra.jpg', type: 'image/jpeg' }], ['drop']);
    expect(dropped, 'el navegador abriría el archivo soltado').toBe(true);

    await expect.poll(() => backend.registers.length, { timeout: 15_000 }).toBe(1);
    expect(backend.uploads).toHaveLength(1);
    expect(backend.uploads[0]!.toString('latin1')).toContain('filename="trabajo.jpg"');
  });
});

test.describe('R2 foto en teléfono con táctil (390 px)', () => {
  test.use({ hasTouch: true });

  test('tocar «Seleccionar archivo» abre el selector y registra la foto; el texto de la zona se lee sin cortes', async ({
    page,
  }) => {
    await setupMocks(page);
    await seedSession(page);
    await page.setViewportSize({ width: 390, height: 844 });
    const backend = await mockEvidenceBackend(page, { pendingPolls: 1 });
    await page.goto('/dashboard/operations/execution-orders?executionOrderId=eo-audit');
    const drawer = page.getByRole('dialog');
    await drawer.getByRole('button', { name: /^Añadir fotos del trabajo para / }).click();
    const zone = drawer.locator('label:has(input[type="file"])');
    await zone.scrollIntoViewIfNeeded();
    await shot(page, 'r2-foto-zona-390-tactil.png');

    // Con puntero grueso no se arrastra: la invitación «o arrástralo aquí» no se pinta (pointer-coarse:hidden).
    await expect(zone.getByText('o arrástralo aquí')).toBeHidden();
    // Texto visible: cada línea pintada dentro de la zona y de la pantalla, sin recorte ni puntos suspensivos.
    const lines = await zone.evaluate((label) => {
      const zoneBox = label.getBoundingClientRect();
      return Array.from(label.querySelectorAll('span'))
        .filter((span) => getComputedStyle(span).display !== 'none')
        .map((span) => {
          const box = span.getBoundingClientRect();
          const style = getComputedStyle(span);
          return {
            text: span.textContent?.trim() ?? '',
            clipped: span.scrollWidth > span.clientWidth + 1,
            ellipsis: style.textOverflow === 'ellipsis',
            inside: box.left >= zoneBox.left - 1 && box.right <= zoneBox.right + 1,
            inViewport: box.left >= 0 && box.right <= window.innerWidth,
            fontPx: parseFloat(style.fontSize),
          };
        });
    });
    // Botón y ayuda con los formatos que admite una foto (sale de `accept`).
    expect(lines.map((line) => line.text)).toEqual(['Seleccionar archivo', 'JPG, PNG, WEBP o GIF']);
    for (const line of lines) {
      expect(line, line.text).toMatchObject({
        clipped: false,
        ellipsis: false,
        inside: true,
        inViewport: true,
      });
      // La ayuda es `text-xs` (12 px) por contrato; botón e invitación, 14 px.
      expect(line.fontPx, line.text).toBeGreaterThanOrEqual(line.text.startsWith('JPG') ? 12 : 14);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );

    // El botón mide al menos 44 px de alto con puntero grueso y un toque abre el selector del sistema.
    const button = zone.getByText('Seleccionar archivo', { exact: true });
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.tap()]);
    expect(chooser.isMultiple()).toBe(false);
    await chooser.setFiles(PHOTO_FILE);

    await expect.poll(() => backend.registers.length, { timeout: 15_000 }).toBe(1);
    expect(backend.registers[0]).toMatchObject({
      evidenceType: 'PHOTO',
      requirementKey: 'work-photo',
    });

    // Lo que anuncia un lector de pantalla: el nombre es el del campo y la invitación a arrastrar no se lee.
    await expect(drawer.getByLabel('Seleccionar archivo: evidencia')).toHaveAccessibleName(
      'Seleccionar archivo: evidencia',
    );
    await expect(zone.getByText('o arrástralo aquí')).toHaveAttribute('aria-hidden', 'true');
  });
});

test.describe('R2 firma en móvil y tema oscuro (backend simulado, navegador real)', () => {
  test.use({ colorScheme: 'dark' });

  test('firma: sin desborde horizontal, objetivos de 44 px y trazo visible sobre el lienzo claro', async ({
    page,
  }) => {
    await setupMocks(page);
    await seedSession(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await mockEvidenceBackend(page, { pendingPolls: 0 });
    await page.goto('/dashboard/operations/execution-orders?executionOrderId=eo-audit');
    const drawer = page.getByRole('dialog');
    await selectRequirementLine(drawer, 'Firma del cliente');
    await drawer.getByRole('button', { name: SIGNATURE_TRIGGER }).click();
    const surface = drawer.getByRole('img', { name: 'Área de firma' });
    await surface.scrollIntoViewIfNeeded();
    await sign(page);

    const box = (await surface.boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(375);
    expect(box.width / box.height).toBeCloseTo(2.5, 1);
    for (const name of ['Limpiar', 'Guardar firma', 'Cancelar']) {
      const button = await drawer.getByRole('button', { name }).boundingBox();
      expect(button!.height).toBeGreaterThanOrEqual(44);
    }
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    // El lienzo es blanco aunque el tema sea oscuro: el trazo oscuro se distingue en ambos.
    const pixels = await surface.evaluate((node) => {
      const canvas = node as HTMLCanvasElement;
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      let ink = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 0) ink += 1;
      return { ink, background: getComputedStyle(canvas).backgroundColor };
    });
    expect(pixels.ink).toBeGreaterThan(200);
    expect(pixels.background).toBe('rgb(255, 255, 255)');
    await shot(page, 'r2-navegador-firma-movil-oscuro.png');
  });
});
