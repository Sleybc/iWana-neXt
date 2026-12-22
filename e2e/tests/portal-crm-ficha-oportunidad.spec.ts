import { expect, test, type Locator, type Page } from '@playwright/test';
import { CRM_SUBSCRIBER_KEYS } from './helpers/crm-subscriber-permissions';
import { mockEffectivePermissions } from './helpers/effective-permissions';
import { seedPortalSession } from './helpers/portal-session';

/**
 * «Vista general» de la ficha de oportunidad (spec 2026-12-22, criterios 1, 2 y 11) con red
 * simulada y datos sintéticos.
 */

const TENANT_SLUG = 'isp-demo';
const EXPEDIENTE_ID = '33333333-3333-4333-8333-333333333333';
const USER_ID = 'user-ficha-e2e';
const EVIDENCE_DIR = process.env.E2E_FICHA_EVIDENCE_DIR;

interface Scenario {
  status: 'LISTO_PARA_INSTALACION' | 'INSTALACION_AGENDADA';
  withNotice?: boolean;
}

async function mockFicha(page: Page, { status, withNotice }: Scenario) {
  const token = `x.${Buffer.from(
    JSON.stringify({
      sub: USER_ID,
      role: 'ADMIN',
      tenantId: 'tenant-ficha-e2e',
      schemaName: 'tenant_ficha_e2e',
      type: 'tenant',
      exp: Math.floor(Date.now() / 1000) + 900,
    }),
  ).toString('base64url')}.sig`;

  const bootstrap = {
    expediente: {
      id: EXPEDIENTE_ID,
      status,
      previousStatus: null,
      statusChangedAt: '2026-08-01T15:00:00.000Z',
      createdAt: '2026-07-20T15:00:00.000Z',
      updatedAt: '2026-08-01T15:00:00.000Z',
      fullName: 'Cliente Sintético de Prueba',
      documentType: 'CC',
      personType: 'PERSONA_NATURAL',
      dataConsentRevoked: false,
      privacyRestricted: false,
      privacyMarks: [],
      anonymizedAt: null,
      anonymizedRequestId: null,
      hasLocation: true,
      source: 'Manual',
      acquisitionChannel: 'REFERRAL',
      interestedPlanId: null,
      additionalProductIds: [],
      additionalServiceIds: [],
    },
    completeness: {
      commercial: 90,
      legal: 80,
      technical: 90,
      operational: 40,
      overall: 86,
      sectionCompleteness: [
        'Identificación',
        'Dirección',
        'Contacto',
        'Viabilidad técnica',
        'Interés del cliente',
        'Cumplimiento legal',
        'Soportes documentales',
      ].map((label, index) => ({
        key: `section-${index}`,
        label,
        percentage: index < 5 ? 100 : 50,
        completedFields: 1,
        totalFields: 2,
        missingFields: [],
      })),
      installationReadiness: {
        status: 'READY_WITH_PENDING',
        canTransition: true,
        title: 'Puedes continuar a instalación con información pendiente',
        message: 'Completa los faltantes para evitar reprocesos.',
      },
      missingRequirements: [
        {
          sectionKey: 'identification',
          sectionLabel: 'Identificación',
          fieldKey: 'birthDate',
          fieldLabel: 'Fecha de nacimiento',
        },
        {
          sectionKey: 'contact',
          sectionLabel: 'Contacto',
          fieldKey: 'altContactName',
          fieldLabel: 'Nombre contacto alternativo',
        },
        {
          sectionKey: 'documentSupport',
          sectionLabel: 'Soportes documentales',
          fieldKey: 'idCopy',
          fieldLabel: 'Copia del documento de identidad',
        },
      ],
    },
    pipelineRecommendation: {
      currentStatus: status,
      suggestedStatus: null,
      recommendationReason: '',
      blockingRequirements: [],
      informationalRequirements: [],
    },
    operationalMetadata: {
      createdBy: { userId: USER_ID, name: 'Asesora de prueba' },
      lastEditedBy: { userId: USER_ID, name: 'Asesora de prueba' },
      lastActivityAt: '2026-08-01T15:00:00.000Z',
    },
    currentAttribution: {
      actorName: 'Asesora de prueba',
      actorRole: 'ADMIN',
      acquisitionChannel: 'REFERRAL',
    },
    responsibility: {
      currentResponsibleUserId: USER_ID,
      currentResponsible: { userId: USER_ID, name: 'Asesora de prueba', role: 'ADMIN' },
    },
    subscriberSummary: {
      id: 'sub-ficha-e2e',
      status: 'PROSPECT',
      fullName: 'Cliente Sintético de Prueba',
      activationRequirements: { fiscalMissing: ['VAT_RESPONSIBILITY'], contactMissing: false },
    },
    conversionFailure: null,
    canCloseByException: true,
    installationVisitNotice: withNotice
      ? { reason: 'La visita se canceló.', occurredAt: '2026-08-05T15:00:00.000Z' }
      : null,
  };

  const json = (body: unknown) => ({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/auth/me')) {
      return route.fulfill(
        json({
          data: {
            sub: USER_ID,
            role: 'ADMIN',
            tenantId: 'tenant-ficha-e2e',
            schemaName: 'tenant_ficha_e2e',
            type: 'tenant',
          },
        }),
      );
    }
    if (path.endsWith('/tenants/me')) {
      return route.fulfill(
        json({
          data: {
            id: 'tenant-ficha-e2e',
            name: 'Empresa de prueba',
            slug: TENANT_SLUG,
            showTenantName: true,
          },
        }),
      );
    }
    if (path.endsWith(`/crm/expedientes/${EXPEDIENTE_ID}/bootstrap`)) {
      return route.fulfill(json({ data: bootstrap }));
    }
    if (path.endsWith('/crm/subscribers/sub-ficha-e2e/360')) {
      return route.fulfill(
        json({
          data: {
            privacyDetailsRestricted: false,
            subscriber: { privacyRestricted: false, anonymizedAt: null },
            habeasData: [
              { purpose: 'TRATAMIENTO_CONTRACTUAL', granted: true, kind: 'AUTHORIZATION' },
            ],
          },
        }),
      );
    }
    if (path.endsWith('/wfm/agenda-settings')) {
      return route.fulfill(json({ timezone: 'America/Bogota' }));
    }
    if (path.endsWith('/wfm/visit-requests')) {
      return route.fulfill(json({ items: [] }));
    }
    if (path.endsWith('/wfm/events')) {
      return route.fulfill(
        json({
          data:
            status === 'INSTALACION_AGENDADA'
              ? [
                  {
                    id: 'event-ficha-e2e',
                    type: 'INSTALLATION',
                    status: 'SCHEDULED',
                    scheduledStartAt: '2026-08-10T14:30:00.000Z',
                    assignedUserId: 'tech-ficha-e2e',
                  },
                ]
              : [],
        }),
      );
    }
    if (path.endsWith('/wfm/eligible-assignees')) {
      return route.fulfill(
        json([{ id: 'tech-ficha-e2e', firstName: 'Técnico', lastName: 'Sintético' }]),
      );
    }
    return route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'E2E_UNMOCKED' }),
    });
  });

  await seedPortalSession(page, { token, tenantSlug: TENANT_SLUG });
  await mockEffectivePermissions(page, {
    userId: USER_ID,
    role: 'ADMIN',
    effectivePermissions: [
      ...CRM_SUBSCRIBER_KEYS.ADMIN,
      'privacy.read',
      'wfm.schedule.read',
      'wfm.schedule.manage',
      'wfm.dispatch.read',
      'wfm.planning.read',
    ],
  });
  await page.goto(`/dashboard/crm/expedientes/${EXPEDIENTE_ID}`);
  await expect(page.getByRole('heading', { name: 'Siguiente paso' })).toBeVisible();
}

