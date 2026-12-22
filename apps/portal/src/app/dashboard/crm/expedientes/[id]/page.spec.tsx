import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AccessPermissionKey } from '@iwana/shared';
import * as conversionBanner from '@/components/crm/expedientes/ExpedienteConversionBanner';
import ExpedienteDetailPage from './page';
import { ApiError, crmApi, privacyApi, usersApi } from '@/lib/api-client';
import { EMPTY_LIST_META } from '@/lib/list-meta';
import { createCrmVisitRequestAndRoute } from '@/components/scheduling/visit-request-origin-orchestration';
import { invalidateExpedienteTimelineCache } from '@/components/crm/expedientes/expediente-detail-cache';

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockUsePermissions = jest.fn();
let currentExpedienteId = 'exp-1';
let currentUserRole = 'SALES';

jest.mock('next/navigation', () => ({
  useParams: () => ({ id: currentExpedienteId }),
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () =>
      (router ??= {
        push: mockPush,
        back: mockBack,
      });
  })(),
}));

jest.mock('@/components/scheduling/visit-request-origin-orchestration', () => ({
  createCrmVisitRequestAndRoute: jest.fn(),
  resolveCrmInstallationFieldWork: jest.fn().mockResolvedValue({
    kind: 'none',
    visitRequestId: null,
    scheduleEventId: null,
    activeEventStatus: null,
    scheduledStartAt: null,
    assignedUserId: null,
    href: null,
  }),
}));

jest.mock('@/components/crm/expedientes/useCrmInstallationFieldWork', () => ({
  useCrmInstallationFieldWork: () => ({
    fieldWork: {
      kind: 'none',
      visitRequestId: null,
      scheduleEventId: null,
      activeEventStatus: null,
      scheduledStartAt: null,
      assignedUserId: null,
      href: null,
    },
    isLoading: false,
    error: null,
    load: jest.fn().mockResolvedValue({
      kind: 'none',
      visitRequestId: null,
      scheduleEventId: null,
      activeEventStatus: null,
      scheduledStartAt: null,
      assignedUserId: null,
      href: null,
    }),
  }),
}));

jest.mock('@/components/auth/AuthProvider', () => ({
  // ctx-inestable-intencional: el valor depende de estado mutable que cambia por prueba.
  useAuth: () => ({
    user: {
      id: 'user-1',
      displayName: 'Laura Comercial',
      firstName: 'Laura',
      lastName: 'Comercial',
      role: currentUserRole,
      tenantId: 'tenant-1',
    },
  }),
}));

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockUsePermissions(),
}));

jest.mock('@/components/crm/expedientes/ExpedienteHeader', () => ({
  ExpedienteHeader: ({
    fullName,
    privacyRestricted,
  }: {
    fullName?: string;
    privacyRestricted?: boolean;
  }) => <div>{privacyRestricted ? null : (fullName ?? 'Header expediente')}</div>,
}));

jest.mock('@/components/crm/expedientes/expediente-detail-cache', () => ({
  ...jest.requireActual('@/components/crm/expedientes/expediente-detail-cache'),
  invalidateExpedienteTimelineCache: jest.fn(),
}));

jest.mock('@/components/crm/expedientes/ConsentsPanel', () => ({
  ConsentsPanel: () => <div data-testid="expediente-consents-panel" />,
}));

jest.mock('@/components/crm/expedientes/sections', () => {
  const actual = jest.requireActual('@/components/crm/expedientes/sections');
  return {
    ...actual,
    ExpedienteSections: () => <div>Contenido gestión</div>,
  };
});

jest.mock('@/components/crm/expedientes/sections/ExpedienteSections', () => ({
  ExpedienteSections: ({
    onSaveSection,
    onDraftChange,
    actionMessage,
  }: {
    onSaveSection: (section: string) => void;
    onDraftChange: (field: string, value: string) => void;
    actionMessage?: string | null;
  }) => (
    <div>
      {actionMessage ? <p role="status">{actionMessage}</p> : null}
      <button type="button" onClick={() => onDraftChange('stratum', '')}>
        Elegir Comercial
      </button>
      <button type="button" onClick={() => onDraftChange('stratum', 'none')}>
        Elegir Comercial residencial
      </button>
      <button type="button" onClick={() => onDraftChange('stratum', '4')}>
        Elegir estrato 4
      </button>
      <button type="button" onClick={() => onDraftChange('customerSegment', 'SOHO')}>
        Cambiar tipo de cliente en el borrador
      </button>
      <button type="button" onClick={() => onSaveSection('location')}>
        Guardar dirección
      </button>
      <div>Contenido gestión</div>
      <button type="button" onClick={() => onSaveSection('contact')}>
        Guardar sección
      </button>
      <button type="button" onClick={() => onSaveSection('technical_feasibility')}>
        Guardar viabilidad
      </button>
      <button type="button" onClick={() => onSaveSection('identification')}>
        Guardar identificación
      </button>
    </div>
  ),
}));

jest.mock('@/components/crm/expedientes/SeguimientoTab', () => ({
  SeguimientoTab: () => <div>Contenido seguimiento</div>,
}));

jest.mock('@/components/crm/expedientes/ExpedienteTabsContainer', () => {
  const React = require('react') as typeof import('react');

  return {
    ExpedienteTabsContainer: ({
      defaultTab,
      tabs,
      onTabChange,
    }: {
      defaultTab: string;
      tabs: Array<{ id: string; label: string; content: React.ReactNode }>;
      onTabChange?: (tabId: string) => void | Promise<void>;
    }) => {
      const [activeTab, setActiveTab] = React.useState(defaultTab);
      const currentTab = tabs.find((tab) => tab.id === activeTab) ?? tabs[0];

      return (
        <div>
          <div>
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  void onTabChange?.(tab.id);
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div>{currentTab?.content}</div>
        </div>
      );
    },
  };
});

jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {
    constructor(
      public status = 400,
      public code = 'VALIDATION_ERROR',
      message = 'Error de prueba',
    ) {
      super(message);
    }
    details?: unknown;
  },
  crmApi: {
    getExpediente: jest.fn(),
    getExpedienteBootstrap: jest.fn(),
    getExpedienteTimelinePage: jest.fn(),
    getExpedienteTimeline: jest.fn(),
    getAttribution: jest.fn(),
    getAttributionHistory: jest.fn(),
    getResponsibility: jest.fn(),
    getResponsibilityHistory: jest.fn(),
    transitionExpedienteStatus: jest.fn(),
    retryExpedienteConversion: jest.fn(),
    updateExpedienteSection: jest.fn(),
    reactivateExpediente: jest.fn(),
    listConsents: jest.fn(),
    createConsent: jest.fn(),
    revokeConsent: jest.fn(),
  },
  privacyApi: {
    getCurrentLegalText: jest.fn(),
    listPurposes: jest.fn(),
  },
  commercialApi: {
    searchPlansForPicker: jest.fn(),
    searchAdditionalProductsForPicker: jest.fn(),
    searchAdditionalServicesForPicker: jest.fn(),
    getPlanById: jest.fn(),
    getCatalogItemById: jest.fn(),
  },
  usersApi: {
    list: jest.fn(),
    searchForPicker: jest.fn(),
  },
  mapPickerSearchResponse: ({
    data,
    total,
  }: {
    data: Array<{ id: string; label: string; sublabel?: string | null }>;
    total: number;
  }) => ({ items: data, total }),
}));

const crmApiMock = crmApi as unknown as {
  getExpediente: jest.Mock;
  getExpedienteBootstrap: jest.Mock;
  getExpedienteTimelinePage: jest.Mock;
  getExpedienteTimeline: jest.Mock;
  getAttribution: jest.Mock;
  getAttributionHistory: jest.Mock;
  getResponsibility: jest.Mock;
  getResponsibilityHistory: jest.Mock;
  transitionExpedienteStatus: jest.Mock;
  retryExpedienteConversion: jest.Mock;
  updateExpedienteSection: jest.Mock;
  reactivateExpediente: jest.Mock;
  listConsents: jest.Mock;
  createConsent: jest.Mock;
  revokeConsent: jest.Mock;
};

const usersApiMock = usersApi as unknown as {
  list: jest.Mock;
  searchForPicker: jest.Mock;
};

const createCrmVisitRequestAndRouteMock = jest.mocked(createCrmVisitRequestAndRoute);

function buildExpediente(overrides: Record<string, unknown> = {}) {
  return {
    id: 'exp-1',
    tenantId: 'tenant-1',
    status: 'NUEVO_POTENCIAL',
    privacyRestricted: false,
    privacyMarks: [],
    anonymizedAt: null,
    anonymizedRequestId: null,
    previousStatus: null,
    assignedTo: null,
    dataConsentRevoked: false,
    statusChangedAt: '2026-06-01T10:00:00.000Z',
    discardReason: null,
    fullName: 'Juan Perez',
    documentType: 'CC',
    documentNumber: '123456789',
    personType: 'PERSONA_NATURAL',
    firstName: 'Juan',
    lastName: 'Perez',
    phonePrimaryEncrypted: null,
    phonePrimary: '3001234567',
    emailPrimaryEncrypted: null,
    emailPrimary: 'juan@example.com',
    address: 'Calle 1',
    municipality: 'EL_COLEGIO',
    department: 'CUNDINAMARCA',
    postalCode: '252601',
    stratum: 3,
    source: 'WEB',
    acquisitionChannel: 'WEB',
    sourceDetail: 'Formulario web',
    interestedPlanId: null,
    additionalProductIds: [],
    additionalServiceIds: [],
    completenessCommercial: 40,
    completenessLegal: 30,
    completenessTechnical: 20,
    completenessOperational: 10,
    completenessOverall: 30,
    pipelineProgress: 30,
    subscriberSummary: null,
    createdAt: '2026-06-01T10:00:00.000Z',
    updatedAt: '2026-06-02T10:00:00.000Z',
    ...overrides,
  };
}

function buildExpedienteResponse(overrides: Record<string, unknown> = {}) {
  return {
    data: buildExpediente(),
    completeness: {
      commercial: 40,
      legal: 30,
      technical: 20,
      operational: 10,
      overall: 30,
      sectionCompleteness: [
        {
          key: 'identification',
          label: 'Identificación',
          percentage: 100,
          completedFields: 4,
          totalFields: 4,
          missingFields: [],
        },
      ],
      installationReadiness: {
        status: 'NOT_READY',
        canTransition: false,
        title: 'No listo para instalación',
        message: 'Completa viabilidad técnica.',
      },
      missingRequirements: [
        {
          sectionKey: 'contact',
          sectionLabel: 'Contacto',
          fieldKey: 'phonePrimary',
          fieldLabel: 'Teléfono primario',
        },
      ],
    },
    pipelineRecommendation: {
      currentStatus: 'NUEVO_POTENCIAL',
      suggestedStatus: 'PRECALIFICADO',
      recommendationReason: 'Completa validación de contacto para avanzar.',
      blockingRequirements: [
        {
          sectionKey: 'contact',
          sectionLabel: 'Contacto',
          fieldKey: 'phonePrimary',
          fieldLabel: 'Teléfono primario',
        },
      ],
      informationalRequirements: [
        {
          sectionKey: 'technical_feasibility',
          sectionLabel: 'Viabilidad técnica',
          fieldKey: 'coverageResult',
          fieldLabel: 'Resultado cobertura',
        },
      ],
    },
    ...overrides,
  };
}

