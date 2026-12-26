/**
 * MOD12 Inventario con la pantalla, la API, el worker y la base reales (sin red simulada).
 *
 * Recorre compra con lotes y seriales, salida a técnico, instalación por orden de trabajo,
 * devolución en tránsito y en pruebas, traslados, ventas, bajas, rechazos y las cifras de Vista
 * general y Existencias. Después de cada paso compara saldos por lote, equipos, comodatos y Kardex.
 *
 * Solo para un entorno efímero (Compose E2E): lee la base con `docker exec` y crea datos sintéticos.
 * Ejecutar con `--config e2e/playwright.inventory-live.config.ts`. Variables:
 * INV_LIVE_PORTAL_URL, INV_LIVE_API_URL (con `/api/v1`), INV_LIVE_TENANT_SLUG,
 * INV_LIVE_ADMIN_EMAIL, INV_LIVE_ADMIN_PASSWORD e INV_LIVE_DB_CONTAINER (debe terminar en `_e2e`).
 * INV_LIVE_TENANT2_* e INV_LIVE_NEW_TENANT_* (esta última, una empresa recién creada y sin tocar).
 */
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type Request } from '@playwright/test';
import { chooseSelectOption } from './helpers/select-option';

const PORTAL = process.env.INV_LIVE_PORTAL_URL ?? '';
const API = process.env.INV_LIVE_API_URL ?? '';
const SLUG = process.env.INV_LIVE_TENANT_SLUG ?? '';
const ADMIN_EMAIL = process.env.INV_LIVE_ADMIN_EMAIL ?? '';
const ADMIN_PASSWORD = process.env.INV_LIVE_ADMIN_PASSWORD ?? '';
const DB_CONTAINER = process.env.INV_LIVE_DB_CONTAINER ?? '';

const missingEnv = Object.entries({
  INV_LIVE_PORTAL_URL: PORTAL,
  INV_LIVE_API_URL: API,
  INV_LIVE_TENANT_SLUG: SLUG,
  INV_LIVE_ADMIN_EMAIL: ADMIN_EMAIL,
  INV_LIVE_ADMIN_PASSWORD: ADMIN_PASSWORD,
  INV_LIVE_DB_CONTAINER: DB_CONTAINER,
})
  .filter(([, value]) => !value.trim())
  .map(([name]) => name);

type Dict = Record<string, any>;
interface Reply {
  status: number;
  code: string;
  message: string;
  data: any;
}
interface Account {
  id: string;
  email: string;
  password: string;
}

const run = randomBytes(3).toString('hex').toUpperCase();
const password = () => `Qv9!${randomBytes(14).toString('hex')}zA`;
const dayFromNow = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const tokens = new Map<string, { token: string; at: number }>();

/** Inquilino sobre el que actúan la API, la base y el ingreso; el paso de aislamiento lo cambia. */
let tenant = { slug: SLUG, email: ADMIN_EMAIL, password: ADMIN_PASSWORD };
const SECOND = {
  slug: process.env.INV_LIVE_TENANT2_SLUG ?? '',
  email: process.env.INV_LIVE_TENANT2_ADMIN_EMAIL ?? '',
  password: process.env.INV_LIVE_TENANT2_ADMIN_PASSWORD ?? '',
};

/** Recién dada de alta por el camino real y sin ningún dato: la usa la primera prueba. */
const NEW = {
  slug: process.env.INV_LIVE_NEW_TENANT_SLUG ?? '',
  email: process.env.INV_LIVE_NEW_TENANT_ADMIN_EMAIL ?? '',
  password: process.env.INV_LIVE_NEW_TENANT_ADMIN_PASSWORD ?? '',
};

async function asTenant<T>(next: typeof tenant, body: () => Promise<T>): Promise<T> {
  const previous = tenant;
  tenant = next;
  try {
    return await body();
  } finally {
    tenant = previous;
  }
}

async function raw(
  method: string,
  path: string,
  token: string | null,
  body?: unknown,
  extra: Record<string, string> = {},
): Promise<Reply> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      'x-tenant-slug': tenant.slug,
      'x-requested-with': 'XMLHttpRequest',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...extra,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const parsed = (await response.json().catch(() => ({}))) as Dict;
  return {
    status: response.status,
    code: String(parsed.code ?? ''),
    message: [parsed.message, JSON.stringify(parsed.errors ?? parsed.details)]
      .filter(Boolean)
      .join(' ')
      .slice(0, 400),
    data: parsed.data !== undefined && parsed.meta === undefined ? parsed.data : parsed,
  };
}

async function tokenFor(email: string, secret: string): Promise<string> {
  const cached = tokens.get(email);
  if (cached && Date.now() - cached.at < 8 * 60_000) return cached.token;
  let reply = await raw('POST', '/auth/login', null, { email, password: secret });
  expect(reply.status, `inicio de sesión ${reply.code}`).toBe(200);
  if (reply.data.passwordResetRequired) {
    throw new Error('La cuenta sintética exige cambiar la contraseña');
  }
  const token = String(reply.data.accessToken);
  tokens.set(email, { token, at: Date.now() });
  return token;
}

const admin = () => tokenFor(tenant.email, tenant.password);

async function ok(
  method: string,
  path: string,
  body?: unknown,
  token?: string,
  extra: Record<string, string> = {},
): Promise<any> {
  const reply = await raw(method, path, token ?? (await admin()), body, extra);
  expect(
    reply.status >= 200 && reply.status < 300,
    `${method} ${path}: HTTP ${reply.status} ${reply.code} ${reply.message}`,
  ).toBe(true);
  return reply.data;
}

function db(sql: string): string[][] {
  const out = execFileSync(
    'docker',
    [
      'exec',
      DB_CONTAINER,
      'psql',
      '-U',
      process.env.INV_LIVE_DB_USER ?? 'iwana',
      '-d',
      process.env.INV_LIVE_DB_NAME ?? 'dbiw',
      '-At',
      '-F',
      '|',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      `SET search_path TO "tenant_${tenant.slug.replaceAll('-', '_')}"; ${sql}`,
    ],
    { encoding: 'utf8' },
  );
  return out
    .split('\n')
    .filter((line) => line && line !== 'SET')
    .map((line) => line.split('|'));
}

/** Nombres cortos de la corrida para productos, ubicaciones y lotes. */
const itemIds = new Map<string, string>();
const locationIds = new Map<string, string>();
const serials = {
  s1: `SN-${run}-001`,
  s2: `SN-${run}-002`,
  x1: `SN-${run}-X01`,
};
const nameOf = (ids: Map<string, string>, id: string) =>
  [...ids].find(([, value]) => value === id)?.[0];
const inList = (ids: Map<string, string>) => [...ids.values()].map((id) => `'${id}'`).join(',');

/** Saldos por producto, ubicación y lote (solo los distintos de cero) de los datos de la corrida. */
function balances(): Record<string, number> {
  const rows = db(
    `SELECT b.item_id, b.location_id, COALESCE(l.lot_number, '-'), b.condition,
            b.quantity_on_hand, b.quantity_reserved, i.tracking_mode
       FROM stock_balances b
       JOIN inventory_items i ON i.id = b.item_id
       LEFT JOIN stock_lots l ON l.id = b.lot_id
      WHERE b.item_id IN (${inList(itemIds)}) AND (b.quantity_on_hand <> 0 OR b.quantity_reserved <> 0)`,
  );
  const result: Record<string, number> = {};
  for (const [item, location, lot, condition, onHand, reserved, tracking] of rows) {
    const suffix = tracking === 'CONSUMABLE' ? `:${lot!.replace(`-${run}`, '')}` : '';
    const state = condition === 'NEW' ? '' : `/${condition}`;
    const key = `${nameOf(itemIds, item!)}@${nameOf(locationIds, location!) ?? location}${suffix}${state}`;
    result[key] = (result[key] ?? 0) + Number(onHand);
    if (Number(reserved) !== 0) result[`${key}#reservado`] = Number(reserved);
  }
  for (const key of Object.keys(result)) if (result[key] === 0) delete result[key];
  return result;
}

function assets(): Record<string, string> {
  const rows = db(
    `SELECT serial_number, current_status, COALESCE(current_location_id::text, '-')
       FROM serialized_assets WHERE inventory_item_id IN (${inList(itemIds)})`,
  );
  return Object.fromEntries(
    rows.map(([serial, status, location]) => [
      serial!.replace(`SN-${run}-`, ''),
      `${status}@${location === '-' ? '-' : (nameOf(locationIds, location!) ?? location)}`,
    ]),
  );
}

function loans(): Record<string, string> {
  const rows = db(
    `SELECT a.serial_number, CASE WHEN l.removed_at IS NULL THEN 'abierto' ELSE 'cerrado' END
       FROM asset_loan_assignments l JOIN serialized_assets a ON a.id = l.serialized_asset_id
      WHERE a.inventory_item_id IN (${inList(itemIds)}) ORDER BY l.created_at`,
  );
  return Object.fromEntries(
    rows.map(([serial, state]) => [serial!.replace(`SN-${run}-`, ''), state!]),
  );
}

/** Saldo de un producto por ubicación y lote (`-` = sin lote). */
function lots(key: string): Record<string, number> {
  const rows = db(
    `SELECT b.location_id, COALESCE(l.lot_number, '-'), b.quantity_on_hand, b.quantity_reserved
       FROM stock_balances b LEFT JOIN stock_lots l ON l.id = b.lot_id
      WHERE b.item_id = '${itemIds.get(key)}' AND (b.quantity_on_hand <> 0 OR b.quantity_reserved <> 0)`,
  );
  const result: Record<string, number> = {};
  for (const [location, lot, onHand, reserved] of rows) {
    const name = `${nameOf(locationIds, location!) ?? location}:${lot!.replace(`-${run}`, '')}`;
    result[name] = (result[name] ?? 0) + Number(onHand);
    if (Number(reserved) !== 0) result[`${name}#reservado`] = Number(reserved);
  }
  return result;
}

const count = (from: string) => Number(db(`SELECT COUNT(*) FROM ${from}`)[0]![0]);

/**
 * Cifras de un producto calculadas desde la base con la regla de ADR-055 (enmiendas 1.1 y 1.2),
 * sin pasar por la API: no cuentan las ubicaciones no utilizables, lo dañado ni los equipos
 * «En pruebas» o «En reparación» de cada ubicación.
 */
function planning(itemId: string) {
  const rows = db(
    `SELECT l.id, l.type, SUM(b.quantity_on_hand), SUM(b.quantity_reserved),
            COALESCE(SUM(b.quantity_on_hand - b.quantity_reserved)
                       FILTER (WHERE b.condition <> 'DAMAGED'), 0),
            (SELECT COUNT(*) FROM serialized_assets a
              WHERE a.inventory_item_id = '${itemId}' AND a.current_location_id = l.id
                AND a.current_status IN ('IN_TESTING', 'IN_REPAIR'))
       FROM stock_balances b JOIN stock_locations l ON l.id = b.location_id
      WHERE b.item_id = '${itemId}'
      GROUP BY l.id, l.type
     HAVING SUM(b.quantity_on_hand) <> 0 OR SUM(b.quantity_reserved) <> 0`,
  );
  const unusable = ['CUSTOMER_SITE', 'QUARANTINE', 'REPAIR', 'SCRAP', 'INTERNAL_CONSUMPTION'];
  const total = { onHand: 0, reserved: 0, available: 0, unavailable: 0 };
  const locations: Record<string, typeof total> = {};
  for (const [id, type, onHand, reserved, usable, testing] of rows) {
    const available = unusable.includes(type!)
      ? 0
      : Number(usable) - Math.min(Number(testing), Math.max(Number(usable), 0));
    const entry = {
      onHand: Number(onHand),
      reserved: Number(reserved),
      available,
      unavailable: Number(onHand) - Number(reserved) - available,
    };
    locations[nameOf(locationIds, id!) ?? id!] = entry;
    for (const key of Object.keys(total) as Array<keyof typeof total>) total[key] += entry[key];
  }
  return { total, locations };
}

const figuresOf = (row: Dict | undefined) => ({
  onHand: Number(row?.onHand),
  reserved: Number(row?.reserved),
  available: Number(row?.available),
  unavailable: Number(row?.unavailable),
});

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
/** Movimientos, bajas y saldos: lo que no puede cambiar en un rechazo. */
const snapshot = () => ({
  movements: count('stock_movements'),
  writeOffs: count('inventory_write_offs'),
  balances: balances(),
  assets: assets(),
  loans: loans(),
});

const seenMovements = new Set<string>();
/** Movimientos de Kardex nuevos desde la llamada anterior: origen y líneas con signo. */
function newMovements(): string[] {
  const rows = db(
    `SELECT m.movement_number, m.origin, l.item_id, l.location_id, COALESCE(s.lot_number, '-'), l.quantity
       FROM stock_movements m
       JOIN stock_movement_lines l ON l.movement_id = m.id
       LEFT JOIN stock_lots s ON s.id = l.lot_id
      WHERE l.item_id IN (${inList(itemIds)})
      ORDER BY m.created_at, m.movement_number, l.quantity`,
  );
  const grouped = new Map<string, string[]>();
  for (const [number, origin, item, location, lot, quantity] of rows) {
    if (seenMovements.has(number!)) continue;
    const key = `${number} ${origin}`;
    const lotName = lot!.startsWith('L-') ? `:${lot!.replace(`-${run}`, '')}` : '';
    grouped.set(key, [
      ...(grouped.get(key) ?? []),
      `${nameOf(itemIds, item!)}@${nameOf(locationIds, location!) ?? location}${lotName} ${Number(quantity)}`,
    ]);
  }
  for (const key of grouped.keys()) seenMovements.add(key.split(' ')[0]!);
  return [...grouped].map(([key, lines]) => `${key} [${lines.join('; ')}]`);
}

const results: Array<{ step: string; ok: boolean; detail: string }> = [];
const log: string[] = [];
const note = (line: string) => {
  log.push(line);
  console.log(line);
};

/** Un paso que falla se anota y el recorrido sigue. */
async function step(name: string, body: () => Promise<void>, snapshot = true): Promise<void> {
  await test.step(name, async () => {
    note(`\n=== ${name}`);
    const before = test.info().errors.length;
    try {
      await body();
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      expect.soft(false, `${name}: ${text.slice(0, 600)}`).toBe(true);
    }
    const errors = test.info().errors.slice(before);
    results.push({
      step: name,
      ok: errors.length === 0,
      detail: errors
        .map((error) => (error.message ?? '').replace(/\u001b\[[0-9;]*m/g, '').slice(0, 700))
        .join(' || '),
    });
    if (snapshot) {
      note(`saldos ${JSON.stringify(balances())}`);
      note(`equipos ${JSON.stringify(assets())} comodatos ${JSON.stringify(loans())}`);
      for (const movement of newMovements()) note(`kardex ${movement}`);
    }
    note(`resultado ${errors.length === 0 ? 'OK' : 'FALLA'}`);
  });
}

async function createAccount(label: string, role: string, profileName: string): Promise<Account> {
  const account = { email: `${label}-${run.toLowerCase()}@example.invalid`, password: password() };
  const user = await ok(
    'POST',
    '/users',
    {
      email: account.email,
      role,
      password: account.password,
      firstName: 'Prueba',
      lastName: `${label} ${run}`,
      jobTitle: 'Cuenta sintética',
      mfaRequired: false,
      ...(role === 'TECHNICIAN' ? { isOperationalResource: true } : {}),
    },
    undefined,
    { 'idempotency-key': randomUUID() },
  );
  // Un administrador no puede modificar a otro: se activa solo con su primer ingreso.
  if (role !== 'ADMIN') {
    await ok('PATCH', `/users/${user.id}`, { status: 'ACTIVE' }, undefined, {
      'idempotency-key': randomUUID(),
    });
  }
  const profiles = await ok('GET', '/access-control/profiles');
  const list: Dict[] = Array.isArray(profiles) ? profiles : (profiles.data ?? []);
  const profile = list.find((entry) => entry.name === profileName);
  expect(profile, `perfil ${profileName}`).toBeTruthy();
  await ok('PUT', `/access-control/users/${user.id}/profiles`, { profileIds: [profile!.id] });

  const first = await raw('POST', '/auth/login', null, account);
  if (first.data?.passwordResetRequired) {
    const next = password();
    await ok(
      'POST',
      '/auth/change-password',
      { currentPassword: account.password, newPassword: next },
      first.data.accessToken,
    );
    account.password = next;
  }
  return { id: String(user.id), ...account };
}

async function signIn(page: Page, email: string, secret: string): Promise<void> {
  await page.goto(`${PORTAL}/auth/login`);
  const company = page.getByRole('textbox', { name: /^Empresa/ });
  if ((await company.count()) && (await company.isEditable())) await company.fill(tenant.slug);
  await page.getByRole('textbox', { name: /^Correo electrónico/ }).fill(email);
  await page.locator('input[type="password"]').fill(secret);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 30_000 });
}

/** Navega a Inventario y deja registro de las peticiones repetidas o que seguían en curso. */
async function section(page: Page, tab: string): Promise<void> {
  const pending = new Map<Request, number>();
  const sent = new Map<string, number>();
  const label = (request: Request) => {
    const url = new URL(request.url());
    return `${request.method()} ${url.pathname}${url.search}`;
  };
  const start = (request: Request) => {
    pending.set(request, Date.now());
    if (request.url().includes('/api/')) {
      sent.set(label(request), (sent.get(label(request)) ?? 0) + 1);
    }
  };
  const end = (request: Request) => void pending.delete(request);
  const repeated = () => [...sent].filter(([, times]) => times > 1);
  const began = Date.now();
  page.on('request', start);
  page.on('requestfinished', end);
  page.on('requestfailed', end);
  try {
    await page.goto(`${PORTAL}/dashboard/inventory${tab ? `?tab=${tab}` : ''}`);
    await page.waitForLoadState('networkidle');
    if (tab === 'issues') {
      note(
        `navegación a Salidas: ${Date.now() - began} ms, ${[...sent.values()].reduce((sum, n) => sum + n, 0)} peticiones a la API, repetidas ${JSON.stringify(repeated())}`,
      );
    }
  } catch (error) {
    note(
      `SIN REPOSO en «${tab}»: en curso ${JSON.stringify([...pending].map(([request, at]) => [label(request), Date.now() - at]))} repetidas ${JSON.stringify(repeated())}`,
    );
    throw error;
  } finally {
    page.off('request', start);
    page.off('requestfinished', end);
    page.off('requestfailed', end);
  }
}

/** Elige en un buscador (producto, ubicación o equipo): escribe y toma la opción que coincide. */
async function pick(page: Page, field: Locator, query: string): Promise<void> {
  await field.click();
  await field.fill(query);
  await page
    .getByRole('option', { name: new RegExp(query) })
    .first()
    .click();
}

/** La API procesa el envío pero la pantalla pierde la respuesta: queda listo para reintentar. */
async function loseNextReply(page: Page, path: string) {
  let captured: Request | null = null;
  let lostData: Dict = {};
  await page.route(
    (url) => url.pathname === `/api/v1${path}`,
    async (route) => {
      if (route.request().method() !== 'POST' || captured) return route.fallback();
      captured = route.request();
      const response = await route.fetch();
      const body = (await response.json().catch(() => ({}))) as Dict;
      lostData = body.data ?? body;
      note(`respuesta perdida a propósito tras HTTP ${response.status()} en ${path}`);
      await route.abort('failed');
    },
  );
  return { sent: () => captured, data: () => lostData };
}

async function submit(page: Page, button: Locator, path: string) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (reply) =>
        new URL(reply.url()).pathname === `/api/v1${path}` && reply.request().method() === 'POST',
    ),
    button.click(),
  ]);
  const body = (await response.json().catch(() => ({}))) as Dict;
  const data = body.data ?? body;
  const reference = data.movement?.movementNumber ?? data.id ?? '';
  note(
    `pantalla POST ${path} -> HTTP ${response.status()} ${reference}${data.created !== undefined ? ` created=${data.created}` : ''}${body.code ? ` ${body.code}` : ''}`,
  );
  return { status: response.status(), data, sent: response.request().postDataJSON() as Dict };
}

/** La categoría «CPE» que toda empresa trae (migración 245): no se crea a mano. */
async function installationCategory(): Promise<{ id: string }> {
  const found = await ok('GET', '/inventory/categories?search=CPE&limit=100');
  const matches = (found.data as Dict[]).filter((entry) => entry.code === 'CPE');
  expect(matches, 'categoría «CPE» de la empresa').toMatchObject([{ status: 'ACTIVE' }]);
  return { id: String(matches[0]!.id) };
}

/** Todos los días abierto: la visita de instalación debe caer dentro del horario. */
async function openBusinessHours(): Promise<void> {
  await ok('PUT', '/organization/business-hours/company', {
    businessHours: [
      'MONDAY',
      'TUESDAY',
      'WEDNESDAY',
      'THURSDAY',
      'FRIDAY',
      'SATURDAY',
      'SUNDAY',
    ].map((weekday) => ({ weekday, isOpen: true, opensAt: '00:00', closesAt: '23:59' })),
  });
}

/** Visita y orden de instalación para un cliente nuevo, asignada al técnico. */
async function newInstallOrder(technicianId: string, daysAhead: number) {
  const subscriberId = randomUUID();
  // Un día distinto por orden, a media mañana en Colombia: desde «ahora» una visita podía
  // cruzar la medianoche y quedar fuera del horario operativo.
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + daysAhead);
  start.setUTCHours(15, 0, 0, 0);
  const event = await ok('POST', '/wfm/events', {
    type: 'INSTALLATION',
    title: `Instalación sintética ${run}`,
    description: 'Orden generada por la prueba de inventario',
    scheduledStartAt: start.toISOString(),
    scheduledEndAt: new Date(start.getTime() + 3_600_000).toISOString(),
    assignedUserId: technicianId,
    address: 'Dirección sintética 1',
    municipality: 'Bogotá',
    sector: 'Centro',
    subscriberId,
    workOrder: {
      type: 'INSTALLATION',
      priority: 'NORMAL',
      sourceContext: 'MANUAL',
      summary: 'Instalación sintética',
    },
  });
  if (event.status === 'DRAFT') {
    await ok('PATCH', `/wfm/events/${event.id}/status`, { status: 'SCHEDULED' });
  }
  const orderId =
    event.executionOrderId ?? (await ok('GET', `/wfm/events/${event.id}`)).executionOrderId;
  expect(orderId, 'orden de ejecución').toBeTruthy();
  return { orderId: String(orderId), subscriberId };
}

