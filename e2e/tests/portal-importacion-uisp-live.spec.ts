import { randomBytes, randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, request, test, type APIRequestContext, type Page } from '@playwright/test';

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { platformAccessToken } from '../../scripts/lib/platform-session.mjs';
import { provisionTenantAdminAccess } from '../../scripts/lib/tenant-admin-recovery.mjs';
import { allowDisposableTenantSetup, rethrowAfterCleanup } from './helpers/disposable-tenant';
import { chooseSelectOption } from './helpers/select-option';

// Se reutiliza el fixture sintético del módulo (apps/api, CommonJS con `jszip` propio). El
// cargador ESM de Playwright no lo transpila fuera de este paquete, así que se transpila aquí y se
// evalúa con un `require` anclado en su carpeta.
type UispFixtureModule =
  typeof import('../../apps/api/src/modules/migration/test/uisp-zip.fixture');
function loadUispFixture(): UispFixtureModule {
  const path = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../apps/api/src/modules/migration/test/uisp-zip.fixture.ts',
  );
  const { outputText } = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const module = { exports: {} as UispFixtureModule };
  new Function('require', 'module', 'exports', outputText)(
    createRequire(path),
    module,
    module.exports,
  );
  return module.exports;
}
const { buildSyntheticUispZip, syntheticAttachmentBytes, syntheticTicketAttachments } =
  loadUispFixture();

/**
 * Importación desde UISP (spec 2026-11-10 v1.1, ADR-110) contra Portal, API y worker reales.
 * CA-1 (paquete legible y verificado), CA-3 (simulación, 9 tareas sin fuente, conciliación),
 * CA-4 (histórico importado sin numeración ni estado fiscal),
 * CA-6 (promoción idempotente y reversión por lote) y a11y claro/oscuro.
 * Tenant desechable: nunca toca tenant_iwana. Datos 100 % sintéticos (fixture del módulo).
 */

type Envelope<T> = { data: T };
type Tenant = { id: string; slug: string; schemaName: string; status: string };
type BatchReport = {
  id: string;
  status: string;
  counts: {
    procesamiento: string;
    archivos: { recibidos: number; leidos: number };
    entidades: Record<string, { leidos: number; validos: number; rechazados: number }>;
    observaciones: Record<string, number>;
    tareasSinFuente: number;
    titulares?: { complementados: number };
  };
  promotion: {
    procesamiento: string;
    promovidos: Record<string, number>;
    adjuntosTickets?: {
      importados: number;
      existentes: number;
      noImportados: Record<string, number>;
    };
  } | null;
  reconciliation: { resultado: string; titulares: number; conciliados: number } | null;
};
type BillingDocument = {
  id: string;
  status: string;
  number: string | null;
  externalNumber?: string | null;
  subscriberId: string;
};

const API_BASE_URL = process.env.API_BASE_URL ?? 'http://127.0.0.1:3000';
const API_PREFIX = '/api/v1';
const RUN_ID = randomUUID().replace(/-/gu, '').slice(0, 12);
const TENANT_PREFIX = 'srqa-uisp-imp-';
const TENANT_SLUG = `${TENANT_PREFIX}${RUN_ID}`;
const TENANT_ADMIN_EMAIL = `${TENANT_PREFIX}${RUN_ID}@example.invalid`;
const PLAN_NAME = `Plan QA importación ${RUN_ID.slice(0, 6)}`;
const TAG_NAME = `Etiqueta QA ${RUN_ID.slice(0, 6)}`;
// Tres clientes × un ticket con 3 tareas que no viajan = 9 tareas sin fuente (CA-3).
const CLIENT_IDS = [9101, 9102, 9103] as const;
const missingLiveEnvironment = [
  !(process.env.E2E_PLATFORM_EMAIL?.trim() || process.env.PLATFORM_SUPER_ADMIN_EMAIL?.trim())
    ? 'E2E_PLATFORM_EMAIL o PLATFORM_SUPER_ADMIN_EMAIL'
    : null,
  !(process.env.E2E_PLATFORM_PASSWORD?.trim() || process.env.PLATFORM_SUPER_ADMIN_PASSWORD?.trim())
    ? 'E2E_PLATFORM_PASSWORD o PLATFORM_SUPER_ADMIN_PASSWORD'
    : null,
].filter((name): name is string => name !== null);

let api: APIRequestContext | undefined;
let platformToken: string | undefined;
let tenantAdminToken: string | undefined;
let tenantAdminPassword: string | undefined;

function requiredEnv(value: string | undefined, key: string): string {
  if (!value) throw new Error(`Falta configurar ${key} para el E2E real.`);
  return value;
}

function apiHeaders(token: string, slug?: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, ...(slug ? { 'X-Tenant-Slug': slug } : {}) };
}

function tenantHeaders(): Record<string, string> {
  return apiHeaders(requiredEnv(tenantAdminToken, 'sesión sintética de tenant'), TENANT_SLUG);
}

async function expectJson<T>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH',
  status: number,
  options: { headers?: Record<string, string>; data?: unknown; multipart?: unknown } = {},
): Promise<T> {
  const response = await api!.fetch(`${API_PREFIX}${path}`, { method, ...options } as never);
  const body = (await response.json().catch(() => ({}))) as Envelope<T> & {
    code?: unknown;
    message?: unknown;
  };
  expect(
    response.status(),
    `API ${method} ${path}: HTTP ${response.status()} (${String(body.code ?? body.message ?? 'sin detalle')})`,
  ).toBe(status);
  // Algunos endpoints (comentarios y enlace firmado de un adjunto) responden sin `{ data }`.
  const enveloped =
    body !== null && typeof body === 'object' && !Array.isArray(body) && 'data' in body;
  return (enveloped ? body.data : body) as T;
}

async function cleanupQaTenants(): Promise<void> {
  if (!api || !platformToken) return;
  const tenants = await expectJson<Tenant[]>(
    `/tenants?search=${TENANT_PREFIX}&limit=100&offset=0`,
    'GET',
    200,
    { headers: apiHeaders(platformToken) },
  );
  const pattern = new RegExp(`^${TENANT_PREFIX}[a-f0-9]{12}$`, 'u');
  for (const tenant of tenants.filter((candidate) => pattern.test(candidate.slug))) {
    if (tenant.status === 'ACTIVE') {
      await expectJson<Tenant>(`/tenants/${tenant.id}`, 'PATCH', 200, {
        headers: apiHeaders(platformToken),
        data: { status: 'INACTIVE' },
      });
    }
    const deleted = await api.fetch(`${API_PREFIX}/tenants/${tenant.id}`, {
      method: 'DELETE',
      headers: apiHeaders(platformToken),
    });
    expect(deleted.status()).toBe(204);
  }
}