function buildExpedienteBootstrapResponse(
  overrides: Record<string, unknown> = {},
  expedienteOverrides: Record<string, unknown> = {},
) {
  const heavyResponse = buildExpedienteResponse();
  return {
    data: {
      expediente: {
        id: 'exp-1',
        status: 'NUEVO_POTENCIAL',
        privacyRestricted: false,
        privacyMarks: [],
        anonymizedAt: null,
        anonymizedRequestId: null,
        previousStatus: null,
        statusChangedAt: '2026-06-01T10:00:00.000Z',
        createdAt: '2026-06-01T10:00:00.000Z',
        updatedAt: '2026-06-02T10:00:00.000Z',
        fullName: 'Juan Perez',
        documentType: 'CC',
        personType: 'PERSONA_NATURAL',
        dataConsentRevoked: false,
        hasLocation: true,
        source: 'WEB',
        acquisitionChannel: 'WEB',
        interestedPlanId: null,
        additionalProductIds: [],
        additionalServiceIds: [],
        ...expedienteOverrides,
      },
      completeness: heavyResponse.completeness,
      pipelineRecommendation: heavyResponse.pipelineRecommendation,
      operationalMetadata: {
        createdBy: { userId: 'user-1', name: 'Laura Comercial' },
        lastEditedBy: { userId: 'user-1', name: 'Laura Comercial' },
        lastActivityAt: '2026-06-02T10:00:00.000Z',
      },
      currentAttribution: null,
      responsibility: null,
      subscriberSummary: null,
      conversionFailure: null,
      ...overrides,
    },
  };
}

// Conjunto vacío = permisos sin resolver: los grupos de campos no se restringen (subscriber-field-access).
const NO_RESOLVED_PERMISSIONS = new Set<string>();

