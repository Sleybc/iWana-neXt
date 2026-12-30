import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AccessPermissionKey } from '@iwana/shared';
import * as conversionBanner from '@/components/crm/expedientes/ExpedienteConversionBanner';
import ExpedienteDetailPage from './page';
import { ApiError, crmApi, privacyApi, subscribersApi, usersApi } from '@/lib/api-client';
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

const NO_FIELD_WORK = {
  kind: 'none',
  visitRequestId: null,
  scheduleEventId: null,
  activeEventStatus: null,
  scheduledStartAt: null,
  assignedUserId: null,
  href: null,
};
let mockFieldWork: Record<string, unknown> = NO_FIELD_WORK;
const mockLoadFieldWork = jest.fn();

jest.mock('@/components/crm/expedientes/useCrmInstallationFieldWork', () => ({
  useCrmInstallationFieldWork: () => ({
    fieldWork: mockFieldWork,
    isLoading: false,
    isResolved: true,
    error: null,
    load: mockLoadFieldWork,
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
    actions,
  }: {
    fullName?: string;
    privacyRestricted?: boolean;
    actions?: React.ReactNode;
  }) => (
    <>
      <div>{privacyRestricted ? null : (fullName ?? 'Header expediente')}</div>
      {actions}
    </>
  ),
}));

jest.mock('@/components/crm/expedientes/expediente-detail-cache', () => ({
  ...jest.requireActual('@/components/crm/expedientes/expediente-detail-cache'),
  invalidateExpedienteTimelineCache: jest.fn(),
}));

jest.mock('@/components/crm/expedientes/ConsentsPanel', () => ({
  ConsentsPanel: ({ authorizations }: { authorizations: { reload: () => Promise<void> } }) => (
    <div data-testid="expediente-consents-panel">
      <button type="button" onClick={() => void authorizations.reload()}>
        Registrar en el panel
      </button>
    </div>
  ),
}));

jest.mock('@/components/crm/expedientes/sections/DocumentSupportSection', () => ({
  DocumentSupportSection: () => <div>Tarjeta de soportes</div>,
}));

// El formulario de cada tarjeta se prueba en `ExpedienteSections.spec`; aquí solo su contrato.
jest.mock('@/components/crm/expedientes/sections/ExpedienteSections', () => ({
  ExpedienteSections: ({
    onSaveSection,
    onDirtyChange,
  }: {
    onSaveSection: (section: string, payload: Record<string, unknown>) => Promise<unknown>;
    onDirtyChange?: (dirty: boolean) => void;
  }) => (
    <div>
      <div>Contenido gestión</div>
      <button
        type="button"
        onClick={() => void onSaveSection('contact', { emailPrimary: 'a@example.test' })}
      >
        Guardar sección
      </button>
      <button type="button" onClick={() => onDirtyChange?.(true)}>
        Escribir sin guardar
      </button>
    </div>
  ),
}));

// «Seguimiento» lee la hora de la empresa (spec 2026-12-24 §3); el objeto es estable.
const mockCompanyZone = { status: 'ready', timeZone: 'America/Bogota' };
jest.mock('@/components/shared/company-zone', () => ({
  ...jest.requireActual('@/components/shared/company-zone'),
  useCompanyZone: () => mockCompanyZone,
}));

jest.mock('@/components/crm/expedientes/SeguimientoTab', () => ({
  SeguimientoTab: () => <div>Contenido seguimiento</div>,
}));

