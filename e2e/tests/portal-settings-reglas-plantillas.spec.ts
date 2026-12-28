import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { seedPortalSession } from './helpers/portal-session';
import { chooseSelectOption } from './helpers/select-option';

/**
 * Centro de configuración (spec 2026-12-26-mod00 §14, ola 3): Tiempos de atención, Plantillas de
 * órdenes de trabajo, Conservación de datos y «Exportar» del historial, con API simulada. Solo lo
 * que pide un navegador real: rutas, permisos de punta a punta, foco, teclado, salida, descarga,
 * anchos y temas. Los textos, validaciones y cargas útiles ya los cubren las pruebas de Jest.
 */

const TENANT_SLUG = 'isp-reglas-demo';
const TENANT_ID = 'tenant-reglas-demo';
const USER_ID = 'user-admin-reglas';
const STAMP = '2026-05-21T00:00:00.000Z';
const NEW_STAMP = '2026-05-22T09:00:00.000Z';
/** Como las versiones sembradas: un md5 con forma de uuid, sin versión RFC. */
const SEEDED_VERSION = '5f4dcc3b-5aa7-65d6-1d83-27deb882cf99';
const SEEDED_TEMPLATE = '098f6bcd-4621-d373-cade-4e832627b4f6';

const BASE = ['settings.read', 'tenant.read'];
const READ = [
  'assurance.sla_policies.read',
  'operations.execution_order_templates.read',
  'privacy.read',
  'audit.logs.read',
];
const MANAGE = [
  'assurance.sla_policies.manage',
  'operations.execution_order_templates.manage',
  'audit.logs.export',
];
const ALL = [...BASE, ...READ, ...MANAGE];

/** Destino de cada pantalla y la ruta del API que solo ella pide. */
const SCREENS = [
  { href: '/dashboard/settings/service-times', api: '/assurance/sla-policies' },
  { href: '/dashboard/settings/work-templates', api: '/tasks/execution-order-templates' },
  { href: '/dashboard/settings/retention', api: '/privacy/retention-policies' },
];

const RULES = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    appliesToType: 'CUSTOMER_INCIDENT',
    appliesToPriority: 'CRITICAL',
    firstResponseMinutes: 30,
    resolutionMinutes: 240,
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    appliesToType: null,
    appliesToPriority: 'HIGH',
    firstResponseMinutes: 90,
    resolutionMinutes: 1440,
  },
].map((rule) => ({
  ...rule,
  tenantId: TENANT_ID,
  name: 'regla',
  isActive: true,
  createdAt: STAMP,
  updatedAt: STAMP,
}));

const WORK_TYPES = ['INSTALLATION', 'SUPPORT', 'TECHNICAL_VISIT', 'MAINTENANCE', 'RETIREMENT'];

const activity = (index: number, label: string) => ({
  key: `ACT_${index}`,
  kind: 'ACTIVITY',
  activityType: 'INSTALLATION',
  label,
  required: true,
});

const INSTALLATION_REQUIREMENTS = [
  activity(1, 'Instalar el equipo'),
  {
    key: 'FOTO',
    kind: 'EVIDENCE',
    evidenceType: 'PHOTO',
    label: 'Foto del equipo',
    required: true,
  },
  {
    key: 'ONT',
    kind: 'MATERIAL',
    itemCategory: 'ONT',
    label: 'Equipo del cliente',
    required: true,
  },
  { key: 'ACEPTA', kind: 'COMPLIANCE', policyKey: 'SERVICE', label: 'Aceptación', required: true },
];

const version = (requirements: unknown[], overrides: Record<string, unknown> = {}) => ({
  templateId: SEEDED_TEMPLATE,
  versionId: SEEDED_VERSION,
  version: 3,
  name: 'Instalación estándar v3',
  publishedAt: STAMP,
  requirements,
  ...overrides,
});

const inUse = (current: ReturnType<typeof version>) =>
  WORK_TYPES.map((workType) => ({
    workType,
    current: workType === 'INSTALLATION' ? current : null,
  }));

