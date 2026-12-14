import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { seedPortalSession } from './helpers/portal-session';

const MOCK_TENANT_SLUG = 'isp-shell-demo';
const MOCK_TENANT_ID = 'tenant-shell-demo';
const MOCK_SCHEMA_NAME = 'tenant_shell_demo';

interface SettingsPriorityFixture {
  key:
    | 'MFA_POLICY_DISABLED'
    | 'MFA_ENROLLMENT_INCOMPLETE'
    | 'NO_ACTIVE_ORGANIZATION_SITE'
    | 'COMPANY_HOURS_NOT_CONFIGURED'
    | 'BRANDING_NOT_CUSTOMIZED';
  level: 'HIGH' | 'MEDIUM' | 'LOW';
  sectionKey: 'access' | 'organization' | 'calendar' | 'branding';
  targetPath: string;
  action: string;
}

const SETTINGS_PRIORITY_FIXTURES: SettingsPriorityFixture[] = [
  {
    key: 'MFA_POLICY_DISABLED',
    level: 'HIGH',
    sectionKey: 'access',
    targetPath: '/dashboard/settings/access#politicas-de-autenticacion',
    action: 'Configurar verificación',
  },
  {
    key: 'MFA_ENROLLMENT_INCOMPLETE',
    level: 'HIGH',
    sectionKey: 'access',
    targetPath: '/dashboard/settings/access#politicas-de-autenticacion',
    action: 'Revisar autenticación',
  },
  {
    key: 'NO_ACTIVE_ORGANIZATION_SITE',
    level: 'MEDIUM',
    sectionKey: 'organization',
    targetPath: '/dashboard/settings/organization#sedes',
    action: 'Revisar sedes',
  },
  {
    key: 'COMPANY_HOURS_NOT_CONFIGURED',
    level: 'MEDIUM',
    sectionKey: 'calendar',
    targetPath: '/dashboard/settings/calendar#horario-base',
    action: 'Configurar horario',
  },
  {
    key: 'BRANDING_NOT_CUSTOMIZED',
    level: 'LOW',
    sectionKey: 'branding',
    targetPath: '/dashboard/settings/branding',
    action: 'Revisar marca',
  },
];
const MOCK_USER_ID = 'user-admin-shell';
const MOCK_PUBLIC_BRANDING = {
  displayName: 'ISP Shell Demo',
  showTenantName: true,
  logoLightUrl: null,
  logoDarkUrl: null,
  sealLightUrl: null,
  sealDarkUrl: null,
  faviconLightUrl: null,
  faviconDarkUrl: null,
  loginBackgroundLightUrl: null,
  loginBackgroundDarkUrl: null,
};

function buildAccessToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: MOCK_USER_ID,
      email: 'hash-admin-shell',
      role: 'ADMIN',
      tenantId: MOCK_TENANT_ID,
      schemaName: MOCK_SCHEMA_NAME,
      jti: 'jti-admin-shell',
      type: 'tenant',
      exp: Math.floor(Date.now() / 1000) + 900,
    }),
  ).toString('base64url');

  return `eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.${payload}.fakesig`;
}

async function setAdminSession(page: Page) {
  await seedPortalSession(page, { token: buildAccessToken(), tenantSlug: MOCK_TENANT_SLUG });
}

