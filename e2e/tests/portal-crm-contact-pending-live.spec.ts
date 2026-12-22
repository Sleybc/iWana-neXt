import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, request, test, type APIRequestContext, type Page } from '@playwright/test';
import { platformAccessToken } from '../../scripts/lib/platform-session.mjs';
import { provisionTenantAdminAccess } from '../../scripts/lib/tenant-admin-recovery.mjs';
import { allowDisposableTenantSetup, rethrowAfterCleanup } from './helpers/disposable-tenant';
import { syntheticCcDocument } from './helpers/synthetic-document';

/** La etapa vigente es el paso actual del recorrido de la cabecera. */
function currentStatusValue(page: Page) {
  return page
    .getByRole('list', { name: 'Etapas de la oportunidad' })
    .locator('[aria-current="step"]');
}

type PgResult = { rowCount: number | null; rows: Array<Record<string, unknown>> };
type PgClient = {
  connect(): Promise<void>;
  end(): Promise<void>;
  query(sql: string, values?: unknown[]): Promise<PgResult>;
};
type PgConfig = {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  connectionTimeoutMillis: number;
};
type Tenant = { id: string; slug: string; schemaName: string; status: string };
type Envelope<T> = { data: T };

const fromDatabase = createRequire(resolve(process.cwd(), 'packages/database/package.json'));
const PgClientConstructor = (
  fromDatabase('pg') as {
    Client: new (config: PgConfig) => PgClient;
  }
).Client;
const API_BASE_URL = process.env.API_BASE_URL ?? 'http://127.0.0.1:3000';
const API_PREFIX = '/api/v1';
const RUN_ID = randomUUID().replace(/-/gu, '').slice(0, 12);
const TENANT_SLUG = `srqa-mod05-e3-${RUN_ID}`;
const TENANT_ADMIN_EMAIL = `srqa-mod05-e3-${RUN_ID}@example.invalid`;
const PLACEHOLDER_OR_RAW_ENUM =
  /@placeholder\.iwana\.co|0000000000|\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b|\b(?:PROSPECT|ACTIVE)\b/u;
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
let tenantAdminToken: string | undefined;
let tenantId: string | undefined;
let tenantSchema: string | undefined;
let tenantAdminPassword: string | undefined;
type SeededExpediente = { id: string; fullName: string; subscriberId: string };

function requiredEnv(value: string | undefined, key: string): string {
  if (!value) throw new Error(`Falta configurar ${key} para el E2E real.`);
  return value;
}

function apiHeaders(token: string, slug?: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    ...(slug ? { 'X-Tenant-Slug': slug } : {}),
  };
}

async function expectJson<T>(
  context: APIRequestContext,
  path: string,
  method: 'GET' | 'POST' | 'PATCH',
  status: number,
  options: { headers?: Record<string, string>; data?: unknown } = {},
): Promise<T> {
  const response = await context.fetch(`${API_PREFIX}${path}`, { method, ...options });
  expect(response.status()).toBe(status);
  const envelope = (await response.json()) as Envelope<T>;
  return envelope.data;
}

async function deactivateTenantAndVerify(): Promise<void> {
  if (!api || !platformToken || !tenantId) return;
  await expectJson<Tenant>(api, `/tenants/${tenantId}`, 'PATCH', 200, {
    headers: apiHeaders(platformToken),
    data: { status: 'INACTIVE' },
  });
  const tenant = await expectJson<Tenant>(api, `/tenants/${tenantId}`, 'GET', 200, {
    headers: apiHeaders(platformToken),
  });
  expect(tenant.status).toBe('INACTIVE');
}