const RETENTION = [
  ['IDENTIFICACION_DIRECCION_CONTRATO_SUSCRIPTOR', 5],
  ['FACTURACION_SOPORTES_CONTABLES', 10],
  ['PQR_SOPORTES', 3],
  ['SOLICITUDES_TITULAR', 5],
  ['PROSPECTO_SIN_CONTRATO', 2],
  ['AUTORIZACIONES_EVIDENCIA', 5],
  ['SOPORTE_ESTRATO', 10],
  ['LOGS_IP_CONEXION', 0],
].map(([category, years]) => ({
  category,
  years,
  startEvent: 'evento de referencia',
  legalBasis: 'referencia interna',
  isLegalMinimum: true,
}));

const CSV = '\uFEFF"Fecha","Acción"\r\n"21/05/2026, 10:00:00","Consultó la lista"';

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: Record<string, unknown>;
}

interface Answer {
  status?: number;
  body: unknown;
}

interface Options {
  permissions?: string[];
  /** Versión en uso de la plantilla de Instalación. */
  current?: () => ReturnType<typeof version>;
  /** Respuesta propia del caso; sin ella vale la del simulado. */
  override?: (call: Call) => Answer | Promise<Answer> | undefined;
  /** El archivo exportado llega marcado como incompleto. */
  truncated?: () => boolean;
}

function buildAccessToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: USER_ID,
      email: 'hash-admin-reglas',
      role: 'ADMIN',
      tenantId: TENANT_ID,
      schemaName: 'tenant_reglas_demo',
      jti: 'jti-admin-reglas',
      type: 'tenant',
      exp: Math.floor(Date.now() / 1000) + 900,
    }),
  ).toString('base64url');

  return `eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.${payload}.fakesig`;
}

/** Peticiones simuladas que llegaron sin la empresa en `x-tenant-slug`; debe quedar vacío. */
let withoutTenant: string[] = [];

test.beforeEach(() => {
  withoutTenant = [];
});

test.afterEach(() => {
  expect(withoutTenant, 'peticiones sin x-tenant-slug').toEqual([]);
});

async function setup(page: Page, options: Options = {}) {
  const calls: Call[] = [];

  await seedPortalSession(page, { token: buildAccessToken(), tenantSlug: TENANT_SLUG });
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^.*\/api\/v1/, '');
    const method = request.method();
    const isJson = request.headers()['content-type']?.includes('json');
    const call: Call = {
      method,
      path,
      query: url.searchParams,
      body: (isJson ? request.postDataJSON() : {}) as Record<string, unknown>,
    };
    calls.push(call);
    const slug = (await request.allHeaders())['x-tenant-slug'];
    if (slug !== TENANT_SLUG) withoutTenant.push(`${path} (${slug ?? 'sin cabecera'})`);
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    const own = await options.override?.(call);
    if (own) return json(own.body, own.status);

    switch (path) {
      case '/auth/me':
        return json({
          data: {
            sub: USER_ID,
            email: 'hash-admin-reglas',
            role: 'ADMIN',
            tenantId: TENANT_ID,
            schemaName: 'tenant_reglas_demo',
            type: 'tenant',
            passwordResetRequired: false,
          },
        });
      case '/access-control/me/effective-permissions':
        return json({
          data: {
            userId: USER_ID,
            role: 'ADMIN',
            effectivePermissions: options.permissions ?? ALL,
            recoveryPermissions: [],
            profileSources: [],
          },
        });
      case '/assurance/sla-policies':
        return json(RULES);
      case '/tasks/execution-order-templates/in-use':
        return json({ data: inUse(options.current?.() ?? version(INSTALLATION_REQUIREMENTS)) });
      case '/privacy/retention-policies':
        return json({ data: RETENTION });
      case '/audit-logs':
        return json({ data: [], nextCursor: null });
      case '/audit-logs/export':
        return route.fulfill({
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="historial-2026-05-21.csv"',
            ...(options.truncated?.() ? { 'X-Export-Truncated': 'true' } : {}),
          },
          body: Buffer.from(CSV, 'utf-8'),
        });
      default:
        return json({ code: 'E2E_UNMOCKED', message: path }, 404);
    }
  });

  const writes = () => calls.filter((call) => call.method !== 'GET' && call.path !== '/auth/me');
  return { calls, writes };
}

