import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  AccessPermissionKey,
  BusinessHoursWeekday,
  OrganizationSiteCapability,
  OrganizationSiteType,
  UserRole,
} from '@iwana/shared';
import { emptyPageListMeta } from '@/lib/list-meta';
import { OrganizationSettingsClient } from './OrganizationSettingsClient';
import { tryToLeave } from './leave-guard.testing';
import * as settingsCache from './settings-cache';

const useAuthMock = jest.fn();
const usePermissionsMock = jest.fn();
const permissionsRetryMock = jest.fn();
const pushMock = jest.fn();
const replaceMock = jest.fn();
let searchParamsMock = new URLSearchParams();
const routerMock = {
  push: (...args: unknown[]) => pushMock(...args),
  replace: (...args: unknown[]) => replaceMock(...args),
};

jest.mock('next/navigation', () => ({
  useRouter: () => routerMock,
  usePathname: () => '/dashboard/settings/organization',
  useSearchParams: () => searchParamsMock,
}));

jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: () => useAuthMock(),
}));

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => usePermissionsMock(),
}));

// La sección de datos del operador tiene su propio spec; aquí solo se verifica que se monte.
jest.mock('./OperatorContractProfileSection', () => ({
  OperatorContractProfileSection: ({
    canEdit,
    onDirtyChange,
  }: {
    canEdit: boolean;
    onDirtyChange?: (isDirty: boolean) => void;
  }) => (
    <div data-testid="operator-contract-profile" data-can-edit={String(canEdit)}>
      <button type="button" onClick={() => onDirtyChange?.(true)}>
        Ensuciar datos del operador
      </button>
    </div>
  ),
}));

jest.mock('@/lib/api-client', () => ({
  ApiError: class MockApiError extends Error {
    status: number;

    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  },
  organizationApi: {
    list: jest.fn(),
    get: jest.fn(),
    getCompanyHours: jest.fn(),
    create: jest.fn(),
    delete: jest.fn(),
    update: jest.fn(),
    replaceBusinessHours: jest.fn(),
    replaceAssignments: jest.fn(),
    replaceResponsibilities: jest.fn(),
  },
  tenantSelfApi: {
    getProfile: jest.fn(),
    getSettings: jest.fn(),
  },
}));

const SITES_READ_AND_MANAGE = [
  AccessPermissionKey.ORGANIZATION_SITES_READ,
  AccessPermissionKey.ORGANIZATION_SITES_MANAGE,
];

/** Las lecturas que casi toda sesión de la pantalla trae; `[]` las quita. */
const COMPANY_READS = [
  AccessPermissionKey.TENANT_READ,
  AccessPermissionKey.ORGANIZATION_HOURS_MANAGE,
];

/** Contexto de permisos estable: la misma referencia entre renders, como el hook real. */
function mockPermissions(
  granted: AccessPermissionKey[],
  status: 'ready' | 'loading' | 'degraded' = 'ready',
  reads = COMPANY_READS,
) {
  const permissions = [...granted, ...(status === 'ready' ? reads : [])];
  usePermissionsMock.mockReturnValue({
    status,
    effectivePermissions: new Set<AccessPermissionKey>(permissions),
    hasPermission: (permission: AccessPermissionKey) => permissions.includes(permission),
    hasAnyPermission: (required: readonly AccessPermissionKey[]) =>
      required.some((permission) => permissions.includes(permission)),
    retry: permissionsRetryMock,
  });
}

const tenantProfile = {
  id: 'tenant-1',
  name: 'ISP Demo',
  slug: 'isp-demo',
  status: 'ACTIVE' as const,
  contactEmail: 'admin@isp-demo.com',
  legalName: 'ISP Demo S.A.S.',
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
};

const tenantSettings = {
  timezone: 'America/Bogota',
  currency: 'COP',
  language: 'es-CO',
  country: 'CO',
  features: {
    billing: false,
    mfa_required_all: true,
  },
};

const organizationSummary = [
  {
    id: 'site-1',
    name: 'Sede centro',
    code: 'CENTRO',
    siteType: OrganizationSiteType.OFFICE,
    address: 'Cra 10 # 10-10',
    municipality: 'Bogotá',
    department: 'Cundinamarca',
    capabilities: [OrganizationSiteCapability.ADMIN_OFFICE],
    isActive: true,
  },
];

const organizationDetail = {
  ...organizationSummary[0],
  siteType: OrganizationSiteType.OFFICE,
  address: 'Cra 10 # 10-10',
  municipality: 'Bogotá',
  department: 'Cundinamarca',
  country: 'CO',
  latitude: 4.583729568298588,
  longitude: -74.44546953713595,
  contactName: null,
  contactPhone: null,
  isPrimary: true,
  businessHoursMode: 'BASE' as const,
  businessHours: [
    {
      weekday: BusinessHoursWeekday.MONDAY,
      isOpen: true,
      opensAt: '08:00:00',
      closesAt: '18:00:00',
    },
  ],
  businessHoursResolved: [
    {
      weekday: BusinessHoursWeekday.MONDAY,
      isOpen: true,
      opensAt: '08:00:00',
      closesAt: '18:00:00',
    },
  ],
  assignments: [],
  responsibilities: [],
  createdAt: '2026-05-21T00:00:00.000Z',
  updatedAt: '2026-05-21T00:00:00.000Z',
};