async function createDisposableTenant(): Promise<void> {
  api = await request.newContext({ baseURL: API_BASE_URL });
  platformToken = await platformAccessToken({
    apiUrl: `${API_BASE_URL}${API_PREFIX}`,
    email: requiredEnv(
      process.env.E2E_PLATFORM_EMAIL ?? process.env.PLATFORM_SUPER_ADMIN_EMAIL,
      'E2E_PLATFORM_EMAIL',
    ),
    password: requiredEnv(
      process.env.E2E_PLATFORM_PASSWORD ?? process.env.PLATFORM_SUPER_ADMIN_PASSWORD,
      'E2E_PLATFORM_PASSWORD',
    ),
  });
  const created = await expectJson<Tenant>('/tenants', 'POST', 201, {
    headers: apiHeaders(platformToken),
    data: {
      name: `Tenant sintético importación UISP ${RUN_ID}`,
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
  expect(created.schemaName).toMatch(/^tenant_srqa_uisp_imp_[a-f0-9]{12}$/u);
  expect(created.schemaName).not.toBe('tenant_iwana');
  await expect
    .poll(
      async () => {
        const current = await expectJson<Tenant>(`/tenants/${created.id}`, 'GET', 200, {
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
    tenantId: created.id,
    slug: TENANT_SLUG,
    newPassword: tenantAdminPassword,
  });
  tenantAdminToken = admin.accessToken;

  // Destinos de las equivalencias: un plan activo y una etiqueta del catálogo del tenant.
  const plan = await expectJson<{ id: string }>('/commercial/catalog/plans', 'POST', 201, {
    headers: tenantHeaders(),
    data: {
      name: PLAN_NAME,
      vatConcept: 'INTERNET_ACCESS',
      technology: 'FIBER',
      downloadSpeedMbps: 100,
      uploadSpeedMbps: 50,
      installationRule: 'ALWAYS',
    },
  });
  // Un plan sin precio vigente para el segmento del titular no puede congelarse en el contrato
  // importado (snapshot de MOD06): los titulares sintéticos son personas naturales.
  await expectJson(`/commercial/catalog/${plan.id}/prices`, 'POST', 201, {
    headers: tenantHeaders(),
    data: { customerSegment: 'RESIDENTIAL', basePrice: '80000.00', installationFee: '0.00' },
  });
  await expectJson('/crm/subscriber-tags', 'POST', 201, {
    headers: tenantHeaders(),
    data: { name: TAG_NAME, color: '#1D4ED8' },
  });
}

async function syntheticZips(): Promise<Array<{ name: string; mimeType: string; buffer: Buffer }>> {
  return Promise.all(
    CLIENT_IDS.map(async (clientId, index) => ({
      name: `cliente-${clientId}.zip`,
      mimeType: 'application/zip',
      buffer: await buildSyntheticUispZip({
        clientId,
        document: `100000${clientId}`,
        lastName: `Sintético ${index + 1}`,
        stratum: '3',
      }),
    })),
  );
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

async function expectNoSeriousAxeViolations(page: Page, label: string): Promise<void> {
  // axe mide el contraste con la opacidad del momento: si una transición o un fundido sigue en
  // curso, marca `color-contrast` de forma intermitente (CI 2026-11-14 y 2026-11-15). Se espera a
  // que la página quede quieta; un contraste insuficiente real sigue fallando.
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => null))),
  );
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const blocking = result.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical',
  );
  // El resumen de CI está saneado: el mensaje lleva el selector y, en contraste, los colores
  // y la razón medida, para poder diagnosticar sin reproducir.
  const detail = blocking
    .flatMap((v) =>
      v.nodes.slice(0, 5).map((node) => {
        const data = (node.any[0]?.data ?? {}) as {
          fgColor?: string;
          bgColor?: string;
          contrastRatio?: number;
        };
        const colors = data.fgColor
          ? ` ${data.fgColor} sobre ${data.bgColor} (${data.contrastRatio}:1)`
          : '';
        return `${v.id} → ${node.target.join(' ')}${colors}`;
      }),
    )
    .join(' | ');
  expect(blocking, `axe ${label}: ${detail}`).toEqual([]);
}

/**
 * El `ThemeProvider` guarda la preferencia tras la primera carga y desde ahí ignora
 * `emulateMedia`: para medir en oscuro hay que cambiar la preferencia guardada.
 */
async function gotoWithTheme(page: Page, url: string, theme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await page.evaluate((value) => localStorage.setItem('iwana-theme', value), theme);
  await page.goto(url);
  await expect(page.locator('html')).toHaveClass(
    theme === 'dark' ? /\bdark\b/u : /^(?!.*\bdark\b)/u,
  );
}

async function axeLightAndDark(page: Page, url: string, ready: () => Promise<void>, label: string) {
  for (const theme of ['light', 'dark'] as const) {
    await gotoWithTheme(page, url, theme);
    await ready();
    await expectNoSeriousAxeViolations(page, `${label} (${theme})`);
  }
  await gotoWithTheme(page, url, 'light');
}

function getBatch(batchId: string): Promise<BatchReport> {
  return expectJson<BatchReport>(`/migration/batches/${batchId}`, 'GET', 200, {
    headers: tenantHeaders(),
  });
}

async function waitBatch(batchId: string, done: (report: BatchReport) => boolean) {
  await expect
    .poll(async () => done(await getBatch(batchId)), {
      timeout: 120_000,
      intervals: [1_000, 2_000, 4_000],
    })
    .toBe(true);
  return getBatch(batchId);
}

async function listSubscriberIds(): Promise<string[]> {
  const list = await expectJson<Array<{ id: string }>>(
    '/crm/subscribers?page=1&limit=50',
    'GET',
    200,
    { headers: tenantHeaders() },
  );
  return list.map((item) => item.id);
}

async function listDocuments(query = ''): Promise<BillingDocument[]> {
  return expectJson<BillingDocument[]>(`/billing/documents?page=1&limit=100${query}`, 'GET', 200, {
    headers: tenantHeaders(),
  });
}

/** Única escritura directa del spec: adelanta la fecha de borrado de un lote del tenant desechable. */
async function withTenantDb<T>(
  run: (query: (sql: string, params?: unknown[]) => Promise<unknown[]>) => Promise<T>,
): Promise<T> {
  const requireFromDb = createRequire(
    resolve(dirname(fileURLToPath(import.meta.url)), '../../packages/database/package.json'),
  );
  const { Client } = requireFromDb('pg') as {
    Client: new (config: Record<string, unknown>) => {
      connect(): Promise<void>;
      query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
      end(): Promise<void>;
    };
  };
  expect(process.env.DB_NAME, 'Solo una base de desarrollo o de E2E.').toMatch(/^dbiw/u);
  const client = new Client({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 5433),
    database: process.env.DB_NAME,
    user: process.env.DB_USER || process.env.DB_MIGRATOR_USER,
    password: process.env.DB_PASSWORD || process.env.DB_MIGRATOR_PASSWORD,
    connectionTimeoutMillis: 5000,
  });
  const schema = `tenant_${TENANT_SLUG.replace(/-/gu, '_')}`;
  expect(schema).toMatch(/^tenant_srqa_uisp_imp_[a-f0-9]{12}$/u);
  await client.connect();
  try {
    await client.query(`SET search_path TO "${schema}", public`);
    return await run(async (sql, params) => (await client.query(sql, params)).rows);
  } finally {
    await client.end();
  }
}

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test.describe('Importación desde UISP — ADR-110 contra Portal, API y worker reales', () => {
  test.skip(
    missingLiveEnvironment.length > 0,
    `Entorno E2E real omitido; faltan variables: ${missingLiveEnvironment.join(', ')}.`,
  );
  test.describe.configure({ mode: 'serial' });
  test.setTimeout(420_000);

  test.beforeAll(async () => {
    allowDisposableTenantSetup();
    try {
      await createDisposableTenant();
    } catch (error) {
      await rethrowAfterCleanup(error, cleanupQaTenants);
    }
  });

  test.afterAll(async () => {
    try {
      await cleanupQaTenants();
    } finally {
      await api?.dispose();
    }
  });

  test('CA-1/CA-3/CA-4/CA-6: simula, equivale, promueve, concilia y revierte', async ({ page }) => {
    await loginInPortal(page);

    // ── Subida y simulación (CA-1, CA-3) ──
    await page.goto('/dashboard/settings/imports');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.getByLabel('Archivos ZIP de clientes de UISP').setInputFiles(await syntheticZips());
    await expect(page.getByText('3 archivos seleccionados.', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Subir y simular' }).click();
    await expect(page).toHaveURL(/\/dashboard\/settings\/imports\/[0-9a-f-]{36}$/u);
    const batchId = new URL(page.url()).pathname.split('/').pop()!;

    const simulated = await waitBatch(
      batchId,
      (r) => r.status === 'SIMULADO' && r.counts.procesamiento === 'COMPLETADO',
    );
    expect(simulated.counts.archivos).toMatchObject({ recibidos: 3, leidos: 3 });
    expect(simulated.counts.entidades.SUSCRIPTOR?.leidos).toBe(3);
    expect(simulated.counts.entidades.CONTRATO?.leidos).toBe(6);
    expect(simulated.counts.entidades.DOCUMENTO_COBRO?.leidos).toBe(9);
    expect(simulated.counts.entidades.PAGO?.leidos).toBe(6);
    expect(simulated.counts.entidades.TICKET?.leidos).toBe(6);
    // Tres tickets con tareas que no viajan (observación) suman 9 tareas sin fuente.
    expect(simulated.counts.observaciones.TAREAS_SIN_FUENTE).toBe(3);
    expect(simulated.counts.tareasSinFuente).toBe(9);

    await expect(page.getByText('Simulado', { exact: true })).toBeVisible({ timeout: 30_000 });
    const entityTable = page.getByRole('table', { name: 'Registros por entidad' });
    await expect(entityTable.getByRole('row', { name: /^Suscriptores 3 /u })).toBeVisible();
    await expect(
      page
        .getByRole('list', { name: 'Observaciones' })
        .getByText('Tareas de UISP que no se importan: 9', { exact: true }),
    ).toBeVisible();

    // ── Equivalencias pendientes desde la UI (D4) ──
    await expect(page.getByText('Hay valores sin equivalencia', { exact: true })).toBeVisible();
    const pendingList = page.getByRole('list', { name: 'Equivalencias pendientes' });
    await expect(pendingList).toBeVisible();
    for (let guard = 0; guard < 12; guard += 1) {
      const rows = pendingList.getByRole('listitem');
      if ((await pendingList.count()) === 0 || (await rows.count()) === 0) break;
      const row = rows.first();
      const heading = (await row.locator('p').first().innerText()).trim();
      // `Select` del DS, no nativo (contrato v2.37 §3.2): combobox y opción en lugar de `selectOption`.
      const choose = (option: string | { index: number }) =>
        chooseSelectOption(page, row, 'Equivale en iWana a', option);
      if (heading.startsWith('Plan:')) await choose(PLAN_NAME);
      else if (heading.startsWith('Etiqueta:')) await choose(TAG_NAME);
      else await choose({ index: 1 });
      const saved = page.waitForResponse(
        (r) => r.url().includes('/migration/mappings') && r.request().method() === 'POST',
      );
      await row.getByRole('button', { name: /^Guardar equivalencia de / }).click();
      expect((await saved).status()).toBe(201);
      await expect(page.getByText(heading, { exact: true })).toHaveCount(0);
    }
    await expect(
      page.getByText('Todos los valores del lote tienen equivalencia.', { exact: true }),
    ).toBeVisible();

    await axeLightAndDark(
      page,
      `/dashboard/settings/imports/${batchId}`,
      () => expect(page.getByRole('button', { name: 'Promover' })).toBeVisible(),
      'informe del lote simulado',
    );
    await axeLightAndDark(
      page,
      '/dashboard/settings/imports',
      () => expect(page.getByRole('list', { name: 'Lotes de importación' })).toBeVisible(),
      'lista de importaciones',
    );

    // ── Promoción (CA-6) ──
    await page.goto(`/dashboard/settings/imports/${batchId}`);
    await page.getByRole('button', { name: 'Promover' }).click();
    const promoteDialog = page.getByRole('alertdialog', { name: 'Promover el lote' });
    await promoteDialog.getByRole('button', { name: 'Promover', exact: true }).click();
    const promoted = await waitBatch(
      batchId,
      (r) => (r.status === 'PROMOVIDO' || r.status === 'CONCILIADO') && r.promotion !== null,
    );
    // Solo conteos por entidad y motivo: el informe de promoción no lleva PII.
    const promotionReport = `informe de promoción: ${JSON.stringify(promoted.promotion)}`;
    expect(promoted.promotion?.promovidos.SUSCRIPTOR, promotionReport).toBe(3);
    expect(promoted.promotion?.promovidos.DOCUMENTO_COBRO, promotionReport).toBe(9);
    expect(promoted.promotion?.promovidos.PAGO, promotionReport).toBe(6);

    // Repetir la promoción del mismo lote se rechaza y no duplica.
    const repeat = await api!.fetch(`${API_PREFIX}/migration/batches/${batchId}/promote`, {
      method: 'POST',
      headers: tenantHeaders(),
    });
    expect(repeat.status()).toBe(409);
    const subscriberIds = await listSubscriberIds();
    expect(subscriberIds).toHaveLength(3);

    // ── Ficha: etiquetas, documentos importados y cobro histórico (CA-4) ──
    const subscriberId = subscriberIds[0]!;
    const detail = await expectJson<{ tags?: Array<{ name: string }> }>(
      `/crm/subscribers/${subscriberId}`,
      'GET',
      200,
      { headers: tenantHeaders() },
    );
    expect(detail.tags?.map((tag) => tag.name)).toContain(TAG_NAME);

    const documents = await listDocuments(`&subscriberId=${subscriberId}`);
    expect(documents).toHaveLength(3);
    for (const document of documents) {
      expect(document.status).toBe('IMPORTADO');
      expect(document.number, 'Un histórico importado no consume numeración (CA-4)').toBeNull();
      expect(document.externalNumber).toMatch(/^SINT-2023-[123]$/u);
    }
    expect(await listDocuments(`&subscriberId=${subscriberId}&status=EMITIDO`)).toHaveLength(0);
    const withPdf = documents.find((d) => d.externalNumber === 'SINT-2023-1')!;
    const pdf = await api!.fetch(`${API_PREFIX}/billing/documents/${withPdf.id}/pdf`, {
      headers: tenantHeaders(),
    });
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()['content-type']).toContain('application/pdf');
    expect((await pdf.body()).subarray(0, 5).toString('latin1')).toBe('%PDF-');

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/dashboard/crm/subscribers/${subscriberId}`);
    await expect(page.getByRole('list', { name: 'Etiquetas' }).first()).toContainText(TAG_NAME);
    await page.getByRole('tab', { name: 'Documentos', exact: true }).click();
    await expect(page).toHaveURL(/[?&]tab=documentos(?:&|$)/u);
    await expect(page.getByText('Soporte importado (PDF)', { exact: true })).toBeVisible();
    await expect(page.getByText('Soporte importado (imagen)', { exact: true })).toBeVisible();
    // Spec MOD05↔MOD14 2026-11-13 D1: Documentos solo lista archivos; los históricos de cobro
    // importados viven en Facturación → Facturas.
    await expect(
      page
        .getByRole('tabpanel', { name: 'Documentos' })
        .getByText(/^(?:Histórico importado|Factura histórica de UISP) SINT-2023-/u),
    ).toHaveCount(0);
    await expectNoSeriousAxeViolations(page, 'ficha · Documentos importados');
    await page.goto(`/dashboard/crm/subscribers/${subscriberId}?tab=facturacion&sub=facturas`);
    const invoices = page.getByRole('tabpanel', { name: 'Facturas', exact: true });
    for (const n of [1, 2, 3]) {
      await expect(invoices.getByRole('row').filter({ hasText: `SINT-2023-${n}` })).toContainText(
        'Importada',
        { timeout: 30_000 },
      );
    }

    // ── Conciliación (CA-3) ──
    await page.goto(`/dashboard/settings/imports/${batchId}`);
    await page.getByRole('button', { name: 'Conciliar' }).click();
    await expect(page.getByText('Conciliación actualizada.', { exact: true })).toBeVisible();
    await expect(page.getByText('Los saldos coinciden con UISP', { exact: true })).toBeVisible();
    await expect(page.getByText(/^3 de 3 suscriptores coinciden\./u)).toBeVisible();
    const reconciled = await getBatch(batchId);
    expect(reconciled.status).toBe('CONCILIADO');
    expect(reconciled.reconciliation).toMatchObject({
      resultado: 'CONCILIADO',
      titulares: 3,
      conciliados: 3,
    });
    await axeLightAndDark(
      page,
      `/dashboard/settings/imports/${batchId}`,
      () => expect(page.getByText('Los saldos coinciden con UISP')).toBeVisible(),
      'informe del lote conciliado',
    );

    // ── Un segundo lote con los mismos ZIP no duplica (idempotencia por external_id) ──
    const form = new FormData();
    for (const file of await syntheticZips()) {
      form.append(
        'files',
        new Blob([new Uint8Array(file.buffer)], { type: file.mimeType }),
        file.name,
      );
    }
    const second = await expectJson<{ id: string }>('/migration/batches', 'POST', 202, {
      headers: tenantHeaders(),
      multipart: form,
    });
    await waitBatch(second.id, (r) => r.counts.procesamiento === 'COMPLETADO');
    const again = await api!.fetch(`${API_PREFIX}/migration/batches/${second.id}/promote`, {
      method: 'POST',
      headers: tenantHeaders(),
    });
    expect([202, 409]).toContain(again.status());
    if (again.status() === 202) {
      await waitBatch(second.id, (r) => r.status !== 'CARGADO' && r.promotion !== null);
    }
    expect(await listSubscriberIds()).toHaveLength(3);
    expect(await listDocuments(`&subscriberId=${subscriberId}`)).toHaveLength(3);

    // ── Reversión por lote (CA-6) ──
    await page.goto(`/dashboard/settings/imports/${batchId}`);
    await page.getByRole('button', { name: 'Revertir' }).click();
    const revertDialog = page.getByRole('alertdialog', { name: 'Revertir el lote' });
    await revertDialog.getByRole('button', { name: 'Revertir', exact: true }).click();
    await expect(
      page.getByText('Lote revertido. Lo que trajo ya no está en iWana.', { exact: true }),
    ).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('Revertido', { exact: true })).toBeVisible();
    expect((await getBatch(batchId)).status).toBe('REVERTIDO');
    expect(await listSubscriberIds()).toHaveLength(0);
    expect(await listDocuments(`&subscriberId=${subscriberId}`)).toHaveLength(0);
    const gone = await api!.fetch(`${API_PREFIX}/crm/subscribers/${subscriberId}`, {
      headers: tenantHeaders(),
    });
    expect(gone.status()).toBe(404);
  });

  test('Complemento (spec 2026-11-15 §5 CA-2/CA-6/CA-7): un titular existente se complementa sin duplicarse', async ({
    page,
  }) => {
    // Corre después del caso anterior (serial): ese lote ya se revirtió y no dejó suscriptores;
    // las equivalencias de plan y etiqueta quedan como configuración del tenant.
    const clientId = 9201;
    const document = `100000${clientId}`;
    const legal = await expectJson<{ id: string }>('/privacy/legal-texts', 'POST', 201, {
      headers: tenantHeaders(),
      data: {
        type: 'AUTORIZACION',
        version: `qa-comp-${RUN_ID}`,
        content: 'Texto de autorización sintético para la prueba E2E de complemento.',
      },
    });
    const existing = await expectJson<{ id: string }>('/crm/subscribers', 'POST', 201, {
      headers: tenantHeaders(),
      data: {
        personType: 'NATURAL',
        customerSegment: 'RESIDENTIAL',
        documentType: 'CC',
        documentNumber: document,
        firstName: 'Titular existente',
        lastName: `Sintético ${RUN_ID}`,
        stratum: 3,
        email: `qa-comp-${RUN_ID}@example.invalid`,
        address: `Dirección sintética ${RUN_ID}`,
        city: 'Bogotá',
        department: 'Cundinamarca',
        vatResponsibility: 'NO_RESPONSABLE',
        rutResponsibilities: [],
        authorizationChannel: 'PRESENCIAL',
        authorizations: [
          { purpose: 'TRATAMIENTO_CONTRACTUAL', granted: true, legalTextId: legal.id },
        ],
      },
    });
    // Spec 2026-11-21 v1.1: un titular sin servicio activado no sale en la lista. Sin
    // duplicado = ningún otro suscriptor en la lista y el existente sigue accesible.
    expect(await listSubscriberIds()).toEqual([]);
    await expectJson(`/crm/subscribers/${existing.id}`, 'GET', 200, { headers: tenantHeaders() });

    await loginInPortal(page);
    await page.goto('/dashboard/settings/imports');
    await page.getByLabel('Archivos ZIP de clientes de UISP').setInputFiles([
      {
        name: `cliente-${clientId}.zip`,
        mimeType: 'application/zip',
        buffer: await buildSyntheticUispZip({
          clientId,
          document,
          lastName: 'Sintético complemento',
          stratum: '3',
        }),
      },
    ]);
    await page.getByRole('button', { name: 'Subir y simular' }).click();
    await expect(page).toHaveURL(/\/dashboard\/settings\/imports\/[0-9a-f-]{36}$/u);
    const batchId = new URL(page.url()).pathname.split('/').pop()!;
    await waitBatch(
      batchId,
      (r) => r.status === 'SIMULADO' && r.counts.procesamiento === 'COMPLETADO',
    );
    await page.reload();

    // ── Grupo «Titulares existentes» con el candidato (§2.7) ──
    const titulares = page.getByRole('list', { name: 'Titulares existentes' });
    await expect(titulares).toBeVisible({ timeout: 30_000 });
    const card = titulares.getByRole('listitem').filter({ hasText: `Cliente ${clientId} de UISP` });
    await expect(card.getByRole('link', { name: /Titular existente/u })).toHaveAttribute(
      'href',
      `/dashboard/crm/subscribers/${existing.id}`,
    );
    // El documento se muestra enmascarado: nunca completo.
    await expect(card).not.toContainText(document);
    await card
      .getByRole('button', { name: `Complementar este titular: Cliente ${clientId} de UISP` })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Complementar este titular' });
    await expect(dialog).toContainText('contratos terminados');
    const saved = page.waitForResponse(
      (r) => r.url().includes('/migration/mappings') && r.request().method() === 'POST',
    );
    await dialog.getByRole('button', { name: 'Complementar', exact: true }).click();
    expect((await saved).status()).toBe(201);
    await expect(dialog).toBeHidden();
    // Re-simulación: el titular sale de los pendientes.
    await expect(page.getByRole('list', { name: 'Titulares existentes' })).toHaveCount(0);
    const pending = await expectJson<Array<{ kind: string }>>(
      `/migration/batches/${batchId}/pending-mappings`,
      'GET',
      200,
      { headers: tenantHeaders() },
    );
    expect(pending.filter((value) => value.kind === 'TITULAR')).toEqual([]);
    expect(pending, `pendientes: ${pending.map((v) => v.kind).join(', ')}`).toEqual([]);

    // ── Promoción ──
    await expect(page.getByRole('button', { name: 'Promover' })).toBeVisible();
    await page.getByRole('button', { name: 'Promover' }).click();
    await page
      .getByRole('alertdialog', { name: 'Promover el lote' })
      .getByRole('button', { name: 'Promover', exact: true })
      .click();
    const promoted = await waitBatch(
      batchId,
      (r) => (r.status === 'PROMOVIDO' || r.status === 'CONCILIADO') && r.promotion !== null,
    );
    const report = `informe de promoción: ${JSON.stringify(promoted.promotion)}`;
    expect(promoted.promotion?.promovidos.DOCUMENTO_COBRO, report).toBe(3);
    expect(promoted.promotion?.promovidos.SUSCRIPTOR ?? 0, report).toBe(0);
    await page.reload();
    await expect(page.getByText('Titulares complementados: 1', { exact: true })).toBeVisible({
      timeout: 30_000,
    });

    // ── Sin duplicado: un único suscriptor con ese documento, con facturas importadas ──
    expect(await listSubscriberIds()).toEqual([existing.id]);
    const imported = await listDocuments(`&subscriberId=${existing.id}`);
    expect(imported.filter((d) => d.status === 'IMPORTADO')).toHaveLength(3);
    await page.goto(`/dashboard/crm/subscribers/${existing.id}?tab=facturacion&sub=facturas`);
    const invoices = page.getByRole('tabpanel', { name: 'Facturas', exact: true });
    await expect(invoices.getByRole('row').filter({ hasText: 'SINT-2023-1' })).toContainText(
      'Importada',
      { timeout: 30_000 },
    );

    // ── Reversión (CA-7): el suscriptor sigue existiendo, sin lo importado ──
    await page.goto(`/dashboard/settings/imports/${batchId}`);
    await page.getByRole('button', { name: 'Revertir' }).click();
    await page
      .getByRole('alertdialog', { name: 'Revertir el lote' })
      .getByRole('button', { name: 'Revertir', exact: true })
      .click();
    await expect(
      page.getByText('Lote revertido. Lo que trajo ya no está en iWana.', { exact: true }),
    ).toBeVisible({ timeout: 60_000 });
    expect((await getBatch(batchId)).status).toBe('REVERTIDO');
    // Sin los contratos importados vuelve a no tener servicio activado (spec 2026-11-21 v1.1).
    expect(await listSubscriberIds()).toEqual([]);
    await expectJson(`/crm/subscribers/${existing.id}`, 'GET', 200, { headers: tenantHeaders() });
    expect(
      (await listDocuments(`&subscriberId=${existing.id}`)).filter((d) => d.status === 'IMPORTADO'),
    ).toHaveLength(0);
  });

  test('Adjuntos de tickets (spec MOD09 adjuntos §5 CA-5/CA-6/CA-7): importa, no duplica y revierte con sus archivos', async ({
    page,
  }) => {
    // Corre después de los casos anteriores (serial): sus lotes ya se revirtieron; las
    // equivalencias de plan y etiqueta quedan como configuración del tenant.
    const clientId = 9301;
    const firstAttachmentId = 930_100 + Number.parseInt(RUN_ID.slice(0, 4), 16);
    const { ticketActivity, ticketFiles } = syntheticTicketAttachments(firstAttachmentId);
    const zip = async () => ({
      name: `cliente-${clientId}.zip`,
      mimeType: 'application/zip',
      buffer: await buildSyntheticUispZip({
        clientId,
        document: `100000${clientId}`,
        lastName: 'Sintético adjuntos',
        stratum: '3',
        ticketActivity,
        ticketFiles,
      }),
    });
    type Attachment = { id: string; filename: string; contentType: string; status: string };
    type Comment = { id: string; body: string; isInternal: boolean; attachments: Attachment[] };

    await loginInPortal(page);
    await page.goto('/dashboard/settings/imports');
    await page.getByLabel('Archivos ZIP de clientes de UISP').setInputFiles([await zip()]);
    await page.getByRole('button', { name: 'Subir y simular' }).click();
    await expect(page).toHaveURL(/\/dashboard\/settings\/imports\/[0-9a-f-]{36}$/u);
    const batchId = new URL(page.url()).pathname.split('/').pop()!;
    await waitBatch(
      batchId,
      (r) => r.status === 'SIMULADO' && r.counts.procesamiento === 'COMPLETADO',
    );
    const pending = await expectJson<Array<{ kind: string }>>(
      `/migration/batches/${batchId}/pending-mappings`,
      'GET',
      200,
      { headers: tenantHeaders() },
    );
    expect(pending, `pendientes: ${pending.map((v) => v.kind).join(', ')}`).toEqual([]);

    // ── Promoción: 3 adjuntos importados; ausente e inválido contados por motivo (CA-6) ──
    await page.reload();
    await page.getByRole('button', { name: 'Promover' }).click();
    await page
      .getByRole('alertdialog', { name: 'Promover el lote' })
      .getByRole('button', { name: 'Promover', exact: true })
      .click();
    const promoted = await waitBatch(
      batchId,
      (r) => (r.status === 'PROMOVIDO' || r.status === 'CONCILIADO') && r.promotion !== null,
    );
    const report = `informe de promoción: ${JSON.stringify(promoted.promotion)}`;
    expect(promoted.promotion?.adjuntosTickets, report).toEqual({
      importados: 3,
      existentes: 0,
      noImportados: { ARCHIVO_AUSENTE: 1, TIPO_NO_PERMITIDO: 1 },
    });
    // El informe visible del lote repite los conteos y el desglose por motivo (CA-6).
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Adjuntos de tickets', exact: true }),
    ).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      page.getByText('Adjuntos de tickets importados: 3', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText('Adjuntos de tickets no importados: 2', { exact: true }),
    ).toBeVisible();
    const skippedList = page.getByRole('list', { name: 'Adjuntos de tickets no importados' });
    // El orden de los motivos sale del JSON del informe: se comprueba sin depender de él.
    await expect(skippedList.getByRole('listitem')).toHaveCount(2);
    for (const line of ['El archivo no venía en el ZIP: 1', 'Tipo de archivo no permitido: 1']) {
      await expect(skippedList.getByRole('listitem').filter({ hasText: line })).toHaveCount(1);
    }

    // ── Cada adjunto en su comentario, disponible y con su archivo (CA-5) ──
    const [subscriberId] = await listSubscriberIds();
    const tickets = await expectJson<Array<{ id: string; attachmentCount?: number }>>(
      `/assurance/tickets?subscriberId=${subscriberId}&limit=100`,
      'GET',
      200,
      { headers: tenantHeaders() },
    );
    const withFiles = tickets.filter((ticket) => (ticket.attachmentCount ?? 0) > 0);
    expect(withFiles.map((ticket) => ticket.attachmentCount)).toEqual([3]);
    const ticketId = withFiles[0]!.id;
    const comments = await expectJson<Comment[]>(
      `/assurance/tickets/${ticketId}/comments`,
      'GET',
      200,
      { headers: tenantHeaders() },
    );
    const withAttachments = comments.find((c) => c.body.includes('con foto, acta y video'));
    expect(withAttachments?.attachments.map((a) => [a.filename, a.contentType, a.status])).toEqual([
      ['foto sintética.png', 'image/png', 'AVAILABLE'],
      ['acta.pdf', 'application/pdf', 'AVAILABLE'],
      ['video.mp4', 'video/mp4', 'AVAILABLE'],
    ]);
    // El comentario con el ausente y el inválido se importó igual, sin adjuntos (CA-6).
    expect(
      comments.find((c) => c.body.includes('adjunto ausente e inválido'))?.attachments,
    ).toEqual([]);
    const pdf = withAttachments!.attachments[1]!;
    const link = await expectJson<{ url: string; filename: string }>(
      `/assurance/tickets/${ticketId}/attachments/${pdf.id}/link?disposition=attachment`,
      'GET',
      200,
      { headers: tenantHeaders() },
    );
    expect(link.filename).toBe('acta.pdf');
    const stored = await api!.fetch(link.url);
    expect(stored.status()).toBe(200);
    expect(Buffer.from(await stored.body()).equals(syntheticAttachmentBytes.pdf())).toBe(true);

    // ── Portal: clip en la ficha y sección «Adjuntos (3)» del caso (CA-4) ──
    await page.goto(`/dashboard/crm/subscribers/${subscriberId}?tab=soporte`);
    await expect(page.getByTestId('ticket-attachment-clip')).toHaveCount(1, { timeout: 30_000 });
    // El nombre de la fila puede seguir con «, con N comentarios» (listado con conteo de comentarios).
    await page.getByRole('button', { name: /, con 3 adjuntos(,|$)/u }).click({ timeout: 30_000 });
    await expect(
      page.getByTestId('ticket-attachments-section').getByRole('heading', { name: 'Adjuntos (3)' }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Abrir PDF: acta.pdf' }).first()).toBeVisible();

    // ── Reimportar el mismo ZIP no duplica (CA-5) ──
    const form = new FormData();
    const again = await zip();
    form.append(
      'files',
      new Blob([new Uint8Array(again.buffer)], { type: again.mimeType }),
      again.name,
    );
    const second = await expectJson<{ id: string }>('/migration/batches', 'POST', 202, {
      headers: tenantHeaders(),
      multipart: form,
    });
    await waitBatch(second.id, (r) => r.counts.procesamiento === 'COMPLETADO');
    const promoteAgain = await api!.fetch(`${API_PREFIX}/migration/batches/${second.id}/promote`, {
      method: 'POST',
      headers: tenantHeaders(),
    });
    expect([202, 409]).toContain(promoteAgain.status());
    if (promoteAgain.status() === 202) {
      await waitBatch(second.id, (r) => r.status !== 'CARGADO' && r.promotion !== null);
    }
    const afterRepeat = await expectJson<Array<{ attachmentCount?: number }>>(
      `/assurance/tickets?subscriberId=${subscriberId}&limit=100`,
      'GET',
      200,
      { headers: tenantHeaders() },
    );
    expect(afterRepeat.map((ticket) => ticket.attachmentCount ?? 0).sort()).toEqual([0, 3]);

    // ── Revertir retira los adjuntos importados y sus archivos (CA-7) ──
    const reverted = await expectJson<{ adjuntosTicketsRetirados?: number }>(
      `/migration/batches/${batchId}/revert`,
      'POST',
      200,
      { headers: tenantHeaders() },
    );
    expect(reverted.adjuntosTicketsRetirados).toBe(3);
    expect((await getBatch(batchId)).status).toBe('REVERTIDO');
    const goneTicket = await api!.fetch(`${API_PREFIX}/assurance/tickets/${ticketId}/attachments`, {
      headers: tenantHeaders(),
    });
    expect(goneTicket.status()).toBe(404);
    // El objeto ya no existe: un enlace firmado antes de revertir deja de servir.
    const goneObject = await api!.fetch(link.url);
    expect(goneObject.status()).toBe(404);
  });

  test('CA-7 (spec 2026-11-10 §3.4): avisa, aplaza con motivo y tope, borra los archivos a mano y revierte', async ({
    page,
  }) => {
    // Corre después de los casos anteriores (serial): reutiliza sus equivalencias de plan y etiqueta.
    const clientId = 9401;
    const DAY_MS = 86_400_000;
    type Retention = BatchReport & {
      createdAt: string;
      purgeAfter: string;
      purgedAt: string | null;
    };
    const readBatch = async () => (await getBatch(batchId)) as Retention;
    const dateText = (iso: string) =>
      new Intl.DateTimeFormat('es-CO', {
        dateStyle: 'medium',
        timeZone: 'America/Bogota',
      }).format(new Date(iso));
    const post = async (action: 'purge-files' | 'postpone-purge', data?: unknown) => {
      const response = await api!.fetch(`${API_PREFIX}/migration/batches/${batchId}/${action}`, {
        method: 'POST',
        headers: tenantHeaders(),
        ...(data ? { data } : {}),
      });
      const body = (await response.json()) as { code?: string };
      return { status: response.status(), code: body.code };
    };

    await loginInPortal(page);
    await page.goto('/dashboard/settings/imports');
    await page.getByLabel('Archivos ZIP de clientes de UISP').setInputFiles([
      {
        name: `cliente-${clientId}.zip`,
        mimeType: 'application/zip',
        buffer: await buildSyntheticUispZip({
          clientId,
          document: `100000${clientId}`,
          lastName: 'Sintético retención',
          stratum: '3',
        }),
      },
    ]);
    await page.getByRole('button', { name: 'Subir y simular' }).click();
    await expect(page).toHaveURL(/\/dashboard\/settings\/imports\/[0-9a-f-]{36}$/u);
    const batchId = new URL(page.url()).pathname.split('/').pop()!;
    const detailUrl = `/dashboard/settings/imports/${batchId}`;
    await waitBatch(
      batchId,
      (r) => r.status === 'SIMULADO' && r.counts.procesamiento === 'COMPLETADO',
    );
    await page.reload();
    await page.getByRole('button', { name: 'Promover' }).click();
    await page
      .getByRole('alertdialog', { name: 'Promover el lote' })
      .getByRole('button', { name: 'Promover', exact: true })
      .click();
    await waitBatch(
      batchId,
      (r) => (r.status === 'PROMOVIDO' || r.status === 'CONCILIADO') && r.promotion !== null,
    );
    await page.reload();
    await page.getByRole('button', { name: 'Conciliar' }).click();
    await expect(page.getByText('Conciliación actualizada.', { exact: true })).toBeVisible();

    // A 30 días no hay aviso.
    const fresh = await readBatch();
    expect(fresh.status).toBe('CONCILIADO');
    expect(Math.round((Date.parse(fresh.purgeAfter) - Date.parse(fresh.createdAt)) / DAY_MS)).toBe(
      30,
    );
    const homeNotice = page.getByText('Los archivos de un lote de importación se eliminan pronto', {
      exact: true,
    });
    await page.goto('/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(homeNotice).toHaveCount(0);

    // ── Lote a 5 días (CA-7): aviso en Inicio, lista e informe ──
    await withTenantDb((query) =>
      query(
        `UPDATE migration_batches SET purge_after = now() + interval '5 days' WHERE id = $1 RETURNING id`,
        [batchId],
      ),
    );
    const soon = await readBatch();
    const deadline = `Los archivos se eliminan a partir del ${dateText(soon.purgeAfter)}`;
    await page.goto('/dashboard');
    await expect(homeNotice).toBeVisible();
    await expect(page.getByRole('link', { name: 'Ver el lote' })).toHaveAttribute(
      'href',
      detailUrl,
    );
    await page.goto('/dashboard/settings/imports');
    await expect(
      page.getByRole('list', { name: 'Lotes de importación' }).getByText(deadline),
    ).toHaveCount(1);
    await page.goto(detailUrl);
    await expect(page.getByText(deadline).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Actualizar autores' })).toBeVisible();
    await axeLightAndDark(
      page,
      detailUrl,
      () => expect(page.getByRole('button', { name: 'Aplazar borrado' })).toBeVisible(),
      'informe del lote por vencer',
    );

    // ── Aplazar 30 días con motivo, desde la pantalla ──
    await page.goto(detailUrl);
    await page.getByRole('button', { name: 'Aplazar borrado', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Aplazar borrado' });
    await expect(dialog).toBeVisible();
    await expectNoSeriousAxeViolations(page, 'diálogo Aplazar borrado');
    await chooseSelectOption(page, dialog, /^Días que se aplaza/u, '30 días');
    await chooseSelectOption(page, dialog, /^Motivo/u, 'Falta revisar lo importado');
    await dialog.getByRole('button', { name: 'Aplazar borrado', exact: true }).click();
    await expect(dialog).toBeHidden();
    const postponed = await readBatch();
    expect(Date.parse(postponed.purgeAfter) - Date.parse(soon.purgeAfter)).toBe(30 * DAY_MS);
    await expect(
      page.getByText(
        `Borrado aplazado. Los archivos se eliminan a partir del ${dateText(postponed.purgeAfter)}`,
      ),
    ).toBeVisible();
    // La confirmación y el estado del panel dicen la misma fecha nueva.
    await expect(
      page.getByText(`Los archivos se eliminan a partir del ${dateText(postponed.purgeAfter)}`),
    ).toHaveCount(2);
    await page.goto('/dashboard');
    await page.waitForLoadState('networkidle');
    await expect(homeNotice, 'Aplazar quita el aviso (CA-7)').toHaveCount(0);

    // ── Tope de 90 días desde la creación (a 35 → 65 → 80 → 87) ──
    const reason = 'RECLAMO_EN_CURSO';
    expect((await post('postpone-purge', { days: 30, reason })).status).toBeLessThan(300);
    const at65 = await readBatch();
    expect(await post('postpone-purge', { days: 30, reason })).toEqual({
      status: 409,
      code: 'MIGRATION_BATCH_POSTPONE_LIMIT',
    });
    expect((await readBatch()).purgeAfter, 'El rechazo no cambia la fecha').toBe(at65.purgeAfter);
    expect((await post('postpone-purge', { days: 15, reason })).status).toBeLessThan(300);
    expect((await post('postpone-purge', { days: 15, reason })).code).toBe(
      'MIGRATION_BATCH_POSTPONE_LIMIT',
    );
    expect((await post('postpone-purge', { days: 7, reason })).status).toBeLessThan(300);
    expect((await post('postpone-purge', { days: 7, reason })).code).toBe(
      'MIGRATION_BATCH_POSTPONE_LIMIT',
    );
    await page.goto(detailUrl);
    await expect(page.getByText(/Ya no se puede aplazar más el borrado\./u)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Aplazar borrado' })).toHaveCount(0);

    // ── Borrar archivos ahora ──
    const before = await readBatch();
    const [subscriberId] = await listSubscriberIds();
    const documentsBefore = await listDocuments(`&subscriberId=${subscriberId}`);
    expect(documentsBefore).toHaveLength(3);
    const subscriberPayloadLength = async () =>
      (
        (await withTenantDb((query) =>
          query(
            `SELECT length(payload_encrypted) AS n FROM migration_staging_records
              WHERE batch_id = $1 AND entity = 'SUSCRIPTOR'`,
            [batchId],
          ),
        )) as Array<{ n: number }>
      )[0]!.n;
    const payloadBefore = await subscriberPayloadLength();
    await page.getByRole('button', { name: 'Borrar archivos ahora' }).click();
    const confirm = page.getByRole('alertdialog', {
      name: '¿Borrar los archivos de este lote ahora?',
    });
    await expect(confirm).toBeVisible();
    await expectNoSeriousAxeViolations(page, 'diálogo Borrar archivos ahora');
    await confirm.getByRole('button', { name: 'Borrar archivos ahora', exact: true }).click();
    await expect(
      page.getByText('Se borraron los archivos del lote. El informe y lo importado se conservan.', {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText('Los archivos de este lote ya se eliminaron', { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Actualizar autores' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Borrar archivos ahora' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Aplazar borrado' })).toHaveCount(0);
    await expect(page.getByRole('table', { name: 'Registros por entidad' })).toBeVisible();

    const after = await readBatch();
    expect(after.purgedAt).not.toBeNull();
    expect(after.status).toBe(before.status);
    expect(after.counts).toEqual(before.counts);
    expect(after.promotion).toEqual(before.promotion);
    expect(after.reconciliation).toEqual(before.reconciliation);
    expect(await listSubscriberIds()).toEqual([subscriberId]);
    expect(await listDocuments(`&subscriberId=${subscriberId}`)).toEqual(documentsBefore);
    const withPdf = documentsBefore.find((d) => d.externalNumber === 'SINT-2023-1')!;
    const pdf = await api!.fetch(`${API_PREFIX}/billing/documents/${withPdf.id}/pdf`, {
      headers: tenantHeaders(),
    });
    expect(pdf.status()).toBe(200);

    expect(await post('purge-files')).toEqual({ status: 409, code: 'MIGRATION_BATCH_PURGED' });
    expect(await post('postpone-purge', { days: 7, reason })).toEqual({
      status: 409,
      code: 'MIGRATION_BATCH_PURGED',
    });

    const trail = (await withTenantDb((query) =>
      query(
        `SELECT new_value->>'action' AS action FROM audit_logs
          WHERE entity_type = 'MigrationBatch' AND entity_id = $1 AND user_id IS NOT NULL`,
        [batchId],
      ),
    )) as Array<{ action: string | null }>;
    expect(trail.map((row) => row.action)).toEqual(
      expect.arrayContaining(['APLAZAR_BORRADO', 'BORRAR_ARCHIVOS']),
    );
    // Regla «Revertir sin archivos» (ADR-110 v1.7 D7/D10; spec §3.4): la purga borra las
    // intermedias salvo la fila del titular creado, vaciada, con lo que lee la reversión
    // (`REVERT_META_KEYS` de `migration-purge.service.ts`).
    const revertMetaKeys = [
      'partyId',
      'partyCreated',
      'mode',
      'subscriberId',
      'linkedExternalId',
      'filled',
      'contactIds',
    ];
    const kept = (await withTenantDb((query) =>
      query(
        `SELECT entity, status, promotion_meta FROM migration_staging_records WHERE batch_id = $1`,
        [batchId],
      ),
    )) as Array<{ entity: string; status: string; promotion_meta: Record<string, unknown> }>;
    expect(kept.map(({ entity, status }) => ({ entity, status }))).toEqual([
      { entity: 'SUSCRIPTOR', status: 'PROMOVIDO' },
    ]);
    const keptKeys = Object.keys(kept[0]!.promotion_meta);
    expect(keptKeys.filter((key) => !revertMetaKeys.includes(key))).toEqual([]);
    expect(keptKeys).toEqual(expect.arrayContaining(['partyId', 'partyCreated']));
    expect(await subscriberPayloadLength(), 'La carga de la fila queda vaciada').toBeLessThan(
      payloadBefore,
    );

    // ── Revertir con los archivos ya borrados (spec §3.4 «Revertir sin archivos») ──
    await page.goto(detailUrl);
    await expect(
      page.getByText('Los archivos de este lote ya se eliminaron', { exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Revertir' }).click();
    await page
      .getByRole('alertdialog', { name: 'Revertir el lote' })
      .getByRole('button', { name: 'Revertir', exact: true })
      .click();
    await expect(
      page.getByText('Lote revertido. Lo que trajo ya no está en iWana.', { exact: true }),
    ).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('Revertido', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Revertir' })).toHaveCount(0);
    expect(await readBatch()).toMatchObject({ status: 'REVERTIDO', purgedAt: after.purgedAt });
    expect(await listSubscriberIds()).toEqual([]);
    const gone = await api!.fetch(`${API_PREFIX}/crm/subscribers/${subscriberId}`, {
      headers: tenantHeaders(),
    });
    expect(gone.status()).toBe(404);
    expect(await listDocuments(`&subscriberId=${subscriberId}`)).toEqual([]);
    const gonePdf = await api!.fetch(`${API_PREFIX}/billing/documents/${withPdf.id}/pdf`, {
      headers: tenantHeaders(),
    });
    expect(gonePdf.status()).toBe(404);
    const staging = await withTenantDb((query) =>
      query('SELECT count(*)::int AS n FROM migration_staging_records WHERE batch_id = $1', [
        batchId,
      ]),
    );
    expect(staging).toEqual([{ n: 0 }]);
  });
});