const main = (page: Page) => page.locator('main');
/** La pantalla, sin la navegación de Configuración que va encima (también dentro de `main`). */
const content = (page: Page) => page.locator('[data-settings-content]');
/** Abre otro grupo desde el selector: su primera pantalla visible. */
async function chooseGroup(page: Page, group: string) {
  await page.getByRole('button', { name: /^Cambiar de grupo:/ }).click();
  await page.getByRole('menuitem', { name: group, exact: true }).click();
}
const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });
const leaveDialog = (page: Page) => page.getByRole('alertdialog', { name: '¿Salir sin guardar?' });
/** Next conserva ocultas las pantallas visitadas: solo cuenta el aviso que se ve. */
const readOnlyNotice = (page: Page) =>
  page.getByText('Solo puedes consultar esta configuración').filter({ visible: true });
const forbidden = (page: Page) => page.getByRole('heading', { name: /no tienes permiso/i });

/** Entra por el inicio para que «atrás» tenga a dónde volver. */
async function openFromHome(page: Page, href: string) {
  await page.goto('/dashboard/settings');
  await main(page).locator(`a[href="${href}"]`).click();
  await expect(page).toHaveURL(new RegExp(`${href}$`));
}

async function openTemplate(page: Page, workType = 'instalación', action = 'Cambiar') {
  await button(page, `${action} la plantilla de ${workType}`).click();
  await expect(
    page.getByRole('heading', { level: 1, name: `Plantilla de ${workType}` }),
  ).toBeFocused();
}

