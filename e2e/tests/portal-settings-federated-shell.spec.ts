import { expect, test, type Locator, type Page, type Request } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { seedPortalSession } from './helpers/portal-session';

/**
 * Centro de configuración (spec 2026-12-26-mod00, ola 1): inicio con buscador, «Por resolver» e
 * índice con valores; raíl y retorno en las subpantallas; anclas, redirección y solo lectura.
 */

const TENANT_SLUG = 'isp-shell-demo';
const TENANT_ID = 'tenant-shell-demo';
const USER_ID = 'user-admin-shell';
const STAMP = '2026-05-21T00:00:00.000Z';

/** Las claves con las que se pintan las 21 filas. */
const ALL_PERMISSIONS = [
  'settings.read',
  'settings.priority.read',
  'tenant.read',
  'tenant.profile.manage',
  'tenant.settings.manage',
  'tenant.branding.manage',
  'organization.sites.read',
  'organization.sites.manage',
  'organization.hours.manage',
  'users.read',
  'access.permissions.read',
  'access.profiles.read',
  'access.profiles.manage',
  'audit.logs.read',
  'commercial.catalog.read',
  'commercial.compatibility.read',
  'commercial.pricing.manage',
  'crm.subscribers.tags.read',
  'billing.invoices.read',
  'billing.policy.manage',
  'taxation.read',
  'taxation.manage',
  'taxation.simulate',
  'network.catalog.read',
  'migration.clients.import.manage',
  'privacy.read',
  'assurance.sla_policies.read',
  'operations.execution_order_templates.read',
];

/** Las once fuentes del inicio con todos los permisos. */
const HOME_SOURCES = [
  '/access-control/profiles',
  '/assurance/sla-policies',
  '/billing/policy',
  '/configuration/settings-priority',
  '/crm/subscriber-tags',
  '/organization/business-hours/company',
  '/organization/sites',
  '/tasks/execution-order-templates/in-use',
  '/taxation/definitions',
  '/tenants/me',
  '/tenants/me/settings',
];

const AREAS = [
  'Empresa',
  'Equipo y seguridad',
  'Clientes y ventas',
  'Atención',
  'Campo',
  'Facturación e impuestos',
  'Red',
  'Datos y cumplimiento',
];

interface PriorityEntry {
  key: string;
  level: 'HIGH' | 'MEDIUM' | 'LOW';
  sectionKey: string;
  targetPath: string;
  title: string;
  action: string;
}

const PRIORITIES: Record<string, PriorityEntry> = {
  MFA_POLICY_DISABLED: {
    key: 'MFA_POLICY_DISABLED',
    level: 'HIGH',
    sectionKey: 'access',
    targetPath: '/dashboard/settings/access#politicas-de-autenticacion',
    title: 'Activa la verificación en dos pasos',
    action: 'Configurar verificación',
  },
  MFA_ENROLLMENT_INCOMPLETE: {
    key: 'MFA_ENROLLMENT_INCOMPLETE',
    level: 'HIGH',
    sectionKey: 'access',
    targetPath: '/dashboard/settings/access#politicas-de-autenticacion',
    title: 'Completa la verificación del equipo',
    action: 'Revisar autenticación',
  },
  NO_ACTIVE_ORGANIZATION_SITE: {
    key: 'NO_ACTIVE_ORGANIZATION_SITE',
    level: 'MEDIUM',
    sectionKey: 'organization',
    targetPath: '/dashboard/settings/organization#sedes',
    title: 'Registra una sede activa',
    action: 'Revisar sedes',
  },
  COMPANY_HOURS_NOT_CONFIGURED: {
    key: 'COMPANY_HOURS_NOT_CONFIGURED',
    level: 'MEDIUM',
    sectionKey: 'calendar',
    targetPath: '/dashboard/settings/calendar#horario-base',
    title: 'Define el horario de la empresa',
    action: 'Configurar horario',
  },
  BRANDING_NOT_CUSTOMIZED: {
    key: 'BRANDING_NOT_CUSTOMIZED',
    level: 'LOW',
    sectionKey: 'branding',
    targetPath: '/dashboard/settings/branding',
    title: 'Personaliza la marca de tu empresa',
    action: 'Revisar marca',
  },
};

/** Cuatro a la vez es el máximo: los dos de verificación se excluyen. */
const FOUR_PENDING = [
  PRIORITIES.MFA_POLICY_DISABLED!,
  PRIORITIES.NO_ACTIVE_ORGANIZATION_SITE!,
  PRIORITIES.COMPANY_HOURS_NOT_CONFIGURED!,
  PRIORITIES.BRANDING_NOT_CUSTOMIZED!,
];

interface MockOptions {
  permissions?: string[];
  /** Motivos activos (`items`). */
  pending?: PriorityEntry[];
  /** Respuesta de un API anterior a la ola: solo `item`. */
  legacyPriority?: boolean;
  evaluation?: 'COMPLETE' | 'PARTIAL';
  /** Rutas del API que responden 500. */
  failing?: string[];
  /** Ruta del API cuya respuesta se retiene hasta liberar. */
  holding?: { path: string; until: Promise<void> };
  /** Respuesta propia del caso; sin ella vale la del simulado. */
  override?: (
    method: string,
    path: string,
    body: Record<string, unknown>,
  ) => { status?: number; body: unknown } | undefined;
}

function buildAccessToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: USER_ID,
      email: 'hash-admin-shell',
      role: 'ADMIN',
      tenantId: TENANT_ID,
      schemaName: 'tenant_shell_demo',
      jti: 'jti-admin-shell',
      type: 'tenant',
      exp: Math.floor(Date.now() / 1000) + 900,
    }),
  ).toString('base64url');

  return `eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.${payload}.fakesig`;
}

const ASSET_KEYS = [
  'logoLight',
  'logoDark',
  'sealLight',
  'sealDark',
  'faviconLight',
  'faviconDark',
  'loginBackgroundLight',
  'loginBackgroundDark',
];

const NO_ASSETS = Object.fromEntries(
  ASSET_KEYS.flatMap((key) => [
    [`${key}Url`, null],
    [`${key}AssetId`, null],
  ]),
);

const PROFILE = {
  id: TENANT_ID,
  name: 'ISP Shell Demo',
  slug: TENANT_SLUG,
  status: 'ACTIVE',
  contactEmail: 'admin@isp-shell-demo.co',
  legalName: 'ISP Shell Demo S.A.S.',
  nit: '900123456',
  nitDv: '1',
  city: 'Bogotá',
  department: 'Cundinamarca',
  countryCode: 'CO',
  phone: '+573001112233',
  website: null,
  showTenantName: true,
  createdAt: STAMP,
  ...NO_ASSETS,
};

const TENANT_SETTINGS = {
  timezone: 'America/Bogota',
  currency: 'COP',
  language: 'es-CO',
  country: 'CO',
  fiberInstallationThresholdMeters: 100,
  features: { billing: false, mfa_required_all: true },
};

const BILLING_POLICY = {
  id: 'policy-1',
  periodTiming: 'ANTICIPADO',
  generationLeadDays: 0,
  cutoffMode: 'VENCIMIENTO_MAS_GRACIA',
  paymentTermDays: 10,
  graceDays: 2,
  cutoffEnabled: true,
  minimumUnpaidForCutoff: 0,
  prorationMethod: 'DIAS_REALES',
  firstPeriodMode: 'SEPARADO',
  automaticGeneration: false,
  approvalMode: 'BORRADOR',
  autoApplyCredit: true,
  generationHour: 6,
  documentPrefix: 'FV',
  createdAt: STAMP,
  updatedAt: STAMP,
};

const COMPANY_HOURS = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
].map((weekday, index) => ({
  weekday,
  isOpen: index < 5,
  opensAt: index < 5 ? '08:00' : null,
  closesAt: index < 5 ? '17:00' : null,
}));

const SITES = [
  { id: 'site-1', name: 'Sede centro', code: 'CENTRO', type: 'BRANCH', isActive: true },
  { id: 'site-2', name: 'Sede norte', code: 'NORTE', type: 'BRANCH', isActive: false },
].map((site) => ({ ...site, capabilities: ['ADMIN_OFFICE'], isPrimary: false }));

const COMPATIBILITY_MATRIX = Object.fromEntries(
  [
    'ADMIN',
    'NOC',
    'SUPPORT',
    'SALES',
    'TECHNICIAN',
    'ACCOUNTANT',
    'HR',
    'SUBSCRIBER',
    'CONTRACTOR',
    'PARTNER',
    'AUDITOR',
    'INVESTOR',
    'SYSTEM_ADMIN',
    'IWANA_SUPPORT',
  ].map((role) => [role, ['settings.read']]),
);

/** Peticiones simuladas que llegaron sin la empresa en `x-tenant-slug`; debe quedar vacío. */
let withoutTenant: string[] = [];

test.beforeEach(() => {
  withoutTenant = [];
});

test.afterEach(() => {
  expect(withoutTenant, 'peticiones sin x-tenant-slug').toEqual([]);
});

