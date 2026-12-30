import { expect, test, type Request, type Response } from '@playwright/test';
import {
  CRM_EXPEDIENTES_ADMIN_KEYS,
  CRM_SUBSCRIBER_KEYS,
  crmSubscriberReadKeys,
} from './helpers/crm-subscriber-permissions';
import { mockEffectivePermissions } from './helpers/effective-permissions';
import { seedPortalSession } from './helpers/portal-session';

const MOCK_TENANT_SLUG = 'isp-demo';

/**
 * Aserción de cabecera de tenant, portada de
 * portal-settings-federated-shell.spec.ts:105-114: el cliente siempre
 * transporta el slug resuelto en X-Tenant-Slug.
 */
async function assertTenantHeader(route: import('@playwright/test').Route) {
  const headers = await route.request().allHeaders();
  expect(headers['x-tenant-slug']).toBe(MOCK_TENANT_SLUG);
}
function makeMockAccessToken(role: string) {
  return (
    'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.' +
    btoa(
      JSON.stringify({
        sub: 'user-uuid-admin-test',
        email: 'hash-admin-test',
        role,
        tenantId: 'tenant-uuid-test',
        schemaName: 'tenant_test_isp',
        jti: 'jti-test-1',
        type: 'tenant',
        exp: Math.floor(Date.now() / 1000) + 900,
      }),
    ) +
    '.fakesig'
  );
}

const mockExpediente = {
  id: '11111111-1111-4111-8111-111111111111',
  tenantId: 'tenant-uuid-test',
  status: 'NUEVO_POTENCIAL',
  previousStatus: null,
  privacyRestricted: false,
  assignedTo: 'advisor-uuid-1',
  dataConsentRevoked: true,
  statusChangedAt: '2026-03-26T12:00:00.000Z',
  discardReason: null,
  fullName: 'Empresa Demo SAS',
  documentType: 'NIT',
  documentNumberEncrypted: 'enc-documento-demo',
  personType: 'PERSONA_NATURAL',
  firstName: 'Usuario',
  lastName: 'Perez',
  primaryContactName: null,
  primaryContactRole: null,
  documentNumber: '1012345678',
  phonePrimaryEncrypted: 'enc-telefono-demo',
  phoneSecondaryEncrypted: null,
  emailPrimaryEncrypted: null,
  acquisitionChannel: 'REFERRAL',
  sourceDetail: 'Aliado estratégico',
  source: 'Manual',
  address: 'Calle 10 # 20-30',
  municipality: 'Bogotá',
  department: 'Cundinamarca',
  interestedPlanId: 'plan-500',
  additionalProductIds: ['prod-router'],
  additionalServiceIds: ['srv-ip-publica'],
  completenessCommercial: 70,
  completenessLegal: 50,
  completenessTechnical: 40,
  completenessOperational: 30,
  createdAt: '2026-03-26T10:00:00.000Z',
  updatedAt: '2026-03-26T12:00:00.000Z',
};

const convertedExpediente = {
  ...mockExpediente,
  id: '22222222-2222-4222-8222-222222222222',
  status: 'INSTALACION_AGENDADA' as const,
  fullName: 'Empresa convertida SAS',
  firstName: null,
  lastName: null,
};

const installationReadyExpediente = {
  ...mockExpediente,
  status: 'LISTO_PARA_INSTALACION',
  completenessOverall: 80,
  pipelineProgress: 80,
  latitude: '4.7110000',
  longitude: '-74.0721000',
};

const mockResponsibility = {
  currentResponsibleUserId: 'user-uuid-admin-test',
  currentResponsibleAssignedAt: '2026-03-26T10:30:00.000Z',
  currentResponsible: {
    userId: 'user-uuid-admin-test',
    name: 'Usuario de prueba',
    role: 'ADMIN',
  },
  expedienteId: mockExpediente.id,
};

const mockAttribution = {
  id: 'attr-1',
  tenantId: 'tenant-uuid-test',
  expedienteId: mockExpediente.id,
  attributionRole: 'ORIGINATOR',
  actorId: 'user-uuid-admin-test',
  actorRole: 'ADMIN',
  actorName: 'Usuario de prueba',
  acquisitionChannel: 'REFERRAL',
  notes: null,
  attributedAt: '2026-03-26T10:00:00.000Z',
  attributedBy: 'user-uuid-admin-test',
  revokedAt: null,
  revokedBy: null,
  revokedReason: null,
  createdAt: '2026-03-26T10:00:00.000Z',
};

const mockUsers = [
  {
    id: 'user-uuid-admin-test',
    firstName: 'Usuario',
    lastName: 'Prueba',
    email: 'laura@iwana.co',
    role: 'ADMIN',
  },
  {
    id: 'user-uuid-advisor-1',
    firstName: 'Usuario',
    lastName: 'Alterno',
    email: 'carlos@iwana.co',
    role: 'ADVISOR',
  },
];

async function setAuthSession(
  page: import('@playwright/test').Page,
  options: { role?: string; effectivePermissions?: string[] } = {},
) {
  await seedPortalSession(page, {
    token: makeMockAccessToken(options.role ?? 'ADMIN'),
    tenantSlug: MOCK_TENANT_SLUG,
  });
  await mockEffectivePermissions(page, {
    userId: 'user-uuid-admin-test',
    role: options.role ?? 'ADMIN',
    effectivePermissions: options.effectivePermissions ?? [
      ...CRM_EXPEDIENTES_ADMIN_KEYS,
      ...CRM_SUBSCRIBER_KEYS.ADMIN,
      'privacy.read',
      'commercial.catalog.read',
      'users.read',
    ],
  });
}

