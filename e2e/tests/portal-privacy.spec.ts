import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import type { RetentionCase, Subscriber360Response } from '@iwana/shared';
import { CRM_SUBSCRIBER_KEYS } from './helpers/crm-subscriber-permissions';
import { descriptionValue } from './helpers/description-item';
import { seedPortalSession } from './helpers/portal-session';

const MOCK_TOKEN =
  'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.' +
  btoa(
    JSON.stringify({
      sub: 'user-admin-uuid-001',
      email: 'sha256:admin-hash-ficticio',
      role: 'ADMIN',
      tenantId: 'tenant-uuid-001',
      schemaName: 'tenant_prueba',
      jti: 'jti-test-001',
      type: 'tenant',
      exp: Math.floor(Date.now() / 1000) + 900,
    }),
  ) +
  '.fakesig';

const TENANT = 'tenant-prueba';
const PARTY_ID = '11111111-1111-4111-8111-111111111111';
const SUBSCRIBER_ID = '22222222-2222-4222-8222-222222222222';
const CONTRACT_ID = '33333333-3333-4333-8333-333333333333';
const REQUEST_ID = '44444444-4444-4444-8444-444444444444';
const USER_ID = '55555555-5555-4555-8555-555555555555';
const LEGAL_TEXT_ID = '66666666-6666-4666-8666-666666666666';
const SHA256 = 'a'.repeat(64);

type MockRequestDetail = {
  request: {
    id: string;
    partyId: string | null;
    requesterKind: 'TITULAR';
    kind: 'CONSULTA' | 'SUPLANTACION';
    right: 'CONOCER';
    purpose: null;
    status: 'RADICADA' | 'EN_TRAMITE' | 'RESUELTA' | 'NO_PROCEDENTE';
    receivedAt: string;
    completeAt: string | null;
    dueAt: string;
    impersonationComplaintDueAt: string | null;
    suspendedContractIds: string[];
    extendedUntil: string | null;
    infoRequiredAt: string | null;
    desistAt: string | null;
    responseText: string | null;
    responseChannel: 'EMAIL' | null;
    resolvedAt: string | null;
    resolvedBy: string | null;
    transferredTo: string | null;
    legalBasis: 'SOLICITANTE_NO_LEGITIMADO' | null;
    identityStatus: 'PENDIENTE' | 'VERIFICADA';
    identityVerificationMethod: 'DOCUMENTO_PRESENCIAL' | null;
    identityVerifiedAt: string | null;
    hasRequesterEvidence: boolean;
    requester: { name: string; documentType: 'CC'; document: string; contact: string } | null;
  };
  events: Array<{
    id: string;
    fromStatus: 'RADICADA' | 'EN_TRAMITE' | null;
    toStatus: 'RADICADA' | 'EN_TRAMITE' | 'RESUELTA';
    reason: string | null;
    occurredAt: string;
  }>;
  tasks: [];
};

function makeDetail(kind: 'CONSULTA' | 'SUPLANTACION' = 'CONSULTA'): MockRequestDetail {
  return {
    request: {
      id: REQUEST_ID,
      partyId: kind === 'SUPLANTACION' ? PARTY_ID : null,
      requesterKind: 'TITULAR',
      kind,
      right: 'CONOCER',
      purpose: null,
      status: 'RADICADA',
      receivedAt: '2026-10-14T14:00:00.000Z',
      completeAt: null,
      dueAt: '2026-10-28',
      transferDueAt: '2026-10-16',
      transferredLate: null,
      erasedAt: null,
      erasureCategories: [],
      impersonationComplaintDueAt: null,
      suspendedContractIds: [],
      extendedUntil: null,
      infoRequiredAt: null,
      desistAt: null,
      responseText: null,
      responseChannel: null,
      resolvedAt: null,
      resolvedBy: null,
      transferredTo: null,
      legalBasis: null,
      identityStatus: 'PENDIENTE',
      identityVerificationMethod: null,
      identityVerifiedAt: null,
      hasRequesterEvidence: false,
      requester: null,
    },
    events: [
      {
        id: '77777777-7777-4777-8777-777777777777',
        fromStatus: null,
        toStatus: 'RADICADA',
        reason: null,
        occurredAt: '2026-10-14T14:00:00.000Z',
      },
    ],
    tasks: [],
  };
}

function makeSummary(kind: 'CONSULTA' | 'SUPLANTACION' = 'CONSULTA') {
  return {
    id: REQUEST_ID,
    kind,
    right: 'CONOCER',
    purpose: null,
    status: 'RADICADA',
    receivedAt: '2026-10-14T14:00:00.000Z',
    dueAt: '2026-10-28',
    extendedUntil: null,
    isOverdue: false,
    transferDueAt: '2026-10-16',
    transferredLate: null,
    erasedAt: null,
    erasureCategories: [],
  };
}

