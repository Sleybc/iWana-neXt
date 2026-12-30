/**
 * Pestaña «Seguimiento» de la ficha de oportunidad con API, base y portal reales
 * (docs/specs/2026-12-24-mod05-ficha-oportunidad-seguimiento.md).
 *
 * Lo que la red simulada no ve: persistencia del próximo contacto, rechazos de la API, paginación
 * y agrupación del historial servidas por el backend, hechos de responsable, origen, autorizaciones
 * y visitas, etapas cerradas y permisos. Empresa desechable y datos sintéticos.
 *
 * Capturas opcionales: `E2E_SEGUIMIENTO_CAPTURES_DIR`.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import {
  expect,
  request,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
} from '@playwright/test';
import { platformAccessToken } from '../../scripts/lib/platform-session.mjs';
import { provisionTenantAdminAccess } from '../../scripts/lib/tenant-admin-recovery.mjs';
import {
  allowDisposableTenantSetup,
  rethrowAfterCleanup,
  retireDisposableTenant,
} from './helpers/disposable-tenant';
import { seedPortalSession } from './helpers/portal-session';
import { chooseSelectOption } from './helpers/select-option';

type PgClient = {
  connect(): Promise<void>;
  end(): Promise<void>;
  query(sql: string, values?: unknown[]): Promise<{ rowCount: number | null }>;
};
type Dict = Record<string, unknown>;
type Tenant = { id: string; slug: string; schemaName: string; status: string };
type Actor = { id: string; name: string; token: string };
type TimelineEvent = Dict & { kind: string; id: string; type?: string; sectionLabels?: string[] };
type TimelinePage = {
  data: { events: TimelineEvent[] };
  meta: { page: number; limit: number; total: number; totalPages: number };
};

const fromDatabase = createRequire(resolve(process.cwd(), 'packages/database/package.json'));
const PgClientConstructor = (fromDatabase('pg') as { Client: new (config: Dict) => PgClient })
  .Client;

const API_BASE_URL = process.env.API_BASE_URL ?? 'http://127.0.0.1:3000';
const API_PREFIX = '/api/v1';
const RUN_ID = randomUUID().replace(/-/gu, '').slice(0, 12);
const TENANT_SLUG = `srqa-mod05-seg-${RUN_ID}`;
const ADMIN_EMAIL = `srqa-mod05-seg-${RUN_ID}@example.invalid`;
const PHONE = '3005550103';
const TIME_ZONE = 'America/Bogota';
const CAPTURES = process.env.E2E_SEGUIMIENTO_CAPTURES_DIR;
const RAW_VALUE =
  /\b(?:NO_CONTESTA|EXITOSO|REPROGRAMADO|NUMERO_INVALIDO|TELEFONO|PRESENCIAL|NUEVO_POTENCIAL|DESCARTADO|TRATAMIENTO_DATOS|ACEPTADO|SCHEDULED|RESCHEDULED|CANCELLED|SECTION_UPDATED|commercial_interest|undefined|null|NaN)\b|Invalid Date/u;

const missingLiveEnvironment = [
  !process.env.DB_NAME?.trim() ? 'DB_NAME' : null,
  !process.env.DB_USER?.trim() ? 'DB_USER' : null,
  !process.env.DB_PASSWORD?.trim() ? 'DB_PASSWORD' : null,
  !(process.env.E2E_PLATFORM_EMAIL?.trim() || process.env.PLATFORM_SUPER_ADMIN_EMAIL?.trim())
    ? 'E2E_PLATFORM_EMAIL o PLATFORM_SUPER_ADMIN_EMAIL'
    : null,
  !(process.env.E2E_PLATFORM_PASSWORD?.trim() || process.env.PLATFORM_SUPER_ADMIN_PASSWORD?.trim())
    ? 'E2E_PLATFORM_PASSWORD o PLATFORM_SUPER_ADMIN_PASSWORD'
    : null,
].filter((name): name is string => name !== null);

let api: APIRequestContext | undefined;
let db: PgClient | undefined;
let platformToken: string | undefined;
let tenantId: string | undefined;
let tenantSchema = '';
let admin: Actor;
let advisor: Actor;
let technician: Actor;
let readerWithPhone: Actor;
let readerWithoutPhone: Actor;

// ---------------------------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------------------------

function required(value: string | undefined, key: string): string {
  if (!value) throw new Error(`Falta configurar ${key} para el E2E real.`);
  return value;
}

const headers = (token: string): Record<string, string> => ({
  Authorization: `Bearer ${token}`,
  'X-Tenant-Slug': TENANT_SLUG,
});

async function call<T = Dict>(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  data?: unknown,
  token: string = admin.token,
  extra: Record<string, string> = {},
): Promise<{ status: number; code: string | null; body: T; data: T }> {
  const response = await api!.fetch(`${API_PREFIX}${path}`, {
    method,
    headers: { ...headers(token), ...extra },
    ...(data !== undefined ? { data } : {}),
  });
  const body = (await response.json().catch(() => ({}))) as { code?: unknown; data?: unknown };
  return {
    status: response.status(),
    code: typeof body.code === 'string' ? body.code : null,
    body: body as T,
    data: (body.data !== undefined ? body.data : body) as T,
  };
}

async function ok<T = Dict>(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  data?: unknown,
  extra: Record<string, string> = {},
): Promise<T> {
  const result = await call<T>(method, path, data, admin.token, extra);
  expect(
    result.status >= 200 && result.status < 300,
    `API ${method} ${path}: HTTP ${result.status} ${JSON.stringify(result.body).slice(0, 400)}`,
  ).toBe(true);
  return result.data;
}

async function createUser(
  role: 'SALES' | 'TECHNICIAN',
  lastName: string,
  profileName: string | null,
  permissionKeys?: string[],
): Promise<Actor> {
  const email = `${lastName.toLowerCase()}-${RUN_ID}@example.invalid`;
  const password = `Qa9!${randomBytes(18).toString('hex')}`;
  const created = await ok<{ id: string }>(
    'POST',
    '/users',
    {
      email,
      password,
      role,
      firstName: 'Seg',
      lastName,
      mfaRequired: false,
      ...(role === 'TECHNICIAN' ? { isOperationalResource: true } : {}),
    },
    { 'Idempotency-Key': randomUUID() },
  );
  await ok(
    'PATCH',
    `/users/${created.id}`,
    { status: 'ACTIVE' },
    { 'Idempotency-Key': randomUUID() },
  );
  let profileId: string;
  if (permissionKeys) {
    profileId = (
      await ok<{ id: string }>('POST', '/access-control/profiles', {
        name: `Perfil ${lastName} ${RUN_ID}`,
        description: 'Solo lectura sintética para la prueba de Seguimiento.',
        baseRoleConstraint: role,
        purpose: 'Perfil sintético de prueba E2E para verificar la ficha en solo lectura.',
        permissionKeys,
      })
    ).id;
  } else {
    const profiles = await ok<Dict[]>('GET', '/access-control/profiles');
    profileId = String(profiles.find((item) => item['name'] === profileName)?.['id']);
  }
  await ok('PUT', `/access-control/users/${created.id}/profiles`, { profileIds: [profileId] });
  const session = await call<{ accessToken: string }>('POST', '/auth/login', { email, password });
  expect(session.status, `login de ${lastName}`).toBe(200);
  return { id: created.id, name: `Seg ${lastName}`, token: session.data.accessToken };
}

/** Oportunidad sintética con teléfono principal (salvo que se pida sin él). */
async function createExpediente(phone: string | null = PHONE) {
  const suffix = randomUUID().replace(/-/gu, '').slice(0, 8);
  const fullName = `Persona sintética ${suffix}`;
  const { id } = await ok<{ id: string }>('POST', '/crm/expedientes', {
    fullName,
    acquisitionChannel: 'WEB',
    customerSegment: 'RESIDENTIAL',
    sourceDetail: `Fixture de seguimiento ${suffix}`,
  });
  if (phone) await updateSection(id, 'contact', { phonePrimary: phone });
  return { id, fullName };
}