async function setup(page: Page, options: MockOptions = {}) {
  /** Rutas del API pedidas, sin consulta. */
  const requests: string[] = [];
  /** Lo que la pantalla mandó a guardar. */
  const writes: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  const pending = options.pending ?? [];
  const items = pending.map(({ key, level, sectionKey, targetPath }) => ({
    key,
    level,
    sectionKey,
    targetPath,
  }));

  await seedPortalSession(page, { token: buildAccessToken(), tenantSlug: TENANT_SLUG });

  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^.*\/api\/v1/, '');
    requests.push(path);
    const slug = (await route.request().allHeaders())['x-tenant-slug'];
    if (slug !== TENANT_SLUG) withoutTenant.push(`${path} (${slug ?? 'sin cabecera'})`);
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const data = (value: unknown, meta?: unknown) =>
      json(meta ? { data: value, meta } : { data: value });

    const method = route.request().method();
    const isJson = route.request().headers()['content-type']?.includes('json');
    const sent = (isJson ? route.request().postDataJSON() : {}) as Record<string, unknown>;
    if (method === 'PUT' || method === 'PATCH') writes.push({ method, path, body: sent });
    if (options.holding?.path === path) await options.holding.until;
    const own = options.override?.(method, path, sent);
    if (own) return json(own.body, own.status);

    if (options.failing?.includes(path)) {
      return json({ code: 'E2E_SOURCE_DOWN', message: 'Fuente caída' }, 500);
    }

    switch (path) {
      case '/auth/me':
        return data({
          sub: USER_ID,
          email: 'hash-admin-shell',
          role: 'ADMIN',
          tenantId: TENANT_ID,
          schemaName: 'tenant_shell_demo',
          type: 'tenant',
          passwordResetRequired: false,
        });
      case `/users/${USER_ID}`:
        return data({
          id: USER_ID,
          email: 'admin@isp-shell-demo.co',
          role: 'ADMIN',
          status: 'ACTIVE',
          tenantId: TENANT_ID,
          mfaEnabled: true,
          mfaRequired: false,
          emailVerified: true,
          passwordResetRequired: false,
          firstName: 'Sara',
          lastName: 'Shell',
          createdAt: STAMP,
          updatedAt: STAMP,
        });
      case '/tenants/public-branding':
        return data({ displayName: 'ISP Shell Demo', showTenantName: true, ...NO_ASSETS });
      case '/access-control/me/effective-permissions':
        return data({
          userId: USER_ID,
          role: 'ADMIN',
          effectivePermissions: options.permissions ?? ALL_PERMISSIONS,
          recoveryPermissions: [],
          profileSources: [],
        });
      case '/configuration/settings-priority':
        return data({
          state: items.length > 0 ? 'ACTION_REQUIRED' : 'NONE',
          item: items[0] ?? null,
          ...(options.legacyPriority ? {} : { items }),
          evaluation: options.evaluation ?? 'COMPLETE',
          unknownSources: options.evaluation === 'PARTIAL' ? ['USERS'] : [],
        });
      case '/tenants/me':
        return data(PROFILE);
      case '/tenants/me/settings':
        return data(TENANT_SETTINGS);
      case '/organization/sites':
        return data(SITES, { total: SITES.length, page: 1, limit: 100, totalPages: 1 });
      case '/organization/business-hours/company':
        return data(COMPANY_HOURS);
      case '/access-control/profiles':
        return data([{ id: 'p-1' }, { id: 'p-2' }, { id: 'p-3' }].map(toProfile));
      case '/access-control/permissions':
        return data({
          version: 'MOD00_ACCESS_V1',
          permissions: [],
          compatibilityMatrix: COMPATIBILITY_MATRIX,
        });
      case '/crm/subscriber-tags':
        return data([toTag('t-1', 'Empresarial'), toTag('t-2', 'Residencial')]);
      case '/billing/policy':
        return data(BILLING_POLICY);
      case '/billing/policy/preview':
        return data({ cycles: [] });
      case '/assurance/sla-policies':
        return json([{ id: 'sla-1' }]);
      case '/tasks/execution-order-templates/in-use':
        return data(
          ['INSTALLATION', 'SUPPORT', 'TECHNICAL_VISIT', 'MAINTENANCE', 'RETIREMENT'].map(
            (workType, index) => ({ workType, current: index === 0 ? { version: 1 } : null }),
          ),
        );
      case '/taxation/definitions':
        return data([], { total: 4, nextCursor: null, hasMore: false });
      default:
        return json({ code: 'E2E_UNMOCKED', message: path }, 404);
    }
  });

  return { requests, writes };
}

function toProfile({ id }: { id: string }) {
  return {
    id,
    name: `Perfil ${id}`,
    description: null,
    baseRoleConstraint: null,
    purpose: null,
    standardTemplateRole: null,
    scopeSiteId: null,
    isSystem: false,
    isActive: true,
    permissions: [],
    createdAt: STAMP,
    updatedAt: STAMP,
  };
}

function toTag(id: string, name: string) {
  return { id, name, color: '#2F6F4E', assignedCount: 0, createdAt: STAMP, updatedAt: STAMP };
}

const homeRequests = (requests: string[]) =>
  requests.filter((path) => HOME_SOURCES.includes(path)).sort();

const HOME_VALUES: Array<[string, string]> = [
  ['/dashboard/settings/organization', 'ISP Shell Demo'],
  ['/dashboard/settings/organization#sedes', '1 activa'],
  ['/dashboard/settings/calendar', 'Lunes a viernes 08:00 a 17:00'],
  ['/dashboard/settings/branding', 'Pendiente: Sin logo propio'],
  ['/dashboard/settings/access', '3 perfiles'],
  ['/dashboard/settings/access#politicas-de-autenticacion', 'Obligatoria'],
  ['/dashboard/settings/subscriber-tags', '2 etiquetas'],
  ['/dashboard/settings/service-times', '1 regla'],
  ['/dashboard/settings/work-templates', '1 de 5 trabajos con plantilla'],
  ['/dashboard/settings/billing', 'Anticipada · 10 días para pagar'],
  ['/dashboard/settings/rules', '4 impuestos'],
];

/** Lecturas de `/tenants/me` que hace el marco del portal en cada navegación. */
const SHELL_COMPANY_READS = 2;

const main = (page: Page) => page.locator('main');
/** Una fila del índice por su destino exacto. */
const row = (page: Page, href: string) => main(page).locator(`a[href="${href}"]`);
const pendingPanel = (page: Page) =>
  main(page)
    .getByRole('region')
    .filter({ has: page.getByRole('heading', { name: 'Por resolver' }) });
/** El segundo menú lateral que §16 retira: no debe volver. */
const sideMenu = (page: Page) =>
  page.getByRole('navigation', { name: 'Configuración', exact: true });
const groupTabs = (page: Page, group: string) =>
  page.getByRole('navigation', { name: `Secciones de ${group}`, exact: true });
const groupSelector = (page: Page) => page.getByRole('button', { name: /^Cambiar de grupo:/ });
const groupList = (page: Page) => page.getByRole('menu', { name: 'Grupos de Configuración' });
const backLink = (page: Page) => page.getByRole('link', { name: 'Volver a Configuración' });
async function chooseGroup(page: Page, group: string) {
  await groupSelector(page).click();
  await groupList(page).getByRole('menuitem', { name: group, exact: true }).click();
}
const search = (page: Page) => page.getByRole('searchbox', { name: 'Buscar en la configuración' });

async function expectHomeValues(page: Page) {
  for (const [href, value] of HOME_VALUES) {
    await expect(row(page, href), href).toContainText(value);
  }
}

async function openHome(page: Page) {
  await page.goto('/dashboard/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Configuración' })).toBeVisible();
  await page.waitForLoadState('networkidle');
}

const hasNoHorizontalScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test.describe('Centro de configuración · inicio', () => {
  test('pinta las áreas y filas permitidas, cada valor de su fuente y nada de lo propuesto', async ({
    page,
  }) => {
    const { requests } = await setup(page);
    await openHome(page);

    await expect(main(page).getByRole('heading', { level: 2 })).toHaveText(AREAS, {
      useInnerText: true,
    });

    await expectHomeValues(page);
    // Sin fuente no hay valor: la fila muestra su descripción.
    await expect(row(page, '/dashboard/users')).toContainText('Personas con acceso al portal');
    await expect(row(page, '/dashboard/settings/rules?tab=tax-simulator')).toContainText(
      'Calcula un caso antes de facturar',
    );

    await expect(main(page).getByRole('link')).toHaveCount(21);
    await expect(main(page)).not.toContainText(
      /Próximamente|Aprobación de compras|Inventario|Operaciones de campo/i,
    );
    await expect(main(page).getByRole('link', { name: /Operaciones de campo/i })).toHaveCount(0);
    await expect(main(page).locator('a[href*="field-operations"]')).toHaveCount(0);
    await expect(main(page).locator('svg.lucide-lock')).toHaveCount(0);
    await expect(pendingPanel(page)).toHaveCount(0);

    // Once fuentes, cada una una vez. `/tenants/me` además lo pide el marco del portal, como en
    // cualquier otra ruta: por eso se cuenta aparte.
    const own = homeRequests(requests);
    expect([...new Set(own)]).toEqual(HOME_SOURCES);
    expect(own.filter((path) => path !== '/tenants/me')).toEqual(
      HOME_SOURCES.filter((path) => path !== '/tenants/me'),
    );
    expect(requests).not.toContain('/configuration/settings-sections');
    expect(requests).not.toContain('/wfm/operating-sites');
  });

  test('sin el permiso de una fila no la pinta ni pide su fuente', async ({ page }) => {
    const { requests } = await setup(page, {
      permissions: ['settings.read', 'tenant.read'],
      pending: FOUR_PENDING,
    });
    await openHome(page);

    await expect(main(page).getByRole('heading', { level: 2 })).toHaveText(['Empresa'], {
      useInnerText: true,
    });
    await expect(main(page).getByRole('link')).toHaveCount(2);
    await expect(row(page, '/dashboard/settings/branding')).toBeVisible();
    await expect(pendingPanel(page)).toHaveCount(0);
    await expect(main(page).locator('svg.lucide-lock')).toHaveCount(0);
    expect([...new Set(homeRequests(requests))]).toEqual(['/tenants/me']);
  });

  test('sin ninguna sección permitida muestra acceso restringido', async ({ page }) => {
    const { requests } = await setup(page, { permissions: [] });
    await page.goto('/dashboard/settings');

    await expect(page.getByRole('heading', { name: /no tienes permiso/i })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Configuración', exact: true })).toHaveCount(0);
    // `/tenants/me` es del marco del portal.
    expect(homeRequests(requests).filter((path) => path !== '/tenants/me')).toEqual([]);
  });

  test('el fallo de una fuente deja sin valor solo su fila', async ({ page }) => {
    await setup(page, { failing: ['/organization/sites', '/configuration/settings-priority'] });
    await openHome(page);

    const sites = row(page, '/dashboard/settings/organization#sedes');
    await expect(sites).toContainText('Oficinas, bodegas y puntos de atención');
    await expect(sites).not.toContainText('activa');
    await expect(row(page, '/dashboard/settings/billing')).toContainText('10 días para pagar');
    await expect(row(page, '/dashboard/settings/access')).toContainText('3 perfiles');
    await expect(pendingPanel(page)).toHaveCount(0);
  });

  test('mientras carga, la fila ya está y anuncia «Cargando valor»', async ({ page }) => {
    let release = () => {};
    const until = new Promise<void>((resolve) => {
      release = resolve;
    });
    await setup(page, { holding: { path: '/organization/sites', until } });
    await page.goto('/dashboard/settings');

    const sites = row(page, '/dashboard/settings/organization#sedes');
    await expect(sites).toContainText('Cargando valor');
    release();
    await expect(sites).toContainText('1 activa');
    await expect(sites).not.toContainText('Cargando valor');
  });

  test('una segunda visita dentro de 60 s no repite las peticiones', async ({ page }) => {
    const inFlight = new Set<Request>();
    page.on('request', (request) => {
      if (request.url().includes('/api/v1/')) inFlight.add(request);
    });
    page.on('requestfinished', (request) => inFlight.delete(request));
    page.on('requestfailed', (request) => inFlight.delete(request));
    const { requests } = await setup(page);
    // El marco pide la empresa en cada navegación: con esas lecturas hechas y nada en vuelo, la
    // pantalla ya pidió todo lo suyo.
    const companyReads = (from: number) =>
      requests.slice(from).filter((path) => path === '/tenants/me').length;
    const navigationSettled = async (from: number) => {
      await expect.poll(() => companyReads(from)).toBeGreaterThanOrEqual(SHELL_COMPANY_READS);
      await expect.poll(() => inFlight.size).toBe(0);
    };
    await openHome(page);
    await expectHomeValues(page);

    const leaving = requests.length;
    await row(page, '/dashboard/users').click();
    await expect(page.getByText('Aún no hay usuarios', { exact: true })).toBeVisible();
    await navigationSettled(leaving);
    const before = requests.length;
    await page.getByRole('link', { name: 'Configuración', exact: true }).click();
    await navigationSettled(before);

    await expectHomeValues(page);
    // Una lectura de más sería la del inicio.
    expect(companyReads(before)).toBe(SHELL_COMPANY_READS);
    const reread = homeRequests(requests.slice(before)).filter((path) => path !== '/tenants/me');
    expect(reread).toEqual([]);
  });
});

test.describe('Centro de configuración · «Por resolver»', () => {
  test('muestra todos los motivos activos, en orden, con su copy y sin cantidades', async ({
    page,
  }) => {
    await setup(page, { pending: FOUR_PENDING });
    await openHome(page);

    const rows = pendingPanel(page).getByRole('listitem');
    await expect(rows).toHaveCount(4);
    for (const [index, priority] of FOUR_PENDING.entries()) {
      await expect(rows.nth(index)).toContainText(priority.title);
      await expect(rows.nth(index).getByRole('link', { name: priority.action })).toHaveAttribute(
        'href',
        priority.targetPath,
      );
      expect(await rows.nth(index).innerText()).not.toMatch(/\d/);
    }
  });

  test('con evaluación parcial muestra los conocidos', async ({ page }) => {
    await setup(page, {
      pending: [PRIORITIES.BRANDING_NOT_CUSTOMIZED!],
      evaluation: 'PARTIAL',
    });
    await openHome(page);

    await expect(pendingPanel(page).getByRole('listitem')).toHaveCount(1);
  });

  test('con un API anterior, sin `items`, usa `item`', async ({ page }) => {
    await setup(page, { pending: FOUR_PENDING, legacyPriority: true });
    await openHome(page);

    const rows = pendingPanel(page).getByRole('listitem');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(FOUR_PENDING[0]!.title);
  });

  test('omite el motivo cuya sección la sesión no ve', async ({ page }) => {
    await setup(page, {
      pending: FOUR_PENDING,
      permissions: ['settings.read', 'settings.priority.read', 'tenant.read'],
    });
    await openHome(page);

    const rows = pendingPanel(page).getByRole('listitem');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('Personaliza la marca de tu empresa');
  });

  for (const priority of Object.values(PRIORITIES)) {
    test(`abre ${priority.key} desde el inicio`, async ({ page }) => {
      await setup(page, { pending: [priority] });
      await openHome(page);

      await pendingPanel(page).getByRole('link', { name: priority.action }).click();
      await expect(page).toHaveURL(
        new RegExp(`${priority.targetPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
      );
    });
  }
});

test.describe('Centro de configuración · buscador', () => {
  test('encuentra por nombre y sinónimo, sin escribir los términos internos', async ({ page }) => {
    await setup(page);
    await openHome(page);

    const expectations: Array<[string, string[]]> = [
      ['iva', ['billing', 'rules', 'rules?tab=tax-rules-app', 'rules?tab=tax-simulator']],
      ['mora', ['billing']],
      ['festivos', ['calendar']],
      ['2fa', ['access#politicas-de-autenticacion']],
      ['MFA', ['access#politicas-de-autenticacion']],
    ];
    for (const [query, targets] of expectations) {
      await search(page).fill(query);
      const results = main(page).getByRole('listitem').getByRole('link');
      await expect(results, query).toHaveCount(targets.length);
      for (const target of targets) {
        await expect(row(page, `/dashboard/settings/${target}`), query).toBeVisible();
      }
      await expect(
        main(page)
          .getByRole('status')
          .filter({ hasText: /resultado/ }),
      ).toHaveText(`${targets.length} ${targets.length === 1 ? 'resultado' : 'resultados'}`);
      if (/^[2m]fa$/i.test(query)) {
        expect((await main(page).innerText()).toLowerCase()).not.toMatch(/2fa|mfa/);
      }
    }
  });

  test('se maneja con teclado: flechas, Escape y Enter', async ({ page }) => {
    await setup(page);
    await openHome(page);

    await search(page).fill('iva');
    const results = main(page).getByRole('listitem').getByRole('link');
    await search(page).press('ArrowDown');
    await expect(results.first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(results.nth(1)).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(search(page)).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(search(page)).toHaveValue('');
    await expect(main(page).getByRole('heading', { level: 2 })).toHaveText(AREAS, {
      useInnerText: true,
    });

    await search(page).fill('mora');
    await search(page).press('Enter');
    await expect(page).toHaveURL(/\/dashboard\/settings\/billing$/);
  });

  test('sin resultados ofrece sugerencias y volver al índice', async ({ page }) => {
    await setup(page);
    await openHome(page);

    await search(page).fill('zzz');
    await expect(main(page).getByText('Sin resultados para «zzz»')).toBeVisible();
    await main(page).getByRole('button', { name: 'logo', exact: true }).click();
    await expect(row(page, '/dashboard/settings/branding')).toBeVisible();

    await search(page).fill('zzz');
    await main(page).getByRole('button', { name: 'Ver toda la configuración' }).click();
    await expect(search(page)).toHaveValue('');
    await expect(main(page).getByRole('heading', { level: 2 })).toHaveText(AREAS, {
      useInnerText: true,
    });
  });

  test('solo busca en secciones permitidas', async ({ page }) => {
    await setup(page, { permissions: ['settings.read', 'tenant.read'] });
    await openHome(page);

    await search(page).fill('iva');
    await expect(main(page).getByText('Sin resultados para «iva»')).toBeVisible();
  });
});

test.describe('Centro de configuración · subpantallas', () => {
  // La primera carga sin foco se prueba en portal-settings-arrival-focus, sin traza.
  test('pestaña actual a la vista y foco en el título al navegar', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await setup(page);

    await page.goto('/dashboard/settings/rules?tab=tax-simulator');
    const tabs = groupTabs(page, 'Facturación e impuestos');
    const current = tabs.locator('[aria-current="page"]');
    await expect(current).toHaveAccessibleName('Simulador');
    // La fila de pestañas recorta 1 px del borde inferior del enlace (receta de `TabsNav`).
    await expect(current).toBeInViewport({ ratio: 0.95 });
    await expect(backLink(page)).toBeVisible();
    await expect(sideMenu(page)).toHaveCount(0);

    await tabs.getByRole('link', { name: 'Política de facturación', exact: true }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Política de facturación' }),
    ).toBeFocused();
    await expect(current).toHaveAccessibleName('Política de facturación');
  });

  test('bajo 1280 px vuelve con «Configuración» y recupera la búsqueda', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await setup(page);
    await openHome(page);

    await search(page).fill('mora');
    await row(page, '/dashboard/settings/billing').click();
    await expect(page).toHaveURL(/\/dashboard\/settings\/billing$/);
    await expect(sideMenu(page)).toHaveCount(0);

    await backLink(page).click();
    await expect(page).toHaveURL(/\/dashboard\/settings$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Configuración' })).toBeFocused();
    await expect(search(page)).toHaveValue('mora');
  });

  test('con cambios sin guardar, selector, pestañas, retorno y «atrás» piden confirmación', async ({
    page,
  }) => {
    await setup(page);
    await openHome(page);
    await row(page, '/dashboard/settings/billing').click();
    const grace = page.getByLabel('Días de gracia tras vencimiento');
    await grace.fill('5');

    const dialog = page.getByRole('alertdialog', { name: '¿Salir sin guardar?' });
    const staysPut = async () => {
      await expect(dialog).toBeVisible();
      // La lista quedaría por encima del diálogo.
      await expect(groupList(page)).toHaveCount(0);
      await dialog.getByRole('button', { name: 'Seguir editando' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page).toHaveURL(/\/dashboard\/settings\/billing$/);
      await expect(grace).toHaveValue('5');
    };

    await groupTabs(page, 'Facturación e impuestos')
      .getByRole('link', { name: 'Impuestos', exact: true })
      .click();
    await staysPut();

    await chooseGroup(page, 'Empresa');
    await staysPut();
    await expect(groupSelector(page)).toBeFocused();

    await groupSelector(page).press('Enter');
    await groupSelector(page).press('ArrowDown');
    await expect(groupList(page).getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('Enter');
    await staysPut();
    await expect(groupSelector(page)).toBeFocused();

    await backLink(page).click();
    await staysPut();

    await page.goBack();
    await staysPut();

    // Al salir navega el router: lo que hay en la ventana sigue ahí (sin recarga).
    await page.evaluate(() => Object.assign(window, { __sinRecarga: true }));
    await chooseGroup(page, 'Empresa');
    await dialog.getByRole('button', { name: 'Salir sin guardar' }).click();
    await expect(page).toHaveURL(/\/dashboard\/settings\/organization$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Datos de la empresa' }),
    ).toBeFocused();
    expect(await page.evaluate(() => '__sinRecarga' in window)).toBe(true);
  });

  const anchors = [
    {
      href: '/dashboard/settings/organization#sedes',
      section: 'sedes',
      group: 'Empresa',
      tab: 'Datos y sedes',
    },
    {
      href: '/dashboard/settings/access#politicas-de-autenticacion',
      section: 'politicas-de-autenticacion',
      group: 'Equipo y seguridad',
      tab: null,
    },
  ];
  for (const anchor of anchors) {
    test(`desde el inicio, #${anchor.section} enfoca su sección`, async ({ page }) => {
      await setup(page);
      await openHome(page);
      await row(page, anchor.href).click();

      await expect(page).toHaveURL(new RegExp(`#${anchor.section}$`));
      const heading = page.locator(`#${anchor.section} :is(h2, h3)`).first();
      await expect(heading).toBeFocused();
      await expect(heading).toBeInViewport();
      await expect(groupSelector(page)).toHaveAccessibleName(`Cambiar de grupo: ${anchor.group}`);
      if (anchor.tab) {
        await expect(
          groupTabs(page, anchor.group).locator('[aria-current="page"]'),
        ).toHaveAccessibleName(anchor.tab);
      } else {
        await expect(groupTabs(page, anchor.group)).toHaveCount(0);
      }
    });
  }

  test('#horario-base enfoca el horario de la empresa', async ({ page }) => {
    await setup(page, { pending: [PRIORITIES.COMPANY_HOURS_NOT_CONFIGURED!] });
    await openHome(page);
    await pendingPanel(page).getByRole('link', { name: 'Configurar horario' }).click();

    await expect(page).toHaveURL(/#horario-base$/);
    const heading = page.locator('#horario-base :is(h2, h3)').first();
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
  });

  test('«Operaciones de campo» redirige a Horarios y calendario', async ({ page }) => {
    await setup(page);
    await page.goto('/dashboard/settings/field-operations');

    await expect(page).toHaveURL(/\/dashboard\/settings\/calendar$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Horarios y calendario' }),
    ).toBeVisible();
  });

  test('una ruta sin permiso muestra acceso restringido dentro del marco', async ({ page }) => {
    await setup(page, { permissions: ['settings.read', 'tenant.read'] });
    await page.goto('/dashboard/settings/billing');

    await expect(page.getByRole('heading', { name: /no tienes permiso/i })).toBeVisible();
    await expect(backLink(page)).toBeVisible();
    await expect(groupSelector(page)).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: /^Secciones de/ })).toHaveCount(0);
    await expect(main(page).locator('[aria-current]')).toHaveCount(0);
  });

  test('Facturación en solo lectura no tiene controles editables ni guardado', async ({ page }) => {
    await setup(page, {
      permissions: ALL_PERMISSIONS.filter((key) => key !== 'billing.policy.manage'),
    });
    await page.goto('/dashboard/settings/billing');

    await expect(page.getByText('Solo puedes consultar esta configuración')).toBeVisible();
    await expect(page.getByLabel('Días de gracia tras vencimiento')).toBeVisible();
    await expect(page.getByRole('button', { name: /Guardar/ })).toHaveCount(0);
    const controls = main(page).locator(
      'form input, form select, form textarea, form [role="switch"]',
    );
    expect(await controls.count()).toBeGreaterThan(0);
    const editable = await controls.evaluateAll((nodes) =>
      nodes
        .filter((node) => (node as HTMLElement).offsetParent !== null)
        .filter((node) => {
          const field = node as HTMLInputElement;
          return (
            !field.disabled && !field.readOnly && field.getAttribute('aria-disabled') !== 'true'
          );
        })
        .map((node) => node.getAttribute('aria-label') ?? node.id),
    );
    expect(editable).toEqual([]);
  });
});

test.describe('Centro de configuración · pie de guardado', () => {
  const NEW_STAMP = '2026-05-22T09:00:00.000Z';
  const POLICY_EFFECT = 'Se aplicará a los periodos que se generen desde ahora.';
  const HOURS_EFFECT =
    'Se usará al programar visitas desde ahora; las ya programadas no se mueven.';
  const SATURDAY_EFFECT = 'Abrir el sábado acorta los plazos de las PQR abiertas.';
  /** Texto de una línea de «Antes → Después», con lo que oye un lector de pantalla. */
  const change = (label: string, before: string, after: string) =>
    `${label}:antes ${before} → , ahora ${after}`;
  const summary = (page: Page) => page.getByRole('group', { name: 'Antes → Después' });
  const changes = (page: Page) => summary(page).locator('dl > div');
  const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

  const policyOverride =
    (current: () => Record<string, unknown>): MockOptions['override'] =>
    (method, path, body) => {
      if (path !== '/billing/policy') return undefined;
      if (method === 'GET') return { body: { data: current() } };
      if (body.expectedUpdatedAt !== current().updatedAt) {
        return { status: 409, body: { code: 'BILLING_POLICY_CHANGED', message: 'cambió' } };
      }
      const { expectedUpdatedAt: _sent, ...values } = body;
      return { body: { data: { ...current(), ...values, updatedAt: NEW_STAMP } } };
    };

  async function openBilling(page: Page, options: MockOptions = {}) {
    const mock = await setup(
      page,
      Object.assign(options, {
        override: options.override ?? policyOverride(() => BILLING_POLICY),
      }),
    );
    await page.goto('/dashboard/settings/billing');
    const grace = page.getByLabel('Días de gracia tras vencimiento');
    await expect(grace).toHaveValue('2');
    return { ...mock, grace, save: button(page, 'Guardar cambios') };
  }

  test('Facturación: resumen, efecto y frase antes de guardar; después queda vacío', async ({
    page,
  }) => {
    const { writes, grace, save } = await openBilling(page);
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    await expect(save).toHaveAccessibleDescription('No hay cambios por guardar.');
    await expect(summary(page)).toHaveCount(0);

    await grace.fill('5');
    await expect(changes(page)).toHaveText([
      change('Días de gracia tras vencimiento', '2 días', '5 días'),
    ]);
    await expect(summary(page)).toContainText(POLICY_EFFECT);
    await expect(page.getByText('1 cambio sin guardar')).toBeVisible();
    await expect(main(page).locator('strong[data-changed]')).toHaveText(['5 días']);

    await page.getByLabel('Prefijo de las facturas').fill('FE');
    await expect(changes(page)).toHaveCount(2);
    await expect(summary(page)).toContainText(
      'El prefijo se usará en las próximas facturas que emitas, incluidos los borradores.',
    );

    await save.click();
    await expect(page.getByText('Cambios guardados')).toBeVisible();
    await expect(summary(page)).toHaveCount(0);
    await expect(save).toBeFocused();
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(writes).toEqual([
      {
        method: 'PUT',
        path: '/billing/policy',
        body: expect.objectContaining({
          graceDays: 5,
          documentPrefix: 'FE',
          expectedUpdatedAt: STAMP,
        }),
      },
    ]);
  });

  test('Enter sin cambios o con error no envía nada y el botón bloqueado conserva el foco', async ({
    page,
  }) => {
    const { writes, grace, save } = await openBilling(page);
    await grace.press('Enter');

    await grace.fill('99');
    await expect(
      page.getByRole('alert').filter({
        hasText: 'Días de gracia tras vencimiento: escribe un número entero entre 0 y 30.',
      }),
    ).toBeVisible();
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    await grace.press('Enter');
    await save.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    // `aria-disabled`: sin `force`, Playwright esperaría a que se habilitara.
    await save.click({ force: true });
    await expect(save).toBeFocused();

    // Barrera: el primer envío que llega es el válido.
    await grace.fill('6');
    await grace.press('Enter');
    await expect(page.getByText('Cambios guardados')).toBeVisible();
    expect(writes.map((write) => write.body.graceDays)).toEqual([6]);
  });

  test('conflicto de edición: no guarda, enfoca la alerta y reaplica sobre la versión actual', async ({
    page,
  }) => {
    let current: Record<string, unknown> = { ...BILLING_POLICY };
    const options: MockOptions = { override: policyOverride(() => current) };
    const { writes, grace, save } = await openBilling(page, options);
    const term = page.getByLabel('Plazo para pagar');
    const prefix = page.getByLabel('Prefijo de las facturas');
    await grace.fill('5');
    await term.fill('15');
    // Otra persona guarda mientras tanto.
    current = { ...current, graceDays: 3, documentPrefix: 'FE', updatedAt: NEW_STAMP };
    await save.click();

    const conflict = page
      .getByRole('alert')
      .filter({ hasText: 'Otra persona cambió esta política mientras la editabas' });
    await expect(conflict).toBeFocused();
    await expect(conflict).toContainText('No guardamos nada');
    await expect(grace).toHaveValue('5');
    await expect(term).toHaveValue('15');
    await expect(prefix).toHaveValue('FV');
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    await expect(save).toHaveAccessibleDescription('Carga la versión actual antes de guardar.');
    await grace.press('Enter');

    let release = () => {};
    options.holding = {
      path: '/billing/policy',
      until: new Promise<void>((done) => {
        release = done;
      }),
    };
    await conflict.getByRole('button', { name: 'Cargar la versión actual' }).click();
    await term.fill('20');
    release();
    await expect(conflict).toHaveCount(0);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Política de facturación' }),
    ).toBeFocused();
    await expect(grace).toHaveValue('5');
    await expect(term).toHaveValue('20');
    await expect(prefix).toHaveValue('FE');
    await expect(changes(page)).toHaveText([
      change('Plazo para pagar', '10 días', '20 días'),
      change('Días de gracia tras vencimiento', '3 días', '5 días'),
    ]);

    await save.click();
    await expect(page.getByText('Cambios guardados')).toBeVisible();
    expect(writes.map((write) => write.body)).toEqual([
      expect.objectContaining({ expectedUpdatedAt: STAMP }),
      expect.objectContaining({
        expectedUpdatedAt: NEW_STAMP,
        graceDays: 5,
        paymentTermDays: 20,
        documentPrefix: 'FE',
      }),
    ]);
  });

  const OWN_SITE = {
    ...SITES[0],
    businessHoursMode: 'OVERRIDE',
    businessHours: COMPANY_HOURS,
    businessHoursResolved: COMPANY_HOURS,
  };
  /** Sede sin horario propio: parte del horario de la empresa que llega resuelto. */
  const INHERITED_SITE = { ...OWN_SITE, businessHoursMode: 'BASE', businessHours: [] };
  const hoursOverride =
    (site: typeof OWN_SITE = OWN_SITE): MockOptions['override'] =>
    (method, path, body) => {
      if (path === '/organization/business-hours/company' && method === 'PUT') {
        return { body: { data: body.businessHours } };
      }
      if (path === '/organization/sites/site-1') return { body: { data: site } };
      if (path === '/organization/sites/site-1/business-hours') {
        const hours = body.businessHours;
        return {
          body: {
            data: {
              ...site,
              businessHoursMode: 'OVERRIDE',
              businessHours: hours,
              businessHoursResolved: hours,
            },
          },
        };
      }
      return undefined;
    };

  test('Horario de la empresa: resumen con sábado, error sin horas y guardado', async ({
    page,
  }) => {
    const { writes } = await setup(page, { override: hoursOverride() });
    await page.goto('/dashboard/settings/calendar');
    const panel = page.locator('#horario-base');
    const save = button(page, 'Guardar horario base');
    await expect(save).toHaveAccessibleDescription('No hay cambios por guardar');

    await panel.getByTestId('bh-open-saturday').click();
    await expect(changes(page)).toHaveText([change('Sábado', 'Cerrado', 'Abierto, sin horas')]);
    await expect(summary(page)).toContainText(HOURS_EFFECT);
    await expect(summary(page)).toContainText(SATURDAY_EFFECT);
    await save.click();
    await expect(save).toHaveAttribute('aria-disabled', 'true');

    for (const [control, hour] of [
      ['opens', '08:00'],
      ['closes', '12:00'],
    ]) {
      await panel.getByTestId(`bh-${control}-saturday`).click();
      await page.getByRole('option', { name: hour, exact: true }).click();
    }
    await expect(changes(page)).toHaveText([change('Sábado', 'Cerrado', '08:00 a 12:00')]);
    expect(writes).toEqual([]);

    await save.click();
    await expect(summary(page)).toHaveCount(0);
    await expect(save).toBeFocused();
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(writes).toHaveLength(1);
    expect(writes[0]!.body.expectedBusinessHours).toEqual(COMPANY_HOURS);
    expect(writes[0]!.body.businessHours).toContainEqual({
      weekday: 'SATURDAY',
      isOpen: true,
      opensAt: '08:00',
      closesAt: '12:00',
    });
  });

  test('Horario de una sede: resumen y efecto sin la línea de PQR, y guardado', async ({
    page,
  }) => {
    const { writes } = await setup(page, { override: hoursOverride() });
    await page.goto('/dashboard/settings/calendar');
    const panel = page.getByTestId('calendar-step-2');
    await panel.getByTestId('bh-open-monday').click();

    await expect(changes(page)).toHaveText([change('Lunes', '08:00 a 17:00', 'Cerrado')]);
    await expect(summary(page)).toContainText(HOURS_EFFECT);
    await expect(summary(page)).not.toContainText(SATURDAY_EFFECT);
    await button(page, 'Guardar horario de la sede').click();

    await expect(summary(page)).toHaveCount(0);
    expect(writes.map((write) => write.path)).toEqual([
      '/organization/sites/site-1/business-hours',
    ]);
    // Sede con horario propio: la precondición son sus filas.
    expect(writes[0]!.body.expectedBusinessHours).toEqual(COMPANY_HOURS);
  });

  test('Sede con horario heredado: el resumen marca solo el día cambiado y viaja la semana', async ({
    page,
  }) => {
    const { writes } = await setup(page, { override: hoursOverride(INHERITED_SITE) });
    await page.goto('/dashboard/settings/calendar');
    const panel = page.getByTestId('calendar-step-2');
    await expect(panel.getByTestId('bh-opens-monday')).toHaveText(/08:00/);
    await expect(summary(page)).toHaveCount(0);

    await panel.getByTestId('bh-open-monday').click();
    await expect(changes(page)).toHaveText([change('Lunes', '08:00 a 17:00', 'Cerrado')]);
    await button(page, 'Guardar horario de la sede').click();

    await expect(summary(page)).toHaveCount(0);
    expect(writes.map((write) => write.body.businessHours)).toEqual([
      COMPANY_HOURS.map((day) =>
        day.weekday === 'MONDAY'
          ? { weekday: 'MONDAY', isOpen: false, opensAt: null, closesAt: null }
          : day,
      ),
    ]);
    // Sin horario propio, la precondición es la semana heredada que estaba a la vista (§15).
    expect(writes[0]!.body.expectedBusinessHours).toEqual(COMPANY_HOURS);
  });

  test('Horario de la empresa: conflicto por teclado, conserva el día tocado y reaplica', async ({
    page,
  }) => {
    let current = COMPANY_HOURS;
    const same = (sent: unknown) => JSON.stringify(sent) === JSON.stringify(current);
    const { writes } = await setup(page, {
      override: (method, path, body) => {
        if (path !== '/organization/business-hours/company') {
          return hoursOverride()!(method, path, body);
        }
        if (method === 'GET') return { body: { data: current } };
        if (!same(body.expectedBusinessHours)) {
          return { status: 409, body: { code: 'SECTION_CHANGED', message: 'cambió' } };
        }
        current = body.businessHours as typeof COMPANY_HOURS;
        return { body: { data: current } };
      },
    });
    await page.goto('/dashboard/settings/calendar');
    const panel = page.locator('#horario-base');
    const save = button(page, 'Guardar horario base');
    const monday = panel.getByTestId('bh-open-monday');
    await monday.focus();
    await page.keyboard.press('Space');
    await expect(changes(page)).toHaveText([change('Lunes', '08:00 a 17:00', 'Cerrado')]);

    // Otra persona cierra el martes mientras tanto.
    current = COMPANY_HOURS.map((day) =>
      day.weekday === 'TUESDAY' ? { ...day, isOpen: false, opensAt: null, closesAt: null } : day,
    );
    await save.focus();
    await page.keyboard.press('Enter');

    const conflict = page.getByRole('alert').filter({
      hasText: 'Otra persona cambió el horario de la empresa mientras lo editabas',
    });
    await expect(conflict).toBeFocused();
    await expect(conflict).toContainText('No guardamos nada');
    await expect(changes(page)).toHaveText([change('Lunes', '08:00 a 17:00', 'Cerrado')]);
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    await expect(save).toHaveAccessibleDescription('Carga la versión actual antes de guardar.');

    await page.keyboard.press('Tab');
    const reload = conflict.getByRole('button', { name: 'Cargar la versión actual' });
    await expect(reload).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(conflict).toHaveCount(0);
    await expect(
      page.getByRole('heading', { name: 'Horario base de la empresa', exact: true }),
    ).toBeFocused();
    await expect(monday).not.toBeChecked();
    await expect(panel.getByTestId('bh-open-tuesday')).not.toBeChecked();
    await expect(changes(page)).toHaveText([change('Lunes', '08:00 a 17:00', 'Cerrado')]);

    await save.focus();
    await page.keyboard.press('Enter');
    await expect(summary(page)).toHaveCount(0);
    expect(writes).toHaveLength(2);
    expect(writes[1]!.body.expectedBusinessHours).toEqual(
      COMPANY_HOURS.map((day) =>
        day.weekday === 'TUESDAY' ? { ...day, isOpen: false, opensAt: null, closesAt: null } : day,
      ),
    );
  });

  test('Sede heredada sin horario de la empresa: avisa y no deja editar', async ({ page }) => {
    const bare = { id: 'site-1', name: 'Sede centro', isActive: true };
    await setup(page, {
      // Sin acceso a las sedes, el detalle llega sin el horario ya resuelto.
      permissions: ALL_PERMISSIONS.filter((key) => key !== 'organization.sites.read'),
      failing: ['/organization/business-hours/company'],
      override: (_method, path) => {
        if (path === '/organization/business-hours/sites') {
          return {
            body: { data: [bare], meta: { page: 1, limit: 100, total: 1, totalPages: 1 } },
          };
        }
        return path === '/organization/business-hours/sites/site-1'
          ? { body: { data: { ...bare, businessHoursMode: 'BASE', businessHours: [] } } }
          : undefined;
      },
    });
    await page.goto('/dashboard/settings/calendar');
    const panel = page.getByTestId('calendar-step-2');

    await expect(
      panel.getByText('No pudimos cargar el horario base que hereda esta sede.'),
    ).toBeVisible();
    await expect(panel.getByTestId('bh-open-monday')).toHaveCount(0);
    await expect(button(page, 'Guardar horario de la sede')).toHaveCount(0);
  });

  test('Verificación en dos pasos: resumen y efecto en los dos sentidos, y guardado', async ({
    page,
  }) => {
    let features: Record<string, unknown> = TENANT_SETTINGS.features;
    const { writes } = await setup(page, {
      override: (method, path, body) => {
        if (path !== '/tenants/me/settings') return undefined;
        if (method === 'PATCH') features = { ...features, ...(body.features as object) };
        return { body: { data: { ...TENANT_SETTINGS, features } } };
      },
    });
    await page.goto('/dashboard/settings/access#politicas-de-autenticacion');
    const toggle = page.getByRole('checkbox', {
      name: 'Activar verificación en dos pasos obligatoria',
    });
    const save = button(page, 'Guardar política');
    await expect(toggle).toBeChecked();
    await expect(save).toHaveAccessibleDescription('No hay cambios por guardar');

    await toggle.click();
    await expect(changes(page)).toHaveText([
      change('Verificación en dos pasos', 'Obligatoria', 'Opcional'),
    ]);
    await expect(summary(page)).toContainText('Quien ya la configuró la seguirá usando');
    await save.click();
    await expect(summary(page)).toHaveCount(0);
    await expect(save).toBeFocused();

    await toggle.click();
    await expect(changes(page)).toHaveText([
      change('Verificación en dos pasos', 'Opcional', 'Obligatoria'),
    ]);
    await expect(summary(page)).toContainText(
      'Las sesiones abiertas sin ella se cerrarán en unos minutos',
    );
    expect(writes.map((write) => write.body)).toEqual([{ features: { mfa_required_all: false } }]);
  });

  test('Marca: subir o eliminar una imagen conserva lo pendiente y no pide salir', async ({
    page,
  }) => {
    let profile: Record<string, unknown> = { ...PROFILE };
    const { writes } = await setup(page, {
      override: (method, path, body) => {
        if (path === '/tenants/me/branding/assets') {
          profile = { ...profile, sealLightUrl: '/sello.png', sealLightAssetId: 'asset-1' };
          return { status: 201, body: { data: { id: 'asset-1', publicUrl: '/sello.png' } } };
        }
        if (path === '/tenants/me/branding') {
          profile = { ...profile, ...body };
          return { body: { data: profile } };
        }
        return path === '/tenants/me' && method === 'GET' ? { body: { data: profile } } : undefined;
      },
    });
    await page.goto('/dashboard/settings/branding');
    await page.getByRole('button', { name: /Nombres e identidad/ }).click();
    const name = page.getByLabel('Nombre comercial', { exact: true });
    const save = button(page, 'Guardar marca');
    await expect(save).toHaveAccessibleDescription('No hay cambios por guardar');
    await name.press('Enter');

    await name.fill('Fibra Demo');
    const lightUrl = page.getByLabel('URL HTTPS para sello compacto · variante clara');
    const darkUrl = page.getByLabel('URL HTTPS para sello compacto · variante oscura');
    await lightUrl.fill('https://cdn.example.com/claro.png');
    await darkUrl.fill('https://cdn.example.com/oscuro.png');
    const pending = [
      change(
        'Sello compacto, variante oscura',
        'Sin definir',
        'https://cdn.example.com/oscuro.png',
      ),
      change('Nombre comercial', 'Sin definir', 'Fibra Demo'),
    ];
    await expect(changes(page)).toHaveCount(3);
    await expect(summary(page)).toContainText(
      'Se verá en el ingreso y en el portal. Facturas, documentos y correos no usan tu logo.',
    );

    await page.locator('#seal-light-file').setInputFiles({
      name: 'sello.png',
      mimeType: 'image/png',
      buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 128, height: 128 } }),
    });
    await expect(page.getByText('El activo se subió y asignó correctamente.').last()).toBeVisible();
    await expect(name).toHaveValue('Fibra Demo');
    await expect(lightUrl).toHaveValue('');
    await expect(darkUrl).toHaveValue('https://cdn.example.com/oscuro.png');
    await expect(changes(page)).toHaveText(pending);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    expect(writes).toEqual([]);

    // Eliminar la imagen también se guarda solo: lo demás sigue pendiente y nadie pregunta por salir.
    await lightUrl
      .locator('xpath=ancestor::div[.//button[contains(., "Eliminar imagen")]][1]')
      .getByRole('button', { name: 'Eliminar imagen' })
      .click();
    await expect(page.getByText(/Se eliminó la imagen de/).last()).toBeVisible();
    await expect(name).toHaveValue('Fibra Demo');
    await expect(darkUrl).toHaveValue('https://cdn.example.com/oscuro.png');
    await expect(changes(page)).toHaveText(pending);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    expect(writes).toEqual([
      {
        method: 'PATCH',
        path: '/tenants/me/branding',
        body: { sealLightUrl: null, sealLightAssetId: null },
      },
    ]);

    await name.press('Enter');
    await expect(summary(page)).toHaveCount(0);
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(writes.slice(1)).toEqual([
      {
        method: 'PATCH',
        path: '/tenants/me/branding',
        body: expect.objectContaining({
          brandingProductName: 'Fibra Demo',
          sealDarkUrl: 'https://cdn.example.com/oscuro.png',
        }),
      },
    ]);
    expect(writes[1]!.body).not.toHaveProperty('sealLightUrl');
  });

  test.describe('guarda de salida', () => {
    const leaveDialog = (page: Page) => page.getByRole('alertdialog');
    const leave = (page: Page) =>
      leaveDialog(page).getByRole('button', { name: 'Salir sin guardar' });
    const stay = (page: Page) => leaveDialog(page).getByRole('button', { name: 'Seguir editando' });

    async function expectHome(page: Page) {
      await expect(page).toHaveURL(/\/dashboard\/settings$/);
      await expect(page.getByRole('heading', { level: 1, name: 'Configuración' })).toBeVisible();
      await expect(leaveDialog(page)).toHaveCount(0);
    }

    /**
     * La guarda se retira con un `history.go(-1)` propio, posterior al aviso de guardado: un «atrás»
     * enviado en ese intervalo de milisegundos, que una persona no alcanza, se funde con él.
     */
    const guardRetired = (page: Page) =>
      page.waitForFunction(() => !window.history.state?.__iwanaLeaveGuard);

    /** Llega desde el inicio de Configuración, para que «atrás» tenga a dónde volver. */
    async function fromHome(page: Page, href: string, options: MockOptions = {}) {
      const mock = await setup(page, options);
      await openHome(page);
      await row(page, href).click();
      await expect(page).toHaveURL(new RegExp(`${href}$`));
      return mock;
    }

    test('«atrás» con cambios pregunta y confirmar cae en la página anterior', async ({ page }) => {
      await fromHome(page, '/dashboard/settings/billing');
      await page.getByLabel('Días de gracia tras vencimiento').fill('5');

      await page.goBack();
      await expect(leaveDialog(page)).toHaveCount(1);
      await leave(page).click();
      await expectHome(page);
    });

    test('un enlace del menú pregunta y confirmar lo sigue', async ({ page }) => {
      await fromHome(page, '/dashboard/settings/billing');
      const grace = page.getByLabel('Días de gracia tras vencimiento');
      await grace.fill('5');
      const home = page.getByRole('link', { name: 'Inicio', exact: true });

      await home.click();
      await stay(page).click();
      await expect(page).toHaveURL(/\/dashboard\/settings\/billing$/);
      await expect(grace).toHaveValue('5');

      await home.click();
      await leave(page).click();
      await expect(page).toHaveURL(/\/dashboard$/);
    });

    test('tras guardar, «atrás» funciona a la primera', async ({ page }) => {
      await fromHome(page, '/dashboard/settings/billing', {
        override: policyOverride(() => BILLING_POLICY),
      });
      await page.getByLabel('Días de gracia tras vencimiento').fill('5');
      await button(page, 'Guardar cambios').click();
      await expect(page.getByText('Cambios guardados')).toBeVisible();
      await guardRetired(page);

      await page.goBack();
      await expectHome(page);
    });

    const forms = {
      empresa: { panel: '#horario-base', save: 'Guardar horario base' },
      sede: {
        panel: '[data-testid="calendar-step-2"]',
        save: 'Guardar horario de la sede',
      },
    };

    async function dirtyBothHours(page: Page) {
      await fromHome(page, '/dashboard/settings/calendar', { override: hoursOverride() });
      for (const { panel } of Object.values(forms)) {
        await page.locator(panel).getByTestId('bh-open-monday').click();
      }
      await expect(summary(page)).toHaveCount(2);
    }

    for (const [saved, pending] of [
      ['empresa', 'sede'],
      ['sede', 'empresa'],
    ] as const) {
      test(`dos horarios con cambios: guardar ${saved} deja la guarda de ${pending}`, async ({
        page,
      }) => {
        await dirtyBothHours(page);
        await button(page, forms[saved].save).click();
        await expect(summary(page)).toHaveCount(1);
        await expect(leaveDialog(page)).toHaveCount(0);

        await page.goBack();
        await expect(leaveDialog(page)).toHaveCount(1);
        await stay(page).click();
        await expect(page).toHaveURL(/\/dashboard\/settings\/calendar$/);
        await expect(
          page.locator(forms[pending].panel).getByTestId('bh-open-monday'),
        ).not.toBeChecked();
        await expect(summary(page)).toHaveCount(1);

        await page.goBack();
        await leave(page).click();
        await expectHome(page);
      });
    }

    test('dos horarios con cambios: «atrás» pregunta una sola vez y cae atrás', async ({
      page,
    }) => {
      await dirtyBothHours(page);

      await page.goBack();
      await expect(leaveDialog(page)).toHaveCount(1);
      await leave(page).click();
      await expectHome(page);
    });

    test('dos horarios guardados: «atrás» funciona a la primera', async ({ page }) => {
      await dirtyBothHours(page);
      for (const [index, { save }] of Object.values(forms).entries()) {
        await button(page, save).click();
        await expect(summary(page)).toHaveCount(1 - index);
      }
      await guardRetired(page);

      await page.goBack();
      await expectHome(page);
    });

    test('Marca: tras subir una imagen con cambios, «atrás» pregunta y cae atrás', async ({
      page,
    }) => {
      await fromHome(page, '/dashboard/settings/branding', {
        override: (_method, path) =>
          path === '/tenants/me/branding/assets'
            ? { status: 201, body: { data: { id: 'asset-1', publicUrl: '/sello.png' } } }
            : undefined,
      });
      await page.getByRole('button', { name: /Nombres e identidad/ }).click();
      const name = page.getByLabel('Nombre comercial', { exact: true });
      await name.fill('Fibra Demo');
      await page.locator('#seal-light-file').setInputFiles({
        name: 'sello.png',
        mimeType: 'image/png',
        buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 128, height: 128 } }),
      });
      await expect(
        page.getByText('El activo se subió y asignó correctamente.').last(),
      ).toBeVisible();
      await expect(leaveDialog(page)).toHaveCount(0);
      await expect(name).toHaveValue('Fibra Demo');

      await page.goBack();
      await expect(leaveDialog(page)).toHaveCount(1);
      await leave(page).click();
      await expectHome(page);
    });
  });
});