/** Teclea Tab hasta que `target` reciba el foco. */
async function tabTo(page: Page, target: Locator, steps = 40) {
  for (let step = 0; step < steps; step += 1) {
    if (await target.evaluate((node) => node === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

test.describe('Ola 3 · permisos (CA-14, CA-24)', () => {
  test('sin lectura no hay filas, acción ni peticiones, tampoco por dirección directa', async ({
    page,
  }) => {
    const { calls } = await setup(page, { permissions: [...BASE, 'audit.logs.read'] });
    await page.goto('/dashboard/settings');
    await expect(main(page).locator('a[href="/dashboard/actividad"]')).toBeVisible();
    for (const { href } of SCREENS) {
      await expect(main(page).locator(`a[href="${href}"]`)).toHaveCount(0);
    }
    await page.waitForLoadState('networkidle');

    await page.goto('/dashboard/actividad');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Historial de actividad' }),
    ).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(button(page, 'Exportar')).toHaveCount(0);

    for (const { href } of SCREENS) {
      await page.goto(href);
      await expect(forbidden(page)).toBeVisible();
      await page.waitForLoadState('networkidle');
    }

    const own = [...SCREENS.map((screen) => screen.api), '/audit-logs/export'];
    expect(
      calls.filter((call) => own.some((api) => call.path.startsWith(api))).map((call) => call.path),
    ).toEqual([]);
  });

  test('con solo lectura se consulta, sin botones de cambio ni escrituras', async ({ page }) => {
    const { writes } = await setup(page, { permissions: [...BASE, ...READ] });
    await page.goto('/dashboard/settings/service-times');
    await expect(readOnlyNotice(page)).toBeVisible();
    await expect(main(page).getByRole('cell', { name: '90 minutos' })).toBeVisible();
    await expect(content(page).getByRole('button', { name: /Cambiar|Agregar|Crear/ })).toHaveCount(
      0,
    );

    await chooseGroup(page, 'Campo');
    await expect(readOnlyNotice(page)).toBeVisible();
    await expect(content(page).getByRole('button', { name: /^(Cambiar|Crear)/ })).toHaveCount(0);
    await openTemplate(page, 'instalación', 'Ver');
    await expect(main(page).getByText('Equipo del cliente')).toBeVisible();
    await expect(main(page).getByRole('textbox')).toHaveCount(0);
    await expect(main(page).getByRole('button', { name: /Publicar|Agregar|Quitar/ })).toHaveCount(
      0,
    );

    await chooseGroup(page, 'Datos y cumplimiento');
    await expect(page.getByRole('cell', { name: 'Sin definir' })).toBeVisible();
    await expect(readOnlyNotice(page)).toHaveCount(0);

    await page.goto('/dashboard/actividad');
    await page.waitForLoadState('networkidle');
    await expect(button(page, 'Exportar')).toHaveCount(0);
    expect(writes()).toEqual([]);
  });
});

test.describe('Ola 3 · Tiempos de atención', () => {
  test('crear con teclado: el foco vuelve, el doble clic crea una vez y el hueco se cierra', async ({
    page,
  }) => {
    let rules = RULES;
    const { writes } = await setup(page, {
      override: async ({ method, path, body }) => {
        if (path !== '/assurance/sla-policies') return undefined;
        if (method === 'GET') return { body: rules };
        // Respuesta lenta: da tiempo al segundo clic.
        await new Promise((done) => setTimeout(done, 300));
        const saved = { ...RULES[0]!, ...body, id: '33333333-3333-4333-8333-333333333333' };
        rules = [...rules, saved as (typeof RULES)[number]];
        return { status: 201, body: saved };
      },
    });
    await page.goto('/dashboard/settings/service-times');
    const gap = page.getByText('Hay casos sin plazo');
    await expect(gap).toBeVisible();

    const add = button(page, 'Agregar regla');
    await add.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Nueva regla' });
    await expect(dialog.locator(':focus')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(add).toBeFocused();

    await page.keyboard.press('Enter');
    await dialog.getByRole('spinbutton', { name: 'Primera respuesta' }).fill('2');
    await dialog.getByRole('spinbutton', { name: 'Solución' }).fill('48');
    await button(dialog, 'Crear regla').dblclick();

    await expect(page.getByText('Regla creada')).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(add).toBeFocused();
    await expect(gap).toHaveCount(0);
    expect(writes().map(({ method, body }) => ({ method, body }))).toEqual([
      {
        method: 'POST',
        body: {
          appliesToType: null,
          appliesToPriority: null,
          firstResponseMinutes: 120,
          resolutionMinutes: 2880,
        },
      },
    ]);
  });

  test('409 conserva lo escrito y con cambios «atrás» pregunta antes de salir', async ({
    page,
  }) => {
    const current = { ...RULES[1]!, resolutionMinutes: 2880, updatedAt: NEW_STAMP };
    let changed = false;
    const { writes } = await setup(page, {
      override: ({ method, path }) => {
        if (method === 'PATCH') {
          changed = true;
          return { status: 409, body: { code: 'SLA_POLICY_CHANGED', message: 'cambió' } };
        }
        return path === '/assurance/sla-policies' && changed
          ? { body: [RULES[0], current] }
          : undefined;
      },
    });
    await openFromHome(page, '/dashboard/settings/service-times');

    await button(page, 'Cambiar la regla: Prioridad alta').click();
    const dialog = page.getByRole('dialog', { name: 'Cambiar regla' });
    const first = dialog.getByRole('spinbutton', { name: 'Primera respuesta' });
    await first.fill('45');
    await button(dialog, 'Guardar cambios').click();

    const conflict = dialog
      .getByRole('alert')
      .filter({ hasText: 'Otra persona cambió esta regla' });
    await expect(conflict).toBeInViewport();
    await expect(conflict).toContainText('Solución: 48 horas');
    await expect(first).toHaveValue('45');

    await page.goBack();
    await expect(leaveDialog(page)).toBeVisible();
    await button(leaveDialog(page), 'Seguir editando').click();
    await expect(first).toHaveValue('45');

    await page.goBack();
    await button(leaveDialog(page), 'Salir sin guardar').click();
    await expect(page).toHaveURL(/\/dashboard\/settings$/);
    expect(writes()).toHaveLength(1);
  });
});

test.describe('Ola 3 · Plantillas de órdenes de trabajo', () => {
  test('publica con teclado, una sola vez, y después «atrás» no pregunta (CA-19)', async ({
    page,
  }) => {
    const { writes } = await setup(page, {
      override: async ({ method, path, body }) => {
        if (method !== 'POST' || path !== '/tasks/execution-order-templates/publications') {
          return undefined;
        }
        await new Promise((done) => setTimeout(done, 300));
        return {
          status: 201,
          body: {
            data: {
              workType: 'INSTALLATION',
              current: version([...(body.requirements as unknown[])], { version: 4 }),
              madeOptionalKeys: [],
            },
          },
        };
      },
    });
    await openFromHome(page, '/dashboard/settings/work-templates');

    const change = button(page, 'Cambiar la plantilla de instalación');
    await change.focus();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Plantilla de instalación' }),
    ).toBeFocused();

    await tabTo(page, button(page, 'Agregar requisito'));
    await page.keyboard.press('Enter');
    const added = page.getByRole('textbox', { name: 'Requisito' }).last();
    await expect(added).toBeFocused();
    await page.keyboard.type('Probar el servicio');

    const publish = button(page, 'Publicar cambios');
    await tabTo(page, publish);
    await page.keyboard.press('Enter');
    const confirm = page.getByRole('alertdialog', {
      name: '¿Publicar la plantilla de instalación?',
    });
    await expect(confirm.locator(':focus')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(confirm).toHaveCount(0);
    await expect(publish).toBeFocused();
    expect(writes()).toEqual([]);

    await publish.click();
    await button(confirm, 'Publicar').dblclick();

    await expect(page.getByText('Plantilla publicada')).toBeVisible();
    await expect(change).toBeFocused();
    expect(writes()).toHaveLength(1);
    expect(writes()[0]!.body).toMatchObject({
      workType: 'INSTALLATION',
      basedOnVersionId: SEEDED_VERSION,
      name: 'Instalación estándar',
    });
    // Material y aceptación no viajan: los copia el servidor (CA-20).
    expect(
      (writes()[0]!.body.requirements as { label: string }[]).map((item) => item.label),
    ).toEqual(['Instalar el equipo', 'Foto del equipo', 'Probar el servicio']);

    await page.waitForFunction(() => !window.history.state?.__iwanaLeaveGuard);
    await page.goBack();
    await expect(leaveDialog(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/dashboard\/settings$/);
  });

  test('409 conserva lo escrito; salir pregunta desde el editor, el selector y «atrás» (CA-21)', async ({
    page,
  }) => {
    let latest = version(INSTALLATION_REQUIREMENTS);
    await setup(page, {
      current: () => latest,
      override: ({ method }) => {
        if (method !== 'POST') return undefined;
        latest = version(INSTALLATION_REQUIREMENTS, { version: 4 });
        return {
          status: 409,
          body: { code: 'EXECUTION_ORDER_TEMPLATE_CHANGED', message: 'cambió' },
        };
      },
    });
    await openFromHome(page, '/dashboard/settings/work-templates');
    await openTemplate(page);

    const name = page.getByRole('textbox', { name: 'Nombre' });
    await name.fill('Instalación residencial');
    await button(page, 'Publicar cambios').click();
    await button(page.getByRole('alertdialog'), 'Publicar').click();

    // Se anuncia como `status` y está arriba del editor: tiene que quedar a la vista.
    const conflict = page
      .getByRole('status')
      .filter({ hasText: 'Otra persona publicó una versión mientras editabas' });
    // `soft`: si queda fuera de vista, el resto del recorrido se sigue probando.
    await expect.soft(conflict).toBeInViewport();
    await expect(name).toHaveValue('Instalación residencial');
    await button(conflict, 'Cargar la versión en uso').click();
    await expect(page.getByText(/^Versión 4 en uso/)).toBeVisible();
    await expect(name).toHaveValue('Instalación residencial');

    const exits = [
      () => button(main(page), 'Plantillas').click(),
      () => chooseGroup(page, 'Datos y cumplimiento'),
      () => page.goBack().then(() => undefined),
    ];
    for (const exit of exits) {
      await exit();
      await expect(leaveDialog(page)).toBeVisible();
      await button(leaveDialog(page), 'Seguir editando').click();
      await expect(leaveDialog(page)).toHaveCount(0);
      await expect(name).toHaveValue('Instalación residencial');
    }

    await page.goBack();
    await button(leaveDialog(page), 'Salir sin guardar').click();
    await expect(page).toHaveURL(/\/dashboard\/settings$/);
  });

  test('con 50 requisitos no admite otro (CA-20)', async ({ page }) => {
    const fifty = Array.from({ length: 50 }, (_, index) => activity(index, `Paso ${index + 1}`));
    await setup(page, { current: () => version(fifty) });
    await page.goto('/dashboard/settings/work-templates');
    await openTemplate(page);

    await expect(page.getByRole('textbox', { name: 'Requisito' })).toHaveCount(50);
    await expect(button(page, 'Agregar requisito')).toBeDisabled();
    await button(page, 'Quitar el requisito Paso 50').click();
    await expect(button(page, 'Agregar requisito')).toBeEnabled();
  });

  for (const [width, height] of [
    [1280, 720],
    [390, 700],
  ] as const) {
    test(`a ${width} px nada tapa el control con foco, ni la barra del editor`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await setup(page);
      await page.goto('/dashboard/settings/work-templates');
      await openTemplate(page);
      await page.getByRole('textbox', { name: 'Nombre' }).fill('Instalación residencial');
      await page.getByRole('textbox', { name: 'Nombre' }).focus();

      const visited: string[] = [];
      const covered: string[] = [];
      const publish = button(page, 'Publicar cambios');
      for (let step = 0; step < 30; step += 1) {
        const focus = await page.evaluate(async () => {
          await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          const active = document.activeElement as HTMLInputElement;
          // Las casillas se ven por su etiqueta.
          const shown = active.matches('[type="checkbox"]')
            ? (active.labels?.[0] ?? active)
            : active;
          const box = shown.getBoundingClientRect();
          const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          return {
            name: (
              active.getAttribute('aria-label') ??
              active.labels?.[0]?.textContent ??
              active.textContent ??
              ''
            ).trim(),
            covered: !hit || !(shown.contains(hit) || hit.contains(shown)),
          };
        });
        visited.push(focus.name);
        if (focus.covered) covered.push(focus.name);
        if (await publish.evaluate((node) => node === document.activeElement)) break;
        await page.keyboard.press('Tab');
      }

      await expect(publish).toBeFocused();
      expect(visited.length).toBeGreaterThanOrEqual(10);
      expect(covered).toEqual([]);
    });
  }
});

test.describe('Ola 3 · exportar el historial (CA-24, CA-25)', () => {
  test('descarga el archivo con su nombre y BOM, una vez, y avisa si quedó incompleto', async ({
    page,
  }) => {
    let truncated = false;
    const { calls } = await setup(page, { truncated: () => truncated });
    await page.goto('/dashboard/actividad');
    const open = button(page, 'Exportar');
    await open.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Exportar el historial' });
    await expect(dialog.locator(':focus')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(open).toBeFocused();

    await open.click();
    const downloads: string[] = [];
    page.on('download', (download) => downloads.push(download.suggestedFilename()));
    const first = page.waitForEvent('download');
    await button(dialog, 'Exportar').dblclick();
    const download = await first;

    expect(download.suggestedFilename()).toBe('historial-2026-05-21.csv');
    const bytes = await readFile(await download.path());
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.toString('utf-8')).toBe(CSV);
    await expect(page.getByText('Descargamos el archivo')).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(open).toBeFocused();
    expect(downloads).toEqual(['historial-2026-05-21.csv']);
    const exports = () => calls.filter((call) => call.path === '/audit-logs/export');
    expect(exports()).toHaveLength(1);
    expect([...exports()[0]!.query.keys()].sort()).toEqual(['fromDate', 'toDate']);

    truncated = true;
    await open.click();
    const second = page.waitForEvent('download');
    await button(dialog, 'Exportar').click();
    await second;
    await expect(page.getByText('El archivo quedó incompleto')).toBeVisible();
    await expect(page.getByText('Descargamos el archivo')).toHaveCount(0);
  });
});

/** Ni desplazamiento horizontal ni reglas AA rotas, en la página tal como está. */
async function expectAccessible(page: Page, where: string) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    `${where}: desplazamiento horizontal`,
  ).toBe(true);
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(result.violations, `${where}: axe`).toEqual([]);
}

/**
 * Botones, casillas y campos a la vista dentro de `scope` que miden menos de 44 px de alto. La «×»
 * del diálogo queda fuera: el contrato del DS §3.16 le da 32 px con ratón y 44 táctil.
 */
const shortTargets = (scope: Locator) =>
  scope
    .locator(
      'button:visible:not([aria-label="Cerrar"]), input:visible:not([type="checkbox"]), [role="combobox"]:visible, label:visible:has(input[type="checkbox"])',
    )
    .evaluateAll((nodes) =>
      nodes
        .filter((node) => {
          const box = node.getBoundingClientRect();
          return box.width > 1 && box.height > 1 && Math.round(box.height) < 44;
        })
        .map(
          (node) =>
            `${(node.getAttribute('aria-label') ?? node.textContent ?? node.id).trim()} ${Math.round(node.getBoundingClientRect().height)} px`,
        ),
    );

test.describe('Ola 3 · anchos, temas y accesibilidad (CA-15)', () => {
  for (const [width, height] of [
    [390, 844],
    [1280, 800],
  ] as const) {
    for (const theme of ['light', 'dark'] as const) {
      test(`las cuatro pantallas y sus diálogos a ${width} px en ${theme}`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.addInitScript((selected) => {
          window.localStorage.setItem('iwana-theme', selected);
        }, theme);
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await setup(page);
        const short: string[] = [];
        const check = async (where: string, scope?: Locator) => {
          await expect(page.locator('html.dark')).toHaveCount(theme === 'dark' ? 1 : 0);
          await expectAccessible(page, where);
          if (!scope) return;
          short.push(...(await shortTargets(scope)).map((target) => `${where}: ${target}`));
        };

        await page.goto('/dashboard/settings/service-times');
        await expect(button(page, 'Agregar regla')).toBeVisible();
        await check('tiempos', content(page));
        await button(page, 'Cambiar la regla: Prioridad alta').click();
        const rule = page.getByRole('dialog', { name: 'Cambiar regla' });
        await rule.getByRole('spinbutton', { name: 'Primera respuesta' }).fill('3');
        await check('diálogo de regla', rule);
        await button(rule, 'Desactivar regla').click();
        const deactivate = page.getByRole('alertdialog', { name: '¿Desactivar esta regla?' });
        await check('desactivar regla', deactivate);

        await page.goto('/dashboard/settings/work-templates');
        await expect(button(page, 'Cambiar la plantilla de instalación')).toBeVisible();
        await check('plantillas', content(page));
        await openTemplate(page);
        await page.getByRole('textbox', { name: 'Nombre' }).fill('Instalación residencial');
        await check('editor de plantilla', content(page));
        await button(page, 'Publicar cambios').click();
        await check('publicar plantilla', page.getByRole('alertdialog'));

        await page.goto('/dashboard/settings/retention');
        await expect(main(page).getByText('Sin definir')).toHaveCount(2);
        await check('conservación', content(page));

        await page.goto('/dashboard/actividad');
        await button(page, 'Exportar').click();
        const exporting = page.getByRole('dialog', { name: 'Exportar el historial' });
        await check('exportar', exporting);
        await button(exporting, 'Desde').click();
        await expect(page.getByRole('dialog', { name: 'Calendario de desde' })).toBeVisible();
        // Sin medir los días: excepción de 44 px del DS para el calendario (24 px bastan en AA).
        await check('calendario');

        expect(short).toEqual([]);
      });
    }
  }
});