async function createDisposableTenant(): Promise<void> {
  const platformEmail = requiredEnv(
    process.env.E2E_PLATFORM_EMAIL ?? process.env.PLATFORM_SUPER_ADMIN_EMAIL,
    'E2E_PLATFORM_EMAIL',
  );
  const platformPassword = requiredEnv(
    process.env.E2E_PLATFORM_PASSWORD ?? process.env.PLATFORM_SUPER_ADMIN_PASSWORD,
    'E2E_PLATFORM_PASSWORD',
  );
  api = await request.newContext({ baseURL: API_BASE_URL });

  platformToken = await platformAccessToken({
    apiUrl: `${API_BASE_URL}${API_PREFIX}`,
    email: platformEmail,
    password: platformPassword,
  });

  const created = await expectJson<Tenant>(api, '/tenants', 'POST', 201, {
    headers: apiHeaders(platformToken),
    data: {
      name: `Tenant sintético MOD05 E3 ${RUN_ID}`,
      slug: TENANT_SLUG,
      contactEmail: `qa-${RUN_ID}@example.invalid`,
      adminEmail: TENANT_ADMIN_EMAIL,
      settings: {
        timezone: 'America/Bogota',
        currency: 'COP',
        features: { mfa_required_all: false },
      },
    },
  });
  tenantId = created.id;
  tenantSchema = created.schemaName;
  expect(created.slug).toBe(TENANT_SLUG);
  expect(tenantSchema).toMatch(/^tenant_srqa_mod05_e3_[a-f0-9]{12}$/u);

  await expect
    .poll(
      async () => {
        const current = await expectJson<Tenant>(api!, `/tenants/${tenantId}`, 'GET', 200, {
          headers: apiHeaders(platformToken!),
        });
        if (current.status === 'PROVISIONING_FAILED') {
          throw new Error('El provisioning del tenant E2E terminó en fallo.');
        }
        return current.status;
      },
      { timeout: 120_000, intervals: [1_000, 2_000, 5_000] },
    )
    .toBe('ACTIVE');

  tenantAdminPassword = `Qa9!${randomBytes(18).toString('hex')}`;
  // `admin-recovery` (ADR-120 ola 7): motivo y TOTP del operador. La recuperación deja al
  // administrador con MFA exigido; el helper lo inscribe, quita la exigencia y lo desactiva, para
  // que el navegador entre con clave sola como antes.
  const admin = await provisionTenantAdminAccess({
    apiUrl: `${API_BASE_URL}${API_PREFIX}`,
    platformToken: platformToken!,
    tenantId: tenantId!,
    slug: TENANT_SLUG,
    newPassword: tenantAdminPassword,
  });
  tenantAdminToken = admin.accessToken;
}

async function ensureTenantDatabase(): Promise<void> {
  if (db) return;
  const dbName = requiredEnv(process.env.DB_NAME, 'DB_NAME');
  expect(dbName).toMatch(/^(dbiw|test|iwana_it_[a-z0-9_]+)$/u);
  db = new PgClientConstructor({
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: Number(process.env.DB_PORT ?? 5432),
    database: dbName,
    user: requiredEnv(process.env.DB_USER, 'DB_USER'),
    password: requiredEnv(process.env.DB_PASSWORD, 'DB_PASSWORD'),
    connectionTimeoutMillis: 5_000,
  });
  await db.connect();
}