/** Salida de un equipo serializado y su despacho, por pantalla. */
async function issueAndDispatch(
  page: Page,
  source: string,
  destination: string,
  itemName: string,
  serial: string,
): Promise<void> {
  await section(page, 'issues');
  await page.getByRole('button', { name: 'Crear salida' }).first().click();
  await pick(page, page.locator('#issue-source'), source);
  await pick(page, page.locator('#issue-destination'), destination);
  await page.locator('#issue-catalog-search').fill(itemName);
  await page
    .getByRole('button', { name: new RegExp(itemName) })
    .first()
    .click();
  const peek = page.getByRole('dialog').last();
  await pick(page, peek.getByRole('combobox', { name: /Seriales/ }), serial);
  await page.keyboard.press('Escape');
  await peek.getByRole('button', { name: 'Agregar al borrador' }).click();
  const issue = await submit(
    page,
    page.getByRole('button', { name: 'Crear salida' }).last(),
    '/inventory/issues',
  );
  expect(issue.status).toBeLessThan(300);
  await section(page, 'issues');
  await page
    .getByRole('row')
    .filter({ hasText: new RegExp(String(issue.data.id).slice(0, 8), 'i') })
    .getByRole('button', { name: 'Despachar' })
    .click();
  const dispatched = await submit(
    page,
    page.getByRole('button', { name: 'Confirmar despacho' }),
    `/inventory/issues/${issue.data.id}/dispatch`,
  );
  expect.soft(dispatched.status).toBeLessThan(300);
}