async function setupSettingsShellMocks(
  page: Page,
  options: {
    priority?: SettingsPriorityFixture;
    effectivePermissions?: string[];
  } = {},
) {
  const requestLog = {
    legacyOperatingSiteRequests: 0,
  };

  const assertTenantHeader = async (
    route: Parameters<Page['route']>[1] extends infer T
      ? T extends (route: infer R, ...args: never[]) => unknown
        ? R
        : never
      : never,
  ) => {
    const headers = await route.request().allHeaders();
    expect(headers['x-tenant-slug']).toBe(MOCK_TENANT_SLUG);
  };

  await page.route('**/api/v1/auth/me', async (route) => {
    await assertTenantHeader(route);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          sub: MOCK_USER_ID,
          email: 'hash-admin-shell',
          role: 'ADMIN',
          tenantId: MOCK_TENANT_ID,
          schemaName: MOCK_SCHEMA_NAME,
          type: 'tenant',
          passwordResetRequired: false,
        },
      }),
    });
  });

  await page.route('**/api/v1/tenants/public-branding*', async (route) => {
    const slug = new URL(route.request().url()).searchParams.get('slug');

    await route.fulfill({
      status: slug === MOCK_TENANT_SLUG ? 200 : 404,
      contentType: 'application/json',
      body: JSON.stringify(
        slug === MOCK_TENANT_SLUG
          ? { data: MOCK_PUBLIC_BRANDING }
          : { code: 'TENANT_NOT_FOUND', message: 'Tenant no encontrado' },
      ),
    });
  });

  await page.route(`**/api/v1/users/${MOCK_USER_ID}`, async (route) => {
    await assertTenantHeader(route);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          id: MOCK_USER_ID,
          email: 'admin@isp-shell-demo.co',
          role: 'ADMIN',
          status: 'ACTIVE',
          tenantId: MOCK_TENANT_ID,
          mfaEnabled: true,
          mfaRequired: false,
          emailVerified: true,
          passwordResetRequired: false,
          lastLoginAt: null,
          createdAt: '2026-05-21T00:00:00.000Z',
          updatedAt: '2026-05-21T00:00:00.000Z',
          deletedAt: null,
          firstName: 'Sara',
          lastName: 'Shell',
          phone: null,
          jobTitle: 'Administración',
          documentType: null,
          documentNumber: null,
          avatarUrl: null,
        },
      }),
    });
  });

  await page.route('**/api/v1/access-control/me/effective-permissions', async (route) => {
    await assertTenantHeader(route);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          userId: MOCK_USER_ID,
          role: 'ADMIN',
          // ADR-120 ola 7 (D-9): Accesos y Marca se abren por clave, no por el rol ADMIN.
          effectivePermissions: options.effectivePermissions ?? [
            'settings.read',
            // ADR-120 ola 7: el hub solo pide la prioridad recomendada con esta clave.
            'settings.priority.read',
            'organization.sites.read',
            'access.permissions.read',
            'access.profiles.read',
            'tenant.read',
            'tenant.branding.manage',
          ],
          recoveryPermissions: [],
          profileSources: [],
        },
      }),
    });
  });

  await page.route('**/api/v1/tenants/me', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'E2E_UNMOCKED', message: route.request().url() }),
      });
      return;
    }

    await assertTenantHeader(route);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          id: MOCK_TENANT_ID,
          name: 'ISP Shell Demo',
          slug: MOCK_TENANT_SLUG,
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
          createdAt: '2026-05-21T00:00:00.000Z',
          logoLightUrl: null,
          logoLightAssetId: null,
          logoDarkUrl: null,
          logoDarkAssetId: null,
          sealLightUrl: null,
          sealLightAssetId: null,
          sealDarkUrl: null,
          sealDarkAssetId: null,
          faviconLightUrl: null,
          faviconLightAssetId: null,
          faviconDarkUrl: null,
          faviconDarkAssetId: null,
          loginBackgroundLightUrl: null,
          loginBackgroundLightAssetId: null,
          loginBackgroundDarkUrl: null,
          loginBackgroundDarkAssetId: null,
        },
      }),
    });
  });

  await page.route('**/api/v1/tenants/me/settings', async (route) => {
    await assertTenantHeader(route);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          timezone: 'America/Bogota',
          currency: 'COP',
          language: 'es-CO',
          country: 'CO',
          fiberInstallationThresholdMeters: 100,
          features: {
            billing: false,
            mfa_required_all: true,
          },
        },
      }),
    });
  });

  await page.route('**/api/v1/configuration/settings-sections', async (route) => {
    await assertTenantHeader(route);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            key: 'organization',
            label: 'Perfil empresarial y organización',
            description:
              'Concentra perfil empresarial, configuración operativa base, sedes y horario institucional del tenant.',
            ownerModule: 'MOD00 / Organización',
            status: 'AVAILABLE',
            route: '/dashboard/settings/organization',
            requiredPermissions: ['settings.read', 'organization.sites.read'],
          },
          {
            key: 'access',
            label: 'Usuarios y acceso',
            description: 'Consulta perfiles, permisos y gobierno básico de acceso tenant-aware.',
            ownerModule: 'MOD00 / Access control',
            status: 'AVAILABLE',
            route: '/dashboard/settings/access',
            requiredPermissions: ['settings.read', 'access.permissions.read'],
          },
          {
            key: 'calendar',
            label: 'Calendario operativo y jornadas',
            description: 'Horarios de empresa y eventualidades operativas.',
            ownerModule: 'MOD00 / Organización + MOD09 / WFM',
            status: 'AVAILABLE',
            route: '/dashboard/settings/calendar',
            requiredPermissions: ['settings.read'],
          },
          {
            key: 'rules',
            label: 'Reglas',
            description: 'Reemplazos, impuestos, aplicación y simulador.',
            ownerModule: 'MOD07 Taxation + MOD06 Commercial',
            status: 'AVAILABLE',
            route: '/dashboard/settings/rules',
            requiredPermissions: ['settings.read'],
          },
          {
            key: 'branding',
            label: 'Marca',
            description: 'Gestiona identidad visual y activos corporativos del tenant autenticado.',
            ownerModule: 'Tenant / Branding',
            status: 'AVAILABLE',
            route: '/dashboard/settings/branding',
            requiredPermissions: ['settings.read'],
          },
          {
            key: 'field_operations',
            label: 'Operación de campo',
            description: 'Expone la configuración WFM disponible desde el centro de settings.',
            ownerModule: 'MOD09 / WFM',
            status: 'AVAILABLE',
            route: '/dashboard/settings/field-operations',
            requiredPermissions: ['settings.read'],
          },
          {
            key: 'billing',
            label: 'Facturación',
            description:
              'Aquí podrás revisar y ajustar la configuración de facturación cuando esta capacidad esté disponible.',
            ownerModule: 'Billing futuro',
            status: 'COMING_SOON',
            route: null,
            requiredPermissions: ['settings.read'],
          },
        ],
      }),
    });
  });

  await page.route('**/api/v1/configuration/settings-priority', async (route) => {
    await assertTenantHeader(route);
    const priority = options.priority ?? SETTINGS_PRIORITY_FIXTURES[0];
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          state: 'ACTION_REQUIRED',
          item: {
            key: priority.key,
            level: priority.level,
            sectionKey: priority.sectionKey,
            targetPath: priority.targetPath,
          },
          evaluation: 'COMPLETE',
          unknownSources: [],
        },
      }),
    });
  });

  await page.route('**/api/v1/audit-logs**', async (route) => {
    await assertTenantHeader(route);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [] }),
    });
  });

  await page.route('**/api/v1/organization/sites**', async (route) => {
    await assertTenantHeader(route);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            id: 'site-1',
            name: 'Sede centro',
            code: 'CENTRO',
            capabilities: ['ADMIN_OFFICE'],
            isActive: true,
          },
        ],
      }),
    });
  });

  await page.route('**/api/v1/organization/sites/site-1', async (route) => {
    await assertTenantHeader(route);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          id: 'site-1',
          name: 'Sede centro',
          code: 'CENTRO',
          type: 'BRANCH',
          isActive: true,
          capabilities: ['ADMIN_OFFICE'],
          responsibilities: [],
          assignments: [],
          businessHours: [],
        },
      }),
    });
  });

  await page.route('**/api/v1/access-control/permissions', async (route) => {
    await assertTenantHeader(route);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          version: 'MOD00_ACCESS_V1',
          permissions: [],
          compatibilityMatrix: {
            ADMIN: ['settings.read'],
            NOC: ['settings.read'],
            SUPPORT: ['settings.read'],
            SALES: ['settings.read'],
            TECHNICIAN: ['settings.read'],
            ACCOUNTANT: ['settings.read'],
            HR: ['settings.read'],
            SUBSCRIBER: [],
            CONTRACTOR: ['settings.read'],
            PARTNER: [],
            AUDITOR: ['settings.read'],
            INVESTOR: [],
            SYSTEM_ADMIN: [],
            IWANA_SUPPORT: [],
          },
        },
      }),
    });
  });

  await page.route('**/api/v1/access-control/profiles', async (route) => {
    await assertTenantHeader(route);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [] }),
    });
  });

  await page.route('**/api/v1/users?*', async (route) => {
    await assertTenantHeader(route);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          data: [],
          meta: { nextCursor: null, total: 0 },
        },
      }),
    });
  });

  await page.route('**/api/v1/wfm/dispatch-sites**', async (route) => {
    await assertTenantHeader(route);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([]),
    });
  });

  await page.route('**/api/v1/wfm/operating-sites', async (route) => {
    requestLog.legacyOperatingSiteRequests += 1;
    await route.fulfill({
      status: 410,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Legacy operating-sites endpoint should not be called' }),
    });
  });

  await page.route('**/api/v1/wfm/business-hours/company**', async (route) => {
    await assertTenantHeader(route);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
  });

  await page.route('**/api/v1/wfm/holiday-blackouts**', async (route) => {
    await assertTenantHeader(route);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
  });

  return { requestLog };
}