test.describe('Centro de configuración · ancho de columna', () => {
  test('el alto publicado de la barra sigue al real cuando el resumen crece', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await setup(page);
    await page.goto('/dashboard/settings/branding');
    await page.getByRole('button', { name: /Nombres e identidad/ }).click();
    const bar = page.locator('[data-form-action-bar]');
    const difference = () =>
      bar.evaluate(
        (el) =>
          parseFloat(document.documentElement.style.getPropertyValue('--bar-h')) - el.offsetHeight,
      );

    for (const label of ['Nombre comercial', 'Nombre del portal', 'Título en navegador']) {
      await page.getByLabel(label, { exact: true }).fill('Fibra Demo');
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(bar).toHaveAttribute('data-stuck', 'true');
      await expect.poll(difference).toBe(0);
    }
  });

  test('Facturación conserva 768 px y Marca usa todo el ancho', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1000 });
    await setup(page);
    const column = page.locator('[data-settings-content]');
    await page.goto('/dashboard/settings/billing');
    await expect(page.getByLabel('Días de gracia tras vencimiento')).toBeVisible();
    expect((await column.boundingBox())!.width).toBe(768);
    const panel = (await page.locator('[data-form-action-bar]').boundingBox())!;
    expect(panel.width).toBeLessThanOrEqual(768);

    await page.goto('/dashboard/settings/branding');
    const bar = page.locator('[data-form-action-bar]');
    await expect(bar).toBeVisible();
    const wide = (await column.boundingBox())!.width;
    expect(wide).toBeGreaterThan(1000);
    expect((await bar.boundingBox())!.width).toBeGreaterThanOrEqual(wide - 1);
  });
});

