import AxeBuilder from '@axe-core/playwright';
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
/** Reloj de «Seguimiento» (mediodía en Bogotá), común a los datos y al navegador. */
const FOLLOW_UP_NOW = new Date('2026-08-12T17:00:00.000Z');

const PLAN = {
  id: 'plan-e2e',
  name: 'Hogar 200',
  technology: 'Fibra óptica',
  downloadSpeedMbps: 200,
  uploadSpeedMbps: 100,
  isActive: true,
};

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
      // En estas etapas el paso ya se cumplió: la oportunidad tiene plan.
      interestedPlanId: 'plan-e2e',
      feasibility: 'VIABLE',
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
        message:
          'Ya cumple para pasar a Listo para instalación. Completa los datos pendientes para evitar reprocesos en la instalación.',
        blockingRequirements: [],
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
    if (path.endsWith('/commercial/catalog/plan-e2e')) {
      return route.fulfill(json(PLAN));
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
  if (!EVIDENCE_DIR) return;
  // La barra superior es fija: en página completa se captura desde arriba.
  if (fullPage) await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${EVIDENCE_DIR}/${name}.png`, fullPage });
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

/**
 * Pestaña «Gestión» (spec 2026-12-23, criterios CA-01 a CA-11) con red simulada y datos
 * sintéticos. CA-08 es del motor de avance y se prueba en la API.
 */

type Fields = Record<string, unknown>;
type GestionCase = 'nueva' | 'pendientes' | 'completa' | 'juridica';

const EMPTY_RECORD: Fields = {
  id: EXPEDIENTE_ID,
  tenantId: 'tenant-ficha-e2e',
  status: 'NUEVO_POTENCIAL',
  previousStatus: null,
  statusChangedAt: '2026-08-01T15:00:00.000Z',
  createdAt: '2026-07-20T15:00:00.000Z',
  updatedAt: '2026-08-01T15:00:00.000Z',
  privacyRestricted: false,
  privacyMarks: [],
  anonymizedAt: null,
  anonymizedRequestId: null,
  dataConsentRevoked: false,
  subscriberSummary: null,
  source: 'Manual',
  acquisitionChannel: 'REFERRAL',
  additionalProductIds: [],
  additionalServiceIds: [],
  candidateTechnologies: [],
  fullName: 'Cliente Sintético',
  personType: 'PERSONA_NATURAL',
  firstName: 'Cliente',
  lastName: 'Sintético',
};

const CONTACT_DATA: Fields = {
  documentType: 'CC',
  documentNumber: '1000000001',
  phonePrimary: '3000000001',
  emailPrimary: 'cliente@example.test',
};

const COMPLETE_DATA: Fields = {
  ...CONTACT_DATA,
  identityVerified: 'VERIFIED',
  altContactName: 'Contacto de prueba',
  altContactPhone: '3000000002',
  address: 'Calle de prueba 1 # 2-3',
  neighborhood: 'Sector de prueba',
  municipality: 'EL_COLEGIO',
  department: 'CUNDINAMARCA',
  postalCode: '252601',
  stratum: 3,
  latitude: 4.58143,
  longitude: -74.447581,
  interestedPlanId: 'plan-e2e',
  customerSegment: 'RESIDENTIAL',
  feasibility: 'VIABLE',
  candidateTechnologies: ['FIBER', 'RADIO'],
  availableTechnology: 'FIBER',
  technicalConfidence: 'HIGH',
  evaluationSource: 'TECHNICAL_SITE_VISIT',
  technicalObservations: 'Cobertura confirmada en el punto de prueba.',
};

const CASES: Record<GestionCase, Fields> = {
  nueva: {},
  pendientes: {
    ...CONTACT_DATA,
    address: 'Calle de prueba 1 # 2-3',
    municipality: 'EL_COLEGIO',
    department: 'CUNDINAMARCA',
  },
  completa: COMPLETE_DATA,
  juridica: {
    ...COMPLETE_DATA,
    personType: 'PERSONA_JURIDICA',
    firstName: null,
    lastName: null,
    fullName: 'Empresa Sintética de Prueba SAS',
    companyName: 'Empresa Sintética de Prueba SAS',
    documentType: 'NIT',
    documentNumber: '900000001',
    primaryContactName: 'Contacto principal de prueba',
    primaryContactRole: 'Representante legal',
    customerSegment: 'PYME',
    stratum: null,
  },
};

/** [sección, rótulo, clave del faltante, campo de la ficha]. */
const REQUIRED: [string, string, string, string][] = [
  ['identification', 'Tipo de documento', 'documentType', 'documentType'],
  ['identification', 'Documento', 'documentNumberEncrypted', 'documentNumber'],
  ['identification', 'Identidad verificada', 'identityVerified', 'identityVerified'],
  ['address', 'Dirección principal', 'address', 'address'],
  ['address', 'Municipio', 'municipality', 'municipality'],
  ['address', 'Código postal', 'postalCode', 'postalCode'],
  ['address', 'Coordenadas', 'coordinates', 'latitude'],
  ['contact', 'Teléfono principal', 'phonePrimaryEncrypted', 'phonePrimary'],
  ['contact', 'Correo principal', 'emailPrimaryEncrypted', 'emailPrimary'],
  ['contact', 'Contacto alternativo', 'altContactName', 'altContactName'],
  ['technicalFeasibility', 'Resultado de viabilidad', 'feasibility', 'feasibility'],
  ['customerInterest', 'Plan de interés', 'interestedPlanId', 'interestedPlanId'],
];
const SECTION_LABELS: Record<string, string> = {
  identification: 'Identificación',
  address: 'Dirección',
  contact: 'Contacto',
  technicalFeasibility: 'Viabilidad técnica',
  customerInterest: 'Interés del cliente',
  legalCompliance: 'Autorizaciones',
  documentSupport: 'Soportes documentales',
};

/** Requisitos del paso (spec MOD05 2026-12-29, §2): [sección, clave, rótulo, cumplido]. */
const STEP_REQUIREMENTS: [string, string, string, (record: Fields) => unknown][] = [
  ['identification', 'personType', 'Tipo de persona', (r) => r.personType],
  ['identification', 'fullName', 'Nombre completo o razón social', (r) => r.fullName],
  ['identification', 'documentType', 'Tipo de documento', (r) => r.documentType],
  ['identification', 'documentNumberEncrypted', 'Documento', (r) => r.documentNumber],
  ['contact', 'phoneOrEmail', 'Teléfono o correo', (r) => r.phonePrimary || r.emailPrimary],
  ['address', 'address', 'Dirección principal', (r) => r.address],
  ['address', 'municipality', 'Municipio', (r) => r.municipality],
  [
    'address',
    'stratum',
    'Estrato',
    (r) =>
      r.stratum ||
      r.personType === 'PERSONA_JURIDICA' ||
      (r.customerSegment && r.customerSegment !== 'RESIDENTIAL'),
  ],
  ['customerInterest', 'interestedPlanId', 'Plan de interés', (r) => r.interestedPlanId],
  ['technicalFeasibility', 'feasibility', 'Resultado de viabilidad', (r) => r.feasibility],
];

interface GestionOptions {
  data?: GestionCase;
  overrides?: Fields;
  permissions?: readonly string[];
  theme?: 'light' | 'dark';
  /** Autorización de tratamiento vigente; por defecto la traen los casos completos. */
  consented?: boolean;
  /** «Avance por sección» con las siete secciones; por defecto llega vacío. */
  sections?: boolean;
  /** «Seguimiento»: líneas del historial y resumen de contactos. */
  events?: Fields[];
  contactSummary?: Fields | null;
}

const GESTION_PERMISSIONS = [...CRM_SUBSCRIBER_KEYS.ADMIN, 'privacy.read'];

async function mockGestion(page: Page, options: GestionOptions = {}) {
  const data = options.data ?? 'completa';
  const record: Fields = { ...EMPTY_RECORD, ...CASES[data], ...options.overrides };
  const complete = data === 'completa' || data === 'juridica';
  const state = {
    record,
    consented: options.consented ?? complete,
    stageChanges: [] as Fields[],
    patches: [] as { section: string; data: Fields }[],
    events: [...(options.events ?? [])],
    contactSummary:
      options.contactSummary === undefined
        ? ({ lastContact: null, nextContactAt: null } as Fields | null)
        : options.contactSummary,
    contacts: [] as Fields[],
    responsibility: [] as Fields[],
  };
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

  const missing = () => {
    const rows = REQUIRED.filter(([, , , field]) => !record[field]).map(
      ([sectionKey, fieldLabel, fieldKey]) => ({
        sectionKey,
        sectionLabel: SECTION_LABELS[sectionKey]!,
        fieldKey,
        fieldLabel,
      }),
    );
    if (!state.consented) {
      rows.push({
        sectionKey: 'legalCompliance',
        sectionLabel: SECTION_LABELS.legalCompliance!,
        fieldKey: 'dataTreatment',
        fieldLabel: 'Autorización de tratamiento de datos',
      });
    }
    if (!complete) {
      rows.push({
        sectionKey: 'documentSupport',
        sectionLabel: SECTION_LABELS.documentSupport!,
        fieldKey: 'identity_document',
        fieldLabel: 'Documento de identidad',
      });
    }
    return rows;
  };
  const stepBlockers = () => {
    const rows = STEP_REQUIREMENTS.filter(([, , , met]) => !met(record)).map(
      ([sectionKey, fieldKey, fieldLabel]) => ({
        sectionKey,
        sectionLabel: SECTION_LABELS[sectionKey]!,
        fieldKey,
        fieldLabel,
      }),
    );
    if (record.feasibility === 'NOT_VIABLE') {
      rows.push({
        sectionKey: 'technicalFeasibility',
        sectionLabel: SECTION_LABELS.technicalFeasibility!,
        fieldKey: 'feasibilityNotViable',
        fieldLabel: 'La viabilidad técnica es «No viable»',
      });
    }
    if (!state.consented) {
      rows.push({
        sectionKey: 'legalCompliance',
        sectionLabel: SECTION_LABELS.legalCompliance!,
        fieldKey: 'dataTreatment',
        fieldLabel: 'Autorización de tratamiento de datos',
      });
    }
    return rows;
  };
  const installationReadiness = () => {
    const blockingRequirements = stepBlockers();
    if (blockingRequirements.length > 0) {
      return {
        status: 'NOT_READY',
        canTransition: false,
        title: 'Faltan datos para pasar a Listo para instalación',
        message: `Para pasar a Listo para instalación falta: ${blockingRequirements
          .map((item) => item.fieldLabel)
          .join(', ')}.`,
        blockingRequirements,
      };
    }
    return {
      status: 'READY_WITH_PENDING',
      canTransition: true,
      title: 'Puedes continuar a instalación con información pendiente',
      message: [
        'Ya cumple para pasar a Listo para instalación.',
        ...(record.feasibility === 'VALIDATION_REQUIRED'
          ? ['La viabilidad está por validar en sitio.']
          : []),
      ].join(' '),
      blockingRequirements,
    };
  };
  const completeness = () => ({
    commercial: 60,
    legal: 50,
    technical: 40,
    operational: 30,
    overall: 55,
    sectionCompleteness: options.sections
      ? Object.entries(SECTION_LABELS).map(([key, label]) => ({
          key,
          label,
          percentage: missing().some((item) => item.sectionKey === key) ? 50 : 100,
          completedFields: 1,
          totalFields: 2,
          missingFields: [],
        }))
      : [],
    installationReadiness: installationReadiness(),
    missingRequirements: missing(),
  });
  const recommendation = () => ({
    currentStatus: record.status,
    suggestedStatus:
      record.status === 'EN_COTIZACION' && stepBlockers().length === 0
        ? 'LISTO_PARA_INSTALACION'
        : null,
    recommendationReason: '',
    blockingRequirements: missing().filter((item) =>
      ['phonePrimaryEncrypted', 'documentNumberEncrypted'].includes(item.fieldKey),
    ),
    informationalRequirements: [],
  });
  const person = { userId: USER_ID, name: 'Asesora de prueba' };
  const version = {
    id: 'version-e2e',
    fileName: 'documento-de-prueba.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 2048,
    uploadedAt: '2026-08-01T15:00:00.000Z',
    uploadedBy: 'Asesora de prueba',
    status: 'APPROVED',
    note: null,
    downloadUrl: null,
  };

  const json = (body: unknown, status = 200) => ({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

  await page.route('https://*.tile.openstreetmap.org/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>',
    }),
  );
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const base = `/crm/expedientes/${EXPEDIENTE_ID}`;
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
    if (path.endsWith(`${base}/bootstrap`)) {
      return route.fulfill(
        json({
          data: {
            expediente: {
              feasibility: null,
              ...record,
              hasLocation: Boolean(record.latitude),
            },
            completeness: completeness(),
            pipelineRecommendation: recommendation(),
            operationalMetadata: {
              createdBy: person,
              lastEditedBy: person,
              lastActivityAt: '2026-08-01T15:00:00.000Z',
            },
            currentAttribution: {
              actorName: person.name,
              actorRole: 'ADMIN',
              acquisitionChannel: 'REFERRAL',
              attributedAt: '2026-07-20T15:00:00.000Z',
            },
            responsibility: {
              currentResponsibleUserId: USER_ID,
              currentResponsible: { ...person, role: 'ADMIN' },
            },
            subscriberSummary: null,
            conversionFailure: null,
            canCloseByException: false,
            installationVisitNotice: null,
            contactSummary: state.contactSummary,
          },
        }),
      );
    }
    if (path.endsWith('/wfm/agenda-settings')) {
      return route.fulfill(json({ timezone: 'America/Bogota' }));
    }
    if (path.endsWith('/users/search')) {
      return route.fulfill(
        json({ data: [{ id: 'user-2', label: 'Asesor de relevo', sublabel: null }], total: 1 }),
      );
    }
    if (path.endsWith(`${base}/responsibility`) && request.method() !== 'GET') {
      state.responsibility.push(request.postDataJSON() as Fields);
      return route.fulfill(json({ data: {} }));
    }
    if (path.endsWith(`${base}/contact-attempts`) && request.method() === 'POST') {
      const sent = request.postDataJSON() as Fields;
      state.contacts.push(sent);
      const attemptedAt = FOLLOW_UP_NOW.toISOString();
      state.events.unshift({
        kind: 'contact',
        id: `contact-${state.contacts.length}`,
        attemptedAt,
        channel: sent.channel,
        result: sent.result,
        durationMinutes: sent.durationMinutes ?? null,
        notes: sent.notes ?? null,
        actor: person,
      });
      state.contactSummary = {
        lastContact: { attemptedAt, channel: sent.channel, result: sent.result },
        nextContactAt: (sent.nextContactAt as string | null | undefined) ?? null,
      };
      return route.fulfill(json({ data: {} }, 201));
    }
    if (path.endsWith(`${base}/status`) && request.method() === 'PATCH') {
      const sent = request.postDataJSON() as Fields;
      state.stageChanges.push(sent);
      record.status = sent.targetStatus;
      return route.fulfill(json({ data: record }));
    }
    const section = path.split(`${base}/sections/`)[1];
    if (section && request.method() === 'PATCH') {
      const sent = (request.postDataJSON() as { data: Fields }).data;
      state.patches.push({ section, data: sent });
      Object.assign(record, sent);
      return route.fulfill(json({ data: record }));
    }
    if (path.endsWith(`${base}/consents`)) {
      return route.fulfill(
        json({
          data: state.consented
            ? [
                {
                  id: 'consent-e2e',
                  consentType: 'DATA_TREATMENT',
                  status: 'ACCEPTED',
                  obtainedAt: '2026-08-01T15:00:00.000Z',
                },
              ]
            : [],
        }),
      );
    }
    if (path.endsWith(`${base}/document-supports`)) {
      const items = [
        {
          key: 'identity_document',
          label: 'Documento de identidad',
          hint: 'Copia legible del titular',
          versions: complete ? [version] : [],
        },
        {
          key: 'utility_bill',
          label: 'Recibo de servicios',
          hint: 'Del lugar de instalación',
          versions: data === 'pendientes' ? [{ ...version, status: 'UPLOADED' }] : [],
        },
      ];
      return route.fulfill(
        json({
          data: {
            personType: record.personType,
            items,
            summary: {
              requiredCount: 2,
              uploadedCount: 1,
              approvedCount: 1,
              blockStatus: 'EN_REVISION',
            },
          },
        }),
      );
    }
    if (path.startsWith(`/api/v1${base}/timeline`)) {
      const query = new URL(request.url()).searchParams;
      const filter = query.get('filter') ?? 'all';
      const current = Number(query.get('page') ?? 1);
      const limit = Number(query.get('limit') ?? 8);
      const kinds: Record<string, string[]> = {
        contact: ['contact'],
        pipeline: ['pipeline', 'visit'],
        asignaciones: ['responsibility', 'attribution', 'attribution_revoked'],
        system: ['system', 'consent'],
      };
      const events = state.events.filter(
        (event) => filter === 'all' || kinds[filter]?.includes(event.kind as string),
      );
      return route.fulfill(
        json({
          data: {
            events: events.slice((current - 1) * limit, current * limit),
            metadata: {
              createdBy: person,
              lastEditedBy: person,
              lastActivityAt: '2026-08-01T15:00:00.000Z',
            },
          },
          meta: {
            page: current,
            limit,
            total: events.length,
            totalPages: Math.ceil(events.length / limit),
            truncated: false,
            hasMore: current * limit < events.length,
          },
        }),
      );
    }
    if (path.endsWith(base)) {
      return route.fulfill(
        json({
          data: record,
          completeness: completeness(),
          pipelineRecommendation: recommendation(),
        }),
      );
    }
    if (path.endsWith('/commercial/catalog/plan-e2e')) {
      return route.fulfill(json(PLAN));
    }
    return route.fulfill(json({ code: 'E2E_UNMOCKED' }, 404));
  });

  if (options.theme) {
    await page.addInitScript(
      (theme) => window.localStorage.setItem('iwana-theme', theme),
      options.theme,
    );
  }
  await seedPortalSession(page, { token, tenantSlug: TENANT_SLUG });
  await mockEffectivePermissions(page, {
    userId: USER_ID,
    role: 'ADMIN',
    effectivePermissions: options.permissions ?? GESTION_PERMISSIONS,
  });
  await page.goto(`/dashboard/crm/expedientes/${EXPEDIENTE_ID}`);
  return state;
}

async function openGestion(page: Page, options: GestionOptions = {}) {
  const state = await mockGestion(page, options);
  await page.getByRole('tab', { name: 'Gestión' }).click();
  await expect(card(page, 'identification').getByRole('heading', { level: 2 })).toBeVisible();
  await expect(card(page, 'authorizations').getByRole('list')).toBeVisible();
  await expect(card(page, 'document_support').getByRole('list')).toBeVisible();
  return state;
}

const card = (page: Page, section: string) =>
  page.locator(`[data-expediente-section="${section}"]`);

const save = (page: Page, section: string) =>
  card(page, section).getByRole('button', { name: 'Guardar', exact: true }).click();

const horizontalOverflow = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement;
    const clipped = [
      ...document.querySelectorAll<HTMLElement>('[data-expediente-section] *'),
    ].filter((element) => {
      const style = getComputedStyle(element);
      return (
        style.overflowX === 'hidden' &&
        element.scrollWidth > element.clientWidth + 1 &&
        element.clientWidth > 1 &&
        !element.closest('.leaflet-container') &&
        // Recorte con puntos suspensivos y el texto completo accesible (nombre de archivo).
        !element.matches('.truncate[title]')
      );
    });
    return { page: root.scrollWidth - root.clientWidth, clipped: clipped.length };
  });

const SECTIONS = [
  'identification',
  'contact',
  'location',
  'commercial_interest',
  'technical_feasibility',
  'authorizations',
  'document_support',
];

test.describe('Ficha de oportunidad: «Gestión»', () => {
  for (const data of ['nueva', 'pendientes', 'completa', 'juridica'] as const) {
    test(`CA-01/CA-03: a 1440 las tres columnas arrancan alineadas (${data})`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openGestion(page, { data });
      if (data !== 'nueva') {
        await expect(card(page, 'location').getByRole('region')).toBeVisible({
          visible: data !== 'pendientes',
        });
      }

      // Las tres columnas: contenido, contenido y «Datos del caso».
      const columns = [
        card(page, 'identification'),
        card(page, 'contact'),
        page.getByRole('complementary', { name: 'Datos del caso' }),
      ];
      const tops = await Promise.all(
        columns.map(async (column) => Math.round((await box(column)).y)),
      );
      expect(new Set(tops).size).toBe(1);
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      console.log(`GESTION_ALTO ${data}=${height}`);
      expect(height).toBeLessThanOrEqual(1150);
      await screenshot(page, `gestion-1440-${data}`, true);

      // Al desplazar, «Datos del caso» no tapa las tarjetas de su columna.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const facts = await box(page.getByRole('complementary', { name: 'Datos del caso' }));
      const authorizations = await box(card(page, 'authorizations'));
      expect(facts.y + facts.height).toBeLessThanOrEqual(authorizations.y);
    });
  }

  for (const width of [1440, 1280, 1024, 768, 390]) {
    test(`CA-02: a ${width} px no hay desbordes ni contenido cortado`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openGestion(page, { data: 'pendientes' });

      expect(await horizontalOverflow(page)).toEqual({ page: 0, clipped: 0 });
      await screenshot(page, `gestion-${width}-pendientes`, true);
      if (width === 390) {
        const tops: number[] = [];
        for (const section of SECTIONS) tops.push((await box(card(page, section))).y);
        expect(tops).toEqual([...tops].sort((left, right) => left - right));
      }
    });
  }

  test('CA-04: identificación se guarda solo con el nombre y el documento', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const state = await openGestion(page, { data: 'nueva' });
    const identification = card(page, 'identification');

    await identification.getByRole('button', { name: 'Editar Identificación' }).click();
    await identification.getByLabel('Número de documento').fill('1000000001');
    await screenshot(page, 'gestion-1440-identificacion-edicion', true);
    await save(page, 'identification');

    await expect(identification.getByText('Guardado. Completa el resto')).toBeVisible();
    await expect(identification.getByText('1000000001')).toBeVisible();
    expect(state.patches).toEqual([
      {
        section: 'identification',
        // Solo lo cambiado, más el tipo de persona que la API exige.
        data: { personType: 'PERSONA_NATURAL', documentNumber: '1000000001' },
      },
    ]);
  });

  test('CA-05: una tarjeta a la vez y confirmación al salir con cambios', async ({ page }) => {
    await openGestion(page, { data: 'pendientes' });
    const contact = card(page, 'contact');
    await contact.getByRole('button', { name: 'Editar Contacto' }).click();

    await expect(page.getByRole('button', { name: 'Editar Identificación' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Editar Dirección' })).toBeDisabled();
    await contact.getByLabel('Correo principal').fill('otro@example.test');

    await page.getByRole('tab', { name: 'Seguimiento' }).click();
    const dialog = page.getByRole('alertdialog', { name: '¿Salir sin guardar?' });
    await dialog.getByRole('button', { name: 'Seguir editando' }).click();
    await expect(contact.getByLabel('Correo principal')).toHaveValue('otro@example.test');

    await page.getByRole('tab', { name: 'Seguimiento' }).click();
    await dialog.getByRole('button', { name: 'Salir sin guardar' }).click();
    await expect(page.getByRole('tab', { name: 'Seguimiento' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  test('CA-05: salir de la página con cambios también pide confirmar', async ({ page }) => {
    await openGestion(page, { data: 'pendientes' });
    const contact = card(page, 'contact');
    await contact.getByRole('button', { name: 'Editar Contacto' }).click();
    await contact.getByLabel('Correo principal').fill('otro@example.test');
    const url = page.url();

    await page.locator('a[href="/dashboard"]').first().click();
    const dialog = page.getByRole('alertdialog', { name: '¿Salir sin guardar?' });
    await dialog.getByRole('button', { name: 'Seguir editando' }).click();
    expect(page.url()).toBe(url);
    await expect(contact.getByLabel('Correo principal')).toHaveValue('otro@example.test');

    // Cerrar o recargar la pestaña: el navegador muestra su propio aviso.
    expect(
      await page.evaluate(
        () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
      ),
    ).toBe(true);

    await page.locator('a[href="/dashboard"]').first().click();
    await dialog.getByRole('button', { name: 'Salir sin guardar' }).click();
    await expect(page).toHaveURL(/\/dashboard$/u);
  });

  test('releer al volver a la ventana no pisa la edición ni el cambio de otra persona', async ({
    page,
  }) => {
    const state = await openGestion(page, { data: 'pendientes' });
    const contact = card(page, 'contact');
    await contact.getByRole('button', { name: 'Editar Contacto' }).click();
    await contact.getByLabel('Correo principal').fill('otro@example.test');

    state.record.phonePrimary = '3000000009';
    const reloaded = page.waitForResponse((response) =>
      /\/crm\/expedientes\/[^/]+\/bootstrap/u.test(response.url()),
    );
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await reloaded;

    await expect(contact.getByLabel('Correo principal')).toHaveValue('otro@example.test');
    await save(page, 'contact');
    // Solo viaja lo que se cambió: el teléfono nuevo de la otra persona se conserva.
    expect(state.patches).toEqual([
      { section: 'contact', data: { emailPrimary: 'otro@example.test' } },
    ]);
  });

  test('CA-06: «Viable» sin sustento marca cada campo y no llama a la API', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const state = await openGestion(page, { data: 'pendientes' });
    const feasibility = card(page, 'technical_feasibility');
    await feasibility.getByRole('button', { name: 'Registrar viabilidad' }).click();
    await feasibility.getByRole('combobox', { name: /Resultado/u }).click();
    await page.getByRole('option', { name: 'Viable', exact: true }).click();
    await save(page, 'technical_feasibility');

    await expect(feasibility.getByText('Marca al menos una opción.')).toBeVisible();
    await expect(feasibility.getByText('Selecciona una opción.')).toHaveCount(3);
    await expect(feasibility.getByText('Corrige los campos marcados')).toBeVisible();
    await expect(feasibility.getByRole('checkbox', { name: 'Fibra óptica' })).toBeFocused();
    expect(state.patches).toEqual([]);
    await screenshot(page, 'gestion-1440-viabilidad-errores', true);
  });

  test('CA-07: la autorización de datos decide el estado de «Autorizaciones»', async ({ page }) => {
    await openGestion(page, { data: 'pendientes' });
    const authorizations = card(page, 'authorizations');
    await expect(authorizations.getByText('Bloquea avanzar')).toBeVisible();
    await expect(
      authorizations.getByRole('button', { name: 'Registrar tratamiento de datos' }),
    ).toBeVisible();

    await openGestion(page, { data: 'completa' });
    await expect(authorizations.getByText('Bloquea avanzar')).toHaveCount(0);
    await expect(authorizations.getByText('Vigente', { exact: true })).toBeVisible();
  });

  test('CA-09: las coordenadas se guardan con la dirección en una sola llamada', async ({
    page,
  }) => {
    const state = await openGestion(page, { data: 'pendientes' });
    const address = card(page, 'location');
    await address.getByRole('button', { name: 'Editar Dirección' }).click();
    await address.getByLabel('Ubicación (latitud, longitud)').fill('4.581430, -74.447581');
    await save(page, 'location');

    await expect(address.getByRole('region', { name: 'Mapa de la ubicación' })).toBeVisible();
    expect(state.patches).toEqual([
      {
        section: 'location',
        data: expect.objectContaining({ latitude: '4.581430', longitude: '-74.447581' }),
      },
    ]);
  });

  test('CA-10: sin permiso de gestión no hay acciones y lo restringido no se muestra', async ({
    page,
  }) => {
    await openGestion(page, {
      data: 'completa',
      overrides: { phonePrimary: null, emailPrimary: null },
      permissions: GESTION_PERMISSIONS.filter(
        (key) =>
          !key.startsWith('crm.subscribers.contact.') &&
          !['crm.expedientes.manage', 'crm.expedientes.consents.manage'].includes(key),
      ),
    });

    await expect(
      page.getByRole('button', { name: /^(Editar|Agregar|Registrar|Subir|Aprobar)/u }),
    ).toHaveCount(0);
    await expect(card(page, 'contact').getByText('Restringido por tu rol').first()).toBeVisible();
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`CA-11: teclado, foco y axe sin violaciones graves (${theme})`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openGestion(page, { data: 'pendientes', theme });
      const audit = async (label: string) => {
        await page.evaluate(() =>
          Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))),
        );
        const result = await new AxeBuilder({ page })
          .include('main')
          .exclude('.leaflet-container')
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        const blocking = result.violations.filter(
          (v) => v.impact === 'serious' || v.impact === 'critical',
        );
        expect(
          blocking.map((v) => `${v.id}: ${v.nodes.map((node) => node.target).join(' ')}`),
          `axe ${label} (${theme})`,
        ).toEqual([]);
      };
      await audit('lectura');
      await screenshot(page, `gestion-1440-${theme}`, true);

      const edit = page.getByRole('button', { name: 'Editar Contacto' });
      await edit.focus();
      await page.keyboard.press('Enter');
      await expect(card(page, 'contact').getByLabel('Teléfono principal')).toBeFocused();
      await audit('edición');
      await page.keyboard.press('Escape');
      await expect(edit).toBeFocused();
    });
  }

  test('«Completar» en «Pendientes» lleva a la tarjeta y enfoca su título', async ({ page }) => {
    await mockGestion(page, { data: 'pendientes' });
    await page.getByRole('button', { name: 'Completar Viabilidad técnica' }).click();

    await expect(
      card(page, 'technical_feasibility').getByRole('heading', { level: 2 }),
    ).toBeFocused();
  });

  test('Vista general y Seguimiento comparten la rejilla con las pestañas a todo el ancho', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockGestion(page, { data: 'completa' });

    for (const [tab, name] of [
      ['Vista general', 'vista-general'],
      ['Seguimiento', 'seguimiento'],
    ] as const) {
      await page.getByRole('tab', { name: tab }).click();
      // Algo que solo existe con la pestaña lista (su código llega aparte).
      await expect(
        tab === 'Seguimiento'
          ? page.getByRole('toolbar', { name: 'Filtros del historial' })
          : page.getByRole('heading', { name: 'Siguiente paso' }),
      ).toBeVisible();
      const tabs = await box(page.getByRole('tablist'));
      const facts = await box(page.getByRole('complementary', { name: 'Datos del caso' }));
      expect(facts.y).toBeGreaterThanOrEqual(tabs.y + tabs.height);
      expect(await horizontalOverflow(page)).toEqual({ page: 0, clipped: 0 });
      await screenshot(page, `1440-${name}`, true);
    }
  });
});

/**
 * Requisitos para «Listo para instalación» (spec 2026-12-29, CA-1, CA-3 y CA-8) con red simulada.
 * El avance simulado es del 55 %: ningún porcentaje decide el paso.
 */

/** Solo lo que pide el §2; el resto de la ficha, vacío. */
const STEP_DATA: Fields = {
  documentType: 'CC',
  documentNumber: '1000000001',
  phonePrimary: '3000000001',
  address: 'Calle de prueba 1 # 2-3',
  municipality: 'EL_COLEGIO',
  stratum: 3,
  customerSegment: 'RESIDENTIAL',
  interestedPlanId: 'plan-e2e',
  feasibility: 'VIABLE',
};

const openStep = (page: Page, overrides: Fields) =>
  mockGestion(page, {
    data: 'nueva',
    consented: true,
    sections: true,
    overrides: { status: 'EN_COTIZACION', ...STEP_DATA, ...overrides },
  });

const nextStepCard = (page: Page) => panel(page, 'Siguiente paso');

test.describe('Ficha de oportunidad: requisitos para «Listo para instalación»', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('CA-1/CA-4: con lo exigido y avance bajo propone el paso, avisa y pasa', async ({
    page,
  }) => {
    const state = await openStep(page, { feasibility: 'VALIDATION_REQUIRED' });
    const step = nextStepCard(page);

    await expect(step.getByText('Ya cumple para pasar a Listo para instalación.')).toBeVisible();
    await expect(step.getByText('La viabilidad está por validar en sitio.')).toBeVisible();
    await expect(panel(page, 'Pendientes').getByText('Bloquea avanzar')).toHaveCount(0);
    expect(await seriousViolations(page)).toEqual([]);
    await screenshot(page, 'b-cumple-validacion-en-sitio');

    await step.getByRole('button', { name: 'Pasar a Listo para instalación' }).click();
    await expect(page.getByText('La etapa cambió a Listo para instalación.').first()).toBeVisible();
    expect(state.stageChanges).toEqual([{ targetStatus: 'LISTO_PARA_INSTALACION' }]);
  });

  test('sin dirección ni estrato los nombra, y «Completar datos» abre Dirección', async ({
    page,
  }) => {
    await openStep(page, { address: null, stratum: null });
    const step = nextStepCard(page);

    await expect(
      step.getByText('Para pasar a Listo para instalación falta: dirección principal y estrato.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /^Pasar a/u })).toHaveCount(0);
    expect(await seriousViolations(page)).toEqual([]);
    // El dato exigido sale una sola vez en «Pendientes».
    await expect(
      panel(page, 'Pendientes').getByText('Dirección: falta dirección principal, estrato', {
        exact: true,
      }),
    ).toBeVisible();
    await screenshot(page, 'a-falta-direccion-estrato');

    await step.getByRole('button', { name: 'Completar datos' }).click();
    await expect(card(page, 'location').getByRole('heading', { level: 2 })).toBeFocused();
  });

  test('CA-3: con «No viable» no propone ni permite el paso y dice por qué', async ({ page }) => {
    const state = await openStep(page, { feasibility: 'NOT_VIABLE' });
    const step = nextStepCard(page);

    await expect(
      step.getByText(
        'La viabilidad técnica es «No viable». Corrige la evaluación o descarta la oportunidad.',
      ),
    ).toBeVisible();
    await expect(step.getByRole('button', { name: 'Revisar viabilidad' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Pasar a/u })).toHaveCount(0);
    expect(await seriousViolations(page)).toEqual([]);
    await screenshot(page, 'c-no-viable');

    await page.getByRole('button', { name: 'Cambiar etapa' }).click();
    const dialog = page.getByRole('dialog', { name: 'Cambiar etapa' });
    await expect(dialog.getByRole('button', { name: 'Aplicar cambio' })).toBeDisabled();
    expect(state.stageChanges).toEqual([]);
  });

  test('CA-8: en «Listo» coordina la visita sin mínimo de avance', async ({ page }) => {
    await openStep(page, { status: 'LISTO_PARA_INSTALACION' });

    await expect(page.getByRole('button', { name: 'Agendar ahora' })).toBeVisible();
    await expect(page.getByRole('main')).not.toContainText(/75\s?%/u);
  });

  test('CA-8: en «Listo» sin dirección no coordina y dice qué falta', async ({ page }) => {
    await openStep(page, { status: 'LISTO_PARA_INSTALACION', address: null });

    await expect(
      nextStepCard(page).getByText('Para coordinar la visita falta: dirección principal.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Agendar ahora' })).toHaveCount(0);
    await expect(page.getByRole('main')).not.toContainText(/75\s?%/u);
  });
});

/**
 * Pestaña «Seguimiento» (spec 2026-12-24, criterios CA-01 a CA-11) con red simulada y datos
 * sintéticos. CA-05 en la API y CA-07 (agrupación) se prueban en el backend.
 */

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(FOLLOW_UP_NOW.getTime() - hours * HOUR).toISOString();
const AUTHOR = { userId: USER_ID, name: 'Asesora de prueba', role: 'ADMIN' };

/** Los ocho tipos de evento, repetidos hasta 23 líneas; varias con nota para el caso alto. */
function historyEvents(): Fields[] {
  const kinds: ((id: string, at: string) => Fields)[] = [
    (id, at) => ({
      kind: 'contact',
      id,
      attemptedAt: at,
      channel: 'TELEFONO',
      result: 'EXITOSO',
      durationMinutes: 15,
      notes: 'Pide que le confirmen el valor de la instalación.',
      actor: AUTHOR,
    }),
    (id, at) => ({
      kind: 'system',
      id,
      occurredAt: at,
      type: 'SECTION_UPDATED',
      sectionLabel: 'Dirección',
      sectionLabels: ['Dirección', 'Contacto', 'Identificación'],
      reason: 'Sección actualizada',
      actor: AUTHOR,
    }),
    (id, at) => ({
      kind: 'contact',
      id,
      attemptedAt: at,
      channel: 'WHATSAPP',
      result: 'NO_CONTESTA',
      durationMinutes: 0,
      notes: null,
      actor: AUTHOR,
    }),
    (id, at) => ({
      kind: 'pipeline',
      id,
      changedAt: at,
      fromStatus: 'NUEVO_POTENCIAL',
      toStatus: 'PRECALIFICADO',
      reason: null,
      actor: AUTHOR,
    }),
    (id, at) => ({
      kind: 'consent',
      id,
      occurredAt: at,
      type: 'REGISTERED',
      consentType: 'DATA_TREATMENT',
      status: 'ACCEPTED',
      actor: AUTHOR,
    }),
    (id, at) => ({
      kind: 'visit',
      id,
      occurredAt: at,
      type: 'CANCELLED',
      scheduledStartAt: at,
      causeLabel: 'Cliente no disponible',
      actor: AUTHOR,
    }),
    (id, at) => ({
      kind: 'responsibility',
      id,
      changedAt: at,
      previousResponsible: { ...AUTHOR, name: 'Asesor anterior' },
      newResponsible: AUTHOR,
      notes: null,
      actor: AUTHOR,
    }),
    (id, at) => ({
      kind: 'attribution_revoked',
      id,
      revokedAt: at,
      reason: 'Se registró por error.',
      actorName: 'Persona de prueba',
      acquisitionChannel: 'WEB',
      revokedBy: AUTHOR,
    }),
  ];
  return Array.from({ length: 23 }, (_, index) =>
    kinds[index % kinds.length]!(`event-${index}`, ago(index * 7 + 1)),
  );
}

const busySummary = () => ({
  lastContact: { attemptedAt: ago(1), channel: 'TELEFONO', result: 'EXITOSO' },
  nextContactAt: new Date(FOLLOW_UP_NOW.getTime() + 72 * HOUR).toISOString(),
});

const rows = (page: Page) => page.locator('[data-timeline-event]');
const contactCard = (page: Page) => page.getByRole('region', { name: 'Contacto con el cliente' });
const history = (page: Page) => page.getByRole('region', { name: 'Historial' });

async function openFollowUp(page: Page, options: GestionOptions = {}) {
  await page.clock.setFixedTime(FOLLOW_UP_NOW);
  const state = await mockGestion(page, {
    events: historyEvents(),
    contactSummary: busySummary(),
    ...options,
  });
  await page.getByRole('tab', { name: 'Seguimiento' }).click();
  await expect(history(page).getByRole('toolbar')).toBeVisible();
  await expect(page.getByText('Cargando el historial…')).toHaveCount(0);
  return state;
}

const pageHeight = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight);

const seriousViolations = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target).join(' ')}`);

