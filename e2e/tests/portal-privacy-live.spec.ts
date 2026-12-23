import { createHmac, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { descriptionValue } from './helpers/description-item';
import { chooseSelectOption } from './helpers/select-option';
import { syntheticCcDocument } from './helpers/synthetic-document';

/** La etapa vigente es el paso actual del recorrido de la cabecera. */
function currentStatusValue(page: Page) {
  return page
    .getByRole('list', { name: 'Etapas de la oportunidad' })
    .locator('[aria-current="step"]');
}

const privacyFixtureTenant = process.env.E2E_PRIVACY_1B_TENANT_SLUG;
const privacyFixtureAdminEmail = process.env.E2E_PRIVACY_ADMIN_EMAIL;
const privacyFixtureAdminPassword = process.env.E2E_PRIVACY_ADMIN_PASSWORD;
const privacyFixtureSuffix = privacyFixtureTenant?.startsWith('e2e-privacy-1b-')
  ? privacyFixtureTenant.slice('e2e-privacy-1b-'.length)
  : null;
const privacyRunnerEmail = privacyFixtureSuffix
  ? `qa-privacy-runner-${privacyFixtureSuffix}@example.invalid`
  : null;
const privacyRunnerPassword =
  privacyFixtureTenant && privacyFixtureAdminPassword && privacyFixtureSuffix
    ? deriveFixturePassword(privacyFixtureAdminPassword, privacyFixtureTenant, 'runner')
    : null;
const usePrivacyFixture = Boolean(
  privacyFixtureTenant && privacyFixtureAdminEmail && privacyRunnerEmail && privacyRunnerPassword,
);
const tenantSlug = usePrivacyFixture ? privacyFixtureTenant : process.env.E2E_TENANT_SLUG;
const auditorEmail = usePrivacyFixture ? privacyRunnerEmail : process.env.E2E_AUDITOR_EMAIL;
const auditorPassword = usePrivacyFixture
  ? privacyRunnerPassword
  : process.env.E2E_AUDITOR_PASSWORD;
const configuredPlanId = process.env.E2E_PRIVACY_PLAN_ID;
const missingLiveEnvironment = [
  !tenantSlug?.trim() ? 'E2E_TENANT_SLUG' : null,
  !auditorEmail?.trim() ? 'E2E_AUDITOR_EMAIL' : null,
  !auditorPassword?.trim() ? 'E2E_AUDITOR_PASSWORD' : null,
].filter((name): name is string => name !== null);

function requireFixture(value: string | undefined, name: string): string {
  if (!value) throw new Error(`Falta configurar ${name} en .env.development.local.`);
  return value;
}

function deriveFixturePassword(masterPassword: string, slug: string, purpose: string): string {
  const digest = createHmac('sha256', masterPassword)
    .update(`privacy-fase-1b:${purpose}:${slug}`)
    .digest('hex');
  return `Qa9-${digest}!zA`;
}

function tenantHeaders(): Record<string, string> {
  return {
    'X-Tenant-Slug': requireFixture(tenantSlug, 'E2E_TENANT_SLUG'),
    'X-Requested-With': 'XMLHttpRequest',
  };
}

async function apiJson<T>(
  page: Page,
  path: string,
  method: 'GET' | 'POST' | 'PATCH',
  data?: unknown,
): Promise<T> {
  const response = await page.request.fetch(path, {
    method,
    headers: tenantHeaders(),
    ...(data !== undefined ? { data } : {}),
  });
  const body = (await response.json().catch(() => ({}))) as {
    data?: T;
    code?: string;
  };
  expect(response.ok(), `API ${method} ${path}: ${response.status()} ${body.code ?? ''}`).toBe(
    true,
  );
  return body.data as T;
}

async function authenticatePortal(page: Page): Promise<void> {
  await page.goto('/auth/login');
  await page.getByLabel('Empresa').fill(requireFixture(tenantSlug, 'E2E_TENANT_SLUG'));
  await page
    .getByLabel('Correo electrónico')
    .fill(requireFixture(auditorEmail, 'E2E_AUDITOR_EMAIL'));
  await page
    .locator('input[autocomplete="current-password"]')
    .fill(requireFixture(auditorPassword, 'E2E_AUDITOR_PASSWORD'));
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function resolvePlan(page: Page): Promise<{ id: string; name: string }> {
  const catalog = await apiJson<{
    data: Array<{ id: string; name: string }>;
  }>(page, '/api/v1/commercial/catalog?type=PLAN&isActive=true&limit=100', 'GET');
  const plan = catalog.data.find((item) => item.id === configuredPlanId) ?? catalog.data[0] ?? null;
  if (!plan) {
    throw new Error('El catálogo del tenant sintético no tiene planes activos para el E2E.');
  }
  return plan;
}

async function createExpedienteFixture(
  page: Page,
  planId: string,
): Promise<{ id: string; suffix: string; planId: string }> {
  const suffix = randomUUID().slice(0, 8);
  const name = `Expediente Sintético E2E ${suffix}`;
  const email = `privacy-expediente-${suffix}@example.invalid`;
  const newExpediente = await apiJson<{ id: string }>(page, '/api/v1/crm/expedientes', 'POST', {
    fullName: name,
    acquisitionChannel: 'WEB',
    customerSegment: 'RESIDENTIAL',
    sourceDetail: `Fixture E2E ${suffix}`,
  });

  const updateSection = (section: string, data: Record<string, unknown>) =>
    apiJson(page, `/api/v1/crm/expedientes/${newExpediente.id}/sections/${section}`, 'PATCH', {
      data,
    });

  await updateSection('identification', {
    personType: 'PERSONA_NATURAL',
    documentType: 'CC',
    documentNumber: syntheticCcDocument(),
    firstName: 'Prueba',
    lastName: suffix,
  });
  await updateSection('contact', {
    phonePrimary: '+570000000000',
    emailPrimary: email,
    altContactName: 'Contacto sintético',
    altContactPhone: '+570000000001',
  });
  await updateSection('location', {
    address: 'Carrera de prueba 999',
    municipality: 'Bogotá',
    department: 'Cundinamarca',
    postalCode: '110111',
    stratum: 3,
    neighborhood: 'Sector de pruebas',
    latitude: 4.711,
    longitude: -74.072,
  });
  await updateSection('commercial_interest', {
    acquisitionChannel: 'WEB',
    sourceDetail: `Fixture E2E ${suffix}`,
    interestedPlanId: planId,
  });
  await updateSection('technical_feasibility', {
    feasibility: 'VIABLE',
    candidateTechnologies: ['FIBER'],
    availableTechnology: 'FIBER',
    technicalConfidence: 'HIGH',
    evaluationSource: 'TECHNICAL_SITE_VISIT',
  });
  await updateSection('legal_consent', {
    identityVerified: 'VERIFIED',
    legalComplianceStatus: 'APPROVED',
  });

  return { id: newExpediente.id, suffix, email, planId, subscriberName: `Prueba ${suffix}` };
}

// Desde 7bebb5eb la búsqueda excluye a los prospectos: el suscriptor que crea
// la conversión se lee del bootstrap del expediente.
async function searchConvertedSubscriber(page: Page, expedienteId: string): Promise<string | null> {
  const response = await page.request.get(`/api/v1/crm/expedientes/${expedienteId}/bootstrap`, {
    headers: tenantHeaders(),
  });
  if (!response.ok()) return null;
  const body = (await response.json()) as {
    data?: { subscriberSummary: { id: string } | null };
  };
  return body.data?.subscriberSummary?.id ?? null;
}

async function createConvertedSubscriberFixture(page: Page): Promise<{
  subscriberId: string;
  contractId: string;
  partyId: string;
  subscriberName: string;
}> {
  const plan = await resolvePlan(page);
  const expediente = await createExpedienteFixture(page, plan.id);
  await page.goto(`/dashboard/crm/expedientes/${expediente.id}`);
  await page.getByRole('button', { name: 'Ver autorizaciones' }).click();
  const authorizationsPanel = page.getByRole('dialog', { name: 'Autorizaciones' });
  await expect(authorizationsPanel).toBeVisible();

  // El texto vigente se revisa al registrar: vive en el diálogo de registro.
  await authorizationsPanel.getByRole('button', { name: 'Registrar autorización' }).click();
  await expect(page.getByText('Texto vigente · versión', { exact: false })).toBeVisible();
  const authorizationForm = page.getByRole('region', { name: 'Registrar una autorización' });
  const channel = authorizationForm.getByLabel(
    'Medio por el que la persona otorgó la autorización',
  );
  await expect(channel).toContainText('Selecciona un medio');
  await channel.click();
  await page.getByRole('option', { name: 'Teléfono' }).click();
  // Desde 5b072e81 el botón de registrar vive en el pie del diálogo, fuera de la región del formulario.
  await page
    .getByRole('dialog', { name: 'Registrar autorización' })
    .getByRole('button', { name: 'Registrar autorización' })
    .click();
  // La lista une fecha y medio en una línea («… · Medio: Teléfono») desde 1e16ac4d.
  await expect(page.getByText(/Medio: Teléfono$/u)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(authorizationsPanel).toHaveCount(0);

  for (const label of [
    'Precalificado',
    'Validando cobertura',
    'En cotización',
    'Listo para instalación',
  ]) {
    await page.getByRole('button', { name: 'Cambiar etapa' }).click();
    await page.getByLabel('Nueva etapa').click();
    await page.getByRole('option', { name: label }).click();
    await page.getByRole('button', { name: 'Aplicar cambio' }).click();
    await expect(currentStatusValue(page)).toContainText(label);
  }

  await expect
    .poll(() => searchConvertedSubscriber(page, expediente.id), { timeout: 20_000 })
    .not.toBeNull();
  const subscriberId = await searchConvertedSubscriber(page, expediente.id);
  expect(subscriberId).toBeTruthy();

  const convertedProfile = await apiJson<{
    subscriber: { partyId: string | null };
    habeasData: Array<{ channel: string }>;
  }>(page, `/api/v1/crm/subscribers/${subscriberId}/360`, 'GET');
  if (!convertedProfile.subscriber.partyId) {
    throw new Error('La API real no devolvió el vínculo sintético del titular.');
  }
  expect(
    convertedProfile.habeasData.some((authorization) => authorization.channel === 'TELEFONO'),
  ).toBe(true);

  // El alta del contrato exige los datos fiscales mínimos de persona natural.
  await apiJson(page, `/api/v1/crm/subscribers/${subscriberId}`, 'PATCH', {
    vatResponsibility: 'NO_RESPONSABLE',
    rutResponsibilities: ['R-99-PN'],
  });

  // El alta exige la tarifa vigente del segmento como `expectedMonthlyPrice`.
  const planPrice = await apiJson<{ basePrice: string | number }>(
    page,
    `/api/v1/commercial/catalog/${expediente.planId}/price?segment=RESIDENTIAL`,
    'GET',
  );
  const contract = await apiJson<{ id: string }>(
    page,
    `/api/v1/crm/subscribers/${subscriberId}/contracts`,
    'POST',
    {
      subscriberId,
      planId: expediente.planId,
      expectedMonthlyPrice: Number(planPrice.basePrice),
      alias: 'Servicio E2E',
      serviceUsage: 'RESIDENTIAL',
      installationStratum: 3,
      installationAddress: 'Carrera de prueba 999',
      installationCity: 'Bogotá',
      installationDepartment: 'Cundinamarca',
      installationPostalCode: '110111',
    },
  );
  const billingCyclesResponse = await page.request.get('/api/v1/crm/billing-cycles', {
    headers: tenantHeaders(),
  });
  expect(
    billingCyclesResponse.ok(),
    `API GET /api/v1/crm/billing-cycles: ${billingCyclesResponse.status()}`,
  ).toBe(true);
  const billingCycles = (await billingCyclesResponse.json()) as Array<{
    active: boolean;
    cycleDay: number;
  }>;
  const activeCycle = billingCycles.find(
    (cycle) => cycle.active && Number.isInteger(cycle.cycleDay),
  );
  if (!activeCycle) {
    throw new Error('El catálogo no contiene un ciclo de facturación activo para el fixture.');
  }
  await apiJson(page, `/api/v1/crm/contracts/${contract.id}/activate`, 'POST', {
    billingCycleDay: activeCycle.cycleDay,
  });

  return {
    subscriberId: subscriberId!,
    contractId: contract.id,
    partyId: convertedProfile.subscriber.partyId,
    subscriberName: expediente.subscriberName,
  };
}

test.describe('Privacidad contra API real y tenant sintético', () => {
  test.skip(
    missingLiveEnvironment.length > 0,
    `Entorno E2E real omitido; faltan variables: ${missingLiveEnvironment.join(', ')}.`,
  );

  test.setTimeout(90_000);

  test('radica, verifica identidad, completa y resuelve una consulta', async ({ page }) => {
    await authenticatePortal(page);
    await page.goto('/dashboard/privacy');

    await expect(page.getByRole('heading', { name: 'Privacidad', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Radicar solicitud' }).click();
    await page.getByLabel('Nombre completo').fill('Solicitante Sintético E2E');
    await page.getByLabel('Número de documento').fill('QA-CONSULTA-E2E');
    await page
      .getByLabel('Correo o dirección para responder')
      .fill('privacy-request@example.invalid');
    // `Select` del DS (v2.37 §3.2): sin `value` expuesto; la opción vacía se llama «Verificar después».
    await expect(page.getByRole('combobox', { name: /^Método$/u })).toContainText(
      'Verificar después',
    );
    await page.getByRole('button', { name: 'Registrar solicitud' }).click();

    await expect(page.getByRole('heading', { name: 'Identidad de quien solicita' })).toBeVisible();
    await expect(page.getByText('Pendiente de verificación')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ver evidencia' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Verificar identidad' }).click();
    await chooseSelectOption(
      page,
      page,
      /^Método de verificación$/u,
      'Validación presencial del documento',
    );
    await page.getByRole('button', { name: 'Confirmar' }).click();
    // `DescriptionItem` (§3.14): «Verificada el» es un `dt` sin los dos puntos y la fecha va en su `dd`.
    const identity = page.getByRole('region', { name: 'Identidad de quien solicita' });
    await expect(descriptionValue(identity, 'Verificada el')).toBeVisible();
    await expect(descriptionValue(identity, 'Verificada el')).toHaveText(/\S/u);

    await page.getByRole('button', { name: 'Registrar información recibida' }).click();
    await expect(page.getByRole('region', { name: 'Datos del cambio' })).toBeVisible();
    await page.getByRole('button', { name: 'Confirmar' }).click();
    // «Estado» sigue en el resumen (solo se quitó el «:»): `dt` «Estado» y su `dd`, no una frase suelta.
    const summary = page.getByRole('region', { name: 'Resumen de la solicitud' });
    await expect(descriptionValue(summary, 'Estado')).toHaveText('En trámite');
    await page.getByRole('button', { name: 'Responder y cerrar' }).click();
    await expect(page.getByRole('region', { name: 'Datos del cambio' })).toBeVisible();
    await page.getByRole('textbox', { name: 'Respuesta' }).fill('Respuesta sintética registrada.');
    await expect(page.getByRole('button', { name: 'Confirmar' })).toBeEnabled();
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await expect(descriptionValue(summary, 'Estado')).toHaveText('Respondida');
  });

  test('captura la autorización en el expediente, convierte y muestra el medio en la ficha 360°', async ({
    page,
  }) => {
    await authenticatePortal(page);
    const fixture = await createConvertedSubscriberFixture(page);
    await page.goto(`/dashboard/crm/subscribers/${fixture.subscriberId}`);
    await expect(page.getByRole('heading', { name: fixture.subscriberName })).toBeVisible();
    await page.getByRole('tab', { name: 'Cumplimiento' }).click();
    await expect(page.getByText(fixture.partyId, { exact: false })).toHaveCount(0);
    await expect(page.getByText('Medio: Teléfono', { exact: false })).toBeVisible();
  });

  test('radica suplantación desde la ficha 360° y suspende el contrato impugnado', async ({
    page,
  }) => {
    await authenticatePortal(page);
    const fixture = await createConvertedSubscriberFixture(page);
    await page.goto(`/dashboard/crm/subscribers/${fixture.subscriberId}`);
    await expect(page.getByRole('heading', { name: fixture.subscriberName })).toBeVisible();
    await page.getByRole('tab', { name: 'Cumplimiento' }).click();
    await expect(page.getByText(fixture.partyId, { exact: false })).toHaveCount(0);
    const fileRequestButton = page.getByRole('button', { name: 'Radicar solicitud' });
    await expect(fileRequestButton).toBeVisible();
    await fileRequestButton.click();
    await chooseSelectOption(page, page, /^Tipo de solicitud$/u, 'Reporte de suplantación');
    await page
      .getByLabel('Confirmo que la solicitud corresponde a la persona de esta ficha.')
      .check();
    await chooseSelectOption(page, page, /^Método$/u, 'Validación presencial del documento');
    await page.getByLabel('Servicio E2E · Activo').check();
    await page.getByRole('button', { name: 'Registrar solicitud' }).click();

    await expect(
      page.getByText('1 contrato impugnado fue confirmado como suspendido.', { exact: false }),
    ).toBeVisible();
    await expect(page.getByText(fixture.contractId, { exact: false })).toHaveCount(0);
    const contract = await apiJson<{ status: string }>(
      page,
      `/api/v1/crm/contracts/${fixture.contractId}`,
      'GET',
    );
    expect(contract.status).toBe('SUSPENDED');
  });
});