const updateSection = (id: string, section: string, data: Dict) =>
  ok('PATCH', `/crm/expedientes/${id}/sections/${section}`, { data });

/** Etapa y requisitos para coordinar una instalación (MOD05 §5.1). */
async function makeReadyToInstall(id: string): Promise<void> {
  await updateSection(id, 'identification', {
    personType: 'PERSONA_NATURAL',
    documentType: 'CC',
    documentNumber: '1000000001',
    firstName: 'Persona',
    lastName: 'Sintética',
  });
  await updateSection(id, 'location', {
    address: 'Calle sintética 1',
    municipality: 'Bogotá',
    department: 'Cundinamarca',
    stratum: 3,
  });
  await ok('POST', `/crm/expedientes/${id}/consents`, {
    consentType: 'TRATAMIENTO_DATOS',
    status: 'ACCEPTED',
    channel: 'TELEFONO',
    legalTextVersion: `qa-${RUN_ID}`,
  });
  // La ficha consulta el plan de interés en el catálogo: tiene que existir.
  const plan = await ok<{ id: string }>('POST', '/commercial/catalog/plans', {
    name: `Plan seguimiento ${randomUUID().slice(0, 8)}`,
    vatConcept: 'INTERNET_ACCESS',
    technology: 'FTTH',
    downloadSpeedMbps: 300,
    uploadSpeedMbps: 100,
    installationRule: 'ON_DEMAND',
  });
  // Viabilidad y etapa directas: el recorrido comercial no es parte de esta prueba.
  await db!.query(
    `UPDATE "${tenantSchema}".expediente_records
        SET status = 'LISTO_PARA_INSTALACION', status_changed_at = now(),
            interested_plan_id = $2, feasibility = 'VIABLE'
      WHERE id = $1`,
    [id, plan.id],
  );
}

const createContact = (id: string, data: Dict) =>
  ok('POST', `/crm/expedientes/${id}/contact-attempts`, {
    channel: 'TELEFONO',
    result: 'NO_CONTESTA',
    ...data,
  });

async function nextContactOf(id: string, token = admin.token): Promise<string | null> {
  const result = await call<{ contactSummary: { nextContactAt: string | null } | null }>(
    'GET',
    `/crm/expedientes/${id}/bootstrap`,
    undefined,
    token,
  );
  expect(result.status).toBe(200);
  expect(result.data.contactSummary).not.toBeNull();
  return result.data.contactSummary!.nextContactAt;
}

const contactTotal = async (id: string) =>
  (await call<{ meta: { total: number } }>('GET', `/crm/expedientes/${id}/contact-attempts`)).body
    .meta.total;

async function timeline(id: string, filter = 'all', page = 1, limit = 8): Promise<TimelinePage> {
  const result = await call<TimelinePage>(
    'GET',
    `/crm/expedientes/${id}/timeline?page=${page}&limit=${limit}&filter=${filter}`,
  );
  expect(result.status).toBe(200);
  return result.body;
}

/** Fecha civil de la empresa a `days` días de hoy. */
function civilDay(days = 0): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(
    new Date(Date.now() + days * 86_400_000),
  );
}

/** Bogotá no tiene horario de verano. */
const zoned = (days: number, time = '09:00') =>
  new Date(`${civilDay(days)}T${time}:00-05:00`).toISOString();

const iso = (value: unknown) => (value ? new Date(String(value)).toISOString() : value);

// ---------------------------------------------------------------------------------------------
// Portal
// ---------------------------------------------------------------------------------------------

/** Toda respuesta 4xx/5xx y todo error de consola de la página. */
function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on('response', (response) => {
    if (response.status() < 400) return;
    const url = new URL(response.url());
    problems.push(`${response.request().method()} ${url.pathname} → ${response.status()}`);
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      problems.push(`consola: ${message.text()} ${message.location().url}`);
    }
  });
  page.on('pageerror', (error) => problems.push(`excepción: ${error.message}`));
  return problems;
}

const card = (page: Page) => page.getByRole('region', { name: 'Contacto con el cliente' });
const history = (page: Page) => page.getByRole('region', { name: 'Historial' });
const rows = (page: Page) => page.locator('[data-timeline-event]');
const facts = (page: Page) => page.getByRole('complementary', { name: 'Datos del caso' });
const radio = (page: Page, group: string, name: string | RegExp) =>
  page.getByRole('radiogroup', { name: group }).getByRole('radio', { name });
const fact = (page: Page, term: string) =>
  card(page)
    .locator('dl > div')
    .filter({ has: page.getByText(term, { exact: true }) });
const registerButton = (page: Page) =>
  card(page).getByRole('button', { name: /^Registrar (primer )?contacto$/u });

async function signIn(page: Page, actor: Actor) {
  await seedPortalSession(page, { token: actor.token, tenantSlug: TENANT_SLUG });
}

async function openFollowUp(page: Page, id: string) {
  await page.goto(`/dashboard/crm/expedientes/${id}`);
  await page.getByRole('tab', { name: 'Seguimiento' }).click();
  await ready(page);
}

async function ready(page: Page) {
  await expect(history(page).getByRole('toolbar')).toBeVisible();
  await expect(page.getByText('Cargando el historial…')).toHaveCount(0);
  await expect(page.getByText('Consultando teléfono…')).toHaveCount(0);
  await expect(history(page).locator('[aria-busy="true"]')).toHaveCount(0);
}

async function reload(page: Page) {
  await page.reload();
  const tab = page.getByRole('tab', { name: 'Seguimiento' });
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
  await ready(page);
}

/** Envía el formulario de la tarjeta y devuelve cuerpo enviado y estado. */
async function submit(page: Page, button: 'Guardar contacto' | 'Guardar fecha') {
  const sent = page.waitForRequest(
    (item) =>
      /\/(?:contact-attempts|next-contact)$/u.test(new URL(item.url()).pathname) &&
      item.method() !== 'GET',
  );
  await page.getByRole('button', { name: button }).click();
  const requestSent = await sent;
  const status = (await requestSent.response())!.status();
  if (status < 300) {
    // La guardia de salida retira su entrada de historial después de guardar; recargar antes aborta.
    await expect(page.getByRole('button', { name: button })).toHaveCount(0);
    await page.waitForFunction(
      () => !(window.history.state as Record<string, unknown> | null)?.['__iwanaLeaveGuard'],
    );
  }
  return { body: requestSent.postDataJSON() as Dict, status };
}