test.describe('Centro de configuración · foco con el pie fijo', () => {
  /** Recorre con Tab hasta llegar al pie; devuelve lo visitado y lo que la barra tapa. */
  async function tabToSaveBar(page: Page) {
    const visited: string[] = [];
    const covered: string[] = [];
    for (let step = 0; step < 60; step += 1) {
      const focus = await page.evaluate(async () => {
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const active = document.activeElement as HTMLInputElement;
        const bar = document.querySelector('[data-form-action-bar]')!;
        if (bar.contains(active)) return null;
        // Casillas y archivos se ven por su etiqueta.
        const shown = active.matches('[type="checkbox"], [type="file"]')
          ? (active.labels?.[0] ?? active)
          : active;
        const box = shown.getBoundingClientRect();
        const cover = bar.getBoundingClientRect();
        const name =
          active.getAttribute('aria-label') ??
          active.labels?.[0]?.textContent ??
          active.textContent ??
          active.id;
        return {
          name: name.trim().slice(0, 60),
          covered:
            box.bottom > cover.top + 1 &&
            box.top < cover.bottom - 1 &&
            box.right > cover.left &&
            box.left < cover.right,
        };
      });
      if (!focus) return { visited, covered };
      visited.push(focus.name);
      if (focus.covered) covered.push(focus.name);
      await page.keyboard.press('Tab');
    }
    throw new Error('El recorrido no llegó al pie de guardado');
  }

  const forms = [
    {
      name: 'Facturación',
      path: '/dashboard/settings/billing',
      first: '#billing-period-timing',
      fields: 12,
      change: async (page: Page) => {
        await page.getByLabel('Días de gracia tras vencimiento').fill('5');
        await page.getByLabel('Prefijo de las facturas').fill('FE');
      },
    },
    {
      name: 'Marca',
      path: '/dashboard/settings/branding',
      first: 'main form summary',
      fields: 14,
      change: async (page: Page) => {
        await page.getByRole('button', { name: /Nombres e identidad/ }).click();
        await page.getByLabel('Nombre comercial', { exact: true }).fill('Fibra Demo');
        await page.getByLabel('Nombre del portal', { exact: true }).fill('Portal Demo');
      },
    },
  ];

  for (const form of forms) {
    for (const [width, height] of [
      [1280, 800],
      [390, 844],
    ] as const) {
      test(`${form.name} a ${width} px: el campo con foco no queda bajo el pie`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await setup(page);
        await page.goto(form.path);
        await form.change(page);
        await page.evaluate(() => window.scrollTo(0, 0));
        // Fijado: es cuando el pie puede tapar.
        await expect(page.locator('[data-form-action-bar]')).toHaveAttribute('data-stuck', 'true');
        await page.locator(form.first).first().focus();

        const { visited, covered } = await tabToSaveBar(page);
        expect(visited.length).toBeGreaterThanOrEqual(form.fields);
        expect(covered).toEqual([]);
      });
    }
  }
});