test.describe('Portal settings federated shell', () => {
  test('ADMIN ve el shell federado, distingue estados reales y abre rutas disponibles', async ({
    page,
  }) => {
    const { requestLog } = await setupSettingsShellMocks(page);
    await setAdminSession(page);

    await page.goto('/dashboard/settings');
    await page.waitForLoadState('networkidle');

    await expect(page.getByRole('heading', { name: 'Configuración empresarial' })).toBeVisible();
    const shellPanel = () =>
      page
        .locator('[role="region"]')
        .filter({ has: page.getByRole('heading', { name: 'Secciones de configuración' }) });

    await expect(
      shellPanel().getByRole('heading', { name: 'Secciones de configuración' }),
    ).toBeVisible();
    await expect(shellPanel().getByRole('link', { name: /Organización/i })).toBeVisible();
    await expect(
      shellPanel().getByRole('link', { name: /Perfiles y autenticación/i }),
    ).toBeVisible();
    await expect(shellPanel().getByRole('link', { name: /Seguridad/i })).toHaveCount(0);
    await expect(shellPanel().getByRole('link', { name: /Marca/i })).toBeVisible();
    await expect(shellPanel().getByRole('link', { name: /Operación de campo/i })).toBeVisible();
    await expect(shellPanel().getByRole('link', { name: /Reglas\b/ })).toBeVisible();
    await expect(shellPanel().getByRole('link', { name: /Reglas\b/ })).toHaveAttribute(
      'href',
      '/dashboard/settings/rules',
    );
    await expect(shellPanel().getByText('Próximamente', { exact: true })).toBeVisible();
    await expect(shellPanel().getByText('Comercial', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Facturación', { exact: true })).toBeVisible();
    await expect(shellPanel().getByRole('link', { name: /Comercial/i })).toHaveCount(0);
    await expect(shellPanel().getByRole('link', { name: /Billing|Facturación/i })).toHaveCount(0);
    await expect(shellPanel().getByRole('button')).toHaveCount(0);

    await shellPanel()
      .getByRole('link', { name: /Organización/i })
      .click();
    await expect(page).toHaveURL(/\/dashboard\/settings\/organization$/);
    await expect(
      page.getByRole('heading', { name: 'Perfil empresarial y organización' }),
    ).toBeVisible();

    await page.goto('/dashboard/settings');
    await page.waitForLoadState('networkidle');
    await shellPanel()
      .getByRole('link', { name: /Perfiles y autenticación/i })
      .click();
    await expect(page).toHaveURL(/\/dashboard\/settings\/access$/);
    await expect(page.getByRole('heading', { name: /Perfiles de acceso/i })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Verificación en dos pasos global' }),
    ).toBeVisible();

    await page.goto('/dashboard/settings');
    await page.waitForLoadState('networkidle');
    await shellPanel()
      .getByRole('link', { name: /Operación de campo/i })
      .click();
    await expect(page).toHaveURL(/\/dashboard\/settings\/field-operations$/);
    await expect(page.getByRole('heading', { name: 'Operaciones de campo' })).toBeVisible();
    await expect(page.getByText('Excepciones por técnico')).toHaveCount(0);

    await page.goto('/dashboard/settings/security');
    await expect(page).toHaveURL(/\/dashboard\/settings\/access(#.*)?$/);
    await expect(
      page.getByRole('heading', { name: 'Verificación en dos pasos global' }),
    ).toBeVisible();

    await page.goto('/dashboard/settings');
    await page.waitForLoadState('networkidle');
    await shellPanel().getByRole('link', { name: /Marca/i }).click();
    await expect(page).toHaveURL(/\/dashboard\/settings\/branding$/);
    await expect(page.getByRole('heading', { name: 'Marca' })).toBeVisible();
    expect(requestLog.legacyOperatingSiteRequests).toBe(0);
  });

  for (const priority of SETTINGS_PRIORITY_FIXTURES) {
    test(`ADMIN abre la prioridad ${priority.key} desde el hub`, async ({ page }) => {
      await setupSettingsShellMocks(page, { priority });
      await setAdminSession(page);

      await page.goto('/dashboard/settings');
      await page.waitForLoadState('networkidle');

      const priorityLink = page.getByRole('link', { name: priority.action, exact: true });
      await expect(priorityLink).toHaveAttribute('href', priority.targetPath);
      await priorityLink.click();
      await expect(page).toHaveURL(
        new RegExp(`${priority.targetPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
      );
    });
  }

  test('oculta una prioridad cuyo destino no es operable para la sesión', async ({ page }) => {
    await setupSettingsShellMocks(page, {
      priority: SETTINGS_PRIORITY_FIXTURES[0],
      effectivePermissions: ['settings.read'],
    });
    await setAdminSession(page);

    await page.goto('/dashboard/settings');
    await page.waitForLoadState('networkidle');

    await expect(page.getByText('Secciones de configuración')).toBeVisible();
    await expect(page.getByText('Recomendado ahora')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Configurar verificación' })).toHaveCount(0);
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`hub de configuración cumple WCAG AA en modo ${theme}`, async ({ page }) => {
      await setupSettingsShellMocks(page);
      await setAdminSession(page);
      await page.addInitScript((selectedTheme) => {
        window.localStorage.setItem('iwana-theme', selectedTheme);
      }, theme);
      await page.emulateMedia({ colorScheme: theme });

      await page.goto('/dashboard/settings');
      await page.waitForLoadState('networkidle');
      await expect(page.getByRole('heading', { name: 'Secciones de configuración' })).toBeVisible();
      if (theme === 'dark') {
        await expect(page.locator('html.dark')).toBeAttached();
      } else {
        await expect(page.locator('html.dark')).toHaveCount(0);
      }

      const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();

      expect(result.violations).toEqual([]);
    });
  }
});