describe('OrganizationSettingsClient', () => {
  beforeEach(() => {
    const { organizationApi, tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: {
        list: jest.Mock;
        get: jest.Mock;
        getCompanyHours: jest.Mock;
        create: jest.Mock;
        delete: jest.Mock;
        update: jest.Mock;
      };
      tenantSelfApi: {
        getProfile: jest.Mock;
        getSettings: jest.Mock;
      };
    };

    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams();
    pushMock.mockReset();
    replaceMock.mockReset();
    useAuthMock.mockReturnValue({
      user: { id: 'user-1', role: UserRole.ADMIN },
      isLoading: false,
    });
    mockPermissions(SITES_READ_AND_MANAGE);
    tenantSelfApi.getProfile.mockResolvedValue(tenantProfile);
    tenantSelfApi.getSettings.mockResolvedValue(tenantSettings);
    organizationApi.list.mockResolvedValue({
      data: organizationSummary,
      meta: emptyPageListMeta({
        page: 1,
        limit: 20,
        total: organizationSummary.length,
        totalPages: 1,
        hasMore: false,
      }),
    });
    organizationApi.get.mockResolvedValue(organizationDetail);
    organizationApi.getCompanyHours.mockResolvedValue([]);
    organizationApi.create.mockResolvedValue({
      ...organizationDetail,
      id: 'site-2',
      name: 'Sede norte',
      code: 'NORTE',
      capabilities: [],
    });
    organizationApi.update.mockResolvedValue({
      ...organizationDetail,
      capabilities: [OrganizationSiteCapability.ADMIN_OFFICE, OrganizationSiteCapability.NOC],
    });
    organizationApi.delete.mockResolvedValue(undefined);
  });

  it('should render a compact site table with row actions and no detail panel', async () => {
    render(<OrganizationSettingsClient />);

    const row = await screen.findByRole('row', {
      name: /Sede centro CENTRO Oficina Cra 10 # 10-10 Bogotá, Cundinamarca/i,
    });

    expect(within(row).getByText('Oficina')).toBeInTheDocument();
    expect(within(row).getByText('Cra 10 # 10-10')).toBeInTheDocument();
    expect(within(row).getByText('Bogotá, Cundinamarca')).toBeInTheDocument();
    expect(
      within(row).getByRole('button', { name: /Editar sede Sede centro/i }),
    ).toBeInTheDocument();
    expect(
      within(row).getByRole('button', { name: /Dar de baja sede Sede centro/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Detalle de sede')).not.toBeInTheDocument();
    expect(screen.queryByText('Servicios de la sede')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ver detalle/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Guardar servicios' })).not.toBeInTheDocument();
    expect(screen.queryByText('Ir a Calendario operativo y jornadas →')).not.toBeInTheDocument();
  });

  it('monta los datos del operador para contratos editables para el administrador que gestiona sedes', async () => {
    render(<OrganizationSettingsClient />);

    const section = await screen.findByTestId('operator-contract-profile');
    expect(section).toHaveAttribute('data-can-edit', 'true');
  });

  it('monta los datos del operador para contratos en solo lectura para otros roles', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'user-2', role: UserRole.SUPPORT },
      isLoading: false,
    });
    mockPermissions([AccessPermissionKey.ORGANIZATION_SITES_READ]);

    render(<OrganizationSettingsClient />);

    const section = await screen.findByTestId('operator-contract-profile');
    expect(section).toHaveAttribute('data-can-edit', 'false');
  });

  it('deduce los días hábiles de PQR del horario de atención de la empresa (spec MOD10 §3.7)', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { getCompanyHours: jest.Mock };
    };
    organizationApi.getCompanyHours.mockResolvedValue([
      {
        weekday: BusinessHoursWeekday.SATURDAY,
        isOpen: true,
        opensAt: '08:00:00',
        closesAt: '12:00:00',
      },
    ]);

    render(<OrganizationSettingsClient />);

    expect(
      await screen.findByText(
        'Días hábiles para PQR: lunes a sábado, según tu horario de atención.',
      ),
    ).toBeInTheDocument();
  });

  it('sin acceso al horario de la empresa muestra la regla general de días hábiles', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { getCompanyHours: jest.Mock };
    };
    organizationApi.getCompanyHours.mockRejectedValue(new Error('Sin permiso'));

    render(<OrganizationSettingsClient />);

    expect(
      await screen.findByText(
        'Días hábiles para PQR: según el horario de atención de la empresa. Domingos y festivos nunca cuentan.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/lunes a (sábado|viernes)/)).not.toBeInTheDocument();
    expect(screen.queryByText(/No pudimos cargar la información/)).not.toBeInTheDocument();
  });

  it('mantiene las tarjetas de organización dentro del ancho disponible', async () => {
    render(<OrganizationSettingsClient />);

    await screen.findByRole('row', { name: /Sede centro/i });

    const profileCard = screen.getByText('Perfil empresarial').closest('.rounded-2xl');
    const operationalCard = screen.getByText('Preferencias regionales').closest('.rounded-2xl');
    const profileCell = profileCard?.parentElement;
    const operationalCell = operationalCard?.parentElement;
    const cardsGrid = profileCell?.parentElement;

    expect(cardsGrid).toHaveClass('min-w-0', 'grid-cols-1');
    expect(profileCell).toHaveClass('min-w-0', 'w-full');
    expect(operationalCell).toHaveClass('min-w-0', 'w-full');
  });

  it('places the create-site action in the sites panel instead of the page header', async () => {
    render(<OrganizationSettingsClient />);
    expect(await screen.findByRole('row', { name: /Sede centro/i })).toBeInTheDocument();

    const pageTitle = screen.getByRole('heading', {
      level: 1,
      name: 'Datos de la empresa',
    });
    const pageHeader = pageTitle.closest('div.rounded-2xl') ?? pageTitle.parentElement;
    expect(
      within(pageHeader as HTMLElement).queryByRole('button', { name: 'Crear sede' }),
    ).not.toBeInTheDocument();

    // `Panel` es una región nombrada por su título (no un `<section>`).
    const sitesPanel = screen.getByRole('region', { name: 'Sedes registradas' });
    expect(within(sitesPanel).getByRole('button', { name: 'Crear sede' })).toBeVisible();
  });

  it('should render the compact site table in read-only mode without edit or delete actions', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'user-2', role: UserRole.SUPPORT },
      isLoading: false,
    });
    mockPermissions([AccessPermissionKey.ORGANIZATION_SITES_READ]);

    render(<OrganizationSettingsClient />);

    const row = await screen.findByRole('row', {
      name: /Sede centro CENTRO Oficina Cra 10 # 10-10 Bogotá, Cundinamarca/i,
    });

    expect(screen.getByText('Sedes registradas')).toBeInTheDocument();
    expect(within(row).getByText('Oficina')).toBeInTheDocument();
    expect(within(row).getByText('Cra 10 # 10-10')).toBeInTheDocument();
    expect(within(row).getByText('Bogotá, Cundinamarca')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Acciones' })).not.toBeInTheDocument();
    expect(screen.getByText('Solo puedes consultar esta configuración')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Crear sede' })).not.toBeInTheDocument();
    expect(
      within(row).queryByRole('button', { name: /Editar sede Sede centro/i }),
    ).not.toBeInTheDocument();
    expect(
      within(row).queryByRole('button', { name: /Dar de baja sede Sede centro/i }),
    ).not.toBeInTheDocument();
  });

  it('should reset capabilities on create and submit them in the same payload', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: {
        get: jest.Mock;
        create: jest.Mock;
      };
    };

    render(<OrganizationSettingsClient />);

    fireEvent.click(await screen.findByRole('button', { name: /Editar sede Sede centro/i }));

    let dialog = within(await screen.findByRole('dialog'));

    fireEvent.click(dialog.getByRole('tab', { name: 'Servicios' }));

    expect(dialog.getByRole('checkbox', { name: 'Gestión administrativa' })).toBeChecked();

    fireEvent.click(dialog.getByRole('button', { name: 'Cancelar' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Crear sede' }));

    dialog = within(screen.getByRole('dialog'));

    expect(dialog.getByRole('tab', { name: 'Información de la sede' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    fireEvent.click(dialog.getByRole('tab', { name: 'Servicios' }));

    expect(dialog.getByRole('checkbox', { name: 'Gestión administrativa' })).not.toBeChecked();
    expect(dialog.getByRole('checkbox', { name: 'Monitoreo operativo' })).not.toBeChecked();
    expect(dialog.queryByRole('checkbox', { name: 'Operación NOC' })).not.toBeInTheDocument();

    fireEvent.click(dialog.getByRole('tab', { name: 'Información de la sede' }));

    expect(dialog.queryByLabelText('Código')).not.toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText('Nombre'), { target: { value: 'Sede norte' } });
    fireEvent.change(dialog.getByLabelText('Coordenadas'), {
      target: { value: '4.6486259, -74.0651466' },
    });
    fireEvent.change(dialog.getByLabelText('Nombre de contacto'), {
      target: { value: 'Contacto Test' },
    });
    fireEvent.change(dialog.getByLabelText('Teléfono de contacto'), {
      target: { value: '+573001112233' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Crear sede' }));

    await waitFor(() => {
      expect(organizationApi.get).toHaveBeenCalledWith('site-1');
      expect(organizationApi.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Sede norte',
          siteType: OrganizationSiteType.OFFICE,
          capabilities: [],
          latitude: 4.6486259,
          longitude: -74.0651466,
          contactName: 'Contacto Test',
          contactPhone: '+573001112233',
        }),
      );
    });
    expect(organizationApi.create.mock.calls[0][0]).not.toHaveProperty('code');
  });

  it('should hydrate capabilities on edit and submit them with update', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: {
        get: jest.Mock;
        update: jest.Mock;
      };
    };

    render(<OrganizationSettingsClient />);

    fireEvent.click(await screen.findByRole('button', { name: /Editar sede Sede centro/i }));

    const dialog = within(await screen.findByRole('dialog'));

    expect(dialog.getByLabelText('Código')).toHaveAttribute('readonly');
    fireEvent.change(dialog.getByLabelText('Nombre'), { target: { value: 'Sede renombrada' } });
    fireEvent.change(dialog.getByLabelText('Nombre de contacto'), {
      target: { value: 'Contacto Test' },
    });
    fireEvent.change(dialog.getByLabelText('Teléfono de contacto'), {
      target: { value: '+573001112233' },
    });

    fireEvent.click(dialog.getByRole('tab', { name: 'Servicios' }));

    expect(dialog.getByRole('checkbox', { name: 'Gestión administrativa' })).toBeChecked();
    expect(dialog.getByRole('checkbox', { name: 'Monitoreo operativo' })).not.toBeChecked();
    expect(dialog.queryByRole('checkbox', { name: 'Operación NOC' })).not.toBeInTheDocument();

    fireEvent.click(dialog.getByRole('checkbox', { name: 'Monitoreo operativo' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(organizationApi.get).toHaveBeenCalledWith('site-1');
      expect(organizationApi.update).toHaveBeenCalledWith(
        'site-1',
        expect.objectContaining({
          capabilities: [OrganizationSiteCapability.ADMIN_OFFICE, OrganizationSiteCapability.NOC],
        }),
      );
    });
    expect(organizationApi.update.mock.calls[0][1]).not.toHaveProperty('code');
    // La sede de prueba es principal y no se tocó: con acceso solo a una sede el API rechazaría el campo.
    expect(organizationApi.update.mock.calls[0][1]).not.toHaveProperty('isPrimary');
  });

  it('envía «sede principal» al editar solo cuando la persona lo cambia', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { update: jest.Mock };
    };

    render(<OrganizationSettingsClient />);

    fireEvent.click(await screen.findByRole('button', { name: /Editar sede Sede centro/i }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Nombre de contacto'), {
      target: { value: 'Contacto Test' },
    });
    fireEvent.change(dialog.getByLabelText('Teléfono de contacto'), {
      target: { value: '+573001112233' },
    });
    fireEvent.click(dialog.getByRole('checkbox', { name: /Marcar como sede principal/i }));
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(organizationApi.update).toHaveBeenCalledWith(
        'site-1',
        expect.objectContaining({ isPrimary: false }),
      );
    });
  });

  it('decide por los permisos y no por la categoría: un técnico con gestión de sedes ve las acciones', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'user-tech', role: UserRole.TECHNICIAN },
      isLoading: false,
    });
    mockPermissions(SITES_READ_AND_MANAGE);

    render(<OrganizationSettingsClient />);

    expect(await screen.findByRole('button', { name: 'Crear sede' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Editar sede Sede centro/i })).toBeInTheDocument();
    // F-05: los datos del operador (PUT) exigen solo `organization.sites.manage`, sin categoría.
    expect(screen.getByTestId('operator-contract-profile')).toHaveAttribute(
      'data-can-edit',
      'true',
    );
  });

  it('un administrador sin sites.read ve el perfil de la empresa con la sección de sedes restringida', async () => {
    mockPermissions([]);

    render(<OrganizationSettingsClient />);

    expect(await screen.findByText('Perfil empresarial')).toBeInTheDocument();
    expect(screen.getByText('No tienes permisos para consultar las sedes.')).toBeInTheDocument();
    expect(screen.queryByText('Sedes registradas')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Crear sede' })).not.toBeInTheDocument();
  });

  it('en modo degradado la página se ve, el API decide y las acciones de sedes quedan ocultas', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { list: jest.Mock };
    };
    mockPermissions([], 'degraded');

    render(<OrganizationSettingsClient />);

    expect(await screen.findByText('Perfil empresarial')).toBeInTheDocument();
    expect(await screen.findByRole('row', { name: /Sede centro/i })).toBeInTheDocument();
    expect(organizationApi.list).toHaveBeenCalled();
    expect(
      screen.getByText('No pudimos confirmar tus permisos para gestionar sedes.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Crear sede' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Editar sede Sede centro/i }),
    ).not.toBeInTheDocument();
  });

  it('espera los permisos antes de decidir: no muestra acceso restringido ni pide sedes', () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { list: jest.Mock };
    };
    mockPermissions([], 'loading');

    render(<OrganizationSettingsClient />);

    expect(
      screen.queryByText('No tienes permisos para consultar las sedes.'),
    ).not.toBeInTheDocument();
    expect(organizationApi.list).not.toHaveBeenCalled();
  });

  it('should submit rounded coordinates from the combined field during update', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: {
        update: jest.Mock;
      };
    };

    render(<OrganizationSettingsClient />);

    fireEvent.click(await screen.findByRole('button', { name: /Editar sede Sede centro/i }));

    const dialog = within(await screen.findByRole('dialog'));

    expect(dialog.getByLabelText('Coordenadas')).toHaveValue('4.5837296, -74.4454695');

    fireEvent.change(dialog.getByLabelText('Nombre de contacto'), {
      target: { value: 'Angelica Cruz' },
    });
    fireEvent.change(dialog.getByLabelText('Teléfono de contacto'), {
      target: { value: '3229411662' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(organizationApi.update).toHaveBeenCalledWith(
        'site-1',
        expect.objectContaining({
          latitude: 4.5837296,
          longitude: -74.4454695,
          contactName: 'Angelica Cruz',
          contactPhone: '3229411662',
        }),
      );
    });
  });

  it('hydrates country and sends it in the unified site payload', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { get: jest.Mock; update: jest.Mock };
    };
    organizationApi.get.mockResolvedValue(organizationDetail);

    render(<OrganizationSettingsClient />);
    fireEvent.click(await screen.findByRole('button', { name: /Editar sede Sede centro/i }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('combobox', { name: 'País' })).toBeVisible();
    expect(dialog.getByRole('combobox', { name: 'País' })).toHaveTextContent('Colombia');
    fireEvent.change(dialog.getByLabelText('Nombre de contacto'), {
      target: { value: 'Contacto Test' },
    });
    fireEvent.change(dialog.getByLabelText('Teléfono de contacto'), {
      target: { value: '+573001112233' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(organizationApi.update).toHaveBeenCalledWith(
        'site-1',
        expect.objectContaining({ country: 'CO' }),
      );
    });
  });

  it('returns to information and focuses the first invalid field from services', async () => {
    render(<OrganizationSettingsClient />);
    fireEvent.click(await screen.findByRole('button', { name: 'Crear sede' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('tab', { name: 'Servicios' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Crear sede' }));

    expect(
      await dialog.findByRole('tab', { name: 'Información de la sede', selected: true }),
    ).toBeVisible();
    await waitFor(() => {
      expect(dialog.getByLabelText('Nombre')).toHaveFocus();
    });
    expect(dialog.getByLabelText('Nombre')).toHaveAttribute('aria-invalid', 'true');
  });

  it('should allow clearing all services from the same edit dialog', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: {
        update: jest.Mock;
      };
    };

    organizationApi.update.mockResolvedValue({
      ...organizationDetail,
      capabilities: [],
    });

    render(<OrganizationSettingsClient />);

    fireEvent.click(await screen.findByRole('button', { name: /Editar sede Sede centro/i }));

    const dialog = within(await screen.findByRole('dialog'));

    fireEvent.change(dialog.getByLabelText('Nombre de contacto'), {
      target: { value: 'Contacto Test' },
    });
    fireEvent.change(dialog.getByLabelText('Teléfono de contacto'), {
      target: { value: '+573001112233' },
    });

    fireEvent.click(dialog.getByRole('tab', { name: 'Servicios' }));
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Gestión administrativa' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(organizationApi.update).toHaveBeenCalledWith(
        'site-1',
        expect.objectContaining({
          capabilities: [],
        }),
      );
    });
  });

  it('should keep profile and operational settings visible when organization sites return 403', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: {
        list: jest.Mock;
      };
    };

    organizationApi.list.mockRejectedValue(
      new (jest.requireMock('@/lib/api-client').ApiError)(403, 'Forbidden resource'),
    );

    render(<OrganizationSettingsClient />);

    expect(await screen.findByText('Perfil empresarial')).toBeInTheDocument();
    expect(screen.getByText('Preferencias regionales')).toBeInTheDocument();
    expect(screen.getByText('No tienes permisos para consultar las sedes.')).toBeInTheDocument();
    expect(screen.queryByText('Forbidden resource')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Crear sede' })).not.toBeInTheDocument();
    expect(screen.queryByText('Sedes registradas')).not.toBeInTheDocument();
  });

  it('should keep normalized operational labels in organization sites', async () => {
    render(<OrganizationSettingsClient />);

    expect(await screen.findByText('Sedes registradas')).toBeInTheDocument();
    expect(screen.getByText('Datos de la empresa')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Revisa los datos de tu empresa, sus preferencias regionales y las sedes registradas.',
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Crear sede' }));

    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('tab', { name: 'Servicios' }));

    expect(dialog.getByRole('checkbox', { name: 'Monitoreo operativo' })).toBeInTheDocument();
    expect(dialog.queryByRole('checkbox', { name: 'Operación NOC' })).not.toBeInTheDocument();
  });

  it('should keep the compact table visible for admin read-only without row actions', async () => {
    mockPermissions([AccessPermissionKey.ORGANIZATION_SITES_READ]);

    render(<OrganizationSettingsClient />);

    expect(await screen.findByText('Sedes registradas')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Crear sede' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Editar sede Sede centro/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Dar de baja sede Sede centro/i }),
    ).not.toBeInTheDocument();
  });

  it('should skip loading organization sites when effective permissions do not grant access', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { list: jest.Mock };
    };
    mockPermissions([]);

    render(<OrganizationSettingsClient />);

    expect(await screen.findByText('Perfil empresarial')).toBeInTheDocument();
    expect(screen.getByText('No tienes permisos para consultar las sedes.')).toBeInTheDocument();
    expect(organizationApi.list).not.toHaveBeenCalled();
  });

  it('uses semantic badges and only offers deactivation for active sites', async () => {
    render(<OrganizationSettingsClient />);
    const table = await screen.findByRole('table');
    expect(within(table).getByRole('row', { name: /Sede centro/i })).toBeInTheDocument();
    expect(within(table).getByText('Activa')).toHaveClass('text-success-700');
    // contrato 2026-12-08 §3.11: Badge neutral en tokens (texto neutral-800)
    expect(within(table).getByText('Gestión administrativa')).toHaveClass('text-iwana-neutral-800');
  });

  it('confirms site deactivation in an iWana dialog', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { delete: jest.Mock };
    };
    render(<OrganizationSettingsClient />);
    fireEvent.click(await screen.findByRole('button', { name: /Dar de baja sede Sede centro/i }));

    const dialog = within(screen.getByRole('dialog', { name: '¿Dar de baja «Sede centro»?' }));
    expect(dialog.getByText(/información histórica se conservará/)).toBeVisible();
    fireEvent.click(dialog.getByRole('button', { name: 'Dar de baja' }));

    await waitFor(() => expect(organizationApi.delete).toHaveBeenCalledWith('site-1'));
  });

  it('should soft-delete the site from its row action and refresh the list', async () => {
    const invalidate = jest.spyOn(settingsCache, 'invalidateSettingsSource').mockClear();
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: {
        list: jest.Mock;
        delete: jest.Mock;
      };
    };
    let deleted = false;

    organizationApi.list.mockImplementation(async () =>
      deleted
        ? {
            data: [],
            meta: emptyPageListMeta({
              page: 1,
              limit: 20,
              total: 0,
              totalPages: 0,
              hasMore: false,
            }),
          }
        : {
            data: organizationSummary,
            meta: emptyPageListMeta({
              page: 1,
              limit: 20,
              total: organizationSummary.length,
              totalPages: 1,
              hasMore: false,
            }),
          },
    );
    organizationApi.delete.mockImplementation(async () => {
      deleted = true;
    });

    render(<OrganizationSettingsClient />);

    fireEvent.click(await screen.findByRole('button', { name: /Dar de baja sede Sede centro/i }));

    const dialog = within(screen.getByRole('dialog', { name: '¿Dar de baja «Sede centro»?' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Dar de baja' }));

    await waitFor(() => {
      expect(organizationApi.delete).toHaveBeenCalledWith('site-1');
    });

    await waitFor(() => {
      expect(organizationApi.list.mock.calls.length).toBeGreaterThanOrEqual(2);
    });

    expect(await screen.findByText('Sede dada de baja correctamente.')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Dar de baja sede Sede centro/i }),
    ).not.toBeInTheDocument();
    expect(invalidate).toHaveBeenCalledWith('sites');
  });

  it('keeps the sites skeleton visible until the initial list request settles', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { list: jest.Mock };
    };
    let resolveList!: (value: unknown) => void;
    organizationApi.list.mockReturnValue(new Promise((resolve) => (resolveList = resolve)));

    render(<OrganizationSettingsClient />);

    expect(await screen.findByRole('status', { name: 'Cargando sedes' })).toBeInTheDocument();
    expect(screen.queryByText('Aún no hay sedes registradas.')).not.toBeInTheDocument();

    resolveList({
      data: [],
      meta: emptyPageListMeta({
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
        hasMore: false,
      }),
    });
    expect(await screen.findByText(/Aún no hay sedes registradas/)).toBeInTheDocument();
  });

  it('omits the complete actions column for an admin with read-only permissions', async () => {
    mockPermissions([AccessPermissionKey.ORGANIZATION_SITES_READ]);

    render(<OrganizationSettingsClient />);

    expect(await screen.findByText('Sede centro')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Acciones' })).not.toBeInTheDocument();
    expect(screen.getByText('Solo puedes consultar esta configuración')).toBeInTheDocument();
  });

  it('resolves site permissions even when the company profile fails to load', async () => {
    const { tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
      tenantSelfApi: { getProfile: jest.Mock };
    };
    tenantSelfApi.getProfile.mockRejectedValue(new Error('profile boom'));

    render(<OrganizationSettingsClient />);

    expect(
      await screen.findByText(
        'No pudimos cargar la información de la empresa. Intenta nuevamente.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Crear sede' })).toBeInTheDocument();
    expect(await screen.findByRole('row', { name: /Sede centro/i })).toBeInTheDocument();
    expect(screen.queryByText('profile boom')).not.toBeInTheDocument();
  });

  it('shows a recoverable state when effective permissions cannot be loaded', async () => {
    mockPermissions([], 'degraded');

    render(<OrganizationSettingsClient />);

    expect(
      await screen.findByText('No pudimos confirmar tus permisos para gestionar sedes.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar permisos' })).toBeVisible();
  });

  it('never exposes an internal API message when site loading fails', async () => {
    const { ApiError, organizationApi } = jest.requireMock('@/lib/api-client') as {
      ApiError: new (status: number, message: string) => Error;
      organizationApi: { list: jest.Mock };
    };
    organizationApi.list.mockRejectedValue(
      new ApiError(500, 'relation tenant_42.organization_sites missing'),
    );

    render(<OrganizationSettingsClient />);

    expect(
      await screen.findByText('No pudimos cargar las sedes. Intenta nuevamente.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/tenant_42|organization_sites/i)).not.toBeInTheDocument();
  });

  it('keeps a controlled save error inside the open site dialog', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { create: jest.Mock };
    };
    organizationApi.create.mockRejectedValue(new Error('database payload'));

    render(<OrganizationSettingsClient />);
    fireEvent.click(await screen.findByRole('button', { name: 'Crear sede' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Nombre'), { target: { value: 'Sede norte' } });
    fireEvent.change(dialog.getByLabelText('Coordenadas'), {
      target: { value: '4.7110, -74.0721' },
    });
    fireEvent.change(dialog.getByLabelText('Nombre de contacto'), {
      target: { value: 'Contacto operativo' },
    });
    fireEvent.change(dialog.getByLabelText('Teléfono de contacto'), {
      target: { value: '+573001112233' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Crear sede' }));

    expect(
      await dialog.findByText(
        'No pudimos crear la sede. Revisa la información e intenta nuevamente.',
      ),
    ).toBeVisible();
    expect(dialog.queryByText('database payload')).not.toBeInTheDocument();
    expect(dialog.getByLabelText('Nombre')).toHaveValue('Sede norte');
    expect(dialog.queryByLabelText('Código')).not.toBeInTheDocument();
  });

  it('shows the page skeleton during the initial organization load', async () => {
    const { tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
      tenantSelfApi: { getProfile: jest.Mock };
    };
    let resolveProfile!: (value: unknown) => void;
    tenantSelfApi.getProfile.mockReturnValue(new Promise((resolve) => (resolveProfile = resolve)));

    render(<OrganizationSettingsClient />);

    expect(screen.getByText('Cargando información de la empresa y sus sedes')).toBeInTheDocument();
    expect(screen.queryByText('Sedes registradas')).not.toBeInTheDocument();
    expect(screen.queryByText(/Aún no hay sedes registradas/)).not.toBeInTheDocument();

    resolveProfile(tenantProfile);
    expect(await screen.findByText('Sedes registradas')).toBeInTheDocument();
  });

  it('keeps listed sites visible with aria-busy during a silent refresh', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { list: jest.Mock; delete: jest.Mock };
    };
    let resolveRefresh!: (value: unknown) => void;
    let listCalls = 0;
    organizationApi.list.mockImplementation(async () => {
      listCalls += 1;
      if (listCalls === 1) {
        return {
          data: organizationSummary,
          meta: emptyPageListMeta({
            page: 1,
            limit: 20,
            total: organizationSummary.length,
            totalPages: 1,
            hasMore: false,
          }),
        };
      }

      return new Promise((resolve) => {
        resolveRefresh = resolve;
      });
    });

    render(<OrganizationSettingsClient />);
    fireEvent.click(await screen.findByRole('button', { name: /Dar de baja sede Sede centro/i }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: '¿Dar de baja «Sede centro»?' })).getByRole(
        'button',
        { name: 'Dar de baja' },
      ),
    );

    await waitFor(() => {
      expect(organizationApi.delete).toHaveBeenCalledWith('site-1');
      expect(screen.getByRole('table').closest('[aria-busy="true"]')).not.toBeNull();
    });
    expect(screen.getByRole('row', { name: /Sede centro/i })).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Cargando sedes' })).not.toBeInTheDocument();

    resolveRefresh({
      data: [],
      meta: emptyPageListMeta({
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
        hasMore: false,
      }),
    });
    expect(await screen.findByText(/Aún no hay sedes registradas/)).toBeInTheDocument();
  });

  it('shows an editable empty state when there are no sites', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { list: jest.Mock };
    };
    organizationApi.list.mockResolvedValue({
      data: [],
      meta: emptyPageListMeta({
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
        hasMore: false,
      }),
    });

    render(<OrganizationSettingsClient />);

    expect(
      await screen.findByText(
        'Aún no hay sedes registradas. Crea la primera para organizar la operación de tu empresa.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Crear primera sede' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Crear sede' })).not.toBeInTheDocument();
  });

  it('shows a read-only empty state without a create action', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { list: jest.Mock };
    };
    mockPermissions([AccessPermissionKey.ORGANIZATION_SITES_READ]);
    organizationApi.list.mockResolvedValue({
      data: [],
      meta: emptyPageListMeta({
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
        hasMore: false,
      }),
    });

    render(<OrganizationSettingsClient />);

    expect(
      await screen.findByText(
        'Aún no hay sedes registradas. Una persona administradora puede crear la primera.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Crear primera sede' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Crear sede' })).not.toBeInTheDocument();
  });

  it('muestra la sección de sedes restringida a un usuario sin la clave de lectura de sedes', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'user-sales', role: UserRole.SALES },
      isLoading: false,
    });
    mockPermissions([]);

    render(<OrganizationSettingsClient />);

    expect(
      await screen.findByText('No tienes permisos para consultar las sedes.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Sedes registradas')).not.toBeInTheDocument();
  });

  it('sanitizes a 401 while loading the company profile', async () => {
    const { ApiError, tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
      ApiError: new (status: number, message: string) => Error;
      tenantSelfApi: { getProfile: jest.Mock };
    };
    tenantSelfApi.getProfile.mockRejectedValue(new ApiError(401, 'jwt expired schema tenant_42'));

    render(<OrganizationSettingsClient />);

    expect(
      await screen.findByText('Tu sesión expiró. Inicia sesión nuevamente.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/jwt expired|tenant_42/i)).not.toBeInTheDocument();
  });

  it('sanitizes a 403 while loading operational settings', async () => {
    const { ApiError, tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
      ApiError: new (status: number, message: string) => Error;
      tenantSelfApi: { getSettings: jest.Mock };
    };
    tenantSelfApi.getSettings.mockRejectedValue(new ApiError(403, 'Forbidden resource'));

    render(<OrganizationSettingsClient />);

    expect(
      await screen.findByText('No tienes permisos para consultar esta sección.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Forbidden resource')).not.toBeInTheDocument();
  });

  it('sanitizes a 409 conflict inside the open create dialog', async () => {
    const { ApiError, organizationApi } = jest.requireMock('@/lib/api-client') as {
      ApiError: new (status: number, message: string) => Error;
      organizationApi: { create: jest.Mock };
    };
    organizationApi.create.mockRejectedValue(
      new ApiError(409, 'duplicate key schema.organization_sites'),
    );

    render(<OrganizationSettingsClient />);
    fireEvent.click(await screen.findByRole('button', { name: 'Crear sede' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Nombre'), { target: { value: 'Sede norte' } });
    fireEvent.change(dialog.getByLabelText('Coordenadas'), {
      target: { value: '4.7110, -74.0721' },
    });
    fireEvent.change(dialog.getByLabelText('Nombre de contacto'), {
      target: { value: 'Contacto operativo' },
    });
    fireEvent.change(dialog.getByLabelText('Teléfono de contacto'), {
      target: { value: '+573001112233' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Crear sede' }));

    expect(
      await dialog.findByText('Ya existe una sede con ese código. Usa uno diferente.'),
    ).toBeVisible();
    expect(dialog.queryByText(/duplicate key|organization_sites/i)).not.toBeInTheDocument();
    expect(dialog.getByLabelText('Nombre')).toHaveValue('Sede norte');
  });

  it('defaults country to CO on create and sends it in the payload', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { create: jest.Mock };
    };

    render(<OrganizationSettingsClient />);
    fireEvent.click(await screen.findByRole('button', { name: 'Crear sede' }));
    const dialog = within(screen.getByRole('dialog'));

    expect(dialog.getByRole('combobox', { name: 'País' })).toHaveTextContent('Colombia');
    fireEvent.change(dialog.getByLabelText('Nombre'), { target: { value: 'Sede norte' } });
    fireEvent.change(dialog.getByLabelText('Coordenadas'), {
      target: { value: '4.7110, -74.0721' },
    });
    fireEvent.change(dialog.getByLabelText('Nombre de contacto'), {
      target: { value: 'Contacto operativo' },
    });
    fireEvent.change(dialog.getByLabelText('Teléfono de contacto'), {
      target: { value: '+573001112233' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Crear sede' }));

    await waitFor(() => {
      expect(organizationApi.create).toHaveBeenCalledWith(
        expect.objectContaining({
          country: 'CO',
          name: 'Sede norte',
        }),
      );
    });
  });

  it('shows the 0/N and N/N service counters', async () => {
    render(<OrganizationSettingsClient />);
    fireEvent.click(await screen.findByRole('button', { name: 'Crear sede' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('tab', { name: 'Servicios' }));

    expect(dialog.getByText('0 de 7 servicios seleccionados')).toBeInTheDocument();
    expect(
      dialog.getByText('Aún no has seleccionado servicios para esta sede.'),
    ).toBeInTheDocument();

    for (const checkbox of dialog.getAllByRole('checkbox')) {
      fireEvent.click(checkbox);
    }

    expect(dialog.getByText('7 de 7 servicios seleccionados')).toBeInTheDocument();
    expect(
      dialog.queryByText('Aún no has seleccionado servicios para esta sede.'),
    ).not.toBeInTheDocument();
  });

  it('omits deactivation for an inactive site while keeping edit', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { list: jest.Mock };
    };
    organizationApi.list.mockResolvedValue({
      data: [{ ...organizationSummary[0], isActive: false }],
      meta: emptyPageListMeta({
        page: 1,
        limit: 20,
        total: 1,
        totalPages: 1,
        hasMore: false,
      }),
    });

    render(<OrganizationSettingsClient />);

    expect(await screen.findByText('Inactiva')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Acciones' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Editar sede Sede centro/i })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Dar de baja sede Sede centro/i }),
    ).not.toBeInTheDocument();
  });

  it('cancels site deactivation without calling delete', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { delete: jest.Mock };
    };

    render(<OrganizationSettingsClient />);
    fireEvent.click(await screen.findByRole('button', { name: /Dar de baja sede Sede centro/i }));

    const dialog = within(screen.getByRole('dialog', { name: '¿Dar de baja «Sede centro»?' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Cancelar' }));

    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: '¿Dar de baja «Sede centro»?' }),
      ).not.toBeInTheDocument();
    });
    expect(organizationApi.delete).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: /Dar de baja sede Sede centro/i }),
    ).toBeInTheDocument();
  });

  it('retries a failed company profile load', async () => {
    const { tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
      tenantSelfApi: { getProfile: jest.Mock };
    };
    tenantSelfApi.getProfile.mockRejectedValueOnce(new Error('profile boom'));

    render(<OrganizationSettingsClient />);

    expect(
      await screen.findByText(
        'No pudimos cargar la información de la empresa. Intenta nuevamente.',
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

    expect(await screen.findByText('Perfil empresarial')).toBeInTheDocument();
    expect(
      screen.queryByText('No pudimos cargar la información de la empresa. Intenta nuevamente.'),
    ).not.toBeInTheDocument();
  });

  it('retries unavailable permissions and then loads sites', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { list: jest.Mock };
    };
    mockPermissions([], 'degraded');

    const { rerender } = render(<OrganizationSettingsClient />);

    expect(
      await screen.findByText('No pudimos confirmar tus permisos para gestionar sedes.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar permisos' }));
    expect(permissionsRetryMock).toHaveBeenCalledTimes(1);

    // El contexto vuelve a resolver los permisos y la pantalla los toma sin pedirlos de nuevo.
    mockPermissions(SITES_READ_AND_MANAGE);
    rerender(<OrganizationSettingsClient />);
    expect(await screen.findByRole('row', { name: /Sede centro/i })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Crear sede' })).toBeInTheDocument();
    expect(organizationApi.list).toHaveBeenCalled();
  });

  it('retries a failed sites list without exposing internals', async () => {
    const { ApiError, organizationApi } = jest.requireMock('@/lib/api-client') as {
      ApiError: new (status: number, message: string) => Error;
      organizationApi: { list: jest.Mock };
    };
    organizationApi.list.mockRejectedValueOnce(
      new ApiError(500, 'relation tenant_42.organization_sites missing'),
    );

    render(<OrganizationSettingsClient />);

    expect(
      await screen.findByText('No pudimos cargar las sedes. Intenta nuevamente.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/tenant_42|organization_sites/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar sedes' }));

    expect(await screen.findByRole('row', { name: /Sede centro/i })).toBeInTheDocument();
  });

  it('shows a session-unavailable state when there is no authenticated user', async () => {
    useAuthMock.mockReturnValue({
      user: null,
      isLoading: false,
    });

    render(<OrganizationSettingsClient />);

    expect(
      await screen.findByText('No pudimos validar tu sesión. Inicia sesión de nuevo.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Sedes registradas')).not.toBeInTheDocument();
  });

  it('formats a site without address using municipality and department', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { list: jest.Mock };
    };
    organizationApi.list.mockResolvedValue({
      data: [
        {
          ...organizationSummary[0],
          address: '',
          municipality: 'Medellín',
          department: 'Antioquia',
        },
      ],
      meta: emptyPageListMeta({
        page: 1,
        limit: 20,
        total: 1,
        totalPages: 1,
        hasMore: false,
      }),
    });

    render(<OrganizationSettingsClient />);

    expect(await screen.findByText('Medellín, Antioquia')).toBeInTheDocument();
  });

  it('shows a fallback when the site has no location data', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { list: jest.Mock };
    };
    organizationApi.list.mockResolvedValue({
      data: [
        {
          ...organizationSummary[0],
          address: '',
          municipality: '',
          department: '',
        },
      ],
      meta: emptyPageListMeta({
        page: 1,
        limit: 20,
        total: 1,
        totalPages: 1,
        hasMore: false,
      }),
    });

    render(<OrganizationSettingsClient />);

    expect(await screen.findByText('Sin ubicación registrada')).toBeInTheDocument();
  });

  it('accepts semicolon-separated coordinates with decimal commas', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { create: jest.Mock };
    };

    render(<OrganizationSettingsClient />);
    fireEvent.click(await screen.findByRole('button', { name: 'Crear sede' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Nombre'), { target: { value: 'Sede norte' } });
    fireEvent.change(dialog.getByLabelText('Coordenadas'), {
      target: { value: '4,7110; -74,0721' },
    });
    fireEvent.change(dialog.getByLabelText('Nombre de contacto'), {
      target: { value: 'Contacto operativo' },
    });
    fireEvent.change(dialog.getByLabelText('Teléfono de contacto'), {
      target: { value: '+573001112233' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Crear sede' }));

    await waitFor(() => {
      expect(organizationApi.create).toHaveBeenCalledWith(
        expect.objectContaining({
          latitude: 4.711,
          longitude: -74.0721,
        }),
      );
    });
  });

  it('keeps a controlled error when the site detail cannot be loaded', async () => {
    const { ApiError, organizationApi } = jest.requireMock('@/lib/api-client') as {
      ApiError: new (status: number, message: string) => Error;
      organizationApi: { get: jest.Mock };
    };
    organizationApi.get.mockRejectedValue(
      new ApiError(500, 'relation tenant_42.organization_sites missing'),
    );

    render(<OrganizationSettingsClient />);
    fireEvent.click(await screen.findByRole('button', { name: /Editar sede Sede centro/i }));

    expect(
      await screen.findByText('No pudimos cargar las sedes. Intenta nuevamente.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/tenant_42|organization_sites/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Editar sede' })).not.toBeInTheDocument();
  });

  it('sanitizes a failed deactivation without exposing internals', async () => {
    const { ApiError, organizationApi } = jest.requireMock('@/lib/api-client') as {
      ApiError: new (status: number, message: string) => Error;
      organizationApi: { delete: jest.Mock };
    };
    organizationApi.delete.mockRejectedValue(new ApiError(500, 'sql schema tenant_42'));

    render(<OrganizationSettingsClient />);
    fireEvent.click(await screen.findByRole('button', { name: /Dar de baja sede Sede centro/i }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: '¿Dar de baja «Sede centro»?' })).getByRole(
        'button',
        { name: 'Dar de baja' },
      ),
    );

    expect(
      await screen.findByText(
        'No pudimos cargar la información de la empresa. Intenta nuevamente.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/sql schema|tenant_42/i)).not.toBeInTheDocument();
  });
  describe('perfil y preferencias de la empresa por clave (F-05)', () => {
    it('con las claves de perfil y de preferencias se editan, aunque la categoría no sea ADMIN', async () => {
      useAuthMock.mockReturnValue({
        user: { id: 'user-2', role: UserRole.SUPPORT },
        isLoading: false,
      });
      mockPermissions([
        AccessPermissionKey.ORGANIZATION_SITES_READ,
        AccessPermissionKey.TENANT_PROFILE_MANAGE,
        AccessPermissionKey.TENANT_SETTINGS_MANAGE,
      ]);

      render(<OrganizationSettingsClient />);

      expect(await screen.findByLabelText('Correo de contacto')).toBeEnabled();
      expect(
        screen.getByRole('button', { name: 'Guardar perfil empresarial' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Guardar configuración operativa' }),
      ).toHaveAccessibleDescription('No hay cambios por guardar');
    });

    it('con la categoría ADMIN pero sin las claves, ambos formularios quedan de solo lectura', async () => {
      mockPermissions([AccessPermissionKey.ORGANIZATION_SITES_READ]);

      render(<OrganizationSettingsClient />);

      expect(await screen.findByLabelText('Correo de contacto')).toBeDisabled();
      expect(
        screen.queryByRole('button', { name: 'Guardar perfil empresarial' }),
      ).not.toBeInTheDocument();
      expect(screen.getByText('Solo puedes consultar esta configuración')).toBeInTheDocument();
      expect(
        screen.queryByText(/solo lectura|no cambiarla|no modificarlas/),
      ).not.toBeInTheDocument();
    });

    it('cada formulario sigue su propia clave: el perfil no habilita las preferencias', async () => {
      mockPermissions([
        AccessPermissionKey.ORGANIZATION_SITES_READ,
        AccessPermissionKey.TENANT_PROFILE_MANAGE,
      ]);

      render(<OrganizationSettingsClient />);

      expect(await screen.findByLabelText('Correo de contacto')).toBeEnabled();
      expect(
        screen.getByText('Puedes consultar esta información, pero no cambiarla.'),
      ).toBeVisible();
      expect(
        screen.queryByText('Los cambios se aplicarán de inmediato al portal.'),
      ).not.toBeInTheDocument();
    });

    it('los datos del operador para contratos siguen solo a la gestión de sedes', async () => {
      mockPermissions([
        AccessPermissionKey.ORGANIZATION_SITES_READ,
        AccessPermissionKey.TENANT_PROFILE_MANAGE,
        AccessPermissionKey.TENANT_SETTINGS_MANAGE,
      ]);

      render(<OrganizationSettingsClient />);

      expect(await screen.findByTestId('operator-contract-profile')).toHaveAttribute(
        'data-can-edit',
        'false',
      );
    });
  });

  it('CA-ORG-UX-09: las pestañas, los campos y los selectores del diálogo de sede miden 44 px (lg)', async () => {
    render(<OrganizationSettingsClient />);

    fireEvent.click(await screen.findByRole('button', { name: /Editar sede Sede centro/i }));
    const dialog = within(await screen.findByRole('dialog'));

    const tabs = dialog.getAllByRole('tab');
    expect(tabs).toHaveLength(2);
    tabs.forEach((tab) => expect(tab).toHaveClass('h-11'));

    const fields = Array.from(
      dialog.getByRole('tabpanel', { hidden: true }).querySelectorAll<HTMLInputElement>('input'),
    ).filter((input) => input.type !== 'hidden' && input.type !== 'checkbox');
    expect(fields).toHaveLength(8);
    fields.forEach((input) => expect(input).toHaveClass('h-11'));

    const selects = dialog.getAllByRole('combobox');
    expect(selects).toHaveLength(2);
    selects.forEach((select) => expect(select).toHaveClass('h-11'));
  });

  it('con solo sites.read no pide perfil, ajustes ni horario y avisa la solo lectura', async () => {
    const { organizationApi, tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { getCompanyHours: jest.Mock };
      tenantSelfApi: { getProfile: jest.Mock; getSettings: jest.Mock };
    };
    mockPermissions([AccessPermissionKey.ORGANIZATION_SITES_READ], 'ready', []);

    render(<OrganizationSettingsClient />);

    expect(await screen.findByText('Sede centro')).toBeInTheDocument();
    expect(tenantSelfApi.getProfile).not.toHaveBeenCalled();
    expect(tenantSelfApi.getSettings).not.toHaveBeenCalled();
    expect(organizationApi.getCompanyHours).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Correo de contacto')).not.toBeInTheDocument();
    expect(screen.queryByText('No fue posible completar la operación')).not.toBeInTheDocument();
    expect(screen.getByText('Solo puedes consultar esta configuración')).toBeInTheDocument();
  });

  it.each([
    [
      'las preferencias',
      async () => {
        fireEvent.click(await screen.findByRole('combobox', { name: 'Moneda' }));
        fireEvent.click(screen.getByRole('option', { name: /^USD/ }));
      },
    ],
    [
      'los datos del operador',
      async () => {
        fireEvent.click(await screen.findByRole('button', { name: 'Ensuciar datos del operador' }));
      },
    ],
  ])('con cambios en %s pide confirmación antes de salir', async (_, edit) => {
    mockPermissions([...SITES_READ_AND_MANAGE, AccessPermissionKey.TENANT_SETTINGS_MANAGE]);
    render(<OrganizationSettingsClient />);
    await screen.findByRole('row', { name: /Sede centro/i });
    expect(tryToLeave()).not.toBeInTheDocument();

    await edit();

    await waitFor(() => expect(tryToLeave()).toBeInTheDocument());
  });

  it('#sedes es la sección de sedes y los cambios de un formulario piden confirmación', async () => {
    mockPermissions([...SITES_READ_AND_MANAGE, AccessPermissionKey.TENANT_PROFILE_MANAGE]);
    render(<OrganizationSettingsClient />);
    await screen.findByRole('row', { name: /Sede centro/i });
    expect(document.getElementById('sedes')).toHaveTextContent('Sede centro');
    expect(tryToLeave()).not.toBeInTheDocument();

    fireEvent.change(screen.getByDisplayValue(tenantProfile.contactEmail), {
      target: { value: 'otro@example.test' },
    });

    expect(tryToLeave()).toBeInTheDocument();
  });
});

describe('OrganizationSettingsClient · identidad de la sesión', () => {
  const { organizationApi, tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
    organizationApi: Record<'list' | 'getCompanyHours', jest.Mock>;
    tenantSelfApi: Record<'getProfile' | 'getSettings', jest.Mock>;
  };
  const session = () => ({ user: { id: 'user-1', role: UserRole.ADMIN }, isLoading: false });
  const sitesPage = {
    data: organizationSummary,
    meta: emptyPageListMeta({
      page: 1,
      limit: 20,
      total: organizationSummary.length,
      totalPages: 1,
      hasMore: false,
    }),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams();
    useAuthMock.mockReturnValue(session());
    mockPermissions(SITES_READ_AND_MANAGE);
    tenantSelfApi.getProfile.mockResolvedValue(tenantProfile);
    tenantSelfApi.getSettings.mockResolvedValue(tenantSettings);
    organizationApi.getCompanyHours.mockResolvedValue([]);
    organizationApi.list.mockResolvedValue(sitesPage);
  });

  it('conserva los datos editados al llegar el nombre y al recuperar la sesión', async () => {
    const { rerender } = render(<OrganizationSettingsClient />);
    await screen.findByRole('row', { name: /Sede centro/ });
    fireEvent.change(screen.getByLabelText('Razón social'), { target: { value: 'Sin guardar' } });

    for (let i = 0; i < 2; i += 1) {
      useAuthMock.mockReturnValue(session());
      rerender(<OrganizationSettingsClient />);
    }

    await screen.findByRole('row', { name: /Sede centro/ });
    expect(screen.getByLabelText('Razón social')).toHaveValue('Sin guardar');
    expect(tenantSelfApi.getProfile).toHaveBeenCalledTimes(1);
    expect(organizationApi.list).toHaveBeenCalledTimes(1);
  });

  it('si la lectura de la empresa había fallado, al recuperar la sesión vuelve a pedir', async () => {
    tenantSelfApi.getProfile.mockRejectedValueOnce(new Error('x'));
    const { rerender } = render(<OrganizationSettingsClient />);
    await screen.findByRole('button', { name: 'Reintentar' });

    useAuthMock.mockReturnValue(session());
    rerender(<OrganizationSettingsClient />);

    expect(await screen.findByLabelText('Razón social')).toBeInTheDocument();
    expect(tenantSelfApi.getProfile).toHaveBeenCalledTimes(2);
  });

  it('si solo fallaron las sedes, se repiten sin recargar la empresa', async () => {
    organizationApi.list.mockRejectedValueOnce(new Error('x'));
    const { rerender } = render(<OrganizationSettingsClient />);
    await screen.findByText('Sedes no disponibles');
    fireEvent.change(screen.getByLabelText('Razón social'), { target: { value: 'Sin guardar' } });

    useAuthMock.mockReturnValue(session());
    rerender(<OrganizationSettingsClient />);

    expect(await screen.findByRole('row', { name: /Sede centro/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Razón social')).toHaveValue('Sin guardar');
    expect(tenantSelfApi.getProfile).toHaveBeenCalledTimes(1);
  });
});

describe('OrganizationSettingsClient, edición simultánea de una sede', () => {
  const { organizationApi, tenantSelfApi, ApiError } = jest.requireMock('@/lib/api-client') as {
    organizationApi: {
      list: jest.Mock;
      get: jest.Mock;
      getCompanyHours: jest.Mock;
      update: jest.Mock;
    };
    tenantSelfApi: { getProfile: jest.Mock; getSettings: jest.Mock };
    ApiError: new (status: number, message: string) => Error;
  };
  const title = 'Otra persona cambió los datos de la sede mientras los editabas';
  const loaded = {
    ...organizationDetail,
    contactName: 'Contacto cargado',
    contactPhone: '+573001112233',
    updatedAt: '2026-12-27T10:00:00.000Z',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams();
    useAuthMock.mockReturnValue({ user: { id: 'user-1', role: UserRole.ADMIN }, isLoading: false });
    mockPermissions(SITES_READ_AND_MANAGE);
    tenantSelfApi.getProfile.mockResolvedValue(tenantProfile);
    tenantSelfApi.getSettings.mockResolvedValue(tenantSettings);
    organizationApi.getCompanyHours.mockResolvedValue([]);
    organizationApi.list.mockResolvedValue({
      data: organizationSummary,
      meta: emptyPageListMeta({ page: 1, limit: 20, total: 1, totalPages: 1, hasMore: false }),
    });
  });

  async function openAndEdit() {
    render(<OrganizationSettingsClient />);
    fireEvent.click(await screen.findByRole('button', { name: /Editar sede Sede centro/i }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Nombre'), { target: { value: 'Sede renombrada' } });
    return dialog;
  }

  it('avisa dentro del diálogo, mezcla por campo y guarda con la versión nueva', async () => {
    const latest = {
      ...loaded,
      name: 'Nombre ajeno',
      municipality: 'Soacha',
      capabilities: [OrganizationSiteCapability.NOC],
      updatedAt: '2026-12-27T11:00:00.000Z',
    };
    organizationApi.get.mockResolvedValueOnce(loaded).mockResolvedValueOnce(latest);
    organizationApi.update
      .mockRejectedValueOnce(
        Object.assign(new Error('conflicto'), { status: 409, code: 'SECTION_CHANGED' }),
      )
      .mockResolvedValueOnce(latest);
    const dialog = await openAndEdit();
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar cambios' }));

    expect(await dialog.findByText(title)).toBeInTheDocument();
    expect(organizationApi.update.mock.calls[0][1].expectedUpdatedAt).toBe(loaded.updatedAt);
    expect(dialog.getByLabelText('Nombre')).toHaveValue('Sede renombrada');
    expect(dialog.queryByText(/Ya existe una sede con ese código/)).not.toBeInTheDocument();
    const save = dialog.getByRole('button', { name: 'Guardar cambios' });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription('Carga la versión actual antes de guardar.');

    fireEvent.click(dialog.getByRole('button', { name: 'Cargar la versión actual' }));
    await waitFor(() => expect(dialog.queryByText(title)).not.toBeInTheDocument());
    expect(dialog.getByLabelText('Nombre')).toHaveValue('Sede renombrada');
    expect(dialog.getByLabelText('Municipio')).toHaveValue('Soacha');

    fireEvent.click(dialog.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(organizationApi.update).toHaveBeenCalledTimes(2));
    expect(organizationApi.update.mock.calls[1][1]).toMatchObject({
      name: 'Sede renombrada',
      municipality: 'Soacha',
      capabilities: [OrganizationSiteCapability.NOC],
      expectedUpdatedAt: latest.updatedAt,
    });
  });

  it('conserva cada servicio marcado o quitado sobre los vigentes', async () => {
    const latest = {
      ...loaded,
      capabilities: [...(loaded.capabilities ?? []), OrganizationSiteCapability.NOC],
      updatedAt: '2026-12-27T11:00:00.000Z',
    };
    organizationApi.get.mockResolvedValueOnce(loaded).mockResolvedValueOnce(latest);
    organizationApi.update
      .mockRejectedValueOnce(
        Object.assign(new Error('conflicto'), { status: 409, code: 'SECTION_CHANGED' }),
      )
      .mockResolvedValueOnce(latest);
    const dialog = await openAndEdit();
    fireEvent.click(dialog.getByRole('tab', { name: 'Servicios' }));
    const unchecked = dialog
      .getAllByRole('checkbox')
      .find(
        (box) =>
          !(box as HTMLInputElement).checked && !box.closest('label')?.textContent?.includes('NOC'),
      )!;
    fireEvent.click(unchecked);
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar cambios' }));
    await dialog.findByText(title);
    fireEvent.click(dialog.getByRole('button', { name: 'Cargar la versión actual' }));
    await waitFor(() => expect(dialog.queryByText(title)).not.toBeInTheDocument());
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(organizationApi.update).toHaveBeenCalledTimes(2));

    const [first, second] = organizationApi.update.mock.calls.map((call) => call[1].capabilities);
    expect(first).toHaveLength((loaded.capabilities ?? []).length + 1);
    expect([...second].sort()).toEqual([...first, OrganizationSiteCapability.NOC].sort());
  });

  it('si el diálogo se cierra con el guardado en curso, avisa en la pantalla', async () => {
    let reject!: (reason: unknown) => void;
    organizationApi.get.mockResolvedValue(loaded);
    organizationApi.update.mockReturnValueOnce(
      new Promise((_resolve, rej) => {
        reject = rej;
      }),
    );
    const dialog = await openAndEdit();
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(organizationApi.update).toHaveBeenCalled());
    fireEvent.click(dialog.getByRole('button', { name: 'Cancelar' }));
    reject(Object.assign(new Error('conflicto'), { status: 409, code: 'SECTION_CHANGED' }));

    expect(
      await screen.findByText(/Otra persona cambió los datos de la sede «Sede centro»/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Editar sede Sede centro/i }));
    const reopened = within(await screen.findByRole('dialog'));
    expect(reopened.queryByText(title)).not.toBeInTheDocument();
    expect(reopened.getByRole('button', { name: 'Guardar cambios' })).toBeEnabled();
  });

  it('un 409 por código repetido conserva su mensaje y no ofrece cargar', async () => {
    organizationApi.get.mockResolvedValue(loaded);
    organizationApi.update.mockRejectedValueOnce(new ApiError(409, 'repetido'));
    const dialog = await openAndEdit();
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar cambios' }));

    expect(
      await dialog.findByText('Ya existe una sede con ese código. Usa uno diferente.'),
    ).toBeInTheDocument();
    expect(dialog.queryByText(title)).not.toBeInTheDocument();
    expect(
      dialog.queryByRole('button', { name: 'Cargar la versión actual' }),
    ).not.toBeInTheDocument();
  });
});