test.describe('MOD12 Inventario contra la API real', () => {
  test.skip(missingEnv.length > 0, `Falta el entorno efímero: ${missingEnv.join(', ')}`);

  test('empresa recién creada: registra el equipo instalado sin crear nada a mano', async ({
    page,
    browser,
  }) => {
    test.setTimeout(900_000);
    expect(DB_CONTAINER, 'solo se admite la base del entorno E2E').toMatch(/_e2e$/);
    expect(NEW.slug, 'falta la empresa recién creada (INV_LIVE_NEW_TENANT_*)').toBeTruthy();
    page.setDefaultTimeout(20_000);

    await asTenant(NEW, async () => {
      const emptyTitle = 'No hay productos activos en la categoría «Equipos de cliente».';
      const errorTitle = 'No pudimos cargar los equipos y materiales de tu custodia.';
      const actionName = /^Registrar equipos instalados en el sitio del cliente/;
      const regionName = 'Registrar equipos instalados en el sitio del cliente';
      const categories = () =>
        db(
          `SELECT id, code, name, status, code_prefix FROM inventory_categories ORDER BY created_at`,
        );
      const counts = () =>
        ['inventory_items', 'stock_locations', 'serialized_assets'].map((table) =>
          Number(db(`SELECT count(*) FROM ${table}`)[0]![0]),
        );
      let categoryId = '';
      let technician: Account;
      let order = { orderId: '', subscriberId: '' };

      await step(
        '1a. Empresa nueva: una sola categoría «CPE», activa, visible y con el código fijo',
        async () => {
          const rows = categories();
          note(`categorías al nacer: ${JSON.stringify(rows.map((row) => row.slice(1)))}`);
          note(`productos, ubicaciones y equipos al nacer: ${counts().join(', ')}`);
          expect(rows.map((row) => row.slice(1))).toEqual([
            ['CPE', 'Equipos de cliente', 'ACTIVE', 'CPE'],
          ]);
          expect.soft(counts()).toEqual([0, 0, 0]);
          categoryId = rows[0]![0]!;

          await signIn(page, tenant.email, tenant.password);
          await section(page, 'catalog');
          await page.getByRole('tab', { name: 'Categorías' }).click();
          const table = page.getByRole('table', { name: 'Categorías del catálogo' });
          await expect(table.locator('tbody tr')).toHaveCount(1);
          await expect.soft(table.locator('tbody tr')).toContainText('Equipos de cliente');
          await page.screenshot({ path: test.info().outputPath('categorias-empresa-nueva.png') });

          await page.getByRole('button', { name: 'Editar categoría Equipos de cliente' }).click();
          const drawer = page.getByRole('dialog').last();
          const codeField = drawer.getByRole('textbox', { name: 'Código', exact: true });
          await expect.soft(codeField).toHaveValue('CPE');
          await expect.soft(codeField).toBeDisabled();
          await expect
            .soft(drawer)
            .toContainText(
              'Las órdenes de instalación usan esta categoría, por eso su código no se puede cambiar.',
            );
          const nameField = drawer.getByRole('textbox', { name: /^Nombre/ });
          await expect.soft(nameField).toBeEditable();
          await page.screenshot({ path: test.info().outputPath('categoria-codigo-fijo.png') });
          const renamed = `Equipos en casa ${run}`;
          await nameField.fill(renamed);
          const [saved] = await Promise.all([
            page.waitForResponse(
              (reply) =>
                new URL(reply.url()).pathname === `/api/v1/inventory/categories/${categoryId}` &&
                reply.request().method() === 'PATCH',
            ),
            drawer.getByRole('button', { name: 'Guardar cambios' }).click(),
          ]);
          note(`pantalla PATCH categoría -> HTTP ${saved.status()}`);
          expect.soft(saved.status()).toBe(200);
          await expect.soft(table.locator('tbody tr')).toContainText(renamed);
          expect.soft(categories()[0]!.slice(1, 4)).toEqual(['CPE', renamed, 'ACTIVE']);

          const path = `/inventory/categories/${categoryId}`;
          for (const body of [{ code: 'OTRO' }, { code: 'EQP2', name: 'No debe guardarse' }]) {
            const reply = await raw('PATCH', path, await admin(), body);
            note(`API PATCH ${JSON.stringify(body)}: HTTP ${reply.status} ${reply.message}`);
            expect.soft(reply.status).toBe(409);
            expect.soft(categories()[0]!.slice(1, 3)).toEqual(['CPE', renamed]);
          }
          for (const body of [{ code: 'cpe' }, { code: 'CPE' }, { code: '' }]) {
            const reply = await raw('PATCH', path, await admin(), body);
            note(`API PATCH ${JSON.stringify(body)}: HTTP ${reply.status} ${reply.message}`);
            expect.soft(categories()[0]![1], `código tras ${JSON.stringify(body)}`).toBe('CPE');
          }
          const off = await raw('PATCH', path, await admin(), { status: 'INACTIVE' });
          note(`API PATCH estado inactivo: HTTP ${off.status} -> ${categories()[0]![3]}`);
          await ok('PATCH', path, { status: 'ACTIVE' });
        },
        false,
      );

      await step(
        '1b. Antes de crear productos: vacío explicado, carga, error y «Reintentar»',
        async () => {
          technician = await createAccount(
            'nuevo-tecnico',
            'TECHNICIAN',
            'Acceso estándar Técnico',
          );
          await openBusinessHours();
          order = await newInstallOrder(technician.id, 1);
          expect.soft(counts()).toEqual([0, 0, 0]);

          for (const [device, viewport] of [
            ['390', { width: 390, height: 844 }],
            ['escritorio', { width: 1440, height: 900 }],
          ] as const) {
            const context = await browser.newContext({ viewport });
            const screen = await context.newPage();
            screen.setDefaultTimeout(20_000);
            try {
              await signIn(screen, technician.email, technician.password);
              await screen.goto(`${PORTAL}/dashboard/operations?executionOrderId=${order.orderId}`);
              const start = screen.getByRole('button', { name: 'Iniciar ejecución' });
              const material = screen.getByRole('button', { name: actionName });
              await expect(start.or(material).first()).toBeVisible();
              if (await start.isVisible()) await start.click();
              const region = screen.getByRole('region', { name: regionName });
              const heading = region.getByRole('heading', { name: regionName });
              const reopen = async () => {
                await region.getByRole('button', { name: 'Cancelar' }).click();
                await material.click();
              };
              const explained = async (moment: string) => {
                await expect.soft(region, `${device} ${moment}`).toContainText(emptyTitle);
                await expect
                  .soft(region)
                  .toContainText('Pide a inventario o a supervisión que los registre');
                const text = (await region.innerText()).replace(/\s+/g, ' ');
                note(`técnico ${device} ${moment}: ${text}`);
                expect
                  .soft(text, 'sin códigos internos')
                  .not.toMatch(/\bCPE\b|MATERIAL|_|[0-9a-f]{8}-[0-9a-f]{4}-/);
                await expect.soft(region.getByRole('radio')).toHaveCount(0);
              };

              // Carga: la respuesta del catálogo se retiene hasta haber visto el aviso.
              let release = () => {};
              const held = new Promise<void>((resolve) => (release = resolve));
              const catalog = (url: URL) => url.pathname === '/api/v1/inventory/items';
              await screen.route(catalog, async (route) => {
                await held;
                await route.fallback();
              });
              await material.click();
              await expect
                .soft(region, `${device}: carga`)
                .toContainText('Cargando equipos y materiales de tu custodia…');
              release();
              await explained('vacío');
              await screen.unroute(catalog);
              const box = await screen.evaluate(() => document.documentElement.scrollWidth);
              expect
                .soft(box, `${device}: sin desplazamiento lateral`)
                .toBeLessThanOrEqual(viewport.width);
              await region.scrollIntoViewIfNeeded();
              await screen.screenshot({
                path: test.info().outputPath(`tecnico-vacio-${device}.png`),
              });

              for (const [what, matcher] of [
                ['catálogo', catalog],
                ['categorías', (url: URL) => url.pathname === '/api/v1/inventory/categories'],
                ['custodia', (url: URL) => url.pathname.startsWith('/api/v1/inventory/custody')],
              ] as const) {
                let cut = 0;
                await screen.route(matcher, async (route) => {
                  cut += 1;
                  await route.abort('failed');
                });
                await reopen();
                await expect.soft(region, `${device} ${what} cortado`).toContainText(errorTitle);
                const retry = region.getByRole('button', { name: 'Reintentar' });
                await expect.soft(retry).toBeVisible();
                await expect.soft(region, 'no dice que está vacío').not.toContainText(emptyTitle);
                note(
                  `técnico ${device}: ${what} cortado ${cut} veces -> ${(await region.innerText()).replace(/\s+/g, ' ')}`,
                );
                if (what === 'catálogo') {
                  await region.scrollIntoViewIfNeeded();
                  await screen.screenshot({
                    path: test.info().outputPath(`tecnico-error-${device}.png`),
                  });
                }
                expect.soft(cut, `${what}: se cortó algo`).toBeGreaterThan(0);
                await screen.unroute(matcher);
                await retry.click();
                await explained(`tras «Reintentar» (${what})`);
                await expect.soft(heading, 'foco tras «Reintentar»').toBeFocused();
              }
            } finally {
              await context.close();
            }
          }
          note(
            `nombre de la categoría mientras el técnico lee «Equipos de cliente»: ${categories()[0]![2]}`,
          );
          await ok('PATCH', `/inventory/categories/${categoryId}`, { name: 'Equipos de cliente' });
        },
        false,
      );

      await step(
        '1c. Producto con serial por pantalla: recibir, entregar al técnico y registrar',
        async () => {
          const productName = `ONT ${run}`;
          const serial = `SN-${run}-NEW`;
          await section(page, 'catalog');
          await page.getByRole('tab', { name: 'Productos' }).click();
          await page.getByRole('button', { name: 'Nuevo producto' }).first().click();
          const dialog = page.getByRole('dialog', { name: 'Nuevo producto' });
          await dialog.getByRole('textbox', { name: 'Nombre' }).fill(productName);
          await chooseSelectOption(page, dialog, 'Categoría', 'Equipos de cliente');
          await chooseSelectOption(page, dialog, 'Tipo de producto', 'Con serial');
          await chooseSelectOption(page, dialog, 'Control de material', 'Con serial');
          await dialog.getByRole('textbox', { name: 'Marca' }).fill('Sintética');
          await dialog.getByRole('textbox', { name: 'Modelo' }).fill('NEW');
          const created = await submit(
            page,
            dialog.getByRole('button', { name: 'Crear producto' }),
            '/inventory/items',
          );
          expect(created.status).toBeLessThan(300);
          const itemId = String(created.data.id);
          expect
            .soft(
              db(`SELECT category_id, tracking_mode FROM inventory_items WHERE id = '${itemId}'`),
            )
            .toEqual([[categoryId, 'SERIALIZED']]);

          // Proveedor, ubicaciones y orden de compra: por API.
          const supplier = await ok('POST', '/purchasing/suppliers', {
            partyType: 'ORGANIZATION',
            documentType: 'NIT',
            documentNumber: `902${Date.now().toString().slice(-7)}`,
            displayName: `Proveedor N ${run}`,
            legalName: `Proveedor N ${run}`,
            paymentTermsDays: 0,
            currency: 'COP',
          });
          const supplierRef = supplier.partyId ?? supplier.partyRefId ?? supplier.id;
          for (const [key, type, responsible] of [
            ['NB1', 'MAIN_WAREHOUSE', null],
            ['NTEC', 'MOBILE_TECHNICIAN', technician.id],
          ] as const) {
            await ok('POST', '/inventory/locations', {
              code: `${key}-${run}`,
              name: `${key} ${run}`,
              type,
              ...(responsible ? { responsibleRefId: responsible } : {}),
            });
          }
          const title = `Compra empresa nueva ${run}`;
          const request = await ok('POST', '/purchasing/requests', {
            title,
            requestType: 'PROJECT',
            requestingArea: 'Pruebas',
            justification: 'Compra sintética de la empresa nueva',
            lines: [
              {
                sourceKind: 'INVENTORY_ITEM',
                inventoryItemId: itemId,
                quantityRequested: 1,
                unitOfMeasure: 'UNIT',
              },
            ],
          });
          const detail = request.lines
            ? request
            : await ok('GET', `/purchasing/requests/${request.id}`);
          await ok('POST', `/purchasing/requests/${request.id}/approve`, {});
          await ok('POST', `/purchasing/requests/${request.id}/awards`, {
            awards: [
              {
                purchaseRequestLineId: detail.lines[0].id,
                awardedPartyRefId: supplierRef,
                awardedQuantity: '1',
                unitCost: '100000',
              },
            ],
          });
          const purchase = await ok('POST', '/purchasing/orders', {
            purchaseRequestId: request.id,
            partyRefId: supplierRef,
            lines: [{ purchaseRequestLineId: detail.lines[0].id, itemId, quantity: 1 }],
          });

          // Recepción por pantalla.
          await section(page, 'purchasing');
          await page
            .getByRole('table', { name: 'Solicitudes de compra' })
            .getByRole('row')
            .filter({ hasText: title })
            .getByRole('button')
            .first()
            .click();
          const drawer = page.getByRole('dialog').last();
          const receive = drawer.getByRole('button', { name: 'Recibir', exact: true });
          const ordersTab = drawer.getByRole('tab', { name: /Órdenes/ });
          await expect(receive.or(ordersTab).first()).toBeVisible();
          if (!(await receive.isVisible())) await ordersTab.click();
          await receive.click();
          await drawer.getByRole('textbox', { name: /^Seriales/ }).fill(serial);
          await page.waitForLoadState('networkidle');
          await pick(page, page.locator('#goods-receipt-destination'), `NB1-${run}`);
          const received = await submit(
            page,
            drawer.getByRole('button', { name: 'Registrar recepción' }),
            `/purchasing/orders/${purchase.id}/receipts`,
          );
          expect(received.status).toBeLessThan(300);

          const asset = () =>
            db(
              `SELECT a.current_status, l.type, COALESCE(a.subscriber_ref_id::text, '-')
                 FROM serialized_assets a LEFT JOIN stock_locations l ON l.id = a.current_location_id
                WHERE a.serial_number = '${serial}'`,
            )[0];
          expect.soft(asset()).toEqual(['AVAILABLE', 'MAIN_WAREHOUSE', '-']);
          await issueAndDispatch(page, `NB1-${run}`, `NTEC-${run}`, productName, serial);
          expect.soft(asset()).toEqual(['ASSIGNED_TO_TECHNICIAN', 'MOBILE_TECHNICIAN', '-']);

          const context = await browser.newContext();
          const screen = await context.newPage();
          screen.setDefaultTimeout(20_000);
          try {
            await signIn(screen, technician.email, technician.password);
            await screen.goto(`${PORTAL}/dashboard/operations?executionOrderId=${order.orderId}`);
            await screen.getByRole('button', { name: actionName }).click();
            const region = screen.getByRole('region', { name: regionName });
            await region.getByRole('radio', { name: new RegExp(serial) }).click();
            await region.scrollIntoViewIfNeeded();
            await screen.screenshot({ path: test.info().outputPath('tecnico-registra-nuevo.png') });
            const registered = await submit(
              screen,
              region.getByRole('button', { name: 'Registrar equipo' }),
              `/tasks/execution-orders/${order.orderId}/item-usage`,
            );
            expect.soft(registered.status).toBeLessThan(300);
          } finally {
            await context.close();
          }
          await expect
            .poll(() => asset()?.[0], { timeout: 90_000, intervals: [2_000] })
            .toBe('INSTALLED_COMODATO');
          expect.soft(asset()).toEqual(['INSTALLED_COMODATO', 'CUSTOMER_SITE', order.subscriberId]);
          expect
            .soft(
              db(
                `SELECT subscriber_ref_id, CASE WHEN removed_at IS NULL THEN 'abierto' ELSE 'cerrado' END
                   FROM asset_loan_assignments`,
              ),
            )
            .toEqual([[order.subscriberId, 'abierto']]);
          await section(page, 'assets');
          await page.getByRole('tab', { name: 'Comodatos' }).click();
          const loans = page
            .getByRole('table', { name: 'Comodatos de equipos' })
            .locator('tbody tr');
          await expect(loans).toHaveCount(1);
          await expect.soft(loans).toContainText(serial);
          await expect.soft(loans).toContainText('Abierto');
          await page.screenshot({ path: test.info().outputPath('comodato-empresa-nueva.png') });
        },
        false,
      );
    });

    note('\n=== Resumen empresa nueva');
    for (const result of results) note(`${result.ok ? 'OK   ' : 'FALLA'} ${result.step}`);
    await test
      .info()
      .attach('empresa-nueva.log', { body: log.join('\n'), contentType: 'text/plain' });
    results.length = 0;
    log.length = 0;
  });

  test('recorrido de compra, custodia, instalación, devolución, traslado, venta y baja', async ({
    page,
    browser,
  }) => {
    test.setTimeout(1_500_000);
    expect(DB_CONTAINER, 'solo se admite la base del entorno E2E').toMatch(/_e2e$/);
    page.setDefaultTimeout(20_000);

    const tech = await createAccount('tecnico', 'TECHNICIAN', 'Acceso estándar Técnico');
    const approver = await createAccount('aprobador', 'ADMIN', 'Administrador general');

    // --- Catálogo, proveedor y ubicaciones (por API) ---
    const category = await ok('POST', '/inventory/categories', {
      code: `CAT-${run}`,
      codePrefix: run.slice(0, 3),
      name: `Categoría ${run}`,
    });
    const names = {
      SER: `Equipo ${run}`,
      OTRO: `Ajeno ${run}`,
      MAT: `Cable ${run}`,
      ROU: `Router ${run}`,
      RAD: `Radio ${run}`,
      BAJ: `Antena ${run}`,
      DAN: `Modem ${run}`,
      PRU: `Switch ${run}`,
      DIR: `Fuente ${run}`,
      REV: `Repetidor ${run}`,
      REP: `Sectorial ${run}`,
    };
    async function createItem(
      key: keyof typeof names,
      name = names[key],
      levels: { minimumStock?: number; reorderPoint?: number; categoryId?: string } = {},
    ) {
      const serialized = key !== 'MAT';
      const item = await ok('POST', '/inventory/items', {
        name,
        brand: 'Sintética',
        model: key,
        categoryId: category.id,
        category: 'CPE',
        trackingMode: serialized ? 'SERIALIZED' : 'CONSUMABLE',
        itemKind: serialized ? 'SERIALIZED' : 'STOCK',
        unitOfMeasure: 'UNIT',
        baseCost: serialized ? 100000 : 1000,
        minimumStock: 1,
        ...levels,
        purchasable: true,
        inventoryControlled: true,
      });
      return String(item.id);
    }
    // Router y Radio se crean en su paso: los primeros diez trabajan con estos tres.
    for (const key of ['SER', 'OTRO', 'MAT'] as const) itemIds.set(key, await createItem(key));
    const supplier = await ok('POST', '/purchasing/suppliers', {
      partyType: 'ORGANIZATION',
      documentType: 'NIT',
      documentNumber: `900${Date.now().toString().slice(-7)}`,
      displayName: `Proveedor sintético ${run}`,
      legalName: `Proveedor sintético ${run}`,
      paymentTermsDays: 0,
      currency: 'COP',
    });
    const supplierRef = supplier.partyId ?? supplier.partyRefId ?? supplier.id;
    for (const [key, type, responsible] of [
      ['B1', 'MAIN_WAREHOUSE', null],
      ['B2', 'MAIN_WAREHOUSE', null],
      ['TEC', 'MOBILE_TECHNICIAN', tech.id],
      ['CUAR', 'QUARANTINE', null],
    ] as const) {
      const location = await ok('POST', '/inventory/locations', {
        code: `${key}-${run}`,
        name: `${key} ${run}`,
        type,
        ...(responsible ? { responsibleRefId: responsible } : {}),
      });
      locationIds.set(key, location.id);
    }
    const loc = (key: string) => locationIds.get(key)!;
    const item = (key: string) => itemIds.get(key)!;
    const code = (key: string) => `${key}-${run}`;
    const early = `L-TEMPRANO-${run}`;
    const late = `L-TARDIO-${run}`;

    type PurchaseEntry = {
      itemId: string;
      quantity: number;
      unitCost?: string;
      serialNumbers?: string[];
      lotNumber?: string;
      expiryDate?: string;
      condition?: string;
    };
    /** Solicitud, adjudicación y orden de compra, sin recibir. */
    async function orderFor(
      entries: PurchaseEntry[],
      partyRefId: string,
      title = `Compra sintética ${run}`,
    ) {
      const totals = new Map<string, { quantity: number; unitCost: string }>();
      for (const entry of entries) {
        const total = totals.get(entry.itemId);
        totals.set(entry.itemId, {
          quantity: (total?.quantity ?? 0) + entry.quantity,
          unitCost: entry.unitCost ?? '100000',
        });
      }
      const request = await ok('POST', '/purchasing/requests', {
        title,
        requestType: 'PROJECT',
        requestingArea: 'Pruebas',
        justification: 'Compra sintética para la prueba de inventario',
        lines: [...totals].map(([inventoryItemId, total]) => ({
          sourceKind: 'INVENTORY_ITEM',
          inventoryItemId,
          quantityRequested: total.quantity,
          unitOfMeasure: 'UNIT',
        })),
      });
      const detail = request.lines
        ? request
        : await ok('GET', `/purchasing/requests/${request.id}`);
      await ok('POST', `/purchasing/requests/${request.id}/approve`, {});
      await ok('POST', `/purchasing/requests/${request.id}/awards`, {
        awards: detail.lines.map((line: Dict) => ({
          purchaseRequestLineId: line.id,
          awardedPartyRefId: partyRefId,
          awardedQuantity: String(Number(line.quantityRequested)),
          unitCost: totals.get(line.inventoryItemId)!.unitCost,
        })),
      });
      const order = await ok('POST', '/purchasing/orders', {
        purchaseRequestId: request.id,
        partyRefId,
        lines: detail.lines.map((line: Dict) => ({
          purchaseRequestLineId: line.id,
          itemId: line.inventoryItemId,
          quantity: Number(line.quantityRequested),
        })),
      });
      return order.lines ? order : await ok('GET', `/purchasing/orders/${order.id}`);
    }

    /** La orden y su recepción; cada entrada es una línea de la recepción. */
    async function purchase(
      entries: PurchaseEntry[],
      destinationLocationId: string,
      partyRefId: string,
    ) {
      const orderDetail = await orderFor(entries, partyRefId);
      await ok('POST', `/purchasing/orders/${orderDetail.id}/receipts`, {
        destinationLocationId,
        lines: entries.map(({ quantity, unitCost: _, ...entry }) => ({
          ...entry,
          purchaseOrderLineId: orderDetail.lines.find((line: Dict) => line.itemId === entry.itemId)
            .id,
          quantityReceived: quantity,
        })),
      });
    }

    /** Pulsa «Cargar más» hasta el final: las filas se suman, sin repetirse ni perderse. */
    async function walkScreen(label: string, tab: string, table: string, total: number) {
      await section(page, tab);
      const rows = page.getByRole('table', { name: table }).locator('tbody tr');
      const read = () =>
        rows.evaluateAll((list) =>
          list.map(
            (row) =>
              (row.getAttribute('data-testid') ??
                (row.querySelector('td') as HTMLElement | null)?.innerText ??
                '') as string,
          ),
        );
      await expect(rows.first()).toBeVisible();
      let seen = await read();
      const first = seen.length;
      const more = page.getByRole('button', { name: 'Cargar más' });
      let clicks = 0;
      while ((await more.count()) && clicks < 20) {
        await more.click();
        await expect.poll(async () => (await read()).join()).not.toBe(seen.join());
        await page.waitForLoadState('networkidle');
        const next = await read();
        expect
          .soft(
            seen.filter((entry) => !next.includes(entry)),
            `${label}: filas perdidas`,
          )
          .toEqual([]);
        seen = next;
        clicks += 1;
      }
      note(
        `${label} en pantalla: base ${total}, primera página ${first}, tras ${clicks} «Cargar más» ${seen.length} filas (${new Set(seen).size} distintas)`,
      );
      expect.soft(seen.length, `${label}: total`).toBe(total);
      expect.soft(new Set(seen).size, `${label}: sin repetidas`).toBe(total);
    }

    await step('2. Compra y recepción: 2 equipos con serial y material en dos lotes', async () => {
      await purchase(
        [
          { itemId: item('SER'), quantity: 2, serialNumbers: [serials.s1, serials.s2] },
          { itemId: item('OTRO'), quantity: 1, serialNumbers: [serials.x1] },
          // El lote que vence más tarde entra primero: FEFO no puede salir bien por orden de alta.
          {
            itemId: item('MAT'),
            quantity: 14,
            unitCost: '1000',
            lotNumber: late,
            expiryDate: dayFromNow(270),
          },
          {
            itemId: item('MAT'),
            quantity: 6,
            unitCost: '1000',
            lotNumber: early,
            expiryDate: dayFromNow(90),
          },
        ],
        loc('B1'),
        supplierRef,
      );
      expect.soft(balances()).toEqual({
        'SER@B1': 2,
        'OTRO@B1': 1,
        'MAT@B1:L-TEMPRANO': 6,
        'MAT@B1:L-TARDIO': 14,
      });
      expect.soft(assets()).toEqual({
        '001': 'AVAILABLE@B1',
        '002': 'AVAILABLE@B1',
        X01: 'AVAILABLE@B1',
      });
    });

    await signIn(page, ADMIN_EMAIL, ADMIN_PASSWORD);

    let issueTemplate: Dict = {};
    await step('3. Salida a técnico (pantalla): equipo y material, sin duplicar', async () => {
      await section(page, 'issues');
      await page.getByRole('button', { name: 'Crear salida' }).first().click();
      await pick(page, page.locator('#issue-source'), code('B1'));
      await pick(page, page.locator('#issue-destination'), code('TEC'));

      for (const key of ['SER', 'MAT'] as const) {
        await page.locator('#issue-catalog-search').fill(names[key]);
        await page
          .getByRole('button', { name: new RegExp(names[key]) })
          .first()
          .click();
        const peek = page.getByRole('dialog').last();
        if (key === 'SER') {
          await pick(page, peek.getByRole('combobox', { name: /Seriales/ }), serials.s1);
          await page.keyboard.press('Escape');
        } else {
          const lot = peek.getByRole('combobox', { name: /Lote/ });
          if (await lot.count()) {
            await chooseSelectOption(page, peek, /Lote/, /L-TEMPRANO/);
          }
          await peek
            .getByRole('spinbutton', { name: /Cantidad/ })
            .or(peek.getByLabel(/^Cantidad/))
            .first()
            .fill('4');
        }
        await peek.getByRole('button', { name: 'Agregar al borrador' }).click();
      }

      const lost = await loseNextReply(page, '/inventory/issues');
      const create = page.getByRole('button', { name: 'Crear salida' }).last();
      await create.click();
      await expect.poll(() => lost.sent() !== null).toBe(true);
      await expect(create).toBeEnabled();
      const retry = await submit(page, create, '/inventory/issues');
      expect.soft(retry.data.id, 'el reintento devuelve la misma salida').toBe(lost.data().id);
      const countIssues = () =>
        Number(
          db(`SELECT COUNT(*) FROM stock_issues WHERE source_location_id = '${loc('B1')}'`)[0]![0],
        );
      expect.soft(countIssues(), 'salidas creadas').toBe(1);

      const sent = retry.sent;
      issueTemplate = sent;
      expect.soft(sent.idempotencyKey, 'la pantalla envía clave').toBeTruthy();
      const same = await raw('POST', '/inventory/issues', await admin(), sent);
      note(`repetición HTTP misma clave: ${same.status} ${same.data?.id}`);
      expect.soft(same.data?.id).toBe(lost.data().id);
      const changed = structuredClone(sent);
      changed.lines.find((line: Dict) => line.itemId === item('MAT')).requestedQty = 5;
      const conflict = await raw('POST', '/inventory/issues', await admin(), changed);
      note(
        `misma clave, otros datos: HTTP ${conflict.status} ${conflict.code} ${conflict.message}`,
      );
      expect.soft(conflict.status).toBe(409);
      expect.soft(countIssues()).toBe(1);

      await section(page, 'issues');
      await page.getByRole('button', { name: 'Despachar' }).first().click();
      const issueId = db(
        `SELECT id FROM stock_issues WHERE source_location_id = '${loc('B1')}'`,
      )[0]![0]!;
      const dispatched = await submit(
        page,
        page.getByRole('button', { name: 'Confirmar despacho' }),
        `/inventory/issues/${issueId}/dispatch`,
      );
      expect.soft(dispatched.status).toBeLessThan(300);

      expect.soft(balances()).toEqual({
        'SER@B1': 1,
        'SER@TEC': 1,
        'OTRO@B1': 1,
        'MAT@B1:L-TEMPRANO': 2,
        'MAT@B1:L-TARDIO': 14,
        'MAT@TEC:L-TEMPRANO': 4,
      });
      expect.soft(assets()['001']).toMatch(/@TEC$/);
    });

    /** Orden de instalación: el técnico la inicia y registra el equipo; el worker mueve el saldo. */
    const createInstallOrder = (daysAhead: number) => newInstallOrder(tech.id, daysAhead);

    /** Espera al worker y guarda la ubicación del cliente. */
    async function confirmInstall(orderId: string, subscriberId: string, siteKey: string) {
      const techToken = await tokenFor(tech.email, tech.password);
      let movementStatus = '';
      await expect
        .poll(
          async () => {
            const usage = await ok(
              'GET',
              `/tasks/execution-orders/${orderId}/item-usage`,
              undefined,
              techToken,
            );
            movementStatus = String(usage.data?.[0]?.movementStatus ?? '');
            return movementStatus;
          },
          { timeout: 90_000, intervals: [2_000] },
        )
        .not.toBe('PENDING');
      note(`consumo de la orden: ${movementStatus}`);
      expect.soft(movementStatus).toBe('CONFIRMED');
      const site = db(
        `SELECT id FROM stock_locations WHERE type = 'CUSTOMER_SITE' AND responsible_ref_id = '${subscriberId}'`,
      )[0]?.[0];
      expect(site, 'ubicación del cliente').toBeTruthy();
      locationIds.set(siteKey, site!);
    }

    async function installByWorkOrder(
      key: keyof typeof names,
      serialNumber: string,
      siteKey: string,
      daysAhead: number,
    ) {
      const { orderId, subscriberId } = await createInstallOrder(daysAhead);
      const techToken = await tokenFor(tech.email, tech.password);
      const order = await ok('GET', `/tasks/execution-orders/${orderId}`, undefined, techToken);
      const started = await ok(
        'POST',
        `/tasks/execution-orders/${orderId}/start`,
        { note: 'Inicio sintético' },
        techToken,
        { 'if-match': String(order.version), 'idempotency-key': `start-${orderId}` },
      );
      await ok(
        'POST',
        `/tasks/execution-orders/${orderId}/item-usage`,
        {
          itemId: item(key),
          quantity: 1,
          serialNumber,
          technicianCustodyId: tech.id,
          action: 'INSTALL',
          finalDisposition: 'INSTALLED_AT_CUSTOMER',
        },
        techToken,
        { 'if-match': String(started.version), 'idempotency-key': `usage-${orderId}` },
      );
      await confirmInstall(orderId, subscriberId, siteKey);
    }

    await step('4. Instalación por orden de trabajo (API y worker)', async () => {
      await openBusinessHours();
      await installByWorkOrder('SER', serials.s1, 'CLI', 1);
      expect.soft(balances()).toEqual({
        'SER@B1': 1,
        'SER@CLI': 1,
        'OTRO@B1': 1,
        'MAT@B1:L-TEMPRANO': 2,
        'MAT@B1:L-TARDIO': 14,
        'MAT@TEC:L-TEMPRANO': 4,
      });
      expect.soft(assets()['001']).toMatch(/@CLI$/);
      expect.soft(loans()).toEqual({ '001': 'abierto' });
    });

    const movements = () => page.getByTestId('movements-workspace');
    const returnPanel = () =>
      movements()
        .locator('div')
        .filter({ has: page.locator('#return-item') })
        .filter({ has: page.getByRole('button', { name: 'Registrar devolución' }) })
        .last();

    async function fillReturn(
      targetStatus: 'IN_TRANSIT' | 'IN_TESTING',
      itemKey: keyof typeof names = 'SER',
      sourceKey = 'CLI',
      serial: string = serials.s1,
    ) {
      await section(page, 'movements');
      const panel = returnPanel();
      const source = db(`SELECT name FROM stock_locations WHERE id = '${loc(sourceKey)}'`)[0]![0]!;
      await pick(page, page.locator('#return-item'), names[itemKey]);
      await page.locator('#return-source, #return-source-location').first().click();
      await page
        .locator('#return-source, #return-source-location')
        .first()
        .fill(source.slice(0, 12));
      await page.getByRole('option').first().click();
      await pick(
        page,
        page.locator('#return-destination, #return-destination-location').first(),
        code('B1'),
      );
      await panel.getByRole('textbox', { name: /^Serial/ }).fill(serial);
      if (targetStatus === 'IN_TESTING') {
        await chooseSelectOption(page, panel, /Estado del activo/, /pruebas/i);
      }
      return { panel, button: panel.getByRole('button', { name: 'Registrar devolución' }) };
    }

    async function returnEquipment(targetStatus: 'IN_TRANSIT' | 'IN_TESTING') {
      const { button } = await fillReturn(targetStatus);
      return submit(page, button, '/inventory/returns');
    }

    await step('5a. Devolución del equipo en tránsito (pantalla)', async () => {
      const reply = await returnEquipment('IN_TRANSIT');
      expect(reply.status).toBeLessThan(300);
      expect.soft(balances()).toEqual({
        'SER@B1': 1,
        'OTRO@B1': 1,
        'MAT@B1:L-TEMPRANO': 2,
        'MAT@B1:L-TARDIO': 14,
        'MAT@TEC:L-TEMPRANO': 4,
      });
      expect.soft(assets()['001']).toBe('IN_TRANSIT@-');
      expect.soft(loans(), 'el comodato se cierra con el movimiento').toEqual({ '001': 'cerrado' });
    });

    await step('5b. Recepción en pruebas (pantalla)', async () => {
      const reply = await returnEquipment('IN_TESTING');
      expect(reply.status).toBeLessThan(300);
      expect.soft(balances()).toEqual({
        'SER@B1': 2,
        'OTRO@B1': 1,
        'MAT@B1:L-TEMPRANO': 2,
        'MAT@B1:L-TARDIO': 14,
        'MAT@TEC:L-TEMPRANO': 4,
      });
      expect.soft(assets()['001']).toBe('IN_TESTING@B1');
      expect.soft(loans()).toEqual({ '001': 'cerrado' });
    });

    async function fillTransfer(
      name: string,
      fields: { serial?: string; quantity?: string },
      from = 'B1',
      to = 'B2',
    ) {
      await section(page, 'stock');
      await page.getByLabel('Buscar existencias').fill(name);
      await page.getByRole('button', { name: `Trasladar ${name}` }).click();
      const dialog = page.getByRole('dialog', { name: 'Trasladar existencias' });
      if (fields.quantity) {
        await dialog.getByRole('spinbutton', { name: /^Cantidad/ }).fill(fields.quantity);
      }
      if (fields.serial) {
        await dialog.getByRole('textbox', { name: /^Serial/ }).fill(fields.serial);
      }
      await chooseSelectOption(page, dialog, /^Origen/, new RegExp(code(from)));
      await chooseSelectOption(page, dialog, /^Destino/, new RegExp(code(to)));
      await dialog.getByRole('textbox', { name: /^Acta o evidencia/ }).fill(`ACTA-${run}`);
      return {
        dialog,
        button: dialog.getByRole('button', { name: 'Registrar traslado' }),
      };
    }

    async function transfer(
      name: string,
      fields: { serial?: string; quantity?: string },
      from = 'B1',
      to = 'B2',
    ) {
      const { button } = await fillTransfer(name, fields, from, to);
      return submit(page, button, '/inventory/transfers');
    }

    await step('6. Traslado de equipo y de material en dos lotes (pantalla)', async () => {
      const equipment = await transfer(names.SER, { serial: serials.s2 });
      expect.soft(equipment.status).toBeLessThan(300);
      const material = await transfer(names.MAT, { quantity: '5' });
      expect.soft(material.status).toBeLessThan(300);
      expect.soft(balances()).toEqual({
        'SER@B1': 1,
        'SER@B2': 1,
        'OTRO@B1': 1,
        'MAT@B1:L-TARDIO': 11,
        'MAT@B2:L-TEMPRANO': 2,
        'MAT@B2:L-TARDIO': 3,
        'MAT@TEC:L-TEMPRANO': 4,
      });
      expect.soft(assets()['002']).toBe('AVAILABLE@B2');
    });

    const salePanel = () =>
      movements()
        .locator('div')
        .filter({ has: page.locator('#sale-item') })
        .filter({ has: page.getByRole('button', { name: 'Registrar venta' }) })
        .last();
    const saleButton = () => salePanel().getByRole('button', { name: 'Registrar venta' });

    async function fillSale(
      itemKey: keyof typeof names,
      locationKey: string,
      quantity: string | null,
      serial?: string,
    ) {
      await section(page, 'movements');
      const panel = salePanel();
      await pick(page, page.locator('#sale-item'), names[itemKey]);
      await pick(page, page.locator('#sale-location'), code(locationKey));
      if (quantity) await panel.getByRole('spinbutton', { name: /^Cantidad/ }).fill(quantity);
      await panel.getByRole('textbox', { name: /^Referencia comercial/ }).fill(`VENTA-${run}`);
      if (serial !== undefined) await panel.getByRole('textbox', { name: /^Serial/ }).fill(serial);
    }

    await step('7. Ventas de material: dos lotes, dos iguales y reintento (pantalla)', async () => {
      await fillSale('MAT', 'B2', '3');
      const split = await submit(page, saleButton(), '/inventory/movements/sale');
      expect.soft(split.status).toBeLessThan(300);
      expect.soft(balances()['MAT@B2:L-TEMPRANO']).toBeUndefined();
      expect.soft(balances()['MAT@B2:L-TARDIO']).toBe(2);

      await fillSale('MAT', 'B1', '1');
      const first = await submit(page, saleButton(), '/inventory/movements/sale');
      await fillSale('MAT', 'B1', '1');
      const second = await submit(page, saleButton(), '/inventory/movements/sale');
      expect.soft([first.data.created, second.data.created]).toEqual([true, true]);
      expect.soft(second.data.movement.movementNumber).not.toBe(first.data.movement.movementNumber);
      expect.soft(balances()['MAT@B1:L-TARDIO']).toBe(9);

      await fillSale('MAT', 'B1', '1');
      const lost = await loseNextReply(page, '/inventory/movements/sale');
      await saleButton().click();
      await expect.poll(() => lost.sent() !== null).toBe(true);
      await expect(saleButton()).toBeEnabled();
      const retry = await submit(page, saleButton(), '/inventory/movements/sale');
      expect.soft(retry.data.created, 'el reintento no duplica').toBe(false);
      await expect.soft(page.getByText(/Esta venta ya estaba registrada/)).toBeVisible();
      expect.soft(balances()['MAT@B1:L-TARDIO']).toBe(8);

      const changed = { ...retry.sent, quantity: 2 };
      const conflict = await raw('POST', '/inventory/movements/sale', await admin(), changed);
      note(`venta, misma clave y otros datos: HTTP ${conflict.status} ${conflict.message}`);
      expect.soft(conflict.status).toBe(409);
      expect.soft(balances()['MAT@B1:L-TARDIO']).toBe(8);
    });

    async function requestWriteOff(input: {
      itemKey?: keyof typeof names;
      locationKey: string;
      serial?: string;
      quantity?: string;
      reason: RegExp;
    }) {
      await section(page, 'writeoffs');
      const panel = page.getByTestId('write-offs-panel');
      if (input.itemKey) await pick(page, page.locator('#write-off-item'), names[input.itemKey]);
      await pick(page, page.locator('#write-off-location'), code(input.locationKey));
      if (input.serial) await pick(page, page.locator('#write-off-asset'), input.serial);
      if (input.quantity) {
        await panel.getByRole('spinbutton', { name: /^Cantidad/ }).fill(input.quantity);
      }
      await chooseSelectOption(page, panel, /^Motivo/, input.reason);
      return submit(
        page,
        panel.getByRole('button', { name: 'Solicitar baja' }),
        '/inventory/write-offs',
      );
    }

    async function approveAsSecondUser(writeOffId: string) {
      const context = await browser.newContext();
      const second = await context.newPage();
      second.setDefaultTimeout(20_000);
      try {
        await signIn(second, approver.email, approver.password);
        await section(second, 'writeoffs');
        const row = second.getByTestId(`write-off-pending-row-${writeOffId}`);
        return await submit(
          second,
          row.getByRole('button', { name: 'Aprobar' }),
          `/inventory/write-offs/${writeOffId}/approve`,
        );
      } finally {
        await context.close();
      }
    }

    await step('8a. Baja solo con el equipo: solicita uno y aprueba otro (pantalla)', async () => {
      const before = balances();
      const request = await requestWriteOff({
        locationKey: 'B2',
        serial: serials.s2,
        reason: /P[eé]rdida|Perdid/i,
      });
      expect(request.status).toBeLessThan(300);
      expect.soft(balances(), 'la solicitud no mueve existencias').toEqual(before);
      await section(page, 'writeoffs');
      await expect
        .soft(
          page
            .getByTestId(`write-off-pending-row-${request.data.id}`)
            .getByRole('button', { name: 'Aprobar' }),
          'quien solicita no puede aprobar',
        )
        .toBeDisabled();
      const self = await raw(
        'POST',
        `/inventory/write-offs/${request.data.id}/approve`,
        await admin(),
        {},
      );
      note(`aprobación propia por HTTP: ${self.status} ${self.message}`);
      expect.soft(self.status).toBeGreaterThanOrEqual(400);
      const approved = await approveAsSecondUser(request.data.id);
      expect.soft(approved.status).toBeLessThan(300);
      expect.soft(balances()['SER@B2']).toBeUndefined();
      expect.soft(assets()['002']).toMatch(/^(WRITTEN_OFF|LOST)@/);
    });

    await step('8b. Baja de material (pantalla)', async () => {
      const request = await requestWriteOff({
        itemKey: 'MAT',
        locationKey: 'B1',
        quantity: '2',
        reason: /Da[ñn]/i,
      });
      expect(request.status).toBeLessThan(300);
      const approved = await approveAsSecondUser(request.data.id);
      expect.soft(approved.status).toBeLessThan(300);
      expect.soft(balances()['MAT@B1:L-TARDIO']).toBe(6);
    });

    await step('9. Rechazos: nada se mueve', async () => {
      const before = { balances: balances(), assets: assets() };
      const movementCount = () => db('SELECT COUNT(*) FROM stock_movements')[0]![0];
      const count = movementCount();

      await fillSale('SER', 'B1', null);
      await expect.soft(saleButton(), 'sin serial no se puede enviar').toBeDisabled();

      const rejected: Array<[string, keyof typeof names, string, string | null, string?]> = [
        ['serial de otro producto', 'SER', 'B1', null, serials.x1],
        ['equipo en otra ubicación', 'SER', 'B2', null, serials.s1],
        ['cantidad insuficiente', 'MAT', 'B1', '999'],
      ];
      for (const [label, itemKey, locationKey, quantity, serial] of rejected) {
        await fillSale(itemKey, locationKey, quantity, serial);
        const reply = await submit(page, saleButton(), '/inventory/movements/sale');
        note(`rechazo ${label}: HTTP ${reply.status}`);
        expect.soft(reply.status, label).toBeGreaterThanOrEqual(400);
        expect.soft(reply.status, label).toBeLessThan(500);
        const alert = page
          .getByRole('alert')
          .filter({ hasText: 'No fue posible registrar el movimiento' })
          .first();
        await expect.soft(alert).toBeVisible();
        note(`pantalla: ${(await alert.innerText()).replace(/\s+/g, ' ')}`);
      }

      const http: Array<[string, string, Dict]> = [
        [
          'venta sin serial',
          '/inventory/movements/sale',
          {
            itemId: item('SER'),
            locationId: loc('B1'),
            quantity: 1,
            commercialRefId: 'SIN-SERIAL',
          },
        ],
        [
          'traslado sin serial',
          '/inventory/transfers',
          {
            itemId: item('SER'),
            sourceLocationId: loc('B1'),
            destinationLocationId: loc('B2'),
            quantity: 1,
            handoffReference: 'ACTA-RECHAZO',
          },
        ],
        [
          'consumo sin serial',
          '/inventory/movements/internal-consumption',
          {
            itemId: item('SER'),
            locationId: loc('B1'),
            quantity: 1,
            costCenterRefId: 'PRUEBAS',
            reason: 'Rechazo esperado',
          },
        ],
        [
          'traslado insuficiente',
          '/inventory/transfers',
          {
            itemId: item('MAT'),
            sourceLocationId: loc('B2'),
            destinationLocationId: loc('B1'),
            quantity: 3,
            handoffReference: 'ACTA-RECHAZO',
          },
        ],
      ];
      for (const [label, path, body] of http) {
        const reply = await raw('POST', path, await admin(), body);
        note(`rechazo HTTP ${label}: ${reply.status} ${reply.message}`);
        expect.soft(reply.status, label).toBeGreaterThanOrEqual(400);
        expect.soft(reply.status, label).toBeLessThan(500);
      }
      expect.soft(balances()).toEqual(before.balances);
      expect.soft(assets()).toEqual(before.assets);
      expect.soft(movementCount()).toBe(count);
    });

    await step('10. Vista general y Existencias frente a la base', async () => {
      // Material comprometido (salida pendiente) y no disponible (cuarentena) para que haya cifras.
      await ok('POST', '/inventory/issues', {
        type: 'TECHNICIAN_CUSTODY',
        sourceLocationId: loc('B1'),
        destinationLocationId: loc('TEC'),
        lines: [
          {
            itemId: item('MAT'),
            requestedQty: 1,
            // La salida reserva contra un lote concreto: sin él responde «0 en existencia».
            lotId: db(`SELECT id FROM stock_lots WHERE lot_number = '${late}'`)[0]![0],
          },
        ],
      });
      await ok('POST', '/inventory/transfers', {
        itemId: item('MAT'),
        sourceLocationId: loc('B1'),
        destinationLocationId: loc('CUAR'),
        quantity: 2,
        handoffReference: `ACTA-${run}`,
      });

      const fromDb = (key: keyof typeof names) => planning(item(key)).total;
      // El equipo devuelto quedó «En pruebas»: está en existencia y no es disponible.
      expect
        .soft(fromDb('SER'), 'equipo en pruebas')
        .toEqual({ onHand: 1, reserved: 0, available: 0, unavailable: 1 });

      const overview = await ok('GET', `/inventory/stock-overview?search=${run}&limit=20`);
      for (const key of ['SER', 'OTRO', 'MAT'] as const) {
        const expected = fromDb(key);
        const actual = figuresOf(overview.data.find((entry: Dict) => entry.id === item(key)));
        note(`${key}: base ${JSON.stringify(expected)} API ${JSON.stringify(actual)}`);
        expect.soft(actual, key).toEqual(expected);
      }

      await section(page, 'stock');
      await page.getByLabel('Buscar existencias').fill(run);
      const rowText = async (key: keyof typeof names) => {
        const row = page.getByRole('row').filter({ hasText: names[key] }).first();
        await expect(row).toBeVisible();
        const text = (await row.innerText()).replace(/\s+/g, ' ');
        note(`pantalla Existencias ${key}: ${text}`);
        return text;
      };
      const serialRow = await rowText('SER');
      expect.soft(serialRow).toContain('1 unidad');
      expect.soft(serialRow).toContain('0 disponibles');
      expect.soft(serialRow).toContain('1 no disponible');
      expect.soft(await rowText('OTRO')).toContain(`${fromDb('OTRO').onHand} unidad`);
      const material = fromDb('MAT');
      const text = await rowText('MAT');
      for (const figure of [
        `${material.onHand} unidades`,
        `${material.available} disponibles`,
        `${material.reserved} comprometida`,
        `${material.unavailable} no disponibles`,
      ]) {
        expect.soft(text).toContain(figure);
      }

      await page.getByRole('button', { name: `Desglose de ${names.MAT}` }).click();
      const region = page.locator(`#stock-breakdown-${item('MAT')}`);
      await expect(region.getByText('Total', { exact: true })).toBeVisible();
      const perLocation = db(
        `SELECT l.code, SUM(b.quantity_on_hand), SUM(b.quantity_reserved)
           FROM stock_balances b JOIN stock_locations l ON l.id = b.location_id
          WHERE b.item_id = '${item('MAT')}'
          GROUP BY l.code HAVING SUM(b.quantity_on_hand) <> 0 ORDER BY l.code`,
      );
      const breakdownText = (await region.innerText()).replace(/\s+/g, ' ');
      note(`pantalla desglose MAT: ${breakdownText}`);
      note(`base por ubicación MAT: ${JSON.stringify(perLocation)}`);
      expect.soft(breakdownText).toContain(`Total ${material.onHand} unidades`);
      await page.screenshot({ path: test.info().outputPath('existencias.png'), fullPage: true });

      await section(page, 'stock&stock.view=kardex');
      const numbers = db(
        `SELECT DISTINCT m.movement_number FROM stock_movements m
           JOIN stock_movement_lines l ON l.movement_id = m.id
          WHERE l.item_id IN (${inList(itemIds)}) ORDER BY 1`,
      ).map((row) => row[0]!);
      await expect(page.getByText(numbers.at(-1)!).first()).toBeVisible();
      const missing: string[] = [];
      for (const number of numbers) {
        if ((await page.getByText(number).count()) === 0) missing.push(number);
      }
      note(`pantalla Kardex: ${numbers.length - missing.length} de ${numbers.length} movimientos`);
      expect.soft(missing, 'movimientos ausentes en la primera página del Kardex').toEqual([]);

      const summary = await ok('GET', '/inventory/dashboard');
      const [productsWithStock] = db(
        `SELECT COUNT(DISTINCT item_id) FROM stock_balances WHERE quantity_on_hand > 0`,
      )[0]!;
      note(
        `vista general API ${JSON.stringify(summary.stockIndicators)} base productos con existencia=${productsWithStock}`,
      );
      expect.soft(summary.stockIndicators.productsWithStock).toBe(Number(productsWithStock));
      // Los tres productos tienen mínimo 1: el equipo en pruebas deja a uno sin disponible.
      const availableByProduct = (['SER', 'OTRO', 'MAT'] as const).map((k) => fromDb(k).available);
      expect
        .soft(summary.stockIndicators.belowMinimum, 'bajo mínimo')
        .toBe(availableByProduct.filter((value) => value < 1).length);
      expect
        .soft(summary.stockIndicators.outOfStock, 'sin disponible')
        .toBe(availableByProduct.filter((value) => value <= 0).length);
      await section(page, '');
      const indicators = page.getByLabel('Indicadores del inventario');
      await expect(indicators).toBeVisible();
      const cards = (await indicators.innerText()).replace(/\s+/g, ' ');
      note(`pantalla vista general: ${cards}`);
      const figures = summary.stockIndicators;
      expect.soft(cards).toContain(`Productos con existencia ${figures.productsWithStock} `);
      expect.soft(cards).toContain(`Bajo mínimo ${figures.belowMinimum} `);
      expect
        .soft(cards)
        .toContain(
          `${figures.serializedInWarehouses} en bodegas · ${figures.serializedWithTechnicians} con técnicos`,
        );
      await page.screenshot({ path: test.info().outputPath('vista-general.png'), fullPage: true });
    });

    const r1 = `SN-${run}-R01`;
    const r2 = `SN-${run}-R02`;
    const k = (index: number) => `SN-${run}-K${String(index).padStart(2, '0')}`;
    const ghost = `SN-${run}-NOEXISTE`;
    const assetRow = (serial: string) => {
      const [id, status, location] = db(
        `SELECT id, current_status, COALESCE(current_location_id::text, '-')
           FROM serialized_assets WHERE serial_number = '${serial}'`,
      )[0]!;
      return {
        id: id!,
        status: status!,
        location: location === '-' ? '-' : (nameOf(locationIds, location!) ?? location!),
      };
    };
    const where = (serial: string) => `${assetRow(serial).status}@${assetRow(serial).location}`;

    /** El mensaje se ve tal cual en el formulario. */
    async function shown(scope: Page | Locator, text: string, label: string) {
      const message = scope.getByText(text).first();
      await expect.soft(message, label).toBeVisible();
      if (await message.isVisible()) note(`pantalla ${label}: «${text}»`);
    }

    await step(
      '11. Equipo reservado en una salida: venta, traslado y baja rechazados',
      async () => {
        itemIds.set('ROU', await createItem('ROU'));
        await purchase(
          [
            {
              itemId: item('ROU'),
              quantity: 2,
              serialNumbers: [r1, r2],
              lotNumber: `L-ROUTER-${run}`,
              expiryDate: dayFromNow(365),
            },
          ],
          loc('B1'),
          supplierRef,
        );
        const { idempotencyKey: _, ...template } = issueTemplate;
        const issue = await ok('POST', '/inventory/issues', {
          ...template,
          lines: [
            {
              itemId: item('ROU'),
              requestedQty: 1,
              serializedAssetIds: [assetRow(r1).id],
              lotId: db(`SELECT id FROM stock_lots WHERE lot_number = 'L-ROUTER-${run}'`)[0]![0],
            },
          ],
        });
        const short = String(issue.id).slice(0, 8).toUpperCase();
        const message = `Este equipo está reservado en la salida ${short}. Despáchala o cancélala primero.`;
        note(`salida abierta: ${JSON.stringify(lots('ROU'))}`);
        const before = snapshot();

        await fillSale('ROU', 'B1', null, r1);
        const sale = await submit(page, saleButton(), '/inventory/movements/sale');
        expect.soft(sale.status, 'venta de equipo reservado').toBe(400);
        await shown(page, message, 'venta de equipo reservado');

        const transferred = await transfer(names.ROU, { serial: r1 });
        expect.soft(transferred.status, 'traslado de equipo reservado').toBe(400);
        await shown(
          page.getByRole('dialog', { name: 'Trasladar existencias' }),
          message,
          'traslado de equipo reservado',
        );

        const writeOff = await requestWriteOff({
          locationKey: 'B1',
          serial: r1,
          reason: /Da[ñn]/i,
        });
        expect.soft(writeOff.status, 'baja de equipo reservado').toBe(400);
        await shown(page.getByTestId('write-offs-panel'), message, 'baja de equipo reservado');
        expect.soft(snapshot(), 'los rechazos no mueven nada').toEqual(before);

        await section(page, 'issues');
        await page
          .getByRole('row')
          .filter({ hasText: new RegExp(short, 'i') })
          .getByRole('button', { name: 'Despachar' })
          .click();
        const dispatched = await submit(
          page,
          page.getByRole('button', { name: 'Confirmar despacho' }),
          `/inventory/issues/${issue.id}/dispatch`,
        );
        expect.soft(dispatched.status).toBeLessThan(300);
        note(`router tras despacho: ${JSON.stringify(lots('ROU'))}`);
        expect.soft(lots('ROU')).toEqual({ 'B1:L-ROUTER': 1, 'TEC:L-ROUTER': 1 });
        expect.soft(where(r1)).toBe('ASSIGNED_TO_TECHNICIAN@TEC');
        expect.soft(where(r2)).toBe('AVAILABLE@B1');
        expect.soft(count('stock_movements'), 'un solo movimiento').toBe(before.movements + 1);
      },
    );

    await step('12. Traslado a técnico con saldo sin lote en bodega, e instalación', async () => {
      db(`INSERT INTO stock_balances (tenant_id, item_id, location_id, lot_id, condition, quantity_on_hand)
          SELECT tenant_id, id, '${loc('B1')}', NULL, 'NEW', 1 FROM inventory_items WHERE id = '${item('ROU')}'`);
      expect.soft(lots('ROU')).toEqual({ 'B1:-': 1, 'B1:L-ROUTER': 1, 'TEC:L-ROUTER': 1 });
      const moved = await transfer(names.ROU, { serial: r2 }, 'B1', 'TEC');
      expect.soft(moved.status).toBeLessThan(300);
      note(`router tras traslado: ${JSON.stringify(lots('ROU'))}`);
      expect
        .soft(lots('ROU'), 'sale del lote del equipo')
        .toEqual({ 'B1:-': 1, 'TEC:L-ROUTER': 2 });
      expect.soft(where(r2)).toBe('ASSIGNED_TO_TECHNICIAN@TEC');

      await installByWorkOrder('ROU', r2, 'CL2', 3);
      note(`router tras instalación: ${JSON.stringify(lots('ROU'))}`);
      expect.soft(where(r2)).toBe('INSTALLED_COMODATO@CL2');
      expect.soft(loans()['R02']).toBe('abierto');
      expect.soft(lots('ROU')).toEqual({ 'B1:-': 1, 'TEC:L-ROUTER': 1, 'CL2:L-ROUTER': 1 });
    });

    await step('13. Trasladar un equipo instalado: rechazado, comodato intacto', async () => {
      const before = { ...snapshot(), lots: lots('ROU') };
      const message =
        'Este equipo está instalado en un cliente. Registra su devolución en Movimientos.';
      const reply = await transfer(names.ROU, { serial: r2 }, 'B1', 'B2');
      expect.soft(reply.status).toBe(400);
      await shown(
        page.getByRole('dialog', { name: 'Trasladar existencias' }),
        message,
        'traslado de equipo instalado',
      );
      for (const source of ['CL2', 'B1']) {
        const http = await raw('POST', '/inventory/transfers', await admin(), {
          itemId: item('ROU'),
          sourceLocationId: loc(source),
          destinationLocationId: loc('B2'),
          quantity: 1,
          serializedAssetId: assetRow(r2).id,
          handoffReference: 'ACTA-RECHAZO',
        });
        note(`traslado HTTP de instalado desde ${source}: ${http.status} ${http.message}`);
        expect.soft(http.status, source).toBeGreaterThanOrEqual(400);
        expect.soft(http.status, source).toBeLessThan(500);
      }
      expect.soft({ ...snapshot(), lots: lots('ROU') }).toEqual(before);
      expect.soft(loans()['R02']).toBe('abierto');
    });

    await step('14. Serial inexistente en venta, devolución y traslado', async () => {
      itemIds.set('RAD', await createItem('RAD'));
      await purchase(
        [
          {
            itemId: item('RAD'),
            quantity: 20,
            serialNumbers: Array.from({ length: 20 }, (_, index) => k(index + 1)),
          },
        ],
        loc('B1'),
        supplierRef,
      );
      const message = 'No encontramos un equipo con ese serial. Revisa cómo está escrito.';
      const before = snapshot();

      await fillSale('RAD', 'B1', null, ghost);
      const sale = await submit(page, saleButton(), '/inventory/movements/sale');
      expect.soft(sale.status, 'venta').toBe(404);
      await shown(page, message, 'venta con serial inexistente');
      const salePane = salePanel();
      await expect.soft(salePane.getByRole('textbox', { name: /^Serial/ })).toHaveValue(ghost);
      await expect
        .soft(salePane.getByRole('textbox', { name: /^Referencia comercial/ }))
        .toHaveValue(`VENTA-${run}`);

      const form = await fillReturn('IN_TRANSIT', 'RAD', 'TEC', ghost);
      const returned = await submit(page, form.button, '/inventory/returns');
      expect.soft(returned.status, 'devolución').toBe(404);
      await shown(page, message, 'devolución con serial inexistente');
      await expect.soft(form.panel.getByRole('textbox', { name: /^Serial/ })).toHaveValue(ghost);

      const moved = await transfer(names.RAD, { serial: ghost });
      expect.soft(moved.status, 'traslado').toBe(404);
      const dialog = page.getByRole('dialog', { name: 'Trasladar existencias' });
      await shown(dialog, message, 'traslado con serial inexistente');
      await expect.soft(dialog.getByRole('textbox', { name: /^Serial/ })).toHaveValue(ghost);
      await expect
        .soft(dialog.getByRole('textbox', { name: /^Acta o evidencia/ }))
        .toHaveValue(`ACTA-${run}`);
      expect.soft(snapshot()).toEqual(before);
    });

    const movementNumbers = async () => [
      ...new Set((await page.locator('main').innerText()).match(/MOV-\d+/g) ?? []),
    ];

    await step('15. Kardex de un equipo: incluye lo registrado escribiendo el serial', async () => {
      const receipt = db(
        `SELECT DISTINCT m.movement_number FROM stock_movements m
           JOIN stock_movement_lines l ON l.movement_id = m.id
          WHERE l.item_id = '${item('RAD')}' AND m.origin = 'PURCHASE_RECEIPT'`,
      )[0]![0]!;
      const expected = [receipt];
      const moved = await transfer(names.RAD, { serial: k(1) });
      expect.soft(moved.status).toBeLessThan(300);
      expected.push(moved.data.movement.movementNumber);
      const back = await ok('POST', '/inventory/transfers', {
        itemId: item('RAD'),
        sourceLocationId: loc('B2'),
        destinationLocationId: loc('B1'),
        quantity: 1,
        serialNumber: k(1),
        handoffReference: 'ACTA-REGRESO',
      });
      expected.push(back.movement.movementNumber);
      await fillSale('RAD', 'B1', null, k(1));
      const sold = await submit(page, saleButton(), '/inventory/movements/sale');
      expect.soft(sold.status).toBeLessThan(300);
      expected.push(sold.data.movement.movementNumber);

      const asset = assetRow(k(1));
      const lines = db(
        `SELECT m.movement_number, COALESCE(l.serialized_asset_id::text, 'sin equipo')
           FROM stock_movements m JOIN stock_movement_lines l ON l.movement_id = m.id
          WHERE m.movement_number IN (${expected.map((number) => `'${number}'`).join(',')})
            AND l.item_id = '${item('RAD')}' AND m.origin <> 'PURCHASE_RECEIPT'`,
      );
      note(`líneas en base de ${k(1)}: ${JSON.stringify(lines)}`);
      expected.sort();

      const api = await ok('GET', `/inventory/movements?serializedAssetId=${asset.id}&limit=100`);
      const fromApi = (api.data ?? api).map((m: Dict) => m.movementNumber).sort();
      expect.soft(fromApi, 'kardex por equipo (API)').toEqual(expected);

      await section(page, 'assets');
      // El equipo vendido puede quedar fuera de la primera página: se recorre hasta verlo.
      const row = page.getByTestId(`asset-row-${asset.id}`);
      while (!(await row.count())) {
        await page.getByRole('button', { name: 'Cargar más' }).click();
        await page.waitForLoadState('networkidle');
      }
      await row.getByRole('button', { name: 'Ver detalle' }).click();
      await page.getByTestId('asset-detail-open-kardex').click();
      await page.waitForLoadState('networkidle');
      await expect.poll(async () => (await movementNumbers()).sort()).toEqual(expected);
      note(`pantalla «Ver en kardex» de ${k(1)}: ${(await movementNumbers()).sort().join(', ')}`);
    });

    await step('16. Historial de bajas de más de una página: «Cargar más»', async () => {
      for (let index = count('inventory_write_offs'); index < 25; index += 1) {
        await ok('POST', '/inventory/write-offs', {
          itemId: item('MAT'),
          locationId: loc('TEC'),
          quantity: 1,
          reason: 'OTHER',
          notes: `historial ${index}`,
        });
      }
      const total = count('inventory_write_offs');
      await section(page, 'writeoffs');
      const rows = page.locator('[data-testid^="write-off-history-row-"]');
      await expect(rows.first()).toBeVisible();
      const firstPage = await rows.count();
      const history = page
        .locator('div')
        .filter({ has: page.getByRole('table', { name: 'Historial de solicitudes de baja' }) })
        .filter({ has: page.getByRole('button', { name: 'Cargar más' }) })
        .last();
      let clicks = 0;
      while (await history.getByRole('button', { name: 'Cargar más' }).count()) {
        const previous = await rows.count();
        await history.getByRole('button', { name: 'Cargar más' }).click();
        await expect.poll(() => rows.count()).toBeGreaterThan(previous);
        await page.waitForLoadState('networkidle');
        clicks += 1;
        if (clicks > 10) break;
      }
      const ids = await rows.evaluateAll((list) => list.map((r) => r.getAttribute('data-testid')));
      note(
        `historial: base ${total}, primera página ${firstPage}, tras ${clicks} «Cargar más» ${ids.length} (${new Set(ids).size} distintas); pendientes en base ${count("inventory_write_offs WHERE status = 'PENDING_APPROVAL'")}, filas pendientes en pantalla ${await page.locator('[data-testid^="write-off-pending-row-"]').count()}`,
      );
      expect.soft(ids.length).toBe(total);
      expect.soft(new Set(ids).size).toBe(total);
      await page.screenshot({ path: test.info().outputPath('bajas-1440.png'), fullPage: true });

      await page.setViewportSize({ width: 390, height: 844 });
      await page.reload();
      await page.waitForLoadState('networkidle');
      const items = page
        .getByRole('list', { name: 'Historial de solicitudes de baja' })
        .getByRole('listitem');
      await expect.soft(items).toHaveCount(total);
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      note(
        `390 px: ${await items.count()} fichas, ancho del documento ${width}, URL ${new URL(page.url()).search}`,
      );
      expect.soft(width, 'sin desplazamiento horizontal').toBeLessThanOrEqual(390);
      await page.screenshot({ path: test.info().outputPath('bajas-390.png'), fullPage: true });
      await items.last().scrollIntoViewIfNeeded();
      await page.screenshot({ path: test.info().outputPath('bajas-390-pie.png') });
      await page.setViewportSize({ width: 1440, height: 900 });
    });

    const keys: Record<'transfer' | 'sale' | 'writeOff', string> = {
      transfer: '',
      sale: `conc-a-${run}-5`,
      writeOff: `baja-${run}`,
    };
    let firstTenantMovementId = '';
    let damagedWriteOffId = '';

    await step('17. Reintentos y ventas simultáneas: no se duplica', async () => {
      // Traslado por pantalla con la respuesta perdida.
      const form = await fillTransfer(names.RAD, { serial: k(2) });
      let lost = await loseNextReply(page, '/inventory/transfers');
      let start = count('stock_movements');
      await form.button.click();
      await expect.poll(() => lost.sent() !== null).toBe(true);
      await expect(form.button).toBeEnabled();
      const again = await submit(page, form.button, '/inventory/transfers');
      expect.soft(again.data.created, 'reintento de traslado').toBe(false);
      keys.transfer = String(again.sent.idempotencyKey ?? '');
      firstTenantMovementId = String(again.data.movement.id);
      const replay = await raw('POST', '/inventory/transfers', await admin(), again.sent);
      expect.soft(replay.data?.movement?.id).toBe(again.data.movement.id);
      const conflict = await raw('POST', '/inventory/transfers', await admin(), {
        ...again.sent,
        destinationLocationId: loc('TEC'),
      });
      note(`traslado, misma clave y otros datos: HTTP ${conflict.status} ${conflict.message}`);
      expect.soft(conflict.status).toBe(409);
      expect.soft(count('stock_movements') - start, 'un solo traslado').toBe(1);
      expect.soft(where(k(2))).toBe('AVAILABLE@B2');

      // Devolución por pantalla con la respuesta perdida.
      await ok('POST', '/inventory/transfers', {
        itemId: item('RAD'),
        sourceLocationId: loc('B1'),
        destinationLocationId: loc('TEC'),
        quantity: 1,
        serialNumber: k(3),
        handoffReference: 'ACTA-TECNICO',
      });
      const back = await fillReturn('IN_TRANSIT', 'RAD', 'TEC', k(3));
      lost = await loseNextReply(page, '/inventory/returns');
      start = count('stock_movements');
      await back.button.click();
      await expect.poll(() => lost.sent() !== null).toBe(true);
      await expect(back.button).toBeEnabled();
      const retried = await submit(page, back.button, '/inventory/returns');
      note(
        `devolución reintentada: HTTP ${retried.status} created=${retried.data.created} clave=${Boolean(retried.sent.idempotencyKey)}`,
      );
      expect.soft(retried.data.created, 'reintento de devolución').toBe(false);
      expect.soft(count('stock_movements') - start, 'una sola devolución').toBe(1);
      expect.soft(where(k(3))).toBe('IN_TRANSIT@-');

      // Baja por HTTP con la misma clave.
      const body = {
        serializedAssetId: assetRow(k(4)).id,
        locationId: loc('B1'),
        quantity: 1,
        reason: 'DAMAGED',
        idempotencyKey: keys.writeOff,
      };
      start = count('inventory_write_offs');
      const one = await raw('POST', '/inventory/write-offs', await admin(), body);
      const two = await raw('POST', '/inventory/write-offs', await admin(), body);
      const other = await raw('POST', '/inventory/write-offs', await admin(), {
        ...body,
        reason: 'LOST',
      });
      note(
        `baja HTTP misma clave: ${one.status}, ${two.status}, mismo id ${one.data?.id === two.data?.id}; otros datos ${other.status}`,
      );
      expect.soft(two.data?.id).toBe(one.data?.id);
      expect.soft(other.status).toBe(409);
      expect.soft(count('inventory_write_offs') - start).toBe(1);

      damagedWriteOffId = String(one.data?.id ?? '');

      // Baja de material por pantalla con la respuesta perdida: se vuelve a pulsar el botón.
      lost = await loseNextReply(page, '/inventory/write-offs');
      start = count('inventory_write_offs');
      await section(page, 'writeoffs');
      const panel = page.getByTestId('write-offs-panel');
      await pick(page, page.locator('#write-off-item'), names.MAT);
      await pick(page, page.locator('#write-off-location'), code('TEC'));
      await panel.getByRole('spinbutton', { name: /^Cantidad/ }).fill('1');
      await chooseSelectOption(page, panel, /^Motivo/, /Da[ñn]/i);
      const request = panel.getByRole('button', { name: 'Solicitar baja' });
      await request.click();
      await expect.poll(() => lost.sent() !== null).toBe(true);
      await expect(request).toBeEnabled();
      const second = await submit(page, request, '/inventory/write-offs');
      const created = count('inventory_write_offs') - start;
      note(
        `baja por pantalla reintentada: envía clave=${Boolean(second.sent.idempotencyKey)}, solicitudes creadas=${created}`,
      );
      expect.soft(created, 'el reintento de la baja en pantalla no duplica').toBe(1);
      if (created > 1) {
        const onHand = () => lots('MAT')['TEC:L-TEMPRANO'] ?? 0;
        const before = onHand();
        const approverToken = await tokenFor(approver.email, approver.password);
        for (const id of new Set([String(lost.data().id), String(second.data.id)])) {
          const approved = await raw(
            'POST',
            `/inventory/write-offs/${id}/approve`,
            approverToken,
            {},
          );
          note(`aprobación de la solicitud repetida: HTTP ${approved.status} ${approved.message}`);
        }
        note(
          `material en el técnico: ${before} antes, ${onHand()} después de aprobar las dos (se pidió dar de baja 1)`,
        );
      }

      // Dos ventas simultáneas del mismo equipo: tres intentos.
      for (const index of [5, 6, 7]) {
        start = count('stock_movements');
        const onHand = () => balances()['RAD@B1'] ?? 0;
        const before = onHand();
        const token = await admin();
        const sale = (side: string) =>
          raw('POST', '/inventory/movements/sale', token, {
            itemId: item('RAD'),
            locationId: loc('B1'),
            quantity: 1,
            commercialRefId: `SIMULTANEA-${side}`,
            serialNumber: k(index),
            idempotencyKey: `conc-${side}-${run}-${index}`,
          });
        const replies = await Promise.all([sale('a'), sale('b')]);
        const statuses = replies.map((reply) => reply.status).sort();
        note(
          `ventas simultáneas ${k(index)}: ${statuses.join(' y ')}; ${replies
            .map((r) => r.message)
            .filter(Boolean)
            .join(' / ')}`,
        );
        expect.soft(replies.filter((reply) => reply.status === 201).length, 'una sola').toBe(1);
        expect.soft(statuses[1], 'la otra se rechaza sin error interno').toBeLessThan(500);
        expect.soft(count('stock_movements') - start).toBe(1);
        expect.soft(before - onHand()).toBe(1);
        if (index === 5) keys.sale = `conc-${replies[0]!.status === 201 ? 'a' : 'b'}-${run}-5`;
      }
      // Simultáneas con la misma clave: una registra y la otra devuelve el mismo movimiento.
      start = count('stock_movements');
      const token = await admin();
      const twin = {
        itemId: item('RAD'),
        locationId: loc('B1'),
        quantity: 1,
        commercialRefId: 'GEMELA',
        serialNumber: k(8),
        idempotencyKey: `gemela-${run}`,
      };
      const twins = await Promise.all([
        raw('POST', '/inventory/movements/sale', token, twin),
        raw('POST', '/inventory/movements/sale', token, twin),
      ]);
      note(
        `misma clave a la vez: ${twins.map((r) => `${r.status} created=${r.data?.created} ${r.message}`).join(' / ')}`,
      );
      expect.soft(count('stock_movements') - start).toBe(1);
      expect.soft(twins.map((r) => r.status)).toEqual([201, 201]);
    });

    await step('17b. Baja por daño de un equipo disponible: se aprueba', async () => {
      const damaged = await raw(
        'POST',
        `/inventory/write-offs/${damagedWriteOffId}/approve`,
        await tokenFor(approver.email, approver.password),
        {},
      );
      note(
        `aprobación de baja por daño de equipo disponible: ${damaged.status} ${damaged.message}`,
      );
      expect.soft(damaged.status, 'aprobar baja por daño').toBeLessThan(300);
    });

    await step('18. Aislamiento entre dos empresas', async () => {
      expect(SECOND.slug, 'falta el segundo tenant (INV_LIVE_TENANT2_*)').toBeTruthy();
      const firstToken = await admin();
      const totals = () => [
        count('stock_movements'),
        count('inventory_write_offs'),
        count('serialized_assets'),
        JSON.stringify(balances()),
      ];
      const before = totals();
      const sameKeys: string[] = [];
      let ownIds: string[] = [];
      await asTenant(SECOND, async () => {
        const otherCategory = await ok('POST', '/inventory/categories', {
          code: `CAT2-${run}`,
          codePrefix: run.slice(0, 3),
          name: `Categoría B ${run}`,
        });
        const otherItem = await ok('POST', '/inventory/items', {
          name: `Insumo B ${run}`,
          brand: 'Sintética',
          model: 'B',
          categoryId: otherCategory.id,
          category: 'CPE',
          trackingMode: 'CONSUMABLE',
          itemKind: 'STOCK',
          unitOfMeasure: 'UNIT',
          baseCost: 1000,
          minimumStock: 1,
          purchasable: true,
          inventoryControlled: true,
        });
        const otherSupplier = await ok('POST', '/purchasing/suppliers', {
          partyType: 'ORGANIZATION',
          documentType: 'NIT',
          documentNumber: `901${Date.now().toString().slice(-7)}`,
          displayName: `Proveedor B ${run}`,
          legalName: `Proveedor B ${run}`,
          paymentTermsDays: 0,
          currency: 'COP',
        });
        const places: string[] = [];
        for (const key of ['X1', 'X2']) {
          const location = await ok('POST', '/inventory/locations', {
            code: `${key}-${run}`,
            name: `${key} ${run}`,
            type: 'MAIN_WAREHOUSE',
          });
          places.push(String(location.id));
        }
        await purchase(
          [{ itemId: String(otherItem.id), quantity: 10, unitCost: '1000' }],
          places[0]!,
          otherSupplier.partyId ?? otherSupplier.partyRefId ?? otherSupplier.id,
        );
        const cases: Array<[string, string, Dict]> = [
          [
            'traslado',
            '/inventory/transfers',
            {
              itemId: otherItem.id,
              sourceLocationId: places[0],
              destinationLocationId: places[1],
              quantity: 2,
              handoffReference: 'ACTA-B',
              idempotencyKey: keys.transfer,
            },
          ],
          [
            'venta',
            '/inventory/movements/sale',
            {
              itemId: otherItem.id,
              locationId: places[0],
              quantity: 1,
              commercialRefId: 'VENTA-B',
              idempotencyKey: keys.sale,
            },
          ],
          [
            'baja',
            '/inventory/write-offs',
            {
              itemId: otherItem.id,
              locationId: places[0],
              quantity: 1,
              reason: 'DAMAGED',
              idempotencyKey: keys.writeOff,
            },
          ],
        ];
        for (const [label, path, body] of cases) {
          const one = await raw('POST', path, await admin(), body);
          const two = await raw('POST', path, await admin(), body);
          const idOf = (reply: Reply) => reply.data?.movement?.id ?? reply.data?.id;
          sameKeys.push(
            `${label} ${one.status} created=${one.data?.created ?? '-'} / ${two.status} repetido=${idOf(one) === idOf(two)}`,
          );
          expect.soft(one.status, `${label} con clave usada en la otra empresa`).toBe(201);
          expect.soft(two.status).toBe(201);
          expect.soft(idOf(two)).toBe(idOf(one));
          if (label !== 'baja') expect.soft(one.data?.created).toBe(true);
        }
        note(`empresa B con las claves de A: ${sameKeys.join('; ')}`);

        const movements = await ok('GET', '/inventory/movements?limit=100');
        ownIds = (movements.data ?? movements).map((m: Dict) => m.id).sort();
        const inBase = db('SELECT id FROM stock_movements')
          .map((r) => r[0]!)
          .sort();
        expect.soft(ownIds, 'Kardex de B').toEqual(inBase);
        const listedAssets = await ok('GET', '/inventory/assets?limit=100');
        expect.soft((listedAssets.data ?? listedAssets).length, 'activos de B').toBe(0);
        const found = await raw('GET', `/inventory/assets/search?q=${k(2)}`, await admin());
        note(`B busca un serial de A: HTTP ${found.status}`);
        expect
          .soft(JSON.stringify(found.data), 'la búsqueda de B no trae equipos de A')
          .not.toContain(k(2));
        const writeOffs = await ok('GET', '/inventory/write-offs?limit=100');
        expect.soft((writeOffs.data ?? writeOffs).length, 'bajas de B').toBe(1);
        for (const path of [
          `/inventory/movements/${firstTenantMovementId}`,
          `/inventory/items/${item('MAT')}`,
        ]) {
          const reply = await raw('GET', path, await admin());
          note(`B pide ${path.split('/')[2]} de A: HTTP ${reply.status}`);
          expect.soft(reply.status, path).toBe(404);
        }
        // La cabecera de otra empresa no cambia el inquilino de una sesión: manda el token.
        for (const [label, token, slug, own] of [
          ['token de B con cabecera de A', await admin(), SLUG, ownIds],
          ['token de A con cabecera de B', firstToken, SECOND.slug, null],
        ] as const) {
          const reply = await raw('GET', '/inventory/movements?limit=100', token, undefined, {
            'x-tenant-slug': slug,
          });
          const listed: string[] = (reply.data?.data ?? []).map((m: Dict) => m.id);
          const foreign = own
            ? listed.filter((id) => !own.includes(id))
            : listed.filter((id) => ownIds.includes(id));
          note(
            `${label}: HTTP ${reply.status}, ${listed.length} movimientos, ajenos ${foreign.length}`,
          );
          expect.soft(foreign, label).toEqual([]);
        }

        const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const other = await context.newPage();
        other.setDefaultTimeout(20_000);
        try {
          await signIn(other, SECOND.email, SECOND.password);
          for (const tab of ['stock', 'stock&stock.view=kardex', 'assets', 'writeoffs']) {
            await section(other, tab);
            const text = await other.locator('main').innerText();
            const leaked = [names.MAT, names.RAD, names.ROU, names.SER, `SN-${run}`].filter((v) =>
              text.includes(v),
            );
            note(`pantalla B ${tab}: datos de A visibles=${JSON.stringify(leaked)}`);
            expect.soft(leaked, tab).toEqual([]);
          }
        } finally {
          await context.close();
        }
      });
      expect.soft(totals(), 'la empresa A no cambia').toEqual(before);
    });

    const assetIds = () =>
      page
        .locator('[data-testid^="asset-row-"]')
        .evaluateAll((list) => list.map((r) => r.getAttribute('data-testid')!));

    await step('19. «Cargar más» en Activos y Kardex conserva las filas', async () => {
      await section(page, 'assets');
      await expect.poll(async () => (await assetIds()).length).toBeGreaterThan(0);
      const first = await assetIds();
      await page.getByRole('button', { name: 'Cargar más' }).click();
      await expect.poll(async () => (await assetIds()).join()).not.toBe(first.join());
      await page.waitForLoadState('networkidle');
      const next = await assetIds();
      const kept = first.filter((entry) => next.includes(entry)).length;
      note(
        `Activos: total en base ${count('serialized_assets')}, primera página ${first.length}, tras «Cargar más» ${next.length} filas, conserva ${kept} de las anteriores`,
      );
      expect.soft(kept, 'Activos conserva las filas anteriores').toBe(first.length);
      await page.screenshot({ path: test.info().outputPath('cargar-mas-activos.png') });

      await section(page, 'stock&stock.view=kardex');
      await expect.poll(async () => (await movementNumbers()).length).toBeGreaterThan(0);
      const pageOne = await movementNumbers();
      const loadMore = await page.getByRole('button', { name: 'Cargar más' }).count();
      await page.getByRole('button', { name: 'Página siguiente' }).click();
      await expect.poll(async () => (await movementNumbers()).join()).not.toBe(pageOne.join());
      const pageTwo = await movementNumbers();
      note(
        `Kardex: total en base ${count('stock_movements')}, página 1 ${pageOne.length}, página 2 ${pageTwo.length}, botones «Cargar más» ${loadMore} (paginador numerado)`,
      );
      expect.soft(pageTwo.filter((entry) => pageOne.includes(entry))).toEqual([]);
    });

    await step('20. Entrada directa: nombres visibles y búsqueda de equipos', async () => {
      await section(page, 'assets');
      await expect.poll(async () => (await assetIds()).length).toBeGreaterThan(0);
      const table = page.getByRole('table', { name: 'Activos con serial' });
      await expect.soft(table).not.toContainText('Cargando');
      const shownRows = await table.locator('tbody tr').evaluateAll((list) =>
        list.map((row) => {
          const cells = Array.from(row.querySelectorAll('td'), (cell) => cell.innerText.trim());
          return `${cells[0]}|${cells[1]}|${cells[3]}`;
        }),
      );
      const inBase = new Set(
        db(
          `SELECT a.serial_number, i.name, COALESCE(l.name, 'Sin ubicación')
             FROM serialized_assets a JOIN inventory_items i ON i.id = a.inventory_item_id
             LEFT JOIN stock_locations l ON l.id = a.current_location_id`,
        ).map((row) => row.join('|')),
      );
      const wrong = shownRows.filter((row) => !inBase.has(row));
      note(
        `Activos al entrar directo: ${shownRows.length} filas, ${wrong.length} con producto o ubicación distintos de la base ${JSON.stringify(wrong.slice(0, 3))}`,
      );
      expect.soft(wrong, 'Activos').toEqual([]);

      await section(page, 'writeoffs');
      const pending = page.locator('[data-testid^="write-off-pending-row-"]');
      await expect(pending.first()).toBeVisible();
      const row = (await pending.first().innerText()).replace(/\s+/g, ' ');
      note(
        `Bajas al entrar directo, primera pendiente: ${row.replace(/\S+@\S+/, '<cuenta sintética>')}`,
      );
      expect.soft(row, 'quien aprueba ve qué producto es').not.toContain('sin identificar');

      // Buscar el equipo por serial antes de elegir producto o bodega.
      const [reply] = await Promise.all([
        page.waitForResponse(
          (r) => new URL(r.url()).pathname === '/api/v1/inventory/assets/search',
        ),
        page
          .locator('#write-off-asset')
          .click()
          .then(() => page.locator('#write-off-asset').fill(k(9))),
      ]);
      note(`búsqueda de equipo sin producto ni bodega: HTTP ${reply.status()}`);
      expect.soft(reply.status()).toBe(200);
      await page.screenshot({ path: test.info().outputPath('busqueda-equipo.png') });
    });

    await step(
      '21. Baja con respuesta perdida: un reintento no duplica y otros datos dan 409',
      async () => {
        const onHand = () => balances()['MAT@TEC:L-TEMPRANO'] ?? 0;
        const panel = page.getByTestId('write-offs-panel');
        const request = panel.getByRole('button', { name: 'Solicitar baja' });
        const fill = async () => {
          await section(page, 'writeoffs');
          await pick(page, page.locator('#write-off-item'), names.MAT);
          await pick(page, page.locator('#write-off-location'), code('TEC'));
          await panel.getByRole('spinbutton', { name: /^Cantidad/ }).fill('1');
          await chooseSelectOption(page, panel, /^Motivo/, /P[eé]rdida|Perdid/i);
        };

        await fill();
        let lost = await loseNextReply(page, '/inventory/write-offs');
        let start = count('inventory_write_offs');
        await request.click();
        await expect.poll(() => lost.sent() !== null).toBe(true);
        await expect(request).toBeEnabled();
        const retry = await submit(page, request, '/inventory/write-offs');
        expect.soft(retry.status).toBeLessThan(300);
        expect.soft(retry.data.id, 'el reintento devuelve la misma solicitud').toBe(lost.data().id);
        expect.soft(count('inventory_write_offs') - start, 'una sola solicitud').toBe(1);
        const before = onHand();
        const movements = count('stock_movements');
        const approved = await approveAsSecondUser(String(lost.data().id));
        expect.soft(approved.status).toBeLessThan(300);
        expect.soft(before - onHand(), 'un solo descuento').toBe(1);
        expect.soft(count('stock_movements') - movements).toBe(1);
        note(`material en el técnico: ${before} antes, ${onHand()} después de aprobar`);

        await fill();
        lost = await loseNextReply(page, '/inventory/write-offs');
        start = count('inventory_write_offs');
        const stock = onHand();
        await request.click();
        await expect.poll(() => lost.sent() !== null).toBe(true);
        await expect(request).toBeEnabled();
        await panel.getByRole('spinbutton', { name: /^Cantidad/ }).fill('2');
        const conflict = await submit(page, request, '/inventory/write-offs');
        expect.soft(conflict.status, 'otros datos tras el fallo').toBe(409);
        await shown(
          panel,
          'Esta baja ya se registró con otros datos. Ciérrala y revisa la lista de Bajas antes de solicitar otra.',
          'baja con otros datos',
        );
        expect.soft(count('inventory_write_offs') - start, 'nada nuevo').toBe(1);
        expect.soft(onHand()).toBe(stock);
      },
    );

    await step('22. Quien aprueba ve producto, serial y bodega', async () => {
      const serial = k(11);
      const asset = assetRow(serial);
      const created = await ok('POST', '/inventory/write-offs', {
        serializedAssetId: asset.id,
        locationId: loc('B1'),
        quantity: 1,
        reason: 'LOST',
      });
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const second = await context.newPage();
      second.setDefaultTimeout(20_000);
      try {
        await signIn(second, approver.email, approver.password);
        await section(second, 'writeoffs');
        const check = async (rowId: string, label: string) => {
          const row = second.getByTestId(rowId);
          await expect(row).toBeVisible();
          const text = (await row.innerText()).replace(/\s+/g, ' ');
          note(`aprobador, ${label}: ${text.replace(/\S+@\S+/, '<cuenta sintética>')}`);
          for (const value of [names.RAD, serial, `B1 ${run}`]) {
            expect.soft(text, `${label}: ${value}`).toContain(value);
          }
        };
        await check(`write-off-pending-row-${created.id}`, 'pendientes');
        await check(`write-off-history-row-${created.id}`, 'historial');
        await second.screenshot({ path: test.info().outputPath('bajas-aprobador.png') });
        const approved = await submit(
          second,
          second
            .getByTestId(`write-off-pending-row-${created.id}`)
            .getByRole('button', { name: 'Aprobar' }),
          `/inventory/write-offs/${created.id}/approve`,
        );
        expect.soft(approved.status).toBeLessThan(300);
        await section(second, 'writeoffs');
        await check(`write-off-history-row-${created.id}`, 'historial tras aprobar');
      } finally {
        await context.close();
      }
    });

    await step('23. Bajas: buscar un equipo por serial sin elegir producto ni bodega', async () => {
      await section(page, 'writeoffs');
      const field = page.locator('#write-off-asset');
      const [reply] = await Promise.all([
        page.waitForResponse(
          (r) => new URL(r.url()).pathname === '/api/v1/inventory/assets/search',
        ),
        field.click().then(() => field.fill(k(10))),
      ]);
      expect.soft(reply.status()).toBe(200);
      const option = page.getByRole('option', { name: new RegExp(k(10)) });
      await expect.soft(option).toBeVisible();
      note(
        `búsqueda sin producto ni bodega: HTTP ${reply.status()}, «${await option.innerText()}»`,
      );
      await option.click();
      await expect.soft(field).toHaveValue(new RegExp(k(10)));
      const product = await page.locator('#write-off-item').inputValue();
      const place = await page.locator('#write-off-location').inputValue();
      const enabled = await page
        .getByTestId('write-offs-panel')
        .getByRole('button', { name: 'Solicitar baja' })
        .isEnabled();
      note(
        `tras elegir el equipo: producto «${product}», ubicación «${place}», «Solicitar baja» habilitado=${enabled}`,
      );
      const before = count('inventory_write_offs');
      await pick(page, page.locator('#write-off-location'), code('B1'));
      await expect.soft(field, 'el equipo se conserva').toHaveValue(new RegExp(k(10)));
      const sent = await submit(
        page,
        page.getByTestId('write-offs-panel').getByRole('button', { name: 'Solicitar baja' }),
        '/inventory/write-offs',
      );
      expect.soft(sent.status).toBeLessThan(300);
      expect.soft(count('inventory_write_offs') - before).toBe(1);
      expect
        .soft(sent.data.serializedAsset?.serialNumber ?? sent.data.serializedAssetId)
        .toBeTruthy();
      note(`bodega elegida después: equipo conservado, HTTP ${sent.status}`);
      await page.screenshot({ path: test.info().outputPath('busqueda-equipo.png') });
    });

    await step('24. «Cargar más» en Salidas, Conteos y Solicitudes de compra', async () => {
      const bulk = String(
        (
          await ok('POST', '/inventory/items', {
            name: `Granel ${run}`,
            brand: 'Sintética',
            model: 'G',
            categoryId: category.id,
            category: 'CPE',
            trackingMode: 'CONSUMABLE',
            itemKind: 'STOCK',
            unitOfMeasure: 'UNIT',
            baseCost: 1000,
            minimumStock: 1,
            purchasable: true,
            inventoryControlled: true,
          })
        ).id,
      );
      await purchase([{ itemId: bulk, quantity: 100, unitCost: '1000' }], loc('B1'), supplierRef);
      const lotId = db(
        `SELECT lot_id FROM stock_balances WHERE item_id = '${bulk}' AND location_id = '${loc('B1')}'`,
      )[0]![0];
      const { idempotencyKey: _, ...template } = issueTemplate;
      for (let index = 0; index < 24; index += 1) {
        await ok('POST', '/inventory/issues', {
          ...template,
          lines: [{ itemId: bulk, requestedQty: 1, ...(lotId ? { lotId } : {}) }],
        });
        await ok('POST', '/inventory/counts', { locationId: loc('B2'), notes: `conteo ${index}` });
        await ok('POST', '/purchasing/requests', {
          title: `Solicitud ${run} ${index}`,
          requestType: 'PROJECT',
          requestingArea: 'Pruebas',
          justification: 'Solicitud sintética para la paginación',
          lines: [
            {
              sourceKind: 'INVENTORY_ITEM',
              inventoryItemId: bulk,
              quantityRequested: 1,
              unitOfMeasure: 'UNIT',
            },
          ],
        });
      }
      await ok('POST', '/inventory/counts', { locationId: loc('B2') });

      for (const list of [
        { label: 'Salidas', tab: 'issues', table: 'Salidas de bodega', source: 'stock_issues' },
        { label: 'Conteos', tab: 'counts', table: 'Conteos físicos', source: 'stock_counts' },
        {
          label: 'Solicitudes de compra',
          tab: 'purchasing',
          table: 'Solicitudes de compra',
          source: 'purchase_requests',
        },
      ]) {
        await walkScreen(list.label, list.tab, list.table, count(list.source));
        const text = await page
          .getByRole('table', { name: list.table })
          .locator('tbody')
          .innerText();
        const raw =
          text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? [];
        note(`${list.label}: identificadores sin nombre en la tabla ${raw.length}`);
        expect.soft(raw.length, `${list.label}: identificadores visibles`).toBe(0);
        await page.screenshot({ path: test.info().outputPath(`lista-${list.tab}.png`) });
      }
    });

    await step('25. Cursor por fecha: filas empatadas salen todas una vez', async () => {
      const lists = [
        ['Activos', '/inventory/assets', 'serialized_assets', 'updated_at', 7],
        ['Salidas', '/inventory/issues', 'stock_issues', 'created_at', 7],
        ['Conteos', '/inventory/counts', 'stock_counts', 'created_at', 7],
        ['Solicitudes', '/purchasing/requests', 'purchase_requests', 'created_at', 7],
        ['Productos', '/inventory/items', 'inventory_items', 'created_at', 2],
        ['Ubicaciones', '/inventory/locations', 'stock_locations', 'created_at', 2],
        ['Saldos', '/inventory/balances', 'stock_balances', 'updated_at', 3],
      ] as const;
      const walk = async (path: string, limit: number, byCursor: boolean) => {
        const seen: string[] = [];
        let cursor = '';
        for (let index = 1; index <= 100; index += 1) {
          const query = byCursor
            ? `limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
            : `limit=${limit}&page=${index}`;
          const reply = await raw('GET', `${path}?${query}`, await admin());
          // Algunas listas solo admiten cursor.
          if (!byCursor && reply.message.includes('property page should not exist')) return null;
          expect(reply.status, `${path} ${reply.message}`).toBe(200);
          const body = reply.data as Dict;
          const rows: Dict[] = Array.isArray(body) ? body : (body.data?.data ?? body.data ?? []);
          const meta: Dict = body.meta ?? body.data?.meta ?? {};
          seen.push(...rows.map((row) => String(row.id)));
          cursor = String(meta.nextCursor ?? '');
          if (byCursor ? !cursor : rows.length < limit) break;
        }
        return seen;
      };
      const stamp = '2026-12-01 10:00:00.123456+00';
      for (const spread of [false, true]) {
        const shape = spread ? 'mismo milisegundo, microsegundos distintos' : 'misma fecha';
        for (const [label, path, table, column, limit] of lists) {
          db(
            spread
              ? `UPDATE ${table} t SET ${column} = TIMESTAMPTZ '${stamp}' + ((o.n % 3) * INTERVAL '100 microseconds')
                   FROM (SELECT id, row_number() OVER (ORDER BY id) AS n FROM ${table}) o WHERE o.id = t.id`
              : `UPDATE ${table} SET ${column} = TIMESTAMPTZ '${stamp}'`,
          );
          const total = count(table);
          const results: string[] = [];
          for (const byCursor of [true, false]) {
            const seen = await walk(path, limit, byCursor);
            const mode = byCursor ? 'cursor' : 'página';
            if (!seen) {
              results.push('sin modo página');
              continue;
            }
            results.push(`${mode} ${seen.length}/${new Set(seen).size}`);
            expect.soft(seen.length, `${label} ${shape} ${mode}: filas`).toBe(total);
            expect.soft(new Set(seen).size, `${label} ${shape} ${mode}: distintas`).toBe(total);
          }
          note(`${label}, ${shape}: base ${total}; recorridas/distintas ${results.join(', ')}`);
        }
      }
      db(`UPDATE serialized_assets SET updated_at = TIMESTAMPTZ '${stamp}'`);
      db(`UPDATE stock_issues SET created_at = TIMESTAMPTZ '${stamp}'`);
      expect
        .soft(count('serialized_assets'), 'al menos 25 activos empatados')
        .toBeGreaterThanOrEqual(25);
      expect
        .soft(count('stock_issues'), 'al menos 25 salidas empatadas')
        .toBeGreaterThanOrEqual(25);
      await walkScreen(
        'Activos empatados',
        'assets',
        'Activos con serial',
        count('serialized_assets'),
      );
      await walkScreen('Salidas empatadas', 'issues', 'Salidas de bodega', count('stock_issues'));
    });

    const serialOf = (suffix: string) => `SN-${run}-${suffix}`;
    const writeOffMessageTechnician =
      'Este equipo no se puede dar de baja por este motivo en su estado actual. ' +
      'Registra primero su devolución o traslado a bodega.';

    /** Existencias y desglose de la API frente a la regla calculada desde la base. */
    async function matchesBase(key: keyof typeof names, label: string) {
      const expected = planning(item(key));
      const overview = await ok(
        'GET',
        `/inventory/stock-overview?search=${encodeURIComponent(names[key])}&limit=5`,
      );
      const row = overview.data.find((entry: Dict) => entry.id === item(key));
      const breakdown = await ok('GET', `/inventory/stock-overview/${item(key)}/breakdown`);
      const locations = Object.fromEntries(
        (breakdown.locations as Dict[]).map((entry): [string, ReturnType<typeof figuresOf>] => [
          nameOf(locationIds, entry.id) ?? entry.id,
          figuresOf(entry),
        ]),
      );
      note(
        `${label}: base ${JSON.stringify(expected.total)} existencias ${JSON.stringify(figuresOf(row))} desglose ${JSON.stringify(figuresOf(breakdown))} por ubicación ${JSON.stringify(locations)}`,
      );
      expect.soft(figuresOf(row), `${label}: existencias`).toEqual(expected.total);
      expect.soft(figuresOf(breakdown), `${label}: desglose`).toEqual(expected.total);
      expect.soft(locations, `${label}: por ubicación`).toEqual(expected.locations);
      for (const figures of [figuresOf(row), ...Object.values(locations)]) {
        expect
          .soft(figures.available + figures.reserved + figures.unavailable, `${label}: la suma`)
          .toBe(figures.onHand);
      }
      return expected;
    }

    async function existencesRow(key: keyof typeof names) {
      await section(page, 'stock');
      await page.getByLabel('Buscar existencias').fill(names[key]);
      const row = page.getByRole('row').filter({ hasText: names[key] }).first();
      await expect(row).toBeVisible();
      const text = (await row.innerText()).replace(/\s+/g, ' ');
      note(`pantalla Existencias ${key}: ${text}`);
      return text;
    }

    const pickable = async (locationKey: string, key: keyof typeof names = 'PRU') => {
      const reply = await raw(
        'GET',
        `/inventory/issues/pickable-items?sourceLocationId=${loc(locationKey)}&q=${encodeURIComponent(names[key])}&scope=catalog`,
        await admin(),
      );
      const body = reply.data as Dict;
      const rows: Dict[] = Array.isArray(body) ? body : (body.data?.data ?? body.data ?? []);
      const row = rows.find((entry) => entry.itemId === item(key));
      note(
        `Salidas API origen ${locationKey}: HTTP ${reply.status} total ${row?.totalAvailable} condiciones ${JSON.stringify((row?.availability as Dict[] | undefined)?.map((a) => `${a.condition} ${a.available}`))}`,
      );
      return Number(row?.totalAvailable);
    };

    await step('26. Baja por daño de un disponible; rechazo del asignado a técnico', async () => {
      itemIds.set('BAJ', await createItem('BAJ'));
      const [free, held] = [serialOf('B01'), serialOf('B02')];
      await purchase(
        [{ itemId: item('BAJ'), quantity: 2, serialNumbers: [free, held] }],
        loc('B1'),
        supplierRef,
      );
      await ok('POST', '/inventory/transfers', {
        itemId: item('BAJ'),
        sourceLocationId: loc('B1'),
        destinationLocationId: loc('TEC'),
        quantity: 1,
        serialNumber: held,
        handoffReference: 'ACTA-TECNICO',
      });
      expect.soft(where(held)).toBe('ASSIGNED_TO_TECHNICIAN@TEC');
      const before = planning(item('BAJ')).total;
      const balancesBefore = balances();

      const request = await requestWriteOff({ locationKey: 'B1', serial: free, reason: /Da[ñn]/i });
      expect(request.status).toBe(201);
      expect.soft(balances(), 'la solicitud no mueve existencias').toEqual(balancesBefore);
      const approved = await approveAsSecondUser(request.data.id);
      expect.soft(approved.status).toBeLessThan(300);
      const after = planning(item('BAJ')).total;
      note(`baja por daño: antes ${JSON.stringify(before)} después ${JSON.stringify(after)}`);
      expect.soft(assetRow(free).status).toBe('WRITTEN_OFF');
      expect.soft(balances()['BAJ@B1']).toBeUndefined();
      expect.soft(after.onHand, 'existencia').toBe(before.onHand - 1);
      expect.soft(after.available, 'disponible').toBe(before.available - 1);
      await matchesBase('BAJ', '26');

      const unchanged = snapshot();
      const rejected = await requestWriteOff({
        locationKey: 'TEC',
        serial: held,
        reason: /Da[ñn]/i,
      });
      expect.soft(rejected.status, 'se rechaza al solicitar').toBe(400);
      await shown(
        page.getByTestId('write-offs-panel'),
        writeOffMessageTechnician,
        'baja por daño de un equipo en poder del técnico',
      );
      await page.screenshot({ path: test.info().outputPath('baja-rechazada.png') });
      expect.soft(snapshot(), 'el rechazo no crea ni mueve nada').toEqual(unchanged);
    });

    await step('27. Equipo recibido como dañado: se da de baja lo dañado', async () => {
      itemIds.set('DAN', await createItem('DAN'));
      const [good, broken] = [serialOf('D01'), serialOf('D02')];
      // La pantalla de recepción no tiene campo de condición: se recibe por la API.
      await purchase(
        [
          { itemId: item('DAN'), quantity: 1, serialNumbers: [good] },
          { itemId: item('DAN'), quantity: 1, serialNumbers: [broken], condition: 'DAMAGED' },
        ],
        loc('B1'),
        supplierRef,
      );
      expect.soft(balances()).toMatchObject({ 'DAN@B1': 1, 'DAN@B1/DAMAGED': 1 });
      const before = (await matchesBase('DAN', '27 recibido')).total;
      expect.soft(before).toEqual({ onHand: 2, reserved: 0, available: 1, unavailable: 1 });
      const text = await existencesRow('DAN');
      expect.soft(text).toContain('1 disponible');
      expect.soft(text).toContain('1 no disponible');
      // Observación: Salidas mira el saldo de la ubicación y ofrece también lo dañado.
      note(`dañado en Salidas, origen B1: ${await pickable('B1', 'DAN')}`);

      const request = await requestWriteOff({
        locationKey: 'B1',
        serial: broken,
        reason: /Da[ñn]/i,
      });
      expect(request.status).toBe(201);
      const approved = await approveAsSecondUser(request.data.id);
      expect.soft(approved.status).toBeLessThan(300);
      expect.soft(assetRow(broken).status).toBe('WRITTEN_OFF');
      expect.soft(where(good)).toBe('AVAILABLE@B1');
      expect.soft(balances()['DAN@B1'], 'lo nuevo no se toca').toBe(1);
      expect.soft(balances()['DAN@B1/DAMAGED'], 'descuenta lo dañado').toBeUndefined();
      const after = (await matchesBase('DAN', '27 dado de baja')).total;
      expect.soft(after).toEqual({ onHand: 1, reserved: 0, available: 1, unavailable: 0 });
    });

    await step('28. Pérdida de un equipo «En pruebas»', async () => {
      expect(where(serials.s1)).toBe('IN_TESTING@B1');
      const before = planning(item('SER')).total;
      const request = await requestWriteOff({
        locationKey: 'B1',
        serial: serials.s1,
        reason: /P[eé]rdida|Perdid/i,
      });
      expect(request.status).toBe(201);
      const approved = await approveAsSecondUser(request.data.id);
      expect.soft(approved.status).toBeLessThan(300);
      const after = planning(item('SER')).total;
      note(`pérdida en pruebas: antes ${JSON.stringify(before)} después ${JSON.stringify(after)}`);
      expect.soft(assetRow(serials.s1).status).toBe('LOST');
      expect.soft(after.onHand).toBe(before.onHand - 1);
      expect.soft(after.available, 'el disponible no cambia').toBe(before.available);
      expect.soft(after.unavailable).toBe(before.unavailable - 1);
      await matchesBase('SER', '28');
    });

    const [p1, p2, p3, p4, p5] = ['P01', 'P02', 'P03', 'P04', 'P05'].map(serialOf) as [
      string,
      string,
      string,
      string,
      string,
    ];
    await step('29. Recepción «En pruebas»: la misma cifra en todas las pantallas', async () => {
      // Mínimo 3: con dos disponibles queda bajo mínimo; si contara el de pruebas, no.
      itemIds.set('PRU', await createItem('PRU', names.PRU, { minimumStock: 3, reorderPoint: 5 }));
      await purchase(
        [{ itemId: item('PRU'), quantity: 5, serialNumbers: [p1, p2, p3, p4, p5] }],
        loc('B1'),
        supplierRef,
      );
      for (const [serial, destination] of [
        [p1, 'TEC'],
        [p4, 'B2'],
        [p5, 'CUAR'],
      ] as const) {
        await ok('POST', '/inventory/transfers', {
          itemId: item('PRU'),
          sourceLocationId: loc('B1'),
          destinationLocationId: loc(destination),
          quantity: 1,
          serialNumber: serial,
          handoffReference: 'ACTA-PRUEBAS',
        });
      }
      const lotId = db(`SELECT lot_id FROM serialized_assets WHERE serial_number = '${p2}'`)[0]![0];
      const { idempotencyKey: _, ...template } = issueTemplate;
      await ok('POST', '/inventory/issues', {
        ...template,
        lines: [
          {
            itemId: item('PRU'),
            requestedQty: 1,
            serializedAssetIds: [assetRow(p2).id],
            lotId,
          },
        ],
      });

      // Devolución del técnico y recepción en pruebas, por pantalla.
      for (const target of ['IN_TRANSIT', 'IN_TESTING'] as const) {
        const form = await fillReturn(target, 'PRU', 'TEC', p1);
        const reply = await submit(page, form.button, '/inventory/returns');
        expect(reply.status, target).toBeLessThan(300);
      }
      expect.soft(where(p1)).toBe('IN_TESTING@B1');

      const expected = await matchesBase('PRU', '29');
      expect.soft(expected.total).toEqual({ onHand: 5, reserved: 1, available: 2, unavailable: 2 });
      expect.soft(expected.locations).toEqual({
        B1: { onHand: 3, reserved: 1, available: 1, unavailable: 1 },
        B2: { onHand: 1, reserved: 0, available: 1, unavailable: 0 },
        CUAR: { onHand: 1, reserved: 0, available: 0, unavailable: 1 },
      });

      const figures = ['2 disponibles', '1 comprometida', '2 no disponibles'];
      const rowText = await existencesRow('PRU');
      for (const figure of ['5 unidades', ...figures, 'Bajo mínimo']) {
        expect.soft(rowText, `Existencias: ${figure}`).toContain(figure);
      }

      await page.getByRole('button', { name: `Más acciones de ${names.PRU}` }).click();
      await page.getByRole('menuitem', { name: 'Ver detalle' }).click();
      const sheet = page.getByRole('dialog', { name: names.PRU });
      await expect(sheet.getByText('Total', { exact: true })).toBeVisible();
      const sheetText = (await sheet.innerText()).replace(/\s+/g, ' ');
      note(`pantalla ficha: ${sheetText.slice(0, 700)}`);
      for (const figure of ['Total 5 unidades', ...figures]) {
        expect.soft(sheetText, `ficha: ${figure}`).toContain(figure);
      }
      await page.screenshot({ path: test.info().outputPath('ficha-en-pruebas.png') });

      for (const [label, query] of [
        ['todas las ubicaciones', ''],
        ['B1', `&stockLocationId=${loc('B1')}`],
      ] as const) {
        const reply = await raw(
          'GET',
          `/inventory/items?belowMinimum=true&limit=50${query}`,
          await admin(),
        );
        const body = reply.data as Dict;
        const rows: Dict[] = Array.isArray(body) ? body : (body.data?.data ?? body.data ?? []);
        const listed = rows.some((row) => row.id === item('PRU'));
        note(
          `Catálogo «bajo mínimo» (${label}): HTTP ${reply.status} incluye el producto=${listed}`,
        );
        expect.soft(listed, `bajo mínimo ${label}`).toBe(true);
      }

      await section(page, 'stock&stock.view=replenishment');
      const suggestion = page.getByRole('row').filter({ hasText: names.PRU });
      await expect(suggestion).toBeVisible();
      const cells = (await suggestion.locator('td').allInnerTexts()).map((c) => c.trim());
      note(`pantalla Reposición: ${cells.slice(1, 7).join(' | ')}`);
      expect.soft(cells[3], 'disponible en Reposición').toBe('2');

      const perOrigin = [await pickable('B1'), await pickable('B2')];
      expect.soft(perOrigin, 'disponible por origen en Salidas').toEqual([1, 1]);
      expect.soft(perOrigin[0]! + perOrigin[1]!, 'suma de orígenes').toBe(expected.total.available);

      await section(page, 'issues');
      await page.getByRole('button', { name: 'Crear salida' }).first().click();
      await pick(page, page.locator('#issue-source'), code('B1'));
      await pick(page, page.locator('#issue-destination'), code('TEC'));
      await page.locator('#issue-catalog-search').fill(names.PRU);
      const option = page.getByRole('button', { name: new RegExp(names.PRU) }).first();
      await expect(option).toContainText('Disponible en origen');
      const optionText = (await option.innerText()).replace(/\s+/g, ' ');
      note(`pantalla Salidas: ${optionText}`);
      // La pantalla escribe la unidad con mayúscula («1 Unidad»).
      expect.soft(optionText).toMatch(/Disponible en origen: 1 unidad\b/i);
      await page.screenshot({ path: test.info().outputPath('salidas-en-pruebas.png') });

      const forced = await raw('POST', '/inventory/issues', await admin(), {
        ...template,
        lines: [
          {
            itemId: item('PRU'),
            requestedQty: 1,
            serializedAssetIds: [assetRow(p1).id],
            lotId,
          },
        ],
      });
      note(`salida forzada del equipo en pruebas: HTTP ${forced.status} ${forced.message}`);
      expect
        .soft(forced.status, 'el equipo en pruebas no se puede sacar')
        .toBeGreaterThanOrEqual(400);
    });

    await step('30. Trasladar entre bodegas un equipo «En pruebas»', async () => {
      const reply = await transfer(names.PRU, { serial: p1 }, 'B1', 'B2');
      expect.soft(reply.status).toBeLessThan(300);
      expect.soft(where(p1)).toBe('IN_TESTING@B2');
      const expected = await matchesBase('PRU', '30');
      expect.soft(expected.total).toEqual({ onHand: 5, reserved: 1, available: 2, unavailable: 2 });
      expect.soft(expected.locations).toEqual({
        B1: { onHand: 2, reserved: 1, available: 1, unavailable: 0 },
        B2: { onHand: 2, reserved: 0, available: 1, unavailable: 1 },
        CUAR: { onHand: 1, reserved: 0, available: 0, unavailable: 1 },
      });
      const text = await existencesRow('PRU');
      expect.soft(text).toContain('2 disponibles');
      await page.getByRole('button', { name: `Desglose de ${names.PRU}` }).click();
      const region = page.locator(`#stock-breakdown-${item('PRU')}`);
      await expect(region.getByText('Total', { exact: true })).toBeVisible();
      note(`pantalla desglose: ${(await region.innerText()).replace(/\s+/g, ' ').slice(0, 500)}`);
      await expect.soft(region).toContainText('Total 5 unidades', { useInnerText: true });
      expect.soft([await pickable('B1'), await pickable('B2')]).toEqual([1, 1]);
    });

    await step('31. Entrada directa a Conteos, Comodatos y Compras: nombres', async () => {
      const count = await ok('POST', '/inventory/counts', { locationId: loc('B2') });

      await section(page, 'counts');
      const counts = page.getByRole('table', { name: 'Conteos físicos' });
      await expect(counts.locator('tbody tr').first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      await expect.soft(counts).not.toContainText('Cargando');
      const inBase = new Set(
        db(
          `SELECT c.count_number, l.name FROM stock_counts c
             JOIN stock_locations l ON l.id = c.location_id`,
        ).map((row) => row.join('|')),
      );
      const shownCounts = await counts.locator('tbody tr').evaluateAll((list) =>
        list.map((row) => {
          const cells = Array.from(row.querySelectorAll('td'), (cell) => cell.innerText.trim());
          return `${cells[0]}|${cells[1]}`;
        }),
      );
      const wrongCounts = shownCounts.filter((row) => !inBase.has(row));
      note(
        `Conteos directo: ${shownCounts.length} filas, ${wrongCounts.length} con bodega distinta de la base ${JSON.stringify(wrongCounts.slice(0, 3))}`,
      );
      expect.soft(wrongCounts, 'Conteos').toEqual([]);
      await page.screenshot({ path: test.info().outputPath('directo-conteos.png') });
      await page
        .getByTestId(`count-row-${count.id}`)
        .getByRole('button', { name: 'Abrir' })
        .click();
      const lines = page.getByRole('table', { name: 'Líneas del conteo físico' });
      await expect(lines.locator('tbody tr').first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      const lineText = (await lines.locator('tbody').innerText()).replace(/\s+/g, ' ');
      note(`Conteo abierto: ${lineText.slice(0, 400)}`);
      expect.soft(lineText.match(UUID) ?? [], 'líneas del conteo').toEqual([]);
      expect.soft(lineText).not.toContain('Cargando');
      // El conteo solo lleva material por cantidad: los equipos con serial no entran.
      expect.soft(lineText).toContain(names.MAT);
      const itemsInBase = new Set(
        db(`SELECT sku, name FROM inventory_items`).map((row) => row.join('|')),
      );
      const shownLines = await lines.locator('tbody tr').evaluateAll((list) =>
        list.map((row) => {
          const cells = Array.from(row.querySelectorAll('td'), (cell) => cell.innerText.trim());
          return `${cells[0]}|${cells[1]}`;
        }),
      );
      expect
        .soft(
          shownLines.filter((row) => !itemsInBase.has(row)),
          'SKU y producto',
        )
        .toEqual([]);

      await section(page, 'assets');
      await page.getByRole('tab', { name: 'Comodatos' }).click();
      const loanTable = page.getByRole('table', { name: 'Comodatos de equipos' });
      await expect(loanTable.locator('tbody tr').first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      await expect.soft(loanTable).not.toContainText('Cargando');
      const shownLoans = (
        await loanTable.locator('tbody tr td:first-child').allInnerTexts()
      ).sort();
      const loansInBase = db(
        `SELECT i.sku || ' · ' || a.serial_number FROM asset_loan_assignments l
           JOIN serialized_assets a ON a.id = l.serialized_asset_id
           JOIN inventory_items i ON i.id = a.inventory_item_id`,
      )
        .map((row) => row[0]!)
        .sort();
      note(`Comodatos directo: ${JSON.stringify(shownLoans)} base ${JSON.stringify(loansInBase)}`);
      expect.soft(shownLoans, 'Comodatos').toEqual(loansInBase);
      const loanText = await loanTable.locator('tbody').innerText();
      note(`Comodatos, fila: ${loanText.split('\n')[0]?.replace(/\s+/g, ' ')}`);
      expect.soft(loanText.match(UUID) ?? [], 'identificadores en Comodatos').toEqual([]);
      await page.screenshot({ path: test.info().outputPath('directo-comodatos.png') });

      itemIds.set('DIR', await createItem('DIR'));
      const title = `Recepción directa ${run}`;
      const order = await orderFor([{ itemId: item('DIR'), quantity: 1 }], supplierRef, title);
      await section(page, 'purchasing');
      const requests = page.getByRole('table', { name: 'Solicitudes de compra' });
      await expect(requests.locator('tbody tr').first()).toBeVisible();
      await expect.soft(requests).not.toContainText('Cargando');
      expect.soft((await requests.innerText()).match(UUID) ?? [], 'lista de Compras').toEqual([]);
      await requests
        .getByRole('row')
        .filter({ hasText: title })
        .getByRole('button')
        .first()
        .click();
      const drawer = page.getByRole('dialog').last();
      const receive = drawer.getByRole('button', { name: 'Recibir', exact: true });
      const ordersTab = drawer.getByRole('tab', { name: /Órdenes/ });
      await expect(receive.or(ordersTab).first()).toBeVisible();
      if (!(await receive.isVisible())) await ordersTab.click();
      await receive.click();
      const serialField = drawer.getByRole('textbox', { name: /^Seriales/ });
      await expect.soft(serialField, 'pide el serial').toBeVisible();
      await page.waitForLoadState('networkidle');
      await pick(page, page.locator('#goods-receipt-destination'), code('B1'));
      const submitReceipt = drawer.getByRole('button', { name: 'Registrar recepción' });
      await expect.soft(submitReceipt, 'sin serial no se envía').toBeDisabled();
      const receiptText = (await drawer.innerText()).replace(/\s+/g, ' ');
      note(`recepción directa: ${receiptText.slice(0, 700)}`);
      expect.soft(receiptText).toContain(names.DIR);
      expect.soft(receiptText).toContain('Se esperaban 1 seriales; hay 0.');
      expect.soft(receiptText.match(UUID) ?? [], 'identificadores en la recepción').toEqual([]);
      await page.screenshot({ path: test.info().outputPath('directo-recepcion.png') });
      await serialField.fill(serialOf('F01'));
      const received = await submit(page, submitReceipt, `/purchasing/orders/${order.id}/receipts`);
      expect.soft(received.status).toBeLessThan(300);
      expect.soft(where(serialOf('F01'))).toBe('AVAILABLE@B1');
    });

    const equipment = (serial: string) => {
      const [id, status, subscriber, contract] = db(
        `SELECT id, current_status, COALESCE(subscriber_ref_id::text, '-'),
                COALESCE(contract_ref_id::text, '-')
           FROM serialized_assets WHERE serial_number = '${serial}'`,
      )[0]!;
      return { id: id!, status: status!, subscriber: subscriber!, contract: contract! };
    };
    const events = (serial: string) =>
      db(
        `SELECT e.event_type, COALESCE(e.from_status::text, '-'), e.to_status,
                COALESCE(e.notes, '-')
           FROM asset_lifecycle_events e JOIN serialized_assets a ON a.id = e.serialized_asset_id
          WHERE a.serial_number = '${serial}' ORDER BY e.created_at`,
      ).map(([type, from, to, notes]) => `${type} ${from}->${to} «${notes}»`);
    const loansOf = (serial: string) =>
      db(
        `SELECT l.subscriber_ref_id, CASE WHEN l.removed_at IS NULL THEN 'abierto' ELSE 'cerrado' END
           FROM asset_loan_assignments l JOIN serialized_assets a ON a.id = l.serialized_asset_id
          WHERE a.serial_number = '${serial}' ORDER BY l.created_at`,
      ).map(([subscriber, state]) => ({ subscriber: subscriber!, state: state! }));
    /** El cliente como lo escribe la pantalla: los cuatro primeros y últimos caracteres. */
    const shortRef = (id: string) => {
      const compact = id.replace(/-/g, '');
      return `${compact.slice(0, 4)}…${compact.slice(-4)}`;
    };
    /** Devolución en dos pasos por pantalla, hasta «En pruebas» en B1. */
    async function returnToTesting(key: keyof typeof names, sourceKey: string, serial: string) {
      for (const target of ['IN_TRANSIT', 'IN_TESTING'] as const) {
        const form = await fillReturn(target, key, sourceKey, serial);
        const reply = await submit(page, form.button, '/inventory/returns');
        expect(reply.status, target).toBeLessThan(300);
      }
      expect.soft(where(serial)).toBe('IN_TESTING@B1');
    }
    const toTechnician = (key: keyof typeof names, serial: string) =>
      ok('POST', '/inventory/transfers', {
        itemId: item(key),
        sourceLocationId: loc('B1'),
        destinationLocationId: loc('TEC'),
        quantity: 1,
        serialNumber: serial,
        handoffReference: 'ACTA-TECNICO',
      });

    const assetRowLocator = (scope: Page, serial: string) =>
      scope
        .getByRole('table', { name: 'Activos con serial' })
        .getByRole('row')
        .filter({ hasText: serial });
    const sheetOf = (scope: Page) => scope.getByTestId('serialized-asset-detail-drawer');
    const reviewDialog = (scope: Page, title: 'Terminar pruebas' | 'Terminar reparación') =>
      scope.getByRole('dialog', { name: title });
    async function openSheet(scope: Page, serial: string) {
      await assetRowLocator(scope, serial).getByRole('button', { name: 'Ver detalle' }).click();
      await expect(sheetOf(scope).getByText(serial).first()).toBeVisible();
    }
    async function openFromRow(scope: Page, serial: string, action: string) {
      await scope.getByRole('button', { name: `${action} del equipo ${serial}` }).click();
    }
    const finish = (scope: Page, dialogName: 'Terminar pruebas' | 'Terminar reparación') => {
      const dialog = reviewDialog(scope, dialogName);
      return {
        dialog,
        works: dialog.getByRole('radio', { name: /Funciona/ }),
        repair: dialog.getByRole('radio', { name: /Enviar a reparación/ }),
        notes: dialog.getByRole('textbox', { name: /Nota|Qué falla/ }),
        confirm: dialog.getByRole('button', {
          name: /^(Marcar como disponible|Enviar a reparación)$/,
        }),
      };
    };
    async function send(
      scope: Page,
      button: Locator,
      serial: string,
      action: 'finish-testing' | 'finish-repair',
    ) {
      return submit(scope, button, `/inventory/assets/${equipment(serial).id}/${action}`);
    }

    async function belowMinimum(key: keyof typeof names): Promise<boolean> {
      const reply = await raw('GET', '/inventory/items?belowMinimum=true&limit=50', await admin());
      expect(reply.status).toBe(200);
      const body = reply.data as Dict;
      const rows: Dict[] = Array.isArray(body) ? body : (body.data?.data ?? body.data ?? []);
      return rows.some((row) => row.id === item(key));
    }

    async function composerOption(key: keyof typeof names) {
      await section(page, 'issues');
      await page.getByRole('button', { name: 'Crear salida' }).first().click();
      await pick(page, page.locator('#issue-source'), code('B1'));
      await pick(page, page.locator('#issue-destination'), code('TEC'));
      await page.locator('#issue-catalog-search').fill(names[key]);
      const option = page.getByRole('button', { name: new RegExp(names[key]) }).first();
      await expect(option).toContainText('Disponible en origen');
      const text = (await option.innerText()).replace(/\s+/g, ' ');
      note(`pantalla Salidas: ${text}`);
      return text;
    }

    async function salidasTotal(key: keyof typeof names) {
      const reply = await raw(
        'GET',
        `/inventory/issues/pickable-items?sourceLocationId=${loc('B1')}&q=${encodeURIComponent(names[key])}&scope=catalog`,
        await admin(),
      );
      const body = reply.data as Dict;
      const rows: Dict[] = Array.isArray(body) ? body : (body.data?.data ?? body.data ?? []);
      return Number(rows.find((entry) => entry.itemId === item(key))?.totalAvailable);
    }

    const [q1, q2] = [serialOf('Q01'), serialOf('Q02')];
    let firstSubscriber = '';

    await step('32. Instalado a un cliente y devuelto: «En pruebas» no es disponible', async () => {
      // La orden de instalación solo ofrece equipos de la categoría «CPE», que toda empresa trae.
      itemIds.set(
        'REV',
        await createItem('REV', names.REV, { categoryId: (await installationCategory()).id }),
      );
      await purchase(
        [{ itemId: item('REV'), quantity: 2, serialNumbers: [q1, q2] }],
        loc('B1'),
        supplierRef,
      );
      await toTechnician('REV', q1);
      await installByWorkOrder('REV', q1, 'CL3', 5);
      firstSubscriber = equipment(q1).subscriber;
      expect.soft(equipment(q1).status).toBe('INSTALLED_COMODATO');
      expect.soft(loansOf(q1)).toEqual([{ subscriber: firstSubscriber, state: 'abierto' }]);
      // En el sitio del cliente tampoco cuenta.
      expect.soft((await matchesBase('REV', '32 instalado')).total.available).toBe(1);

      await returnToTesting('REV', 'CL3', q1);
      expect.soft(loansOf(q1)).toEqual([{ subscriber: firstSubscriber, state: 'cerrado' }]);
      expect
        .soft(equipment(q1).subscriber, 'la devolución aún guarda el cliente')
        .toBe(firstSubscriber);
      const figures = await matchesBase('REV', '32 en pruebas');
      // El sitio del primer cliente queda en cero: no suma.
      expect.soft(figures.total).toEqual({ onHand: 2, reserved: 0, available: 1, unavailable: 1 });
      const text = await existencesRow('REV');
      expect.soft(text).toContain('1 disponible');
      expect.soft(text).toContain('1 no disponible');
    });

    await step('33. «Terminar pruebas» con «Funciona» desde la ficha', async () => {
      const note33 = 'Enciende y enlaza';
      const movements = count('stock_movements');
      await section(page, 'assets');
      await openSheet(page, q1);
      await sheetOf(page).getByRole('button', { name: 'Terminar pruebas' }).click();
      const review = finish(page, 'Terminar pruebas');
      await expect(review.dialog).toBeVisible();
      await expect
        .soft(review.dialog.getByRole('button', { name: 'Terminar pruebas', exact: true }))
        .toBeDisabled();
      await review.works.check();
      await review.notes.fill(note33);
      const reply = await send(page, review.confirm, q1, 'finish-testing');
      expect(reply.status).toBe(200);
      await expect.soft(review.dialog).toBeHidden();
      await expect
        .soft(page.getByText('El equipo quedó disponible reacondicionado.'))
        .toBeVisible();
      await expect.soft(sheetOf(page)).toContainText('Disponible reacondicionado');
      await expect.soft(sheetOf(page)).toContainText(note33);
      await expect
        .soft(sheetOf(page).getByRole('button', { name: 'Terminar pruebas' }))
        .toHaveCount(0);
      const custody = (
        await sheetOf(page).getByTestId('asset-detail-section-location').innerText()
      ).replace(/\s+/g, ' ');
      note(`ficha, custodia: ${custody}`);
      expect
        .soft(custody, 'el cliente anterior ya no figura')
        .not.toContain(shortRef(firstSubscriber));
      expect.soft(custody).not.toContain('Sitio del cliente');
      expect.soft(custody).not.toContain('Contrato');
      await page.screenshot({ path: test.info().outputPath('ficha-reacondicionado.png') });
      const focus = await page.evaluate(
        () =>
          `${document.activeElement?.tagName} ${document.activeElement?.textContent?.slice(0, 40)}`,
      );
      note(`foco tras cerrar el diálogo: ${focus}`);
      expect.soft(focus.startsWith('BODY'), 'el foco no se pierde').toBe(false);

      expect
        .soft(equipment(q1))
        .toMatchObject({ status: 'AVAILABLE_REFURBISHED', subscriber: '-', contract: '-' });
      const detail = await ok('GET', `/inventory/assets/${equipment(q1).id}`);
      expect.soft(detail.subscriberRefId ?? null).toBeNull();
      note(`eventos ${q1}: ${JSON.stringify(events(q1))}`);
      expect
        .soft(events(q1).filter((e) => e.includes('IN_TESTING->AVAILABLE_REFURBISHED')))
        .toEqual([`REFURBISHED IN_TESTING->AVAILABLE_REFURBISHED «${note33}»`]);
      expect.soft(count('stock_movements'), 'no mueve existencias').toBe(movements);
      const figures = await matchesBase('REV', '33');
      expect.soft(figures.total).toEqual({ onHand: 2, reserved: 0, available: 2, unavailable: 0 });
      const text = await existencesRow('REV');
      expect.soft(text).toContain('2 unidades');
      expect.soft(text).not.toContain('no disponible');
    });

    await step('34. El mismo equipo sale a un técnico y se instala a otro cliente', async () => {
      // Salida y despacho por pantalla.
      await issueAndDispatch(page, code('B1'), code('TEC'), names.REV, q1);
      expect.soft(where(q1)).toBe('ASSIGNED_TO_TECHNICIAN@TEC');

      // La visita y la orden del segundo cliente se crean por API; el equipo lo registra el técnico
      // en su pantalla.
      const { orderId, subscriberId } = await createInstallOrder(7);
      expect(subscriberId).not.toBe(firstSubscriber);
      const context = await browser.newContext();
      const screen = await context.newPage();
      screen.setDefaultTimeout(20_000);
      try {
        await signIn(screen, tech.email, tech.password);
        await screen.goto(`${PORTAL}/dashboard/operations?executionOrderId=${orderId}`);
        await screen.getByRole('button', { name: 'Iniciar ejecución' }).click();
        const material = screen.getByRole('button', {
          name: /^Registrar equipos instalados en el sitio del cliente/,
        });
        await expect(material).toBeVisible();
        await material.click();
        const region = screen.getByRole('region', {
          name: 'Registrar equipos instalados en el sitio del cliente',
        });
        await region.getByRole('radio', { name: new RegExp(q1) }).click();
        await screen.screenshot({ path: test.info().outputPath('tecnico-registra-equipo.png') });
        const registered = await submit(
          screen,
          region.getByRole('button', { name: 'Registrar equipo' }),
          `/tasks/execution-orders/${orderId}/item-usage`,
        );
        expect.soft(registered.status).toBeLessThan(300);
      } finally {
        await context.close();
      }
      await confirmInstall(orderId, subscriberId, 'CL4');
      expect.soft(where(q1)).toBe('INSTALLED_COMODATO@CL4');
      expect.soft(equipment(q1).subscriber).toBe(subscriberId);
      expect.soft(loansOf(q1)).toEqual([
        { subscriber: firstSubscriber, state: 'cerrado' },
        { subscriber: subscriberId, state: 'abierto' },
      ]);

      await section(page, 'assets');
      await page.getByRole('tab', { name: 'Comodatos' }).click();
      const rows = page
        .getByRole('table', { name: 'Comodatos de equipos' })
        .getByRole('row')
        .filter({ hasText: q1 });
      await expect(rows).toHaveCount(2);
      const texts = (await rows.allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
      note(`Comodatos de ${q1}: ${JSON.stringify(texts)}`);
      expect.soft(texts.find((t) => t.includes(shortRef(firstSubscriber)))).toContain('Cerrado');
      expect.soft(texts.find((t) => t.includes(shortRef(subscriberId)))).toContain('Abierto');
      const after = await matchesBase('REV', '34');
      expect.soft(after.total).toEqual({ onHand: 2, reserved: 0, available: 1, unavailable: 1 });
    });

    const [z1, z2, z3, z4, z5] = ['Z01', 'Z02', 'Z03', 'Z04', 'Z05'].map(serialOf) as [
      string,
      string,
      string,
      string,
      string,
    ];

    await step(
      '35. Reparación: exige nota, no cuenta como disponible y vuelve al terminar',
      async () => {
        itemIds.set('REP', await createItem('REP', names.REP, { minimumStock: 5 }));
        await purchase(
          [{ itemId: item('REP'), quantity: 5, serialNumbers: [z1, z2, z3, z4, z5] }],
          loc('B1'),
          supplierRef,
        );
        await toTechnician('REP', z1);
        await returnToTesting('REP', 'TEC', z1);

        await section(page, 'assets');
        await openFromRow(page, z1, 'Terminar pruebas');
        let review = finish(page, 'Terminar pruebas');
        await review.repair.check();
        await expect.soft(review.confirm, 'sin nota no se envía').toBeDisabled();
        await review.notes.fill('   ');
        await expect.soft(review.confirm, 'solo espacios tampoco').toBeDisabled();
        const bare = await raw(
          'POST',
          `/inventory/assets/${equipment(z1).id}/finish-testing`,
          await admin(),
          { outcome: 'NEEDS_REPAIR' },
        );
        note(`reparación sin nota por API: HTTP ${bare.status} ${bare.message}`);
        expect.soft(bare.status).toBe(400);
        await review.notes.fill('Puerto WAN sin señal');
        await page.screenshot({ path: test.info().outputPath('enviar-a-reparacion.png') });
        expect((await send(page, review.confirm, z1, 'finish-testing')).status).toBe(200);
        expect.soft(equipment(z1).status).toBe('IN_REPAIR');
        expect
          .soft(events(z1).filter((e) => e.includes('IN_TESTING->IN_REPAIR')))
          .toEqual(['STATUS_CHANGED IN_TESTING->IN_REPAIR «Puerto WAN sin señal»']);
        await expect.soft(assetRowLocator(page, z1)).toContainText('En reparación');

        let figures = await matchesBase('REP', '35 en reparación');
        expect
          .soft(figures.total)
          .toEqual({ onHand: 5, reserved: 0, available: 4, unavailable: 1 });
        const text = await existencesRow('REP');
        for (const part of ['5 unidades', '4 disponibles', '1 no disponible', 'Bajo mínimo']) {
          expect.soft(text, part).toContain(part);
        }
        expect.soft(await belowMinimum('REP'), 'Catálogo bajo mínimo en reparación').toBe(true);
        expect.soft(await salidasTotal('REP')).toBe(4);
        expect.soft(await composerOption('REP')).toMatch(/Disponible en origen: 4 unidad/i);
        const lotId = db(
          `SELECT lot_id FROM serialized_assets WHERE serial_number = '${z1}'`,
        )[0]![0];
        const { idempotencyKey: _, ...template } = issueTemplate;
        const forced = await raw('POST', '/inventory/issues', await admin(), {
          ...template,
          lines: [
            { itemId: item('REP'), requestedQty: 1, serializedAssetIds: [equipment(z1).id], lotId },
          ],
        });
        note(`salida forzada del equipo en reparación: HTTP ${forced.status} ${forced.message}`);
        expect.soft(forced.status).toBeGreaterThanOrEqual(400);

        await section(page, 'assets');
        await openSheet(page, z1);
        await sheetOf(page).getByRole('button', { name: 'Terminar reparación' }).click();
        review = finish(page, 'Terminar reparación');
        await review.notes.fill('Se cambió el puerto');
        expect((await send(page, review.confirm, z1, 'finish-repair')).status).toBe(200);
        await expect.soft(sheetOf(page)).toContainText('Disponible reacondicionado');
        await expect.soft(sheetOf(page)).toContainText('Se cambió el puerto');
        expect
          .soft(equipment(z1))
          .toMatchObject({ status: 'AVAILABLE_REFURBISHED', subscriber: '-', contract: '-' });
        expect
          .soft(events(z1).filter((e) => e.startsWith('REPAIRED')))
          .toEqual(['REPAIRED IN_REPAIR->AVAILABLE_REFURBISHED «Se cambió el puerto»']);
        figures = await matchesBase('REP', '35 reparado');
        expect
          .soft(figures.total)
          .toEqual({ onHand: 5, reserved: 0, available: 5, unavailable: 0 });
        expect.soft(await belowMinimum('REP'), 'Catálogo ya no lo marca').toBe(false);
        expect.soft(await salidasTotal('REP')).toBe(5);

        await fillSale('REP', 'B1', null, z1);
        const sale = await submit(page, saleButton(), '/inventory/movements/sale');
        expect.soft(sale.status, 'venta del reparado').toBeLessThan(300);
        expect.soft(equipment(z1).status).toBe('SOLD');
        figures = await matchesBase('REP', '35 vendido');
        expect
          .soft(figures.total)
          .toEqual({ onHand: 4, reserved: 0, available: 4, unavailable: 0 });
      },
    );

    await step('36. Dos personas: la segunda pantalla recibe el aviso y se recarga', async () => {
      await toTechnician('REP', z2);
      await returnToTesting('REP', 'TEC', z2);
      const context = await browser.newContext();
      const second = await context.newPage();
      second.setDefaultTimeout(20_000);
      try {
        await signIn(second, approver.email, approver.password);
        await section(second, 'assets');
        await openSheet(second, z2);
        await expect(
          sheetOf(second).getByRole('button', { name: 'Terminar pruebas' }),
        ).toBeVisible();
        const before = events(z2).length;

        await section(page, 'assets');
        await openFromRow(page, z2, 'Terminar pruebas');
        const first = finish(page, 'Terminar pruebas');
        await first.works.check();
        expect((await send(page, first.confirm, z2, 'finish-testing')).status).toBe(200);

        await sheetOf(second).getByRole('button', { name: 'Terminar pruebas' }).click();
        const stale = finish(second, 'Terminar pruebas');
        await stale.repair.check();
        await stale.notes.fill('Intento desde una pantalla vieja');
        const reply = await send(second, stale.confirm, z2, 'finish-testing');
        expect.soft(reply.status).toBe(409);
        await expect
          .soft(stale.dialog.getByRole('alert'))
          .toContainText('Este equipo no está en pruebas. Actualiza la ficha para ver su estado.');
        await expect.soft(stale.confirm).toBeDisabled();
        await second.screenshot({ path: test.info().outputPath('segunda-persona.png') });
        await stale.dialog.getByRole('button', { name: 'Cerrar', exact: true }).last().click();
        await expect.soft(stale.dialog).toBeHidden();
        await expect.soft(sheetOf(second)).toContainText('Disponible reacondicionado');
        await expect
          .soft(sheetOf(second).getByRole('button', { name: 'Terminar pruebas' }))
          .toHaveCount(0);
        await second.keyboard.press('Escape');
        await expect.soft(assetRowLocator(second, z2)).toContainText('Disponible reacondicionado');
        note(`eventos ${z2}: ${JSON.stringify(events(z2))}`);
        expect.soft(events(z2).length, 'un solo evento').toBe(before + 1);
        expect.soft(events(z2).filter((e) => e.includes(' IN_TESTING->'))).toHaveLength(1);
        expect.soft(equipment(z2).status).toBe('AVAILABLE_REFURBISHED');
      } finally {
        await context.close();
      }
    });

    await step('37. Con una baja pendiente no se terminan las pruebas', async () => {
      await toTechnician('REP', z3);
      await returnToTesting('REP', 'TEC', z3);
      const request = await requestWriteOff({
        locationKey: 'B1',
        serial: z3,
        reason: /P[eé]rdida|Perdid/i,
      });
      expect(request.status).toBe(201);
      const before = events(z3).length;
      const message = 'Este equipo tiene una baja pendiente. Resuélvela primero.';
      await section(page, 'assets');
      await openFromRow(page, z3, 'Terminar pruebas');
      const review = finish(page, 'Terminar pruebas');
      await review.works.check();
      expect.soft((await send(page, review.confirm, z3, 'finish-testing')).status).toBe(409);
      await expect.soft(review.dialog.getByRole('alert')).toContainText(message);
      await page.screenshot({ path: test.info().outputPath('baja-pendiente.png') });
      await review.dialog.getByRole('button', { name: 'Cerrar', exact: true }).last().click();
      expect.soft(equipment(z3).status).toBe('IN_TESTING');
      expect.soft(events(z3).length, 'sin evento').toBe(before);
      await expect.soft(assetRowLocator(page, z3)).toContainText('En pruebas');

      // Se rechaza la baja (API) y dos cierres a la vez (API) dejan uno solo.
      await ok(
        'POST',
        `/inventory/write-offs/${request.data.id}/reject`,
        { notes: 'Apareció' },
        await tokenFor(approver.email, approver.password),
      );
      const path = `/inventory/assets/${equipment(z3).id}/finish-testing`;
      const token = await admin();
      const both = await Promise.all([
        raw('POST', path, token, { outcome: 'WORKS' }),
        raw('POST', path, token, { outcome: 'WORKS' }),
      ]);
      note(`dos cierres simultáneos: ${both.map((r) => r.status).join(' / ')}`);
      expect.soft(both.map((r) => r.status).sort()).toEqual([200, 409]);
      expect.soft(events(z3).filter((e) => e.includes(' IN_TESTING->'))).toHaveLength(1);
    });

    await step('38. Sin permiso de gestión: no ve las acciones y la API responde 403', async () => {
      for (const serial of [z4, z5]) {
        await toTechnician('REP', serial);
        await returnToTesting('REP', 'TEC', serial);
      }
      // Preparación por API: el quinto pasa a reparación.
      await ok('POST', `/inventory/assets/${equipment(z5).id}/finish-testing`, {
        outcome: 'NEEDS_REPAIR',
        notes: 'Preparación',
      });
      const reader = await createAccount('consulta', 'AUDITOR', 'Acceso estándar Auditoría');
      const readerToken = await tokenFor(reader.email, reader.password);
      const effective = JSON.stringify(
        await ok('GET', '/access-control/me/effective-permissions', undefined, readerToken),
      );
      note(
        `consulta: lee=${effective.includes('inventory.stock.read')} gestiona=${effective.includes('inventory.stock.manage')}`,
      );
      expect.soft(effective).toContain('inventory.stock.read');
      expect.soft(effective).not.toContain('inventory.stock.manage');

      await section(page, 'assets');
      await expect
        .soft(page.getByRole('button', { name: `Terminar pruebas del equipo ${z4}` }))
        .toBeVisible();
      await expect
        .soft(page.getByRole('button', { name: `Terminar reparación del equipo ${z5}` }))
        .toBeVisible();

      const before = [...events(z4), ...events(z5)];
      const context = await browser.newContext();
      const screen = await context.newPage();
      screen.setDefaultTimeout(20_000);
      try {
        await signIn(screen, reader.email, reader.password);
        await section(screen, 'assets');
        await expect.soft(assetRowLocator(screen, z4)).toBeVisible();
        await expect.soft(assetRowLocator(screen, z5)).toBeVisible();
        await expect
          .soft(screen.getByRole('button', { name: /^Terminar (pruebas|reparación)/ }))
          .toHaveCount(0);
        for (const serial of [z4, z5]) {
          await openSheet(screen, serial);
          await expect
            .soft(sheetOf(screen).getByRole('button', { name: /^Terminar (pruebas|reparación)$/ }))
            .toHaveCount(0);
          await screen.keyboard.press('Escape');
          await expect(sheetOf(screen)).toBeHidden();
        }
        await screen.screenshot({ path: test.info().outputPath('solo-consulta.png') });
      } finally {
        await context.close();
      }

      for (const [who, token] of [
        ['consulta', readerToken],
        ['técnico', await tokenFor(tech.email, tech.password)],
      ] as const) {
        const testing = await raw(
          'POST',
          `/inventory/assets/${equipment(z4).id}/finish-testing`,
          token,
          { outcome: 'WORKS' },
        );
        const repair = await raw(
          'POST',
          `/inventory/assets/${equipment(z5).id}/finish-repair`,
          token,
          {},
        );
        note(`API ${who}: finish-testing ${testing.status} finish-repair ${repair.status}`);
        expect.soft([testing.status, repair.status], who).toEqual([403, 403]);
      }
      const anonymous = await raw(
        'POST',
        `/inventory/assets/${equipment(z4).id}/finish-testing`,
        null,
        { outcome: 'WORKS' },
      );
      note(`API sin sesión: ${anonymous.status}`);
      expect.soft(anonymous.status).toBe(401);

      // La otra empresa no alcanza estos equipos ni con su sesión ni señalando a esta.
      const [testingId, repairId] = [equipment(z4).id, equipment(z5).id];
      const otherToken = await asTenant(SECOND, async () => {
        const token = await admin();
        const testing = await raw('POST', `/inventory/assets/${testingId}/finish-testing`, token, {
          outcome: 'WORKS',
        });
        const repair = await raw('POST', `/inventory/assets/${repairId}/finish-repair`, token, {});
        note(`API otra empresa: finish-testing ${testing.status} finish-repair ${repair.status}`);
        expect.soft([testing.status, repair.status], 'otra empresa').toEqual([404, 404]);
        return token;
      });
      const crossed = await raw(
        'POST',
        `/inventory/assets/${testingId}/finish-testing`,
        otherToken,
        { outcome: 'WORKS' },
      );
      note(`API sesión de otra empresa con la cabecera de esta: ${crossed.status}`);
      // Con una sesión verificada la empresa sale del token y la cabecera se ignora
      // (tenant.middleware.ts): busca en su propio esquema y no lo encuentra.
      expect.soft(crossed.status, 'cabecera cruzada').toBe(404);
      expect.soft([...events(z4), ...events(z5)], 'nada cambió').toEqual(before);
      expect
        .soft([equipment(z4).status, equipment(z5).status])
        .toEqual(['IN_TESTING', 'IN_REPAIR']);
    });

    await step('39. Diálogos a 390 px, claro y oscuro: foco, recortes y contraste', async () => {
      // El equipo en pruebas de la recepción pasa a cuarentena para ver el aviso de ubicación.
      await ok('POST', '/inventory/transfers', {
        itemId: item('PRU'),
        sourceLocationId: loc('B2'),
        destinationLocationId: loc('CUAR'),
        quantity: 1,
        serialNumber: p1,
        handoffReference: 'ACTA-CUARENTENA',
      });
      await page.setViewportSize({ width: 390, height: 844 });
      try {
        for (const theme of ['claro', 'oscuro'] as const) {
          await section(page, 'assets');
          if (theme === 'oscuro') {
            await page
              .getByRole('button', { name: 'Cambiar a tema oscuro' })
              .filter({ visible: true })
              .click();
          }
          await expect
            .soft(page.locator('html'))
            .toHaveClass(theme === 'oscuro' ? /dark/ : /^(?!.*\bdark\b)/);
          for (const [label, serial, action, variant] of [
            ['pruebas', z4, 'Terminar pruebas', 'reparar'],
            ['reparacion', z5, 'Terminar reparación', ''],
            ['aviso-ubicacion', p1, 'Terminar pruebas', 'funciona'],
          ] as const) {
            const trigger = page
              .getByRole('button', { name: `${action} del equipo ${serial}` })
              .filter({ visible: true });
            await trigger.click();
            const review = finish(page, action);
            await expect(review.dialog).toBeVisible();
            const initial = await page.evaluate(() =>
              Boolean(document.activeElement?.closest('[role="dialog"]')),
            );
            expect.soft(initial, `${theme} ${label}: foco inicial dentro`).toBe(true);
            if (variant === 'reparar') await review.repair.check();
            if (variant === 'funciona') {
              await review.works.check();
              await expect
                .soft(review.dialog)
                .toContainText('No quedará disponible en esa ubicación');
            }
            await page.waitForTimeout(600);
            const layout = await review.dialog.evaluate((dialog) => {
              const box = dialog.getBoundingClientRect();
              const clipped = Array.from(
                dialog.querySelectorAll('button, legend, label, p, h2, span'),
              )
                .filter((node) => {
                  const element = node as HTMLElement;
                  const style = getComputedStyle(element);
                  if (element.clientWidth <= 1 || style.display === 'inline') return false;
                  return (
                    element.scrollWidth > element.clientWidth + 1 && style.overflowX !== 'visible'
                  );
                })
                .map((node) => (node.textContent ?? '').slice(0, 40));
              return {
                left: Math.round(box.left),
                right: Math.round(box.right),
                top: Math.round(box.top),
                bottom: Math.round(box.bottom),
                overflowX: dialog.scrollWidth - dialog.clientWidth,
                document: document.documentElement.scrollWidth,
                clipped,
              };
            });
            note(`390 ${theme} ${label}: ${JSON.stringify(layout)}`);
            expect.soft(layout.left, `${theme} ${label}: izquierda`).toBeGreaterThanOrEqual(0);
            expect.soft(layout.right, `${theme} ${label}: derecha`).toBeLessThanOrEqual(390);
            expect.soft(layout.top, `${theme} ${label}: arriba`).toBeGreaterThanOrEqual(0);
            expect.soft(layout.bottom, `${theme} ${label}: abajo`).toBeLessThanOrEqual(844);
            expect
              .soft(layout.overflowX, `${theme} ${label}: sin desplazamiento lateral`)
              .toBeLessThanOrEqual(0);
            expect.soft(layout.document).toBeLessThanOrEqual(390);
            expect.soft(layout.clipped, `${theme} ${label}: textos recortados`).toEqual([]);
            await page.screenshot({
              path: test.info().outputPath(`dialogo-${label}-390-${theme}.png`),
            });
            const axe = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
            const violations = axe.violations.map(
              (v) =>
                `${v.id}(${v.impact}) ${v.nodes
                  .map((n) => n.target.join(' '))
                  .join(', ')
                  .slice(0, 200)}`,
            );
            note(
              `390 ${theme} ${label}: axe ${JSON.stringify(violations)}; contraste incompleto ${axe.incomplete.filter((v) => v.id === 'color-contrast').flatMap((v) => v.nodes).length}`,
            );
            expect.soft(violations, `${theme} ${label}: axe`).toEqual([]);

            const trail: string[] = [];
            for (let index = 0; index < 8; index += 1) {
              await page.keyboard.press('Tab');
              trail.push(
                await page.evaluate(() => {
                  const active = document.activeElement as HTMLElement | null;
                  if (!active?.closest('[role="dialog"]')) return 'FUERA';
                  const style = getComputedStyle(active);
                  const ring =
                    style.boxShadow !== 'none' ||
                    (style.outlineStyle !== 'none' && style.outlineWidth !== '0px');
                  const name =
                    active.getAttribute('aria-label') ??
                    active.closest('label')?.textContent ??
                    active.textContent ??
                    active.tagName;
                  return `${name.trim().slice(0, 24) || active.tagName}${ring ? '' : ' (sin anillo en el propio elemento)'}`;
                }),
              );
            }
            note(`390 ${theme} ${label}: recorrido con Tab ${JSON.stringify(trail)}`);
            expect
              .soft(
                trail.filter((t) => t === 'FUERA'),
                `${theme} ${label}: foco atrapado`,
              )
              .toEqual([]);
            await page.screenshot({
              path: test.info().outputPath(`dialogo-${label}-390-${theme}-foco.png`),
            });
            await page.keyboard.press('Escape');
            await expect.soft(review.dialog).toBeHidden();
            await expect.soft(trigger, `${theme} ${label}: el foco vuelve al botón`).toBeFocused();
          }
          await page.screenshot({ path: test.info().outputPath(`activos-390-${theme}.png`) });
          expect
            .soft(await page.evaluate(() => document.documentElement.scrollWidth))
            .toBeLessThanOrEqual(390);
        }
      } finally {
        const back = page
          .getByRole('button', { name: 'Cambiar a tema claro' })
          .filter({ visible: true });
        if (await back.count()) await back.click();
        await page.setViewportSize({ width: 1440, height: 900 });
      }
      expect
        .soft(
          [equipment(z4).status, equipment(z5).status, equipment(p1).status],
          'abrir y cerrar no cambia nada',
        )
        .toEqual(['IN_TESTING', 'IN_REPAIR', 'IN_TESTING']);
    });

    await step('40. Filtro «Estado» en Activos', async () => {
      const table = page.getByRole('table', { name: 'Activos con serial' });
      const rows = table.locator('tbody tr');
      const serialsShown = async () =>
        (await rows.locator('td:first-child').allInnerTexts()).map((t) => t.trim()).sort();
      const inBase = (status: string) =>
        db(
          `SELECT serial_number FROM serialized_assets ${status ? `WHERE current_status = '${status}'` : ''}`,
        )
          .map((row) => row[0]!)
          .sort();
      await section(page, 'assets');
      for (const [label, status] of [
        ['En pruebas', 'IN_TESTING'],
        ['En reparación', 'IN_REPAIR'],
        ['Disponible reacondicionado', 'AVAILABLE_REFURBISHED'],
        ['Instalado en comodato', 'INSTALLED_COMODATO'],
        ['Todos los estados', ''],
      ] as const) {
        await chooseSelectOption(page, page, /^Estado/, label);
        const expected = inBase(status);
        const more = page.getByRole('button', { name: 'Cargar más' });
        // La primera página (20) del filtro elegido, antes de pedir más.
        await expect
          .poll(
            async () => (await serialsShown()).filter((serial) => expected.includes(serial)).length,
          )
          .toBe(Math.min(expected.length, 20));
        await expect.poll(() => rows.count()).toBe(Math.min(expected.length, 20));
        let loaded = Math.min(expected.length, 20);
        while (loaded < expected.length) {
          await more.click();
          loaded = Math.min(expected.length, loaded + 20);
          await expect.poll(() => rows.count(), { message: label }).toBe(loaded);
          await page.waitForLoadState('networkidle');
        }
        await expect(more).toHaveCount(0);
        await expect.poll(serialsShown, { message: label }).toEqual(expected);
        note(
          `filtro «${label}»: pantalla ${(await serialsShown()).length}, base ${expected.length}, URL ${new URL(page.url()).search}`,
        );
      }
      await chooseSelectOption(page, page, /^Estado/, 'Ordenado');
      await expect.soft(page.getByText('Sin equipos en este estado')).toBeVisible();

      // El filtro viaja en la URL y sobrevive a recargar.
      await chooseSelectOption(page, page, /^Estado/, 'En reparación');
      await expect.poll(serialsShown).toEqual(inBase('IN_REPAIR'));
      await page.reload();
      await page.waitForLoadState('networkidle');
      await expect
        .soft(page.getByRole('combobox', { name: /^Estado/ }))
        .toContainText('En reparación');
      await expect.poll(serialsShown).toEqual([z5]);
      await page.screenshot({ path: test.info().outputPath('filtro-reparacion.png') });

      // Al terminar desde la fila filtrada, el equipo sale de la lista y el foco va al filtro.
      await openFromRow(page, z5, 'Terminar reparación');
      const review = finish(page, 'Terminar reparación');
      expect((await send(page, review.confirm, z5, 'finish-repair')).status).toBe(200);
      await expect.soft(page.getByText('Sin equipos en este estado')).toBeVisible();
      await expect
        .soft(page.getByRole('combobox', { name: /^Estado/ }), 'foco en el filtro')
        .toBeFocused();
      expect.soft(equipment(z5).status).toBe('AVAILABLE_REFURBISHED');
      const figures = await matchesBase('REP', '40 final');
      expect.soft(figures.total).toEqual({ onHand: 4, reserved: 0, available: 3, unavailable: 1 });
    });

    note('\n=== Resumen');
    for (const entry of results) {
      note(`${entry.ok ? 'OK   ' : 'FALLA'} ${entry.step}${entry.ok ? '' : ` :: ${entry.detail}`}`);
    }
    await test.info().attach('recorrido.log', { body: log.join('\n'), contentType: 'text/plain' });
  });
});