function subscriber360(
  privacyMarks: Subscriber360Response['privacyMarks'] = [],
): Subscriber360Response {
  return {
    subscriber: {
      id: SUBSCRIBER_ID,
      tenantId: 'tenant-uuid-001',
      userId: null,
      partyId: PARTY_ID,
      privacyRestricted: false,
      anonymizedAt: null,
      anonymizedRequestId: null,
      personType: 'NATURAL',
      customerSegment: 'RESIDENTIAL',
      documentType: 'CC',
      documentNumber: 'DOC-PRUEBA-001',
      firstName: 'Persona',
      lastName: 'Prueba',
      stratum: 3,
      birthDate: null,
      nit: null,
      nitVerificationDigit: null,
      businessName: null,
      commercialName: null,
      legalRepresentativeId: null,
      altContactName: null,
      email: 'persona@example.test',
      phone: null,
      altContactPhone: null,
      whatsapp: null,
      vatTreatment: 'EXCLUDED',
      taxRegime: 'SIMPLIFIED',
      address: 'Dirección de prueba',
      neighborhood: null,
      city: 'Bogotá',
      department: 'Cundinamarca',
      postalCode: null,
      latitude: null,
      longitude: null,
      coverageNodeId: null,
      expedienteId: null,
      convertedAt: null,
      activatedAt: null,
      manualOverrideReason: null,
      status: 'ACTIVE',
      vatResponsibility: 'NO_RESPONSABLE',
      rutResponsibilities: [],
      legalRepresentative: null,
      externalId: null,
      createdBy: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      deletedAt: null,
      contactPending: false,
      hasLiveContracts: true,
      fiscalCompleteness: { complete: true, missing: [] },
    },
    contacts: [],
    contracts: [
      {
        id: CONTRACT_ID,
        tenantId: 'tenant-uuid-001',
        quoteId: null,
        subscriberId: SUBSCRIBER_ID,
        planId: 'plan-test-001',
        planSnapshotJson: { name: 'Internet hogar' },
        status: 'ACTIVE',
        statusReasonCode: null,
        statusChangedAt: '2026-01-02T00:00:00.000Z',
        alias: 'Servicio principal',
        installationAddress: 'Dirección de prueba',
        installationCity: 'Bogotá',
        installationDepartment: 'Cundinamarca',
        installationPostalCode: '110111',
        installationNotes: null,
        customerSegment: 'RESIDENTIAL',
        serviceUsage: 'RESIDENTIAL',
        installationStratum: 3,
        stratumEvidenceMediaId: null,
        vatSnapshot: null,
        additionalProductIds: [],
        additionalServiceIds: [],
        paymentMethod: null,
        billingCycleDay: 15,
        billingCycle: 'Mensual',
        fiscalName: null,
        fiscalDocument: null,
        fiscalAddress: null,
        startDate: '2026-01-02',
        endDate: null,
        titularAnonymizedAt: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
        deletedAt: null,
      },
    ],
    quotes: [],
    privacyDetailsRestricted: false,
    habeasData: [],
    arcoRequests: [],
    privacyMarks,
    expedienteSummary: null,
    timelineSeed: [],
    provisioningReadiness: {
      status: 'PENDIENTE_DE_DATOS',
      title: 'Pendiente de datos',
      message: 'La información del servicio está pendiente.',
      canProvision: false,
      retryable: false,
      missingRequirements: [],
    },
  };
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function seedSession(page: Page) {
  await seedPortalSession(page, { token: MOCK_TOKEN, tenantSlug: TENANT });
}

function retentionCase(
  digit: string,
  type: RetentionCase['type'],
  overrides: Partial<RetentionCase> = {},
): RetentionCase {
  const uuid = (tail: string) => `${digit.repeat(8)}-1111-4111-8111-1111111111${tail}`;
  return {
    id: uuid('01'),
    type,
    targetId: uuid('02'),
    requestId: type === 'PROSPECT' ? null : uuid(type === 'REQUEST' ? '02' : '03'),
    subscriberId: null,
    eligibleOn: '2026-10-01',
    listedAt: '2026-10-02T15:00:00.000Z',
    status: 'PENDING',
    reviewReason: null,
    transferUnclassified: false,
    ...overrides,
  };
}

async function setupMocks(
  page: Page,
  options: {
    effectivePermissions?: string[];
    legalTexts?: Array<Record<string, unknown>>;
    purposeSettings?: Array<Record<string, unknown>>;
    privacyMarks?: Subscriber360Response['privacyMarks'];
    /** La ficha llega anonimizada: su cabecera enlaza a la solicitud. */
    anonymized?: boolean;
    /** Casos de «Datos vencidos»; la lista se filtra y pagina como la API. */
    retentionCases?: RetentionCase[];
    /** Respuesta de rechazo al decidir un caso, por identificador. */
    retentionRejections?: Record<string, { status: number; body: Record<string, unknown> }>;
  } = {},
) {
  let detail = makeDetail();
  let requestKind: 'CONSULTA' | 'SUPLANTACION' = 'CONSULTA';
  let submittedPayload: Record<string, unknown> | null = null;
  let completed = false;
  let resolved = false;
  let verified = false;
  let rejectedPayload: Record<string, unknown> | null = null;
  const legalTexts = [...(options.legalTexts ?? [])];
  const purposeSettings = options.purposeSettings ?? [
    { purpose: 'TRATAMIENTO_CONTRACTUAL', enabled: true },
    { purpose: 'CONTACTO_COMERCIAL', enabled: true },
    { purpose: 'REPORTE_CENTRALES_RIESGO', enabled: true },
    { purpose: 'DATOS_BIOMETRICOS', enabled: true },
  ];
  let createdLegalText: Record<string, unknown> | null = null;
  let retentionCases = [...(options.retentionCases ?? [])];
  const retentionDecisions: Array<{ id: string; body: unknown }> = [];
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    const method = request.method();

    if (pathname.endsWith('/tenants/public-branding') && method === 'GET') {
      return json(route, {
        data: {
          displayName: 'Tenant Prueba',
          showTenantName: true,
          logoLightUrl: null,
          logoDarkUrl: null,
          sealLightUrl: null,
          sealDarkUrl: null,
          faviconLightUrl: null,
          faviconDarkUrl: null,
          loginBackgroundLightUrl: null,
          loginBackgroundDarkUrl: null,
        },
      });
    }
    if (pathname.endsWith('/auth/me') && method === 'GET') {
      return json(route, {
        data: {
          sub: USER_ID,
          email: 'sha256:admin-hash-ficticio',
          role: 'ADMIN',
          tenantId: 'tenant-uuid-001',
          schemaName: 'tenant_prueba',
          jti: 'privacy-e2e',
          type: 'tenant',
          passwordResetRequired: false,
        },
      });
    }
    if (pathname.endsWith(`/users/${USER_ID}`) && method === 'GET') {
      return json(route, {
        data: {
          id: USER_ID,
          email: 'admin@example.test',
          role: 'ADMIN',
          status: 'ACTIVE',
          tenantId: 'tenant-uuid-001',
          mfaEnabled: true,
          mfaRequired: false,
          emailVerified: true,
          passwordResetRequired: false,
          firstName: 'Agente',
          lastName: 'Prueba',
          phone: null,
          jobTitle: 'Administración',
          documentType: null,
          documentNumber: null,
          avatarUrl: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
          deletedAt: null,
        },
      });
    }
    if (pathname.endsWith('/tenants/me') && method === 'GET') {
      return json(route, {
        data: {
          id: 'tenant-uuid-001',
          name: 'Tenant Prueba',
          slug: TENANT,
          status: 'ACTIVE',
          contactEmail: 'admin@example.test',
          showTenantName: true,
        },
      });
    }
    if (pathname.endsWith('/tenants/me/summary') && method === 'GET') {
      return json(route, {
        data: {
          id: 'tenant-uuid-001',
          slug: TENANT,
          displayName: 'Tenant Prueba',
          status: 'ACTIVE',
        },
      });
    }
    if (pathname.endsWith('/access-control/me/effective-permissions') && method === 'GET') {
      return json(route, {
        data: {
          userId: USER_ID,
          role: 'ADMIN',
          effectivePermissions: options.effectivePermissions ?? [
            'privacy.read',
            'privacy.manage',
            ...CRM_SUBSCRIBER_KEYS.ADMIN,
          ],
          recoveryPermissions: [],
          profileSources: [],
        },
      });
    }
    if (pathname.endsWith('/notifications') && method === 'GET')
      return json(route, { data: [], meta: { nextCursor: null, total: 0 } });
    if (pathname.includes('/audit-logs') && method === 'GET')
      return json(route, { data: [], meta: { nextCursor: null, total: 0 } });

    if (pathname.endsWith('/privacy/retention-expiry') && method === 'GET') {
      const params = new URL(request.url()).searchParams;
      const pageNumber = Number(params.get('page') ?? '1');
      const limit = Number(params.get('limit') ?? '20');
      const inReview = (item: RetentionCase) => item.status !== 'PENDING';
      const rows = retentionCases.filter(
        (item) =>
          inReview(item) === (params.get('section') === 'review') &&
          (!params.get('type') || item.type === params.get('type')),
      );
      return json(route, {
        data: {
          items: rows.slice((pageNumber - 1) * limit, pageNumber * limit),
          page: pageNumber,
          limit,
          total: rows.length,
          counts: {
            pending: retentionCases.filter((item) => !inReview(item)).length,
            review: retentionCases.filter(inReview).length,
            unclassifiedTransfers: retentionCases.filter((item) => item.transferUnclassified)
              .length,
          },
          dailyReview: { state: 'IDLE', lastRunAt: '2026-10-14T10:00:00.000Z' },
        },
      });
    }
    const decision = /\/privacy\/retention-expiry\/([^/]+)\/anonymize$/.exec(pathname);
    if (decision && method === 'POST') {
      const id = decision[1]!;
      retentionDecisions.push({ id, body: request.postDataJSON() });
      const item = retentionCases.find((row) => row.id === id)!;
      const rejection = options.retentionRejections?.[id];
      if (rejection) {
        // Igual que el servidor: el deber retira la fila y la duda la pasa a «En revisión».
        if (rejection.body.code === 'RETENTION_DUTY_APPEARED') {
          retentionCases = retentionCases.filter((row) => row.id !== id);
        } else if (rejection.body.code === 'RETENTION_REVIEW_REQUIRED') {
          item.status = 'FAILED';
          item.reviewReason = rejection.body.reviewReason as RetentionCase['reviewReason'];
        }
        return json(route, rejection.body, rejection.status);
      }
      retentionCases = retentionCases.filter((row) => row.id !== id);
      return json(route, {
        data: { id, status: 'COMPLETE', transferClassificationPending: item.transferUnclassified },
      });
    }
    if (pathname.endsWith('/privacy/requests') && method === 'GET') {
      const rows = submittedPayload ? [makeSummary(requestKind)] : [];
      return json(route, { data: rows, meta: { nextCursor: null, total: rows.length, limit: 20 } });
    }
    if (pathname.endsWith('/privacy/requests') && method === 'POST') {
      submittedPayload = request.postDataJSON() as Record<string, unknown>;
      requestKind = submittedPayload.kind === 'SUPLANTACION' ? 'SUPLANTACION' : 'CONSULTA';
      detail = makeDetail(requestKind);
      if (requestKind === 'SUPLANTACION') {
        detail.request.suspendedContractIds = [CONTRACT_ID];
      }
      return json(
        route,
        {
          data: {
            request: { id: REQUEST_ID, status: 'RADICADA', dueAt: '2026-10-28' },
            suspendedContractIds: requestKind === 'SUPLANTACION' ? [CONTRACT_ID] : [],
            tasks: [],
          },
        },
        201,
      );
    }
    if (pathname.endsWith(`/privacy/requests/${REQUEST_ID}`) && method === 'GET')
      return json(route, { data: detail });
    if (pathname.endsWith(`/privacy/requests/${REQUEST_ID}/verify-identity`) && method === 'POST') {
      verified = true;
      detail.request.identityStatus = 'VERIFICADA';
      detail.request.identityVerificationMethod = 'DOCUMENTO_PRESENCIAL';
      detail.request.identityVerifiedAt = '2026-10-14T14:10:00.000Z';
      detail.request.requester = {
        name: 'Persona Prueba',
        documentType: 'CC',
        document: 'DOC-PRUEBA-001',
        contact: 'persona@example.test',
      };
      return json(route, { data: detail });
    }
    if (pathname.endsWith(`/privacy/requests/${REQUEST_ID}/complete`) && method === 'POST') {
      completed = true;
      detail.request.status = 'EN_TRAMITE';
      return json(route, { data: detail });
    }
    if (pathname.endsWith(`/privacy/requests/${REQUEST_ID}/resolve`) && method === 'POST') {
      resolved = true;
      detail.request.status = 'RESUELTA';
      detail.request.resolvedAt = '2026-10-14T14:20:00.000Z';
      detail.request.responseText = 'Respuesta de prueba registrada.';
      detail.request.responseChannel = 'EMAIL';
      return json(route, { data: detail });
    }
    if (pathname.endsWith(`/privacy/requests/${REQUEST_ID}/reject`) && method === 'POST') {
      rejectedPayload = request.postDataJSON() as Record<string, unknown>;
      detail.request.status = 'NO_PROCEDENTE';
      detail.request.legalBasis = 'SOLICITANTE_NO_LEGITIMADO';
      return json(route, { data: detail });
    }
    if (pathname.endsWith('/privacy/legal-texts') && method === 'GET') {
      return json(route, { data: legalTexts });
    }
    if (pathname.endsWith('/privacy/legal-texts') && method === 'POST') {
      const payload = request.postDataJSON() as Record<string, unknown>;
      createdLegalText = {
        id: LEGAL_TEXT_ID,
        type: payload.type,
        version: payload.version,
        content: payload.content,
        format: payload.format,
        sha256: SHA256,
        publishedAt: '2026-10-29T12:00:00.000Z',
        url: payload.url ?? null,
        isCurrent: true,
      };
      legalTexts.unshift(createdLegalText);
      return json(route, { data: createdLegalText }, 201);
    }
    if (pathname.endsWith('/privacy/purposes') && method === 'GET') {
      return json(route, { data: purposeSettings });
    }
    if (pathname.endsWith('/privacy/legal-texts/current') && method === 'GET') {
      return json(route, {
        data: {
          id: LEGAL_TEXT_ID,
          type: 'AUTORIZACION',
          version: '2.0',
          content: 'Texto legal de prueba.',
          sha256: SHA256,
          publishedAt: '2026-10-01T12:00:00.000Z',
          url: null,
          isCurrent: true,
        },
      });
    }
    if (pathname.endsWith(`/crm/subscribers/${SUBSCRIBER_ID}/360`) && method === 'GET') {
      const ficha = subscriber360(options.privacyMarks);
      if (options.anonymized) {
        Object.assign(ficha.subscriber, {
          anonymizedAt: '2026-10-20T14:00:00.000Z',
          anonymizedRequestId: REQUEST_ID,
        });
      }
      return json(route, { data: ficha });
    }
    if (pathname.endsWith(`/privacy/parties/${PARTY_ID}/authorizations`) && method === 'GET')
      return json(route, { data: [] });

    return json(route, { data: [], meta: { nextCursor: null, total: 0 } });
  });
  return {
    getSubmittedPayload: () => submittedPayload,
    didComplete: () => completed,
    didResolve: () => resolved,
    didVerify: () => verified,
    getRejectedPayload: () => rejectedPayload,
    getCreatedLegalText: () => createdLegalText,
    getRetentionDecisions: () => retentionDecisions,
  };
}