/** La tarjeta de un `Panel`: h2 → contenedor del título → cabecera → tarjeta. */
function panel(page: Page, name: string): Locator {
  return page
    .getByRole('heading', { level: 2, name, exact: true })
    .locator('xpath=ancestor::div[3]');
}

async function box(locator: Locator) {
  const result = await locator.boundingBox();
  expect(result).not.toBeNull();
  return result!;
}

async function screenshot(page: Page, name: string, fullPage = false) {
  if (EVIDENCE_DIR) await page.screenshot({ path: `${EVIDENCE_DIR}/${name}.png`, fullPage });
}

const pendingRows = (page: Page) => panel(page, 'Pendientes').getByRole('listitem');

async function expectRouteOnOneLine(page: Page) {
  const steps = page.getByRole('list', { name: 'Etapas de la oportunidad' }).getByRole('listitem');
  await expect(steps).toHaveCount(7);
  const tops = await steps.evaluateAll((items) =>
    items.map((item) => Math.round(item.getBoundingClientRect().top)),
  );
  expect(new Set(tops).size).toBe(1);
}

test.describe('Ficha de oportunidad: «Vista general»', () => {
  for (const status of ['LISTO_PARA_INSTALACION', 'INSTALACION_AGENDADA'] as const) {
    test(`1440×900 en ${status}: todo el resumen cabe en la primera pantalla`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await mockFicha(page, { status });

      await expect(pendingRows(page).first()).toBeVisible();
      await expect(page.getByText('Tratamiento contractual: Autorización vigente')).toBeVisible();
      const rows = await pendingRows(page).count();
      // El caso más alto del criterio: cinco filas visibles.
      expect(rows).toBe(5);
      if (status === 'INSTALACION_AGENDADA') {
        await expect(
          page.getByText('Visita agendada para el 10 de agosto de 2026 a las 9:30 a. m.'),
        ).toBeVisible();
        await expect(page.getByText('Técnico: Técnico Sintético')).toBeVisible();
        await expect(page.getByRole('link', { name: 'Ver visita' })).toBeVisible();
      } else {
        await expect(page.getByRole('button', { name: 'Agendar ahora' })).toBeVisible();
      }

      await screenshot(page, `1440-${status}`);
      await expectRouteOnOneLine(page);
      const progress = await box(panel(page, 'Avance por sección'));
      const factsCard = page.getByRole('complementary', { name: 'Datos del caso' });
      const facts = await box(factsCard);
      // La columna derecha no esconde contenido tras un desplazamiento propio.
      expect(
        await factsCard.evaluate((element) => element.scrollHeight - element.clientHeight),
      ).toBeLessThanOrEqual(1);
      test.info().annotations.push({
        type: 'alto',
        description: `avance=${progress.y + progress.height} datos=${facts.y + facts.height}`,
      });
      console.log(
        `FICHA_ALTO ${status} avance=${Math.round(progress.y + progress.height)} datos=${Math.round(facts.y + facts.height)} filas=${rows}`,
      );
      expect(progress.y + progress.height).toBeLessThanOrEqual(900);
      expect(facts.y + facts.height).toBeLessThanOrEqual(900);
    });
  }

  test('1440×900 con un aviso: la acción principal y tres filas siguen visibles', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockFicha(page, { status: 'LISTO_PARA_INSTALACION', withNotice: true });

    await expect(page.getByText('La instalación quedó pendiente')).toBeVisible();
    await expect(pendingRows(page).nth(2)).toBeVisible();
    await screenshot(page, '1440-con-aviso');

    const action = await box(page.getByRole('button', { name: 'Agendar ahora' }));
    const third = await box(pendingRows(page).nth(2));
    console.log(
      `FICHA_ALTO aviso accion=${Math.round(action.y + action.height)} fila3=${Math.round(third.y + third.height)}`,
    );
    expect(action.y + action.height).toBeLessThanOrEqual(900);
    expect(third.y + third.height).toBeLessThanOrEqual(900);
  });

  test('390 px: respeta el orden y no desplaza en horizontal', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockFicha(page, { status: 'LISTO_PARA_INSTALACION', withNotice: true });
    await expect(pendingRows(page).first()).toBeVisible();
    await screenshot(page, '390-completa', true);

    const ordered = [
      page.getByRole('button', { name: 'Cambiar etapa' }),
      page.getByRole('list', { name: 'Etapas de la oportunidad' }),
      page.getByText('La instalación quedó pendiente'),
      page.getByRole('button', { name: /Datos del caso/u }),
      page.getByRole('tab', { name: 'Vista general' }),
      page.getByRole('heading', { name: 'Siguiente paso' }),
      page.getByRole('heading', { name: 'Pendientes' }),
      page.getByRole('heading', { name: 'Avance por sección' }),
    ];
    const tops: number[] = [];
    for (const item of ordered) tops.push((await box(item)).y);
    expect(tops).toEqual([...tops].sort((left, right) => left - right));

    // «Datos del caso» arranca plegado.
    await expect(page.getByRole('button', { name: /Datos del caso/u })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    const stage = await box(page.getByRole('button', { name: 'Cambiar etapa' }));
    expect(stage.width).toBeGreaterThan(300);
  });
});