async function seedExpediente(
  withPrimaryContact: boolean,
  createLegalText: boolean,
  page: Page,
): Promise<SeededExpediente> {
  const token = requiredEnv(tenantAdminToken, 'sesión sintética de tenant');
  const slug = TENANT_SLUG;
  const headers = apiHeaders(token, slug);
  const suffix = randomUUID().replace(/-/gu, '').slice(0, 8);
  const fullName = `Persona sintética ${suffix}`;

  if (createLegalText) {
    await expectJson<{ id: string }>(api!, '/privacy/legal-texts', 'POST', 201, {
      headers,
      data: {
        type: 'AUTORIZACION',
        version: `qa-${RUN_ID}`,
        content: 'Texto de autorización sintético para prueba E2E.',
      },
    });
  }

  const created = await expectJson<{ id: string }>(api!, '/crm/expedientes', 'POST', 201, {
    headers,
    data: {
      fullName,
      acquisitionChannel: 'WEB',
      customerSegment: 'RESIDENTIAL',
      sourceDetail: `Fixture sintético E2E ${suffix}`,
    },
  });

  const updateSection = async (section: string, data: Record<string, unknown>) =>
    expectJson<{ id: string }>(
      api!,
      `/crm/expedientes/${created.id}/sections/${section}`,
      'PATCH',
      200,
      { headers, data: { data } },
    );

  await updateSection('identification', {
    personType: 'PERSONA_NATURAL',
    documentType: 'CC',
    documentNumber: syntheticCcDocument(),
    firstName: 'Persona',
    lastName: `Sintética ${suffix}`,
  });
  // El primer expediente se convierte realmente sin canal principal. El segundo
  // es un fixture legado separado que comienza con canales para completar R5.
  await updateSection('contact', {
    ...(withPrimaryContact
      ? {
          emailPrimary: `expediente-${suffix}@example.invalid`,
          phonePrimary: '3005550103',
        }
      : {}),
    altContactName: `Contacto alternativo ${suffix}`,
    altContactPhone: '3005550101',
  });
  await updateSection('location', {
    address: 'Dirección sintética 101',
    municipality: 'Bogotá',
    department: 'Cundinamarca',
    postalCode: '110111',
    stratum: 2,
    neighborhood: 'Sector sintético',
    latitude: 4.711,
    longitude: -74.072,
  });
  await updateSection('commercial_interest', {
    acquisitionChannel: 'WEB',
    interestedPlanId: `fixture-plan-${suffix}`,
  });
  await updateSection('technical_feasibility', {
    feasibility: 'VIABLE',
    candidateTechnologies: ['FIBER'],
    availableTechnology: 'FIBER',
    evaluationSource: 'TECHNICAL_SITE_VISIT',
    technicalConfidence: 'HIGH',
  });
  await updateSection('legal_consent', {
    identityVerified: 'VERIFIED',
    legalComplianceStatus: 'APPROVED',
  });

  // A18: publicar AUTORIZACION y capturar tratamiento contractual con medio
  // antes de emitir el evento real de conversión.
  const treatmentConsent = await expectJson<{
    consentType: string;
    status: string;
    channel: string;
    legalTextVersion: string;
  }>(api!, `/crm/expedientes/${created.id}/consents`, 'POST', 201, {
    headers,
    data: {
      consentType: 'TRATAMIENTO_DATOS',
      status: 'ACEPTADO',
      channel: 'TELEFONO',
      evidenceRef: `qa-e3-${suffix}`,
    },
  });
  expect(treatmentConsent).toMatchObject({
    consentType: 'TRATAMIENTO_DATOS',
    status: 'ACEPTADO',
    channel: 'TELEFONO',
    legalTextVersion: `qa-${RUN_ID}`,
  });

  await ensureTenantDatabase();

  const schema = requiredEnv(tenantSchema, 'schema sintético');
  expect(schema).toMatch(/^tenant_srqa_mod05_e3_[a-f0-9]{12}$/u);
  const statusUpdate = await db.query(
    `UPDATE "${schema}".expediente_records
        SET previous_status = 'EN_COTIZACION', status = 'LISTO_PARA_INSTALACION', status_changed_at = now()
      WHERE id = $1 AND tenant_id = $2 AND status = 'NUEVO_POTENCIAL'
      RETURNING id`,
    [created.id, tenantId],
  );
  expect(statusUpdate.rowCount).toBe(1);
  await db.query(
    `INSERT INTO "${schema}".crm_conversion_failures
       (tenant_id, expediente_id, event_name, error_code, attempts, first_failed_at, last_failed_at)
     VALUES ($1, $2, 'crm.expediente.ready-for-installation', 'E2E_FIXTURE_PENDING', 1, now(), now())`,
    [tenantId, created.id],
  );

  const retried = await expectJson<{ retried: boolean; resolved: boolean }>(
    api!,
    `/crm/expedientes/${created.id}/retry-conversion`,
    'POST',
    201,
    { headers },
  );
  expect(retried.retried).toBe(true);
  if (!retried.resolved) {
    const schema = requiredEnv(tenantSchema, 'schema sintético');
    const failure = await db!.query(
      `SELECT error_code
         FROM "${schema}".crm_conversion_failures
        WHERE expediente_id = $1
          AND event_name = 'crm.expediente.ready-for-installation'
          AND resolved_at IS NULL`,
      [created.id],
    );
    expect(failure.rowCount).toBe(1);
    const errorCode = String(failure.rows[0]?.['error_code'] ?? '');
    expect(errorCode).toMatch(/^[A-Z0-9_]+$/u);

    await page.goto(`/dashboard/crm/expedientes/${created.id}`);
    const failureBanner = page.getByRole('alert');
    await expect(failureBanner).toBeVisible();
    const failureMessage = await failureBanner.innerText();
    expect(failureMessage.trim()).not.toBe('');
    expect(failureMessage).not.toContain(errorCode);
  } else {
    console.info(
      'E2E F2: conversión completada; la condición de aserción del banner de fallo no se activó.',
    );
  }
  expect(retried.resolved).toBe(true);

  await expect
    .poll(
      async () => {
        const bootstrap = await expectJson<{ subscriberSummary: { id: string } | null }>(
          api!,
          `/crm/expedientes/${created.id}/bootstrap`,
          'GET',
          200,
          { headers },
        );
        return bootstrap.subscriberSummary?.id ?? null;
      },
      { timeout: 20_000, intervals: [250, 500, 1_000] },
    )
    .toBeTruthy();
  const finalBootstrap = await expectJson<{ subscriberSummary: { id: string } | null }>(
    api!,
    `/crm/expedientes/${created.id}/bootstrap`,
    'GET',
    200,
    { headers },
  );
  const createdSubscriberId = finalBootstrap.subscriberSummary?.id;
  expect(createdSubscriberId).toBeTruthy();

  const subscriber360 = await expectJson<{
    habeasData: Array<{ purpose: string; granted: boolean; channel: string }>;
  }>(api!, `/crm/subscribers/${createdSubscriberId}/360`, 'GET', 200, { headers });
  expect(subscriber360.habeasData).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        purpose: 'TRATAMIENTO_CONTRACTUAL',
        granted: true,
        channel: 'TELEFONO',
      }),
    ]),
  );

  return { id: created.id, fullName, subscriberId: createdSubscriberId! };
}