async function setupCrmMocks(
  page: import('@playwright/test').Page,
  options: {
    installationReady?: boolean;
    privacyConsentConversion?: boolean;
    privacyMarkdownText?: boolean;
    revokedConsent?: boolean;
    role?: string;
  } = {},
) {
  let capturedTechnicalPayload: Record<string, unknown> | null = null;
  let capturedConsentPayload: Record<string, unknown> | null = null;
  let expedienteConsentRecords: Record<string, unknown>[] = options.revokedConsent
    ? [
        {
          id: 'consent-revoked-1',
          consentType: 'DATA_TREATMENT',
          status: 'REVOKED',
          channel: 'TELEFONO',
          obtainedAt: '2026-10-14T10:00:00.000Z',
          ipAddress: null,
          legalTextVersion: '3.2',
          evidenceRef: null,
        },
      ]
    : [];
  let contactAttemptCreated = false;
  let consentRevoked = false;
  const capturedCommercialCatalogRequests: string[] = [];
  let capturedVisitRequestPayload: Record<string, unknown> | null = null;
  type MockDocumentSupportVersion = {
    id: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    uploadedAt: string;
    uploadedBy: string;
    status: 'PENDING' | 'UPLOADED' | 'OBSERVED' | 'APPROVED' | 'REJECTED';
    note: string | null;
    downloadUrl: string;
  };
  type MockDocumentSupportItem = {
    key: string;
    label: string;
    hint: string;
    versions: MockDocumentSupportVersion[];
  };

  const buildDocumentSupportVersion = (
    overrides: Partial<MockDocumentSupportVersion>,
  ): MockDocumentSupportVersion => ({
    id: overrides.id ?? 'version-1',
    fileName: overrides.fileName ?? 'documento.pdf',
    mimeType: overrides.mimeType ?? 'application/pdf',
    sizeBytes: overrides.sizeBytes ?? 2048,
    uploadedAt: overrides.uploadedAt ?? '2026-03-26T12:00:00.000Z',
    uploadedBy: overrides.uploadedBy ?? 'Equipo operaciones',
    status: overrides.status ?? 'UPLOADED',
    note: overrides.note ?? null,
    downloadUrl: overrides.downloadUrl ?? 'https://example.test/documento.pdf',
  });

  const buildDocumentSupportPayload = (items: MockDocumentSupportItem[]) => {
    const uploadedCount = items.filter((item) => item.versions.length > 0).length;
    const approvedCount = items.filter((item) => item.versions[0]?.status === 'APPROVED').length;
    const blockStatus =
      items.length > 0 && approvedCount === items.length
        ? 'COMPLETO'
        : items.some((item) => ['OBSERVED', 'REJECTED'].includes(item.versions[0]?.status ?? ''))
          ? 'OBSERVADO'
          : uploadedCount > 0
            ? 'EN_REVISION'
            : 'PENDIENTE';

    return {
      data: {
        personType: mockExpediente.personType,
        items,
        summary: {
          requiredCount: items.length,
          uploadedCount,
          approvedCount,
          blockStatus,
        },
      },
    };
  };

  let documentSupportItems: MockDocumentSupportItem[] = [
    {
      key: 'cedula_ciudadania',
      label: 'Cédula de ciudadanía',
      hint: 'Documento principal del titular',
      versions: [
        buildDocumentSupportVersion({
          id: 'version-actual',
          fileName: 'documento-vigente.pdf',
          uploadedAt: '2026-03-26T12:00:00.000Z',
          status: 'UPLOADED',
          downloadUrl: 'https://example.test/documento-vigente.pdf',
        }),
        buildDocumentSupportVersion({
          id: 'version-previa',
          fileName: 'documento-anterior.pdf',
          uploadedAt: '2026-03-25T09:30:00.000Z',
          status: 'APPROVED',
          downloadUrl: 'https://example.test/documento-anterior.pdf',
        }),
      ],
    },
  ];

  const buildBootstrapResponse = (record: typeof mockExpediente) => {
    const isReady = options.installationReady || options.privacyConsentConversion;
    const overall = isReady ? 80 : 48;
    const readiness = isReady
      ? {
          status: 'READY_COMPLETE',
          canTransition: true,
          title: 'Listo para instalación',
          message: 'La instalación puede coordinarse.',
          blockingRequirements: [],
        }
      : {
          status: 'NOT_READY',
          canTransition: false,
          title: 'Faltan datos para pasar a Listo para instalación',
          message: 'Para pasar a Listo para instalación falta: Estrato, Resultado de viabilidad.',
          blockingRequirements: [
            {
              sectionKey: 'address',
              sectionLabel: 'Dirección',
              fieldKey: 'stratum',
              fieldLabel: 'Estrato',
            },
            {
              sectionKey: 'technicalFeasibility',
              sectionLabel: 'Viabilidad técnica',
              fieldKey: 'feasibility',
              fieldLabel: 'Resultado de viabilidad',
            },
          ],
        };

    return {
      data: {
        expediente: {
          id: record.id,
          status: record.status,
          previousStatus: record.previousStatus,
          statusChangedAt: record.statusChangedAt,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
          fullName: record.fullName,
          documentType: record.documentType,
          personType: record.personType,
          dataConsentRevoked: Boolean(record.dataConsentRevoked),
          privacyRestricted: false,
          hasLocation: Boolean(record.address),
          source: record.source,
          acquisitionChannel: record.acquisitionChannel,
          interestedPlanId: record.interestedPlanId,
          additionalProductIds: record.additionalProductIds ?? [],
          additionalServiceIds: record.additionalServiceIds ?? [],
        },
        completeness: {
          commercial: record.completenessCommercial,
          legal: record.completenessLegal,
          technical: record.completenessTechnical,
          operational: record.completenessOperational,
          overall,
          sectionCompleteness: [],
          installationReadiness: readiness,
          missingRequirements: [],
        },
        // «Seguimiento»: hay un próximo contacto programado, el registro ofrece «Mantener».
        contactSummary: {
          lastContact: null,
          nextContactAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        },
        pipelineRecommendation: {
          currentStatus: record.status,
          suggestedStatus: record.status,
          recommendationReason: 'Revisa la siguiente acción operativa disponible.',
          blockingRequirements: [],
          informationalRequirements: [],
        },
        operationalMetadata: {
          createdBy: { userId: 'user-uuid-admin-test', name: 'Equipo de pruebas' },
          lastEditedBy: { userId: 'user-uuid-admin-test', name: 'Equipo de pruebas' },
          lastActivityAt: record.updatedAt,
        },
        currentAttribution: null,
        responsibility: null,
        subscriberSummary:
          record.id === convertedExpediente.id
            ? { id: 'sub-1', status: 'ACTIVE', fullName: record.fullName }
            : null,
      },
    };
  };

  await page.route('**/api/v1/**', async (route) => {
    const url = route.request().url();
    const method = route.request().method();
    const pathname = new URL(url).pathname;

    // BZ2 (riesgo 39): la Agenda y los datos de visitas leen la zona de la empresa.
    if (pathname.endsWith('/wfm/agenda-settings') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ timezone: 'America/Bogota' }),
      });
      return;
    }

    if (pathname.endsWith('/access-control/me/effective-permissions') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            userId: 'user-uuid-admin-test',
            role: options.role ?? 'ADMIN',
            effectivePermissions: [
              ...CRM_EXPEDIENTES_ADMIN_KEYS,
              ...crmSubscriberReadKeys('ADMIN'),
              'privacy.read',
              'privacy.manage',
            ],
            recoveryPermissions: [],
            profileSources: [],
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/privacy/legal-texts/current') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            type: 'AUTORIZACION',
            version: '3.2',
            sha256: 'a'.repeat(64),
            content: options.privacyMarkdownText
              ? '# Autorización de prueba\n\nTexto sintético de autorización.'
              : 'Autorizo el tratamiento de mis datos para la prestación del servicio.',
            format: options.privacyMarkdownText ? 'MARKDOWN' : 'PLAIN',
            publishedAt: '2026-10-01T10:00:00.000Z',
            url: null,
            isCurrent: true,
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/privacy/purposes') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            { purpose: 'TRATAMIENTO_CONTRACTUAL', enabled: true },
            { purpose: 'CONTACTO_COMERCIAL', enabled: true },
            { purpose: 'REPORTE_CENTRALES_RIESGO', enabled: true },
            { purpose: 'DATOS_BIOMETRICOS', enabled: true },
          ],
        }),
      });
      return;
    }

    if (pathname.endsWith(`/crm/expedientes/${mockExpediente.id}/consents`) && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: expedienteConsentRecords }),
      });
      return;
    }

    if (pathname.endsWith(`/crm/expedientes/${mockExpediente.id}/consents`) && method === 'POST') {
      capturedConsentPayload = route.request().postDataJSON() as Record<string, unknown>;
      const record = {
        id: 'consent-expediente-1',
        consentType: capturedConsentPayload.consentType,
        status: capturedConsentPayload.status,
        channel: capturedConsentPayload.channel,
        obtainedAt: '2026-10-14T10:00:00.000Z',
        ipAddress: null,
        legalTextVersion: capturedConsentPayload.legalTextVersion,
        evidenceRef: null,
      };
      expedienteConsentRecords = [record];
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ data: record }),
      });
      return;
    }

    if (
      options.privacyConsentConversion &&
      pathname.endsWith(`/crm/expedientes/${mockExpediente.id}/status`) &&
      method === 'PATCH'
    ) {
      const body = route.request().postDataJSON() as { targetStatus?: string };
      expect(body.targetStatus).toBe('LISTO_PARA_INSTALACION');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: { ...installationReadyExpediente, status: body.targetStatus },
          completeness: { overall: 80 },
          sectionCompleteness: [],
          installationReadiness: {
            status: 'READY_COMPLETE',
            canTransition: true,
            blockingRequirements: [],
          },
          missingRequirements: [],
          pipelineRecommendation: null,
          transitionWarning: null,
        }),
      });
      return;
    }

    if (
      options.privacyConsentConversion &&
      pathname.endsWith('/crm/subscribers/sub-privacy-channel-1/360') &&
      method === 'GET'
    ) {
      const channel = capturedConsentPayload?.channel ?? 'LEGACY_IMPORT';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            subscriber: {
              id: 'sub-privacy-channel-1',
              tenantId: 'tenant-uuid-test',
              userId: null,
              personType: 'NATURAL',
              customerSegment: 'RESIDENTIAL',
              documentType: 'CC',
              documentNumber: '1012345678',
              firstName: 'Ana',
              lastName: 'Pérez',
              stratum: 2,
              birthDate: null,
              nit: null,
              nitVerificationDigit: null,
              businessName: null,
              commercialName: null,
              legalRepresentativeId: null,
              altContactName: null,
              altContactPhone: null,
              email: 'ana@example.test',
              phone: '3001234567',
              whatsapp: null,
              vatTreatment: 'EXCLUDED',
              taxRegime: 'ORDINARY',
              address: 'Calle 10 # 20-30',
              neighborhood: null,
              city: 'Bogotá',
              department: 'Cundinamarca',
              postalCode: null,
              latitude: null,
              longitude: null,
              coverageNodeId: null,
              expedienteId: mockExpediente.id,
              convertedAt: '2026-10-14T10:00:00.000Z',
              activatedAt: null,
              manualOverrideReason: null,
              status: 'PROSPECT',
              externalId: null,
              createdBy: 'user-uuid-admin-test',
              createdAt: '2026-10-14T10:00:00.000Z',
              updatedAt: '2026-10-14T10:00:00.000Z',
              deletedAt: null,
              partyId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
            },
            contacts: [],
            contracts: [],
            quotes: [],
            habeasData: [
              {
                id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
                partyId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
                purpose: 'TRATAMIENTO_CONTRACTUAL',
                kind: 'GRANT',
                granted: true,
                channel,
                legalTextId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                capturedAt: '2026-10-14T10:00:00.000Z',
              },
            ],
            arcoRequests: [],
            privacyMarks: [],
            expedienteSummary: {
              id: mockExpediente.id,
              fullName: 'Ana Pérez',
              status: 'LISTO_PARA_INSTALACION',
              source: 'Manual',
              createdAt: '2026-10-14T10:00:00.000Z',
              statusChangedAt: '2026-10-14T10:00:00.000Z',
              paymentMethod: null,
              billingCycle: null,
              fiscalName: null,
              interestedPlanId: null,
              additionalProductIds: [],
              additionalServiceIds: [],
              commercialNotes: null,
            },
            timelineSeed: [],
          },
        }),
      });
      return;
    }

    if (url.includes('/tenants/public-branding') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            displayName: 'ISP Demo',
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
        }),
      });
      return;
    }

    if (url.includes('/auth/me') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            sub: 'user-uuid-admin-test',
            email: 'hash-admin-test',
            role: options.role ?? 'ADMIN',
            tenantId: 'tenant-uuid-test',
            schemaName: 'tenant_test_isp',
            jti: 'jti-test-1',
            type: 'tenant',
          },
        }),
      });
      return;
    }

    if (url.includes('/users/user-uuid-admin-test') && method === 'GET') {
      await assertTenantHeader(route);
      expect(method).toBe('GET');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: 'user-uuid-admin-test',
            firstName: 'Usuario',
            lastName: 'Prueba',
          },
        }),
      });
      return;
    }

    if (url.includes('/tenants/me') && method === 'GET') {
      await assertTenantHeader(route);
      expect(method).toBe('GET');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: 'tenant-uuid-test',
            name: 'ISP Prueba Colombia',
            slug: MOCK_TENANT_SLUG,
            showTenantName: true,
            sealLightUrl: null,
            sealDarkUrl: null,
          },
        }),
      });
      return;
    }

    if (url.includes('/audit-logs') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
      return;
    }

    if (pathname.endsWith(`/crm/expedientes/${mockExpediente.id}/bootstrap`) && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          buildBootstrapResponse(
            options.privacyConsentConversion
              ? { ...installationReadyExpediente, status: 'EN_COTIZACION' }
              : options.installationReady
                ? installationReadyExpediente
                : mockExpediente,
          ),
        ),
      });
      return;
    }

    if (
      pathname.endsWith(`/crm/expedientes/${convertedExpediente.id}/bootstrap`) &&
      method === 'GET'
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(buildBootstrapResponse(convertedExpediente)),
      });
      return;
    }

    if (pathname.endsWith('/commercial/catalog') && method === 'GET') {
      const type = new URL(url).searchParams.get('type');
      capturedCommercialCatalogRequests.push(type ?? 'UNKNOWN');

      if (type === 'PLAN') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              {
                id: 'plan-500',
                type: 'PLAN',
                name: 'Plan Fibra 500',
                description: 'Plan principal residencial',
                taxClassificationId: null,
                retentionApplicable: false,
                isActive: true,
                technology: 'FTTH',
                installationRule: 'ON_DEMAND',
                downloadSpeedMbps: 500,
                uploadSpeedMbps: 500,
                currentPrice: '109900.00',
                installationFee: '0.00',
                createdAt: '2026-03-26T10:00:00.000Z',
                updatedAt: '2026-03-26T10:00:00.000Z',
              },
            ],
            meta: { total: 1 },
          }),
        });
        return;
      }

      if (type === 'PRODUCT') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              {
                id: 'prod-router',
                type: 'PRODUCT',
                name: 'Router WiFi 6',
                description: 'Equipo complementario',
                taxClassificationId: null,
                retentionApplicable: false,
                isActive: true,
                category: 'CPE',
                isLoan: true,
                requiresInventory: true,
                createdAt: '2026-03-26T10:00:00.000Z',
                updatedAt: '2026-03-26T10:00:00.000Z',
              },
            ],
            meta: { total: 1 },
          }),
        });
        return;
      }

      if (type === 'SERVICE') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              {
                id: 'srv-ip-publica',
                type: 'SERVICE',
                name: 'IP pública fija',
                description: 'Servicio complementario',
                taxClassificationId: null,
                retentionApplicable: false,
                isActive: true,
                chargeType: 'RECURRING',
                currentPrice: '25000.00',
                installationFee: '0.00',
                createdAt: '2026-03-26T10:00:00.000Z',
                updatedAt: '2026-03-26T10:00:00.000Z',
              },
            ],
            meta: { total: 1 },
          }),
        });
        return;
      }
    }

    if (pathname.endsWith('/commercial/catalog/plan-500') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: 'plan-500',
            type: 'PLAN',
            name: 'Plan Fibra 500',
            description: 'Plan principal residencial',
            taxClassificationId: null,
            retentionApplicable: false,
            isActive: true,
            technology: 'FTTH',
            installationRule: 'ON_DEMAND',
            downloadSpeedMbps: 500,
            uploadSpeedMbps: 500,
            currentPrice: '109900.00',
            installationFee: '0.00',
            createdAt: '2026-03-26T10:00:00.000Z',
            updatedAt: '2026-03-26T10:00:00.000Z',
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/commercial/catalog/prod-router') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: 'prod-router',
            type: 'PRODUCT',
            name: 'Router WiFi 6',
            description: 'Equipo complementario',
            taxClassificationId: null,
            retentionApplicable: false,
            isActive: true,
            category: 'CPE',
            isLoan: true,
            requiresInventory: true,
            createdAt: '2026-03-26T10:00:00.000Z',
            updatedAt: '2026-03-26T10:00:00.000Z',
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/crm/pipeline/summary') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            NUEVO_POTENCIAL: 1,
            CONTACTADO: 0,
            PENDIENTE_DATOS: 0,
            PRECALIFICADO: 0,
            VALIDANDO_COBERTURA: 0,
            VIABLE_COMERCIALMENTE: 0,
            EN_COTIZACION: 0,
            PENDIENTE_DECISION: 0,
            LISTO_PARA_INSTALACION: 0,
            INSTALACION_AGENDADA: 1,
            CLIENTE_ACTIVO: 0,
            DESCARTADO: 0,
          },
          total: 1,
        }),
      });
      return;
    }

    if (pathname.endsWith('/crm/expedientes') && method === 'GET') {
      const urlObj = new URL(url);
      const view = urlObj.searchParams.get('view') ?? 'open';
      const expedientesByView: Record<string, (typeof mockExpediente)[]> = {
        open: [mockExpediente],
        converted: [convertedExpediente],
        archive: [],
        all: [mockExpediente, convertedExpediente],
      };
      const data = expedientesByView[view] ?? [mockExpediente];
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data,
          total: data.length,
          meta: {
            nextCursor: null,
            total: data.length,
            totalIsEstimate: false,
            page: 1,
            limit: 20,
            totalPages: 1,
            hasMore: false,
            mode: 'page',
            capabilities: { randomAccess: true, sortableFields: [] },
            sort: null,
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/crm/expedientes') && method === 'POST') {
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ data: mockExpediente }),
      });
      return;
    }

    if (pathname.endsWith(`/crm/expedientes/${mockExpediente.id}/timeline`) && method === 'GET') {
      const timelineEvents = [
        {
          kind: 'pipeline',
          id: 'timeline-1',
          fromStatus: 'CONTACTADO',
          toStatus: 'NUEVO_POTENCIAL',
          changedAt: '2026-03-26T11:30:00.000Z',
          reason: null,
          actor: { userId: 'user-uuid-admin-test', name: 'Usuario de prueba', role: 'ADMIN' },
        },
        {
          kind: 'system',
          id: 'activity-1',
          occurredAt: '2026-03-26T11:40:00.000Z',
          type: 'CREATED',
          sectionLabel: null,
          reason: null,
          actor: { userId: 'user-uuid-admin-test', name: 'Usuario de prueba', role: 'ADMIN' },
        },
        ...(contactAttemptCreated
          ? [
              {
                kind: 'contact',
                id: 'attempt-1',
                attemptedAt: '2026-03-26T11:40:00.000Z',
                channel: 'TELEFONO',
                result: 'EXITOSO',
                durationMinutes: 5,
                notes: 'Seguimiento inicial validado',
                actor: {
                  userId: 'user-uuid-admin-test',
                  name: 'Usuario de prueba',
                  role: 'ADMIN',
                },
              },
            ]
          : []),
      ];
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            events: timelineEvents,
            metadata: {
              createdBy: {
                userId: 'user-uuid-admin-test',
                name: 'Usuario de prueba',
                role: 'ADMIN',
              },
              lastEditedBy: {
                userId: 'user-uuid-admin-test',
                name: 'Usuario de prueba',
                role: 'ADMIN',
              },
              lastActivityAt: '2026-03-26T11:40:00.000Z',
            },
          },
          meta: {
            page: 1,
            limit: 5,
            total: timelineEvents.length,
            totalPages: 1,
            truncated: false,
            hasMore: false,
          },
        }),
      });
      return;
    }

    if (
      pathname.endsWith(`/crm/expedientes/${mockExpediente.id}/responsibility`) &&
      method === 'GET'
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: mockResponsibility }),
      });
      return;
    }

    if (
      pathname.endsWith(`/crm/expedientes/${mockExpediente.id}/responsibility/history`) &&
      method === 'GET'
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'history-1',
              previousResponsible: {
                userId: 'user-uuid-advisor-1',
                name: 'Usuario alterno',
                role: 'ADVISOR',
              },
              newResponsible: {
                userId: 'user-uuid-admin-test',
                name: 'Usuario de prueba',
                role: 'ADMIN',
              },
              changedByActor: {
                userId: 'user-uuid-admin-test',
                name: 'Usuario de prueba',
                role: 'ADMIN',
              },
              changedAt: '2026-03-26T10:30:00.000Z',
              notes: 'Toma de caso inicial',
            },
          ],
          total: 1,
        }),
      });
      return;
    }

    if (
      pathname.endsWith(`/crm/expedientes/${mockExpediente.id}/attribution`) &&
      method === 'GET'
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: mockAttribution }),
      });
      return;
    }

    if (
      pathname.endsWith(`/crm/expedientes/${mockExpediente.id}/attribution/history`) &&
      method === 'GET'
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [mockAttribution] }),
      });
      return;
    }

    if (pathname.endsWith('/users') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            data: mockUsers,
            meta: { nextCursor: null, total: mockUsers.length },
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/users/search') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: mockUsers.map((user) => ({
            id: user.id,
            label: `${user.firstName} ${user.lastName}`,
            sublabel: user.email,
          })),
          total: mockUsers.length,
        }),
      });
      return;
    }

    if (
      pathname.endsWith(`/crm/expedientes/${mockExpediente.id}/contact-attempts`) &&
      method === 'GET'
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: contactAttemptCreated
            ? [
                {
                  id: 'attempt-1',
                  attemptedAt: '2026-03-26T11:40:00.000Z',
                  channel: 'TELEFONO',
                  result: 'EXITOSO',
                  durationMinutes: 5,
                  notes: 'Seguimiento inicial validado',
                  advisorId: 'user-uuid-admin-test',
                  actorName: 'Usuario de prueba',
                },
              ]
            : [],
          total: contactAttemptCreated ? 1 : 0,
        }),
      });
      return;
    }

    if (
      pathname.endsWith(`/crm/expedientes/${mockExpediente.id}/contact-attempts`) &&
      method === 'POST'
    ) {
      contactAttemptCreated = true;
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: 'attempt-1',
            attemptedAt: '2026-03-26T11:40:00.000Z',
            channel: 'TELEFONO',
            result: 'EXITOSO',
            durationMinutes: 5,
            notes: 'Seguimiento inicial validado',
            advisorId: 'user-uuid-admin-test',
            actorName: 'Usuario de prueba',
          },
        }),
      });
      return;
    }

    if (pathname.endsWith(`/crm/expedientes/${mockExpediente.id}/consents`) && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'consent-1',
              consentType: 'TRATAMIENTO_DATOS',
              status: consentRevoked ? 'RECHAZADO' : 'ACEPTADO',
              channel: 'PRESENCIAL',
              obtainedAt: '2026-03-26T11:20:00.000Z',
              ipAddress: '10.0.0.1',
              legalTextVersion: 'Ley 1581 de 2012',
              evidenceRef: null,
            },
          ],
        }),
      });
      return;
    }

    if (
      pathname.endsWith(`/crm/expedientes/${mockExpediente.id}/consents/consent-1/revoke`) &&
      method === 'PATCH'
    ) {
      consentRevoked = true;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: 'consent-1',
            consentType: 'TRATAMIENTO_DATOS',
            status: 'RECHAZADO',
            channel: 'PRESENCIAL',
            obtainedAt: '2026-03-26T11:20:00.000Z',
            ipAddress: '10.0.0.1',
            legalTextVersion: 'Ley 1581 de 2012',
            evidenceRef: null,
          },
        }),
      });
      return;
    }

    if (
      pathname.endsWith(`/crm/expedientes/${mockExpediente.id}/coverage-checks`) &&
      method === 'GET'
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
      return;
    }

    if (
      pathname.endsWith(`/crm/expedientes/${mockExpediente.id}/document-supports`) &&
      method === 'GET'
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(buildDocumentSupportPayload(documentSupportItems)),
      });
      return;
    }

    if (
      pathname.includes(`/crm/expedientes/${mockExpediente.id}/document-supports/`) &&
      method === 'DELETE'
    ) {
      const segments = pathname.split('/');
      const documentKey = decodeURIComponent(segments[segments.length - 2] ?? '');
      const versionId = decodeURIComponent(segments[segments.length - 1] ?? '');

      documentSupportItems = documentSupportItems.map((item) =>
        item.key === documentKey
          ? {
              ...item,
              versions: item.versions.filter((version) => version.id !== versionId),
            }
          : item,
      );

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(buildDocumentSupportPayload(documentSupportItems)),
      });
      return;
    }

    if (
      pathname.includes(`/crm/expedientes/${mockExpediente.id}/sections/`) &&
      method === 'PATCH'
    ) {
      if (
        pathname.endsWith(`/crm/expedientes/${mockExpediente.id}/sections/technical_feasibility`)
      ) {
        const parsedBody = JSON.parse(route.request().postData() ?? '{}') as {
          data?: Record<string, unknown>;
        };
        capturedTechnicalPayload = parsedBody.data ?? null;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: mockExpediente }),
      });
      return;
    }

    if (pathname.endsWith(`/crm/expedientes/${mockExpediente.id}/status`) && method === 'PATCH') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: mockExpediente,
          completeness: {
            commercial: 70,
            legal: 50,
            technical: 40,
            operational: 30,
            overall: 48,
          },
        }),
      });
      return;
    }

    if (
      pathname.endsWith(`/crm/expedientes/${mockExpediente.id}/reactivate`) &&
      method === 'POST'
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: mockExpediente }),
      });
      return;
    }

    if (pathname.endsWith(`/crm/expedientes/${convertedExpediente.id}`) && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            ...convertedExpediente,
            subscriberSummary: {
              id: 'sub-1',
              status: 'PROSPECT',
              fullName: 'Empresa convertida SAS',
            },
          },
          completeness: {
            commercial: 80,
            legal: 60,
            technical: 50,
            operational: 40,
            overall: 58,
          },
        }),
      });
      return;
    }

    // Sub-endpoints del expediente convertido: respuestas mínimas válidas
    // (el test de conversión solo valida el banner, no los datos secundarios)
    if (pathname.includes(`/crm/expedientes/${convertedExpediente.id}/`) && method === 'GET') {
      const isTimeline = pathname.endsWith('/timeline');
      const isConsents = pathname.endsWith('/consents');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          isTimeline
            ? {
                data: {
                  changes: [],
                  activities: [],
                  metadata: {
                    createdBy: { userId: null, name: null },
                    lastEditedBy: { userId: null, name: null },
                    lastActivityAt: null,
                  },
                },
              }
            : isConsents
              ? { data: [] }
              : { data: null },
        ),
      });
      return;
    }

    if (
      options.installationReady &&
      pathname.endsWith('/assurance/tickets/find-or-create-installation') &&
      method === 'POST'
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ticket: { id: 'ticket-crm-001', code: 'TK-CRM-001' },
          created: true,
        }),
      });
      return;
    }

    if (
      options.installationReady &&
      pathname.endsWith('/wfm/visit-requests') &&
      method === 'POST'
    ) {
      capturedVisitRequestPayload = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'vr-crm-001' }),
      });
      return;
    }

    if (
      options.installationReady &&
      pathname.endsWith('/wfm/visit-requests/vr-crm-001') &&
      method === 'GET'
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'vr-crm-001',
          tenantId: MOCK_TENANT_SLUG,
          status: 'READY_TO_SCHEDULE',
          originContext: 'CRM',
          originRef: mockExpediente.id,
          originLabel: 'Cliente Empresa Demo SAS',
          workType: 'INSTALLATION',
          priority: 'NORMAL',
          title: 'Instalación para Empresa Demo SAS',
          description: null,
          requestedWindowStartAt: null,
          requestedWindowEndAt: null,
          slaDueAt: null,
          address: mockExpediente.address,
          municipality: mockExpediente.municipality,
          sector: null,
          latitude: 4.711,
          longitude: -74.0721,
          expedienteId: mockExpediente.id,
          subscriberId: null,
          ticketId: 'ticket-crm-001',
          contractId: null,
          scheduleEventId: null,
          workOrderId: null,
          requestedByUserId: 'user-uuid-admin-test',
          scheduledByUserId: null,
          scheduledAt: null,
          cancelledAt: null,
          cancelledByUserId: null,
          cancelReason: null,
          createdAt: '2026-03-26T12:00:00.000Z',
          updatedAt: '2026-03-26T12:00:00.000Z',
          deletedAt: null,
        }),
      });
      return;
    }

    if (pathname.endsWith(`/crm/expedientes/${mockExpediente.id}`) && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: options.privacyConsentConversion
            ? { ...installationReadyExpediente, status: 'EN_COTIZACION' }
            : options.installationReady
              ? installationReadyExpediente
              : mockExpediente,
          completeness: {
            commercial: 70,
            legal: 50,
            technical: 40,
            operational: 30,
            overall: options.installationReady ? 80 : 48,
            installationReadiness: options.installationReady
              ? {
                  status: 'READY_COMPLETE',
                  canTransition: true,
                  title: 'Listo para instalación',
                  message: 'La instalación puede coordinarse.',
                  blockingRequirements: [],
                }
              : undefined,
            missingRequirements: [],
          },
        }),
      });
      return;
    }

    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'E2E_UNMOCKED', message: route.request().url() }),
    });
  });

  return {
    getCapturedTechnicalPayload: () => capturedTechnicalPayload,
    getCapturedCommercialCatalogRequests: () => capturedCommercialCatalogRequests,
    getCapturedVisitRequestPayload: () => capturedVisitRequestPayload,
    getCapturedConsentPayload: () => capturedConsentPayload,
  };
}

