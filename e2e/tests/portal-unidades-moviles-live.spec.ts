/**
 * MOD12 · Unidades móviles (ADR-123) con API, PostgreSQL y portal reales, con una sesión por
 * persona: alta, entrega y «Mi unidad» a 390 px, diferencia, relevo con faltante, apoyo, bajas con
 * fecha, lo que un integrante no puede decidir, conteo con faltante, consumo rechazado y permisos de
 * las plantillas estándar. Saldos y Kardex se leen de la API.
 *
 * pnpm exec playwright test e2e/tests/portal-unidades-moviles-live.spec.ts \
 *   --config e2e/playwright.portal.config.ts --retries=0   (con API y worker arriba; en CI, R4.1)
 */
import { randomBytes, randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import {
  expect,
  request as apiFactory,
  test,
  type APIRequestContext,
  type Browser,
  type Locator,
  type Page,
} from '@playwright/test';
import { portalOrigin } from '../portal-origin';
import { chooseSelectOption } from './helpers/select-option';

const TENANT_SLUG = process.env.E2E_TENANT_SLUG;
const ADMIN_EMAIL = process.env.E2E_TENANT_ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.E2E_TENANT_ADMIN_PASSWORD;
const API = `${(process.env.API_BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/api\/v1\/?$/u, '')}/api/v1`;
const missingEnv = Object.entries({
  E2E_TENANT_SLUG: TENANT_SLUG,
  E2E_TENANT_ADMIN_EMAIL: ADMIN_EMAIL,
  E2E_TENANT_ADMIN_PASSWORD: ADMIN_PASSWORD,
})
  .filter(([, value]) => !value?.trim())
  .map(([name]) => name);

// Credenciales efímeras en pantalla y en red: sin traza ni video. Las capturas son explícitas.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

type Json = any;

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

// Solo letras: el nombre visible de una persona no admite cifras.
const run = Array.from(randomBytes(6), (byte) => 'abcdefghijklmnop'[byte % 16]).join('');

interface Persona {
  id: string;
  email: string;
  password: string;
  name: string;
  token: string;
}

let api: APIRequestContext;
let adminToken = '';
const profileIds = new Map<string, string>();
const pages: Page[] = [];
/** La empresa E2E se comparte: los perfiles del administrador se devuelven como estaban. */
let restoreAdmin: { id: string; profileIds: string[] } | null = null;

async function call(
  method: string,
  path: string,
  body?: unknown,
  token = adminToken,
): Promise<{ status: number; data: Json; message: string }> {
  const response = await api.fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Tenant-Slug': TENANT_SLUG!,
      'Idempotency-Key': randomUUID(),
    },
    ...(body === undefined ? {} : { data: body }),
  });
  const payload = (await response.json().catch(() => ({}))) as Json;
  const message = Array.isArray(payload?.message)
    ? payload.message.join(' ')
    : String(payload?.message ?? '');
  return { status: response.status(), data: payload?.data ?? payload, message };
}

async function ok(method: string, path: string, body?: unknown, token = adminToken): Promise<Json> {
  const result = await call(method, path, body, token);
  expect(result.status, `${method} ${path}: ${result.message}`).toBeLessThan(300);
  return result.data;
}

/** La salida reserva contra un lote concreto: sin él responde «0 en existencia». */
async function lotOf(locationId: string, itemId: string): Promise<string> {
  const rows = await ok('GET', `/inventory/balances?locationId=${locationId}&itemId=${itemId}`);
  return String(rows.find((row: Json) => Number(row.quantityOnHand) > 0).lotId);
}

const body = async (response: { json(): Promise<unknown> }): Promise<Json> => {
  const payload = (await response.json()) as Json;
  return payload?.data ?? payload;
};

async function loginToken(email: string, password: string): Promise<string> {
  const response = await api.post(`${API}/auth/login`, {
    headers: { 'X-Tenant-Slug': TENANT_SLUG! },
    data: { email, password },
  });
  expect(response.status(), 'ingreso por API').toBe(200);
  return ((await response.json()) as Json).data.accessToken as string;
}

async function createPersona(key: string, label: string, role: string, profile: string) {
  const email = `um-${run}-${key}@qa.invalid`;
  const password = `Um1!${randomBytes(18).toString('hex')}`;
  const firstName = 'Prueba';
  const lastName = `${label} ${run}`;
  const user = await ok('POST', '/users', {
    email,
    role,
    password,
    firstName,
    lastName,
    jobTitle: 'Prueba sintética',
    ...(role === 'TECHNICIAN' || role === 'CONTRACTOR' ? { isOperationalResource: true } : {}),
  });
  // Un administrador no puede modificar a otro: se activa con su primer ingreso.
  if (role !== 'ADMIN') await ok('PATCH', `/users/${user.id}`, { status: 'ACTIVE' });
  await ok('PUT', `/access-control/users/${user.id}/profiles`, {
    profileIds: [profileIds.get(profile)],
  });
  return {
    id: String(user.id),
    email,
    password,
    name: `${firstName} ${lastName}`,
    token: await loginToken(email, password),
  } satisfies Persona;
}

/** Sesión propia en el portal, con el formulario de ingreso real. */
async function signIn(
  browser: Browser,
  person: { email: string; password: string },
  viewport = DESKTOP,
): Promise<Page> {
  const context = await browser.newContext({ baseURL: portalOrigin(), viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.goto('/auth/login');
  await page.getByLabel('Empresa').fill(TENANT_SLUG!);
  await page.getByLabel('Correo electrónico').fill(person.email);
  await page.locator('input[autocomplete="current-password"]').fill(person.password);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).toHaveURL(/\/dashboard$/u);
  pages.push(page);
  return page;
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });
}

async function theme(page: Page, scheme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme });
  await page.evaluate((value) => {
    window.localStorage.setItem('theme', value);
    document.documentElement.classList.toggle('dark', value === 'dark');
  }, scheme);
  await page.waitForTimeout(400);
}

/** axe en claro y oscuro sobre el contenido principal, con captura de cada uno. */
async function audit(page: Page, name: string): Promise<void> {
  for (const scheme of ['light', 'dark'] as const) {
    await theme(page, scheme);
    const result = await new AxeBuilder({ page })
      .include('main')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const summary = result.violations.map(
      ({ id, impact, nodes }) =>
        `${id} (${impact}) ${nodes
          .slice(0, 3)
          .map((node) => node.target.join(' '))
          .join(' | ')}`,
    );
    expect.soft(summary, `axe ${name} ${scheme}`).toEqual([]);
    await shot(page, `${name}-${scheme}`);
  }
  await theme(page, 'light');
}

/** Cómo se ve el foco del elemento activo: contorno o sombra. */
async function focusedInfo(page: Page) {
  return page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null;
    if (!element || element === document.body) return null;
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return {
      name: (element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 60),
      tag: element.tagName.toLowerCase(),
      ring:
        (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) ||
        style.boxShadow !== 'none',
      visible: box.width > 0 && box.height > 0,
    };
  });
}

/** Recorre con Tab hasta el control y comprueba que se ve dónde está el foco. */
async function tabTo(page: Page, target: Locator, limit = 60): Promise<void> {
  for (let step = 0; step < limit; step += 1) {
    if (await target.evaluate((node) => node === document.activeElement).catch(() => false)) {
      const info = await focusedInfo(page);
      expect.soft(info?.ring, `foco visible en «${info?.name}»`).toBe(true);
      return;
    }
    await page.keyboard.press('Tab');
  }
  throw new Error('El control no se alcanza con el teclado');
}