test.describe('Ficha de oportunidad: «Seguimiento»', () => {
  for (const width of [1440, 1280, 1024, 768, 390]) {
    test(`CA-01 y CA-02 a ${width} px: sin desborde, filtros visibles y 8 líneas`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await openFollowUp(page);
      await expect(rows(page)).toHaveCount(8);
      await expect(contactCard(page).getByRole('link', { name: 'WhatsApp' })).toBeVisible();

      for (const name of ['Todo', 'Contactos', 'Etapas y visitas', 'Asignaciones', 'Datos']) {
        const chip = await box(history(page).getByRole('button', { name, exact: true }));
        expect(chip.x).toBeGreaterThanOrEqual(0);
        expect(chip.x + chip.width).toBeLessThanOrEqual(width);
      }
      expect((await horizontalOverflow(page)).page).toBeLessThanOrEqual(0);
      const read = await pageHeight(page);
      await screenshot(page, `seg-${width}-lectura`, true);

      await history(page)
        .getByRole('button', { name: width === 390 ? 'Página siguiente' : 'Página 2' })
        .click();
      await expect(page.getByText('Mostrando 9–16 de 23 eventos')).toBeVisible();
      await expect(rows(page)).toHaveCount(8);
      // §5: cambiar de página no salta el foco.
      await expect(
        history(page).locator('nav[aria-label="Paginación del historial"] button:focus'),
      ).toHaveCount(1);
      const paged = await pageHeight(page);

      await contactCard(page).getByRole('button', { name: 'Registrar contacto' }).click();
      await expect(page.getByRole('radiogroup', { name: '¿Por dónde?' })).toBeVisible();
      expect((await horizontalOverflow(page)).page).toBeLessThanOrEqual(0);
      const open = await pageHeight(page);
      await screenshot(page, `seg-${width}-registro`, true);
      console.log(`SEG_ALTO ${width} lectura=${read} pagina2=${paged} registro=${open}`);
      if (width === 1440) {
        expect(read).toBeLessThanOrEqual(1300);
        expect(paged).toBeLessThanOrEqual(1300);
      }
    });
  }

  test('CA-03 y CA-08: español, con fecha y autor, sin valores internos', async ({ page }) => {
    await openFollowUp(page);
    const text = await history(page).innerText();
    expect(text).toContain('Hoy');
    expect(text).toContain('Actualizó Dirección, Contacto e Identificación');
    expect(text).toContain('Registró la autorización de Tratamiento de datos');
    expect(text).toContain('Se canceló la visita de instalación');
    expect(text).toContain('Se quitó a Persona de prueba como origen');
    const whole = await page.getByRole('main').innerText();
    expect(whole).not.toMatch(/[A-Z]{3,}_[A-Z]+|TELEFONO|EXITOSO|\b0 min\b|^0$/mu);
    await expect(page.getByRole('heading', { name: 'Datos del caso' })).toHaveCount(1);
  });

  test('CA-04 y CA-09: marca lo que falta, guarda y no pierde lo escrito sin confirmar', async ({
    page,
  }) => {
    const state = await openFollowUp(page, { contactSummary: undefined });
    await contactCard(page).getByRole('button', { name: 'Registrar primer contacto' }).click();
    await page.getByRole('button', { name: 'Guardar contacto' }).click();
    await expect(page.getByText('Elige por dónde contactaste.')).toBeVisible();
    await expect(page.getByText('Elige qué pasó.')).toBeVisible();
    expect(state.contacts).toEqual([]);
    await screenshot(page, 'seg-1280-errores', true);

    await page.getByRole('radio', { name: 'Llamada' }).check();
    await page.getByRole('radio', { name: 'Exitoso' }).check();
    await page.getByLabel('Notas (opcional)').fill('Confirmó la visita.');
    await expect(page.getByRole('button', { name: 'Cambiar responsable' })).toBeDisabled();

    await page.getByRole('tab', { name: 'Gestión' }).click();
    const dialog = page.getByRole('alertdialog', { name: '¿Salir sin guardar?' });
    await dialog.getByRole('button', { name: 'Seguir editando' }).click();
    await expect(page.getByLabel('Notas (opcional)')).toHaveValue('Confirmó la visita.');

    await page.getByRole('radio', { name: /^Mañana/ }).check();
    await page.getByRole('button', { name: 'Guardar contacto' }).click();
    await expect(contactCard(page).getByText(/^Contacto registrado/u)).toBeVisible();
    expect(state.contacts).toEqual([
      {
        channel: 'TELEFONO',
        result: 'EXITOSO',
        notes: 'Confirmó la visita.',
        nextContactAt: expect.stringMatching(/T14:00:00\.000Z$/u),
      },
    ]);
    await expect(history(page).getByText('Confirmó la visita.')).toBeVisible();
    await expect(rows(page)).toHaveCount(8);
    await screenshot(page, 'seg-1280-guardado', true);
  });

  test('CA-05: «Reprogramado» no ofrece conservar ni quitar y sin fecha no envía', async ({
    page,
  }) => {
    const state = await openFollowUp(page);
    await contactCard(page).getByRole('button', { name: 'Registrar contacto' }).click();
    const next = page.getByRole('radiogroup', { name: 'Próximo contacto' });
    const kept = next.getByRole('radio', { name: /^Mantener/u });
    await page.getByRole('radio', { name: 'Llamada' }).check();
    await page.getByRole('radio', { name: 'Reprogramado' }).check();
    await expect(kept).toHaveCount(0);
    await expect(next.getByRole('radio', { name: 'Sin próximo contacto' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Guardar contacto' }).click();
    await expect(page.getByText('Elige la nueva fecha.')).toBeVisible();
    expect(state.contacts).toEqual([]);
    await page.getByRole('radio', { name: 'No contesta' }).check();
    await expect(kept).toBeChecked();
  });

  test('CA-06: fecha pasada «Atrasado» y etapa cerrada sin próximo contacto', async ({ page }) => {
    await openFollowUp(page, {
      contactSummary: { lastContact: null, nextContactAt: ago(48) },
    });
    await expect(contactCard(page).getByText('Atrasado')).toBeVisible();
  });

  test('CA-06: descartada no ofrece próximo contacto', async ({ page }) => {
    await openFollowUp(page, { overrides: { status: 'DESCARTADO' } });
    await expect(contactCard(page).getByText('Próximo contacto')).toHaveCount(0);
  });

  test('CA-10: sin permisos no hay acciones y con datos bloqueados no hay contactos', async ({
    page,
  }) => {
    await openFollowUp(page, {
      permissions: GESTION_PERMISSIONS.filter((key) => !key.endsWith('.manage')),
      contactSummary: null,
    });
    await expect(
      page.getByRole('button', {
        name: /^(Registrar|Programar|Cambiar (responsable|origen|próximo))/u,
      }),
    ).toHaveCount(0);
    await expect(contactCard(page).getByText('No disponible')).toHaveCount(2);
  });

  const ACTIONS = {
    'crm.expedientes.manage': ['Registrar contacto', 'Cambiar próximo contacto'],
    'crm.expedientes.responsibility.manage': ['Cambiar responsable'],
    'crm.expedientes.attribution.manage': ['Cambiar origen'],
  };
  const action = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

  for (const [missing, hidden] of Object.entries(ACTIONS)) {
    test(`CA-10: sin ${missing} solo faltan sus acciones`, async ({ page }) => {
      await openFollowUp(page, {
        permissions: GESTION_PERMISSIONS.filter((key) => key !== missing),
      });
      await expect(contactCard(page).getByRole('link', { name: 'WhatsApp' })).toBeVisible();
      for (const name of Object.values(ACTIONS).flat()) {
        await expect(action(page, name)).toHaveCount(hidden.includes(name) ? 0 : 1);
      }
    });
  }

  for (const [state, overrides] of [
    ['suprimida', { anonymizedAt: '2026-08-02T15:00:00.000Z' }],
    ['con datos bloqueados', { privacyMarks: ['DATOS_BLOQUEADOS'] }],
  ] as const) {
    test(`CA-10: ficha ${state}: se lee, sin enlaces ni acciones`, async ({ page }) => {
      await openFollowUp(page, { overrides: { ...overrides } });
      await expect(contactCard(page).getByText('3000000001')).toBeVisible();
      await expect(rows(page)).toHaveCount(8);
      await expect(page.getByRole('link', { name: /^(Llamar|WhatsApp)$/u })).toHaveCount(0);
      for (const name of Object.values(ACTIONS).flat()) {
        await expect(action(page, name)).toHaveCount(0);
      }
    });
  }

  test('§4: el responsable se cambia en el sitio, con persona obligatoria', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const state = await openFollowUp(page);
    await page.getByRole('button', { name: 'Cambiar responsable' }).click();
    const form = page.getByRole('form', { name: 'Cambiar responsable' });
    await form.getByRole('button', { name: 'Guardar' }).click();
    await expect(form.getByText('Elige una persona.')).toBeVisible();
    await form.getByLabel('Buscar persona').fill('rel');
    await page.getByRole('option', { name: /Asesor de relevo/u }).click();
    await screenshot(page, 'seg-1440-responsable', true);
    await form.getByRole('button', { name: 'Guardar' }).click();
    await expect(contactCard(page).getByText('Responsable actualizado.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cambiar responsable' })).toBeFocused();
    expect(state.responsibility).toEqual([{ responsibleUserId: 'user-2' }]);
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`CA-11: teclado, foco y axe en ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openFollowUp(page, { theme });
      expect(await seriousViolations(page)).toEqual([]);
      await screenshot(page, `seg-1440-${theme}`, true);

      const open = contactCard(page).getByRole('button', { name: 'Registrar contacto' });
      await open.focus();
      await page.keyboard.press('Enter');
      const channel = page.getByRole('radio', { name: 'Llamada' });
      await expect(channel).toBeFocused();
      await page.keyboard.press('ArrowRight');
      await expect(page.getByRole('radio', { name: 'WhatsApp' })).toBeChecked();
      expect(await seriousViolations(page)).toEqual([]);
      await screenshot(page, `seg-1440-${theme}-registro`, true);
      await page.getByRole('button', { name: 'Cancelar' }).click();
      await page.getByRole('button', { name: 'Descartar cambios' }).click();
      await expect(open).toBeFocused();
    });
  }
});