async function pickDate(page: Page, dayKey: string) {
  const trigger = card(page).getByRole('button', { name: 'Fecha', exact: true });
  await trigger.click();
  const popover = page.locator(`[id="${await trigger.getAttribute('aria-controls')}"]`);
  const cell = popover.locator(`[data-day="${dayKey}"] button`);
  for (let step = 0; step < 3 && (await cell.count()) === 0; step += 1) {
    await popover
      .getByRole('button', { name: /siguiente/i })
      .first()
      .click();
  }
  await cell.click();
}

async function capture(page: Page, name: string) {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    // Al pasar de escritorio a móvil el menú se recoge con transición: se espera a que termine.
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((animation) => animation instanceof CSSTransition)
          .map((animation) => animation.finished.catch(() => undefined)),
      ),
    );
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `desborde horizontal a ${width} en ${name}`).toBeLessThanOrEqual(0);
    if (CAPTURES) {
      await page.screenshot({ path: `${CAPTURES}/${name}-${width}.png`, fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
}

// ---------------------------------------------------------------------------------------------
// Preparación
// ---------------------------------------------------------------------------------------------

async function createDisposableTenant(): Promise<void> {
  const email = required(
    process.env.E2E_PLATFORM_EMAIL ?? process.env.PLATFORM_SUPER_ADMIN_EMAIL,
    'E2E_PLATFORM_EMAIL',
  );
  const password = required(
    process.env.E2E_PLATFORM_PASSWORD ?? process.env.PLATFORM_SUPER_ADMIN_PASSWORD,
    'E2E_PLATFORM_PASSWORD',
  );
  api = await request.newContext({ baseURL: API_BASE_URL });
  platformToken = await platformAccessToken({
    apiUrl: `${API_BASE_URL}${API_PREFIX}`,
    email,
    password,
  });
  const platform = { Authorization: `Bearer ${platformToken}` };
  const response = await api.post(`${API_PREFIX}/tenants`, {
    headers: platform,
    data: {
      name: `Tenant sintético Seguimiento ${RUN_ID}`,
      slug: TENANT_SLUG,
      contactEmail: `qa-${RUN_ID}@example.invalid`,
      adminEmail: ADMIN_EMAIL,
      settings: {
        timezone: TIME_ZONE,
        currency: 'COP',
        features: { mfa_required_all: false },
      },
    },
  });
  expect(response.status()).toBe(201);
  const created = ((await response.json()) as { data: Tenant }).data;
  tenantId = created.id;
  tenantSchema = created.schemaName;
  expect(tenantSchema).toMatch(/^tenant_srqa_mod05_seg_[a-f0-9]{12}$/u);
  await expect
    .poll(
      async () => {
        const current = await api!.get(`${API_PREFIX}/tenants/${tenantId}`, { headers: platform });
        const status = ((await current.json()) as { data: Tenant }).data.status;
        if (status === 'PROVISIONING_FAILED') throw new Error('Provisioning del tenant en fallo.');
        return status;
      },
      { timeout: 120_000, intervals: [1_000, 2_000, 5_000] },
    )
    .toBe('ACTIVE');

  const recovered = await provisionTenantAdminAccess({
    apiUrl: `${API_BASE_URL}${API_PREFIX}`,
    platformToken,
    tenantId,
    slug: TENANT_SLUG,
    newPassword: `Qa9!${randomBytes(18).toString('hex')}`,
  });
  const me = JSON.parse(
    Buffer.from(recovered.accessToken.split('.')[1] ?? '', 'base64url').toString(),
  ) as { sub: string };
  admin = { id: me.sub, name: 'Administrador', token: recovered.accessToken };
}

async function seedTenant(): Promise<void> {
  // El historial omite el autor sin nombre: la cuenta recuperada llega sin él (CA-08).
  await ok(
    'PATCH',
    `/users/${admin.id}`,
    { firstName: 'Seg', lastName: 'Gestora' },
    { 'Idempotency-Key': randomUUID() },
  );
  admin.name = 'Seg Gestora';
  await ok('PUT', '/organization/business-hours/company', {
    expectedBusinessHours: await ok('GET', '/organization/business-hours/company'),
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
  // La ficha enlaza la política y el aviso: sin publicarlos, el navegador registra dos 404.
  for (const [type, content] of [
    ['AUTORIZACION', 'Texto de autorización sintético para prueba E2E.'],
    ['POLITICA_TRATAMIENTO', 'Política de tratamiento sintética para prueba E2E.'],
    ['AVISO_PRIVACIDAD', 'Aviso de privacidad sintético para prueba E2E.'],
  ]) {
    await ok('POST', '/privacy/legal-texts', { type, version: `qa-${RUN_ID}`, content });
  }
  advisor = await createUser('SALES', 'Relevo', 'Acceso estándar Comercial');
  technician = await createUser('TECHNICIAN', 'Instalador', 'Acceso estándar Técnico');
  const readKeys = [
    'crm.expedientes.list',
    'crm.expedientes.read',
    'crm.expedientes.responsibility.read',
    'crm.expedientes.attribution.read',
  ];
  readerWithPhone = await createUser('SALES', 'Lector', null, [
    ...readKeys,
    'crm.subscribers.contact.read',
    'crm.subscribers.personal.read',
  ]);
  readerWithoutPhone = await createUser('SALES', 'Restringido', null, readKeys);

  db = new PgClientConstructor({
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: Number(process.env.DB_PORT ?? 5432),
    database: required(process.env.DB_NAME, 'DB_NAME'),
    user: required(process.env.DB_USER, 'DB_USER'),
    password: required(process.env.DB_PASSWORD, 'DB_PASSWORD'),
    connectionTimeoutMillis: 5_000,
  });
  await db.connect();
}

const retire = () =>
  retireDisposableTenant({ api, apiPrefix: API_PREFIX, platformToken, tenantId });

// ---------------------------------------------------------------------------------------------

test.use({ trace: 'off', screenshot: 'off', video: 'off', actionTimeout: 15_000 });

test.describe('MOD05 Seguimiento de la oportunidad contra Portal y API reales', () => {
  test.skip(
    missingLiveEnvironment.length > 0,
    `Entorno E2E real omitido; faltan variables: ${missingLiveEnvironment.join(', ')}.`,
  );
  test.setTimeout(240_000);

  let problems: string[] = [];

  test.beforeAll(async () => {
    allowDisposableTenantSetup();
    expect(required(process.env.DB_NAME, 'DB_NAME')).toMatch(/^(dbiw|test|iwana_it_[a-z0-9_]+)$/u);
    try {
      await createDisposableTenant();
      await seedTenant();
    } catch (error) {
      await rethrowAfterCleanup(error, retire);
    }
  });

  test.afterAll(async () => {
    try {
      await retire();
    } finally {
      if (db) await db.end();
      if (api) await api.dispose();
    }
  });

  test.beforeEach(async ({ page }) => {
    problems = watch(page);
    // Sin red externa: «WhatsApp» abre una pestaña nueva.
    await page
      .context()
      .route(/https:\/\/wa\.me\/.*/u, (route) =>
        route.fulfill({ status: 200, contentType: 'text/html', body: '<title>wa</title>' }),
      );
  });

  test.afterEach(() => {
    expect.soft(problems, 'respuestas 4xx/5xx o errores de consola no esperados').toEqual([]);
  });

  test('registrar contacto: próximo contacto persiste, se mantiene, cambia y se quita', async ({
    page,
  }) => {
    await signIn(page, admin);
    const { id } = await createExpediente();
    await openFollowUp(page, id);
    await expect(fact(page, 'Teléfono principal')).toContainText(PHONE);
    await expect(fact(page, 'Último contacto')).toContainText('Aún no hay contactos');
    await expect(card(page).getByRole('link', { name: 'Llamar' })).toHaveAttribute(
      'href',
      `tel:+57${PHONE}`,
    );

    // CA-04: sin canal ni resultado no se llama a la API.
    const writes: string[] = [];
    page.on('request', (item) => {
      if (item.method() === 'POST' && item.url().endsWith('/contact-attempts')) writes.push('POST');
    });
    await card(page).getByRole('button', { name: 'Registrar primer contacto' }).click();
    await page.getByRole('button', { name: 'Guardar contacto' }).click();
    await expect(page.getByText('Elige por dónde contactaste.')).toBeVisible();
    await expect(page.getByText('Elige qué pasó.')).toBeVisible();
    expect(writes).toHaveLength(0);

    await radio(page, '¿Por dónde?', 'Llamada').check();
    await radio(page, '¿Qué pasó?', 'Exitoso').check();
    await expect(radio(page, 'Próximo contacto', 'Sin próximo contacto')).toBeChecked();
    await card(page).getByLabel('Minutos (opcional)').fill('481');
    await page.getByRole('button', { name: 'Guardar contacto' }).click();
    await expect(page.getByText('Escribe entre 1 y 480.')).toBeVisible();
    await card(page).getByLabel('Minutos (opcional)').fill('12');
    await card(page).getByLabel('Notas (opcional)').fill('Primera llamada sintética.');
    await radio(page, 'Próximo contacto', /^En 2 días/u).check();
    await capture(page, '01-registrar-contacto');
    const first = await submit(page, 'Guardar contacto');
    expect(first.status).toBe(201);
    expect(iso(first.body['nextContactAt'])).toBe(zoned(2));
    expect(first.body['durationMinutes']).toBe(12);
    await expect(card(page).getByText(/^Contacto registrado\. Próximo contacto:/u)).toBeVisible();

    await reload(page);
    expect(iso(await nextContactOf(id))).toBe(zoned(2));
    await expect(fact(page, 'Próximo contacto')).toContainText('9:00');
    await expect(fact(page, 'Último contacto')).toContainText('Llamada · Exitoso');
    await expect(history(page).getByText('Primera llamada sintética.')).toBeVisible();
    await expect(history(page).getByText('12 min')).toBeVisible();

    // Mantener: con fecha futura es la opción elegida y el campo no viaja.
    await card(page).getByRole('button', { name: 'Registrar contacto' }).click();
    await expect(radio(page, 'Próximo contacto', /^Mantener:/u)).toBeChecked();
    await radio(page, '¿Por dónde?', 'Correo').check();
    await radio(page, '¿Qué pasó?', 'No contesta').check();
    const kept = await submit(page, 'Guardar contacto');
    expect(kept.status).toBe(201);
    expect(kept.body).not.toHaveProperty('nextContactAt');
    await reload(page);
    expect(iso(await nextContactOf(id))).toBe(zoned(2));
    await expect(history(page).getByText(/\b0 min\b/u)).toHaveCount(0);

    // Cambiar al registrar.
    await card(page).getByRole('button', { name: 'Registrar contacto' }).click();
    await radio(page, '¿Por dónde?', 'SMS').check();
    await radio(page, '¿Qué pasó?', 'Buzón de voz').check();
    await radio(page, 'Próximo contacto', /^En una semana/u).check();
    expect((await submit(page, 'Guardar contacto')).status).toBe(201);
    await reload(page);
    expect(iso(await nextContactOf(id))).toBe(zoned(7));

    // «Cambiar»: otra fecha con hora propia.
    await card(page).getByRole('button', { name: 'Cambiar próximo contacto' }).click();
    await radio(page, '¿Cuándo?', 'Otra fecha').check();
    await page.getByRole('button', { name: 'Guardar fecha' }).click();
    await expect(card(page).getByText('Elige la fecha.')).toBeVisible();
    await pickDate(page, civilDay(4));
    await card(page).getByRole('combobox', { name: 'Hora' }).click();
    await page.getByRole('listbox').getByRole('option', { name: '14:15', exact: true }).click();
    const changed = await submit(page, 'Guardar fecha');
    expect(changed.status).toBe(200);
    await reload(page);
    expect(iso(await nextContactOf(id))).toBe(zoned(4, '14:15'));
    await expect(fact(page, 'Próximo contacto')).toContainText('2:15');

    // Quitar desde «Cambiar».
    await card(page).getByRole('button', { name: 'Cambiar próximo contacto' }).click();
    await radio(page, '¿Cuándo?', 'Sin próximo contacto').check();
    const removed = await submit(page, 'Guardar fecha');
    expect(removed.status).toBe(200);
    expect(removed.body).toEqual({ nextContactAt: null });
    await expect(card(page).getByText('Se quitó el próximo contacto.')).toBeVisible();
    await reload(page);
    expect(await nextContactOf(id)).toBeNull();

    // «+ Programar» y quitar al registrar un contacto.
    await card(page).getByRole('button', { name: 'Programar próximo contacto' }).click();
    await radio(page, '¿Cuándo?', /^Mañana/u).check();
    expect((await submit(page, 'Guardar fecha')).status).toBe(200);
    await reload(page);
    expect(iso(await nextContactOf(id))).toBe(zoned(1));
    await card(page).getByRole('button', { name: 'Registrar contacto' }).click();
    await radio(page, '¿Por dónde?', 'Presencial').check();
    await radio(page, '¿Qué pasó?', 'Ocupado').check();
    await radio(page, 'Próximo contacto', 'Sin próximo contacto').check();
    const dropped = await submit(page, 'Guardar contacto');
    expect(dropped.body['nextContactAt']).toBeNull();
    await reload(page);
    expect(await nextContactOf(id)).toBeNull();
    await expect(
      card(page).getByRole('button', { name: 'Programar próximo contacto' }),
    ).toBeVisible();

    // «Llamar» y «WhatsApp» abren el registro con el canal marcado.
    const popup = page.waitForEvent('popup');
    await card(page).getByRole('link', { name: 'WhatsApp' }).click();
    await (await popup).close();
    await expect(radio(page, '¿Por dónde?', 'WhatsApp')).toBeChecked();
    await card(page).getByRole('button', { name: 'Cancelar' }).click();
    await page.getByRole('button', { name: 'Descartar cambios' }).click();
    await card(page).getByRole('link', { name: 'Llamar' }).click();
    await expect(radio(page, '¿Por dónde?', 'Llamada')).toBeChecked();

    // «Número inválido» recuerda corregir el teléfono.
    await radio(page, '¿Qué pasó?', 'Número inválido').check();
    expect((await submit(page, 'Guardar contacto')).status).toBe(201);
    await expect(card(page).getByText(/Corrige el teléfono en Gestión\./u)).toBeVisible();
    await ready(page);
    expect(await page.getByRole('main').innerText()).not.toMatch(RAW_VALUE);
    await capture(page, '02-lectura-tras-contactos');
  });

  test('«Reprogramado» exige fecha nueva y la API rechaza fechas pasadas', async ({ page }) => {
    await signIn(page, admin);
    const { id } = await createExpediente();
    await createContact(id, { nextContactAt: zoned(3) });
    const before = await contactTotal(id);

    // API: fecha pasada y «Reprogramado» sin fecha; no se guarda ni el intento ni la fecha.
    const past = new Date(Date.now() - 3_600_000).toISOString();
    const attempts = `/crm/expedientes/${id}/contact-attempts`;
    for (const [label, data, code] of [
      ['fecha pasada', { result: 'EXITOSO', nextContactAt: past }, 'NEXT_CONTACT_IN_PAST'],
      ['sin fecha', { result: 'REPROGRAMADO' }, 'NEXT_CONTACT_REQUIRED'],
      ['fecha null', { result: 'REPROGRAMADO', nextContactAt: null }, 'NEXT_CONTACT_REQUIRED'],
      [
        'reprogramado pasado',
        { result: 'REPROGRAMADO', nextContactAt: past },
        'NEXT_CONTACT_IN_PAST',
      ],
    ] as const) {
      const rejected = await call('POST', attempts, { channel: 'TELEFONO', ...data });
      expect([rejected.status, rejected.code], label).toEqual([400, code]);
    }
    const patched = await call('PATCH', `/crm/expedientes/${id}/next-contact`, {
      nextContactAt: past,
    });
    expect([patched.status, patched.code]).toEqual([400, 'NEXT_CONTACT_IN_PAST']);
    expect(await contactTotal(id)).toBe(before);
    expect(iso(await nextContactOf(id))).toBe(zoned(3));

    // Pantalla: con «Reprogramado» no se ofrece «Mantener» y sin fecha no hay envío.
    await openFollowUp(page, id);
    const writes: string[] = [];
    page.on('request', (item) => {
      if (item.method() === 'POST' && item.url().endsWith('/contact-attempts')) writes.push('POST');
    });
    await card(page).getByRole('button', { name: 'Registrar contacto' }).click();
    await radio(page, '¿Por dónde?', 'Llamada').check();
    await radio(page, '¿Qué pasó?', 'Reprogramado').check();
    await expect(radio(page, 'Próximo contacto', /^Mantener:/u)).toHaveCount(0);
    await page.getByRole('button', { name: 'Guardar contacto' }).click();
    await expect(card(page).getByText('Elige la nueva fecha.')).toBeVisible();
    expect(writes).toHaveLength(0);

    // Con fecha se guardan los dos.
    await radio(page, 'Próximo contacto', /^Mañana/u).check();
    expect((await submit(page, 'Guardar contacto')).status).toBe(201);
    expect(await contactTotal(id)).toBe(before + 1);
    expect(iso(await nextContactOf(id))).toBe(zoned(1));

    // Una fecha ya vencida se muestra «Atrasado» y el registro arranca sin próximo contacto.
    const updated = await db!.query(
      `UPDATE "${tenantSchema}".expediente_records
          SET next_contact_at = now() - interval '2 days' WHERE id = $1`,
      [id],
    );
    expect(updated.rowCount).toBe(1);
    await reload(page);
    await expect(fact(page, 'Próximo contacto').getByText('Atrasado')).toBeVisible();
    await card(page).getByRole('button', { name: 'Registrar contacto' }).click();
    await expect(radio(page, 'Próximo contacto', 'Sin próximo contacto')).toBeChecked();
    await expect(radio(page, 'Próximo contacto', /^Mantener:/u)).toHaveCount(0);
    await capture(page, '03-atrasado');
  });

  test('«Reprogramado» no ofrece «Mantener» ni «Sin próximo contacto» y no envía', async ({
    page,
  }) => {
    await signIn(page, admin);
    const { id } = await createExpediente();
    await createContact(id, { nextContactAt: zoned(3) });
    const before = await contactTotal(id);
    await openFollowUp(page, id);
    const writes: string[] = [];
    page.on('request', (item) => {
      if (item.method() === 'POST' && item.url().endsWith('/contact-attempts')) writes.push('POST');
    });
    await card(page).getByRole('button', { name: 'Registrar contacto' }).click();
    await radio(page, '¿Por dónde?', 'Llamada').check();
    await radio(page, '¿Qué pasó?', 'Reprogramado').check();
    // La API también lo rechaza; eso se prueba aparte con la petición directa.
    for (const option of [/^Mantener:/u, 'Sin próximo contacto']) {
      await expect(radio(page, 'Próximo contacto', option)).toHaveCount(0);
    }
    await page.getByRole('button', { name: 'Guardar contacto' }).click();
    await expect(card(page).getByText('Elige la nueva fecha.')).toBeVisible();
    expect(writes).toHaveLength(0);
    expect(await contactTotal(id)).toBe(before);
    expect(iso(await nextContactOf(id))).toBe(zoned(3));
  });

  test('historial: páginas de 8 sin repetir ni perder, ediciones agrupadas y filtros', async ({
    page,
  }) => {
    await signIn(page, admin);
    const { id } = await createExpediente();
    const notes: string[] = [];
    const contact = async (label: string) => {
      notes.push(label);
      await createContact(id, { notes: label });
    };
    for (let index = 1; index <= 12; index += 1) await contact(`Nota previa ${index}.`);
    await updateSection(id, 'location', { address: 'Calle sintética 101', municipality: 'Bogotá' });
    await updateSection(id, 'commercial_interest', { sourceDetail: 'Referido sintético' });
    await updateSection(id, 'contact', { altContactName: 'Contacto alterno sintético' });
    for (let index = 1; index <= 7; index += 1) await contact(`Nota posterior ${index}.`);
    // Separadas por un contacto: en «Todo» son dos líneas; filtradas en «Datos», una.
    await updateSection(id, 'location', { neighborhood: 'Sector sintético' });
    await contact('Nota final.');

    // API: agrupación antes de paginar.
    const full = await timeline(id, 'all', 1, 100);
    const lines = full.data.events;
    expect(lines).toHaveLength(full.meta.total);
    expect(lines.filter((event) => event.kind === 'contact')).toHaveLength(notes.length);
    const grouped = lines.filter((event) => (event.sectionLabels?.length ?? 0) > 1);
    expect(grouped.map((event) => event.sectionLabels)).toEqual([
      ['Contacto', 'Interés del cliente', 'Dirección'],
    ]);
    const first = await timeline(id);
    expect(first.meta.total).toBe(full.meta.total);
    expect(first.meta.totalPages).toBe(Math.ceil(full.meta.total / 8));
    const paged: TimelineEvent[] = [];
    for (let index = 1; index <= first.meta.totalPages; index += 1) {
      const events = (await timeline(id, 'all', index)).data.events;
      expect(events.length, `líneas de la página ${index}`).toBe(
        index < first.meta.totalPages ? 8 : full.meta.total - 8 * (index - 1),
      );
      paged.push(...events);
    }
    const key = (event: TimelineEvent) => `${event.kind}:${event.id}`;
    expect(paged.map(key)).toEqual(lines.map(key));
    expect(new Set(paged.map(key)).size).toBe(paged.length);
    const data = await timeline(id, 'system', 1, 100);
    expect(data.data.events[0]?.sectionLabels).toEqual([
      'Dirección',
      'Contacto',
      'Interés del cliente',
    ]);

    // Portal: recorrido completo.
    await openFollowUp(page, id);
    const pages = first.meta.totalPages;
    expect(pages).toBeGreaterThanOrEqual(3);
    const seen: string[] = [];
    for (let index = 1; index <= pages; index += 1) {
      const from = 8 * (index - 1) + 1;
      const to = Math.min(8 * index, full.meta.total);
      await expect(
        history(page).getByText(`Mostrando ${from}–${to} de ${full.meta.total} eventos`),
      ).toBeVisible();
      await ready(page);
      await expect(rows(page)).toHaveCount(to - from + 1);
      seen.push(...(await rows(page).allInnerTexts()));
      if (index === 1) await capture(page, '04-historial-pagina-1');
      if (index < pages) {
        const next = history(page).getByRole('button', {
          name: `Página ${index + 1}`,
          exact: true,
        });
        await next.scrollIntoViewIfNeeded();
        await next.click();
        await ready(page);
        // El foco y la posición no saltan al inicio de la ficha.
        expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
        expect(
          await page.evaluate(() =>
            Boolean(document.activeElement?.closest('[aria-label="Paginación del historial"]')),
          ),
          'el foco sigue en la paginación',
        ).toBe(true);
      }
    }
    expect(seen).toHaveLength(full.meta.total);
    const everything = seen.join('\n');
    for (const note of notes) {
      expect(
        seen.filter((text) => text.includes(note)),
        note,
      ).toHaveLength(1);
    }
    expect(
      seen.filter((text) => text.includes('Actualizó Contacto, Interés del cliente y Dirección')),
    ).toHaveLength(1);
    expect(everything).not.toMatch(RAW_VALUE);

    // Filtros: cada uno vuelve a la página 1 y solo trae lo suyo.
    for (const [name, filter, kinds] of [
      ['Contactos', 'contact', ['contact']],
      ['Etapas y visitas', 'pipeline', ['pipeline', 'visit']],
      ['Asignaciones', 'asignaciones', ['responsibility', 'attribution', 'attribution_revoked']],
      ['Datos', 'system', ['system', 'consent']],
      ['Todo', 'all', null],
    ] as const) {
      const expected = await timeline(id, filter);
      const chip = history(page).getByRole('button', { name, exact: true });
      await chip.click();
      await expect(chip).toHaveAttribute('aria-pressed', 'true');
      await ready(page);
      await expect(rows(page)).toHaveCount(expected.data.events.length);
      const shown = await rows(page).evaluateAll((items) =>
        items.map((item) => item.getAttribute('data-timeline-event')!),
      );
      expect(shown).toEqual(expected.data.events.map((event) => event.kind));
      if (kinds) {
        for (const kind of shown) expect(kinds as readonly string[]).toContain(kind);
      }
      if (expected.meta.totalPages > 1) {
        await expect(history(page).getByText(/^Mostrando 1–8 de /u)).toBeVisible();
      } else {
        await expect(
          history(page).getByRole('navigation', { name: 'Paginación del historial' }),
        ).toHaveCount(0);
      }
      if (expected.meta.total === 0) {
        await expect(history(page).getByText('Sin resultados para este filtro')).toBeVisible();
      }
    }

    // Registrar desde otra página y con filtro vuelve a la página 1.
    await history(page).getByRole('button', { name: 'Contactos', exact: true }).click();
    await ready(page);
    await history(page).getByRole('button', { name: 'Página 2', exact: true }).click();
    await ready(page);
    await card(page).getByRole('button', { name: 'Registrar contacto' }).click();
    await radio(page, '¿Por dónde?', 'Otro').check();
    await radio(page, '¿Qué pasó?', 'Rechazado').check();
    await card(page).getByLabel('Notas (opcional)').fill('Nota desde la pantalla.');
    expect((await submit(page, 'Guardar contacto')).status).toBe(201);
    await ready(page);
    await expect(history(page).getByText(/^Mostrando 1–8 de /u)).toBeVisible();
    await expect(history(page).getByText('Nota desde la pantalla.')).toBeVisible();
  });

  test('responsable y origen: cambiar, quitar y ver cada hecho en el historial', async ({
    page,
  }) => {
    await signIn(page, admin);
    const { id } = await createExpediente();
    await openFollowUp(page, id);
    const asignaciones = async () => {
      await history(page).getByRole('button', { name: 'Asignaciones', exact: true }).click();
      await ready(page);
    };

    const pick = async (form: Locator, text: string) => {
      await form.getByRole('combobox', { name: 'Buscar persona' }).fill(text);
      await page.getByRole('option', { name: new RegExp(text, 'u') }).click();
    };
    const save = async (form: Locator, button: string, path: string) => {
      const response = page.waitForResponse(
        (item) => item.url().includes(path) && item.request().method() !== 'GET',
      );
      await form.getByRole('button', { name: button, exact: true }).click();
      return (await response).status();
    };

    await facts(page).getByRole('button', { name: 'Cambiar responsable' }).click();
    const responsible = page.getByRole('form', { name: 'Cambiar responsable' });
    await responsible.getByRole('button', { name: 'Guardar' }).click();
    await expect(responsible.getByText('Elige una persona.')).toBeVisible();
    await pick(responsible, 'Relevo');
    await responsible.getByLabel('Motivo (opcional)').fill('Reparto de cartera sintético');
    expect(await save(responsible, 'Guardar', '/responsibility')).toBeLessThan(300);
    await expect(page.getByText('Responsable actualizado.')).toBeVisible();
    await expect(facts(page)).toContainText(advisor.name);
    await expect(facts(page)).toContainText(/desde el \d/u);
    await asignaciones();
    await expect(history(page)).toContainText(`${advisor.name} es responsable.`);
    await expect(history(page)).toContainText('Reparto de cartera sintético');

    // Origen con persona.
    await facts(page).getByRole('button', { name: 'Cambiar origen' }).click();
    let origin = page.getByRole('form', { name: 'Cambiar origen' });
    await pick(origin, 'Relevo');
    await chooseSelectOption(page, origin, 'Canal de captación', { index: 0 });
    expect(await save(origin, 'Guardar', '/attribution')).toBeLessThan(300);
    await expect(page.getByText('Origen actualizado.')).toBeVisible();
    await ready(page);
    await asignaciones();
    await expect(history(page)).toContainText(`${advisor.name} quedó como origen`);

    // Ya hay atribución: el motivo es obligatorio.
    await facts(page).getByRole('button', { name: 'Cambiar origen' }).click();
    origin = page.getByRole('form', { name: 'Cambiar origen' });
    await pick(origin, 'Instalador');
    await origin.getByRole('button', { name: 'Guardar' }).click();
    await expect(origin.getByText('Escribe el motivo del cambio.')).toBeVisible();
    await origin.getByLabel('Motivo', { exact: true }).fill('Corrección sintética del origen');
    expect(await save(origin, 'Guardar', '/attribution')).toBeLessThan(300);
    await ready(page);
    await asignaciones();
    await expect(history(page)).toContainText(`${technician.name} quedó como origen`);

    // Quitar origen exige motivo.
    await facts(page).getByRole('button', { name: 'Cambiar origen' }).click();
    origin = page.getByRole('form', { name: 'Cambiar origen' });
    await origin.getByRole('button', { name: 'Quitar origen' }).click();
    await origin.getByRole('button', { name: 'Quitar origen' }).last().click();
    await expect(origin.getByText('Escribe por qué se quita.')).toBeVisible();
    await origin.getByLabel('Motivo', { exact: true }).fill('Baja sintética del origen');
    const removal = page.waitForResponse(
      (item) => item.url().includes('/attribution') && item.request().method() !== 'GET',
    );
    await origin.getByRole('button', { name: 'Quitar origen' }).last().click();
    expect((await removal).status()).toBeLessThan(300);
    await expect(page.getByText('Se quitó el origen.')).toBeVisible();
    await ready(page);
    await asignaciones();
    await expect(history(page)).toContainText(`Se quitó a ${technician.name} como origen`);
    await expect(history(page)).toContainText('Baja sintética del origen');

    await reload(page);
    await expect(facts(page)).toContainText(advisor.name);
    await expect(facts(page)).not.toContainText(technician.name);
    const events = (await timeline(id, 'asignaciones', 1, 100)).data.events;
    expect(events.filter((event) => event.kind === 'responsibility').length).toBeGreaterThanOrEqual(
      1,
    );
    expect(events.filter((event) => event.kind === 'attribution')).toHaveLength(2);
    expect(
      events.filter((event) => event.kind === 'attribution_revoked').length,
    ).toBeGreaterThanOrEqual(1);
    await asignaciones();
    expect(await history(page).innerText()).not.toMatch(RAW_VALUE);
    await capture(page, '05-asignaciones');
  });

  test('autorización registrada y revocada aparecen en el historial con su texto', async ({
    page,
  }) => {
    await signIn(page, admin);
    const { id } = await createExpediente();
    await openFollowUp(page, id);
    await facts(page).getByRole('button', { name: 'Ver autorizaciones' }).click();
    await page.getByRole('button', { name: 'Registrar autorización' }).click();
    const form = page.getByRole('dialog', { name: 'Registrar autorización' });
    await expect(form).toContainText('Texto de autorización sintético para prueba E2E.');
    await chooseSelectOption(page, form, 'Medio por el que la persona otorgó la autorización', {
      index: 1,
    });
    const created = page.waitForResponse(
      (item) => item.url().endsWith('/consents') && item.request().method() === 'POST',
    );
    await form.getByRole('button', { name: 'Registrar autorización' }).click();
    expect((await created).status()).toBe(201);
    await expect(form).toHaveCount(0);
    const revoked = page.waitForResponse((item) => item.url().endsWith('/revoke'));
    await page.getByRole('button', { name: 'Revocar tratamiento de datos' }).click();
    const confirm = page.getByRole('alertdialog');
    if (await confirm.isVisible().catch(() => false)) {
      await confirm.getByRole('button', { name: /Revocar/u }).click();
    }
    expect((await revoked).status()).toBeLessThan(300);

    await reload(page);
    await expect(history(page)).toContainText(
      'Registró la autorización de Tratamiento de datos: aceptada',
    );
    await expect(history(page)).toContainText('Revocó la autorización de Tratamiento de datos');
    await expect(
      history(page).locator('[data-timeline-event="consent"]').filter({ hasText: admin.name }),
    ).toHaveCount(2);
    const events = (await timeline(id, 'system', 1, 100)).data.events.filter(
      (event) => event.kind === 'consent',
    );
    expect(events.map((event) => event.type)).toEqual(['REVOKED', 'REGISTERED']);
    for (const event of events) {
      expect((event['actor'] as Dict)['userId']).toBe(admin.id);
      expect(event['occurredAt']).toBeTruthy();
      expect(Object.keys(event).sort()).toEqual(
        ['actor', 'consentType', 'id', 'kind', 'occurredAt', 'status', 'type'].sort(),
      );
    }
    await capture(page, '06-autorizaciones');
  });

  test('visita de instalación programada, reprogramada y cancelada', async ({ page }) => {
    await signIn(page, admin);
    const { id } = await createExpediente();
    await makeReadyToInstall(id);
    const at = (days: number, time: string) => `${civilDay(days)}T${time}:00-05:00`;
    const schedule = async (title: string, days: number) => {
      const visit = await ok<{ id: string }>('POST', '/wfm/visit-requests', {
        originContext: 'CRM',
        originLabel: title,
        workType: 'INSTALLATION',
        title,
        description: 'Instalación sintética.',
        address: 'Calle sintética 1',
        municipality: 'Bogotá',
        sector: 'Sector de prueba',
        latitude: 4.711,
        longitude: -74.072,
        expedienteId: id,
      });
      const scheduled = await ok<{ scheduleEventId: string }>(
        'POST',
        `/wfm/visit-requests/${visit.id}/schedule`,
        {
          scheduledStartAt: at(days, '10:00'),
          scheduledEndAt: at(days, '11:00'),
          assignedUserId: technician.id,
          createWorkOrder: false,
        },
      );
      return { requestId: visit.id, eventId: scheduled.scheduleEventId };
    };

    // A: se reprograma y se cancela en la agenda.
    const a = await schedule(`Instalación A ${RUN_ID}`, 3);
    const event = await ok<{ updatedAt: string }>('GET', `/wfm/events/${a.eventId}`);
    await ok('POST', `/wfm/events/${a.eventId}/reschedule`, {
      scheduledStartAt: at(4, '14:00'),
      scheduledEndAt: at(4, '15:00'),
      reason: 'El cliente pidió el cambio',
      expectedUpdatedAt: event.updatedAt,
    });
    // La misma ruta que «Cancelar visita» del portal (`wfmApi.events.remove`).
    await ok('DELETE', `/wfm/events/${a.eventId}`);
    // B: vuelve a pendientes y allí se cancela la solicitud.
    const b = await schedule(`Instalación B ${RUN_ID}`, 5);
    await ok('POST', `/wfm/events/${b.eventId}/move-to-pending`, { intent: 'REPROGRAM' });
    const parked = (await timeline(id, 'pipeline', 1, 100)).data.events.filter(
      (item) => item.kind === 'visit' && item.type === 'CANCELLED',
    );
    expect(parked, 'volver a pendientes no es una cancelación').toHaveLength(1);
    await ok('POST', `/wfm/visit-requests/${b.requestId}/cancel`, {
      cancelReason: 'Cancelación sintética desde pendientes',
    });

    const events = (await timeline(id, 'pipeline', 1, 100)).data.events.filter(
      (item) => item.kind === 'visit',
    );
    expect(events.map((item) => item.type)).toEqual([
      'CANCELLED',
      'SCHEDULED',
      'CANCELLED',
      'RESCHEDULED',
      'SCHEDULED',
    ]);
    for (const item of events) {
      expect((item['actor'] as Dict)['userId'], `${item.type}: autor`).toBe(admin.id);
      expect(item['occurredAt']).toBeTruthy();
    }
    const scheduledStarts = events
      .filter((item) => item.type !== 'CANCELLED')
      .map((item) => iso(item['scheduledStartAt']));
    expect(scheduledStarts).toEqual([zoned(5, '10:00'), zoned(4, '14:00'), zoned(3, '10:00')]);

    await openFollowUp(page, id);
    await history(page).getByRole('button', { name: 'Etapas y visitas', exact: true }).click();
    await ready(page);
    const visitRows = history(page).locator('[data-timeline-event="visit"]');
    await expect(visitRows).toHaveCount(5);
    await expect(visitRows.filter({ hasText: admin.name })).toHaveCount(5);
    await expect(
      visitRows.filter({ hasText: 'Se programó la visita de instalación para' }),
    ).toHaveCount(2);
    await expect(
      visitRows.filter({ hasText: 'Se reprogramó la visita de instalación para' }),
    ).toHaveCount(1);
    await expect(visitRows.filter({ hasText: 'Se canceló la visita de instalación' })).toHaveCount(
      2,
    );
    expect(await history(page).innerText()).not.toMatch(RAW_VALUE);
    await capture(page, '07-visitas');
  });

  test('etapa cerrada sin próximo contacto; al reactivar vuelve', async ({ page }) => {
    await signIn(page, admin);
    const { id } = await createExpediente();
    await createContact(id, { nextContactAt: zoned(3) });
    await ok('PATCH', `/crm/expedientes/${id}/status`, {
      targetStatus: 'DESCARTADO',
      reason: 'Descarte sintético',
    });

    const rejected = await call('PATCH', `/crm/expedientes/${id}/next-contact`, {
      nextContactAt: zoned(2),
    });
    expect([rejected.status, rejected.code]).toEqual([409, 'EXPEDIENTE_STAGE_CLOSED']);
    const attempt = await call('POST', `/crm/expedientes/${id}/contact-attempts`, {
      channel: 'TELEFONO',
      result: 'EXITOSO',
      nextContactAt: zoned(2),
    });
    expect([attempt.status, attempt.code]).toEqual([409, 'EXPEDIENTE_STAGE_CLOSED']);
    expect(await nextContactOf(id)).toBeNull();

    await openFollowUp(page, id);
    await expect(card(page).getByText('Próximo contacto', { exact: true })).toHaveCount(0);
    await expect(card(page).getByRole('button', { name: /próximo contacto/u })).toHaveCount(0);
    await card(page).getByRole('button', { name: 'Registrar contacto' }).click();
    await expect(page.getByRole('radiogroup', { name: 'Próximo contacto' })).toHaveCount(0);
    await radio(page, '¿Por dónde?', 'Llamada').check();
    await radio(page, '¿Qué pasó?', 'Reprogramado').check();
    const saved = await submit(page, 'Guardar contacto');
    expect(saved.status).toBe(201);
    expect(saved.body).not.toHaveProperty('nextContactAt');
    await ready(page);
    await capture(page, '08-etapa-cerrada');

    await ok('POST', `/crm/expedientes/${id}/reactivate`);
    await reload(page);
    expect(iso(await nextContactOf(id))).toBe(zoned(3));
    await expect(fact(page, 'Próximo contacto')).toContainText('9:00');
    await expect(history(page)).toContainText('Cambió la etapa');
    expect(await history(page).innerText()).not.toMatch(RAW_VALUE);
  });

  test('solo lectura: sin acciones y teléfono según permiso', async ({ browser }) => {
    const { id } = await createExpediente();
    await createContact(id, { nextContactAt: zoned(3), notes: 'Nota visible en solo lectura.' });

    for (const [actor, seesPhone] of [
      [readerWithPhone, true],
      [readerWithoutPhone, false],
    ] as const) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const seen = watch(page);
      await signIn(page, actor);
      await openFollowUp(page, id);
      await expect(history(page)).toContainText('Llamada');
      // Las notas son dato personal: solo con `crm.subscribers.personal.read`.
      await expect(history(page).getByText('Nota visible en solo lectura.')).toHaveCount(
        seesPhone ? 1 : 0,
      );
      await expect(registerButton(page)).toHaveCount(0);
      await expect(page.getByRole('button', { name: /próximo contacto/u })).toHaveCount(0);
      await expect(
        page.getByRole('button', { name: /^Cambiar (responsable|origen)$/u }),
      ).toHaveCount(0);
      if (seesPhone) {
        await expect(fact(page, 'Teléfono principal')).toContainText(PHONE);
      } else {
        await expect(fact(page, 'Teléfono principal')).not.toContainText(PHONE);
        await expect(card(page).getByRole('link')).toHaveCount(0);
        const detail = await call('GET', `/crm/expedientes/${id}`, undefined, actor.token);
        expect(detail.status).toBe(200);
        expect(JSON.stringify(detail.body)).not.toContain(PHONE);
        const lines = await call(
          'GET',
          `/crm/expedientes/${id}/timeline?page=1&limit=8`,
          undefined,
          actor.token,
        );
        expect(lines.status).toBe(200);
        expect(JSON.stringify(lines.body)).not.toContain('Nota visible');
      }
      await capture(page, seesPhone ? '09-lectura-con-telefono' : '10-lectura-sin-telefono');
      // Ajeno a la pestaña: `TenantFavicon` pide la empresa también sin `tenant.read`.
      expect
        .soft(
          seen.filter(
            (problem) =>
              !/(?:^GET \/api\/v1\/tenants\/me → 403|\b403\b.*\/api\/v1\/tenants\/me)$/u.test(
                problem,
              ),
          ),
          `${actor.name}: 4xx/5xx o consola`,
        )
        .toEqual([]);
      await context.close();

      for (const [method, path, data] of [
        ['POST', 'contact-attempts', { channel: 'TELEFONO', result: 'EXITOSO' }],
        ['PATCH', 'next-contact', { nextContactAt: null }],
      ] as const) {
        const denied = await call(method, `/crm/expedientes/${id}/${path}`, data, actor.token);
        expect(denied.status, `${actor.name}: ${method} ${path}`).toBe(403);
      }
    }
    expect(iso(await nextContactOf(id))).toBe(zoned(3));
  });
});