/** Existencia por cantidad de un producto en una ubicación, sumando lotes y condiciones. */
async function onHand(locationId: string, itemId: string): Promise<number> {
  const rows = await ok(
    'GET',
    `/inventory/balances?locationId=${locationId}&itemId=${itemId}&limit=100`,
  );
  const list = Array.isArray(rows) ? rows : (rows.data ?? []);
  return list.reduce((sum: number, row: Json) => sum + Number(row.quantityOnHand), 0);
}

/** Neto del Kardex de un producto en una ubicación. */
async function kardexNet(locationId: string, itemId: string): Promise<number> {
  const rows = await ok(
    'GET',
    `/inventory/movements?locationId=${locationId}&itemId=${itemId}&limit=100`,
  );
  const list: Json[] = Array.isArray(rows) ? rows : (rows.data ?? []);
  return list
    .flatMap((movement) => movement.lines ?? [])
    .filter((line: Json) => line.locationId === locationId && line.itemId === itemId)
    .reduce((sum: number, line: Json) => sum + Number(line.quantity), 0);
}

async function expectStock(locationId: string, itemId: string, expected: number, note: string) {
  expect(await onHand(locationId, itemId), `saldo: ${note}`).toBe(expected);
  expect(await kardexNet(locationId, itemId), `Kardex: ${note}`).toBe(expected);
}

const bogotaToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());

const unitUrl = (unitId: string) => `/dashboard/inventory?tab=mobile-units&unit=${unitId}`;

async function openUnit(page: Page, unitId: string, name: string): Promise<void> {
  await page.goto('/dashboard/inventory');
  await page.goto(unitUrl(unitId));
  await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible();
}

async function openMyUnit(page: Page): Promise<void> {
  await page.goto('/dashboard/my-unit');
  await expect(page.getByRole('heading', { name: 'Mi unidad', level: 1 })).toBeVisible();
  await expect(
    page.getByRole('group', { name: 'Secciones de Mi unidad' }).or(page.getByRole('radiogroup')),
  ).toBeVisible();
}

const card = (page: Page, title: RegExp) => page.getByRole('article', { name: title });

async function confirmCard(page: Page, article: Locator, button: RegExp): Promise<void> {
  const [response] = await Promise.all([
    page.waitForResponse(
      (reply) =>
        /\/inventory\/my-unit\/confirmations\/[^/]+\/confirm$/u.test(
          new URL(reply.url()).pathname,
        ) && reply.request().method() === 'POST',
    ),
    (async () => {
      await article.getByRole('button', { name: button }).click();
      await page
        .getByRole('alertdialog')
        .or(page.getByRole('dialog'))
        .getByRole('button', { name: /^Sí, / })
        .click();
    })(),
  ]);
  expect(response.status()).toBeLessThan(300);
  await expect(page.getByText('Confirmación registrada.')).toBeVisible();
}

/** Confirma por la pantalla todo lo que esa persona tenga pendiente. */
async function confirmAll(page: Page): Promise<number> {
  await openMyUnit(page);
  let confirmed = 0;
  const pending = page.getByRole('button', {
    name: /^(Confirmar que la recibimos|Confirmar la revisión|Confirmar lo que hay)$/u,
  });
  await expect(pending.first()).toBeVisible();
  while ((await pending.count()) > 0) {
    const before = await pending.count();
    const article = page.getByRole('article').filter({ has: pending }).first();
    await confirmCard(page, article, /^Confirmar /u);
    await expect(pending).toHaveCount(before - 1);
    confirmed += 1;
  }
  return confirmed;
}