describe('ExpedienteDetailPage', () => {
  beforeEach(() => {
    // KeyFactsPanel decide su ubicación en el DOM con matchMedia (breakpoint lg).
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: jest.fn(),
        removeListener: jest.fn(),
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
        dispatchEvent: jest.fn(),
      }),
    });
    jest.clearAllMocks();
    currentExpedienteId = 'exp-1';
    currentUserRole = 'SALES';
    mockUsePermissions.mockReturnValue({
      status: 'ready',
      effectivePermissions: NO_RESOLVED_PERMISSIONS,
      hasPermission: (permission: AccessPermissionKey) =>
        permission === AccessPermissionKey.CRM_EXPEDIENTES_MANAGE ||
        permission === AccessPermissionKey.CRM_EXPEDIENTES_TRANSITION ||
        permission === AccessPermissionKey.CRM_EXPEDIENTES_RETRY_CONVERSION,
    });

    crmApiMock.getExpediente.mockResolvedValue(buildExpedienteResponse());
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(buildExpedienteBootstrapResponse());
    crmApiMock.getExpedienteTimeline.mockResolvedValue({
      data: {
        changes: [],
        activities: [],
        metadata: {
          createdBy: { userId: 'user-1', name: 'Laura Comercial' },
          lastEditedBy: { userId: 'user-1', name: 'Laura Comercial' },
          lastActivityAt: '2026-06-02T10:00:00.000Z',
        },
      },
    });
    crmApiMock.getAttribution.mockResolvedValue({ data: null });
    crmApiMock.getAttributionHistory.mockResolvedValue({ data: [] });
    crmApiMock.getResponsibility.mockResolvedValue({ data: null });
    crmApiMock.getResponsibilityHistory.mockResolvedValue({ data: [] });
    crmApiMock.transitionExpedienteStatus.mockResolvedValue({ data: {}, transitionWarning: null });
    crmApiMock.retryExpedienteConversion.mockResolvedValue({
      retried: true,
      resolved: true,
      eventName: 'crm.expediente.ready-for-installation',
    });
    crmApiMock.listConsents.mockResolvedValue({ data: [] });
    jest.mocked(privacyApi.listPurposes).mockResolvedValue([
      { purpose: 'TRATAMIENTO_CONTRACTUAL', enabled: true },
      { purpose: 'CONTACTO_COMERCIAL', enabled: true },
    ]);
    jest.mocked(privacyApi.getCurrentLegalText).mockResolvedValue({
      id: 'legal-text-1',
      type: 'AUTORIZACION',
      sha256: 'a'.repeat(64),
      version: 'v1.0',
      content: 'Texto de autorización vigente',
      format: 'PLAIN',
      isCurrent: true,
      publishedAt: '2026-10-14T00:00:00.000Z',
      url: null,
    });
    jest.mocked(invalidateExpedienteTimelineCache).mockClear();

    usersApiMock.list.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
    });
    usersApiMock.searchForPicker.mockResolvedValue({ data: [], total: 0 });
  });

  it('renderiza la acción recomendada con bloqueantes y recomendados', async () => {
    render(<ExpedienteDetailPage />);

    await waitFor(() => {
      expect(screen.getByText('Acción recomendada ahora')).toBeInTheDocument();
    });

    expect(screen.getByTestId('expediente-consents-panel')).toBeInTheDocument();
    expect(screen.getByText(/Avanzar a Precalificado/i)).toBeInTheDocument();
    expect(screen.getByText(/Bloqueantes para avanzar: 1/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Contacto: Teléfono primario/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Recomendado para cerrar mejor: 1 pendiente/i)).toBeInTheDocument();
    expect(screen.getByText('Ubicación registrada')).toBeInTheDocument();
    expect(screen.getByText('La dirección exacta se consulta en Gestión.')).toBeInTheDocument();
    expect(screen.queryByText('Calle 1')).not.toBeInTheDocument();
  });

  it('muestra el copy exacto de R8 cuando no hay autorización de tratamiento', async () => {
    const completeness = {
      ...buildExpedienteResponse().completeness,
      installationReadiness: {
        status: 'READY_COMPLETE' as const,
        canTransition: true,
        title: 'Listo para instalación',
        message: 'La oportunidad puede avanzar.',
      },
    };
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(
      buildExpedienteBootstrapResponse({ completeness }, { status: 'EN_COTIZACION' }),
    );
    crmApiMock.transitionExpedienteStatus.mockRejectedValue(
      new ApiError(422, 'EXPEDIENTE_DATA_AUTHORIZATION_REQUIRED', 'Se requiere autorización'),
    );

    render(<ExpedienteDetailPage />);

    await screen.findByRole('button', { name: 'Aplicar transición' });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar transición' }));

    await waitFor(() => expect(crmApiMock.transitionExpedienteStatus).toHaveBeenCalled());
    expect(crmApiMock.transitionExpedienteStatus).toHaveBeenCalledWith('exp-1', {
      targetStatus: 'LISTO_PARA_INSTALACION',
    });
    expect(
      await screen.findByText(
        'Para pasar a Listo para instalación, registra la autorización de tratamiento de datos en Consentimientos.',
      ),
    ).toBeInTheDocument();
  });

  it('reintenta la conversión y vuelve a cargar el bootstrap', async () => {
    currentUserRole = 'ADMIN';
    const failure = {
      eventName: 'crm.expediente.ready-for-installation',
      errorCode: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED',
      attempts: 1,
      lastFailedAt: '2026-10-15T12:00:00.000Z',
    };
    crmApiMock.getExpedienteBootstrap
      .mockResolvedValueOnce(
        buildExpedienteBootstrapResponse(
          { conversionFailure: failure },
          {
            status: 'LISTO_PARA_INSTALACION',
          },
        ),
      )
      .mockResolvedValueOnce(
        buildExpedienteBootstrapResponse(
          { conversionFailure: null },
          { status: 'INSTALACION_AGENDADA' },
        ),
      );

    render(<ExpedienteDetailPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar conversión' }));

    await waitFor(() => {
      expect(crmApiMock.retryExpedienteConversion).toHaveBeenCalledWith('exp-1');
      expect(crmApiMock.getExpedienteBootstrap).toHaveBeenCalledTimes(2);
    });
    expect(crmApiMock.getExpedienteBootstrap.mock.invocationCallOrder[1]).toBeGreaterThan(
      crmApiMock.retryExpedienteConversion.mock.invocationCallOrder[0]!,
    );
    expect(
      screen.queryByText(
        'No se creó el suscriptor: falta la autorización de tratamiento de datos. Regístrala en Consentimientos y vuelve a intentarlo.',
      ),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText('Esta oportunidad ya fue convertida a suscriptor.'),
    ).toBeInTheDocument();
  });

  it.each(['SALES', 'SUPPORT', 'TECHNICIAN'])(
    'muestra el motivo y el siguiente paso a %s con todas las claves salvo crm.expedientes.retry_conversion',
    async (role) => {
      currentUserRole = role;
      const hasPermission = jest.fn(
        (permission: AccessPermissionKey) =>
          permission !== AccessPermissionKey.CRM_EXPEDIENTES_RETRY_CONVERSION,
      );
      mockUsePermissions.mockReturnValue({
        status: 'ready',
        effectivePermissions: NO_RESOLVED_PERMISSIONS,
        hasPermission,
      });
      crmApiMock.getExpedienteBootstrap.mockResolvedValue(
        buildExpedienteBootstrapResponse(
          {
            conversionFailure: {
              eventName: 'crm.expediente.ready-for-installation',
              errorCode: 'CONVERSION_FAILED',
              attempts: 1,
              lastFailedAt: '2026-10-15T12:00:00.000Z',
            },
          },
          { status: 'LISTO_PARA_INSTALACION' },
        ),
      );

      render(<ExpedienteDetailPage />);

      expect(await screen.findByText('Hay una conversión pendiente')).toBeInTheDocument();
      expect(
        screen.getByText('Pide a un administrador que reintente la conversión.'),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Reintentar conversión' }),
      ).not.toBeInTheDocument();
      expect(crmApiMock.retryExpedienteConversion).not.toHaveBeenCalled();
    },
  );

  it.each(['ADMIN', 'SYSTEM_ADMIN'])(
    'ofrece el reintento a %s cuando tiene crm.expedientes.retry_conversion',
    async (role) => {
      currentUserRole = role;
      const hasPermission = jest.fn(
        (permission: AccessPermissionKey) =>
          permission === AccessPermissionKey.CRM_EXPEDIENTES_RETRY_CONVERSION,
      );
      mockUsePermissions.mockReturnValue({
        status: 'ready',
        effectivePermissions: NO_RESOLVED_PERMISSIONS,
        hasPermission,
      });
      crmApiMock.getExpedienteBootstrap.mockResolvedValue(
        buildExpedienteBootstrapResponse(
          {
            conversionFailure: {
              eventName: 'crm.expediente.ready-for-installation',
              errorCode: 'CONVERSION_FAILED',
              attempts: 1,
              lastFailedAt: '2026-10-15T12:00:00.000Z',
            },
          },
          { status: 'LISTO_PARA_INSTALACION' },
        ),
      );

      render(<ExpedienteDetailPage />);

      expect(
        await screen.findByRole('button', { name: 'Reintentar conversión' }),
      ).toBeInTheDocument();
      expect(hasPermission).toHaveBeenCalledWith(
        AccessPermissionKey.CRM_EXPEDIENTES_RETRY_CONVERSION,
      );
    },
  );

  it('oculta el reintento al administrador si falta crm.expedientes.retry_conversion', async () => {
    currentUserRole = 'ADMIN';
    const hasPermission = jest.fn().mockReturnValue(false);
    mockUsePermissions.mockReturnValue({
      status: 'ready',
      effectivePermissions: NO_RESOLVED_PERMISSIONS,
      hasPermission,
    });
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(
      buildExpedienteBootstrapResponse(
        {
          conversionFailure: {
            eventName: 'crm.expediente.ready-for-installation',
            errorCode: 'CONVERSION_FAILED',
            attempts: 1,
            lastFailedAt: '2026-10-15T12:00:00.000Z',
          },
        },
        { status: 'LISTO_PARA_INSTALACION' },
      ),
    );

    render(<ExpedienteDetailPage />);

    expect(await screen.findByText('Hay una conversión pendiente')).toBeInTheDocument();
    expect(
      screen.getByText('Pide a un administrador que reintente la conversión.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reintentar conversión' })).not.toBeInTheDocument();
    expect(hasPermission).toHaveBeenCalledWith(
      AccessPermissionKey.CRM_EXPEDIENTES_RETRY_CONVERSION,
    );
    expect(crmApiMock.retryExpedienteConversion).not.toHaveBeenCalled();
  });

  it('ignora una invocación del reintento sin crm.expedientes.retry_conversion', async () => {
    currentUserRole = 'ADMIN';
    mockUsePermissions.mockReturnValue({
      status: 'ready',
      effectivePermissions: NO_RESOLVED_PERMISSIONS,
      hasPermission: (permission: AccessPermissionKey) =>
        permission !== AccessPermissionKey.CRM_EXPEDIENTES_RETRY_CONVERSION,
    });
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(
      buildExpedienteBootstrapResponse(
        {
          conversionFailure: {
            eventName: 'crm.expediente.ready-for-installation',
            errorCode: 'CONVERSION_FAILED',
            attempts: 1,
            lastFailedAt: '2026-10-15T12:00:00.000Z',
          },
        },
        { status: 'LISTO_PARA_INSTALACION' },
      ),
    );
    const bannerSpy = jest
      .spyOn(conversionBanner, 'ExpedienteConversionBanner')
      .mockImplementation(({ onRetryConversion }) => (
        <button type="button" onClick={onRetryConversion}>
          Invocar el callback de prueba
        </button>
      ));

    try {
      render(<ExpedienteDetailPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'Invocar el callback de prueba' }));

      expect(crmApiMock.retryExpedienteConversion).not.toHaveBeenCalled();
    } finally {
      bannerSpy.mockRestore();
    }
  });

  it('muestra un error fijo si falla el reintento y logra actualizar el bootstrap', async () => {
    currentUserRole = 'ADMIN';
    const failure = {
      eventName: 'crm.expediente.ready-for-installation',
      errorCode: 'CONVERSION_FAILED',
      attempts: 1,
      lastFailedAt: '2026-10-15T12:00:00.000Z',
    };
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(
      buildExpedienteBootstrapResponse(
        { conversionFailure: failure },
        { status: 'LISTO_PARA_INSTALACION' },
      ),
    );
    crmApiMock.retryExpedienteConversion.mockRejectedValue(new Error('respuesta interna'));

    render(<ExpedienteDetailPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar conversión' }));

    expect(
      await screen.findByText('No fue posible reintentar la conversión. Intenta de nuevo.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('respuesta interna')).not.toBeInTheDocument();
  });

  it('muestra un error fijo cuando falla la recarga posterior al reintento', async () => {
    currentUserRole = 'ADMIN';
    const failure = {
      eventName: 'crm.expediente.ready-for-installation',
      errorCode: 'CONVERSION_FAILED',
      attempts: 1,
      lastFailedAt: '2026-10-15T12:00:00.000Z',
    };
    crmApiMock.getExpedienteBootstrap
      .mockResolvedValueOnce(
        buildExpedienteBootstrapResponse(
          { conversionFailure: failure },
          { status: 'LISTO_PARA_INSTALACION' },
        ),
      )
      .mockRejectedValueOnce(new Error('respuesta interna'));

    render(<ExpedienteDetailPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar conversión' }));

    expect(
      await screen.findAllByText('No fue posible actualizar la información de la oportunidad.'),
    ).not.toHaveLength(0);
    expect(screen.queryByText('respuesta interna')).not.toBeInTheDocument();
  });

  it('ignora un segundo intento mientras el primero sigue en curso', async () => {
    currentUserRole = 'ADMIN';
    const failure = {
      eventName: 'crm.expediente.ready-for-installation',
      errorCode: 'CONVERSION_FAILED',
      attempts: 1,
      lastFailedAt: '2026-10-15T12:00:00.000Z',
    };
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(
      buildExpedienteBootstrapResponse(
        { conversionFailure: failure },
        { status: 'LISTO_PARA_INSTALACION' },
      ),
    );
    let resolveRetry!: (value: { retried: boolean; resolved: boolean; eventName: string }) => void;
    crmApiMock.retryExpedienteConversion.mockReturnValue(
      new Promise((resolve) => {
        resolveRetry = resolve;
      }),
    );

    render(<ExpedienteDetailPage />);
    const retryButton = await screen.findByRole('button', { name: 'Reintentar conversión' });
    fireEvent.click(retryButton);
    await waitFor(() => expect(retryButton).toBeDisabled());

    retryButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(crmApiMock.retryExpedienteConversion).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveRetry({ retried: true, resolved: false, eventName: failure.eventName });
    });
    await waitFor(() => expect(retryButton).not.toBeDisabled());
  });

  it('define bootstrap como contrato inicial y no carga historiales al abrir el detalle', async () => {
    render(<ExpedienteDetailPage />);

    await waitFor(() => {
      expect(screen.getByText('Acción recomendada ahora')).toBeInTheDocument();
    });

    expect(crmApiMock.getExpedienteBootstrap).toHaveBeenCalledWith('exp-1');
    expect(crmApiMock.getExpedienteBootstrap).toHaveBeenCalledTimes(1);
    expect(crmApiMock.getExpediente).not.toHaveBeenCalled();
    expect(crmApiMock.getExpedienteTimeline).not.toHaveBeenCalled();
    expect(crmApiMock.getAttribution).not.toHaveBeenCalled();
    expect(crmApiMock.getAttributionHistory).not.toHaveBeenCalled();
    expect(crmApiMock.getResponsibility).not.toHaveBeenCalled();
    expect(crmApiMock.getResponsibilityHistory).not.toHaveBeenCalled();
  });

  it('bloquea un bootstrap sin privacyRestricted y no muestra datos personales', async () => {
    const bootstrap = buildExpedienteBootstrapResponse({}, { fullName: 'SYNTHETIC_PERSONAL_NAME' });
    const { privacyRestricted: _privacyRestricted, ...expediente } = bootstrap.data.expediente;
    crmApiMock.getExpedienteBootstrap.mockResolvedValue({
      ...bootstrap,
      data: { ...bootstrap.data, expediente },
    });

    render(<ExpedienteDetailPage />);

    expect(await screen.findByText('Datos bloqueados')).toBeInTheDocument();
    expect(screen.queryByText('SYNTHETIC_PERSONAL_NAME')).not.toBeInTheDocument();
    expect(crmApiMock.getExpediente).not.toHaveBeenCalled();
  });

  it('conserva dataConsentRevoked desde bootstrap sin cargar el detalle pesado', async () => {
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(
      buildExpedienteBootstrapResponse({}, { dataConsentRevoked: true }),
    );

    render(<ExpedienteDetailPage />);

    await waitFor(() => {
      expect(
        screen.getByText('El consentimiento de tratamiento de datos fue revocado.'),
      ).toBeInTheDocument();
    });
    expect(crmApiMock.getExpediente).not.toHaveBeenCalled();
  });

  it('conserva el consentimiento del bootstrap cuando el detalle legacy no lo trae', async () => {
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(
      buildExpedienteBootstrapResponse({}, { dataConsentRevoked: true }),
    );
    crmApiMock.getExpediente.mockResolvedValue(
      buildExpedienteResponse({
        data: buildExpediente({ dataConsentRevoked: undefined }),
      }),
    );

    render(<ExpedienteDetailPage />);

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Gestión' })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Gestión' }));

    await waitFor(() => expect(screen.getByText('Contenido gestión')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Vista general' }));
    expect(
      screen.getByText('El consentimiento de tratamiento de datos fue revocado.'),
    ).toBeInTheDocument();
  });

  it('abre Seguimiento usando el bootstrap sin solicitar el detalle legacy', async () => {
    render(<ExpedienteDetailPage />);

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Seguimiento' })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Seguimiento' }));

    await waitFor(() => expect(screen.getByText('Contenido seguimiento')).toBeInTheDocument());
    expect(crmApiMock.getExpediente).not.toHaveBeenCalled();
    expect(crmApiMock.getExpedienteTimelinePage).not.toHaveBeenCalled();
    expect(crmApiMock.getExpedienteTimeline).not.toHaveBeenCalled();
    expect(crmApiMock.getAttributionHistory).not.toHaveBeenCalled();
    expect(crmApiMock.getResponsibilityHistory).not.toHaveBeenCalled();
  });

  it('carga Gestión y Seguimiento bajo demanda una sola vez por pestaña', async () => {
    render(<ExpedienteDetailPage />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Vista general' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Gestión' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Seguimiento' })).toBeInTheDocument();
    });

    expect(screen.getByText('Acción recomendada ahora')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Gestión' }));
    await waitFor(() => {
      expect(screen.getByText('Contenido gestión')).toBeInTheDocument();
    });
    expect(crmApiMock.getExpediente).toHaveBeenCalledTimes(1);
    expect(crmApiMock.getExpedienteTimeline).not.toHaveBeenCalled();
    expect(crmApiMock.getAttributionHistory).not.toHaveBeenCalled();
    expect(crmApiMock.getResponsibilityHistory).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Seguimiento' }));
    await waitFor(() => {
      expect(screen.getByText('Contenido seguimiento')).toBeInTheDocument();
    });
    expect(crmApiMock.getExpediente).toHaveBeenCalledTimes(1);
    expect(crmApiMock.getExpedienteTimelinePage).not.toHaveBeenCalled();
    expect(crmApiMock.getExpedienteTimeline).not.toHaveBeenCalled();
    expect(crmApiMock.getAttributionHistory).not.toHaveBeenCalled();
    expect(crmApiMock.getResponsibilityHistory).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Gestión' }));
    fireEvent.click(screen.getByRole('button', { name: 'Seguimiento' }));
    expect(crmApiMock.getExpediente).toHaveBeenCalledTimes(1);
    expect(crmApiMock.getExpedienteTimelinePage).not.toHaveBeenCalled();
    expect(crmApiMock.getExpedienteTimeline).not.toHaveBeenCalled();
    expect(crmApiMock.getAttributionHistory).not.toHaveBeenCalled();
    expect(crmApiMock.getResponsibilityHistory).not.toHaveBeenCalled();
  });

  it('muestra error de una pestaña y permite reintentar sin exponer el error técnico', async () => {
    crmApiMock.getExpediente
      .mockRejectedValueOnce(new Error('detalle interno no visible'))
      .mockResolvedValueOnce(buildExpedienteResponse());

    render(<ExpedienteDetailPage />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Gestión' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Gestión' }));

    await waitFor(() => {
      expect(screen.getByText('No fue posible cargar esta sección')).toBeInTheDocument();
    });
    expect(screen.queryByText('detalle interno no visible')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await waitFor(() => {
      expect(screen.getByText('Contenido gestión')).toBeInTheDocument();
    });
  });

  it('no confirma una actualización cuando falla la recarga del bootstrap', async () => {
    crmApiMock.getExpedienteBootstrap
      .mockResolvedValueOnce(buildExpedienteBootstrapResponse())
      .mockRejectedValueOnce(new Error('respuesta técnica no visible'));
    crmApiMock.transitionExpedienteStatus.mockResolvedValue({
      data: {},
      transitionWarning: null,
    });

    render(<ExpedienteDetailPage />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Aplicar sugerencia' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar sugerencia' }));

    await waitFor(() => {
      expect(
        screen.getByText('No fue posible actualizar la información de la oportunidad.'),
      ).toBeInTheDocument();
    });
    expect(screen.queryByText('Transición aplicada correctamente.')).not.toBeInTheDocument();
  });

  it('al volver a la pestaña relee una sola vez y pinta la etapa y el aviso de instalación', async () => {
    crmApiMock.getExpedienteBootstrap
      .mockResolvedValueOnce(
        buildExpedienteBootstrapResponse({}, { status: 'INSTALACION_AGENDADA' }),
      )
      .mockResolvedValue(
        buildExpedienteBootstrapResponse(
          {
            installationVisitNotice: {
              reason: 'La visita se canceló.',
              occurredAt: '2026-10-15T12:00:00.000Z',
            },
          },
          { status: 'LISTO_PARA_INSTALACION' },
        ),
      );

    render(<ExpedienteDetailPage />);
    await screen.findByText('Instalación agendada', { selector: 'span' });

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });

    expect(await screen.findByText('La instalación quedó pendiente')).toBeInTheDocument();
    expect(screen.getByText('Listo para instalación', { selector: 'span' })).toBeInTheDocument();
    expect(crmApiMock.getExpedienteBootstrap).toHaveBeenCalledTimes(2);
  });

  it('al volver con otra etapa descarta el motivo escrito para el destino anterior', async () => {
    crmApiMock.getExpedienteBootstrap
      .mockResolvedValueOnce(
        buildExpedienteBootstrapResponse({}, { status: 'INSTALACION_AGENDADA' }),
      )
      .mockResolvedValue(
        buildExpedienteBootstrapResponse({}, { status: 'LISTO_PARA_INSTALACION' }),
      );

    render(<ExpedienteDetailPage />);
    fireEvent.change(await screen.findByLabelText('Motivo (opcional)'), {
      target: { value: 'Contexto del destino anterior' },
    });

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });

    await screen.findByText('Listo para instalación', { selector: 'span' });
    expect(screen.getByLabelText('Motivo (opcional)')).toHaveValue('');
  });

  it('al volver a la pestaña no pierde lo escrito sin guardar', async () => {
    render(<ExpedienteDetailPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Gestión' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Elegir estrato 4' }));

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(crmApiMock.getExpediente).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('button', { name: 'Guardar dirección' }));

    await waitFor(() => {
      expect(crmApiMock.updateExpedienteSection).toHaveBeenCalledWith(
        'exp-1',
        'location',
        expect.objectContaining({ stratum: '4' }),
      );
    });
  });

  it('descarta bootstrap obsoleto y limpia la vista al cambiar de expediente', async () => {
    const resolvers = new Map<
      string,
      (value: ReturnType<typeof buildExpedienteBootstrapResponse>) => void
    >();
    crmApiMock.getExpedienteBootstrap.mockImplementation(
      (expedienteId: string) =>
        new Promise((resolve) => {
          resolvers.set(expedienteId, resolve);
        }),
    );

    const { rerender } = render(<ExpedienteDetailPage />);
    currentExpedienteId = 'exp-2';
    rerender(<ExpedienteDetailPage />);

    await act(async () => {
      resolvers.get('exp-2')?.(
        buildExpedienteBootstrapResponse({}, { fullName: 'Oportunidad nueva' }),
      );
    });
    await waitFor(() => expect(screen.getByText('Oportunidad nueva')).toBeInTheDocument());

    await act(async () => {
      resolvers.get('exp-1')?.(
        buildExpedienteBootstrapResponse({}, { fullName: 'Oportunidad vieja' }),
      );
    });
    expect(screen.getByText('Oportunidad nueva')).toBeInTheDocument();
    expect(screen.queryByText('Oportunidad vieja')).not.toBeInTheDocument();
  });

  it('solo permite que la última recarga del mismo expediente escriba', async () => {
    const refreshResolvers: Array<
      (value: ReturnType<typeof buildExpedienteBootstrapResponse>) => void
    > = [];
    let bootstrapCalls = 0;
    crmApiMock.getExpedienteBootstrap.mockImplementation(() => {
      bootstrapCalls += 1;
      if (bootstrapCalls === 1) {
        return Promise.resolve(buildExpedienteBootstrapResponse());
      }
      return new Promise((resolve) => refreshResolvers.push(resolve));
    });
    crmApiMock.transitionExpedienteStatus.mockResolvedValue({ data: {}, transitionWarning: null });

    render(<ExpedienteDetailPage />);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Aplicar sugerencia' })).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Aplicar sugerencia' }));
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar sugerencia' }));
    await waitFor(() => expect(refreshResolvers).toHaveLength(2));

    await act(async () => {
      refreshResolvers[0]?.(buildExpedienteBootstrapResponse({}, { fullName: 'Respuesta vieja' }));
    });
    expect(screen.queryByText('Respuesta vieja')).not.toBeInTheDocument();

    await act(async () => {
      refreshResolvers[1]?.(buildExpedienteBootstrapResponse({}, { fullName: 'Respuesta nueva' }));
    });
    await waitFor(() => expect(screen.getByText('Respuesta nueva')).toBeInTheDocument());
  });

  it('invalida la carga de una pestaña al cambiar y permite reintentar al volver', async () => {
    let resolveGestion: ((value: ReturnType<typeof buildExpedienteResponse>) => void) | undefined;
    crmApiMock.getExpediente.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveGestion = resolve;
        }),
    );

    render(<ExpedienteDetailPage />);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Gestión' })).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Gestión' }));
    await waitFor(() => expect(crmApiMock.getExpediente).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Seguimiento' }));
    await waitFor(() => expect(screen.getByText('Contenido seguimiento')).toBeInTheDocument());

    await act(async () => {
      resolveGestion?.(buildExpedienteResponse());
    });
    expect(crmApiMock.getExpediente).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Gestión' }));
    await waitFor(() => expect(screen.getByText('Contenido gestión')).toBeInTheDocument());
    expect(crmApiMock.getExpediente).toHaveBeenCalledTimes(2);
  });

  it('aplica la sugerencia de transición', async () => {
    render(<ExpedienteDetailPage />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Aplicar sugerencia' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Aplicar sugerencia' }));

    await waitFor(() => {
      expect(crmApiMock.transitionExpedienteStatus).toHaveBeenCalledWith(
        'exp-1',
        expect.objectContaining({ targetStatus: 'PRECALIFICADO' }),
      );
    });
    expect(invalidateExpedienteTimelineCache).toHaveBeenCalledWith('tenant-id:tenant-1', 'exp-1');
  });

  it('sin crm.expedientes.transition no ofrece cambiar el estado ni aplicar la sugerencia', async () => {
    mockUsePermissions.mockReturnValue({
      status: 'ready',
      effectivePermissions: NO_RESOLVED_PERMISSIONS,
      hasPermission: (permission: AccessPermissionKey) =>
        permission === AccessPermissionKey.CRM_EXPEDIENTES_MANAGE,
    });
    render(<ExpedienteDetailPage />);

    expect(
      await screen.findByText(
        'Tu perfil no permite cambiar el estado comercial de la oportunidad.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Aplicar sugerencia' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Aplicar transición' })).not.toBeInTheDocument();
  });

  describe('cierre excepcional a «Cliente activo» (R3, CA4)', () => {
    const PENDING_SUBSCRIBER = {
      id: 'subscriber-pending',
      status: 'PROSPECT',
      fullName: 'Juan Perez',
      activationRequirements: { fiscalMissing: ['VAT_RESPONSIBILITY'], contactMissing: false },
    };
    const BASE_PERMISSIONS = [
      AccessPermissionKey.CRM_EXPEDIENTES_MANAGE,
      AccessPermissionKey.CRM_EXPEDIENTES_TRANSITION,
      AccessPermissionKey.CRM_EXPEDIENTES_RETRY_CONVERSION,
    ];

    function mockPermissions(...extra: AccessPermissionKey[]) {
      mockUsePermissions.mockReturnValue({
        status: 'ready',
        effectivePermissions: NO_RESOLVED_PERMISSIONS,
        hasPermission: (permission: AccessPermissionKey) =>
          BASE_PERMISSIONS.includes(permission) || extra.includes(permission),
      });
    }

    function mockBootstrap(
      overrides: Record<string, unknown> = {},
      status: string = 'INSTALACION_AGENDADA',
    ) {
      crmApiMock.getExpedienteBootstrap.mockResolvedValue(
        buildExpedienteBootstrapResponse(
          { subscriberSummary: PENDING_SUBSCRIBER, ...overrides },
          { status },
        ),
      );
      crmApiMock.getExpediente.mockResolvedValue(
        buildExpedienteResponse({ data: buildExpediente({ status }) }),
      );
    }

    async function openCloseDialog() {
      render(<ExpedienteDetailPage />);
      await waitFor(() => expect(screen.getByLabelText('Nuevo estado')).toBeInTheDocument());
      fireEvent.click(screen.getByRole('button', { name: 'Aplicar transición' }));
      return screen.findByRole('dialog', { name: 'Cerrar como cliente activo' });
    }

    function writeReason(text: string) {
      fireEvent.change(screen.getByLabelText(/Motivo del cierre/), { target: { value: text } });
    }

    function submit() {
      fireEvent.click(screen.getByRole('button', { name: 'Cerrar como cliente activo' }));
    }

    // El «Select» del sistema es un combobox: sus opciones existen al abrir la lista.
    async function openStatusOptions() {
      const select = await screen.findByLabelText('Nuevo estado');
      fireEvent.click(select);
      const listbox = await screen.findByRole('listbox');
      return { select, listbox };
    }

    it.each(['LISTO_PARA_INSTALACION', 'INSTALACION_AGENDADA'])(
      'UX6: sin el permiso, «Cliente activo» no se ofrece ni se sugiere y se ve la ayuda en %s',
      async (status) => {
        mockBootstrap({}, status);
        render(<ExpedienteDetailPage />);

        const { select, listbox } = await openStatusOptions();
        expect(within(listbox).getAllByRole('option').length).toBeGreaterThan(1);
        expect(within(listbox).queryByRole('option', { name: 'Cliente activo' })).toBeNull();
        expect(select).not.toHaveTextContent('Cliente activo');
        expect(
          screen.getByText('El cierre como cliente activo ocurre solo al terminar la instalación.'),
        ).toBeInTheDocument();
      },
    );

    it('UX6: en otras etapas, sin el permiso, no hay ayuda ni la opción', async () => {
      mockBootstrap({}, 'EN_COTIZACION');
      render(<ExpedienteDetailPage />);

      const { listbox } = await openStatusOptions();
      expect(within(listbox).getAllByRole('option').length).toBeGreaterThan(1);
      expect(within(listbox).queryByRole('option', { name: 'Cliente activo' })).toBeNull();
      expect(
        screen.queryByText('El cierre como cliente activo ocurre solo al terminar la instalación.'),
      ).not.toBeInTheDocument();
    });

    it('con el permiso la opción está en la lista, sin ayuda, y es la etapa sugerida tras agendar', async () => {
      mockBootstrap({ canCloseByException: true });
      render(<ExpedienteDetailPage />);

      const { select, listbox } = await openStatusOptions();
      expect(within(listbox).getByRole('option', { name: 'Cliente activo' })).toBeInTheDocument();
      expect(select).toHaveTextContent('Cliente activo');
      expect(
        screen.queryByText('El cierre como cliente activo ocurre solo al terminar la instalación.'),
      ).not.toBeInTheDocument();
    });

    it('al volver con otra etapa recalcula el destino en vez de heredar «Cliente activo»', async () => {
      mockBootstrap({ canCloseByException: true });
      render(<ExpedienteDetailPage />);
      const select = await screen.findByLabelText('Nuevo estado');
      expect(select).toHaveTextContent('Cliente activo');

      mockBootstrap({ canCloseByException: true }, 'LISTO_PARA_INSTALACION');
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
      });

      expect(screen.getByLabelText('Nuevo estado')).toHaveTextContent('Instalación agendada');
    });

    it('UX6: sin el permiso no ofrece aplicar la sugerencia «Cliente activo»; con él abre el diálogo', async () => {
      const recommendation = {
        currentStatus: 'INSTALACION_AGENDADA',
        suggestedStatus: 'CLIENTE_ACTIVO',
        recommendationReason: 'Todo listo.',
        blockingRequirements: [],
        informationalRequirements: [],
      };
      mockBootstrap({ pipelineRecommendation: recommendation });
      const { unmount } = render(<ExpedienteDetailPage />);
      await screen.findByLabelText('Nuevo estado');
      expect(screen.queryByRole('button', { name: 'Aplicar sugerencia' })).not.toBeInTheDocument();
      unmount();

      mockBootstrap({ pipelineRecommendation: recommendation, canCloseByException: true });
      render(<ExpedienteDetailPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'Aplicar sugerencia' }));

      expect(
        await screen.findByRole('dialog', { name: 'Cerrar como cliente activo' }),
      ).toBeInTheDocument();
      expect(crmApiMock.transitionExpedienteStatus).not.toHaveBeenCalled();
    });

    it('UX7: elegir «Cliente activo» no abre el diálogo; «Aplicar transición» sí, y oculta el motivo opcional', async () => {
      mockBootstrap({ canCloseByException: true }, 'LISTO_PARA_INSTALACION');
      render(<ExpedienteDetailPage />);

      fireEvent.click(await screen.findByLabelText('Nuevo estado'));
      expect(screen.getByLabelText('Motivo (opcional)')).toBeInTheDocument();
      fireEvent.click(await screen.findByRole('option', { name: 'Cliente activo' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Motivo (opcional)')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Aplicar transición' }));

      const dialog = await screen.findByRole('dialog', { name: 'Cerrar como cliente activo' });
      expect(dialog).toHaveTextContent(
        'Lo normal es que la oportunidad pase a Cliente activo sola, cuando termina la instalación. Usa este cierre solo si no hay instalación, por ejemplo un servicio sin visita, o para regularizar un caso. Queda registrado en el historial.',
      );
      expect(
        screen.getByText('Explica por qué se cierra sin esperar la instalación.'),
      ).toBeInTheDocument();
      expect(crmApiMock.transitionExpedienteStatus).not.toHaveBeenCalled();
    });

    describe('descartar con una visita de instalación vigente (R6)', () => {
      async function discardWith(error: unknown) {
        mockBootstrap({}, 'LISTO_PARA_INSTALACION');
        crmApiMock.transitionExpedienteStatus.mockRejectedValue(error);
        render(<ExpedienteDetailPage />);
        fireEvent.click(await screen.findByLabelText('Nuevo estado'));
        fireEvent.click(await screen.findByRole('option', { name: 'Descartado' }));
        fireEvent.click(screen.getByRole('button', { name: 'Aplicar transición' }));
      }

      it('409 EXPEDIENTE_DISCARD_VISIT_ACTIVE: explica el bloqueo con texto propio', async () => {
        await discardWith(new ApiError(409, 'EXPEDIENTE_DISCARD_VISIT_ACTIVE', 'mensaje crudo'));

        const title = await screen.findByText('No se puede descartar la oportunidad');
        expect(title.parentElement).toHaveTextContent(
          'Tiene una visita de instalación vigente. Cancélala primero en Programación; si la orden de trabajo aún no tiene cita, anúlala en Operaciones.',
        );
        expect(screen.queryByText('mensaje crudo')).not.toBeInTheDocument();
        expect(screen.queryByText('No fue posible completar la acción')).not.toBeInTheDocument();
      });

      it('el aviso se anuncia como alerta y desaparece al reintentar con la visita ya cancelada', async () => {
        await discardWith(new ApiError(409, 'EXPEDIENTE_DISCARD_VISIT_ACTIVE', 'mensaje crudo'));
        const alert = (await screen.findByText('No se puede descartar la oportunidad')).closest(
          '[role="alert"]',
        );
        expect(alert).not.toBeNull();

        crmApiMock.transitionExpedienteStatus.mockResolvedValue({
          data: {},
          transitionWarning: null,
        });
        fireEvent.click(screen.getByRole('button', { name: 'Aplicar transición' }));

        await waitFor(() =>
          expect(
            screen.queryByText('No se puede descartar la oportunidad'),
          ).not.toBeInTheDocument(),
        );
        expect(crmApiMock.transitionExpedienteStatus).toHaveBeenCalledTimes(2);
      });

      it('un 409 con otro código no muestra el aviso de visita', async () => {
        await discardWith(new ApiError(409, 'OTRO_CONFLICTO', 'conflicto'));

        expect(await screen.findByText('No fue posible completar la acción')).toBeInTheDocument();
        expect(screen.queryByText('No se puede descartar la oportunidad')).not.toBeInTheDocument();
      });

      it('409 EXPEDIENTE_CHANGED no muestra ese aviso', async () => {
        await discardWith(new ApiError(409, 'EXPEDIENTE_CHANGED', 'cambió'));

        expect(await screen.findByText('No fue posible completar la acción')).toBeInTheDocument();
        expect(screen.queryByText('No se puede descartar la oportunidad')).not.toBeInTheDocument();
      });
    });

    it.each(['', '   '])(
      'UX8: enviar sin motivo (%j) no llama a la API, muestra el error y enfoca el campo',
      async (text) => {
        mockBootstrap({ canCloseByException: true });
        await openCloseDialog();

        writeReason(text);
        submit();

        const field = screen.getByLabelText(/Motivo del cierre/);
        expect(await screen.findByText('Escribe el motivo del cierre.')).toBeInTheDocument();
        expect(field).toHaveAttribute('aria-invalid', 'true');
        expect(field).toHaveFocus();
        expect(crmApiMock.transitionExpedienteStatus).not.toHaveBeenCalled();
      },
    );

    it('UX9: con motivo envía el motivo recortado, recarga y confirma con el mensaje de éxito', async () => {
      mockBootstrap({ canCloseByException: true });
      await openCloseDialog();

      writeReason('  Servicio sin visita  ');
      submit();

      await waitFor(() => {
        expect(crmApiMock.transitionExpedienteStatus).toHaveBeenCalledWith('exp-1', {
          targetStatus: 'CLIENTE_ACTIVO',
          reason: 'Servicio sin visita',
        });
      });
      expect(
        await screen.findByText('La oportunidad quedó como cliente activo.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(crmApiMock.getExpedienteBootstrap).toHaveBeenCalledTimes(2);
      expect(invalidateExpedienteTimelineCache).toHaveBeenCalledWith('tenant-id:tenant-1', 'exp-1');
    });

    it('éxito (§5-bis.2): el foco vuelve a «Aplicar transición» al cerrarse el diálogo', async () => {
      mockBootstrap({ canCloseByException: true });
      await openCloseDialog();

      writeReason('Servicio sin visita');
      submit();

      await screen.findByText('La oportunidad quedó como cliente activo.');
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Aplicar transición' })).toHaveFocus(),
      );
    });

    it('C7: si la API devuelve un aviso al cerrar, muestra el éxito y el aviso debajo', async () => {
      mockBootstrap({ canCloseByException: true });
      crmApiMock.transitionExpedienteStatus.mockResolvedValue({
        data: {},
        transitionWarning: {
          title: 'Soportes documentales pendientes',
          message: 'Faltan soportes por cargar en la oportunidad.',
        },
      });
      await openCloseDialog();

      writeReason('Servicio sin visita');
      submit();

      const success = await screen.findByText('La oportunidad quedó como cliente activo.');
      const note = screen.getByText(
        'Soportes documentales pendientes. Faltan soportes por cargar en la oportunidad.',
      );
      expect(success.closest('[role="status"], [role="alert"], div')).toContainElement(note);
    });

    describe('reactivar una oportunidad descartada que estaba como cliente activo (C1)', () => {
      async function reactivateWith(error: unknown) {
        mockBootstrap({ canCloseByException: true }, 'DESCARTADO');
        crmApiMock.reactivateExpediente.mockRejectedValue(error);
        render(<ExpedienteDetailPage />);
        fireEvent.click(await screen.findByRole('button', { name: 'Reactivar oportunidad' }));
      }

      it('403 sin el permiso: explica que vuelve a «Cliente activo» y nombra el permiso', async () => {
        await reactivateWith(
          new ApiError(403, 'EXPEDIENTE_CLOSE_EXCEPTION_FORBIDDEN', 'Sin permiso'),
        );

        const alert = await screen.findByText('No se puede reactivar esta oportunidad');
        const box = alert.parentElement as HTMLElement;
        expect(box).toHaveTextContent('reactivarla la devuelve a ese estado');
        expect(box).toHaveTextContent('«Cerrar oportunidades como cliente activo»');
        expect(
          screen.queryByText('No fue posible reactivar la oportunidad.'),
        ).not.toBeInTheDocument();
      });

      it('422 fiscal: lista lo que falta con enlaces a la ficha', async () => {
        mockPermissions(AccessPermissionKey.CRM_SUBSCRIBERS_READ);
        await reactivateWith(
          Object.assign(
            new ApiError(422, 'SUBSCRIBER_FISCAL_DATA_INCOMPLETE', 'Datos fiscales incompletos'),
            { details: { missing: ['VAT_RESPONSIBILITY'] } },
          ),
        );

        expect(await screen.findByText('Faltan datos fiscales del suscriptor')).toBeInTheDocument();
        expect(
          screen.getByRole('link', {
            name: 'Responsabilidad de IVA — ficha del suscriptor, pestaña Tributario',
          }),
        ).toHaveAttribute('href', '/dashboard/crm/subscribers/subscriber-pending?tab=tributario');
      });

      it('422 de contacto: pide agregarlo y enlaza a la ficha', async () => {
        mockPermissions(AccessPermissionKey.CRM_SUBSCRIBERS_READ);
        await reactivateWith(
          new ApiError(422, 'EXPEDIENTE_SUBSCRIBER_CONTACT_REQUIRED', 'Falta contacto'),
        );

        expect(await screen.findByText('Falta un medio de contacto')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Abrir ficha del suscriptor' })).toHaveAttribute(
          'href',
          '/dashboard/crm/subscribers/subscriber-pending?tab=datos',
        );
      });

      it('sin acceso a Suscriptores los pendientes van como texto y se pide completarlos', async () => {
        await reactivateWith(
          Object.assign(new ApiError(422, 'SUBSCRIBER_FISCAL_DATA_INCOMPLETE', 'Incompletos'), {
            details: { missing: ['VAT_RESPONSIBILITY'] },
          }),
        );

        await screen.findByText('Faltan datos fiscales del suscriptor');
        expect(screen.queryByRole('link', { name: /Responsabilidad de IVA/ })).toBeNull();
        expect(
          screen.getByText('Pide a quien administra suscriptores que los complete.'),
        ).toBeInTheDocument();
      });

      it('otro error conserva el mensaje general', async () => {
        await reactivateWith(new ApiError(500, 'INTERNAL', 'x'));
        expect(
          await screen.findByText('No fue posible reactivar la oportunidad.'),
        ).toBeInTheDocument();
      });
    });

    it('UX9 · 422 fiscal: deja el diálogo abierto con la lista de faltantes con enlaces y conserva el motivo', async () => {
      mockPermissions(AccessPermissionKey.CRM_SUBSCRIBERS_READ);
      mockBootstrap({ canCloseByException: true });
      crmApiMock.transitionExpedienteStatus.mockRejectedValue(
        Object.assign(
          new ApiError(422, 'SUBSCRIBER_FISCAL_DATA_INCOMPLETE', 'Datos fiscales incompletos'),
          { details: { missing: ['VAT_RESPONSIBILITY', 'LEGAL_REPRESENTATIVE'] } },
        ),
      );
      await openCloseDialog();

      writeReason('Servicio sin visita');
      submit();

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('Faltan datos fiscales del suscriptor');
      expect(alert).toHaveTextContent('No se puede cerrar la oportunidad hasta completarlos:');
      const base = '/dashboard/crm/subscribers/subscriber-pending';
      expect(
        within(alert).getByRole('link', {
          name: 'Responsabilidad de IVA — ficha del suscriptor, pestaña Tributario',
        }),
      ).toHaveAttribute('href', `${base}?tab=tributario`);
      expect(
        within(alert).getByRole('link', {
          name: 'Representante legal — ficha del suscriptor, pestaña Datos',
        }),
      ).toHaveAttribute('href', `${base}?tab=datos`);
      expect(
        screen.getByRole('dialog', { name: 'Cerrar como cliente activo' }),
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/Motivo del cierre/)).toHaveValue('Servicio sin visita');

      fireEvent.click(
        within(alert).getByRole('link', {
          name: 'Representante legal — ficha del suscriptor, pestaña Datos',
        }),
      );
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('UX5 · sin acceso a Suscriptores, el 422 fiscal lista los faltantes como texto, sin enlaces', async () => {
      mockBootstrap({ canCloseByException: true });
      crmApiMock.transitionExpedienteStatus.mockRejectedValue(
        Object.assign(
          new ApiError(422, 'SUBSCRIBER_FISCAL_DATA_INCOMPLETE', 'Datos fiscales incompletos'),
          { details: { missing: ['VAT_RESPONSIBILITY'] } },
        ),
      );
      await openCloseDialog();

      writeReason('Servicio sin visita');
      submit();

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(
        'Responsabilidad de IVA — ficha del suscriptor, pestaña Tributario',
      );
      expect(alert).toHaveTextContent('Pide a quien administra suscriptores que los complete.');
      expect(within(alert).queryByRole('link')).not.toBeInTheDocument();
    });

    it('UX9 · 422 de contacto: deja el diálogo abierto con el botón a la pestaña Datos', async () => {
      mockPermissions(AccessPermissionKey.CRM_SUBSCRIBERS_READ);
      mockBootstrap({ canCloseByException: true });
      crmApiMock.transitionExpedienteStatus.mockRejectedValue(
        new ApiError(422, 'EXPEDIENTE_SUBSCRIBER_CONTACT_REQUIRED', 'sin contacto'),
      );
      await openCloseDialog();

      writeReason('Servicio sin visita');
      submit();

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('Falta un medio de contacto');
      expect(alert).toHaveTextContent(
        'El suscriptor no tiene teléfono ni correo registrados. Agrégalo en su ficha y vuelve a intentarlo.',
      );
      expect(
        within(alert).getByRole('link', { name: 'Abrir ficha del suscriptor' }),
      ).toHaveAttribute('href', '/dashboard/crm/subscribers/subscriber-pending?tab=datos');
      expect(screen.getByLabelText(/Motivo del cierre/)).toHaveValue('Servicio sin visita');
    });

    it('422 de motivo obligatorio de la API: lo muestra en el campo', async () => {
      mockBootstrap({ canCloseByException: true });
      crmApiMock.transitionExpedienteStatus.mockRejectedValue(
        new ApiError(422, 'EXPEDIENTE_CLOSE_EXCEPTION_REASON_REQUIRED', 'motivo'),
      );
      await openCloseDialog();

      writeReason('Servicio sin visita');
      submit();

      expect(await screen.findByText('Escribe el motivo del cierre.')).toBeInTheDocument();
      expect(
        screen.getByRole('dialog', { name: 'Cerrar como cliente activo' }),
      ).toBeInTheDocument();
    });

    it('403: avisa que el perfil ya no lo permite, deja solo «Cancelar» y al cerrar recarga el detalle', async () => {
      mockBootstrap({ canCloseByException: true });
      crmApiMock.transitionExpedienteStatus.mockRejectedValue(
        new ApiError(403, 'EXPEDIENTE_CLOSE_EXCEPTION_FORBIDDEN', 'sin permiso'),
      );
      await openCloseDialog();

      writeReason('Servicio sin visita');
      submit();

      expect(
        await screen.findByText(
          'Tu perfil ya no permite cerrar oportunidades como cliente activo.',
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Cerrar como cliente activo' }),
      ).not.toBeInTheDocument();
      expect(crmApiMock.getExpedienteBootstrap).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

      await waitFor(() => expect(crmApiMock.getExpedienteBootstrap).toHaveBeenCalledTimes(2));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('400 por secciones incompletas: muestra los faltantes vigentes y deja el diálogo abierto', async () => {
      mockBootstrap({ canCloseByException: true });
      crmApiMock.transitionExpedienteStatus.mockRejectedValue(
        Object.assign(new ApiError(400, 'INVALID_STATUS_TRANSITION', 'transición inválida'), {
          details: { missingFields: ['Dirección', 'Plan', 'Contacto', 'Estrato'] },
        }),
      );
      await openCloseDialog();

      writeReason('Servicio sin visita');
      submit();

      expect(
        await screen.findByText(
          'No es posible avanzar al estado seleccionado. Faltantes: Dirección, Plan, Contacto y 1 más.',
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('dialog', { name: 'Cerrar como cliente activo' }),
      ).toBeInTheDocument();
    });

    it('error inesperado: muestra el texto fijo, conserva el motivo y no expone el mensaje técnico', async () => {
      mockBootstrap({ canCloseByException: true });
      crmApiMock.transitionExpedienteStatus.mockRejectedValue(new Error('respuesta interna'));
      await openCloseDialog();

      writeReason('Servicio sin visita');
      submit();

      expect(
        await screen.findByText(
          'No se pudo cerrar la oportunidad. Vuelve a intentarlo; si el problema continúa, contacta a soporte.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText('respuesta interna')).not.toBeInTheDocument();
      expect(screen.getByLabelText(/Motivo del cierre/)).toHaveValue('Servicio sin visita');
      expect(screen.getByRole('button', { name: 'Cerrar como cliente activo' })).toBeEnabled();
    });

    it.each([
      ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
      ['Cancelar', () => fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))],
    ])(
      'UX10: cerrar con %s devuelve el foco a «Aplicar transición» y no cambia la etapa',
      async (_name, close) => {
        mockBootstrap({ canCloseByException: true });
        await openCloseDialog();

        close();

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        await waitFor(() =>
          expect(screen.getByRole('button', { name: 'Aplicar transición' })).toHaveFocus(),
        );
        expect(crmApiMock.transitionExpedienteStatus).not.toHaveBeenCalled();
      },
    );

    it('ya no muestra los mensajes de 422 de «Cliente activo» en la pestaña Vista general', async () => {
      mockBootstrap({ canCloseByException: true });
      crmApiMock.transitionExpedienteStatus.mockRejectedValue(
        new ApiError(422, 'EXPEDIENTE_SUBSCRIBER_CONTACT_REQUIRED', 'sin contacto'),
      );
      await openCloseDialog();

      writeReason('Servicio sin visita');
      submit();

      await screen.findByText('Falta un medio de contacto');
      expect(screen.queryByText('No fue posible completar la acción')).not.toBeInTheDocument();
    });
  });

  describe('aviso del suscriptor en el detalle', () => {
    const PROSPECT = {
      id: 'subscriber-pending',
      status: 'PROSPECT',
      fullName: 'Juan Perez',
      activationRequirements: { fiscalMissing: ['VAT_RESPONSIBILITY'], contactMissing: true },
    };

    it('UX1: en «Listo para instalación» con prospecto muestra la lista con enlaces a la ficha', async () => {
      mockUsePermissions.mockReturnValue({
        status: 'ready',
        effectivePermissions: NO_RESOLVED_PERMISSIONS,
        hasPermission: () => true,
      });
      crmApiMock.getExpedienteBootstrap.mockResolvedValue(
        buildExpedienteBootstrapResponse(
          { subscriberSummary: PROSPECT },
          { status: 'LISTO_PARA_INSTALACION' },
        ),
      );
      render(<ExpedienteDetailPage />);

      expect(await screen.findByText('El suscriptor aún no está activo')).toBeInTheDocument();
      expect(
        screen.getByRole('link', {
          name: 'Teléfono o correo de contacto — ficha del suscriptor, pestaña Datos',
        }),
      ).toHaveAttribute('href', '/dashboard/crm/subscribers/subscriber-pending?tab=datos');
      expect(screen.getByRole('link', { name: 'Ir al suscriptor' })).toBeInTheDocument();
    });

    it('UX5: sin crm.subscribers.read la lista va como texto, sin enlaces ni botón', async () => {
      crmApiMock.getExpedienteBootstrap.mockResolvedValue(
        buildExpedienteBootstrapResponse(
          { subscriberSummary: PROSPECT },
          { status: 'LISTO_PARA_INSTALACION' },
        ),
      );
      render(<ExpedienteDetailPage />);

      expect(await screen.findByText('El suscriptor aún no está activo')).toBeInTheDocument();
      expect(
        screen.getByText('Pide a quien administra suscriptores que los complete.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Ir al suscriptor' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /ficha del suscriptor/ })).not.toBeInTheDocument();
    });

    it('UX3: «Cliente activo» con prospecto avisa que el suscriptor sigue sin activar', async () => {
      crmApiMock.getExpedienteBootstrap.mockResolvedValue(
        buildExpedienteBootstrapResponse(
          { subscriberSummary: PROSPECT },
          { status: 'CLIENTE_ACTIVO' },
        ),
      );
      render(<ExpedienteDetailPage />);

      expect(
        await screen.findByText(
          'La oportunidad está cerrada, pero el suscriptor sigue sin activar',
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByText('Esta oportunidad ya fue convertida a suscriptor.'),
      ).not.toBeInTheDocument();
    });

    it('UX4: un fallo por datos del suscriptor no muestra «Reintentar conversión»', async () => {
      crmApiMock.getExpedienteBootstrap.mockResolvedValue(
        buildExpedienteBootstrapResponse(
          {
            subscriberSummary: PROSPECT,
            conversionFailure: {
              eventName: 'crm.expediente.activated',
              errorCode: 'SUBSCRIBER_FISCAL_DATA_INCOMPLETE',
              attempts: 1,
              lastFailedAt: '2026-10-15T12:00:00.000Z',
              missing: ['VAT_RESPONSIBILITY'],
              causeInSubscriber: true,
            },
          },
          { status: 'INSTALACION_AGENDADA' },
        ),
      );
      render(<ExpedienteDetailPage />);

      expect(await screen.findByText('El suscriptor aún no está activo')).toBeInTheDocument();
      expect(screen.queryByText('Hay una conversión pendiente')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Reintentar conversión' }),
      ).not.toBeInTheDocument();
    });
  });

  it('invalida el timeline al guardar una sección desde Gestión', async () => {
    render(<ExpedienteDetailPage />);

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Gestión' })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Gestión' }));
    await waitFor(() => expect(screen.getByText('Contenido gestión')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Guardar sección' }));

    await waitFor(() => {
      expect(crmApiMock.updateExpedienteSection).toHaveBeenCalledWith(
        'exp-1',
        'contact',
        expect.objectContaining({
          altContactName: null,
          altContactPhone: null,
        }),
      );
    });
    expect(invalidateExpedienteTimelineCache).toHaveBeenCalledWith('tenant-id:tenant-1', 'exp-1');
  });

  it('jurídica con estrato 0 guardado: elegir 0 y guardar envía stratum null', async () => {
    crmApiMock.getExpediente.mockResolvedValue(
      buildExpedienteResponse({
        data: buildExpediente({
          personType: 'PERSONA_JURIDICA',
          documentType: 'NIT',
          companyName: 'Empresa sintética',
          stratum: 0,
        }),
      }),
    );
    render(<ExpedienteDetailPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Gestión' }));
    await screen.findByText('Contenido gestión');
    fireEvent.click(screen.getByRole('button', { name: 'Elegir Comercial' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar dirección' }));

    await waitFor(() => expect(crmApiMock.updateExpedienteSection).toHaveBeenCalled());
    const [id, section, payload] = crmApiMock.updateExpedienteSection.mock.calls[0] as [
      string,
      string,
      Record<string, unknown>,
    ];
    expect([id, section]).toEqual(['exp-1', 'location']);
    expect(payload).toHaveProperty('stratum', null);
  });

  async function saveLocation(
    overrides: Record<string, unknown>,
    choose?: string,
  ): Promise<{ payload: Record<string, unknown> | undefined }> {
    crmApiMock.getExpediente.mockResolvedValue(
      buildExpedienteResponse({ data: buildExpediente(overrides) }),
    );
    render(<ExpedienteDetailPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Gestión' }));
    await screen.findByText('Contenido gestión');
    if (choose) fireEvent.click(screen.getByRole('button', { name: choose }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar dirección' }));
    await waitFor(() =>
      expect(
        crmApiMock.updateExpedienteSection.mock.calls.length > 0 ||
          screen.queryByRole('status') !== null,
      ).toBe(true),
    );
    const call = crmApiMock.updateExpedienteSection.mock.calls[0] as
      | [string, string, Record<string, unknown>]
      | undefined;
    return { payload: call?.[2] };
  }

  it('natural con tipo de cliente no residencial y sin estrato: guardar envía stratum null', async () => {
    const { payload } = await saveLocation({
      personType: 'PERSONA_NATURAL',
      customerSegment: 'SOHO',
      stratum: null,
    });

    expect(payload).toHaveProperty('stratum', null);
  });

  it('natural con tipo de cliente no residencial puede conservar un estrato 1–6', async () => {
    const { payload } = await saveLocation(
      { personType: 'PERSONA_NATURAL', customerSegment: 'SOHO', stratum: 3 },
      'Elegir estrato 4',
    );

    expect(payload).toHaveProperty('stratum', '4');
  });

  it('natural residencial con estrato 1–6: guardar envía el número', async () => {
    const { payload } = await saveLocation(
      { personType: 'PERSONA_NATURAL', customerSegment: 'RESIDENTIAL', stratum: 3 },
      'Elegir estrato 4',
    );

    expect(payload).toHaveProperty('stratum', '4');
  });

  it('natural residencial que elige 0: no se guarda y avisa que cambie el tipo de cliente', async () => {
    const { payload } = await saveLocation(
      { personType: 'PERSONA_NATURAL', customerSegment: 'RESIDENTIAL', stratum: 3 },
      'Elegir Comercial residencial',
    );

    expect(payload).toBeUndefined();
    expect(crmApiMock.updateExpedienteSection).not.toHaveBeenCalled();
    expect(
      await screen.findByText(/La opción 0 no aplica a un cliente residencial/),
    ).toBeInTheDocument();
  });

  it('con tipo de cliente residencial guardado, cambiarlo en el borrador no habilita 0', async () => {
    crmApiMock.getExpediente.mockResolvedValue(
      buildExpedienteResponse({
        data: buildExpediente({ personType: 'PERSONA_NATURAL', customerSegment: 'RESIDENTIAL' }),
      }),
    );
    render(<ExpedienteDetailPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Gestión' }));
    await screen.findByText('Contenido gestión');
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar tipo de cliente en el borrador' }));
    fireEvent.click(screen.getByRole('button', { name: 'Elegir Comercial residencial' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar dirección' }));

    expect(await screen.findByText(/La opción 0 no aplica/)).toBeInTheDocument();
    expect(crmApiMock.updateExpedienteSection).not.toHaveBeenCalled();
  });

  describe.each([
    { granted: false, label: 'sin' },
    { granted: true, label: 'con' },
  ])('guardado $label contact.read y address.read (SEC5-04)', ({ granted }) => {
    const GROUPS = [
      AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_READ,
      AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ,
    ];
    beforeEach(() => {
      mockUsePermissions.mockReturnValue({
        status: 'ready',
        effectivePermissions: new Set<string>(['resuelto']),
        hasPermission: (permission: AccessPermissionKey) =>
          permission === AccessPermissionKey.CRM_EXPEDIENTES_MANAGE ||
          (granted && GROUPS.includes(permission)),
      });
    });

    async function openManagement() {
      render(<ExpedienteDetailPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'Gestión' }));
      await screen.findByText('Contenido gestión');
    }

    it('el contacto alterno solo se reenvía con el grupo de contacto', async () => {
      await openManagement();
      fireEvent.click(screen.getByRole('button', { name: 'Guardar sección' }));

      await waitFor(() => expect(crmApiMock.updateExpedienteSection).toHaveBeenCalled());
      const payload = crmApiMock.updateExpedienteSection.mock.calls[0][2] as Record<
        string,
        unknown
      >;
      expect('altContactName' in payload).toBe(granted);
      expect('altContactPhone' in payload).toBe(granted);
    });

    it('las coordenadas solo se reenvían con el grupo de dirección', async () => {
      await openManagement();
      fireEvent.click(screen.getByRole('button', { name: 'Guardar viabilidad' }));

      await waitFor(() => expect(crmApiMock.updateExpedienteSection).toHaveBeenCalled());
      const sections = crmApiMock.updateExpedienteSection.mock.calls.map((call) => call[1]);
      const technical = crmApiMock.updateExpedienteSection.mock.calls[0][2] as Record<
        string,
        unknown
      >;
      expect(sections).toEqual(
        granted ? ['technical_feasibility', 'location'] : ['technical_feasibility'],
      );
      expect('latitude' in technical).toBe(granted);
      expect('longitude' in technical).toBe(granted);
    });
  });

  it.each([
    { restricted: true, sendsDocument: false },
    { restricted: false, sendsDocument: true },
  ])(
    'al guardar identificación con documentNumberRestricted=$restricted envía el documento: $sendsDocument',
    async ({ restricted, sendsDocument }) => {
      crmApiMock.getExpediente.mockResolvedValue(
        buildExpedienteResponse({
          data: buildExpediente({
            personType: 'PERSONA_NATURAL',
            documentType: 'CC',
            documentNumber: restricted ? '••••5678' : '12345678',
            documentNumberRestricted: restricted,
            firstName: 'Laura',
            lastName: 'Prueba',
          }),
        }),
      );
      render(<ExpedienteDetailPage />);

      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Gestión' })).toBeInTheDocument(),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Gestión' }));
      await waitFor(() => expect(screen.getByText('Contenido gestión')).toBeInTheDocument());
      fireEvent.click(screen.getByRole('button', { name: 'Guardar identificación' }));

      await waitFor(() => expect(crmApiMock.updateExpedienteSection).toHaveBeenCalled());
      const payload = crmApiMock.updateExpedienteSection.mock.calls.at(-1)?.[2] as Record<
        string,
        unknown
      >;
      expect(payload).toMatchObject({ firstName: 'Laura', lastName: 'Prueba' });
      expect('documentNumber' in payload).toBe(sendsDocument);
    },
  );

  it('invalida el timeline al reactivar una oportunidad descartada', async () => {
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(
      buildExpedienteBootstrapResponse({}, { status: 'DESCARTADO' }),
    );
    crmApiMock.reactivateExpediente.mockResolvedValue({ data: {} });

    render(<ExpedienteDetailPage />);

    const reactivateButton = await screen.findByRole('button', {
      name: 'Reactivar oportunidad',
    });
    fireEvent.click(reactivateButton);

    await waitFor(() => {
      expect(crmApiMock.reactivateExpediente).toHaveBeenCalledWith('exp-1');
    });
    expect(invalidateExpedienteTimelineCache).toHaveBeenCalledWith('tenant-id:tenant-1', 'exp-1');
  });

  it('consolida readiness y acción recomendada sin card separado de coordinación', async () => {
    const readyWithPending = {
      ...buildExpedienteResponse().completeness,
      overall: 80,
      installationReadiness: {
        status: 'READY_WITH_PENDING' as const,
        canTransition: true,
        title: 'Puedes continuar a instalación con información pendiente',
        message: 'Completa los faltantes para evitar reprocesos.',
      },
      missingRequirements: [
        {
          sectionKey: 'contact',
          sectionLabel: 'Contacto',
          fieldKey: 'altContactName',
          fieldLabel: 'Nombre contacto alternativo',
        },
      ],
    };
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(
      buildExpedienteBootstrapResponse(
        {
          completeness: readyWithPending,
          pipelineRecommendation: {
            ...buildExpedienteResponse().pipelineRecommendation!,
            suggestedStatus: null,
            informationalRequirements: [
              {
                sectionKey: 'documents',
                sectionLabel: 'Soportes documentales',
                fieldKey: 'idCopy',
                fieldLabel: 'Copia de documento de identidad',
              },
            ],
          },
        },
        { status: 'LISTO_PARA_INSTALACION' },
      ),
    );
    crmApiMock.getExpediente.mockResolvedValue(
      buildExpedienteResponse({
        data: buildExpediente({ status: 'LISTO_PARA_INSTALACION', pipelineProgress: 80 }),
        completeness: readyWithPending,
      }),
    );

    render(<ExpedienteDetailPage />);

    await waitFor(() => {
      expect(screen.getByText('Pendientes principales')).toBeInTheDocument();
      expect(screen.getByText('Acción recomendada ahora')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Agendar ahora' })).toBeInTheDocument();
    });

    expect(screen.queryByText('Coordinación de visita')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Coordinar visita de instalación' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enviar a pendientes' })).toBeInTheDocument();
    expect(
      // Los recomendados se nombran en la acción recomendada (antes, en un panel aparte).
      screen.getByText(/Recomendado para cerrar mejor: 1 pendiente\(s\):/i),
    ).toBeInTheDocument();
  });

  it('muestra la carga documental completa en el resumen y no la presenta como pendiente', async () => {
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(
      buildExpedienteBootstrapResponse({
        completeness: {
          ...buildExpedienteResponse().completeness,
          overall: 93,
          sectionCompleteness: [
            {
              key: 'documentSupport',
              label: 'Soportes documentales',
              percentage: 100,
              completedFields: 2,
              totalFields: 2,
              missingFields: [],
            },
          ],
        },
        pipelineRecommendation: {
          ...buildExpedienteResponse().pipelineRecommendation!,
          informationalRequirements: [],
        },
      }),
    );
    render(<ExpedienteDetailPage />);

    expect(await screen.findByText('Soportes documentales: 100%')).toBeInTheDocument();
    expect(screen.queryByText(/Recomendado para cerrar mejor:/i)).not.toBeInTheDocument();
  });

  it('coordina una instalación desde Agendar ahora y abre la agenda', async () => {
    const readyCompleteness = {
      ...buildExpedienteResponse().completeness,
      overall: 80,
      installationReadiness: {
        status: 'READY_COMPLETE',
        canTransition: true,
        title: 'Listo para instalación',
        message: 'La instalación puede coordinarse.',
      },
      missingRequirements: [],
    };
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(
      buildExpedienteBootstrapResponse(
        { completeness: readyCompleteness },
        { status: 'LISTO_PARA_INSTALACION' },
      ),
    );
    crmApiMock.getExpediente.mockResolvedValue(
      buildExpedienteResponse({
        data: buildExpediente({
          status: 'LISTO_PARA_INSTALACION',
          pipelineProgress: 80,
          latitude: 4.711,
          longitude: -74.0721,
        }),
        completeness: {
          ...buildExpedienteResponse().completeness,
          overall: 80,
          installationReadiness: {
            status: 'READY_COMPLETE',
            canTransition: true,
            title: 'Listo para instalación',
            message: 'La instalación puede coordinarse.',
          },
          missingRequirements: [],
        },
      }),
    );
    createCrmVisitRequestAndRouteMock.mockResolvedValue({
      visitRequest: { id: 'vr-001' } as never,
      href: '/dashboard/scheduling/agenda?source=pending-visits&visitRequestId=vr-001',
    });

    render(<ExpedienteDetailPage />);

    const scheduleButton = await screen.findByRole('button', { name: 'Agendar ahora' });
    fireEvent.click(scheduleButton);

    await waitFor(() => {
      expect(createCrmVisitRequestAndRouteMock).toHaveBeenCalledWith(
        expect.objectContaining({
          expedienteId: 'exp-1',
          customerLabel: 'Juan Perez',
          municipality: 'EL_COLEGIO',
          address: 'Calle 1',
          latitude: 4.711,
          longitude: -74.0721,
          nextAction: 'schedule-now',
        }),
      );
      expect(mockPush).toHaveBeenCalledWith(
        '/dashboard/scheduling/agenda?source=pending-visits&visitRequestId=vr-001',
      );
    });
  });

  it('deshabilita la coordinación en Acciones de estado cuando el expediente aún no está listo', async () => {
    render(<ExpedienteDetailPage />);

    const coordinateButton = await screen.findByRole('button', {
      name: 'Coordinar visita de instalación',
    });

    expect(coordinateButton).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Agendar ahora' })).not.toBeInTheDocument();
    expect(createCrmVisitRequestAndRouteMock).not.toHaveBeenCalled();
  });

  it('evita solicitudes duplicadas mientras la coordinación desde Acciones de estado está en curso', async () => {
    let resolveVisitRequest:
      | ((result: Awaited<ReturnType<typeof createCrmVisitRequestAndRoute>>) => void)
      | undefined;
    createCrmVisitRequestAndRouteMock.mockImplementation(
      () =>
        new Promise<Awaited<ReturnType<typeof createCrmVisitRequestAndRoute>>>((resolve) => {
          resolveVisitRequest = resolve;
        }),
    );
    const readyCompleteness = {
      ...buildExpedienteResponse().completeness,
      overall: 80,
      installationReadiness: {
        status: 'READY_COMPLETE',
        canTransition: true,
        title: 'Listo para instalación',
        message: 'La instalación puede coordinarse.',
      },
      missingRequirements: [],
    };
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(
      buildExpedienteBootstrapResponse(
        { completeness: readyCompleteness },
        { status: 'LISTO_PARA_INSTALACION' },
      ),
    );
    crmApiMock.getExpediente.mockResolvedValue(
      buildExpedienteResponse({
        data: buildExpediente({ status: 'LISTO_PARA_INSTALACION', pipelineProgress: 80 }),
        completeness: {
          ...buildExpedienteResponse().completeness,
          overall: 80,
          installationReadiness: {
            status: 'READY_COMPLETE',
            canTransition: true,
            title: 'Listo para instalación',
            message: 'La instalación puede coordinarse.',
          },
          missingRequirements: [],
        },
      }),
    );

    render(<ExpedienteDetailPage />);

    const coordinateButton = await screen.findByRole('button', {
      name: 'Coordinar visita de instalación',
    });
    fireEvent.click(coordinateButton);

    await waitFor(() => {
      expect(createCrmVisitRequestAndRouteMock).toHaveBeenCalledTimes(1);
    });
    expect(coordinateButton).toBeDisabled();

    fireEvent.click(coordinateButton);
    expect(createCrmVisitRequestAndRouteMock).toHaveBeenCalledTimes(1);

    resolveVisitRequest?.({
      visitRequest: { id: 'vr-001' } as never,
      href: '/dashboard/scheduling/agenda?source=pending-visits&visitRequestId=vr-001',
    });

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith(
        '/dashboard/scheduling/agenda?source=pending-visits&visitRequestId=vr-001',
      );
    });
  });
});