jest.mock('@/components/crm/expedientes/ExpedienteTabsContainer', () => {
  const React = require('react') as typeof import('react');

  return {
    ExpedienteTabsContainer: ({
      value,
      tabs,
      onTabChange,
      frame,
    }: {
      value: string;
      tabs: Array<{ id: string; label: string; content: React.ReactNode }>;
      onTabChange?: (tabId: string) => void | Promise<void>;
      frame?: (list: React.ReactNode, panels: React.ReactNode) => React.ReactNode;
    }) => {
      const currentTab = tabs.find((tab) => tab.id === value) ?? tabs[0];

      const list = (
        <div>
          {tabs.map((tab) => (
            <button key={tab.id} type="button" onClick={() => void onTabChange?.(tab.id)}>
              {tab.label}
            </button>
          ))}
        </div>
      );
      const panels = <div>{currentTab?.content}</div>;

      return frame ? (
        <div>{frame(list, panels)}</div>
      ) : (
        <div>
          {list}
          {panels}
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
  subscribersApi: { get360: jest.fn() },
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
        feasibility: null,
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

function currentStage(): string {
  return (
    within(screen.getByRole('list', { name: 'Etapas de la oportunidad' }))
      .getByText('(actual)')
      .closest('li')?.textContent ?? ''
  );
}

async function openStageDialog() {
  fireEvent.click(await screen.findByRole('button', { name: 'Cambiar etapa' }));
  return screen.findByRole('dialog', { name: 'Cambiar etapa' });
}

async function chooseStage(name: string) {
  fireEvent.click(screen.getByLabelText('Nueva etapa'));
  fireEvent.click(await screen.findByRole('option', { name }));
}

function applyStageChange() {
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar cambio' }));
}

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
    mockFieldWork = NO_FIELD_WORK;
    mockLoadFieldWork.mockImplementation(() => Promise.resolve(mockFieldWork));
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
    jest.mocked(subscribersApi.get360).mockResolvedValue({
      privacyDetailsRestricted: false,
      subscriber: { privacyRestricted: false, anonymizedAt: null },
      habeasData: [],
    } as unknown as Awaited<ReturnType<typeof subscribersApi.get360>>);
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

  it('muestra «Siguiente paso» y «Pendientes» sin duplicar datos ni exponer la dirección', async () => {
    render(<ExpedienteDetailPage />);

    expect(
      await screen.findByRole('button', { name: 'Pasar a Precalificado' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Ya cumple para pasar a Precalificado.')).toBeInTheDocument();
    expect(screen.getByText('Contacto: falta teléfono primario')).toBeInTheDocument();
    expect(screen.getByText('Bloquea avanzar')).toBeInTheDocument();
    expect(screen.getByText('Viabilidad técnica: falta resultado cobertura')).toBeInTheDocument();
    expect(screen.getByText('Recomendado', { selector: 'span *, span' })).toBeInTheDocument();
    expect(screen.queryByText('Ubicación registrada')).not.toBeInTheDocument();
    expect(screen.queryByText('Acciones de estado')).not.toBeInTheDocument();
    expect(screen.queryByText('Estado actual')).not.toBeInTheDocument();
    expect(screen.queryByText('Calle 1')).not.toBeInTheDocument();

    // El panel de autorizaciones solo existe al abrirlo.
    expect(screen.queryByTestId('expediente-consents-panel')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Ver autorizaciones' }));
    expect(await screen.findByRole('dialog', { name: 'Autorizaciones' })).toContainElement(
      screen.getByTestId('expediente-consents-panel'),
    );
  });

  it('«Completar Contacto» abre Gestión sin perder la ficha', async () => {
    render(<ExpedienteDetailPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Completar Contacto' }));

    expect(await screen.findByText('Contenido gestión')).toBeInTheDocument();
    expect(crmApiMock.getExpediente).toHaveBeenCalledTimes(1);
  });

  it('cerrar «Cambiar etapa» devuelve el foco al botón y no cambia nada', async () => {
    render(<ExpedienteDetailPage />);
    await openStageDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Cambiar etapa' })).toHaveFocus(),
    );
    expect(crmApiMock.transitionExpedienteStatus).not.toHaveBeenCalled();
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

    await openStageDialog();
    applyStageChange();

    await waitFor(() => expect(crmApiMock.transitionExpedienteStatus).toHaveBeenCalled());
    expect(crmApiMock.transitionExpedienteStatus).toHaveBeenCalledWith('exp-1', {
      targetStatus: 'LISTO_PARA_INSTALACION',
    });
    expect(
      await screen.findByText(
        'Para pasar a Listo para instalación, registra la autorización de tratamiento de datos en Autorizaciones.',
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
        'No se creó el suscriptor: falta la autorización de tratamiento de datos. Regístrala en Autorizaciones o, si el titular la retiró, en Cumplimiento, en la ficha de su suscriptor, y vuelve a intentarlo.',
      ),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Hay una conversión pendiente')).not.toBeInTheDocument();
    expect(currentStage()).toContain('Instalación agendada');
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

    await screen.findByRole('button', { name: 'Pasar a Precalificado' });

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
    // Sin la consulta de autorizaciones, la revocación solo se conoce por el bootstrap.
    crmApiMock.listConsents.mockRejectedValue(new Error('respuesta interna'));
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(
      buildExpedienteBootstrapResponse({}, { dataConsentRevoked: true }),
    );

    render(<ExpedienteDetailPage />);

    expect(
      await screen.findByText('Autorizaciones: se revocó tratamiento de datos'),
    ).toBeInTheDocument();
    expect(screen.queryByText('respuesta interna')).not.toBeInTheDocument();
    expect(crmApiMock.getExpediente).not.toHaveBeenCalled();
  });

  it('conserva el consentimiento del bootstrap cuando el detalle legacy no lo trae', async () => {
    crmApiMock.listConsents.mockRejectedValue(new Error('respuesta interna'));
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(
      buildExpedienteBootstrapResponse({}, { dataConsentRevoked: true }),
    );
    crmApiMock.getExpediente.mockResolvedValue(
      buildExpedienteResponse({
        data: buildExpediente({ dataConsentRevoked: undefined }),
      }),
    );

    render(<ExpedienteDetailPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Gestión' }));
    await screen.findByText('Contenido gestión');
    fireEvent.click(screen.getByRole('button', { name: 'Vista general' }));
    expect(screen.getByText('Autorizaciones: se revocó tratamiento de datos')).toBeInTheDocument();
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

    expect(screen.getByText('Siguiente paso')).toBeInTheDocument();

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

    fireEvent.click(await screen.findByRole('button', { name: 'Pasar a Precalificado' }));

    await waitFor(() => {
      expect(
        screen.getByText('No fue posible actualizar la información de la oportunidad.'),
      ).toBeInTheDocument();
    });
    expect(screen.queryByText('La etapa cambió a Precalificado.')).not.toBeInTheDocument();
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
    await screen.findByRole('list', { name: 'Etapas de la oportunidad' });
    expect(currentStage()).toContain('Instalación agendada');

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });

    expect(await screen.findByText('La instalación quedó pendiente')).toBeInTheDocument();
    expect(currentStage()).toContain('Listo para instalación');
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
    await openStageDialog();
    fireEvent.change(screen.getByLabelText('Motivo (opcional)'), {
      target: { value: 'Contexto del destino anterior' },
    });

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });

    await screen.findByText(
      'Etapa actual: Listo para instalación. El cambio queda en el historial.',
    );
    expect(screen.getByLabelText('Motivo (opcional)')).toHaveValue('');
  });

  it('con cambios sin guardar pide confirmar antes de cambiar de pestaña', async () => {
    render(<ExpedienteDetailPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Gestión' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Escribir sin guardar' }));

    fireEvent.click(screen.getByRole('button', { name: 'Seguimiento' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Seguir editando' }));
    expect(screen.getByText('Contenido gestión')).toBeInTheDocument();
    expect(screen.queryByText('Contenido seguimiento')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Seguimiento' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));
    expect(await screen.findByText('Contenido seguimiento')).toBeInTheDocument();
  });

  it('en «Gestión» las autorizaciones tienen tarjeta propia y releen la ficha al cambiar', async () => {
    render(<ExpedienteDetailPage />);
    expect(await screen.findByRole('button', { name: 'Ver autorizaciones' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Gestión' }));
    const list = await screen.findByRole('list', { name: 'Autorizaciones por finalidad' });
    expect(screen.queryByRole('button', { name: 'Ver autorizaciones' })).not.toBeInTheDocument();
    expect(screen.queryByText('Tarjeta de soportes')).not.toBeInTheDocument();

    crmApiMock.listConsents.mockResolvedValue({
      data: [{ consentType: 'DATA_TREATMENT', status: 'ACCEPTED' }],
    });
    const calls = crmApiMock.getExpedienteBootstrap.mock.calls.length;
    fireEvent.click(
      within(list).getByRole('button', { name: /^(Ver|Registrar) tratamiento de datos$/ }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Registrar en el panel' }));

    await waitFor(() => expect(crmApiMock.getExpedienteBootstrap).toHaveBeenCalledTimes(calls + 1));
  });

  it('con crm.expedientes.supports.read muestra la tarjeta de soportes', async () => {
    mockUsePermissions.mockReturnValue({
      status: 'ready',
      effectivePermissions: NO_RESOLVED_PERMISSIONS,
      hasPermission: (permission: AccessPermissionKey) =>
        permission === AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ,
    });
    render(<ExpedienteDetailPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Gestión' }));

    expect(await screen.findByText('Tarjeta de soportes')).toBeInTheDocument();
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
    const responsibleNamed = (name: string) =>
      buildExpedienteBootstrapResponse({
        responsibility: {
          currentResponsibleUserId: 'user-2',
          currentResponsible: { name, role: 'SALES' },
        },
      });

    render(<ExpedienteDetailPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Gestión' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Guardar sección' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar sección' }));
    await waitFor(() => expect(refreshResolvers).toHaveLength(2));

    await act(async () => {
      refreshResolvers[0]?.(responsibleNamed('Respuesta vieja'));
    });
    expect(screen.queryByText('Respuesta vieja')).not.toBeInTheDocument();

    await act(async () => {
      refreshResolvers[1]?.(responsibleNamed('Respuesta nueva'));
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

  it('aplica la etapa propuesta una sola vez aunque se pulse dos veces', async () => {
    render(<ExpedienteDetailPage />);

    const advance = await screen.findByRole('button', { name: 'Pasar a Precalificado' });
    fireEvent.click(advance);
    fireEvent.click(advance);

    await screen.findByText('La etapa cambió a Precalificado.');
    expect(crmApiMock.transitionExpedienteStatus).toHaveBeenCalledTimes(1);
    expect(crmApiMock.transitionExpedienteStatus).toHaveBeenCalledWith('exp-1', {
      targetStatus: 'PRECALIFICADO',
    });
    expect(invalidateExpedienteTimelineCache).toHaveBeenCalledWith('tenant-id:tenant-1', 'exp-1');
  });

  it('sin crm.expedientes.transition no ofrece cambiar la etapa ni avanzar', async () => {
    mockUsePermissions.mockReturnValue({
      status: 'ready',
      effectivePermissions: NO_RESOLVED_PERMISSIONS,
      hasPermission: (permission: AccessPermissionKey) =>
        permission === AccessPermissionKey.CRM_EXPEDIENTES_MANAGE,
    });
    render(<ExpedienteDetailPage />);

    expect(
      await screen.findByText('Tu perfil no permite cambiar la etapa de la oportunidad.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Pasar a/u })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cambiar etapa' })).not.toBeInTheDocument();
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
      await openStageDialog();
      await chooseStage('Cliente activo');
      applyStageChange();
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
      await openStageDialog();
      const select = screen.getByLabelText('Nueva etapa');
      fireEvent.click(select);
      const listbox = await screen.findByRole('listbox');
      return { select, listbox };
    }

    it.each(['LISTO_PARA_INSTALACION', 'INSTALACION_AGENDADA'])(
      'UX6: sin el permiso, «Cliente activo» no se ofrece y se ve la ayuda en %s',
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

    it('con el permiso la opción está en la lista, sin ayuda, y nunca viene preseleccionada', async () => {
      mockBootstrap({ canCloseByException: true });
      render(<ExpedienteDetailPage />);

      const { select, listbox } = await openStatusOptions();
      expect(within(listbox).getByRole('option', { name: 'Cliente activo' })).toBeInTheDocument();
      expect(select).not.toHaveTextContent('Cliente activo');
      expect(
        screen.queryByText('El cierre como cliente activo ocurre solo al terminar la instalación.'),
      ).not.toBeInTheDocument();
    });

    it('al volver con otra etapa recalcula el destino en vez de heredar «Cliente activo»', async () => {
      mockBootstrap({ canCloseByException: true });
      render(<ExpedienteDetailPage />);
      await openStageDialog();
      await chooseStage('Cliente activo');

      mockBootstrap({ canCloseByException: true }, 'LISTO_PARA_INSTALACION');
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
      });

      expect(screen.getByLabelText('Nueva etapa')).toHaveTextContent('Instalación agendada');
    });

    it.each([false, true])(
      'UX6: «Cliente activo» nunca se propone como siguiente paso (permiso de cierre: %s)',
      async (canCloseByException) => {
        mockBootstrap({
          canCloseByException,
          pipelineRecommendation: {
            currentStatus: 'INSTALACION_AGENDADA',
            suggestedStatus: 'CLIENTE_ACTIVO',
            recommendationReason: 'Todo listo.',
            blockingRequirements: [],
            informationalRequirements: [],
          },
        });
        render(<ExpedienteDetailPage />);

        await screen.findByRole('button', { name: 'Cambiar etapa' });
        expect(screen.queryByRole('button', { name: /^Pasar a/u })).not.toBeInTheDocument();
      },
    );

    it('UX7: elegir «Cliente activo» no abre el diálogo; «Aplicar cambio» sí, y oculta el motivo opcional', async () => {
      mockBootstrap({ canCloseByException: true }, 'LISTO_PARA_INSTALACION');
      render(<ExpedienteDetailPage />);

      await openStageDialog();
      expect(screen.getByLabelText('Motivo (opcional)')).toBeInTheDocument();
      await chooseStage('Cliente activo');
      expect(
        screen.queryByRole('dialog', { name: 'Cerrar como cliente activo' }),
      ).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Motivo (opcional)')).not.toBeInTheDocument();

      applyStageChange();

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
        await openStageDialog();
        await chooseStage('Descartado');
        applyStageChange();
      }

      it('409 EXPEDIENTE_DISCARD_VISIT_ACTIVE: explica el bloqueo con texto propio', async () => {
        await discardWith(new ApiError(409, 'EXPEDIENTE_DISCARD_VISIT_ACTIVE', 'mensaje crudo'));

        const title = await screen.findByText('No se puede descartar la oportunidad');
        expect(title.parentElement).toHaveTextContent(
          'Tiene una visita de instalación vigente. Cancélala primero en Programación; si la orden de trabajo aún no tiene cita, anúlala en Operaciones.',
        );
        expect(screen.queryByText('mensaje crudo')).not.toBeInTheDocument();
        expect(screen.queryByText('No fue posible cambiar la etapa')).not.toBeInTheDocument();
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
        applyStageChange();

        await waitFor(() =>
          expect(
            screen.queryByText('No se puede descartar la oportunidad'),
          ).not.toBeInTheDocument(),
        );
        expect(crmApiMock.transitionExpedienteStatus).toHaveBeenCalledTimes(2);
      });

      it('un 409 con otro código no muestra el aviso de visita', async () => {
        await discardWith(new ApiError(409, 'OTRO_CONFLICTO', 'conflicto'));

        expect(await screen.findByText('No fue posible cambiar la etapa')).toBeInTheDocument();
        expect(screen.queryByText('No se puede descartar la oportunidad')).not.toBeInTheDocument();
      });

      it('409 EXPEDIENTE_CHANGED no muestra ese aviso', async () => {
        await discardWith(new ApiError(409, 'EXPEDIENTE_CHANGED', 'cambió'));

        expect(await screen.findByText('No fue posible cambiar la etapa')).toBeInTheDocument();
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

    it('éxito: el foco vuelve a «Cambiar etapa» al cerrarse el diálogo', async () => {
      mockBootstrap({ canCloseByException: true });
      await openCloseDialog();

      writeReason('Servicio sin visita');
      submit();

      await screen.findByText('La oportunidad quedó como cliente activo.');
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Cambiar etapa' })).toHaveFocus(),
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
      expect(success.closest('[role="status"], [role="alert"]')).toContainElement(note);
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

      it('422 sin autorización del titular: muestra que se registra en Cumplimiento', async () => {
        const message =
          'Para reactivar el suscriptor, el titular debe tener vigente la autorización de tratamiento de datos. Regístrala en Cumplimiento, en la ficha del suscriptor, y vuelve a intentarlo.';
        await reactivateWith(new ApiError(422, 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED', message));

        expect(await screen.findByText(message)).toBeInTheDocument();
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
      'UX10: cerrar con %s devuelve el foco a «Cambiar etapa» y no cambia la etapa',
      async (_name, close) => {
        mockBootstrap({ canCloseByException: true });
        await openCloseDialog();

        close();

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        await waitFor(() =>
          expect(screen.getByRole('button', { name: 'Cambiar etapa' })).toHaveFocus(),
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

    describe('etapas cerradas (ADR-026, CA-13)', () => {
      const optionNames = (listbox: HTMLElement) =>
        within(listbox)
          .getAllByRole('option')
          .map((option) => option.textContent);

      it('en «Cliente activo» solo ofrece «Descartado»', async () => {
        mockBootstrap({ canCloseByException: true }, 'CLIENTE_ACTIVO');
        render(<ExpedienteDetailPage />);

        const { listbox } = await openStatusOptions();
        expect(optionNames(listbox)).toEqual(['Descartado']);
      });

      it('entre etapas abiertas sigue ofreciendo saltar y retroceder', async () => {
        mockBootstrap({ canCloseByException: true }, 'EN_COTIZACION');
        render(<ExpedienteDetailPage />);

        const { listbox } = await openStatusOptions();
        expect(optionNames(listbox)).toEqual([
          'Nuevo',
          'Precalificado',
          'Validando cobertura',
          'Listo para instalación',
          'Instalación agendada',
          'Cliente activo',
          'Descartado',
        ]);
      });

      it('en «Descartado» no ofrece «Cambiar etapa» y deja «Reactivar oportunidad»', async () => {
        mockBootstrap({ canCloseByException: true }, 'DESCARTADO');
        render(<ExpedienteDetailPage />);

        await screen.findByRole('button', { name: 'Reactivar oportunidad' });
        expect(screen.queryByRole('button', { name: 'Cambiar etapa' })).not.toBeInTheDocument();
      });

      it('al descartar, el foco queda en el recorrido de etapas y no se pierde', async () => {
        mockBootstrap({}, 'EN_COTIZACION');
        render(<ExpedienteDetailPage />);
        await openStageDialog();
        await chooseStage('Descartado');
        mockBootstrap({}, 'DESCARTADO');
        applyStageChange();

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        await waitFor(() =>
          expect(screen.getByRole('group', { name: 'Estado de la oportunidad' })).toHaveFocus(),
        );
        expect(screen.queryByRole('button', { name: 'Cambiar etapa' })).not.toBeInTheDocument();
      });

      it('409 EXPEDIENTE_STAGE_CLOSED: muestra el mensaje de la API dentro del diálogo', async () => {
        const message = 'La oportunidad está descartada. Reactívala para cambiar su etapa.';
        mockBootstrap({}, 'EN_COTIZACION');
        crmApiMock.transitionExpedienteStatus.mockRejectedValue(
          new ApiError(409, 'EXPEDIENTE_STAGE_CLOSED', message),
        );
        render(<ExpedienteDetailPage />);
        const dialog = await openStageDialog();
        await chooseStage('Precalificado');
        applyStageChange();

        expect(await within(dialog).findByText(message)).toBeInTheDocument();
        expect(within(dialog).getByText('No fue posible cambiar la etapa')).toBeInTheDocument();
      });
    });
  });

  describe('suscriptor sin activar en el detalle', () => {
    const PROSPECT = {
      id: 'subscriber-pending',
      status: 'PROSPECT',
      fullName: 'Juan Perez',
      activationRequirements: { fiscalMissing: ['VAT_RESPONSIBILITY'], contactMissing: true },
    };
    const CONTACT_ROW = 'Teléfono o correo de contacto — ficha del suscriptor, pestaña Datos';

    // Sin otros faltantes: las filas del suscriptor quedan entre las visibles.
    function mockProspect(status: string, overrides: Record<string, unknown> = {}) {
      const completeness = { ...buildExpedienteResponse().completeness, missingRequirements: [] };
      crmApiMock.getExpedienteBootstrap.mockResolvedValue(
        buildExpedienteBootstrapResponse(
          {
            subscriberSummary: PROSPECT,
            completeness,
            pipelineRecommendation: null,
            ...overrides,
          },
          { status },
        ),
      );
    }

    it('UX1: en «Listo para instalación» con prospecto lista lo que falta con enlaces a la ficha', async () => {
      mockUsePermissions.mockReturnValue({
        status: 'ready',
        effectivePermissions: NO_RESOLVED_PERMISSIONS,
        hasPermission: () => true,
      });
      mockProspect('LISTO_PARA_INSTALACION');
      render(<ExpedienteDetailPage />);

      expect(await screen.findByText(CONTACT_ROW)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: new RegExp(CONTACT_ROW, 'u') })).toHaveAttribute(
        'href',
        '/dashboard/crm/subscribers/subscriber-pending?tab=datos',
      );
      expect(screen.getByRole('link', { name: 'Ir al suscriptor' })).toBeInTheDocument();
      expect(screen.queryByText('El suscriptor aún no está activo')).not.toBeInTheDocument();
    });

    it('UX5: sin crm.subscribers.read las filas van como texto, sin enlaces ni botón', async () => {
      mockProspect('LISTO_PARA_INSTALACION');
      render(<ExpedienteDetailPage />);

      expect(await screen.findByText(CONTACT_ROW)).toBeInTheDocument();
      expect(
        screen.getByText('Pide a quien administra suscriptores que los complete.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Ir al suscriptor' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /ficha del suscriptor/ })).not.toBeInTheDocument();
    });

    it('UX3: «Cliente activo» con prospecto avisa y no muestra «Siguiente paso»', async () => {
      mockProspect('CLIENTE_ACTIVO');
      render(<ExpedienteDetailPage />);

      expect(
        await screen.findByText(
          'La oportunidad está cerrada, pero el suscriptor sigue sin activar',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText('Siguiente paso')).not.toBeInTheDocument();
    });

    it('UX4: un fallo por datos del suscriptor va a «Pendientes», sin «Reintentar conversión»', async () => {
      mockProspect('INSTALACION_AGENDADA', {
        conversionFailure: {
          eventName: 'crm.expediente.activated',
          errorCode: 'SUBSCRIBER_FISCAL_DATA_INCOMPLETE',
          attempts: 1,
          lastFailedAt: '2026-10-15T12:00:00.000Z',
          missing: ['VAT_RESPONSIBILITY'],
          causeInSubscriber: true,
        },
      });
      render(<ExpedienteDetailPage />);

      expect(await screen.findByText(CONTACT_ROW)).toBeInTheDocument();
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
      expect(crmApiMock.updateExpedienteSection).toHaveBeenCalledWith('exp-1', 'contact', {
        emailPrimary: 'a@example.test',
      });
    });
    expect(invalidateExpedienteTimelineCache).toHaveBeenCalledWith('tenant-id:tenant-1', 'exp-1');
  });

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

  it('ofrece coordinar la visita desde «Siguiente paso», sin tarjeta aparte', async () => {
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

    expect(await screen.findByRole('button', { name: 'Agendar ahora' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enviar a pendientes' })).toBeInTheDocument();
    expect(screen.getByText('Coordina la visita de instalación.')).toBeInTheDocument();
    expect(screen.queryByText('Coordinación de visita')).not.toBeInTheDocument();
    expect(
      screen.getByText('Soportes documentales: falta copia de documento de identidad'),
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

    expect(await screen.findByText('1 de 1 secciones completas')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Ver detalle'));
    expect(screen.getByText('Soportes documentales: 100%')).toBeInTheDocument();
    expect(screen.queryByText(/Soportes documentales: falta/u)).not.toBeInTheDocument();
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

  it('en «Listo» sin cumplir pide completar datos y no ofrece coordinar', async () => {
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(
      buildExpedienteBootstrapResponse({}, { status: 'LISTO_PARA_INSTALACION' }),
    );
    render(<ExpedienteDetailPage />);

    expect(
      await screen.findByText('Completa los datos antes de coordinar la visita.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Completar datos' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Agendar ahora' })).not.toBeInTheDocument();
    expect(createCrmVisitRequestAndRouteMock).not.toHaveBeenCalled();
  });

  it('en «Listo» con requisitos los nombra, abre su sección y el diálogo los repite', async () => {
    const completeness = {
      ...buildExpedienteResponse().completeness,
      installationReadiness: {
        status: 'NOT_READY',
        canTransition: false,
        title: 'Faltan datos para pasar a Listo para instalación',
        message: 'Para pasar a Listo para instalación falta: Dirección principal.',
        blockingRequirements: [
          {
            sectionKey: 'address',
            sectionLabel: 'Dirección',
            fieldKey: 'address',
            fieldLabel: 'Dirección principal',
          },
        ],
      },
    };
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(
      buildExpedienteBootstrapResponse({ completeness }, { status: 'EN_COTIZACION' }),
    );
    render(<ExpedienteDetailPage />);

    expect(
      await screen.findByText('Para pasar a Listo para instalación falta: dirección principal.'),
    ).toBeInTheDocument();
    await openStageDialog();
    expect(
      within(screen.getByRole('dialog')).getByText(
        'Para pasar a Listo para instalación falta: dirección principal.',
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Aplicar cambio' }),
    ).toBeDisabled();
  });

  describe('«Instalación agendada» elegida a mano sin ticket ni orden vinculados', () => {
    const missingRefs = () =>
      Object.assign(new ApiError(400, 'INVALID_STATUS_TRANSITION', 'transición inválida'), {
        details: { missingFields: ['Ticket vinculado', 'Orden de trabajo vinculada'] },
      });

    async function applyScheduled(status: string, beforeChange?: () => Promise<void>) {
      const completeness = {
        ...buildExpedienteResponse().completeness,
        overall: 90,
        installationReadiness: {
          status: 'READY_COMPLETE',
          canTransition: true,
          title: 'Listo para instalación',
          message: 'La instalación puede coordinarse.',
        },
      };
      crmApiMock.getExpedienteBootstrap.mockResolvedValue(
        buildExpedienteBootstrapResponse({ completeness }, { status }),
      );
      // «Gestión» relee el detalle: debe decir lo mismo que el arranque.
      crmApiMock.getExpediente.mockResolvedValue(
        buildExpedienteResponse({ data: buildExpediente({ status }), completeness }),
      );
      crmApiMock.transitionExpedienteStatus.mockRejectedValue(missingRefs());
      render(<ExpedienteDetailPage />);
      await beforeChange?.();
      await openStageDialog();
      if (status !== 'LISTO_PARA_INSTALACION') await chooseStage('Instalación agendada');
      applyStageChange();
    }

    const href = '/dashboard/scheduling/agenda?visitRequestId=vr-001';
    const activeWork = { ...NO_FIELD_WORK, kind: 'visit-request', visitRequestId: 'vr-001', href };

    it.each([
      // Las tres navegaciones: visita ya activa, visita encontrada al mirar y visita recién creada.
      ['con una visita activa', () => (mockFieldWork = activeWork)],
      [
        'al encontrar una visita antes de crear',
        () => {
          // Solo se vuelve a mirar la visita con permiso de agenda.
          mockUsePermissions.mockReturnValue({
            status: 'ready',
            effectivePermissions: NO_RESOLVED_PERMISSIONS,
            hasPermission: (permission: AccessPermissionKey) =>
              permission === AccessPermissionKey.CRM_EXPEDIENTES_MANAGE ||
              permission === AccessPermissionKey.CRM_EXPEDIENTES_TRANSITION ||
              permission === AccessPermissionKey.WFM_SCHEDULE_READ,
          });
          mockLoadFieldWork.mockResolvedValue(activeWork);
        },
      ],
      [
        'al crear la visita',
        () =>
          createCrmVisitRequestAndRouteMock.mockResolvedValue({
            visitRequest: { id: 'vr-001' } as never,
            href,
          }),
      ],
    ])('con cambios sin guardar pide confirmar antes de navegar: %s', async (_case, arrange) => {
      arrange();
      await applyScheduled('LISTO_PARA_INSTALACION', async () => {
        fireEvent.click(await screen.findByRole('button', { name: 'Gestión' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Escribir sin guardar' }));
      });

      const leave = await screen.findByRole('button', { name: 'Salir sin guardar' });
      expect(mockPush).not.toHaveBeenCalled();
      fireEvent.click(leave);
      await waitFor(() => expect(mockPush).toHaveBeenCalledWith(href));
    });

    it('sin poder coordinar, explica los faltantes y el diálogo sigue abierto', async () => {
      await applyScheduled('EN_COTIZACION');

      expect(await screen.findByText(/Faltantes: Ticket vinculado/u)).toBeInTheDocument();
      expect(screen.getByRole('dialog', { name: 'Cambiar etapa' })).toBeInTheDocument();
      expect(createCrmVisitRequestAndRouteMock).not.toHaveBeenCalled();
    });

    it('si coordinar falla, lo dice en el diálogo', async () => {
      createCrmVisitRequestAndRouteMock.mockRejectedValue(new Error('respuesta interna'));
      await applyScheduled('LISTO_PARA_INSTALACION');

      const dialog = await screen.findByRole('dialog', { name: 'Cambiar etapa' });
      expect(
        await within(dialog).findByText(/No fue posible coordinar la visita de instalación/u),
      ).toBeInTheDocument();
      expect(screen.queryByText('respuesta interna')).not.toBeInTheDocument();
    });

    it('cuando se puede, coordina la visita y cierra el diálogo', async () => {
      createCrmVisitRequestAndRouteMock.mockResolvedValue({
        visitRequest: { id: 'vr-001' } as never,
        href: '/dashboard/scheduling/agenda?visitRequestId=vr-001',
      });
      await applyScheduled('LISTO_PARA_INSTALACION');

      await waitFor(() =>
        expect(mockPush).toHaveBeenCalledWith('/dashboard/scheduling/agenda?visitRequestId=vr-001'),
      );
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });
  });

  describe('coordinación y relectura de la visita', () => {
    function mockReady(permissions: AccessPermissionKey[] = []) {
      mockUsePermissions.mockReturnValue({
        status: 'ready',
        effectivePermissions: NO_RESOLVED_PERMISSIONS,
        hasPermission: (permission: AccessPermissionKey) => permissions.includes(permission),
      });
      const completeness = {
        ...buildExpedienteResponse().completeness,
        overall: 90,
        installationReadiness: {
          status: 'READY_COMPLETE',
          canTransition: true,
          title: 'Listo para instalación',
          message: 'La instalación puede coordinarse.',
        },
      };
      crmApiMock.getExpedienteBootstrap.mockResolvedValue(
        buildExpedienteBootstrapResponse({ completeness }, { status: 'LISTO_PARA_INSTALACION' }),
      );
      crmApiMock.getExpediente.mockResolvedValue(
        buildExpedienteResponse({
          data: buildExpediente({ status: 'LISTO_PARA_INSTALACION', neighborhood: 'Centro' }),
        }),
      );
      createCrmVisitRequestAndRouteMock.mockResolvedValue({
        visitRequest: { id: 'vr-001' } as never,
        href: '/dashboard/scheduling/destino',
      });
    }

    it('«Enviar a pendientes» crea la solicitud para la bandeja y navega', async () => {
      mockReady();
      render(<ExpedienteDetailPage />);

      fireEvent.click(await screen.findByRole('button', { name: 'Enviar a pendientes' }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard/scheduling/destino'));
      expect(createCrmVisitRequestAndRouteMock).toHaveBeenCalledWith(
        expect.objectContaining({ nextAction: 'send-to-pending' }),
      );
    });

    it('«Coordinar otra visita» envía el motivo como visita adicional, con el sector', async () => {
      mockReady([AccessPermissionKey.WFM_SCHEDULE_READ]);
      mockFieldWork = { ...NO_FIELD_WORK, kind: 'pending_inbox', href: '/pendientes/1' };
      render(<ExpedienteDetailPage />);

      fireEvent.click(await screen.findByRole('button', { name: 'Coordinar otra visita' }));
      fireEvent.change(screen.getByLabelText('Motivo de la segunda visita'), {
        target: { value: 'Segunda revisión' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Agendar de todas formas' }));

      await waitFor(() =>
        expect(createCrmVisitRequestAndRouteMock).toHaveBeenCalledWith(
          expect.objectContaining({
            isAdditional: true,
            additionalReason: 'Segunda revisión',
            sector: 'Centro',
          }),
        ),
      );
    });

    it('al recuperar el foco vuelve a consultar la visita', async () => {
      mockReady([AccessPermissionKey.WFM_SCHEDULE_READ]);
      render(<ExpedienteDetailPage />);
      await screen.findByRole('button', { name: 'Agendar ahora' });
      expect(mockLoadFieldWork).not.toHaveBeenCalled();

      await act(async () => {
        window.dispatchEvent(new Event('focus'));
      });

      expect(mockLoadFieldWork).toHaveBeenCalledWith(true);
    });
  });

  it('anonimizada: sin «Cambiar etapa», acciones ni «Pendientes»', async () => {
    mockUsePermissions.mockReturnValue({
      status: 'ready',
      effectivePermissions: NO_RESOLVED_PERMISSIONS,
      hasPermission: () => true,
    });
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(
      buildExpedienteBootstrapResponse({}, { anonymizedAt: '2026-08-01T10:00:00.000Z' }),
    );
    render(<ExpedienteDetailPage />);

    expect(await screen.findByText(/fueron anonimizados/u)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cambiar etapa' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', {
        name: /^(Pasar a|Agendar|Enviar a|Completar|Ver datos|Reactivar|Registrar)/u,
      }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Pendientes' })).not.toBeInTheDocument();
  });

  it('anonimizada: «Gestión» no monta Soportes ni Autorizaciones', async () => {
    mockUsePermissions.mockReturnValue({
      status: 'ready',
      effectivePermissions: NO_RESOLVED_PERMISSIONS,
      hasPermission: () => true,
    });
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(
      buildExpedienteBootstrapResponse({}, { anonymizedAt: '2026-08-01T10:00:00.000Z' }),
    );
    render(<ExpedienteDetailPage />);
    crmApiMock.getExpediente.mockResolvedValue(
      buildExpedienteResponse({
        data: buildExpediente({ anonymizedAt: '2026-08-01T10:00:00.000Z' }),
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Gestión' }));

    expect(await screen.findByText('Contenido gestión')).toBeInTheDocument();
    expect(screen.queryByText('Tarjeta de soportes')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Autorizaciones' })).not.toBeInTheDocument();
  });

  it('datos bloqueados: sin «Cambiar etapa», recorrido, columna ni pestañas', async () => {
    crmApiMock.getExpedienteBootstrap.mockResolvedValue(
      buildExpedienteBootstrapResponse({}, { privacyRestricted: true }),
    );
    render(<ExpedienteDetailPage />);

    expect(await screen.findByText('Datos bloqueados')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cambiar etapa' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('list', { name: 'Etapas de la oportunidad' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Datos del caso')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Vista general' })).not.toBeInTheDocument();
  });

  it('evita solicitudes duplicadas mientras la coordinación está en curso', async () => {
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

    const coordinateButton = await screen.findByRole('button', { name: 'Agendar ahora' });
    fireEvent.click(coordinateButton);

    await waitFor(() => {
      expect(createCrmVisitRequestAndRouteMock).toHaveBeenCalledTimes(1);
    });
    // Envío en curso: el botón del sistema bloquea el clic sin perder el foco (§3.1).
    expect(coordinateButton).toHaveAttribute('aria-disabled', 'true');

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