test.describe('Centro de configuración · anchos, temas y accesibilidad', () => {
  for (const width of [390, 768, 1440]) {
    for (const theme of ['light', 'dark'] as const) {
      test(`el inicio a ${width} px en ${theme}: sin desplazamiento horizontal y axe AA`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.addInitScript((selected) => {
          window.localStorage.setItem('iwana-theme', selected);
        }, theme);
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await setup(page, { pending: FOUR_PENDING });
        await openHome(page);
        await expect(pendingPanel(page)).toBeVisible();
        await expect(page.locator('html.dark')).toHaveCount(theme === 'dark' ? 1 : 0);

        expect(await hasNoHorizontalScroll(page)).toBe(true);
        const result = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(result.violations).toEqual([]);
      });
    }
  }

  test('a 390 px las áreas se pliegan, abren las pendientes y los objetivos miden 44 px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setup(page, { pending: [PRIORITIES.BRANDING_NOT_CUSTOMIZED!] });
    await openHome(page);

    const company = main(page).getByRole('button', { name: /^Empresa/ });
    await expect(company).toHaveAttribute('aria-expanded', 'true');
    await expect(company).toHaveAccessibleName(/1 pendiente$/);
    const network = main(page).getByRole('button', { name: 'Red', exact: true });
    await expect(network).toHaveAttribute('aria-expanded', 'false');
    await expect(row(page, '/dashboard/network/settings')).toBeHidden();
    await network.click();
    await expect(network).toHaveAttribute('aria-expanded', 'true');
    await expect(row(page, '/dashboard/network/settings')).toBeVisible();

    const targets = [
      search(page),
      company,
      network,
      row(page, '/dashboard/network/settings'),
      row(page, '/dashboard/settings/branding').last(),
      pendingPanel(page).getByRole('listitem').first(),
    ];
    for (const target of targets) {
      const box = await target.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  });
});