test.describe('Privacidad en el portal', () => {
  test('CA-LT-11: confirma la publicación, abre el peek y copia la huella completa', async ({
    page,
  }) => {
    await seedSession(page);
    const mocks = await setupMocks(page, {
      purposeSettings: [
        { purpose: 'TRATAMIENTO_CONTRACTUAL', enabled: true },
        { purpose: 'CONTACTO_COMERCIAL', enabled: false },
      ],
    });
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/dashboard/privacy?view=legal');

    await expect(page.getByRole('heading', { name: 'Textos legales' })).toBeVisible();
    await page.getByRole('button', { name: 'Crear nueva versión' }).click();
    await page.getByRole('combobox', { name: 'Tipo', exact: true }).click();
    await page
      .getByRole('option', { name: 'Política de tratamiento de datos', exact: true })
      .click();
    await page.getByLabel('Versión', { exact: true }).fill('1.0-prueba');
    await page
      .getByLabel('Contenido')
      .fill('# Política sintética\n\n| Campo | Valor |\n| --- | --- |\n| Ejemplo | Prueba |');
    await page.getByRole('combobox', { name: 'Formato', exact: true }).click();
    await page.getByRole('option', { name: 'Texto con formato', exact: true }).click();
    await expect(page.getByRole('table')).toBeVisible();

    const publish = page.getByRole('button', { name: 'Publicar versión', exact: true });
    await publish.click();
    const confirmation = page.getByRole('alertdialog', { name: 'Publicar versión' });
    await expect(confirmation).toHaveAccessibleDescription(
      /No se puede editar ni eliminar después/,
    );
    await expect(confirmation.getByRole('button', { name: 'Volver' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(confirmation).toHaveCount(0);
    await expect(publish).toBeFocused();
    await expect(page.getByLabel('Versión', { exact: true })).toHaveValue('1.0-prueba');
    await page.keyboard.press('Enter');
    await expect(confirmation.getByRole('button', { name: 'Volver' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(confirmation.getByRole('button', { name: 'Publicar versión' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(mocks.getCreatedLegalText).toMatchObject({
      type: 'POLITICA_TRATAMIENTO',
      version: '1.0-prueba',
      format: 'MARKDOWN',
      sha256: SHA256,
    });

    await page
      .getByRole('button', { name: /Política de tratamiento de datos · versión 1.0-prueba/ })
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('table')).toBeVisible();
    await expect(page.getByText(`Huella: ${SHA256}`)).toBeVisible();
    await page.getByRole('button', { name: 'Copiar huella' }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(SHA256);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toHaveLength(64);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(
      page.getByRole('button', {
        name: /Política de tratamiento de datos · versión 1.0-prueba/,
      }),
    ).toBeFocused();
  });

  test('CA-LT-12: privacy.read permite consultar el listado sin permisos de gestión', async ({
    page,
  }) => {
    await seedSession(page);
    await setupMocks(page, {
      effectivePermissions: ['privacy.read'],
      legalTexts: [
        {
          id: LEGAL_TEXT_ID,
          type: 'POLITICA_TRATAMIENTO',
          version: '1.0-prueba',
          content: 'Política sintética.',
          format: 'PLAIN',
          sha256: SHA256,
          publishedAt: '2026-10-29T12:00:00.000Z',
          url: null,
          isCurrent: true,
        },
      ],
    });
    await page.goto('/dashboard/privacy?view=legal');

    await expect(page.getByRole('heading', { name: 'Textos legales' })).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Política de tratamiento de datos · versión 1.0-prueba/ }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Crear nueva versión' })).toHaveCount(0);
    await expect(
      page.getByRole('heading', { name: 'Finalidades que declara tu política' }),
    ).toHaveCount(0);
  });

  test('radica, verifica identidad, completa y resuelve una consulta contra el contrato compartido', async ({
    page,
  }) => {
    await seedSession(page);
    const mocks = await setupMocks(page);
    await page.goto('/dashboard/privacy');

    await expect(page.getByRole('heading', { name: 'Privacidad' })).toBeVisible();
    await page.getByRole('button', { name: 'Radicar solicitud' }).click();
    await page.getByLabel('Nombre completo').fill('Persona Prueba');
    await page.getByLabel('Número de documento').fill('DOC-PRUEBA-001');
    await page.getByLabel('Correo o dirección para responder').fill('persona@example.test');
    await expect(page.getByRole('combobox', { name: 'Método', exact: true })).toContainText(
      'Verificar después',
    );
    await page.getByRole('button', { name: 'Registrar solicitud' }).click();

    await expect(page.getByRole('heading', { name: 'Identidad de quien solicita' })).toBeVisible();
    await expect(page.getByText('Pendiente de verificación')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ver evidencia' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Verificar identidad' }).click();
    await page.getByRole('combobox', { name: 'Método de verificación', exact: true }).click();
    await page
      .getByRole('option', { name: 'Validación presencial del documento', exact: true })
      .click();
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await expect.poll(mocks.didVerify).toBe(true);
    // «Verificada el» es el `dt` del `DescriptionItem` de identidad: se ata la etiqueta a su valor, no a un texto suelto.
    const identity = page.getByRole('region', { name: 'Identidad de quien solicita' });
    await expect(descriptionValue(identity, 'Verificada el')).toHaveText(/\S/u);

    await page.getByRole('button', { name: 'Registrar información recibida' }).click();
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await page.getByRole('button', { name: 'Responder y cerrar' }).click();
    await page.getByRole('textbox', { name: 'Respuesta' }).fill('Respuesta de prueba registrada.');
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await expect(
      descriptionValue(page.getByRole('region', { name: 'Resumen de la solicitud' }), 'Estado'),
    ).toHaveText('Respondida');
    const submitted = mocks.getSubmittedPayload();
    expect(submitted).not.toBeNull();
    expect(submitted).toMatchObject({
      kind: 'CONSULTA',
      requesterName: 'Persona Prueba',
      requesterDocument: 'DOC-PRUEBA-001',
    });
    expect(submitted).not.toHaveProperty('partyId');
    expect(mocks.didComplete()).toBe(true);
    expect(mocks.didResolve()).toBe(true);
  });

  test('radica una suplantación desde la ficha 360° con la persona y contratos vinculados', async ({
    page,
  }) => {
    await seedSession(page);
    const mocks = await setupMocks(page);
    await page.goto(`/dashboard/crm/subscribers/${SUBSCRIBER_ID}`);
    await expect(page.getByRole('heading', { name: 'Persona Prueba' })).toBeVisible();
    await page.getByRole('tab', { name: 'Cumplimiento' }).click();
    await page.getByRole('button', { name: 'Radicar solicitud' }).click();
    await page.getByRole('combobox', { name: 'Tipo de solicitud', exact: true }).click();
    await page.getByRole('option', { name: 'Reporte de suplantación', exact: true }).click();
    await page
      .getByLabel('Confirmo que la solicitud corresponde a la persona de esta ficha.')
      .check();
    await page.getByRole('combobox', { name: 'Método', exact: true }).click();
    await page
      .getByRole('option', { name: 'Validación presencial del documento', exact: true })
      .click();
    await page.getByLabel('Servicio principal · Activo').check();
    await page.getByRole('button', { name: 'Registrar solicitud' }).click();

    await expect.poll(mocks.getSubmittedPayload).not.toBeNull();
    await expect(
      page.getByText('1 contrato impugnado fue confirmado como suspendido.'),
    ).toBeVisible();
    expect(mocks.getSubmittedPayload()).toMatchObject({
      kind: 'SUPLANTACION',
      partyId: PARTY_ID,
      identityVerificationMethod: 'DOCUMENTO_PRESENCIAL',
      disputedContractIds: [CONTRACT_ID],
    });
  });

  test('CA-53: con identidad pendiente permite trasladar y limita la no procedencia a falta de legitimación', async ({
    page,
  }) => {
    await seedSession(page);
    const mocks = await setupMocks(page);
    await page.goto('/dashboard/privacy');
    await page.getByRole('button', { name: 'Radicar solicitud' }).click();
    await page.getByLabel('Nombre completo').fill('Persona Prueba');
    await page.getByLabel('Número de documento').fill('DOC-PRUEBA-001');
    await page.getByLabel('Correo o dirección para responder').fill('persona@example.test');
    await page.getByRole('button', { name: 'Registrar solicitud' }).click();

    await expect(page.getByText('Pendiente de verificación')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Trasladar' })).toBeVisible();
    await page.getByRole('button', { name: 'Indicar que no procede' }).click();

    const legalBasis = page.getByRole('combobox', { name: 'Motivo por el que no procede' });
    await legalBasis.click();
    await expect(page.getByRole('option')).toHaveCount(1);
    await expect(
      page.getByRole('option', {
        name: 'La persona solicitante no está autorizada para este trámite',
        exact: true,
      }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(legalBasis).toContainText(
      'La persona solicitante no está autorizada para este trámite',
    );
    await expect(page.getByText(/Con la identidad pendiente, solo se puede indicar/)).toBeVisible();
    await page
      .getByRole('textbox', { name: 'Respuesta' })
      .fill('No se acreditó legitimación para este trámite.');
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await expect.poll(mocks.getRejectedPayload).not.toBeNull();
    expect(mocks.getRejectedPayload()).toMatchObject({
      legalBasis: 'SOLICITANTE_NO_LEGITIMADO',
      responseText: 'No se acreditó legitimación para este trámite.',
    });
  });
});

/** Alto mínimo táctil de CA-UX-PRIV-42 (`size="lg"`, DS v2.39): 44 px con cualquier puntero. */
const TOUCH_TARGET_PX = 44;

async function expectTouchTarget(target: Locator, label: string) {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  expect(box, `${label}: sin caja`).not.toBeNull();
  expect(box!.height, `${label}: alto`).toBeGreaterThanOrEqual(TOUCH_TARGET_PX - 0.01);
}

for (const pointer of ['fine', 'coarse'] as const) {
  test.describe(`CA-UX-PRIV-42: objetivos de 44 px con puntero ${pointer === 'fine' ? 'fino' : 'grueso'}`, () => {
    test.use(pointer === 'coarse' ? { hasTouch: true } : {});

    const expectPointer = async (page: Page) =>
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(
        pointer === 'coarse',
      );

    test('pestañas, filas, campos, selectores y casillas de Privacidad', async ({ page }) => {
      await seedSession(page);
      await setupMocks(page, {
        legalTexts: [
          {
            id: LEGAL_TEXT_ID,
            type: 'POLITICA_TRATAMIENTO',
            version: '1.0-prueba',
            content: 'Política sintética.',
            format: 'PLAIN',
            sha256: SHA256,
            publishedAt: '2026-10-29T12:00:00.000Z',
            url: null,
            isCurrent: true,
          },
        ],
      });
      await page.goto('/dashboard/privacy?view=legal');
      await expect(page.getByRole('heading', { name: 'Textos legales' })).toBeVisible();
      await expectPointer(page);

      const tabs = page.getByRole('tab');
      expect(await tabs.count()).toBeGreaterThanOrEqual(4);
      for (const [index, tab] of (await tabs.all()).entries()) {
        await expectTouchTarget(tab, `pestaña ${index + 1}`);
      }
      await expectTouchTarget(
        page.getByRole('button', { name: /Política de tratamiento de datos · versión 1.0-prueba/ }),
        'fila de texto legal',
      );
      // La zona de la casilla es su contenedor: la casilla nativa mide 20 px a propósito.
      await expectTouchTarget(
        page.getByRole('checkbox').first().locator('xpath=..'),
        'zona de la casilla de finalidad',
      );

      await page.getByRole('button', { name: 'Crear nueva versión' }).click();
      await expectTouchTarget(page.getByRole('combobox', { name: 'Tipo', exact: true }), 'Tipo');
      await expectTouchTarget(
        page.getByRole('combobox', { name: 'Formato', exact: true }),
        'Formato',
      );
      await expectTouchTarget(page.getByLabel('Versión', { exact: true }), 'Versión');
      await expectTouchTarget(page.getByLabel('Enlace opcional'), 'Enlace opcional');
    });

    test('marcas de privacidad de la ficha del suscriptor', async ({ page }) => {
      await seedSession(page);
      await setupMocks(page, { privacyMarks: ['RECLAMO_EN_TRAMITE', 'DATOS_BLOQUEADOS'] });
      await page.goto(`/dashboard/crm/subscribers/${SUBSCRIBER_ID}`);
      await expect(page.getByRole('heading', { name: 'Persona Prueba' })).toBeVisible();
      await expectPointer(page);

      const marks = page.getByRole('button', { name: /^Consultar marca: / });
      expect(await marks.count()).toBe(2);
      for (const [index, mark] of (await marks.all()).entries()) {
        await expectTouchTarget(mark, `marca ${index + 1}`);
      }
    });
  });
}

test('el enlace a una solicitud la abre también al volver a Privacidad', async ({ page }) => {
  await seedSession(page);
  await setupMocks(page, { anonymized: true });
  await page.goto(`/dashboard/crm/subscribers/${SUBSCRIBER_ID}`);
  const link = page.getByRole('link', { name: /Ver solicitud de privacidad/ }).first();
  const detail = page.getByRole('dialog');

  await link.click();
  await expect(detail).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  await expect(page).not.toHaveURL(/requestId/);
  await page.goBack();

  await link.click();
  await expect(page).toHaveURL(/requestId=/);
  await expect(detail).toBeVisible();
});

test('a 375 px, un detalle sin controles se desplaza con teclado', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await seedSession(page);
  await setupMocks(page);
  const detail = makeDetail();
  Object.assign(detail.request, {
    status: 'RESUELTA',
    identityStatus: 'VERIFICADA',
    resolvedAt: '2026-10-20T14:00:00.000Z',
    erasedAt: '2026-10-20T14:00:00.000Z',
    erasureCategories: [],
  });
  // Ruta posterior a `setupMocks`: gana sobre la genérica.
  await page.route(`**/api/v1/privacy/requests/${REQUEST_ID}`, (route) =>
    json(route, { data: detail }),
  );
  await page.goto(`/dashboard/privacy?requestId=${REQUEST_ID}`);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('region', { name: 'Supresión ejecutada' })).toBeVisible();

  const body = dialog.getByRole('region', { name: 'Detalle de solicitud' });
  await expect(body).toHaveAttribute('tabindex', '0');
  const axe = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(axe.violations.map((violation) => violation.id)).not.toContain(
    'scrollable-region-focusable',
  );

  await expect(dialog.getByRole('button', { name: /^Cerrar/ })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(body).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => body.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
});

test('«Radicar solicitud» a medio llenar pregunta antes de salir', async ({ page }) => {
  await seedSession(page);
  await setupMocks(page, {});
  await page.goto('/dashboard/privacy');
  await page.getByRole('button', { name: 'Radicar solicitud' }).click();
  const name = page.getByLabel('Nombre completo');
  await name.fill('Persona Prueba');
  const question = page.getByRole('alertdialog', { name: '¿Salir sin guardar?' });
  const stay = question.getByRole('button', { name: 'Seguir editando' });

  await page.goBack();
  await expect(question).toBeVisible();
  await stay.click();
  await expect(name).toHaveValue('Persona Prueba');

  await page.getByRole('button', { name: 'Cancelar' }).click();
  await expect(question).toBeVisible();
  await question.getByRole('button', { name: 'Salir sin guardar' }).click();
  await expect(name).toHaveCount(0);
  await page.getByRole('button', { name: 'Radicar solicitud' }).click();
  await expect(name).toHaveValue('');
});

/** Activa el control con teclado: lo enfoca y pulsa la tecla. */
async function press(page: Page, control: Locator, key: 'Enter' | 'Space') {
  await control.focus();
  await page.keyboard.press(key);
}

test.describe('Privacidad · Datos vencidos', () => {
  test('CA-04: la sección, el tipo y la página quedan en la URL', async ({ page }) => {
    await seedSession(page);
    const titulares = Array.from({ length: 21 }, (_, index) =>
      retentionCase('1', 'TITULAR', {
        id: `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`,
      }),
    );
    await setupMocks(page, {
      retentionCases: [
        ...titulares,
        retentionCase('2', 'PROSPECT', {
          status: 'ATTENTION_REQUIRED',
          reviewReason: 'PQR_RETENTION',
        }),
      ],
    });
    await page.goto('/dashboard/privacy');
    await page.getByRole('tab', { name: 'Datos vencidos' }).click();
    await expect(page).toHaveURL(/view=expired/);
    await expect(page.getByRole('radio', { name: 'Por decidir (21)' })).toBeChecked();

    await page.getByRole('button', { name: 'Página siguiente' }).click();
    await expect(page).toHaveURL(/page=2/);
    await page.getByRole('combobox', { name: 'Tipo', exact: true }).click();
    await page.getByRole('option', { name: 'Titulares', exact: true }).click();
    await expect(page).toHaveURL(/type=TITULAR/);
    await expect(page).not.toHaveURL(/page=/);

    await page.getByRole('radio', { name: 'En revisión (1)' }).click();
    await expect(page).toHaveURL(/section=review/);
    await expect(page.getByText('No hay casos de este tipo')).toBeVisible();
    await page.getByRole('button', { name: 'Quitar filtro' }).click();
    await expect(page).not.toHaveURL(/type=/);
    await page.reload();

    const table = page.getByRole('table', { name: 'Datos vencidos: en revisión' });
    await expect(table.getByRole('columnheader')).toHaveText([
      'Tipo',
      'Referencia',
      'En la lista desde',
      'Motivo de revisión',
      'Acciones',
    ]);
    await expect(
      table.getByText('Tiene una PQR pendiente o en plazo de conservación'),
    ).toBeVisible();
    await expect(table.getByRole('link', { name: 'Abrir oportunidad 22222222' })).toHaveAttribute(
      'href',
      '/dashboard/crm/expedientes/22222222-1111-4111-8111-111111111102',
    );
  });

  test('CA-07 y CA-19: listar, confirmar y ver desaparecer la fila solo con teclado', async ({
    page,
  }) => {
    await seedSession(page);
    const mocks = await setupMocks(page, {
      retentionCases: [retentionCase('1', 'TITULAR'), retentionCase('2', 'PROSPECT')],
    });
    await page.goto('/dashboard/privacy?view=expired');
    const action = page.getByRole('button', { name: 'Anonimizar titular 11111111' });
    await expectTouchTarget(action, 'acción de fila');

    await press(page, action, 'Enter');
    const dialog = page.getByRole('alertdialog', { name: '¿Anonimizar este titular?' });
    const cancel = dialog.getByRole('button', { name: 'Cancelar' });
    await expect(cancel).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(action).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(cancel).toBeFocused();
    const confirm = dialog.getByRole('button', { name: 'Anonimizar titular' });
    await page.keyboard.press('Tab');
    await expect(confirm).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog.getByText('Elige un motivo.')).toBeVisible();
    const reason = dialog.getByRole('radio', { name: /Se cumplió el plazo/ });
    await expect(reason).toBeFocused();
    expect(mocks.getRetentionDecisions()).toHaveLength(0);

    await page.keyboard.press('Space');
    await expect(reason).toBeChecked();
    await page.keyboard.press('ArrowDown');
    await expect(
      dialog.getByRole('radio', { name: 'Completa una eliminación que se había aplazado' }),
    ).toBeChecked();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Space');
    await page.keyboard.press('Tab');
    await expect(cancel).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(confirm).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Titular anonimizado')).toBeVisible();
    await expect(action).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Anonimizar oportunidad 22222222' }),
    ).toBeFocused();
    expect(mocks.getRetentionDecisions()).toEqual([
      {
        id: '11111111-1111-4111-8111-111111111101',
        body: { reason: 'DEFERRED_ERASURE', confirm: true },
      },
    ]);
  });

  for (const exit of ['Cancelar', 'Escape'] as const) {
    test(`reabrir la misma fila tras ${exit} empieza vacío y no envía`, async ({ page }) => {
      await seedSession(page);
      const mocks = await setupMocks(page, { retentionCases: [retentionCase('1', 'TITULAR')] });
      await page.goto('/dashboard/privacy?view=expired');
      const action = page.getByRole('button', { name: 'Anonimizar titular 11111111' });
      const dialog = page.getByRole('alertdialog');
      const reason = dialog.getByRole('radio', { name: /Se cumplió el plazo/ });
      const checkbox = dialog.getByRole('checkbox', { name: 'Entiendo que no se puede deshacer' });

      await action.click();
      await reason.check();
      await checkbox.check();
      if (exit === 'Escape') await page.keyboard.press('Escape');
      else await dialog.getByRole('button', { name: 'Cancelar' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(action).toBeFocused();

      await action.click();
      await expect(reason).not.toBeChecked();
      await expect(checkbox).not.toBeChecked();
      await dialog.getByRole('button', { name: 'Anonimizar titular' }).click();
      await expect(dialog.getByText('Elige un motivo.')).toBeVisible();
      expect(mocks.getRetentionDecisions()).toHaveLength(0);
    });
  }

  test('CA-10: un deber retira la fila y una duda la pasa a revisión', async ({ page }) => {
    await seedSession(page);
    const duty = retentionCase('1', 'TITULAR');
    const doubt = retentionCase('2', 'PROSPECT');
    await setupMocks(page, {
      retentionCases: [duty, doubt],
      retentionRejections: {
        [duty.id]: {
          status: 409,
          body: { code: 'RETENTION_DUTY_APPEARED', message: 'detalle del servidor' },
        },
        [doubt.id]: {
          status: 409,
          body: {
            code: 'RETENTION_REVIEW_REQUIRED',
            reviewReason: 'SUPPLIER_LINKED',
            message: 'detalle del servidor',
          },
        },
      },
    });
    await page.goto('/dashboard/privacy?view=expired');

    const decide = async (button: string, confirmLabel: string, message: RegExp) => {
      await page.getByRole('button', { name: button }).click();
      const dialog = page.getByRole('alertdialog');
      await dialog.getByRole('radio', { name: /Se cumplió el plazo/ }).check();
      await dialog.getByRole('checkbox', { name: 'Entiendo que no se puede deshacer' }).check();
      await dialog.getByRole('button', { name: confirmLabel }).click();
      await expect(dialog.getByRole('alert')).toContainText(message);
      await expect(page.getByText('detalle del servidor')).toHaveCount(0);
      const done = dialog.getByRole('button', { name: 'Entendido' });
      await expect(done).toBeFocused();
      await done.click();
      await expect(dialog).toHaveCount(0);
    };

    await decide(
      'Anonimizar titular 11111111',
      'Anonimizar titular',
      /deber de conservación vigente/,
    );
    await expect(page.getByRole('radio', { name: 'Por decidir (1)' })).toBeChecked();
    await decide(
      'Anonimizar oportunidad 22222222',
      'Anonimizar oportunidad',
      /pasó a «En revisión»: La persona también es proveedor\./,
    );
    await expect(page.getByText(/^No hay datos por decidir\./)).toBeVisible();
    await page.getByRole('radio', { name: 'En revisión (1)' }).click();
    await expect(
      page.getByRole('button', { name: 'Reintentar oportunidad 22222222' }),
    ).toBeVisible();
  });

  test('CA-15: el traslado sin clasificar se avisa antes y al terminar', async ({ page }) => {
    await seedSession(page);
    await setupMocks(page, {
      retentionCases: [retentionCase('3', 'REQUEST', { transferUnclassified: true })],
    });
    await page.goto('/dashboard/privacy?view=expired');
    await expect(page.getByText(/^1 solicitud tiene un traslado sin clasificar\./)).toBeVisible();
    await expect(page.getByRole('table').getByText('Traslado sin clasificar')).toBeVisible();

    await page.getByRole('button', { name: 'Eliminar datos de la solicitud 33333333' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(
      dialog.getByText(/^El destino del traslado no está clasificado: se conservará/),
    ).toBeVisible();
    await dialog.getByRole('radio', { name: /Se cumplió el plazo/ }).check();
    await dialog.getByRole('checkbox', { name: 'Entiendo que no se puede deshacer' }).check();
    await dialog.getByRole('button', { name: 'Eliminar datos' }).click();
    await expect(
      page.getByText('Datos eliminados. Falta clasificar el destino del traslado.'),
    ).toBeVisible();
  });
});