/** El registro y la revocación viven en el panel lateral «Autorizaciones». */
/** Tarjeta de «Gestión» por su sección. */
function sectionCard(page: import('@playwright/test').Page, section: string) {
  return page.locator(`[data-expediente-section="${section}"]`);
}

async function openAuthorizations(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: 'Ver autorizaciones' }).click();
  const panel = page.getByRole('dialog', { name: 'Autorizaciones' });
  await expect(panel).toBeVisible();
  return panel;
}

test.describe('CRM expedientes - cierre Sprint 02', () => {
  test('mide el critical path de apertura en frío y caliente', async ({ page }) => {
    type MeasuredRequest = {
      path: string;
      method: string;
      status: number | null;
      bytes: number | null;
    };

    type OpenMeasurement = {
      mode: 'cold' | 'warm';
      clickToShellMs: number;
      requests: MeasuredRequest[];
    };

    const sanitizeRequestPath = (rawUrl: string): string => {
      const path = new URL(rawUrl).pathname;
      return [mockExpediente.id, convertedExpediente.id, 'user-uuid-admin-test'].reduce(
        (sanitizedPath, identifier) => sanitizedPath.replaceAll(identifier, ':id'),
        path,
      );
    };

    const measureOpen = async (mode: OpenMeasurement['mode']): Promise<OpenMeasurement> => {
      const requestsByHandle = new Map<Request, MeasuredRequest>();
      const requests: MeasuredRequest[] = [];
      const responseReads: Promise<void>[] = [];

      const onRequest = (request: Request): void => {
        if (!request.url().includes('/api/v1/')) {
          return;
        }

        const measuredRequest: MeasuredRequest = {
          path: sanitizeRequestPath(request.url()),
          method: request.method(),
          status: null,
          bytes: null,
        };
        requestsByHandle.set(request, measuredRequest);
        requests.push(measuredRequest);
      };

      const onResponse = (response: Response): void => {
        const measuredRequest = requestsByHandle.get(response.request());
        if (!measuredRequest) {
          return;
        }

        measuredRequest.status = response.status();
        responseReads.push(
          response
            .body()
            .then((body) => {
              measuredRequest.bytes = body.byteLength;
            })
            .catch(() => {
              measuredRequest.bytes = null;
            }),
        );
      };

      page.on('request', onRequest);
      page.on('response', onResponse);
      const startedAt = Date.now();
      // §9.3 Fila: sin botón «Abrir»; el nombre es el único enlace de la fila.
      await page.getByRole('link', { name: 'Empresa Demo SAS', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Siguiente paso' })).toBeVisible();
      const clickToShellMs = Date.now() - startedAt;
      page.off('request', onRequest);
      page.off('response', onResponse);
      await Promise.all(responseReads);

      return { mode, clickToShellMs, requests };
    };

    await setupCrmMocks(page);
    await setAuthSession(page);
    await page.goto('/dashboard/crm/expedientes');
    await expect(page.getByRole('link', { name: 'Empresa Demo SAS', exact: true })).toBeVisible();

    const cold = await measureOpen('cold');

    await page.goto('/dashboard/crm/expedientes');
    await expect(page.getByRole('link', { name: 'Empresa Demo SAS', exact: true })).toBeVisible();
    const warm = await measureOpen('warm');

    for (const measurement of [cold, warm]) {
      const bootstrapRequests = measurement.requests.filter((request) =>
        request.path.endsWith('/crm/expedientes/:id/bootstrap'),
      );

      expect(bootstrapRequests).toHaveLength(1);
      expect(measurement.requests.some((request) => request.path.includes('/timeline'))).toBe(
        false,
      );
      expect(measurement.requests.some((request) => request.path.includes('/history'))).toBe(false);
      expect(measurement.requests.some((request) => request.path.includes('/wfm/'))).toBe(false);
      expect(measurement.clickToShellMs).toBeGreaterThanOrEqual(0);
      if (bootstrapRequests[0]?.bytes !== null) {
        expect(bootstrapRequests[0]?.bytes).toBeGreaterThan(0);
      }
    }

    console.log(
      `CRM_EXPEDIENTE_PERFORMANCE ${JSON.stringify({
        baselineLcpMs: 2165,
        environment: 'playwright mocked API',
        measurements: [cold, warm].map((measurement) => ({
          mode: measurement.mode,
          clickToShellMs: measurement.clickToShellMs,
          requestCount: measurement.requests.length,
          totalResponseBytes: measurement.requests.every((request) => request.bytes !== null)
            ? measurement.requests.reduce((total, request) => total + (request.bytes ?? 0), 0)
            : null,
          requests: measurement.requests,
        })),
      })}`,
    );
  });

  test('CRM permite crear, listar y abrir detalle del expediente', async ({ page }) => {
    await setupCrmMocks(page);
    await setAuthSession(page);
    await page.goto('/dashboard/crm/expedientes');
    await page.waitForLoadState('networkidle');

    await expect(page.getByRole('heading', { name: 'Oportunidades', exact: true })).toBeVisible();
    // Contrato DS §3.33 (v2.61): sin pestañas, los grupos se eligen en las tarjetas de cifras.
    await expect(
      page.getByRole('group', { name: 'Cifras de oportunidades' }).getByRole('button'),
    ).toHaveCount(4);
    // §9.3: la tarjeta bajo md repite el texto (oculta con CSS); el enlace visible es único.
    await expect(page.getByRole('link', { name: 'Empresa Demo SAS', exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Empresa Demo SAS', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/dashboard/crm/expedientes/${mockExpediente.id}`));
    await expect(page.getByRole('heading', { name: /empresa demo sas/i })).toBeVisible();
    await page.getByRole('tab', { name: 'Gestión' }).click();
    await expect(sectionCard(page, 'identification')).toContainText('1012345678');
  });

  test('admin coordina una instalación desde el detalle CRM', async ({ page }) => {
    const mocks = await setupCrmMocks(page, { installationReady: true });
    await setAuthSession(page);
    await page.goto(`/dashboard/crm/expedientes/${mockExpediente.id}`);

    await page.getByRole('button', { name: 'Agendar ahora' }).click();

    await expect(page).toHaveURL(
      /\/dashboard\/scheduling\/agenda\?source=pending-visits&visitRequestId=vr-crm-001/,
    );
    expect(mocks.getCapturedVisitRequestPayload()).toMatchObject({
      originContext: 'CRM',
      expedienteId: mockExpediente.id,
      workType: 'INSTALLATION',
      latitude: 4.711,
      longitude: -74.0721,
    });
  });

  test('conserva el medio de autorización del expediente al convertirlo y verlo en la ficha 360°', async ({
    page,
  }) => {
    const mocks = await setupCrmMocks(page, {
      installationReady: true,
      privacyConsentConversion: true,
    });
    await setAuthSession(page);
    await page.goto(`/dashboard/crm/expedientes/${mockExpediente.id}`);

    const panel = await openAuthorizations(page);
    await panel.getByRole('button', { name: 'Registrar autorización' }).first().click();
    const channel = page.getByRole('combobox', {
      name: 'Medio por el que la persona otorgó la autorización',
    });
    await channel.click();
    await page.getByRole('option', { name: 'Teléfono', exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Registrar autorización' })
      .getByRole('button', { name: 'Registrar autorización' })
      .click();

    await expect
      .poll(() => mocks.getCapturedConsentPayload())
      .toMatchObject({
        channel: 'TELEFONO',
        legalTextVersion: '3.2',
      });

    const transitionStatus = await page.evaluate(async (expedienteId) => {
      const response = await fetch(`/api/v1/crm/expedientes/${expedienteId}/status`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          'x-tenant-slug': 'isp-demo',
        },
        body: JSON.stringify({ targetStatus: 'LISTO_PARA_INSTALACION' }),
      });
      return response.status;
    }, mockExpediente.id);
    expect(transitionStatus).toBe(200);

    await page.goto('/dashboard/crm/subscribers/sub-privacy-channel-1');
    await expect(page.getByRole('heading', { name: /Ana Pérez/ })).toBeVisible();
    await page.getByRole('tab', { name: 'Cumplimiento' }).click();
    await expect(page.getByText(/Medio: Teléfono/)).toBeVisible();
    expect(mocks.getCapturedConsentPayload()).toMatchObject({ channel: 'TELEFONO' });
  });

  test('CA-LT-09: un usuario comercial captura una autorización con texto Markdown vigente', async ({
    page,
  }) => {
    const mocks = await setupCrmMocks(page, {
      privacyMarkdownText: true,
      role: 'COMMERCIAL',
    });
    await setAuthSession(page, {
      role: 'COMMERCIAL',
      effectivePermissions: [
        'crm.expedientes.list',
        'crm.expedientes.read',
        'crm.expedientes.consents.manage',
        'privacy.read',
      ],
    });
    await page.goto(`/dashboard/crm/expedientes/${mockExpediente.id}`);

    const panel = await openAuthorizations(page);
    // El texto vigente se lee en el diálogo de registro, antes de capturar (1e16ac4d).
    await panel.getByRole('button', { name: 'Registrar autorización' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Registrar autorización' });
    await expect(dialog.getByRole('heading', { name: 'Autorización de prueba' })).toBeVisible();
    await page
      .getByRole('combobox', { name: 'Medio por el que la persona otorgó la autorización' })
      .click();
    await page.getByRole('option', { name: 'Teléfono', exact: true }).click();
    await dialog.getByRole('button', { name: 'Registrar autorización' }).click();

    await expect.poll(mocks.getCapturedConsentPayload).toMatchObject({
      consentType: 'DATA_TREATMENT',
      status: 'ACCEPTED',
      channel: 'TELEFONO',
      legalTextVersion: '3.2',
    });
  });

  test('CRM oculta PII en listados y mantiene detalle operativo', async ({ page }) => {
    await setupCrmMocks(page, { revokedConsent: true });
    await setAuthSession(page);
    await page.goto('/dashboard/crm/expedientes');
    await page.waitForLoadState('networkidle');

    await expect(page.getByText('1012345678')).toHaveCount(0);
    // La fila tiene además «Abrir oportunidad de …» (1e16ac4d); se abre por el nombre.
    await page.getByRole('link', { name: 'Empresa Demo SAS', exact: true }).click();
    await page.getByRole('tab', { name: 'Gestión' }).click();
    await expect(sectionCard(page, 'identification')).toContainText('1012345678');
    await page.getByRole('tab', { name: 'Vista general' }).click();
    await expect(page.getByText('Autorizaciones: se revocó tratamiento de datos')).toBeVisible();
  });

  test('CRM refleja el hardening visual cuando el consentimiento ya fue revocado', async ({
    page,
  }) => {
    await setupCrmMocks(page, { revokedConsent: true });
    await setAuthSession(page);
    await page.goto(`/dashboard/crm/expedientes/${mockExpediente.id}`);
    await page.waitForLoadState('networkidle');

    await expect(page.getByText('Autorizaciones: se revocó tratamiento de datos')).toBeVisible();
    await expect(page.getByText('Tratamiento de datos: Revocada')).toBeVisible();
    await expect(page.getByText(/datos protegidos y consentimientos/i)).toHaveCount(0);
  });

  test('CRM permite registrar intento de contacto y lo refleja en timeline', async ({ page }) => {
    await setupCrmMocks(page);
    await setAuthSession(page);
    await page.goto(`/dashboard/crm/expedientes/${mockExpediente.id}`);
    await page.waitForLoadState('networkidle');

    await page.getByRole('tab', { name: 'Seguimiento', exact: true }).click();
    await page.getByRole('button', { name: /^Registrar (primer )?contacto$/ }).click();
    await expect(page.getByRole('radio', { name: /^Mantener/ })).toBeChecked();
    await page.getByRole('radio', { name: 'Llamada' }).check();
    await page.getByRole('radio', { name: 'Exitoso' }).check();
    await page.getByLabel('Minutos (opcional)').fill('5');
    await page.getByLabel('Notas (opcional)').fill('Seguimiento inicial validado');
    await page.getByRole('button', { name: 'Guardar contacto' }).click();

    await expect(page.getByText(/^Contacto registrado/)).toBeVisible();
    await expect(page.getByRole('region', { name: 'Historial' })).toContainText(
      'Seguimiento inicial validado',
    );
  });

  test('CRM guarda viabilidad tecnica estructurada con candidatas y recomendada', async ({
    page,
  }) => {
    const mocks = await setupCrmMocks(page);
    await setAuthSession(page);
    await page.goto(`/dashboard/crm/expedientes/${mockExpediente.id}`);
    await page.waitForLoadState('networkidle');

    await page.getByRole('tab', { name: 'Gestión' }).click();
    const card = sectionCard(page, 'technical_feasibility');
    await card.getByRole('button', { name: 'Editar Viabilidad técnica' }).click();
    await card.locator('#technical-feasibility').click();
    await page.getByRole('option', { name: 'Viable', exact: true }).click();
    await card.getByRole('checkbox', { name: 'Fibra óptica', exact: true }).check({ force: true });
    await card.getByRole('checkbox', { name: 'Radio enlace', exact: true }).check({ force: true });
    await card.locator('#technical-availableTechnology').click();
    await page.getByRole('option', { name: 'Fibra óptica', exact: true }).click();
    await card.locator('#technical-technicalConfidence').click();
    await page.getByRole('option', { name: 'Alta', exact: true }).click();
    await card.locator('#technical-evaluationSource').click();
    await page.getByRole('option', { name: 'Visita técnica', exact: true }).click();
    await card.getByRole('button', { name: 'Guardar', exact: true }).click();
    await expect(card.getByText(/^(Guardado|Cambios guardados)/)).toBeVisible();

    expect(mocks.getCapturedTechnicalPayload()).toMatchObject({
      feasibility: 'VIABLE',
      candidateTechnologies: ['FIBER', 'RADIO'],
      availableTechnology: 'FIBER',
      technicalConfidence: 'HIGH',
      evaluationSource: 'TECHNICAL_SITE_VISIT',
    });
  });

  test('CRM permite eliminar un soporte cargado por error y reactivar la versión previa', async ({
    page,
  }) => {
    await setupCrmMocks(page);
    await setAuthSession(page);
    await page.goto(`/dashboard/crm/expedientes/${mockExpediente.id}`);
    await page.waitForLoadState('networkidle');

    await page.getByRole('tab', { name: 'Gestión' }).click();
    const card = sectionCard(page, 'document_support');
    await expect(card.getByRole('list', { name: 'Soportes requeridos' })).toBeVisible();
    await expect(card.getByText('documento-vigente.pdf')).toBeVisible();

    const more = card.getByRole('button', { name: 'Más acciones de Cédula de ciudadanía' });
    const deleteCurrent = page.getByRole('menuitem', {
      name: 'Eliminar versión actual de Cédula de ciudadanía',
    });
    await more.click();
    await deleteCurrent.click();
    const confirmation = page.getByRole('alertdialog', { name: 'Eliminar versión' });
    await expect(confirmation).toHaveAccessibleDescription(/documento-vigente\.pdf/);
    await confirmation.getByRole('button', { name: 'Volver' }).click();
    await expect(more).toBeFocused();
    await expect(card.getByText('documento-vigente.pdf')).toBeVisible();
    await more.click();
    await deleteCurrent.click();
    await confirmation.getByRole('button', { name: 'Eliminar versión' }).click();

    await expect(card.getByText('documento-anterior.pdf')).toBeVisible();
    await expect(page.getByText('documento-vigente.pdf')).toHaveCount(0);
    await more.click();
    await expect(page.getByRole('menuitem', { name: 'Ver historial (1)' })).toBeVisible();
  });

  test('CRM detalle carga plan y productos adicionales desde CommercialModule', async ({
    page,
  }) => {
    await setupCrmMocks(page);
    await setAuthSession(page);
    await page.goto(`/dashboard/crm/expedientes/${mockExpediente.id}`);
    await page.waitForLoadState('networkidle');

    await expect(page.getByRole('tab', { name: 'Vista general', exact: true })).toBeVisible();
    await page.getByRole('tab', { name: 'Seguimiento', exact: true }).click();

    await expect(page.getByText('Plan Fibra 500')).toBeVisible();
    await expect(page.getByText('Router WiFi 6')).toBeVisible();
  });

  test('identificacion muestra campos correctos para persona natural en modo lectura', async ({
    page,
  }) => {
    await setupCrmMocks(page);
    await setAuthSession(page);
    await page.goto(`/dashboard/crm/expedientes/${mockExpediente.id}`);
    await page.waitForLoadState('networkidle');

    await page.getByRole('tab', { name: 'Gestión' }).click();
    const card = sectionCard(page, 'identification');
    for (const text of ['Nombres', 'Usuario', 'Apellidos', 'Perez', 'Tipo de documento', 'NIT']) {
      await expect(card.getByText(text, { exact: true })).toBeVisible();
    }

    await card.getByRole('button', { name: 'Editar Identificación' }).click();
    await expect(card.getByLabel('Nombres')).toHaveValue('Usuario');
    await expect(card.getByLabel('Apellidos')).toHaveValue('Perez');
    await expect(card.getByRole('combobox', { name: 'Tipo de documento' })).toContainText('NIT');
  });

  test('identificacion muestra campos correctos para persona juridica en modo lectura', async ({
    page,
  }) => {
    const original = { ...mockExpediente };
    (mockExpediente as any).personType = 'PERSONA_JURIDICA';
    (mockExpediente as any).companyName = 'Empresa Test SAS';
    (mockExpediente as any).primaryContactName = 'Juan Rodriguez';
    (mockExpediente as any).primaryContactRole = 'Gerente comercial';
    (mockExpediente as any).firstName = null;
    (mockExpediente as any).lastName = null;

    await setupCrmMocks(page);
    await setAuthSession(page);
    await page.goto(`/dashboard/crm/expedientes/${mockExpediente.id}`);
    await page.waitForLoadState('networkidle');

    await page.getByRole('tab', { name: 'Gestión' }).click();
    const card = sectionCard(page, 'identification');
    for (const text of [
      'Persona jurídica',
      'Razón social',
      'Empresa Test SAS',
      'Nombre del contacto principal',
      'Cargo del contacto',
    ]) {
      await expect(card.getByText(text, { exact: true })).toBeVisible();
    }

    Object.assign(mockExpediente, original);
  });

  test('permite navegar entre bandejas y llegar al suscriptor convertido', async ({ page }) => {
    await setupCrmMocks(page);
    await setAuthSession(page);
    await page.goto('/dashboard/crm/expedientes');

    // Esperar a que carguen las tarjetas de la lista operativa
    const cards = page.getByRole('group', { name: 'Cifras de oportunidades' });
    await expect(cards.getByRole('button', { name: /^Abiertas/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // §9.3: la tarjeta bajo md repite el texto (oculta con CSS); se consulta el enlace visible.
    await expect(page.getByRole('link', { name: 'Empresa Demo SAS', exact: true })).toBeVisible();

    await cards.getByRole('button', { name: /^En instalación/ }).click();
    await expect(page).toHaveURL(/view=converted/);
    await expect(
      page.getByRole('link', { name: 'Empresa convertida SAS', exact: true }),
    ).toBeVisible();

    // Abrir detalle del expediente convertido
    await page.getByRole('link', { name: 'Empresa convertida SAS', exact: true }).click();

    // La conversión se lee en «Datos del caso», sin aviso propio.
    await expect(page.getByRole('heading', { name: 'Datos del caso' })).toBeVisible();
    await expect(page.getByText('Esta oportunidad ya fue convertida a suscriptor.')).toHaveCount(0);

    // CTA hacia el suscriptor
    await expect(page.getByRole('link', { name: 'Ir al suscriptor' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Ir al suscriptor' })).toHaveAttribute(
      'href',
      '/dashboard/crm/subscribers/sub-1',
    );
  });
});