test.describe('Centro de configuración · selector y pestañas (CA-26 a CA-31)', () => {
  const GROUPS = [
    'Empresa',
    'Equipo y seguridad',
    'Clientes y ventas',
    'Atención',
    'Campo',
    'Facturación e impuestos',
    'Datos y cumplimiento',
  ];

  test('CA-28: de un grupo a otro sin pasar por la portada, con ratón y con teclado', async ({
    page,
  }) => {
    await setup(page);
    await page.goto('/dashboard/settings/billing');

    await groupSelector(page).click();
    await expect(groupList(page).getByRole('menuitem')).toHaveText(GROUPS);
    await expect(
      groupList(page).getByRole('menuitem', { name: 'Facturación e impuestos' }),
    ).toHaveAttribute('aria-current', 'true');
    await groupList(page).getByRole('menuitem', { name: 'Clientes y ventas' }).click();
    await expect(page).toHaveURL(/\/dashboard\/settings\/subscriber-tags$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Etiquetas de suscriptor' }),
    ).toBeFocused();

    await groupSelector(page).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await expect(groupList(page)).toHaveCount(0);
    await expect(groupSelector(page)).toBeFocused();

    await page.keyboard.press('ArrowDown');
    await expect(groupList(page).getByRole('menuitem', { name: 'Empresa' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/dashboard\/settings\/organization$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Datos de la empresa' }),
    ).toBeFocused();
    await expect(groupList(page)).toHaveCount(0);

    await groupTabs(page, 'Empresa').getByRole('link', { name: 'Marca', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'Marca' })).toBeFocused();
  });

  for (const width of [320, 390, 768, 1024, 1440]) {
    for (const theme of ['light', 'dark'] as const) {
      test(`CA-31: a ${width} px en ${theme}, todo dentro de la ventana y axe AA`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.addInitScript((selected) => {
          window.localStorage.setItem('iwana-theme', selected);
        }, theme);
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await setup(page);
        await page.goto('/dashboard/settings/rules?tab=tax-simulator');
        const tabs = groupTabs(page, 'Facturación e impuestos');
        const current = tabs.locator('[aria-current="page"]');
        await expect(current).toHaveAccessibleName('Simulador');
        await expect(page.locator('html.dark')).toHaveCount(theme === 'dark' ? 1 : 0);
        await page.waitForLoadState('networkidle');

        /** La pestaña actual cabe entera dentro de la fila que se desplaza. */
        const activeShown = () =>
          tabs.evaluate((list) => {
            const box = list.getBoundingClientRect();
            const item = list.querySelector('[aria-current="page"]')!.getBoundingClientRect();
            return item.left >= box.left - 1 && item.right <= box.right + 1;
          });
        await expect.poll(activeShown).toBe(true);
        expect(await hasNoHorizontalScroll(page)).toBe(true);
        await expect(sideMenu(page)).toHaveCount(0);

        // «atrás» solo cambia `aria-current`: la activa vuelve a quedar a la vista.
        await tabs.getByRole('link', { name: 'Política de facturación', exact: true }).click();
        await expect(current).toHaveAccessibleName('Política de facturación');
        await expect.poll(activeShown).toBe(true);
        await page.goBack();
        await expect(current).toHaveAccessibleName('Simulador');
        await expect.poll(activeShown).toBe(true);

        await groupSelector(page).focus();
        await page.keyboard.press('ArrowDown');
        const list = groupList(page);
        await expect(list.getByRole('menuitem').first()).toBeFocused();
        const box = (await list.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        expect(box.y + box.height).toBeLessThanOrEqual(800);
        if (width < 640) {
          // Ocupa el ancho de la columna.
          const column = (await page.locator('[data-settings-content]').boundingBox())!;
          expect(Math.abs(box.x - column.x)).toBeLessThanOrEqual(1);
          expect(Math.abs(box.width - column.width)).toBeLessThanOrEqual(1);
        }
        expect(await hasNoHorizontalScroll(page)).toBe(true);
        const result = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(result.violations).toEqual([]);

        // Foco visible en la lista, el botón, el retorno y las pestañas.
        const ringed = (target: Locator) => expect(target).not.toHaveCSS('box-shadow', 'none');
        await ringed(list.getByRole('menuitem').first());
        await page.keyboard.press('Escape');
        await expect(groupSelector(page)).toBeFocused();
        await ringed(groupSelector(page));
        await page.keyboard.press('Shift+Tab');
        await expect(backLink(page)).toBeFocused();
        await ringed(backLink(page));
        await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
        const firstTab = tabs.getByRole('link').first();
        await expect(firstTab).toBeFocused();
        await ringed(firstTab);
      });
    }
  }

  test.describe('con puntero grueso', () => {
    test.use({ hasTouch: true, isMobile: true });

    for (const width of [320, 390, 768]) {
      test(`CA-31: a ${width} px retorno, selector, grupos y pestañas miden 44 px`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 800 });
        await setup(page);
        await page.goto('/dashboard/settings/rules?tab=tax-simulator');
        const links = groupTabs(page, 'Facturación e impuestos').getByRole('link');
        await expect(links).toHaveCount(4);
        await groupSelector(page).tap();
        const items = groupList(page).getByRole('menuitem');
        await expect(items).toHaveCount(GROUPS.length);

        for (const target of [
          backLink(page),
          groupSelector(page),
          ...(await items.all()),
          ...(await links.all()),
        ]) {
          expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
      });
    }
  });
});
