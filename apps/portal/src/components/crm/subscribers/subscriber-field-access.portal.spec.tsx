/**
 * «Restringido por tu rol» por grupo de campos del suscriptor (ADR-120 ola 1, B4; PRD-MOD00 §4.3.5).
 * El portal decide por permiso efectivo y no por rol: ficha, resumen, peek, tarjeta móvil, secciones,
 * mapa y perfil tributario.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  AccessPermissionKey,
  CustomerSegment,
  DocumentType,
  PersonType,
  SubscriberStatus,
  VatTreatment,
  type SubscriberListItem,
} from '@iwana/shared';
import {
  contractsApi,
  subscriberTaxApi,
  subscribersApi,
  type Contract,
  type Subscriber360Response,
  type SubscriberRecord,
} from '@/lib/api-client';
import { SubscriberFiscalSection } from './SubscriberFiscalSection';
import { SubscriberIdentityCard } from './SubscriberIdentityCard';
import { SubscriberMobileCard } from './SubscriberMobileCard';
import { SubscriberOverviewTab } from './SubscriberOverviewTab';
import { SubscriberPeek } from './SubscriberPeek';
import { SubscriberSections } from './SubscriberSections';
import { TaxProfileBlock } from './TaxProfileBlock';
import { formatSubscriberListIdentityDetails } from './subscriber-ui';

type Status = 'ready' | 'degraded' | 'loading';
const mockAccess: { status: Status; granted: Set<AccessPermissionKey>; ctx: unknown } = {
  status: 'ready',
  granted: new Set(),
  ctx: null,
};

// Contexto estable entre renders (un objeto nuevo por llamada reiniciaría efectos que lo observan).
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () =>
    (mockAccess.ctx ??= {
      status: mockAccess.status,
      effectivePermissions: mockAccess.granted,
      hasPermission: (key: AccessPermissionKey) => mockAccess.granted.has(key),
      hasAnyPermission: (keys: readonly AccessPermissionKey[]) =>
        keys.some((key) => mockAccess.granted.has(key)),
      retry: jest.fn(),
    }),
}));

jest.mock('@/components/shared/portal-ui', () => {
  const actual = jest.requireActual('@/components/shared/portal-ui');
  return {
    ...actual,
    PortalSidePeek: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
      open ? <section role="dialog">{children}</section> : null,
  };
});
jest.mock('./LocationPreviewMap', () => ({
  __esModule: true,
  default: () => <div>Mapa sintético</div>,
}));
jest.mock('./SubscriberLifecycleDialog', () => ({ SubscriberLifecycleDialog: () => null }));
jest.mock('./SubscriberActivityCard', () => ({ SubscriberActivityCard: () => null }));

const RESTRICTED = 'Restringido por tu rol';

function grant(status: Status, ...keys: AccessPermissionKey[]) {
  mockAccess.status = status;
  mockAccess.granted = new Set(keys);
  mockAccess.ctx = null;
}

const K = AccessPermissionKey;

function record(overrides: Partial<SubscriberRecord> = {}): SubscriberRecord {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    tenantId: 'tenant-synthetic',
    partyId: null,
    userId: null,
    privacyRestricted: false,
    anonymizedAt: null,
    anonymizedRequestId: null,
    status: SubscriberStatus.ACTIVE,
    personType: PersonType.NATURAL,
    customerSegment: CustomerSegment.RESIDENTIAL,
    stratum: 3,
    vatTreatment: VatTreatment.STANDARD,
    taxRegime: null,
    vatResponsibility: null,
    rutResponsibilities: [],
    legalRepresentative: null,
    expedienteId: null,
    convertedAt: null,
    activatedAt: null,
    documentType: DocumentType.CC,
    documentNumber: null,
    nit: null,
    nitVerificationDigit: null,
    firstName: 'Titular',
    lastName: 'Sintético',
    businessName: null,
    commercialName: null,
    birthDate: null,
    altContactName: null,
    altContactPhone: null,
    whatsapp: null,
    email: 'titular@example.test',
    phone: '3000000001',
    contactPending: false,
    address: 'Calle sintética 1',
    neighborhood: 'Barrio sintético',
    city: 'BOGOTA',
    department: 'CUNDINAMARCA',
    postalCode: null,
    latitude: 4.61,
    longitude: -74.08,
    coverageNodeId: null,
    externalId: null,
    manualOverrideReason: null,
    createdBy: null,
    createdAt: '2026-10-01T10:00:00.000Z',
    updatedAt: '2026-10-01T10:00:00.000Z',
    deletedAt: null,
    hasLiveContracts: false,
    fiscalCompleteness: { complete: true, missing: [] },
    ...overrides,
  } as SubscriberRecord;
}

function listItem(overrides: Partial<SubscriberListItem> = {}): SubscriberListItem {
  return {
    ...record(),
    primaryService: null,
    otherLiveServicesCount: 0,
    ...overrides,
  } as unknown as SubscriberListItem;
}

describe('Grupos de campos sin permiso — tarjeta móvil y listado', () => {
  const renderCard = (subscriber: SubscriberListItem) =>
    render(
      <ul>
        <SubscriberMobileCard
          subscriber={subscriber}
          index={0}
          countryPrefix="+57"
          onOpen={jest.fn()}
        />
      </ul>,
    );

  it('sin contact.list ni document.list dice «Restringido por tu rol» y no ofrece llamar', () => {
    grant('ready', K.CRM_SUBSCRIBERS_LIST);
    renderCard(listItem());

    expect(screen.getByText(RESTRICTED, { selector: 'span' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Llamar a/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Documento restringido por tu rol/)).toBeInTheDocument();
  });

  it('con contact.list y document.list muestra el contacto y no avisa de restricción', () => {
    grant(
      'ready',
      K.CRM_SUBSCRIBERS_LIST,
      K.CRM_SUBSCRIBERS_CONTACT_LIST,
      K.CRM_SUBSCRIBERS_DOCUMENT_LIST,
    );
    renderCard(listItem({ documentNumber: 'DOC-SINTETICO' }));

    expect(screen.getByRole('link', { name: 'Llamar a Titular Sintético' })).toBeInTheDocument();
    expect(screen.queryByText(RESTRICTED, { exact: false })).not.toBeInTheDocument();
    expect(screen.queryByText(/Documento restringido/)).not.toBeInTheDocument();
  });

  it.each<[string, Status, AccessPermissionKey[]]>([
    ['permisos en carga', 'loading', []],
    ['permisos degradados', 'degraded', []],
    ['conjunto efectivo vacío', 'ready', []],
  ])(
    'con %s no declara restringido ningún grupo (el portal no sabe el permiso)',
    (_label, s, keys) => {
      grant(s, ...keys);
      renderCard(listItem());

      expect(screen.queryByText(RESTRICTED, { exact: false })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Llamar a Titular Sintético' })).toBeInTheDocument();
    },
  );

  it('el NIT de persona jurídica no es parte del grupo Documento: no se marca restringido', () => {
    const juridica = listItem({
      personType: PersonType.JURIDICA,
      nit: '900000000',
      businessName: 'Empresa sintética',
    });

    expect(formatSubscriberListIdentityDetails(juridica, { documentRestricted: true })).not.toMatch(
      /restringido/i,
    );
    expect(formatSubscriberListIdentityDetails(juridica, { documentRestricted: true })).toContain(
      '900000000',
    );
  });

  it('un titular con datos bloqueados no recibe línea de documento ni de contacto restringido', () => {
    grant('ready', K.CRM_SUBSCRIBERS_LIST);
    renderCard(listItem({ privacyRestricted: true }));

    expect(screen.queryByText(RESTRICTED, { exact: false })).not.toBeInTheDocument();
  });
});

describe('Grupos de campos sin permiso — peek', () => {
  const getById = jest.spyOn(subscribersApi, 'getById');
  const listContracts = jest.spyOn(contractsApi, 'listBySubscriber');

  beforeEach(() => {
    getById.mockResolvedValue(record());
    listContracts.mockResolvedValue({ data: [] as Contract[] } as Awaited<
      ReturnType<typeof contractsApi.listBySubscriber>
    >);
  });
  afterEach(() => jest.clearAllMocks());

  const renderPeek = () =>
    render(
      <SubscriberPeek
        open
        subscriberId="00000000-0000-4000-8000-000000000001"
        countryPrefix="+57"
        projectedContact={{ phone: '3000000001', altContactPhone: null, whatsapp: null }}
        onClose={jest.fn()}
        onChanged={jest.fn()}
        onGoToServices={jest.fn()}
      />,
    );

  it('sin contact.read ni contact.list oculta el correo y el teléfono y lo dice', async () => {
    grant('ready', K.CRM_SUBSCRIBERS_READ);
    renderPeek();

    const section = (await screen.findByRole('heading', { name: 'Contacto' })).closest('section')!;
    expect(within(section).getByText(RESTRICTED)).toBeInTheDocument();
    expect(screen.queryByText('titular@example.test')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Llamar a/ })).not.toBeInTheDocument();
  });

  it('con contact.read y contact.list muestra el contacto sin aviso', async () => {
    grant(
      'ready',
      K.CRM_SUBSCRIBERS_READ,
      K.CRM_SUBSCRIBERS_CONTACT_READ,
      K.CRM_SUBSCRIBERS_CONTACT_LIST,
    );
    renderPeek();

    expect(await screen.findByText('titular@example.test')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Llamar a/ })).toBeInTheDocument();
    expect(screen.queryByText(RESTRICTED)).not.toBeInTheDocument();
  });

  it('el técnico con contact.read_assigned ve el contacto de la ficha', async () => {
    grant('ready', K.CRM_SUBSCRIBERS_READ_ASSIGNED, K.CRM_SUBSCRIBERS_CONTACT_READ_ASSIGNED);
    renderPeek();

    expect(await screen.findByText('titular@example.test')).toBeInTheDocument();
    expect(screen.queryByText(RESTRICTED)).not.toBeInTheDocument();
  });
});

describe('Grupos de campos sin permiso — ficha, resumen y secciones', () => {
  it('tarjeta de contacto: sin contact.read ni address.read agrupa la restricción en una fila por grupo', () => {
    grant('ready', K.CRM_SUBSCRIBERS_READ);
    render(
      <SubscriberIdentityCard
        subscriber={record()}
        badges={[]}
        hasOrigin={false}
        onOpenData={jest.fn()}
      />,
    );

    expect(screen.getByText('Correo y teléfonos')).toBeInTheDocument();
    expect(screen.getByText('Ubicación')).toBeInTheDocument();
    expect(screen.getAllByText(RESTRICTED)).toHaveLength(2);
    expect(screen.queryByText('titular@example.test')).not.toBeInTheDocument();
    expect(screen.queryByText('3000000001')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Llamar a/ })).not.toBeInTheDocument();
  });

  it('tarjeta de contacto: con los dos grupos muestra los datos y no avisa', () => {
    grant(
      'ready',
      K.CRM_SUBSCRIBERS_READ,
      K.CRM_SUBSCRIBERS_CONTACT_READ,
      K.CRM_SUBSCRIBERS_ADDRESS_READ,
    );
    render(
      <SubscriberIdentityCard
        subscriber={record()}
        badges={[]}
        hasOrigin={false}
        onOpenData={jest.fn()}
      />,
    );

    expect(screen.getByText('titular@example.test')).toBeInTheDocument();
    expect(screen.queryByText(RESTRICTED)).not.toBeInTheDocument();
  });

  it('tarjeta de contacto expandida: «Dirección» queda restringida sin address.read', async () => {
    grant('ready', K.CRM_SUBSCRIBERS_READ, K.CRM_SUBSCRIBERS_CONTACT_READ);
    render(
      <SubscriberIdentityCard
        subscriber={record()}
        badges={[]}
        hasOrigin={false}
        onOpenData={jest.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Mostrar más' }));

    expect(screen.queryByText('Calle sintética 1')).not.toBeInTheDocument();
    expect(screen.getAllByText(RESTRICTED)).toHaveLength(2);
  });

  it('secciones: Contacto y Dirección restringidas no muestran datos, formulario ni mapa', () => {
    grant('ready', K.CRM_SUBSCRIBERS_READ, K.CRM_SUBSCRIBERS_CREATE);
    render(
      <SubscriberSections
        subscriber={record({ email: null, phone: null })}
        onSave={jest.fn().mockResolvedValue(undefined)}
      />,
    );

    const contact = screen.getByRole('region', { name: 'Contacto' });
    const address = screen.getByRole('region', { name: 'Dirección' });
    expect(within(contact).getByText(RESTRICTED)).toBeInTheDocument();
    expect(within(address).getByText(RESTRICTED)).toBeInTheDocument();
    // Sin canal registrado la sección abría en edición: sin el permiso no se abre ni se puede guardar.
    expect(screen.queryByLabelText('Correo principal')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Editar contacto' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Editar dirección' })).not.toBeInTheDocument();
    expect(screen.queryByText('Mapa sintético')).not.toBeInTheDocument();
    // Identificación no es de estos grupos: sigue disponible.
    expect(screen.getByRole('button', { name: 'Editar identificación' })).toBeInTheDocument();
  });

  it('secciones: con contact.read y address.read muestra los datos, la edición y el mapa', async () => {
    grant(
      'ready',
      K.CRM_SUBSCRIBERS_READ,
      K.CRM_SUBSCRIBERS_CREATE,
      K.CRM_SUBSCRIBERS_CONTACT_READ,
      K.CRM_SUBSCRIBERS_ADDRESS_READ,
    );
    render(<SubscriberSections subscriber={record()} onSave={jest.fn()} />);

    expect(screen.queryByText(RESTRICTED)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Editar contacto' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Editar dirección' })).toBeInTheDocument();
    // El mapa se carga de forma diferida (next/dynamic).
    expect(await screen.findByText('Mapa sintético')).toBeInTheDocument();
  });

  it('perfil tributario: sin tax.read no consulta la API y lo dice', () => {
    grant('ready', K.CRM_SUBSCRIBERS_READ);
    const getProfile = jest.spyOn(subscriberTaxApi, 'getProfile');
    render(
      <TaxProfileBlock subscriberId="subscriber-synthetic" onNavigateToServices={jest.fn()} />,
    );

    expect(screen.getByText(RESTRICTED)).toBeInTheDocument();
    expect(getProfile).not.toHaveBeenCalled();
    getProfile.mockRestore();
  });

  it('perfil tributario: con tax.read consulta la API', () => {
    grant('ready', K.CRM_SUBSCRIBERS_READ, K.CRM_SUBSCRIBERS_TAX_READ);
    const getProfile = jest
      .spyOn(subscriberTaxApi, 'getProfile')
      .mockReturnValue(new Promise(() => undefined));
    render(
      <TaxProfileBlock subscriberId="subscriber-synthetic" onNavigateToServices={jest.fn()} />,
    );

    expect(getProfile).toHaveBeenCalledWith('subscriber-synthetic');
    expect(screen.queryByText(RESTRICTED)).not.toBeInTheDocument();
    getProfile.mockRestore();
  });
});

describe('Grupos de campos sin permiso — mapa de la vista general', () => {
  function build360(): Subscriber360Response {
    return {
      subscriber: record(),
      contacts: [],
      contracts: [
        {
          id: 'contract-synthetic',
          status: 'ACTIVE',
          alias: 'Servicio sintético',
          billingCycleDay: 15,
          statusChangedAt: '2026-10-01T10:00:00.000Z',
          createdAt: '2026-09-01T10:00:00.000Z',
        } as Contract,
      ],
      quotes: [],
      habeasData: [],
      privacyDetailsRestricted: false,
      arcoRequests: [],
      privacyMarks: [],
      expedienteSummary: null,
      timelineSeed: [],
      provisioningReadiness: {
        status: 'PENDIENTE_DE_DATOS',
        title: 'Preparación pendiente',
        message: 'Faltan datos para continuar.',
        canProvision: false,
        retryable: false,
        missingRequirements: [],
      },
    } as unknown as Subscriber360Response;
  }
  const renderTab = () =>
    render(
      <SubscriberOverviewTab
        subscriber360={build360()}
        canReadPrivacy={false}
        onNavigate={jest.fn()}
        statement={null}
      />,
    );

  it('sin address.read el mapa no se muestra', () => {
    grant('ready', K.CRM_SUBSCRIBERS_READ, K.CRM_SUBSCRIBERS_CONTACT_READ);
    renderTab();

    expect(screen.queryByLabelText('Mapa del punto de servicio')).not.toBeInTheDocument();
    expect(screen.queryByText('Mapa sintético')).not.toBeInTheDocument();
  });

  it.each([K.CRM_SUBSCRIBERS_ADDRESS_READ, K.CRM_SUBSCRIBERS_ADDRESS_READ_ASSIGNED])(
    'con %s el mapa se muestra',
    async (key) => {
      grant('ready', K.CRM_SUBSCRIBERS_READ, key);
      renderTab();

      expect(screen.getByLabelText('Mapa del punto de servicio')).toBeInTheDocument();
      // El mapa se carga de forma diferida (next/dynamic).
      expect(await screen.findByText('Mapa sintético')).toBeInTheDocument();
    },
  );
});

describe('Acciones de escritura por permiso (ADR-120 ola 1)', () => {
  const ALL_GROUPS = [
    K.CRM_SUBSCRIBERS_READ,
    K.CRM_SUBSCRIBERS_CONTACT_READ,
    K.CRM_SUBSCRIBERS_ADDRESS_READ,
  ];

  it('secciones: sin crm.subscribers.create no ofrece «Editar» ni abre el formulario de contacto', () => {
    grant('ready', ...ALL_GROUPS);
    render(
      <SubscriberSections
        subscriber={record({ email: null, phone: null })}
        onSave={jest.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(screen.queryByRole('button', { name: /^Editar / })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Correo principal')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).not.toBeInTheDocument();
  });

  it('secciones: con crm.subscribers.create ofrece «Editar» en las tres secciones', () => {
    grant('ready', ...ALL_GROUPS, K.CRM_SUBSCRIBERS_CREATE);
    render(<SubscriberSections subscriber={record()} onSave={jest.fn()} />);

    expect(screen.getAllByRole('button', { name: /^Editar / })).toHaveLength(3);
  });

  it('datos fiscales: sin create queda en lectura con lo guardado y sin guardar', () => {
    grant('ready', K.CRM_SUBSCRIBERS_READ, K.CRM_SUBSCRIBERS_TAX_MANAGE);
    render(
      <SubscriberFiscalSection
        subscriber={record({
          vatResponsibility: 'RESPONSABLE' as never,
          rutResponsibilities: ['O-13'],
        })}
        onSave={jest.fn()}
      />,
    );

    expect(screen.getByText('Responsable')).toBeInTheDocument();
    expect(screen.getByText('Gran contribuyente')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('datos fiscales: con create muestra el formulario', () => {
    grant('ready', K.CRM_SUBSCRIBERS_READ, K.CRM_SUBSCRIBERS_CREATE);
    render(<SubscriberFiscalSection subscriber={record()} onSave={jest.fn()} />);

    expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeInTheDocument();
  });

  const taxProfile = {
    profileStatus: 'PENDING',
    confirmedAt: null,
    assignments: [
      {
        id: 'assignment-1',
        taxCategory: 'ICA',
        taxName: 'Tributo sintético',
        status: 'SUGGESTED',
        treatment: 'STANDARD',
        effectiveRate: '1.0',
        reason: null,
      },
    ],
  } as never;

  it('otros tributos: sin tax.manage lista pero no ofrece confirmar, ajustar ni agregar', async () => {
    grant('ready', K.CRM_SUBSCRIBERS_READ, K.CRM_SUBSCRIBERS_TAX_READ);
    jest.spyOn(subscriberTaxApi, 'getProfile').mockResolvedValue(taxProfile);
    render(
      <TaxProfileBlock subscriberId="subscriber-synthetic" onNavigateToServices={jest.fn()} />,
    );

    expect(await screen.findByText('Tributo sintético')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Confirmar tributo/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ajustar tributo/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Agregar tributos/ })).not.toBeInTheDocument();
  });

  it('otros tributos: con tax.manage ofrece confirmar, ajustar y agregar', async () => {
    grant(
      'ready',
      K.CRM_SUBSCRIBERS_READ,
      K.CRM_SUBSCRIBERS_TAX_READ,
      K.CRM_SUBSCRIBERS_TAX_MANAGE,
    );
    jest.spyOn(subscriberTaxApi, 'getProfile').mockResolvedValue(taxProfile);
    render(
      <TaxProfileBlock subscriberId="subscriber-synthetic" onNavigateToServices={jest.fn()} />,
    );

    expect(await screen.findByRole('button', { name: /Confirmar tributo/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Ajustar tributo/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Agregar tributos/ })).toBeInTheDocument();
  });

  it('otros tributos sin perfil: sin tax.manage no ofrece confirmar la revisión', async () => {
    grant('ready', K.CRM_SUBSCRIBERS_READ, K.CRM_SUBSCRIBERS_TAX_READ);
    jest
      .spyOn(subscriberTaxApi, 'getProfile')
      .mockResolvedValue({ profileStatus: 'PENDING', confirmedAt: null, assignments: [] } as never);
    render(
      <TaxProfileBlock subscriberId="subscriber-synthetic" onNavigateToServices={jest.fn()} />,
    );

    expect(await screen.findByText('Sin otros tributos')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Confirmar sin otros tributos/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Agregar tributos/ })).toBeNull();
  });

  describe('peek', () => {
    beforeEach(() => {
      jest.spyOn(subscribersApi, 'getById').mockResolvedValue(record());
      jest.spyOn(contractsApi, 'listBySubscriber').mockResolvedValue({
        data: [
          {
            id: 'contract-1',
            status: 'ACTIVE',
            alias: 'Servicio sintético',
            planSnapshotJson: { name: 'Plan sintético' },
          } as unknown as Contract,
        ],
      } as Awaited<ReturnType<typeof contractsApi.listBySubscriber>>);
    });
    const renderPeek = () =>
      render(
        <SubscriberPeek
          open
          subscriberId="00000000-0000-4000-8000-000000000001"
          onClose={jest.fn()}
          onChanged={jest.fn()}
          onGoToServices={jest.fn()}
        />,
      );

    it('sin status.manage no ofrece suspender', async () => {
      grant('ready', K.CRM_SUBSCRIBERS_READ);
      renderPeek();

      await screen.findByRole('link', { name: 'Abrir ficha' });
      expect(screen.queryByRole('button', { name: 'Suspender servicios' })).not.toBeInTheDocument();
    });

    it('con status.manage ofrece suspender', async () => {
      grant('ready', K.CRM_SUBSCRIBERS_READ, K.CRM_SUBSCRIBERS_STATUS_MANAGE);
      renderPeek();

      expect(await screen.findByRole('button', { name: 'Suspender servicios' })).toBeEnabled();
    });
  });
});