async function nullSubscriberContact(subscriber: SeededExpediente): Promise<void> {
  await ensureTenantDatabase();
  const schema = requiredEnv(tenantSchema, 'schema sintético');
  expect(schema).toMatch(/^tenant_srqa_mod05_e3_[a-f0-9]{12}$/u);
  const result = await db!.query(
    `UPDATE "${schema}".subscribers
        SET email_encrypted = NULL, email_hmac = NULL, phone_encrypted = NULL, phone_hmac = NULL
      WHERE id = $1 AND tenant_id = $2 AND expediente_id = $3
      RETURNING id`,
    [subscriber.subscriberId, tenantId, subscriber.id],
  );
  expect(result.rowCount).toBe(1);
}

async function assertNoPlaceholderOrRawEnum(page: Page): Promise<void> {
  const visibleText = await page.locator('body').innerText();
  expect(visibleText).not.toMatch(PLACEHOLDER_OR_RAW_ENUM);
}

async function chooseOption(page: Page, label: string, optionLabel: string): Promise<void> {
  await page.getByRole('combobox', { name: label }).click();
  await page.getByRole('option', { name: optionLabel, exact: true }).click();
}

// R3: el cierre manual a «Cliente activo» es una excepción con permiso y motivo; se pide en un diálogo.
async function submitCloseAsActiveClient(page: Page, expedienteId: string) {
  const dialog = page.getByRole('dialog', { name: 'Cerrar como cliente activo' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Motivo del cierre').fill('Regularización de prueba sin instalación');
  const responsePromise = page.waitForResponse(
    (response) =>
      response.url().includes(`/crm/expedientes/${expedienteId}/status`) &&
      response.request().method() === 'PATCH',
  );
  // `exact`: el × se llama «Cerrar Cerrar como cliente activo» (§3.16) y contiene el mismo texto.
  await dialog.getByRole('button', { name: 'Cerrar como cliente activo', exact: true }).click();
  return { dialog, response: await responsePromise };
}

async function loginInPortal(page: Page): Promise<void> {
  await page.goto('/auth/login');
  await page.getByLabel('Empresa').fill(TENANT_SLUG);
  await page.getByLabel('Correo electrónico').fill(TENANT_ADMIN_EMAIL);
  await page
    .locator('input[autocomplete="current-password"]')
    .fill(requiredEnv(tenantAdminPassword, 'contraseña efímera de tenant'));
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).toHaveURL(/\/dashboard$/u);
}

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test.describe('MOD05 E3 — contacto pendiente contra Portal y API reales', () => {
  test.skip(
    missingLiveEnvironment.length > 0,
    `Entorno E2E real omitido; faltan variables: ${missingLiveEnvironment.join(', ')}.`,
  );

  test.setTimeout(300_000);

  test.beforeAll(async () => {
    allowDisposableTenantSetup();
    const dbName = requiredEnv(process.env.DB_NAME, 'DB_NAME');
    expect(dbName).toMatch(/^(dbiw|test|iwana_it_[a-z0-9_]+)$/u);
    try {
      await createDisposableTenant();
    } catch (error) {
      await rethrowAfterCleanup(error, deactivateTenantAndVerify);
    }
  });

  test.afterAll(async () => {
    try {
      await deactivateTenantAndVerify();
      if (tenantId) console.info(`QA tenant ${TENANT_SLUG}: final status INACTIVE confirmed.`);
    } finally {
      if (db) await db.end();
      if (api) await api.dispose();
    }
  });

  test('verifica CA-E3-01..04 y el flujo de contacto pendiente con API real', async ({ page }) => {
    const createRequests: string[] = [];
    page.on('request', (requestEvent) => {
      const url = new URL(requestEvent.url());
      if (url.pathname.endsWith('/crm/subscribers') && requestEvent.method() === 'POST') {
        createRequests.push(url.pathname);
      }
    });

    await loginInPortal(page);
    // Primer caso: conversión HTTP real con expediente sin canal principal.
    const noContact = await seedExpediente(false, true, page);

    // El ingreso comercial lleva al tablero de Oportunidades; el formulario de alta es el diálogo
    // de «Nueva oportunidad» (spec CRM 2026-05-11 §9.4), que ya no vive en línea.
    await page.goto('/dashboard/crm/subscribers/new');
    await expect(page).toHaveURL(/\/dashboard\/crm\/expedientes#nueva-oportunidad$/);
    // El hash `#nueva-oportunidad` abre el diálogo por sí solo, sin pulsar el botón.
    const createDialog = page.getByRole('dialog', { name: 'Nueva oportunidad' });
    await expect(createDialog).toBeVisible();
    await expect(createDialog.getByRole('heading', { name: 'Nueva oportunidad' })).toBeVisible();
    expect(createRequests).toHaveLength(0);
    await page.keyboard.press('Escape');
    await expect(createDialog).toHaveCount(0);

    await page.goto(`/dashboard/crm/subscribers/${noContact.subscriberId}`);
    await expect(page.getByRole('heading', { name: noContact.fullName })).toBeVisible();
    // Spec MOD05 UISP §3 G: el aviso vive en la fila del título y, además, como insignia
    // derivada de la tarjeta de identidad. Ambos deben verse.
    const contactPendingNotices = page.getByText('Contacto pendiente', { exact: true });
    await expect(contactPendingNotices).toHaveCount(2);
    await expect(contactPendingNotices.first()).toBeVisible();
    await expect(
      page
        .getByRole('list', { name: 'Insignias del suscriptor' })
        .getByRole('listitem')
        .filter({ hasText: 'Contacto pendiente' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Agregar contacto' })).toBeVisible();
    await assertNoPlaceholderOrRawEnum(page);

    // CA-E3-03: un PROSPECT no se activa por PATCH /status; el API reserva la
    // transición a los flujos de ciclo de vida y el portal ofrece completar
    // el contacto pendiente.
    const subscriberRejection = await api!.fetch(
      `${API_PREFIX}/crm/subscribers/${noContact.subscriberId}/status`,
      {
        method: 'PATCH',
        headers: apiHeaders(tenantAdminToken!, TENANT_SLUG),
        data: { targetStatus: 'ACTIVE' },
      },
    );
    expect(subscriberRejection.status()).toBe(409);
    expect((await subscriberRejection.json()) as { code?: string }).toMatchObject({
      code: 'SUBSCRIBER_STATUS_DERIVED',
    });
    await expect(page.getByRole('button', { name: 'Cambiar estado' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Agregar contacto' })).toBeVisible();
    const pendingSubscriber = await expectJson<{ status: string; contactPending: boolean }>(
      api!,
      `/crm/subscribers/${noContact.subscriberId}`,
      'GET',
      200,
      { headers: apiHeaders(tenantAdminToken!, TENANT_SLUG) },
    );
    expect(pendingSubscriber).toMatchObject({ status: 'PROSPECT', contactPending: true });
    await assertNoPlaceholderOrRawEnum(page);

    // El validador previo requiere las seis secciones al 100%; como este
    // expediente se convirtió realmente sin contacto, se registra el 400
    // INVALID_STATUS_TRANSITION y se confirma que no cambió su estado.
    await page.goto(`/dashboard/crm/expedientes/${noContact.id}`);
    await expect(page.getByRole('heading', { name: noContact.fullName })).toBeVisible();
    await page.getByRole('button', { name: 'Cambiar etapa' }).click();
    await chooseOption(page, 'Nueva etapa', 'Cliente activo');
    await page.getByRole('button', { name: 'Aplicar cambio' }).click();
    const { dialog: incompleteDialog, response: incompleteRejection } =
      await submitCloseAsActiveClient(page, noContact.id);
    expect(incompleteRejection.status()).toBe(400);
    expect((await incompleteRejection.json()) as { code?: string }).toMatchObject({
      code: 'INVALID_STATUS_TRANSITION',
    });
    // El diálogo sigue abierto con el aviso del rechazo; se cierra sin cambiar la etapa.
    await expect(incompleteDialog.getByRole('alert')).toBeVisible();
    await incompleteDialog.getByRole('button', { name: 'Cancelar' }).click();
    await expect(incompleteDialog).toHaveCount(0);
    const unchangedExpediente = await expectJson<{ status: string }>(
      api!,
      `/crm/expedientes/${noContact.id}`,
      'GET',
      200,
      { headers: apiHeaders(tenantAdminToken!, TENANT_SLUG) },
    );
    expect(unchangedExpediente.status).toBe('LISTO_PARA_INSTALACION');
    await expect(currentStatusValue(page)).toContainText('Listo para instalación');
    await assertNoPlaceholderOrRawEnum(page);

    // Agregar contacto al suscriptor realmente convertido sin canales y
    // comprobar que ahora sí se activa mediante el Portal y el API.
    await page.goto(`/dashboard/crm/subscribers/${noContact.subscriberId}`);
    await expect(page.getByRole('heading', { name: noContact.fullName })).toBeVisible();
    await page.getByRole('button', { name: 'Agregar contacto' }).click();
    await expect(page.getByRole('tab', { name: 'Datos' })).toHaveAttribute('aria-selected', 'true');
    const noContactEmail = `subscriber-${RUN_ID}@example.invalid`;
    await page.getByLabel('Correo principal').fill(noContactEmail);
    await page
      .getByRole('region', { name: 'Contacto' })
      .getByRole('button', { name: 'Guardar cambios' })
      .click();
    await expect(page.getByText('Contacto pendiente', { exact: true })).toHaveCount(0);
    const completedSubscriber = await expectJson<{
      status: string;
      contactPending: boolean;
      email: string | null;
    }>(api!, `/crm/subscribers/${noContact.subscriberId}`, 'GET', 200, {
      headers: apiHeaders(tenantAdminToken!, TENANT_SLUG),
    });
    expect(completedSubscriber.contactPending).toBe(false);
    expect(completedSubscriber.email).toBe(noContactEmail);
    await assertNoPlaceholderOrRawEnum(page);

    const completedNoContactSubscriber = await expectJson<{
      status: string;
      contactPending: boolean;
    }>(api!, `/crm/subscribers/${noContact.subscriberId}`, 'GET', 200, {
      headers: apiHeaders(tenantAdminToken!, TENANT_SLUG),
    });
    expect(completedNoContactSubscriber).toMatchObject({
      status: 'PROSPECT',
      contactPending: false,
    });
    const noContactExpediente = await expectJson<{ status: string }>(
      api!,
      `/crm/expedientes/${noContact.id}`,
      'GET',
      200,
      { headers: apiHeaders(tenantAdminToken!, TENANT_SLUG) },
    );
    expect(noContactExpediente.status).toBe('LISTO_PARA_INSTALACION');
    await assertNoPlaceholderOrRawEnum(page);

    // Segundo caso separado: fixture legado sintético con expediente completo
    // y subscriber sin canales. Permite llegar al guard R5 sin alterar la
    // conversión sin contacto del primer caso.
    const legacy = await seedExpediente(true, false, page);
    await nullSubscriberContact(legacy);
    const legacyPending = await expectJson<{ status: string; contactPending: boolean }>(
      api!,
      `/crm/subscribers/${legacy.subscriberId}`,
      'GET',
      200,
      { headers: apiHeaders(tenantAdminToken!, TENANT_SLUG) },
    );
    expect(legacyPending).toMatchObject({ status: 'PROSPECT', contactPending: true });

    await page.goto(`/dashboard/crm/expedientes/${legacy.id}`);
    await expect(page.getByRole('heading', { name: legacy.fullName })).toBeVisible();
    await page.getByRole('button', { name: 'Cambiar etapa' }).click();
    await chooseOption(page, 'Nueva etapa', 'Cliente activo');
    await page.getByRole('button', { name: 'Aplicar cambio' }).click();
    const { dialog: contactDialog, response: expedienteRejection } =
      await submitCloseAsActiveClient(page, legacy.id);
    expect(expedienteRejection.status()).toBe(422);
    expect((await expedienteRejection.json()) as { code?: string }).toMatchObject({
      code: 'EXPEDIENTE_SUBSCRIBER_CONTACT_REQUIRED',
    });
    await expect(contactDialog.getByText('Falta un medio de contacto')).toBeVisible();
    await expect(
      contactDialog.getByText(
        'El suscriptor no tiene teléfono ni correo registrados. Agrégalo en su ficha y vuelve a intentarlo.',
        { exact: true },
      ),
    ).toBeVisible();
    // El contacto se completa en la pestaña «Datos» de la ficha.
    const subscriberLink = contactDialog.getByRole('link', { name: 'Abrir ficha del suscriptor' });
    await expect(subscriberLink).toHaveAttribute(
      'href',
      `/dashboard/crm/subscribers/${legacy.subscriberId}?tab=datos`,
    );
    const stillPendingLegacyExpediente = await expectJson<{ status: string }>(
      api!,
      `/crm/expedientes/${legacy.id}`,
      'GET',
      200,
      { headers: apiHeaders(tenantAdminToken!, TENANT_SLUG) },
    );
    expect(stillPendingLegacyExpediente.status).toBe('LISTO_PARA_INSTALACION');
    await assertNoPlaceholderOrRawEnum(page);

    // El enlace de R5 lleva al suscriptor; «Agregar contacto» abre Datos.
    await subscriberLink.click();
    await expect(page.getByRole('heading', { name: legacy.fullName })).toBeVisible();
    await page.getByRole('button', { name: 'Agregar contacto' }).click();
    await expect(page.getByRole('tab', { name: 'Datos' })).toHaveAttribute('aria-selected', 'true');
    const legacyEmail = `legacy-subscriber-${RUN_ID}@example.invalid`;
    await page.getByLabel('Correo principal').fill(legacyEmail);
    await page
      .getByRole('region', { name: 'Contacto' })
      .getByRole('button', { name: 'Guardar cambios' })
      .click();
    await expect(page.getByText('Contacto pendiente', { exact: true })).toHaveCount(0);
    const completedLegacySubscriber = await expectJson<{
      status: string;
      contactPending: boolean;
      email: string | null;
    }>(api!, `/crm/subscribers/${legacy.subscriberId}`, 'GET', 200, {
      headers: apiHeaders(tenantAdminToken!, TENANT_SLUG),
    });
    expect(completedLegacySubscriber).toMatchObject({ contactPending: false, email: legacyEmail });
    await expectJson(
      api!,
      `/crm/subscribers/${legacy.subscriberId}/section/identification`,
      'PATCH',
      200,
      {
        headers: apiHeaders(tenantAdminToken!, TENANT_SLUG),
        data: { vatResponsibility: 'NO_RESPONSABLE' },
      },
    );
    await assertNoPlaceholderOrRawEnum(page);

    await page.goto(`/dashboard/crm/expedientes/${legacy.id}`);
    await expect(page.getByRole('heading', { name: legacy.fullName })).toBeVisible();
    await page.getByRole('button', { name: 'Cambiar etapa' }).click();
    await chooseOption(page, 'Nueva etapa', 'Cliente activo');
    await page.getByRole('button', { name: 'Aplicar cambio' }).click();
    const { response: expedienteActivation } = await submitCloseAsActiveClient(page, legacy.id);
    expect(expedienteActivation.status()).toBe(200);
    // Este caso no tiene soportes: la API responde con su aviso y este reemplaza al mensaje de éxito.
    // El mensaje de éxito lo cubre `[id]/page.spec.tsx` (UX9); aquí basta con que el diálogo cierre.
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(currentStatusValue(page)).toContainText('Activo');
    const finalLegacyExpediente = await expectJson<{ status: string }>(
      api!,
      `/crm/expedientes/${legacy.id}`,
      'GET',
      200,
      { headers: apiHeaders(tenantAdminToken!, TENANT_SLUG) },
    );
    expect(finalLegacyExpediente.status).toBe('CLIENTE_ACTIVO');
    const listed = await expectJson<Array<{ id: string; status: string }>>(
      api!,
      '/crm/subscribers/search?status=ACTIVE',
      'POST',
      200,
      { headers: apiHeaders(tenantAdminToken!, TENANT_SLUG), data: { search: legacy.fullName } },
    );
    expect(listed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: legacy.subscriberId, status: 'ACTIVE' }),
      ]),
    );
    // ADR-120 SR-02: un correo no filtra `data`; con `lookup` sale aparte, solo con id y nombre.
    const byEmail = await api!.fetch(`${API_PREFIX}/crm/subscribers/search?status=ACTIVE`, {
      method: 'POST',
      headers: apiHeaders(tenantAdminToken!, TENANT_SLUG),
      data: { search: legacyEmail },
    });
    expect(byEmail.status()).toBe(200);
    const byEmailBody = (await byEmail.json()) as {
      data: Array<{ id: string }>;
      identifierMatches?: Array<Record<string, unknown>>;
    };
    expect(byEmailBody.data.some((row) => row.id === legacy.subscriberId)).toBe(false);
    const identifierMatch = byEmailBody.identifierMatches?.find(
      (row) => row['id'] === legacy.subscriberId,
    );
    expect(identifierMatch).toBeDefined();
    expect(Object.keys(identifierMatch ?? {}).sort()).toEqual(['displayName', 'id']);
    // La API normaliza las mayúsculas del nombre visible (`Persona Sintética`); se compara sin ellas.
    expect(String(identifierMatch?.['displayName']).toLowerCase()).toBe(
      legacy.fullName.toLowerCase(),
    );
    await assertNoPlaceholderOrRawEnum(page);
  });
});