test.describe('MOD12 · Unidades móviles (live)', () => {
  test.skip(missingEnv.length > 0, `Faltan variables de entorno: ${missingEnv.join(', ')}`);

  test.beforeAll(async () => {
    api = await apiFactory.newContext();
    adminToken = await loginToken(ADMIN_EMAIL!, ADMIN_PASSWORD!);
    for (const profile of await ok('GET', '/access-control/profiles')) {
      profileIds.set(profile.name, profile.id);
    }
  });

  test.afterAll(async () => {
    for (const page of pages) await page.context().close();
    if (restoreAdmin) {
      await ok('PUT', `/access-control/users/${restoreAdmin.id}/profiles`, {
        profileIds: restoreAdmin.profileIds,
      });
    }
    await api?.dispose();
  });

  test('recorrido completo con una sesión por persona', async ({ browser }) => {
    test.setTimeout(600_000);
    const technician = 'Acceso estándar Técnico';
    const [warehouse, lead, aux, incoming, leadB, auxB, closer, outsider, newcomer] = [
      await createPersona('alm', 'Almacen', 'WAREHOUSE', 'Acceso estándar Compras y almacén'),
      await createPersona('res', 'Responsable', 'TECHNICIAN', technician),
      await createPersona('aux', 'Auxiliar', 'TECHNICIAN', technician),
      await createPersona('ent', 'Entrante', 'TECHNICIAN', technician),
      await createPersona('resb', 'Otraresp', 'TECHNICIAN', technician),
      await createPersona('auxb', 'Apoyo', 'TECHNICIAN', technician),
      await createPersona('adm', 'Cerrador', 'ADMIN', 'Administrador general'),
      await createPersona('apr', 'Aprobador', 'ADMIN', 'Administrador general'),
      await createPersona('nvo', 'Nuevo', 'TECHNICIAN', technician),
    ];

    const categories = await ok('GET', '/inventory/categories?search=CPE&limit=100');
    const categoryId = (categories.data ?? categories).find((c: Json) => c.code === 'CPE').id;
    const newItem = (name: string, trackingMode: 'SERIALIZED' | 'CONSUMABLE') =>
      ok('POST', '/inventory/items', {
        name,
        brand: 'QA',
        model: run.toUpperCase(),
        categoryId,
        category: 'CPE',
        itemKind: trackingMode === 'SERIALIZED' ? 'SERIALIZED' : 'STOCK',
        trackingMode,
        unitOfMeasure: 'UNIT',
        baseCost: 1000,
        minimumStock: 0,
        purchasable: true,
        inventoryControlled: true,
      });
    const cable = await newItem(`Conector ${run}`, 'CONSUMABLE');
    const onu = await newItem(`Equipo ${run}`, 'SERIALIZED');
    const truck = await newItem(`Camioneta ${run}`, 'SERIALIZED');
    const plate = `QA-${run.toUpperCase()}`;
    const serial = `SN-${run.toUpperCase()}`;
    const main = await ok('POST', '/inventory/locations', {
      code: `BOD-${run.toUpperCase()}`,
      name: `Bodega ${run}`,
      type: 'MAIN_WAREHOUSE',
    });
    const supplier = await ok('POST', '/purchasing/suppliers', {
      partyType: 'ORGANIZATION',
      documentType: 'NIT',
      documentNumber: `9${String(parseInt(randomBytes(4).toString('hex'), 16))
        .padStart(10, '0')
        .slice(-8)}`,
      displayName: `Proveedor ${run}`,
      legalName: `Proveedor ${run} S.A.S.`,
      paymentTermsDays: 0,
      currency: 'COP',
    });
    await ok('POST', '/inventory/counter-purchases', {
      partyRefId: supplier.partyRefId ?? supplier.id,
      invoiceNumber: `QA-${run}`,
      destinationLocationId: main.id,
      idempotencyKey: randomUUID(),
      lines: [
        { itemId: cable.id, quantityReceived: 200, unitCost: 1000 },
        { itemId: onu.id, quantityReceived: 1, unitCost: 1000, serialNumbers: [serial] },
        { itemId: truck.id, quantityReceived: 1, unitCost: 1000, serialNumbers: [plate] },
      ],
    });
    const assetId = async (itemId: string) => {
      const rows = await ok('GET', `/inventory/assets?itemId=${itemId}&limit=10`);
      const list = Array.isArray(rows) ? rows : (rows.data ?? []);
      expect(list).toHaveLength(1);
      return String(list[0].id);
    };
    const onuAsset = await assetId(onu.id);

    const nameA = `Cuadrilla A ${run}`;
    const nameB = `Cuadrilla B ${run}`;
    const office = await signIn(browser, warehouse);
    let unitA = '';
    let unitB = '';

    await test.step('1. crear la unidad en la pantalla, con vehículo y auxiliar', async () => {
      await office.goto('/dashboard/inventory?tab=mobile-units');
      await office.getByRole('button', { name: 'Crear unidad' }).click();
      await office.getByLabel('Nombre').fill(nameA);
      const vehicle = office.getByRole('combobox', { name: /Vehículo/u });
      await vehicle.click();
      await vehicle.fill(plate);
      await office
        .getByRole('option', { name: new RegExp(plate, 'u') })
        .first()
        .click();
      await chooseSelectOption(office, office.locator('main'), /Responsable/u, lead.name);
      await office.getByRole('checkbox', { name: new RegExp(aux.name, 'u') }).check();
      const [created] = await Promise.all([
        office.waitForResponse(
          (reply) =>
            new URL(reply.url()).pathname === '/api/v1/inventory/mobile-units' &&
            reply.request().method() === 'POST',
        ),
        office.getByRole('button', { name: 'Crear unidad' }).click(),
      ]);
      expect(created.status()).toBe(201);
      unitA = String((await body(created)).id);
      await expect(office.getByRole('heading', { name: nameA, level: 2 })).toBeVisible();
      await shot(office, '01-unidad-creada');
      unitB = String(
        (
          await ok(
            'POST',
            '/inventory/mobile-units',
            { name: nameB, leadUserId: leadB.id, assistantUserIds: [auxB.id] },
            warehouse.token,
          )
        ).id,
      );
    });

    const phoneLead = await signIn(browser, lead, PHONE);
    const phoneAux = await signIn(browser, aux, PHONE);

    await test.step('2. entregar con una Salida y confirmar desde «Mi unidad» a 390 px', async () => {
      await openUnit(office, unitA, nameA);
      await office.getByRole('button', { name: 'Entregar material' }).click();
      await expect(office).toHaveURL(/tab=issues/u);
      await expect(office.locator('main')).toContainText(nameA);
      await shot(office, '02-salida-preparada');
      const issue = await ok(
        'POST',
        '/inventory/issues',
        {
          type: 'TECHNICIAN_CUSTODY',
          sourceLocationId: main.id,
          destinationLocationId: unitA,
          idempotencyKey: randomUUID(),
          lines: [
            { itemId: cable.id, requestedQty: 100, lotId: await lotOf(main.id, cable.id) },
            {
              itemId: onu.id,
              requestedQty: 1,
              serializedAssetIds: [onuAsset],
              lotId: await lotOf(main.id, onu.id),
            },
          ],
        },
        warehouse.token,
      );
      await ok(
        'POST',
        `/inventory/issues/${issue.id}/dispatch`,
        { handoffMethod: 'IN_PERSON' },
        warehouse.token,
      );
      await expectStock(unitA, cable.id, 100, 'tras la entrega');
      await expectStock(main.id, cable.id, 100, 'bodega tras la entrega');

      await openMyUnit(phoneLead);
      await audit(phoneLead, '03-mi-unidad-pendientes');
      // Teclado: el segmento, el botón de confirmar y el diálogo se usan sin ratón.
      const first = phoneLead.getByRole('button', { name: 'Confirmar que la recibimos' }).first();
      await tabTo(phoneLead, first);
      await phoneLead.keyboard.press('Enter');
      const dialog = phoneLead.getByRole('alertdialog').or(phoneLead.getByRole('dialog'));
      await expect(dialog).toBeVisible();
      // El diálogo pone el foco inicial un frame después de mostrarse.
      await expect
        .poll(() => dialog.evaluate((node) => node.contains(document.activeElement)), {
          message: 'el foco entra al diálogo',
        })
        .toBe(true);
      await phoneLead.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(first).toBeFocused();
      await phoneLead.keyboard.press('Enter');
      const accept = dialog.getByRole('button', { name: /^Sí, / });
      await tabTo(phoneLead, accept, 6);
      await phoneLead.keyboard.press('Enter');
      await expect(phoneLead.getByText('Confirmación registrada.')).toBeVisible();
      await expect
        .poll(async () => (await focusedInfo(phoneLead))?.name ?? '', {
          message: 'el foco va al resultado',
        })
        .toContain('Confirmación registrada.');
      await confirmAll(phoneLead);
      await shot(phoneLead, '04-mi-unidad-confirmada');
    });

    await test.step('3. reportar y resolver una diferencia', async () => {
      await openMyUnit(phoneAux);
      const delivery = phoneAux
        .getByRole('article')
        .filter({ hasText: `Conector ${run}` })
        .first();
      await delivery.getByRole('button', { name: 'Reportar una diferencia' }).click();
      const dialog = phoneAux.getByRole('dialog', { name: 'Reportar una diferencia' });
      await chooseSelectOption(phoneAux, dialog, /¿Qué no coincide\?/u, 'Otra cosa');
      await chooseSelectOption(phoneAux, dialog, /¿Qué pasó\?/u, 'Falta o llegó menos');
      await dialog.getByLabel('Detalle (opcional)').fill('Prueba sintética de conteo');
      await dialog.getByRole('button', { name: 'Enviar reporte' }).click();
      await expect(phoneAux.getByText('Reporte enviado.')).toBeVisible();
      await shot(phoneAux, '05-mi-unidad-diferencia');
      await expectStock(unitA, cable.id, 100, 'el reporte no mueve existencias');

      await openUnit(office, unitA, nameA);
      await expect(office.getByText(/diferencia/iu).first()).toBeVisible();
      await shot(office, '06-unidad-con-diferencia');
      await office
        .getByRole('button', { name: /Resolver/u })
        .first()
        .click();
      const resolve = office.getByRole('dialog', { name: 'Resolver diferencia' });
      await resolve.getByRole('radio', { name: 'Se entregó lo que faltaba' }).check();
      await resolve.getByRole('button', { name: 'Marcar como resuelta' }).click();
      await expect(office.getByText(/Diferencia resuelta/u).first()).toBeVisible();
      expect(await confirmAll(phoneAux)).toBeGreaterThan(0);
      const unit = await ok('GET', `/inventory/mobile-units/${unitA}`, undefined, warehouse.token);
      expect(unit.pendingDeliveries, 'nada pendiente').toBe(0);
      expect(unit.deliveriesWithDifference).toBe(0);
    });

    const adminPage = await signIn(browser, { email: ADMIN_EMAIL!, password: ADMIN_PASSWORD! });
    const closerPage = await signIn(browser, closer);
    const phoneIncoming = await signIn(browser, incoming, PHONE);
    let handoverWriteOff = '';

    await test.step('4. relevo con faltante, confirmaciones y cambio de responsable', async () => {
      await openUnit(adminPage, unitA, nameA);
      await adminPage.getByRole('button', { name: 'Cambiar integrantes' }).click();
      await chooseSelectOption(adminPage, adminPage.locator('main'), /Responsable/u, incoming.name);
      await adminPage.getByRole('button', { name: 'Revisar lo que hay' }).click();
      await expect(
        adminPage.getByRole('heading', { name: `Revisar lo que hay en ${nameA}` }),
      ).toBeVisible();
      await audit(adminPage, '07-relevo-conteo');
      await adminPage.setViewportSize(PHONE);
      await audit(adminPage, '08-relevo-conteo-390');
      await adminPage.setViewportSize(DESKTOP);

      // Sin revisar todo no se piden confirmaciones y el foco va a lo pendiente.
      const ask = adminPage.getByRole('button', { name: 'Pedir confirmaciones' });
      // Con teclado: el anillo de foco solo se pinta si la persona venía del teclado.
      await ask.focus();
      await adminPage.keyboard.press('Enter');
      await expect(adminPage.getByText(/Falta revisar 3 cosas/u)).toBeVisible();
      const pendingFocus = await focusedInfo(adminPage);
      expect.soft(pendingFocus, 'foco en la primera línea sin revisar').not.toBeNull();
      expect.soft(pendingFocus?.ring, 'foco visible').toBe(true);

      const counted = adminPage.getByRole('textbox', { name: `Contado de Conector ${run}` });
      await counted.fill('95');
      // Cada equipo se marca con el teclado.
      const controls = adminPage.getByRole('radiogroup').or(adminPage.getByRole('group'));
      const groups = controls.filter({ has: adminPage.getByRole('radio', { name: 'Está' }) });
      const equipment = await groups.count();
      expect(equipment, 'vehículo y equipo, uno por uno').toBe(2);
      for (let index = 0; index < equipment; index += 1) {
        const present = groups.nth(index).getByRole('radio', { name: 'Está' });
        await expect(present).not.toBeChecked();
        await present.focus();
        await adminPage.keyboard.press('Space');
        await expect(present).toBeChecked();
      }
      await expect(adminPage.getByText('1 faltante')).toBeVisible();
      await shot(adminPage, '09-relevo-faltante');
      await tabTo(adminPage, ask);
      await adminPage.keyboard.press('Enter');
      await expect(
        adminPage.getByText('Se pidieron las confirmaciones.', { exact: false }),
      ).toBeVisible();
      await shot(adminPage, '10-relevo-confirmaciones');

      expect(await confirmAll(phoneLead), 'quien sale').toBe(1);
      expect(await confirmAll(phoneIncoming), 'quien entra').toBe(1);
      await expectStock(unitA, cable.id, 100, 'el relevo no mueve existencias');

      await openUnit(closerPage, unitA, nameA);
      await closerPage.getByRole('button', { name: 'Cambiar integrantes' }).click();
      await closerPage
        .getByRole('button', { name: `Cerrar sin su confirmación: ${aux.name}` })
        .click();
      const close = closerPage.getByRole('alertdialog').or(closerPage.getByRole('dialog'));
      await close.getByRole('textbox').fill('Prueba sintética sin respuesta');
      await close.getByRole('button', { name: 'Cerrar sin su confirmación' }).click();
      await expect(closerPage.getByText(/Quedó cerrado sin la confirmación/u)).toBeVisible();

      const unit = await ok('GET', `/inventory/mobile-units/${unitA}`);
      expect(unit.lead.userId).toBe(incoming.id);
      expect(unit.team.members.map((m: Json) => m.userId).sort()).toEqual(
        [incoming.id, aux.id].sort(),
      );
      expect(unit.handoverOpen).toBe(false);
      const pending = await ok('GET', '/inventory/write-offs?limit=100');
      const list: Json[] = Array.isArray(pending) ? pending : pending.data;
      const created = list.filter((w) => w.locationId === unitA && w.status === 'PENDING_APPROVAL');
      expect(created, 'una baja por el faltante').toHaveLength(1);
      expect(Number(created[0].quantity)).toBe(5);
      expect(created[0].reason).toBe('LOST');
      handoverWriteOff = String(created[0].id);
      const responders = JSON.stringify(created[0].responders);
      expect(responders).toContain(lead.id);
      expect(responders).toContain(aux.id);
      expect(responders, 'quien entra no responde por lo anterior').not.toContain(incoming.id);
    });

    await test.step('5. quien es parte no aprueba; una persona ajena sí', async () => {
      // Quien pidió la baja (abrió el relevo) no la aprueba (ADR-060).
      const own = await call('POST', `/inventory/write-offs/${handoverWriteOff}/approve`, {});
      expect(own.status, own.message).toBe(400);
      // Quien llevó el relevo la ve y la pantalla le dice que decide otra persona.
      await closerPage.goto('/dashboard/inventory?tab=writeoffs');
      const row = closerPage.getByTestId(`write-off-pending-row-${handoverWriteOff}`);
      await expect(row).toBeVisible();
      const [refused] = await Promise.all([
        closerPage.waitForResponse((reply) =>
          new URL(reply.url()).pathname.endsWith(`/write-offs/${handoverWriteOff}/approve`),
        ),
        row.getByRole('button', { name: 'Aprobar' }).click(),
      ]);
      expect(refused.status()).toBe(403);
      // Suave: el recorrido sigue aunque la pantalla muestre otro mensaje.
      await expect
        .soft(
          closerPage.getByText(
            'Respondías por lo perdido o llevaste el relevo que lo detectó. Debe decidirlo otra persona.',
          ),
        )
        .toBeVisible();
      await shot(closerPage, '11-baja-rechazada-a-parte');
      await expectStock(unitA, cable.id, 100, 'un rechazo no mueve existencias');
      await ok('POST', `/inventory/write-offs/${handoverWriteOff}/approve`, {}, outsider.token);
      await expectStock(unitA, cable.id, 95, 'baja del relevo aprobada');
    });

    const phoneSupport = await signIn(browser, auxB, PHONE);

    await test.step('6. apoyo de un técnico de otra unidad: inicio y cierre', async () => {
      await openUnit(office, unitA, nameA);
      await office.getByRole('button', { name: 'Pedir apoyo' }).click();
      await office.getByLabel('Regreso previsto').fill(bogotaToday());
      await office.getByRole('radio', { name: new RegExp(auxB.name, 'u') }).check();
      await office.getByRole('button', { name: 'Registrar apoyo' }).click();
      await expect(office.getByText('Apoyo registrado. Falta que confirmen.')).toBeVisible();
      await openMyUnit(phoneSupport);
      await expect(phoneSupport.getByText(`Empiezas a apoyar a ${nameA}`)).toBeVisible();
      await audit(phoneSupport, '12-mi-unidad-apoyo');
      expect(await confirmAll(phoneSupport), 'quien apoya').toBe(1);
      expect(await confirmAll(phoneIncoming), 'responsable que recibe').toBe(1);
      await phoneSupport
        .getByRole('radio', { name: 'Equipo' })
        .or(phoneSupport.getByRole('button', { name: 'Equipo' }))
        .first()
        .click();
      await expect(
        phoneSupport.getByText('Estás fuera temporalmente de tu cuadrilla.'),
      ).toBeVisible();
      await shot(phoneSupport, '13-mi-unidad-dos-unidades');

      await openUnit(office, unitA, nameA);
      await office.getByRole('button', { name: `Cerrar apoyo de ${auxB.name}` }).click();
      await office
        .getByRole('alertdialog')
        .or(office.getByRole('dialog'))
        .getByRole('button', { name: 'Pedir confirmaciones' })
        .click();
      await expect(office.getByText('Se pidieron las confirmaciones.')).toBeVisible();
      expect(await confirmAll(phoneSupport)).toBe(1);
      expect(await confirmAll(phoneIncoming)).toBe(1);
      const unit = await ok('GET', `/inventory/mobile-units/${unitA}`);
      expect(unit.team.supporters, 'apoyo cerrado').toEqual([]);
      const home = await ok('GET', `/inventory/mobile-units/${unitB}`);
      expect(home.team.members.find((m: Json) => m.userId === auxB.id)?.away ?? null).toBeNull();
    });

    let dayWriteOff = '';
    await test.step('7. baja con fecha de un día con relevo', async () => {
      const today = bogotaToday();
      const base = { locationId: unitA, itemId: cable.id, quantity: 1, reason: 'LOST' };
      const noDate = await call('POST', '/inventory/write-offs', {
        ...base,
        idempotencyKey: randomUUID(),
      });
      expect(noDate.status).toBe(400);
      expect(noDate.message).toContain('Indica la fecha en que ocurrió');
      const noSide = await call('POST', '/inventory/write-offs', {
        ...base,
        occurredOn: today,
        idempotencyKey: randomUUID(),
      });
      expect(noSide.status).toBe(400);
      expect(noSide.message).toContain('Ese día hubo un relevo');
      const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000)
        .toISOString()
        .slice(0, 10);
      const future = await call('POST', '/inventory/write-offs', {
        ...base,
        occurredOn: tomorrow,
        idempotencyKey: randomUUID(),
      });
      expect(future.status).toBe(400);
      const absent = await call('POST', '/inventory/write-offs', {
        ...base,
        occurredOn: '2020-01-01',
        idempotencyKey: randomUUID(),
      });
      expect(absent.status).toBe(400);
      expect(absent.message).toContain('Según el Kardex, eso no estaba en la unidad');

      await openBajaForm(office);
      await fillBaja(office, `Conector ${run}`, nameA, '1');
      await office.getByLabel('Fecha', { exact: false }).first().fill(today);
      const before = office.getByRole('radio', { name: /Los de antes del relevo/u });
      await expect(before).toBeVisible();
      await expect(before).not.toBeChecked();
      await expect(office.getByRole('button', { name: 'Solicitar baja' })).toBeDisabled();
      await before.check();
      await audit(office, '14-baja-con-fecha');
      const [response] = await Promise.all([
        office.waitForResponse(
          (reply) =>
            new URL(reply.url()).pathname === '/api/v1/inventory/write-offs' &&
            reply.request().method() === 'POST',
        ),
        office.getByRole('button', { name: 'Solicitar baja' }).click(),
      ]);
      expect(response.status()).toBe(201);
      dayWriteOff = String((await body(response)).id);
      const detail = await ok('GET', `/inventory/write-offs/${dayWriteOff}`);
      // Día con relevo: guarda los dos equipos y la elección; respondían los de antes.
      expect(detail.responders.side).toBe('BEFORE');
      const teamIds = (side: string) =>
        detail.responders.teams
          .find((team: Json) => team.side === side)
          .people.map((person: Json) => person.userId)
          .sort();
      expect(teamIds('BEFORE')).toEqual([lead.id, aux.id].sort());
      // El apoyo de ese día también respondía y consta como tal (R16).
      expect(teamIds('AFTER')).toEqual([incoming.id, aux.id, auxB.id].sort());
      const supporter = detail.responders.teams
        .find((team: Json) => team.side === 'AFTER')
        .people.find((person: Json) => person.userId === auxB.id);
      expect(supporter.role).toBe('SUPPORT');
      expect(supporter.startedThatDay).toBe(true);
      await shot(office, '15-baja-solicitada');
      // La fecha del hecho se lee en Bajas.
      await office.goto('/dashboard/inventory?tab=writeoffs');
      await expect(office.getByTestId(`write-off-pending-row-${dayWriteOff}`)).toContainText(
        `Hecho: ${today.split('-').reverse().join('/')}`,
      );
      await shot(office, '15b-baja-con-fecha-del-hecho');
      // Quienes respondían solo los ve quien gestiona unidades o ajusta existencias.
      for (const [token, visible] of [
        [warehouse.token, true],
        [lead.token, false],
      ] as const) {
        const seen = await ok('GET', `/inventory/write-offs/${dayWriteOff}`, undefined, token);
        expect('responders' in seen).toBe(visible);
        const list = await ok('GET', '/inventory/write-offs?limit=100', undefined, token);
        expect(JSON.stringify(list).includes('"responders"')).toBe(visible);
      }
    });

    await test.step('8. un integrante no decide, no ajusta ni cierra conteos de su unidad', async () => {
      // Los integrantes son Técnicos y no reciben ajuste; el caso real es quien cambia de categoría
      // sin salir de la unidad.
      await ok('PATCH', `/users/${aux.id}`, { role: 'ADMIN' });
      await ok('PUT', `/access-control/users/${aux.id}/profiles`, {
        profileIds: [profileIds.get('Administrador general')],
      });
      aux.token = await loginToken(aux.email, aux.password);

      const approval = await call(
        'POST',
        `/inventory/write-offs/${dayWriteOff}/approve`,
        {},
        aux.token,
      );
      expect(approval.status, approval.message).toBe(403);
      expect(approval.message).toContain('Debe decidirlo otra persona');
      await ok('POST', `/inventory/write-offs/${dayWriteOff}/approve`, {}, outsider.token);
      await expectStock(unitA, cable.id, 94, 'baja del día aprobada');

      const adjust = (delta: number, reason: string, token: string) =>
        call(
          'POST',
          '/inventory/adjustments',
          {
            itemId: cable.id,
            locationId: unitA,
            quantityDelta: delta,
            reason,
            idempotencyKey: randomUUID(),
          },
          token,
        );
      for (const delta of [1, -1]) {
        const refused = await adjust(delta, 'CORRECTION', aux.token);
        expect(refused.status, refused.message).toBe(403);
        expect(refused.message).toContain('Integras o apoyas esta unidad móvil');
      }
      const wrongReason = await adjust(-1, 'DAMAGE', outsider.token);
      expect(wrongReason.status, wrongReason.message).toBe(400);
      await expectStock(unitA, cable.id, 94, 'los ajustes rechazados no mueven');

      // Pantalla: en una unidad un descuento solo admite «Corrección».
      const count = await ok(
        'POST',
        '/inventory/counts',
        { locationId: unitA, categoryId },
        warehouse.token,
      );
      const detail = await ok('GET', `/inventory/counts/${count.id}`);
      const capture = (cableQty: number) =>
        ok(
          'PATCH',
          `/inventory/counts/${count.id}`,
          {
            lines: detail.lines.map((line: Json) => ({
              id: line.id,
              countedQty: line.itemId === cable.id ? cableQty : Number(line.expectedQty),
            })),
          },
          warehouse.token,
        );
      await capture(92);
      const byMember = await call('POST', `/inventory/counts/${count.id}/close`, {}, aux.token);
      expect(byMember.status, byMember.message).toBe(403);

      const short = await call('POST', `/inventory/counts/${count.id}/close`, {}, outsider.token);
      expect(short.status, short.message).toBe(409);
      expect(short.message).toContain('En esta unidad móvil falta');
      expect((await ok('GET', `/inventory/counts/${count.id}`)).status).not.toBe('CLOSED');
      await expectStock(unitA, cable.id, 94, 'el conteo no cierra ni mueve');

      await adminPage.goto('/dashboard/inventory?tab=counts');
      await expect(adminPage.locator('main')).toContainText(nameA);
      await shot(adminPage, '16-conteo-pendiente');

      const missing = await ok('POST', '/inventory/write-offs', {
        locationId: unitA,
        itemId: cable.id,
        quantity: 2,
        reason: 'LOST',
        occurredOn: bogotaToday(),
        side: 'AFTER',
        idempotencyKey: randomUUID(),
      });
      await ok('POST', `/inventory/write-offs/${missing.id}/approve`, {}, outsider.token);
      await ok('POST', `/inventory/counts/${count.id}/close`, {}, outsider.token);
      expect((await ok('GET', `/inventory/counts/${count.id}`)).status).toBe('CLOSED');
      await expectStock(unitA, cable.id, 92, 'conteo cerrado tras aprobar la baja');
    });

    let rejectedOrder: {
      consume: (input: Json) => Promise<void>;
      outcomes: () => Promise<string[]>;
    } | null = null;

    await test.step('9. un consumo rechazado se ve rechazado en la orden, con su motivo', async () => {
      const supervise = await ok('POST', '/access-control/profiles', {
        name: `Supervisa ${run}`,
        permissionKeys: ['operations.execution_orders.supervise'],
        purpose: 'Prueba sintética de supervisión en sede',
      });
      const adminId = String(
        JSON.parse(Buffer.from(adminToken.split('.')[1]!, 'base64url').toString()).sub,
      );
      const access = await ok('GET', `/access-control/users/${adminId}/effective-permissions`);
      restoreAdmin = {
        id: adminId,
        profileIds: access.profileSources.map((source: Json) => source.profileId),
      };
      await ok('PUT', `/access-control/users/${adminId}/profiles`, {
        profileIds: [...restoreAdmin.profileIds, supervise.id],
      });
      adminToken = await loginToken(ADMIN_EMAIL!, ADMIN_PASSWORD!);
      const site = await ok('POST', '/organization/sites', {
        name: `Base ${run}`,
        code: `BT-${run.toUpperCase()}`,
        siteType: 'TECH_BASE',
        latitude: 4.6486,
        longitude: -74.0651,
        contactName: 'Mesa sintética',
        contactPhone: '3000000000',
      });
      await ok('PUT', `/organization/sites/${site.id}/responsibilities`, {
        responsibilities: [{ userId: adminId, responsibility: 'FIELD_OPERATIONS' }],
      });
      // Un producto que se desactiva y una orden sin cliente, para los otros motivos.
      const retired = await newItem(`Retirado ${run}`, 'CONSUMABLE');
      // La edición parcial exige nombre y unidad además del estado.
      await ok('PATCH', `/inventory/items/${retired.id}`, {
        status: 'INACTIVE',
        name: retired.name,
        unitOfMeasure: 'UNIT',
      });
      incoming.token = await loginToken(incoming.email, incoming.password);

      const startOrder = async (subscriber: { subscriberId?: string }) => {
        const created = await ok('POST', '/tasks/execution-orders/dispatch', {
          originContext: 'MANUAL',
          workType: 'INSTALLATION',
          organizationSiteId: site.id,
          customerDisplayLabel: 'Cliente sintético',
          workSummary: 'Prueba sintética',
          ...subscriber,
        });
        const id = String(created.id ?? created.executionOrder?.id);
        const version = async () =>
          String((await ok('GET', `/tasks/execution-orders/${id}`)).version);
        const transition = async (path: string, body: unknown, token: string) => {
          const response = await api.post(`${API}/tasks/execution-orders/${id}${path}`, {
            headers: {
              Authorization: `Bearer ${token}`,
              'X-Tenant-Slug': TENANT_SLUG!,
              'Idempotency-Key': randomUUID(),
              'If-Match': await version(),
            },
            data: body,
          });
          expect(response.status(), `${path}: ${await response.text()}`).toBeLessThan(300);
        };
        await transition(
          '/assign',
          { assigneeType: 'TECHNICIAN', assigneeId: incoming.id },
          adminToken,
        );
        await transition('/start', { note: 'Inicio sintético' }, incoming.token);
        const consume = (input: Json) =>
          transition('/item-usage', { technicianCustodyId: incoming.id, ...input }, incoming.token);
        /** Motivo por producto, ya con el recibo de MOD12 proyectado en la orden. */
        const outcomes = async () => {
          const usage = await ok(
            'GET',
            `/tasks/execution-orders/${id}/item-usage`,
            undefined,
            incoming.token,
          );
          const list: Json[] = Array.isArray(usage) ? usage : (usage.data ?? usage.items);
          return list
            .map((row) => `${row.itemId} ${row.movementStatus} ${row.rejectionReasonCode}`)
            .sort();
        };
        return { id, consume, outcomes };
      };
      const rejected = (itemId: string, reason: string) => `${itemId} REJECTED ${reason}`;

      const order = await startOrder({ subscriberId: randomUUID() });
      rejectedOrder = order;
      const orderId = order.id;
      await order.consume({
        itemId: cable.id,
        quantity: 500,
        action: 'CONSUME',
        finalDisposition: 'INTERNAL_CONSUMPTION',
      });
      await order.consume({
        itemId: onu.id,
        quantity: 1,
        serialNumber: `SN-AJENO-${run.toUpperCase()}`,
        action: 'INSTALL',
        finalDisposition: 'INSTALLED_AT_CUSTOMER',
      });
      await order.consume({
        itemId: retired.id,
        quantity: 1,
        action: 'CONSUME',
        finalDisposition: 'INTERNAL_CONSUMPTION',
      });
      await expect
        .poll(order.outcomes, { timeout: 90_000, intervals: [2_000] })
        .toEqual(
          [
            rejected(cable.id, 'CUSTODY_INSUFFICIENT'),
            rejected(onu.id, 'SERIAL_NOT_IN_CUSTODY'),
            rejected(retired.id, 'ITEM_INACTIVE'),
          ].sort(),
        );
      const withoutClient = await startOrder({});
      await withoutClient.consume({
        itemId: onu.id,
        quantity: 1,
        serialNumber: serial,
        action: 'INSTALL',
        finalDisposition: 'INSTALLED_AT_CUSTOMER',
      });
      await expect
        .poll(withoutClient.outcomes, { timeout: 90_000, intervals: [2_000] })
        .toEqual([rejected(onu.id, 'SUBSCRIBER_REQUIRED')]);
      await expectStock(unitA, cable.id, 92, 'un consumo rechazado no mueve');

      const screens = [
        [
          orderId,
          '17-consumo-rechazado',
          [
            'No pudimos usar lo registrado',
            'El equipo que registraste no figura en tu inventario asignado.',
            'El producto seleccionado ya no está disponible',
          ],
        ],
        [
          withoutClient.id,
          '17b-consumo-sin-cliente',
          ['La orden no indica el cliente o la sede donde se instalará el equipo.'],
        ],
      ] as const;
      for (const [id, name, reasons] of screens) {
        await phoneIncoming.goto(`/dashboard/operations/execution-orders?executionOrderId=${id}`);
        await expect(phoneIncoming.getByRole('main')).toBeVisible();
        const first = phoneIncoming.getByText(reasons[0], { exact: false }).first();
        // La fila del requisito puede venir plegada: se abre antes de juzgar que no se ve.
        await expect(phoneIncoming.getByRole('dialog')).toBeVisible();
        const rows = phoneIncoming.locator('main button[aria-expanded="false"]');
        for (let index = await rows.count(); index > 0 && !(await first.isVisible()); index -= 1) {
          await rows
            .first()
            .click()
            .catch(() => undefined);
        }
        await expect
          .soft(phoneIncoming.getByText('Rechazado', { exact: true }))
          .toHaveCount(reasons.length);
        for (const text of reasons) {
          await expect.soft(phoneIncoming.getByText(text, { exact: false }).first()).toBeVisible();
        }
        await first.scrollIntoViewIfNeeded().catch(() => undefined);
        // Sin fullPage: la orden se abre en un panel con su propio desplazamiento.
        await phoneIncoming.screenshot({ path: test.info().outputPath(`${name}.png`) });
      }
    });

    await test.step('9b. con la entrega sin confirmar, el material ya se puede usar (R4)', async () => {
      await ok(
        'POST',
        '/inventory/transfers',
        {
          itemId: cable.id,
          sourceLocationId: main.id,
          destinationLocationId: unitA,
          quantity: 2,
          handoffReference: `ACTA-${run}-R4`,
          idempotencyKey: randomUUID(),
        },
        warehouse.token,
      );
      const pendingBefore = async () =>
        (await ok('GET', `/inventory/mobile-units/${unitA}`)).pendingDeliveries;
      expect(await pendingBefore(), 'la entrega queda pendiente').toBeGreaterThan(0);
      await rejectedOrder!.consume({
        itemId: cable.id,
        quantity: 2,
        action: 'CONSUME',
        finalDisposition: 'INTERNAL_CONSUMPTION',
      });
      await expect
        .poll(rejectedOrder!.outcomes, { timeout: 90_000, intervals: [2_000] })
        .toContain(`${cable.id} CONFIRMED null`);
      await expectStock(unitA, cable.id, 92, 'consumo con la entrega pendiente');
      expect(await pendingBefore(), 'consumir no confirma por nadie').toBeGreaterThan(0);
    });

    await test.step('10. quien integra la unidad no saca nada; nadie consume desde ella', async () => {
      const line = () => ({ itemId: cable.id, quantity: 1, idempotencyKey: randomUUID() });
      const movements = [
        ['/inventory/movements/sale', () => ({ locationId: unitA, commercialRefId: `VEN-${run}` })],
        [
          '/inventory/transfers',
          () => ({
            sourceLocationId: unitA,
            destinationLocationId: main.id,
            handoffReference: `ACTA-${run}`,
          }),
        ],
        ['/inventory/returns', () => ({ sourceLocationId: unitA, destinationLocationId: main.id })],
      ] as const;
      for (const [path, extra] of movements) {
        const refused = await call('POST', path, { ...line(), ...extra() }, aux.token);
        expect.soft(refused.status, `${path}: ${refused.message}`).toBe(403);
        expect.soft(refused.message).toContain('Integras o apoyas esta unidad móvil');
      }
      await expectStock(unitA, cable.id, 92, 'las salidas de un integrante no mueven');

      for (const type of ['SALE_DISPATCH', 'INTERNAL_CONSUMPTION'] as const) {
        const issue = await call(
          'POST',
          '/inventory/issues',
          {
            type,
            sourceLocationId: unitA,
            ...(type === 'SALE_DISPATCH'
              ? { commercialRefId: `VEN-${run}` }
              : { costCenter: 'QA', reason: 'Prueba' }),
            idempotencyKey: randomUUID(),
            lines: [{ itemId: cable.id, requestedQty: 1, lotId: await lotOf(unitA, cable.id) }],
          },
          aux.token,
        );
        const dispatched =
          issue.status < 300
            ? await call(
                'POST',
                `/inventory/issues/${issue.data.id}/dispatch`,
                { handoffMethod: 'IN_PERSON' },
                aux.token,
              )
            : issue;
        expect
          .soft(dispatched.status, `salida ${type}: ${dispatched.message}`)
          .toBeGreaterThanOrEqual(400);
        expect.soft(dispatched.status, `salida ${type}`).toBeLessThan(500);
      }
      await expectStock(unitA, cable.id, 92, 'las salidas por documento tampoco mueven');

      // Consumo interno: nadie, ni siquiera una persona ajena. El material vuelve antes a bodega.
      const consumption = await call(
        'POST',
        '/inventory/movements/internal-consumption',
        { ...line(), locationId: unitA, costCenterRefId: 'QA', reason: 'Prueba' },
        outsider.token,
      );
      expect.soft(consumption.status, consumption.message).toBe(400);
      await expectStock(unitA, cable.id, 92, 'nadie consume desde la unidad');

      // «Recibir de vuelta» lo hace en la pantalla una persona ajena a la unidad.
      const outsiderPage = await signIn(browser, outsider);
      await openUnit(outsiderPage, unitA, nameA);
      await outsiderPage.getByRole('button', { name: 'Recibir de vuelta' }).click();
      const transfer = outsiderPage.getByRole('dialog', { name: /Trasladar existencias/u });
      await chooseSelectOption(
        outsiderPage,
        transfer,
        /Producto/u,
        new RegExp(`Conector ${run}`, 'u'),
      );
      await transfer.getByRole('spinbutton', { name: /Cantidad/u }).fill('1');
      const destination = transfer.getByRole('combobox', { name: /Destino/u });
      if (!(await destination.textContent())?.includes(main.name)) {
        await chooseSelectOption(outsiderPage, transfer, /Destino/u, new RegExp(main.name, 'u'));
      }
      await transfer.getByRole('textbox', { name: /Acta o evidencia/u }).fill(`ACTA-${run}`);
      await shot(outsiderPage, '20-recibir-de-vuelta');
      const [received] = await Promise.all([
        outsiderPage.waitForResponse(
          (reply) =>
            new URL(reply.url()).pathname === '/api/v1/inventory/transfers' &&
            reply.request().method() === 'POST',
        ),
        transfer.getByRole('button', { name: 'Registrar traslado' }).click(),
      ]);
      expect(received.status()).toBe(201);
      await expect(outsiderPage.getByText(/Traslado registrado/u)).toBeVisible();
      await expectStock(unitA, cable.id, 91, 'traslado por una persona ajena');

      // La devolución la recibe bodega: no pide confirmación a los integrantes (R12).
      const pending = async () =>
        (await ok('GET', '/inventory/my-unit', undefined, incoming.token)).confirmations.length;
      const before = await pending();
      await ok(
        'POST',
        '/inventory/returns',
        { ...line(), sourceLocationId: unitA, destinationLocationId: main.id },
        outsider.token,
      );
      await expectStock(unitA, cable.id, 90, 'devolución por una persona ajena');
      expect(await pending()).toBe(before);
    });

    await test.step('11. quien entra y no confirma no queda como integrante', async () => {
      const unit = await ok('GET', `/inventory/mobile-units/${unitA}`);
      const memberIds: string[] = unit.team.members.map((member: Json) => member.userId);
      // Quien dejó de ser Técnico (paso 8) sigue hasta el relevo y en él sale (ADR-123).
      expect(memberIds).toContain(aux.id);
      const assistants = memberIds.filter((id) => id !== unit.lead.userId && id !== aux.id);
      await ok('POST', `/inventory/mobile-units/${unitA}/handovers`, {
        leadUserId: unit.lead.userId,
        assistantUserIds: [...assistants, newcomer.id],
        contentsVersion: unit.contentsVersion,
        assets: unit.contents
          .filter((line: Json) => line.serializedAssetId)
          .map((line: Json) => ({ serializedAssetId: line.serializedAssetId, present: true })),
        stock: unit.contents
          .filter((line: Json) => !line.serializedAssetId)
          .map((line: Json) => ({
            itemId: line.itemId,
            lotId: line.lotId,
            condition: line.condition,
            countedQuantity: Number(line.quantity),
          })),
      });

      await openUnit(closerPage, unitA, nameA);
      await closerPage.getByRole('button', { name: 'Cambiar integrantes' }).click();
      await closerPage
        .getByRole('button', { name: `Cerrar sin su confirmación: ${newcomer.name}` })
        .click();
      const close = closerPage.getByRole('alertdialog').or(closerPage.getByRole('dialog'));
      await expect(close).toContainText('No quedará como integrante de la unidad.');
      await audit(closerPage, '21-cierre-sin-quien-entra');
      await close.getByRole('textbox').fill('Prueba sintética sin respuesta');
      await close.getByRole('button', { name: 'Cerrar sin su confirmación' }).click();
      await expect(closerPage.getByText(/Quedó cerrado sin la confirmación/u)).toBeVisible();

      // Confirman el relevo quienes ya estaban; con eso se cierra.
      for (const person of [incoming, aux]) {
        const mine = await ok('GET', '/inventory/my-unit', undefined, person.token);
        // Solo el relevo: al cerrarse, las entregas sin confirmar de quien sale quedan cerradas.
        for (const item of mine.confirmations.filter(
          (c: Json) => c.subject === 'HANDOVER' && c.status === 'PENDING',
        )) {
          await ok(
            'POST',
            `/inventory/my-unit/confirmations/${item.id}/confirm`,
            item.version ? { version: item.version } : {},
            person.token,
          );
        }
      }
      const closed = await ok('GET', `/inventory/mobile-units/${unitA}`);
      expect(closed.handoverOpen).toBe(false);
      expect(closed.team.members.map((member: Json) => member.userId)).toEqual([incoming.id]);
      await expectStock(unitA, cable.id, 90, 'el relevo sin faltantes no mueve existencias');
    });
  });

  test('permisos con las plantillas estándar', async ({ browser }) => {
    test.setTimeout(240_000);
    const technician = await createPersona(
      'ptec',
      'Permisotec',
      'TECHNICIAN',
      'Acceso estándar Técnico',
    );
    const mate = await createPersona('pcom', 'Permisocom', 'TECHNICIAN', 'Acceso estándar Técnico');
    const contractor = await createPersona(
      'pcon',
      'Permisocon',
      'CONTRACTOR',
      'Acceso estándar Contratista',
    );
    const noc = await createPersona('pnoc', 'Permisonoc', 'NOC', 'Acceso estándar NOC');
    const warehouse = await createPersona(
      'palm',
      'Permisoalm',
      'WAREHOUSE',
      'Acceso estándar Compras y almacén',
    );
    const support = await createPersona('psop', 'Permisosop', 'SUPPORT', 'Acceso estándar Soporte');
    const auditor = await createPersona(
      'paud',
      'Permisoaud',
      'AUDITOR',
      'Acceso estándar Auditoría',
    );
    const own = await ok(
      'POST',
      '/inventory/mobile-units',
      { name: `Permisos ${run}`, leadUserId: technician.id, assistantUserIds: [mate.id] },
      warehouse.token,
    );
    const contract = await ok(
      'POST',
      '/inventory/mobile-units',
      { name: `Externa ${run}`, leadUserId: contractor.id },
      warehouse.token,
    );
    // R1: el contratista no lleva auxiliares ni recibe apoyo.
    const free = await createPersona('plib', 'Permisolib', 'TECHNICIAN', 'Acceso estándar Técnico');
    const crewed = await call(
      'POST',
      '/inventory/mobile-units',
      { name: `No ${run}`, leadUserId: contractor.id, assistantUserIds: [free.id] },
      warehouse.token,
    );
    expect(crewed.status, crewed.message).toBeGreaterThanOrEqual(400);
    const helped = await call(
      'POST',
      `/inventory/mobile-units/${contract.id}/supports`,
      { userId: free.id, expectedReturnOn: bogotaToday() },
      warehouse.token,
    );
    expect(helped.status, helped.message).toBeGreaterThanOrEqual(400);
    // R2: una sola unidad por persona.
    const twice = await call(
      'POST',
      '/inventory/mobile-units',
      { name: `Doble ${run}`, leadUserId: mate.id },
      warehouse.token,
    );
    expect(twice.status, twice.message).toBe(409);

    const manage = async (person: Persona) => [
      (await call('GET', '/inventory/mobile-units/people', undefined, person.token)).status,
      (
        await call(
          'POST',
          '/inventory/mobile-units',
          { name: `Sin permiso ${run}`, leadUserId: free.id },
          person.token,
        )
      ).status,
      (
        await call(
          'POST',
          `/inventory/mobile-units/${own.id}/supports`,
          { userId: free.id, expectedReturnOn: bogotaToday() },
          person.token,
        )
      ).status,
      (await call('POST', `/inventory/mobile-units/${own.id}/close`, {}, person.token)).status,
    ];
    for (const person of [technician, contractor, noc, support, auditor]) {
      expect(await manage(person), `gestión con ${person.name}`).toEqual([403, 403, 403, 403]);
    }

    // Técnico y NOC ven la unidad y su responsable; no integrantes ni historial.
    // ADR-123 D8 y spec §5: ven la unidad y su responsable, no los integrantes ni el historial.
    for (const person of [technician, noc, support, auditor]) {
      const seen = await ok('GET', `/inventory/mobile-units/${own.id}`, undefined, person.token);
      expect(seen.lead.userId).toBe(technician.id);
      expect(seen.team, 'sin integrantes').toBeUndefined();
      expect(seen.history).toBeUndefined();
      expect(seen.deliveries).toBeUndefined();
      expect(seen.absences).toBeUndefined();
      expect(seen.handovers).toBeUndefined();
      expect(JSON.stringify(seen)).not.toContain(mate.id);
      const list = await ok('GET', '/inventory/mobile-units?limit=100', undefined, person.token);
      expect(JSON.stringify(list)).not.toContain(mate.id);
    }
    expect(
      (await call('GET', `/inventory/mobile-units/${own.id}`, undefined, contractor.token)).status,
    ).toBe(403);
    for (const person of [technician, contractor]) {
      const mine = await ok('GET', '/inventory/my-unit', undefined, person.token);
      expect(mine.places).toHaveLength(1);
    }
    expect(
      (await ok('GET', '/inventory/my-unit', undefined, contractor.token)).places[0].unit.id,
    ).toBe(contract.id);
    for (const person of [noc, support, auditor, warehouse]) {
      expect((await call('GET', '/inventory/my-unit', undefined, person.token)).status).toBe(403);
    }

    const nocPage = await signIn(browser, noc);
    await nocPage.goto('/dashboard/my-unit');
    await expect(nocPage.getByRole('heading', { name: 'Mi unidad', level: 1 })).toHaveCount(0);
    await shot(nocPage, '18-noc-sin-mi-unidad');
    await openUnit(nocPage, own.id, `Permisos ${run}`);
    await expect(nocPage.getByRole('button', { name: 'Cambiar integrantes' })).toHaveCount(0);
    await expect(nocPage.getByText(mate.name)).toHaveCount(0);

    const contractorPage = await signIn(browser, contractor, PHONE);
    await openMyUnit(contractorPage);
    await expect(contractorPage.getByText(`Externa ${run}`).first()).toBeVisible();
    await shot(contractorPage, '19-contratista-mi-unidad');

    const technicianPage = await signIn(browser, technician);
    await openUnit(technicianPage, own.id, `Permisos ${run}`);
    await expect(technicianPage.getByRole('button', { name: 'Cambiar integrantes' })).toHaveCount(
      0,
    );
    await expect(technicianPage.getByText(mate.name)).toHaveCount(0);

    const officePage = await signIn(browser, warehouse);
    await openUnit(officePage, own.id, `Permisos ${run}`);
    await expect(officePage.getByRole('button', { name: 'Cambiar integrantes' })).toBeVisible();
    await expect(officePage.getByText(mate.name).first()).toBeVisible();
  });
});

async function openBajaForm(page: Page): Promise<void> {
  await page.goto('/dashboard/inventory?tab=writeoffs');
  await expect(page.getByRole('heading', { name: 'Solicitar baja' })).toBeVisible();
}

async function fillBaja(page: Page, item: string, unit: string, quantity: string): Promise<void> {
  const panel = page.locator('main');
  const pick = async (label: RegExp, value: string) => {
    const field = panel.getByRole('combobox', { name: label }).first();
    await field.click();
    await field.fill(value);
    await page
      .getByRole('option', { name: new RegExp(value, 'u') })
      .first()
      .click();
  };
  await pick(/^Producto/u, item);
  await pick(/^Ubicación/u, unit);
  await panel
    .getByRole('textbox', { name: /^Cantidad/u })
    .or(panel.getByRole('spinbutton', { name: /^Cantidad/u }))
    .first()
    .fill(quantity);
  await chooseSelectOption(page, panel, /^Motivo/u, 'Pérdida');
}
