import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import userEvent from '@testing-library/user-event';
import {
  AccessPermissionAvailability,
  AccessPermissionCatalogVersion,
  AccessPermissionKey,
  UserRole,
} from '@iwana/shared';
import { AccessControlSettingsClient } from './AccessControlSettingsClient';
import { ACCESS_SETTINGS_COPY } from './mod00-settings-labels';
import { tryToLeave } from './leave-guard.testing';

const useAuthMock = jest.fn();
import * as settingsCache from './settings-cache';

jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: () => useAuthMock(),
}));

const usePermissionsMock = jest.fn();

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => usePermissionsMock(),
}));

/** Permisos efectivos del usuario de la prueba (ADR-120 ola 7, D-9). */
function grantPermissions(...keys: AccessPermissionKey[]) {
  usePermissionsMock.mockReturnValue({
    status: 'ready',
    effectivePermissions: new Set(keys),
    hasPermission: (key: AccessPermissionKey) => keys.includes(key),
    hasAnyPermission: (required: readonly AccessPermissionKey[]) =>
      required.some((key) => keys.includes(key)),
    retry: () => undefined,
  });
}

jest.mock('@/lib/api-client', () => ({
  ApiError: class MockApiError extends Error {
    status: number;
    code: string;

    constructor(status: number, message: string, code = 'UNKNOWN') {
      super(message);
      this.status = status;
      this.code = code;
    }
  },
  accessControlApi: {
    listPermissions: jest.fn(),
    listProfiles: jest.fn(),
    createProfile: jest.fn(),
    updateProfile: jest.fn(),
    deleteProfile: jest.fn(),
    replaceProfilePermissions: jest.fn(),
  },
  tenantSelfApi: {
    getSettings: jest.fn(),
    updateSettings: jest.fn(),
  },
}));

function createCompatibilityMatrix() {
  const matrix = Object.fromEntries(
    Object.values(UserRole).map((role) => [role, []]),
  ) as unknown as Record<UserRole, AccessPermissionKey[]>;

  matrix[UserRole.ADMIN] = [
    AccessPermissionKey.SETTINGS_READ,
    AccessPermissionKey.ORGANIZATION_SITES_READ,
  ];

  matrix[UserRole.NOC] = [
    AccessPermissionKey.SETTINGS_READ,
    AccessPermissionKey.ORGANIZATION_SITES_READ,
  ];

  matrix[UserRole.TECHNICIAN] = [AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE];

  return matrix;
}

const permissionsCatalog = {
  version: AccessPermissionCatalogVersion.MOD00_ACCESS_V1,
  permissions: [
    {
      id: 'perm-1',
      tenantId: 'tenant-1',
      permissionKey: AccessPermissionKey.SETTINGS_READ,
      moduleKey: 'settings',
      action: 'read',
      description: 'Ver centro de Configuración',
      catalogVersion: AccessPermissionCatalogVersion.MOD00_ACCESS_V1,
      availability: AccessPermissionAvailability.ASSIGNABLE,
      isSystem: true,
      isActive: true,
    },
    {
      id: 'perm-2',
      tenantId: 'tenant-1',
      permissionKey: AccessPermissionKey.ORGANIZATION_SITES_READ,
      moduleKey: 'organization',
      action: 'read',
      description: 'Ver sedes de la organización',
      catalogVersion: AccessPermissionCatalogVersion.MOD00_ACCESS_V1,
      availability: AccessPermissionAvailability.ASSIGNABLE,
      isSystem: true,
      isActive: true,
    },
    {
      id: 'perm-3',
      tenantId: 'tenant-1',
      permissionKey: AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE,
      moduleKey: 'wfm',
      action: 'execute',
      description: 'Ejecutar órdenes de trabajo asignadas',
      catalogVersion: AccessPermissionCatalogVersion.MOD00_ACCESS_V1,
      availability: AccessPermissionAvailability.ASSIGNABLE,
      isSystem: true,
      isActive: true,
    },
    {
      id: 'perm-4',
      tenantId: 'tenant-1',
      permissionKey: AccessPermissionKey.ACCESS_PROFILES_MANAGE,
      moduleKey: 'access-control',
      action: 'manage',
      description: 'Administrar perfiles de acceso',
      catalogVersion: AccessPermissionCatalogVersion.MOD00_ACCESS_V1,
      availability: AccessPermissionAvailability.ADMIN_ONLY,
      isSystem: true,
      isActive: true,
    },
  ],
  compatibilityMatrix: createCompatibilityMatrix(),
};

const profiles = [
  {
    id: 'template-admin',
    name: 'Administrador general',
    description: 'Perfil sugerido para la administración general de la empresa.',
    baseRoleConstraint: UserRole.ADMIN,
    scopeSiteId: null,
    isSystem: true,
    isActive: true,
    permissions: [AccessPermissionKey.SETTINGS_READ],
    createdAt: '2026-05-21T00:00:00.000Z',
    updatedAt: '2026-05-21T00:00:00.000Z',
  },
  {
    id: 'template-tech',
    name: 'Técnico de campo',
    description: 'Perfil sugerido para agenda y ejecución de trabajo de campo.',
    baseRoleConstraint: UserRole.TECHNICIAN,
    scopeSiteId: null,
    isSystem: true,
    isActive: true,
    permissions: [],
    createdAt: '2026-05-21T00:00:00.000Z',
    updatedAt: '2026-05-21T00:00:00.000Z',
  },
  {
    id: 'profile-1',
    name: 'Perfil NOC lectura',
    description: 'Perfil de consulta',
    baseRoleConstraint: UserRole.NOC,
    scopeSiteId: null,
    isSystem: false,
    isActive: true,
    permissions: [AccessPermissionKey.SETTINGS_READ],
    createdAt: '2026-05-21T00:00:00.000Z',
    updatedAt: '2026-05-21T00:00:00.000Z',
  },
  {
    id: 'profile-2',
    name: 'Perfil Organización',
    description: 'Perfil orientado a sedes',
    baseRoleConstraint: UserRole.NOC,
    scopeSiteId: null,
    isSystem: false,
    isActive: true,
    permissions: [AccessPermissionKey.ORGANIZATION_SITES_READ],
    createdAt: '2026-05-21T00:00:00.000Z',
    updatedAt: '2026-05-21T00:00:00.000Z',
  },
];

const tenantSettings = {
  features: {
    mfa_required_all: false,
    billing: true,
  },
};

const CANONICAL_SUGGESTED_NAMES = [
  'Administrador general',
  'Monitoreo operativo',
  'Soporte inicial',
  'Ventas',
  'Técnico de campo',
  'Contabilidad',
  'Talento humano',
  'Contratista',
  'Auditor',
] as const;

function renderAsAdmin() {
  useAuthMock.mockReturnValue({
    user: { id: 'admin-1', role: UserRole.ADMIN },
    isLoading: false,
  });
  return render(<AccessControlSettingsClient />);
}

async function openCreationPeek() {
  fireEvent.click(await screen.findByRole('button', { name: 'Crear perfil' }));
  const peek = await screen.findByRole('dialog');
  expect(within(peek).getByRole('heading', { name: 'Perfiles sugeridos' })).toBeInTheDocument();
  return within(peek);
}

describe('AccessControlSettingsClient', () => {
  beforeEach(() => {
    const { accessControlApi, tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: {
        listPermissions: jest.Mock;
        listProfiles: jest.Mock;
        createProfile: jest.Mock;
      };
      tenantSelfApi: {
        getSettings: jest.Mock;
        updateSettings: jest.Mock;
      };
    };

    jest.clearAllMocks();
    // El administrador trae todas las claves; cada prueba de permisos acota las suyas.
    grantPermissions(...Object.values(AccessPermissionKey));
    accessControlApi.listPermissions.mockResolvedValue(permissionsCatalog);
    accessControlApi.listProfiles.mockResolvedValue(profiles);
    accessControlApi.createProfile.mockResolvedValue({
      ...profiles[0],
      id: 'profile-2',
      name: 'Perfil soporte',
      baseRoleConstraint: UserRole.SUPPORT,
    });
    tenantSelfApi.getSettings.mockResolvedValue(tenantSettings);
    tenantSelfApi.updateSettings.mockResolvedValue(tenantSettings);

    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: jest.fn(),
    });

    Object.defineProperty(HTMLElement.prototype, 'scrollBy', {
      configurable: true,
      value: jest.fn(),
    });
  });

  it('should show restricted state for non admin users', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: {
        listProfiles: jest.Mock;
      };
    };

    useAuthMock.mockReturnValue({
      user: { id: 'user-2', role: UserRole.NOC },
      isLoading: false,
    });
    grantPermissions(AccessPermissionKey.SETTINGS_READ);

    render(<AccessControlSettingsClient />);

    expect(screen.getByText('No tienes acceso a los perfiles de acceso')).toBeInTheDocument();
    expect(accessControlApi.listProfiles).not.toHaveBeenCalled();
    expect(
      screen.getByText('No tienes acceso a los perfiles de acceso').closest('div.space-y-4'),
    ).not.toBeNull();
    expect(
      screen.getByText('No tienes acceso a los perfiles de acceso').closest('div.space-y-6'),
    ).toBeNull();
  });

  describe('permiso en lugar de rol (ADR-120 ola 7, D-9)', () => {
    const READ = [
      AccessPermissionKey.ACCESS_PERMISSIONS_READ,
      AccessPermissionKey.ACCESS_PROFILES_READ,
    ];

    it('un usuario que no es ADMIN con las dos lecturas ve los perfiles, sin acciones de escritura', async () => {
      const { accessControlApi, tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
        accessControlApi: { listProfiles: jest.Mock; listPermissions: jest.Mock };
        tenantSelfApi: { getSettings: jest.Mock };
      };
      useAuthMock.mockReturnValue({
        user: { id: 'aud-1', role: UserRole.AUDITOR },
        isLoading: false,
      });
      grantPermissions(...READ);

      render(<AccessControlSettingsClient />);

      await waitFor(() => expect(accessControlApi.listProfiles).toHaveBeenCalled());
      expect(accessControlApi.listPermissions).toHaveBeenCalled();
      expect(
        screen.queryByText('No tienes acceso a los perfiles de acceso'),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Crear perfil' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Editar perfil/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Eliminar perfil/ })).not.toBeInTheDocument();
      expect(
        screen.queryByRole('toolbar', { name: 'Acciones de accesos' }),
      ).not.toBeInTheDocument();
      // Sin tenant.read no se consulta ni se muestra la política de autenticación.
      expect(tenantSelfApi.getSettings).not.toHaveBeenCalled();
      expect(screen.queryByText(ACCESS_SETTINGS_COPY.authPolicyTitle)).not.toBeInTheDocument();
      expect(
        await screen.findByText('Solo puedes consultar esta configuración'),
      ).toBeInTheDocument();
    });

    it('con solo una de las dos lecturas muestra el estado restringido y no consulta nada', async () => {
      const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
        accessControlApi: { listProfiles: jest.Mock };
      };
      useAuthMock.mockReturnValue({
        user: { id: 'admin-1', role: UserRole.ADMIN },
        isLoading: false,
      });
      grantPermissions(AccessPermissionKey.ACCESS_PROFILES_READ);

      render(<AccessControlSettingsClient />);

      expect(screen.getByText('No tienes acceso a los perfiles de acceso')).toBeInTheDocument();
      expect(accessControlApi.listProfiles).not.toHaveBeenCalled();
    });

    it('con tenant.read pero sin tenant.settings.manage la política es de solo lectura', async () => {
      useAuthMock.mockReturnValue({
        user: { id: 'aud-1', role: UserRole.AUDITOR },
        isLoading: false,
      });
      grantPermissions(...READ, AccessPermissionKey.TENANT_READ);

      render(<AccessControlSettingsClient />);

      expect(await screen.findByText(ACCESS_SETTINGS_COPY.authPolicyTitle)).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByLabelText(ACCESS_SETTINGS_COPY.authPolicyToggleLabel)).toBeDisabled(),
      );
      expect(
        screen.queryByRole('button', { name: ACCESS_SETTINGS_COPY.authPolicySaveAction }),
      ).not.toBeInTheDocument();
    });

    it('con access.profiles.manage ofrece crear perfiles', async () => {
      useAuthMock.mockReturnValue({
        user: { id: 'admin-1', role: UserRole.ADMIN },
        isLoading: false,
      });
      grantPermissions(...READ, AccessPermissionKey.ACCESS_PROFILES_MANAGE);

      render(<AccessControlSettingsClient />);

      expect(await screen.findByRole('button', { name: 'Crear perfil' })).toBeInTheDocument();
    });
  });

  it('uses the same page rhythm while access settings are loading', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { listProfiles: jest.Mock };
    };

    accessControlApi.listProfiles.mockImplementation(() => new Promise(() => undefined));

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    const loading = await screen.findByText('Cargando perfiles y accesos');
    expect(loading.closest('div.space-y-4')).not.toBeNull();
    expect(loading.closest('div.space-y-6')).toBeNull();
  });

  it('should create a profile and show creation feedback', async () => {
    const invalidate = jest.spyOn(settingsCache, 'invalidateSettingsSource').mockClear();
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: {
        createProfile: jest.Mock;
      };
    };

    useAuthMock.mockReturnValue({
      user: { id: 'user-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    expect(
      await screen.findByRole('heading', { name: 'Perfiles personalizados' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Perfiles sugeridos' })).not.toBeInTheDocument();
    expect(screen.queryByText('Crear nuevo perfil')).not.toBeInTheDocument();
    expect(document.getElementById('templates-section')).toBeNull();

    const peek = await openCreationPeek();
    fireEvent.click(peek.getByRole('button', { name: 'Empezar desde cero' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.change(await screen.findByLabelText('Nombre'), {
      target: { value: 'Perfil soporte' },
    });
    fireEvent.change(screen.getByLabelText('Descripción'), {
      target: { value: 'Perfil para soporte' },
    });
    fireEvent.change(screen.getByLabelText('Tipo de usuario (opcional)'), {
      target: { value: UserRole.SUPPORT },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));

    await waitFor(() => {
      expect(accessControlApi.createProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Perfil soporte',
          description: 'Perfil para soporte',
        }),
      );
    });

    expect(accessControlApi.createProfile).toHaveBeenCalledWith(
      expect.not.objectContaining({ isActive: expect.anything() }),
    );

    expect(
      await screen.findByText('Perfil creado. Debes asignarlo en Usuarios'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Nadie usa este perfil todavía. En Usuarios, abre a la persona y deja marcado «Perfil soporte».',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ir a Usuarios' })).toHaveAttribute(
      'href',
      '/dashboard/users',
    );
    expect(screen.queryByText('Perfil creado correctamente.')).not.toBeInTheDocument();
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith('accessProfiles'));
  });

  it('CA-ACC-POST-04: shows the next-step banner after creating from a suggested profile', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { createProfile: jest.Mock };
    };

    accessControlApi.createProfile.mockResolvedValue({
      id: 'profile-from-suggested',
      name: 'NOC personalizado',
      description: 'Copia del sugerido',
      baseRoleConstraint: UserRole.NOC,
      scopeSiteId: null,
      isSystem: false,
      isActive: true,
      permissions: [AccessPermissionKey.SETTINGS_READ],
      createdAt: '2026-08-29T00:00:00.000Z',
      updatedAt: '2026-08-29T00:00:00.000Z',
    });

    useAuthMock.mockReturnValue({
      user: { id: 'user-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    const peek = await openCreationPeek();
    fireEvent.click(peek.getByRole('button', { name: 'Ver lo que permite Administrador general' }));
    fireEvent.click(peek.getByRole('button', { name: 'Usar este perfil' }));

    expect(accessControlApi.createProfile).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Guardar perfil' }));

    expect(
      await screen.findByText('Perfil creado. Debes asignarlo en Usuarios'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Nadie cambió de perfil. En Usuarios, abre a la persona y deja marcado solo «NOC personalizado»: quita el perfil sugerido. Si dejas ambos, sumará los accesos de los dos.',
      ),
    ).toBeInTheDocument();
    // `Table` y `DataList` del DS suman su propia región `status` sr-only: se acota al aviso.
    expect(
      screen.getByText('Perfil creado. Debes asignarlo en Usuarios').closest('[role="status"]'),
    ).not.toBeNull();
    expect(screen.getByRole('link', { name: 'Ir a Usuarios' })).toHaveAttribute(
      'href',
      '/dashboard/users',
    );
  });

  it('muestra la política global de verificación en dos pasos para administradores', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    expect(
      await screen.findByRole('heading', { name: /^Perfiles de acceso$/ }),
    ).toBeInTheDocument();
    // Decisión B2-1: el `Panel` del DS no lleva sobretítulo («Políticas de autenticación»).
    expect(
      await screen.findByRole('heading', { name: 'Verificación en dos pasos' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Políticas de autenticación')).not.toBeInTheDocument();
    expect(screen.queryByText('Verificación en dos pasos global opcional')).not.toBeInTheDocument();
    expect(screen.queryByText('Verificación en dos pasos global activa')).not.toBeInTheDocument();
    expect(
      screen.getByLabelText('Activar verificación en dos pasos obligatoria'),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText('Activar verificación en dos pasos obligatoria'),
    ).not.toBeChecked();
  });

  it('guarda la política global de verificación en dos pasos', async () => {
    const invalidate = jest.spyOn(settingsCache, 'invalidateSettingsSource').mockClear();
    const { tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
      tenantSelfApi: {
        updateSettings: jest.Mock;
      };
    };

    tenantSelfApi.updateSettings.mockResolvedValue({
      features: {
        mfa_required_all: true,
        billing: true,
      },
    });

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    const toggle = await screen.findByLabelText('Activar verificación en dos pasos obligatoria');
    fireEvent.click(toggle);

    expect(toggle).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Guardar política' }));

    await waitFor(() => {
      expect(tenantSelfApi.updateSettings).toHaveBeenCalledWith({
        features: { mfa_required_all: true },
      });
    });

    expect(
      await screen.findByText('Política de verificación en dos pasos actualizada correctamente.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith('tenantSettings'));
  });

  it('muestra En edición como estado del perfil seleccionado y mantiene la accion editar accesos', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    await screen.findByRole('heading', { name: 'Perfiles personalizados' });

    expect(screen.getAllByText('En edición').length).toBeGreaterThan(0);
    expect(
      screen.getAllByRole('button', { name: /Gestionar accesos de Perfil NOC lectura/i }).length,
    ).toBeGreaterThan(0);
  });

  it('CA-ACC-UX-21: Crear perfil abre el peek de catálogo, no un diálogo modal', async () => {
    renderAsAdmin();

    await screen.findByRole('heading', { name: 'Perfiles personalizados' });
    expect(screen.queryByRole('heading', { name: 'Perfiles sugeridos' })).not.toBeInTheDocument();
    expect(screen.queryByText('Crear nuevo perfil')).not.toBeInTheDocument();
    expect(screen.queryByText('Usar un perfil sugerido')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Crear a partir de este perfil/ }),
    ).not.toBeInTheDocument();

    const peek = await openCreationPeek();
    expect(peek.getByText(ACCESS_SETTINGS_COPY.peekListIntro)).toBeInTheDocument();
    expect(peek.getByRole('button', { name: 'Empezar desde cero' })).toBeInTheDocument();
    expect(peek.getByText(ACCESS_SETTINGS_COPY.startFromScratchHelp)).toBeInTheDocument();
    expect(peek.queryByText('Usar un perfil sugerido')).not.toBeInTheDocument();
  });

  it('CA-ACC-UX-27: Empezar desde cero cierra el peek y deja un borrador vacío', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { createProfile: jest.Mock };
    };

    renderAsAdmin();

    const peek = await openCreationPeek();
    fireEvent.click(peek.getByRole('button', { name: 'Empezar desde cero' }));

    expect(accessControlApi.createProfile).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: 'Perfiles sugeridos' })).not.toBeInTheDocument();
    expect(await screen.findByText('Nuevo perfil en preparación')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    const nameField = await screen.findByLabelText('Nombre');
    await waitFor(() => {
      expect(nameField).toHaveFocus();
    });
    expect(nameField).toHaveValue('');
    expect(screen.getByLabelText('Tipo de usuario (opcional)')).toBeInTheDocument();
  });

  it('CA-ACC-UX-25: Usar este perfil cierra el peek, no hace POST y deja el borrador', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { createProfile: jest.Mock };
    };

    renderAsAdmin();

    const peek = await openCreationPeek();
    fireEvent.click(peek.getByRole('button', { name: 'Ver lo que permite Administrador general' }));
    const peekDetailHeading = peek.getByText('Lo que permite este perfil');
    expect(peekDetailHeading.tagName).toBe('P');
    expect(peekDetailHeading.className).toContain('text-iwana-primary');
    expect(
      peek.queryByRole('heading', { name: 'Lo que permite este perfil' }),
    ).not.toBeInTheDocument();
    expect(peek.queryByRole('checkbox')).not.toBeInTheDocument();
    fireEvent.click(peek.getByRole('button', { name: 'Usar este perfil' }));

    expect(accessControlApi.createProfile).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: 'Perfiles sugeridos' })).not.toBeInTheDocument();
    expect(await screen.findByText('Nuevo perfil en preparación')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    const nameField = await screen.findByLabelText('Nombre');
    expect(nameField).toHaveValue('Basado en Administrador general');
    await waitFor(() => {
      expect(nameField).toHaveFocus();
    });
    expect(screen.getByLabelText('Descripción')).toHaveValue(
      'Perfil sugerido para la administración general de la empresa.',
    );
    expect(screen.getByLabelText('Tipo de usuario (opcional)')).toBeInTheDocument();
  });

  it('el borrador usa eyebrow y sombra activa, sin pozo rounded-2xl anidado', async () => {
    renderAsAdmin();

    const peek = await openCreationPeek();
    fireEvent.click(peek.getByRole('button', { name: 'Empezar desde cero' }));

    const nameField = await screen.findByLabelText('Nombre');
    await waitFor(() => {
      expect(nameField).toHaveFocus();
    });

    const draftTitle = screen.getByText('Datos del nuevo perfil');
    expect(draftTitle.tagName).toBe('P');
    expect(draftTitle.className).toContain('text-iwana-primary');

    // La marca «En edición» es un `Badge` junto al título; ya no hay barra lateral ni pozo anidado.
    const draftHeader = draftTitle.parentElement;
    expect(within(draftHeader as HTMLElement).getByText('En edición')).toBeInTheDocument();
    expect(draftHeader?.className).not.toContain('rounded-2xl');
    expect(draftHeader?.parentElement?.className).not.toContain('rounded-2xl');

    const profilesPanel = screen
      .getByRole('heading', { name: 'Perfiles personalizados' })
      .closest('[role="region"]');
    expect(profilesPanel?.className).toContain('shadow-iwana-active');
    expect(screen.getByText('En edición')).toBeInTheDocument();
  });

  it('should render custom roles in the roles table', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    await screen.findByRole('heading', { name: 'Perfiles personalizados' });

    expect((await screen.findAllByText('Perfil NOC lectura')).length).toBeGreaterThan(0);
  });

  it('does not render user assignment controls inside roles screen', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    await screen.findByRole('heading', { name: /^Perfiles de acceso$/ });

    expect(screen.queryByRole('heading', { name: 'Asignación de roles' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Accesos efectivos' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Usuario')).not.toBeInTheDocument();
  });

  it('muestra perfiles personalizados como workspace y no pinta galería de sugeridos', async () => {
    renderAsAdmin();

    expect(
      await screen.findByRole('heading', { name: 'Perfiles personalizados' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Perfiles sugeridos' })).not.toBeInTheDocument();
    expect(document.getElementById('templates-section')).toBeNull();
    expect(
      screen.getByText(
        'Crear un perfil aquí no cambia a quién lo usa. Para que alguien deje el perfil sugerido, debes reemplazarlo en Usuarios.',
      ),
    ).toBeInTheDocument();
  });

  it('CA-ACC-UX-22: el peek lista las filas sugeridas con Ver lo que permite y sin cards', async () => {
    renderAsAdmin();

    expect(await screen.findByRole('heading', { name: 'Perfiles personalizados' })).toBeVisible();
    expect(screen.queryByText('Administrador general')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Crear a partir de este perfil/ }),
    ).not.toBeInTheDocument();

    const peek = await openCreationPeek();
    expect(
      peek.getByRole('button', { name: 'Ver lo que permite Administrador general' }),
    ).toBeInTheDocument();
    expect(
      peek.getByRole('button', { name: 'Ver lo que permite Técnico de campo' }),
    ).toBeInTheDocument();
    expect(
      peek.queryByRole('button', { name: /Crear a partir de este perfil/ }),
    ).not.toBeInTheDocument();
    expect(peek.queryByRole('button', { name: /Editar/ })).not.toBeInTheDocument();
  });

  it('compone filas compactas en el peek, no cards rounded-2xl ni grid de 4 columnas', async () => {
    renderAsAdmin();

    const peek = await openCreationPeek();
    const adminRow = peek.getByRole('button', {
      name: 'Ver lo que permite Administrador general',
    });

    // CA-ACC-UX-29: `ListRow size="lg"` (v2.39) mide 44 px con cualquier puntero.
    expect(adminRow).toHaveClass('min-h-11');
    expect(adminRow.className).not.toContain('rounded-2xl');
    expect(adminRow.className).toContain('hover:bg-iwana-surface-soft');
    expect(adminRow.closest('div.grid')).toBeNull();
    expect(adminRow.parentElement?.className).toMatch(/divide-y/);
    const catalogShell = adminRow.parentElement?.parentElement;
    expect(catalogShell?.className).toMatch(/rounded-2xl/);
    expect(catalogShell?.className).toContain('border-line');
    expect(catalogShell?.className).toContain('shadow-iwana-soft');
    const previewActionClassName = within(adminRow).getByText('Ver lo que permite').className;
    expect(previewActionClassName.split(/\s+/)).toEqual(
      expect.arrayContaining(['text-iwana-neutral-700', 'dark:text-iwana-neutral-400']),
    );
    expect(within(adminRow).getByText(/acceso/).className).toContain('tabular-nums');
    const fromScratch = peek.getByRole('button', { name: 'Empezar desde cero' });
    expect(fromScratch.className).not.toContain('rounded-2xl');
    expect(fromScratch.parentElement?.className).toMatch(/rounded-2xl/);
    expect(fromScratch.parentElement?.className).toContain('border-line-subtle');
    expect(fromScratch.parentElement?.className).toContain('bg-iwana-surface-soft');
    expect(fromScratch.parentElement).not.toBe(adminRow.parentElement);
    expect(peek.getByText(ACCESS_SETTINGS_COPY.peekListIntro).className).toContain('text-xs');
    expect(peek.queryByText('Sugerido')).not.toBeInTheDocument();
  });

  it('CA-ACC-UX-26: Escape, Cerrar o el velo cierran el peek sin borrador', async () => {
    renderAsAdmin();

    const peek = await openCreationPeek();
    fireEvent.click(peek.getByRole('button', { name: 'Cerrar Perfiles sugeridos' }));

    expect(screen.queryByRole('heading', { name: 'Perfiles sugeridos' })).not.toBeInTheDocument();
    expect(screen.queryByText('Nuevo perfil en preparación')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Crear perfil' }));
    const peekAgain = within(await screen.findByRole('dialog'));
    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Perfiles sugeridos' })).not.toBeInTheDocument();
    });
    expect(screen.queryByText('Nuevo perfil en preparación')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Crear perfil' }));
    const overlay = screen.getByRole('presentation').querySelector('[aria-hidden="true"]');
    expect(overlay).not.toBeNull();
    fireEvent.mouseDown(overlay as HTMLElement);

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Perfiles sugeridos' })).not.toBeInTheDocument();
    });
    expect(screen.queryByText('Nuevo perfil en preparación')).not.toBeInTheDocument();
  });

  it('devuelve el foco a «Crear perfil» al cerrar el peek con la ×', async () => {
    renderAsAdmin();

    const opener = await screen.findByRole('button', { name: 'Crear perfil' });
    const peek = await openCreationPeek();
    fireEvent.click(peek.getByRole('button', { name: 'Cerrar Perfiles sugeridos' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(opener).toHaveFocus();
    });
  });

  it('CA-ACC-UX-28: Tab recorre filas, Enter abre detalle y Escape cierra el detalle sin borrador', async () => {
    const user = userEvent.setup({ delay: null });
    const requestAnimationFrameSpy = jest
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      });

    renderAsAdmin();

    const peek = await openCreationPeek();
    const closeButton = peek.getByRole('button', { name: 'Cerrar Perfiles sugeridos' });
    const firstRow = peek.getByRole('button', {
      name: 'Ver lo que permite Administrador general',
    });

    closeButton.focus();
    await user.tab();
    expect(firstRow).toHaveFocus();

    firstRow.focus();
    await user.keyboard('{Enter}');
    const peekDetailHeading = peek.getByText('Lo que permite este perfil');
    expect(peekDetailHeading.tagName).toBe('P');
    expect(peekDetailHeading.className).toContain('text-iwana-primary');
    expect(
      peek.queryByRole('heading', { name: 'Lo que permite este perfil' }),
    ).not.toBeInTheDocument();
    expect(peek.getByRole('button', { name: 'Usar este perfil' })).toBeInTheDocument();
    expect(peek.getByRole('button', { name: 'Usar este perfil' })).toHaveClass('h-11');
    expect(screen.queryByText('Nuevo perfil en preparación')).not.toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Perfiles sugeridos' })).not.toBeInTheDocument();
    });
    expect(screen.queryByText('Nuevo perfil en preparación')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Crear perfil' }));
    const peekAgain = within(await screen.findByRole('dialog'));
    peekAgain.getByRole('button', { name: 'Empezar desde cero' }).focus();
    await user.tab({ shift: true });
    expect(
      peekAgain.getByRole('button', { name: 'Ver lo que permite Técnico de campo' }),
    ).toHaveFocus();

    requestAnimationFrameSpy.mockRestore();
  });

  it('al pasar de lista a detalle mueve el foco al primer control del nuevo momento', async () => {
    const requestAnimationFrameSpy = jest
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      });

    renderAsAdmin();

    const peek = await openCreationPeek();
    fireEvent.click(peek.getByRole('button', { name: 'Ver lo que permite Administrador general' }));

    await waitFor(() => {
      expect(peek.getByRole('button', { name: 'Usar este perfil' })).toHaveFocus();
    });

    fireEvent.click(peek.getByRole('button', { name: 'Volver a la lista' }));

    await waitFor(() => {
      expect(
        peek.getByRole('button', { name: 'Ver lo que permite Administrador general' }),
      ).toHaveFocus();
    });

    requestAnimationFrameSpy.mockRestore();
  });

  it('CA-ACC-UX-24: el momento detalle agrupa accesos en solo lectura y no pinta Editar accesos', async () => {
    renderAsAdmin();

    const peek = await openCreationPeek();
    fireEvent.click(peek.getByRole('button', { name: 'Ver lo que permite Técnico de campo' }));

    expect(peek.getByRole('heading', { name: 'Técnico de campo' })).toBeInTheDocument();
    const peekDetailHeading = peek.getByText('Lo que permite este perfil');
    expect(peekDetailHeading.tagName).toBe('P');
    expect(peekDetailHeading.className).toContain('text-iwana-primary');
    expect(
      peek.queryByRole('heading', { name: 'Lo que permite este perfil' }),
    ).not.toBeInTheDocument();
    expect(peek.getByText(/Técnico de campo · 1 acceso(?!s)/)).toBeInTheDocument();
    const permissionItem = peek.getByText('Ejecutar órdenes de trabajo asignadas');
    expect(permissionItem.className).not.toContain('border-gray-100');
    expect(permissionItem.closest('ul')?.className).toMatch(/divide-y/);
    expect(permissionItem.closest('ul')?.previousElementSibling?.className).toContain(
      'text-iwana-neutral-700',
    );
    expect(peek.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(peek.queryByRole('button', { name: /Editar accesos/ })).not.toBeInTheDocument();
    expect(
      peek.queryByRole('button', { name: /Crear a partir de este perfil/ }),
    ).not.toBeInTheDocument();
    // §3.1 v2.32: el alto táctil lo da Button, no un className.
    expect(peek.getByRole('button', { name: 'Usar este perfil' })).toHaveClass('h-11');
    expect(peek.getByRole('button', { name: 'Volver a la lista' })).toBeInTheDocument();
  });

  it('CA-ACC-UX-17: las filas del peek no repiten el eyebrow Sugerido', async () => {
    renderAsAdmin();

    const peek = await openCreationPeek();
    expect(peek.getByRole('heading', { name: 'Perfiles sugeridos' })).toBeInTheDocument();
    expect(peek.queryByText('Sugerido')).not.toBeInTheDocument();
  });

  it('keeps the mobile action toolbar without a gray well override', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    const buttons = await screen.findAllByRole('button', {
      name: 'Gestionar accesos de Perfil NOC lectura',
    });

    expect(buttons.length).toBeGreaterThan(0);
    const mobileButton = buttons.find((button) =>
      button.getAttribute('aria-label')?.includes('Gestionar'),
    );
    expect(mobileButton).toBeDefined();
    expect(mobileButton?.className).not.toContain('bg-gray-50');
    expect(mobileButton?.parentElement?.className).not.toContain('bg-gray-50');
  });

  it('marca Guardar perfil como ocupado mientras el POST está en curso', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { createProfile: jest.Mock };
    };

    accessControlApi.createProfile.mockImplementation(() => new Promise(() => undefined));

    renderAsAdmin();

    const peek = await openCreationPeek();
    fireEvent.click(peek.getByRole('button', { name: 'Empezar desde cero' }));
    fireEvent.change(await screen.findByLabelText('Nombre'), {
      target: { value: 'Perfil soporte' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Guardar perfil' })).toHaveAttribute(
        'aria-busy',
        'true',
      );
    });
  });

  it('marca Guardar cambios de accesos como ocupado mientras el PATCH está en curso', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { replaceProfilePermissions: jest.Mock };
    };

    accessControlApi.replaceProfilePermissions.mockImplementation(
      () => new Promise(() => undefined),
    );

    renderAsAdmin();

    fireEvent.click(
      (
        await screen.findAllByRole('button', { name: 'Gestionar accesos de Perfil Organización' })
      )[0]!,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Guardar cambios' })).toHaveAttribute(
        'aria-busy',
        'true',
      );
    });
  });

  it('marca el submit de Editar perfil como ocupado mientras el PATCH está en curso', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { updateProfile: jest.Mock };
    };

    accessControlApi.updateProfile.mockImplementation(() => new Promise(() => undefined));

    renderAsAdmin();

    fireEvent.click(
      (await screen.findAllByRole('button', { name: 'Editar perfil Perfil NOC lectura' }))[0]!,
    );

    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(dialog.getByRole('button', { name: 'Guardar cambios' })).toHaveAttribute(
        'aria-busy',
        'true',
      );
    });
  });

  it('enters draft mode from a suggested profile and shows the full assignable catalog with suggested defaults checked', async () => {
    const user = userEvent.setup({ delay: null });
    renderAsAdmin();

    const peek = await openCreationPeek();
    fireEvent.click(peek.getByRole('button', { name: 'Ver lo que permite Técnico de campo' }));
    fireEvent.click(peek.getByRole('button', { name: 'Usar este perfil' }));

    await screen.findByText('Nuevo perfil en preparación');
    expect(
      screen.queryByRole('button', { name: 'Editar datos del nuevo perfil' }),
    ).not.toBeInTheDocument();
    // El borrador enfoca «Nombre» en el siguiente frame y eso cierra una lista ya abierta.
    await waitFor(() => expect(screen.getByLabelText('Nombre')).toHaveFocus());
    await waitFor(() => {
      expect(screen.getByLabelText('Ejecutar órdenes de trabajo asignadas')).toBeChecked();
    });
    const sectionSelect = await screen.findByRole('combobox', { name: 'Sección de accesos' });
    await user.click(sectionSelect);
    expect(sectionSelect).toHaveAttribute('aria-expanded', 'true');
    // RF-ACC-24: las claves de gobierno (`ADMIN_ONLY`) no se ofrecen en un rol de empresa.
    expect(screen.queryByRole('option', { name: 'Control de acceso' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Administrar perfiles de acceso/i)).not.toBeInTheDocument();
  });

  it('creates a new profile from a template with its selected permission keys', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: {
        createProfile: jest.Mock;
      };
    };

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    const peek = await openCreationPeek();
    fireEvent.click(peek.getByRole('button', { name: 'Ver lo que permite Técnico de campo' }));
    fireEvent.click(peek.getByRole('button', { name: 'Usar este perfil' }));

    expect((await screen.findAllByText(/Basado en Técnico de campo/i)).length).toBeGreaterThan(0);
    await screen.findByRole('combobox', { name: 'Sección de accesos' });
    fireEvent.click(await screen.findByRole('button', { name: 'Guardar perfil' }));

    await waitFor(() => {
      expect(accessControlApi.createProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Basado en Técnico de campo',
          baseRoleConstraint: UserRole.TECHNICIAN,
          permissionKeys: [AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE],
        }),
      );
    });
  });

  it('CA-ACC-UX-24: muestra el detalle de accesos en el mismo peek y Cerrar no deja borrador', async () => {
    const requestAnimationFrameSpy = jest
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      });

    renderAsAdmin();

    const peek = await openCreationPeek();
    const previewRow = peek.getByRole('button', { name: 'Ver lo que permite Técnico de campo' });
    fireEvent.click(previewRow);

    const peekDetailHeading = peek.getByText('Lo que permite este perfil');
    expect(peekDetailHeading.tagName).toBe('P');
    expect(peekDetailHeading.className).toContain('text-iwana-primary');
    expect(
      peek.queryByRole('heading', { name: 'Lo que permite este perfil' }),
    ).not.toBeInTheDocument();
    expect(peek.getByText('Ejecutar órdenes de trabajo asignadas')).toBeInTheDocument();
    expect(peek.queryByRole('checkbox')).not.toBeInTheDocument();

    fireEvent.click(peek.getByRole('button', { name: 'Cerrar Técnico de campo' }));

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Perfiles sugeridos' })).not.toBeInTheDocument();
    });
    expect(screen.queryByText('Nuevo perfil en preparación')).not.toBeInTheDocument();

    requestAnimationFrameSpy.mockRestore();
  });

  it('B-13/F-22: en un perfil limitado a una sede, las claves de despacho no se pueden marcar y explican por qué', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { listPermissions: jest.Mock; listProfiles: jest.Mock };
    };
    const dispatchPermission = {
      ...permissionsCatalog.permissions[2]!,
      id: 'perm-dispatch',
      permissionKey: AccessPermissionKey.WFM_DISPATCH_READ,
      action: 'read',
      description: 'Ver el despacho de campo',
    };
    accessControlApi.listPermissions.mockResolvedValue({
      ...permissionsCatalog,
      permissions: [...permissionsCatalog.permissions, dispatchPermission],
    });
    const scopedProfile = (id: string, name: string, scopeSiteId: string | null) => ({
      ...profiles[2]!,
      id,
      name,
      scopeSiteId,
      permissions: [AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE],
    });
    accessControlApi.listProfiles.mockResolvedValue([
      scopedProfile('profile-site', 'Perfil de una sede', '7b1f6d6e-6b0a-4c0e-9d6e-0f6f1d2c3b4a'),
      scopedProfile('profile-company', 'Perfil de toda la empresa', null),
    ]);

    renderAsAdmin();

    fireEvent.click(
      (
        await screen.findAllByRole('button', { name: 'Gestionar accesos de Perfil de una sede' })
      )[0]!,
    );
    const lockedBox = await screen.findByLabelText(/Ver el despacho de campo/);
    expect(lockedBox).toBeDisabled();
    expect(lockedBox).not.toBeChecked();
    expect(
      screen.getByText(
        'Solo se concede a toda la empresa: un perfil limitado a una sede no puede incluirlo.',
      ),
    ).toBeInTheDocument();
    // Desde los resultados de la búsqueda rige lo mismo.
    fireEvent.change(screen.getByLabelText('Buscar en todos los accesos'), {
      target: { value: 'despacho' },
    });
    expect(screen.getByRole('group', { name: 'Resultados de la búsqueda' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Ver el despacho de campo/)).toBeDisabled();

    fireEvent.click(
      (
        await screen.findAllByRole('button', {
          name: 'Gestionar accesos de Perfil de toda la empresa',
        })
      )[0]!,
    );
    expect(await screen.findByLabelText(/Ver el despacho de campo/)).toBeEnabled();
    expect(screen.queryByText(/limitado a una sede no puede incluirlo/)).not.toBeInTheDocument();
  });

  it('B-13: un perfil con sede que ya trae la clave de despacho la deja quitar y no volver a marcar', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: {
        listPermissions: jest.Mock;
        listProfiles: jest.Mock;
        replaceProfilePermissions: jest.Mock;
      };
    };
    accessControlApi.listPermissions.mockResolvedValue({
      ...permissionsCatalog,
      permissions: [
        ...permissionsCatalog.permissions,
        {
          ...permissionsCatalog.permissions[2]!,
          id: 'perm-dispatch',
          permissionKey: AccessPermissionKey.WFM_DISPATCH_READ,
          action: 'read',
          description: 'Ver el despacho de campo',
        },
      ],
    });
    accessControlApi.listProfiles.mockResolvedValue([
      {
        ...profiles[2]!,
        id: 'profile-site',
        name: 'Perfil de una sede',
        scopeSiteId: '7b1f6d6e-6b0a-4c0e-9d6e-0f6f1d2c3b4a',
        permissions: [AccessPermissionKey.WFM_DISPATCH_READ],
      },
    ]);
    accessControlApi.replaceProfilePermissions.mockReset();
    accessControlApi.replaceProfilePermissions.mockResolvedValue({
      ...profiles[2]!,
      id: 'profile-site',
      permissions: [],
    });

    renderAsAdmin();

    fireEvent.click(
      (
        await screen.findAllByRole('button', { name: 'Gestionar accesos de Perfil de una sede' })
      )[0]!,
    );
    const box = await screen.findByLabelText(/Ver el despacho de campo/);
    expect(box).toBeChecked();
    expect(box).toBeEnabled();
    expect(screen.getByText(/limitado a una sede no puede incluirlo/)).toBeInTheDocument();

    fireEvent.click(box);
    expect(box).not.toBeChecked();
    expect(box).toBeDisabled();

    fireEvent.click(await screen.findByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(accessControlApi.replaceProfilePermissions).toHaveBeenCalled());
    expect(accessControlApi.replaceProfilePermissions.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({
        permissionKeys: expect.not.arrayContaining([AccessPermissionKey.WFM_DISPATCH_READ]),
      }),
    );
  });

  it('selects the module with active permissions first and allows filtering inside the tab', async () => {
    const user = userEvent.setup({ delay: null });
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    expect((await screen.findAllByText('Perfil Organización')).length).toBeGreaterThan(0);

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Gestionar accesos de Perfil Organización' })[0]!,
    );

    const sectionSelect = await screen.findByRole('combobox', { name: 'Sección de accesos' });
    await waitFor(() => {
      expect(sectionSelect).toHaveTextContent('Sedes y horarios');
    });

    expect(screen.getByText('Ver sedes de la organización')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Buscar en todos los accesos'), {
      target: { value: 'sedes' },
    });

    expect(screen.getByText('Ver sedes de la organización')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Buscar en todos los accesos'), {
      target: { value: 'factura' },
    });

    expect(screen.getByText('No encontramos accesos con esa búsqueda')).toBeInTheDocument();

    await user.click(sectionSelect);
    await user.click(await screen.findByRole('option', { name: 'Configuración' }));

    await waitFor(() => {
      expect(sectionSelect).toHaveTextContent('Configuración');
    });
    expect(screen.getByText('Ver centro de Configuración')).toBeInTheDocument();
  });

  it('en un perfil nuevo, marcar accesos o escribir conserva la sección elegida y su búsqueda', async () => {
    const user = userEvent.setup({ delay: null });
    renderAsAdmin();

    const peek = await openCreationPeek();
    fireEvent.click(peek.getByRole('button', { name: 'Empezar desde cero' }));
    // El borrador enfoca «Nombre» en el siguiente frame y eso cierra una lista ya abierta.
    await waitFor(() => expect(screen.getByLabelText('Nombre')).toHaveFocus());
    const sectionSelect = await screen.findByRole('combobox', { name: 'Sección de accesos' });
    await user.click(sectionSelect);
    await user.click(await screen.findByRole('option', { name: 'Configuración' }));
    const search = screen.getByLabelText('Buscar en todos los accesos');
    fireEvent.change(search, { target: { value: 'centro' } });

    const access = screen.getByLabelText('Ver centro de Configuración');
    fireEvent.click(access);
    expect(access).toBeChecked();
    expect(sectionSelect).toHaveTextContent('Configuración');

    fireEvent.click(access);
    expect(access).not.toBeChecked();
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Perfil soporte' } });

    expect(sectionSelect).toHaveTextContent('Configuración');
    expect(search).toHaveValue('centro');
  });

  it('shows horizontal scroll controls when permission modules overflow', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    expect((await screen.findAllByText('Perfil Organización')).length).toBeGreaterThan(0);

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Gestionar accesos de Perfil Organización' })[0]!,
    );

    const sectionSelect = await screen.findByLabelText('Sección de accesos');
    expect(sectionSelect).toBeInTheDocument();
    expect(screen.queryByTestId('permission-modules-scroll')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Desplazar secciones a la derecha' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Desplazar secciones a la izquierda' }),
    ).not.toBeInTheDocument();
  });

  it('renders contextual aria labels for profile actions', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    expect((await screen.findAllByText('Perfil NOC lectura')).length).toBeGreaterThan(0);

    expect(
      screen.getAllByRole('button', { name: 'Gestionar accesos de Perfil NOC lectura' }).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByRole('button', { name: 'Editar perfil Perfil NOC lectura' }).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByRole('button', { name: 'Eliminar perfil Perfil NOC lectura' }).length,
    ).toBeGreaterThan(0);
  });

  it('places the create-profile action in the custom profiles panel instead of the page header', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    await screen.findByRole('heading', { name: 'Perfiles personalizados' });

    const pageTitle = screen.getByRole('heading', { level: 1 });
    const pageHeader = pageTitle.closest('div.rounded-2xl') ?? pageTitle.parentElement;
    expect(
      within(pageHeader as HTMLElement).queryByRole('button', { name: 'Crear perfil' }),
    ).not.toBeInTheDocument();

    const customProfilesPanel = screen
      .getByRole('heading', { name: 'Perfiles personalizados' })
      .closest('[role="region"]');
    expect(customProfilesPanel).not.toBeNull();
    expect(
      within(customProfilesPanel as HTMLElement).getByRole('button', { name: 'Crear perfil' }),
    ).toBeVisible();
    expect(pageTitle).toHaveTextContent(/^Perfiles de acceso$/);
  });

  it('shows a single create-profile action in the editable empty state', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { listProfiles: jest.Mock };
    };

    accessControlApi.listProfiles.mockResolvedValue(profiles.filter((profile) => profile.isSystem));

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    expect(
      await screen.findByText('Tus equipos ya usan los perfiles sugeridos'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Aún no has creado perfiles personalizados')).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'No se editan aquí. Crear uno a partir del sugerido no mueve a nadie: después debes ir a Usuarios, quitar el perfil sugerido y dejar solo el nuevo.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Crear primera/i })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Crear perfil' })).toHaveLength(1);
  });

  it('embeds the custom-profile empty state without a nested well', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { listProfiles: jest.Mock };
    };

    accessControlApi.listProfiles.mockResolvedValue(profiles.filter((profile) => profile.isSystem));

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    const emptyTitle = await screen.findByText('Tus equipos ya usan los perfiles sugeridos');
    expect(emptyTitle.closest('.bg-iwana-surface-soft')).toBeNull();
    expect(
      screen.queryByText(
        'Crea perfiles propios para tu empresa y define qué puede hacer cada uno. Las personas no los usan hasta que los asignas en Usuarios.',
      ),
    ).not.toBeInTheDocument();
  });

  it('CA-ACC-POST-01: empty without suggested profiles uses the first-time copy', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { listProfiles: jest.Mock };
    };

    accessControlApi.listProfiles.mockResolvedValue([]);

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    expect(
      await screen.findByText('Aún no has creado perfiles personalizados'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Tus equipos ya usan los perfiles sugeridos'),
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Crear perfil' })).toHaveLength(1);
  });

  it('does not render a second no-profile-selected empty in the accesses panel', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { listProfiles: jest.Mock };
    };

    accessControlApi.listProfiles.mockResolvedValue(profiles.filter((profile) => profile.isSystem));

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    await screen.findByRole('heading', { name: 'Accesos del perfil' });
    expect(screen.queryByText('Sin perfil seleccionado')).not.toBeInTheDocument();
    expect(
      screen.getByText('Elige un perfil de la lista para revisar o cambiar sus accesos.'),
    ).toBeInTheDocument();
  });

  it('no pinta galería de sugeridos en la página: el catálogo vive solo en el peek', async () => {
    renderAsAdmin();

    await screen.findByRole('heading', { name: 'Perfiles personalizados' });
    expect(screen.queryByRole('heading', { name: 'Perfiles sugeridos' })).not.toBeInTheDocument();
    expect(document.getElementById('templates-section')).toBeNull();
    expect(screen.queryByText('Administrador general')).not.toBeInTheDocument();

    const peek = await openCreationPeek();
    const adminRow = peek.getByRole('button', {
      name: 'Ver lo que permite Administrador general',
    });
    expect(adminRow.closest('div.grid')?.className ?? '').not.toMatch(/xl:grid-cols-4/);
    expect(adminRow.parentElement?.className).toMatch(/divide-y/);
  });

  it('CA-ACC-UX-14: empty post-corte y Crear perfil sin heading de sugeridos en página', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { listProfiles: jest.Mock };
    };

    accessControlApi.listProfiles.mockResolvedValue([
      profiles.find((profile) => profile.isSystem)!,
    ]);

    renderAsAdmin();

    expect(
      await screen.findByText('Tus equipos ya usan los perfiles sugeridos'),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Crear perfil' })).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: 'Perfiles sugeridos' })).not.toBeInTheDocument();
    expect(screen.queryByText('Administrador general')).not.toBeInTheDocument();
    expect(document.getElementById('templates-section')).toBeNull();
  });

  it('CA-ACC-POST-02: subtítulo, empty post-corte y peek cubren uso, no edición, no mueve y reemplazo', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { listProfiles: jest.Mock };
    };

    accessControlApi.listProfiles.mockResolvedValue(profiles.filter((profile) => profile.isSystem));

    renderAsAdmin();

    expect(await screen.findByText(ACCESS_SETTINGS_COPY.pageSubtitle)).toBeInTheDocument();
    expect(screen.getByText(ACCESS_SETTINGS_COPY.profilesEmptyPostCutTitle)).toBeInTheDocument();
    expect(
      screen.getByText(ACCESS_SETTINGS_COPY.profilesEmptyPostCutDescription),
    ).toBeInTheDocument();
    expect(screen.queryByText('Aún no has creado perfiles personalizados')).not.toBeInTheDocument();

    const peek = await openCreationPeek();
    expect(peek.getByText(ACCESS_SETTINGS_COPY.peekListIntro)).toBeInTheDocument();

    const visibleCopy = [
      ACCESS_SETTINGS_COPY.pageSubtitle,
      ACCESS_SETTINGS_COPY.profilesEmptyPostCutTitle,
      ACCESS_SETTINGS_COPY.profilesEmptyPostCutDescription,
      ACCESS_SETTINGS_COPY.peekListIntro,
    ].join(' ');
    expect(visibleCopy).toMatch(/ya (usan|están en uso)/i);
    expect(visibleCopy).toMatch(/no se editan aquí/i);
    expect(visibleCopy).toMatch(/no (cambia a quién lo usa|mueve a nadie)/i);
    expect(visibleCopy).toMatch(/Usuarios/i);
    expect(visibleCopy).toMatch(/quitar/i);

    expect(screen.queryByText(/plantilla/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/categoría base/i)).not.toBeInTheDocument();
    expect(peek.queryByText(/módulo/i)).not.toBeInTheDocument();
    expect(peek.queryByText(/\bsistema\b/i)).not.toBeInTheDocument();
    expect(peek.queryByText(/^operations$/i)).not.toBeInTheDocument();
    expect(peek.queryByText(/^wfm$/i)).not.toBeInTheDocument();
  });

  it('CA-ACC-UX-29: el peek tiene scroll interno, filas de 44 px táctiles y footer de detalle apilado', async () => {
    renderAsAdmin();

    const peek = await openCreationPeek();
    const firstRow = peek.getByRole('button', {
      name: 'Ver lo que permite Administrador general',
    });
    // CA-ACC-UX-29: `ListRow size="lg"` (v2.39) mide 44 px con cualquier puntero.
    expect(firstRow).toHaveClass('min-h-11');
    expect(firstRow.closest('.overflow-y-auto')).not.toBeNull();
    expect(peek.getByRole('button', { name: 'Empezar desde cero' })).toHaveClass('min-h-11');

    fireEvent.click(firstRow);
    const useThisProfile = peek.getByRole('button', { name: 'Usar este perfil' });
    const backToList = peek.getByRole('button', { name: 'Volver a la lista' });
    // §3.1 v2.32: el alto táctil lo da Button, no un className.
    expect(useThisProfile).toHaveClass('h-11');
    expect(useThisProfile.className).toMatch(/w-full/);
    // `Button size="lg"` (v2.38): 44 px siempre.
    expect(backToList).toHaveClass('h-11');
    // El pie del `OperationalSidePeek` es un `div` (no un landmark `contentinfo`).
    expect(useThisProfile.closest('[role="dialog"]')).not.toBeNull();
    expect(useThisProfile.closest('footer')).toBeNull();
    expect(useThisProfile.parentElement?.className).toMatch(/flex-col/);
  });

  it('describes the selected profile from the reviewers task', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    expect(
      await screen.findByText(
        'Revisa lo que «Perfil NOC lectura» puede ver o hacer en cada sección.',
      ),
    ).toBeInTheDocument();
  });

  it('describes the draft profile from the upcoming task', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    renderAsAdmin();

    const peek = await openCreationPeek();
    fireEvent.click(peek.getByRole('button', { name: 'Ver lo que permite Administrador general' }));
    fireEvent.click(peek.getByRole('button', { name: 'Usar este perfil' }));

    expect(
      await screen.findByText(
        'Revisa lo que «Basado en Administrador general» podrá ver o hacer en cada sección.',
      ),
    ).toBeInTheDocument();
  });

  it.each([
    [
      false,
      'Opcional',
      'Obligatoria',
      'Quien no la tenga deberá configurarla. Las sesiones abiertas sin ella se cerrarán en unos minutos.',
    ],
    [
      true,
      'Obligatoria',
      'Opcional',
      'Quien ya la configuró la seguirá usando; podrá quitarla si su cuenta no la exige.',
    ],
  ])(
    'con la exigencia en %s resume el cambio de %s a %s y su efecto',
    async (required, before, after, effect) => {
      const { tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
        tenantSelfApi: { getSettings: jest.Mock };
      };
      tenantSelfApi.getSettings.mockResolvedValueOnce({ features: { mfa_required_all: required } });
      useAuthMock.mockReturnValue({
        user: { id: 'admin-1', role: UserRole.ADMIN },
        isLoading: false,
      });

      render(<AccessControlSettingsClient />);

      const toggle = await screen.findByLabelText('Activar verificación en dos pasos obligatoria');
      await waitFor(() => expect(toggle).toBeEnabled());
      const save = screen.getByRole('button', { name: 'Guardar política' });
      expect(save).toHaveAccessibleDescription('No hay cambios por guardar');

      fireEvent.click(toggle);

      const summary = screen.getByRole('group', { name: 'Antes → Después' });
      expect(summary).toHaveTextContent(`antes ${before} → , ahora ${after}`);
      expect(summary).toHaveTextContent(effect);
      expect(save).not.toHaveAttribute('aria-disabled');
    },
  );

  it('mientras guarda la política no la envía dos veces', async () => {
    const { tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
      tenantSelfApi: { updateSettings: jest.Mock };
    };
    tenantSelfApi.updateSettings.mockClear();
    tenantSelfApi.updateSettings.mockReturnValueOnce(new Promise(() => undefined));
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });
    render(<AccessControlSettingsClient />);
    const toggle = await screen.findByLabelText('Activar verificación en dos pasos obligatoria');
    await waitFor(() => expect(toggle).toBeEnabled());
    fireEvent.click(toggle);
    const save = screen.getByRole('button', { name: 'Guardar política' });

    fireEvent.click(save);
    fireEvent.click(save);
    fireEvent.submit(save.closest('form')!);

    expect(tenantSelfApi.updateSettings).toHaveBeenCalledTimes(1);
  });

  it('does not expose template or category-base copy on the access screen', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    await screen.findByRole('heading', { name: 'Perfiles personalizados' });

    expect(screen.queryByText(/Plantillas iniciales/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Usar como base/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Categoría base/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Plantillas base/)).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Perfiles sugeridos' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Crear a partir de este perfil/)).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Crea perfiles propios para tu empresa y define qué puede hacer cada uno. Las personas no los usan hasta que los asignas en Usuarios.',
      ),
    ).toBeInTheDocument();

    const peek = await openCreationPeek();
    expect(peek.getByText(ACCESS_SETTINGS_COPY.peekListIntro)).toBeInTheDocument();
    expect(peek.queryByText(/plantilla/i)).not.toBeInTheDocument();
    expect(peek.queryByText(/módulo/i)).not.toBeInTheDocument();
  });

  it('CA-ACC-POST-03: las filas del peek no renderizan Editar, Editar accesos ni eliminar', async () => {
    renderAsAdmin();

    const peek = await openCreationPeek();

    expect(peek.queryByRole('button', { name: /Editar/ })).not.toBeInTheDocument();
    expect(peek.queryByRole('button', { name: /Eliminar/ })).not.toBeInTheDocument();
    expect(
      peek.queryByRole('button', { name: /Crear a partir de este perfil/ }),
    ).not.toBeInTheDocument();
    expect(
      peek.getByRole('button', { name: 'Ver lo que permite Administrador general' }),
    ).toBeInTheDocument();
  });

  it('labels the operations module as Operaciones', async () => {
    const user = userEvent.setup({ delay: null });
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: {
        listPermissions: jest.Mock;
        listProfiles: jest.Mock;
      };
    };

    const operationsPermission = {
      id: 'perm-operations-tasks-read',
      tenantId: 'tenant-1',
      permissionKey: AccessPermissionKey.OPERATIONS_TASKS_READ,
      moduleKey: 'operations',
      action: 'read',
      description: 'Ver tareas de operaciones',
      catalogVersion: AccessPermissionCatalogVersion.MOD00_ACCESS_V1,
      availability: AccessPermissionAvailability.ASSIGNABLE,
      isSystem: true,
      isActive: true,
    };

    const compatibilityMatrix = createCompatibilityMatrix();
    compatibilityMatrix[UserRole.ADMIN] = [
      ...compatibilityMatrix[UserRole.ADMIN],
      AccessPermissionKey.OPERATIONS_TASKS_READ,
    ];
    compatibilityMatrix[UserRole.NOC] = [
      ...compatibilityMatrix[UserRole.NOC],
      AccessPermissionKey.OPERATIONS_TASKS_READ,
    ];

    accessControlApi.listPermissions.mockResolvedValue({
      ...permissionsCatalog,
      permissions: [...permissionsCatalog.permissions, operationsPermission],
      compatibilityMatrix,
    });
    accessControlApi.listProfiles.mockResolvedValue(
      profiles.map((profile) =>
        profile.id === 'profile-1'
          ? {
              ...profile,
              permissions: [...profile.permissions, AccessPermissionKey.OPERATIONS_TASKS_READ],
            }
          : profile,
      ),
    );

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    expect((await screen.findAllByText('Perfil NOC lectura')).length).toBeGreaterThan(0);

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Gestionar accesos de Perfil NOC lectura' })[0]!,
    );

    const sectionSelect = await screen.findByRole('combobox', { name: 'Sección de accesos' });
    await user.click(sectionSelect);
    expect(await screen.findByRole('option', { name: 'Operaciones' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /^operations$/i })).not.toBeInTheDocument();
    expect(screen.queryByText('operations')).not.toBeInTheDocument();
  });

  it('sanitizes an internal API message when profiles fail to load', async () => {
    const { ApiError, accessControlApi } = jest.requireMock('@/lib/api-client') as {
      ApiError: new (status: number, message: string) => Error;
      accessControlApi: { listProfiles: jest.Mock };
    };

    accessControlApi.listProfiles.mockRejectedValue(
      new ApiError(500, 'relation "access_profiles" does not exist'),
    );

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    expect(await screen.findByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    expect(screen.queryByText('relation "access_profiles" does not exist')).not.toBeInTheDocument();
    expect(
      screen.getByText('No pudimos cargar los perfiles de acceso. Intenta nuevamente.'),
    ).toBeInTheDocument();
  });

  it('asks for confirmation before deleting a custom profile', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { deleteProfile: jest.Mock };
    };

    accessControlApi.deleteProfile.mockResolvedValue(undefined);

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    fireEvent.click(
      (await screen.findAllByRole('button', { name: 'Eliminar perfil Perfil NOC lectura' }))[0]!,
    );

    expect(
      screen.getByRole('alertdialog', { name: '¿Eliminar el perfil «Perfil NOC lectura»?' }),
    ).toBeInTheDocument();
    expect(accessControlApi.deleteProfile).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

    expect(accessControlApi.deleteProfile).not.toHaveBeenCalled();
    // La confirmación es el `ConfirmDialog` del DS: al cancelar, el foco vuelve al botón que la abrió.
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(
        screen.getAllByRole('button', { name: 'Eliminar perfil Perfil NOC lectura' })[0],
      ).toHaveFocus();
    });
  });

  it('deletes a custom profile only after confirmation', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { deleteProfile: jest.Mock };
    };

    accessControlApi.deleteProfile.mockResolvedValue(undefined);

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    fireEvent.click(
      (await screen.findAllByRole('button', { name: 'Eliminar perfil Perfil NOC lectura' }))[0]!,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar perfil' }));

    await waitFor(() => {
      expect(accessControlApi.deleteProfile).toHaveBeenCalledWith('profile-1');
    });
  });

  it('saves selected profile accesses with a success message', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { replaceProfilePermissions: jest.Mock };
    };

    accessControlApi.replaceProfilePermissions.mockResolvedValue({
      ...profiles[3],
      permissions: [AccessPermissionKey.ORGANIZATION_SITES_READ],
    });

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    fireEvent.click(
      (
        await screen.findAllByRole('button', { name: 'Gestionar accesos de Perfil Organización' })
      )[0]!,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(accessControlApi.replaceProfilePermissions).toHaveBeenCalled();
    });
    expect(
      await screen.findByText('Accesos del perfil actualizados correctamente.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Perfil creado. Debes asignarlo en Usuarios'),
    ).not.toBeInTheDocument();
  });

  it('clears an empty access search from the empty state action', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    fireEvent.click(
      (
        await screen.findAllByRole('button', { name: 'Gestionar accesos de Perfil Organización' })
      )[0]!,
    );
    fireEvent.change(await screen.findByLabelText('Buscar en todos los accesos'), {
      target: { value: 'factura' },
    });

    expect(await screen.findByText('No encontramos accesos con esa búsqueda')).toBeInTheDocument();
    const searchEmpty = screen.getByText('No encontramos accesos con esa búsqueda');
    expect(searchEmpty.closest('.bg-iwana-surface-soft')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar búsqueda' }));

    expect(screen.getByText('Ver sedes de la organización')).toBeInTheDocument();
  });

  it('sanitizes a 401 while loading profiles', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { listProfiles: jest.Mock };
    };
    const { ApiError } = jest.requireMock('@/lib/api-client') as {
      ApiError: new (status: number, message: string) => Error;
    };

    accessControlApi.listProfiles.mockRejectedValue(new ApiError(401, 'jwt expired'));

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    expect(
      await screen.findByText('Tu sesión expiró. Inicia sesión nuevamente.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('jwt expired')).not.toBeInTheDocument();
  });

  it('retries loading profiles after a sanitized error', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { listProfiles: jest.Mock };
    };

    accessControlApi.listProfiles
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValue(profiles);

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));

    expect((await screen.findAllByText('Perfil NOC lectura')).length).toBeGreaterThan(0);
  });

  it('shows session unavailable when the portal user is missing', async () => {
    useAuthMock.mockReturnValue({
      user: null,
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    expect(await screen.findByText('Sesión no disponible')).toBeInTheDocument();
    expect(screen.getByText('No fue posible resolver la sesión del portal.')).toBeInTheDocument();
  });

  it('sanitizes a 403 while loading profiles', async () => {
    const { ApiError, accessControlApi } = jest.requireMock('@/lib/api-client') as {
      ApiError: new (status: number, message: string) => Error;
      accessControlApi: { listProfiles: jest.Mock };
    };

    accessControlApi.listProfiles.mockRejectedValue(new ApiError(403, 'forbidden profiles'));

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    expect(
      await screen.findByText(
        'Necesitas acceso para gestionar perfiles de acceso. Solicítalo a una persona administradora.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('forbidden profiles')).not.toBeInTheDocument();
  });

  it('sanitizes a save error when updating profile accesses', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { replaceProfilePermissions: jest.Mock };
    };

    accessControlApi.replaceProfilePermissions.mockRejectedValue(new Error('ECONNRESET'));

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    fireEvent.click(
      (
        await screen.findAllByRole('button', { name: 'Gestionar accesos de Perfil Organización' })
      )[0]!,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Guardar cambios' }));

    expect(
      await screen.findByText('No pudimos guardar los cambios. Intenta nuevamente.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('ECONNRESET')).not.toBeInTheDocument();
  });

  it('sanitizes a delete error after confirming profile deletion', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { deleteProfile: jest.Mock };
    };

    accessControlApi.deleteProfile.mockRejectedValue(new Error('FK_access_profile_users'));

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    fireEvent.click(
      (await screen.findAllByRole('button', { name: 'Eliminar perfil Perfil Organización' }))[0]!,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar perfil' }));

    expect(
      await screen.findByText('No pudimos eliminar el perfil. Intenta nuevamente.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('FK_access_profile_users')).not.toBeInTheDocument();
  });

  it('sanitizes a 403 while loading the authentication policy', async () => {
    const { ApiError, tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
      ApiError: new (status: number, message: string) => Error;
      tenantSelfApi: { getSettings: jest.Mock };
    };

    tenantSelfApi.getSettings.mockRejectedValue(new ApiError(403, 'policy forbidden'));

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    expect(
      await screen.findByText(
        'Necesitas acceso para cambiar la política de autenticación. Solicítalo a una persona administradora.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('policy forbidden')).not.toBeInTheDocument();
  });

  it('sanitizes a save error when updating the authentication policy', async () => {
    const { tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
      tenantSelfApi: { updateSettings: jest.Mock };
    };

    tenantSelfApi.updateSettings.mockRejectedValue(new Error('redis timeout'));

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    fireEvent.click(await screen.findByLabelText('Activar verificación en dos pasos obligatoria'));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar política' }));

    expect(
      await screen.findByText(
        'No fue posible guardar la política de verificación en dos pasos. Intenta de nuevo.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('redis timeout')).not.toBeInTheDocument();
  });

  it('keeps draft identity fields on the page and can cancel the draft', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    renderAsAdmin();

    const peek = await openCreationPeek();
    fireEvent.click(peek.getByRole('button', { name: 'Ver lo que permite Técnico de campo' }));
    fireEvent.click(peek.getByRole('button', { name: 'Usar este perfil' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByLabelText('Nombre')).toHaveValue('Basado en Técnico de campo');
    expect(screen.getByLabelText('Tipo de usuario (opcional)')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Editar datos del nuevo perfil' }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar nuevo perfil' }));

    await waitFor(() => {
      expect(screen.queryByText('Nuevo perfil en preparación')).not.toBeInTheDocument();
    });
    expect(screen.queryByLabelText('Nombre')).not.toBeInTheDocument();
  });

  it('updates an existing custom profile from the edit dialog', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { updateProfile: jest.Mock };
    };

    accessControlApi.updateProfile.mockResolvedValue({
      ...profiles[2],
      name: 'Perfil NOC lectura actualizado',
    });

    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    fireEvent.click(
      (await screen.findAllByRole('button', { name: 'Editar perfil Perfil NOC lectura' }))[0]!,
    );

    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Nombre'), {
      target: { value: 'Perfil NOC lectura actualizado' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(accessControlApi.updateProfile).toHaveBeenCalledWith(
        'profile-1',
        expect.objectContaining({
          name: 'Perfil NOC lectura actualizado',
          isActive: true,
        }),
      );
    });
    expect(await screen.findByText('Perfil actualizado correctamente.')).toBeInTheDocument();
  });

  it('clears and restores selected profile accesses', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    fireEvent.click(
      (
        await screen.findAllByRole('button', { name: 'Gestionar accesos de Perfil Organización' })
      )[0]!,
    );

    const sitesAccess = await screen.findByLabelText('Ver sedes de la organización');
    expect(sitesAccess).toBeChecked();

    for (const name of ['Limpiar accesos', 'Restablecer cambios', 'Guardar cambios']) {
      expect(screen.getByRole('button', { name })).toHaveClass('h-11');
    }
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar accesos' }));
    expect(sitesAccess).not.toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Restablecer cambios' }));
    expect(sitesAccess).toBeChecked();
  });

  it('moves between access sections with keyboard arrows', async () => {
    const user = userEvent.setup({ delay: null });
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    fireEvent.click(
      (
        await screen.findAllByRole('button', { name: 'Gestionar accesos de Perfil Organización' })
      )[0]!,
    );

    const sectionSelect = await screen.findByRole('combobox', { name: 'Sección de accesos' });
    expect(sectionSelect).toBeInTheDocument();
    await user.click(sectionSelect);
    await user.click(await screen.findByRole('option', { name: 'Configuración' }));
    expect(await screen.findByText('Ver centro de Configuración')).toBeInTheDocument();
    await user.click(sectionSelect);
    await user.click(await screen.findByRole('option', { name: 'Sedes y horarios' }));
    expect(await screen.findByText('Ver sedes de la organización')).toBeInTheDocument();
  });

  it('renders access section tabs as inset pills inside the track', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    fireEvent.click(
      (
        await screen.findAllByRole('button', { name: 'Gestionar accesos de Perfil Organización' })
      )[0]!,
    );

    const sectionSelect = await screen.findByRole('combobox', { name: 'Sección de accesos' });
    expect(sectionSelect).toBeInTheDocument();
  });

  it('scrolls permission sections to the left when overflow controls appear', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<AccessControlSettingsClient />);

    fireEvent.click(
      (
        await screen.findAllByRole('button', { name: 'Gestionar accesos de Perfil Organización' })
      )[0]!,
    );

    const sectionSelect = await screen.findByLabelText('Sección de accesos');
    expect(sectionSelect).toBeInTheDocument();
    expect(screen.queryByTestId('permission-modules-scroll')).not.toBeInTheDocument();
  });

  it('Usar este perfil en el footer del detalle deja el borrador sin POST', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { createProfile: jest.Mock };
    };

    renderAsAdmin();

    const peek = await openCreationPeek();
    fireEvent.click(peek.getByRole('button', { name: 'Ver lo que permite Técnico de campo' }));
    fireEvent.click(peek.getByRole('button', { name: 'Usar este perfil' }));

    expect(accessControlApi.createProfile).not.toHaveBeenCalled();
    expect(await screen.findByText('Nuevo perfil en preparación')).toBeInTheDocument();
  });

  it('CA-ACV2-01/03: 9 filas en el peek, orden canónico invariante al orden de la API', async () => {
    const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
      accessControlApi: { listProfiles: jest.Mock };
    };

    const buildSystemProfile = (
      id: string,
      baseRoleConstraint: UserRole,
      permissions: AccessPermissionKey[],
    ) => ({
      id,
      name: `Nombre DB ${baseRoleConstraint}`,
      description: `Perfil sugerido para ${baseRoleConstraint}.`,
      baseRoleConstraint,
      scopeSiteId: null,
      isSystem: true,
      isActive: true,
      permissions,
      createdAt: '2026-08-28T00:00:00.000Z',
      updatedAt: '2026-08-28T00:00:00.000Z',
    });

    const shuffledSystemProfiles: ReturnType<typeof buildSystemProfile>[] = [
      buildSystemProfile('sys-auditor', UserRole.AUDITOR, [AccessPermissionKey.SETTINGS_READ]),
      buildSystemProfile('sys-sales', UserRole.SALES, []),
      buildSystemProfile('sys-admin', UserRole.ADMIN, [AccessPermissionKey.SETTINGS_READ]),
      buildSystemProfile('sys-hr', UserRole.HR, []),
      buildSystemProfile('sys-noc', UserRole.NOC, [AccessPermissionKey.SETTINGS_READ]),
      buildSystemProfile('sys-contractor', UserRole.CONTRACTOR, []),
      buildSystemProfile('sys-accountant', UserRole.ACCOUNTANT, []),
      buildSystemProfile('sys-support', UserRole.SUPPORT, [AccessPermissionKey.SETTINGS_READ]),
      buildSystemProfile('sys-tech', UserRole.TECHNICIAN, []),
    ];

    accessControlApi.listProfiles.mockResolvedValue(shuffledSystemProfiles);

    renderAsAdmin();

    expect(
      await screen.findByText('Tus equipos ya usan los perfiles sugeridos'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Perfiles sugeridos' })).not.toBeInTheDocument();

    const peek = await openCreationPeek();
    expect(peek.getByText(ACCESS_SETTINGS_COPY.peekListIntro)).toBeInTheDocument();

    const previewButtons = peek.getAllByRole('button', { name: /Ver lo que permite / });
    expect(previewButtons).toHaveLength(9);
    const visibleOrder = previewButtons.map((button) =>
      button.getAttribute('aria-label')?.replace('Ver lo que permite ', ''),
    );
    expect(visibleOrder).toEqual([...CANONICAL_SUGGESTED_NAMES]);
    expect(peek.getByRole('button', { name: 'Empezar desde cero' })).toBeInTheDocument();
  });

  it('selecciona perfiles con controles accesibles separados de las acciones', async () => {
    renderAsAdmin();

    const selectionButtons = await screen.findAllByRole('button', {
      name: 'Gestionar accesos de Perfil NOC lectura',
    });

    expect(selectionButtons).toHaveLength(2);
    for (const selectionButton of selectionButtons) {
      expect(selectionButton.tagName).toBe('BUTTON');
      expect(selectionButton).toHaveAttribute('aria-pressed', 'true');
      expect(selectionButton.querySelector('button, a, input, select, textarea')).toBeNull();
      expect(selectionButton.closest('[role="button"]')).toBeNull();
      // contrato 2026-12-08 §2.4: foco único `ring-focus`; el offset oscuro se conserva
      expect(selectionButton).toHaveClass(
        'focus-visible:ring-focus',
        'dark:focus-visible:ring-offset-dark-surface-2',
      );
    }
  });
  describe('ADR-120: finalidad, claves de gobierno y categoría opcional', () => {
    const PURPOSE = 'Atender las consultas de los clientes sobre su servicio.';
    const personalDataPermission = {
      id: 'perm-crm-read',
      tenantId: 'tenant-1',
      permissionKey: AccessPermissionKey.CRM_SUBSCRIBERS_READ,
      moduleKey: 'crm',
      action: 'read',
      description: 'Ver ficha de suscriptores',
      catalogVersion: AccessPermissionCatalogVersion.MOD00_ACCESS_V1,
      availability: AccessPermissionAvailability.ASSIGNABLE,
      personalData: true,
      purpose: 'Atender a los suscriptores.',
      isSystem: true,
      isActive: true,
    };

    type ApiMocks = {
      ApiError: new (status: number, message: string, code?: string) => Error;
      accessControlApi: {
        listPermissions: jest.Mock;
        listProfiles: jest.Mock;
        createProfile: jest.Mock;
        updateProfile: jest.Mock;
        replaceProfilePermissions: jest.Mock;
      };
    };

    function mockApi(): ApiMocks {
      const api = jest.requireMock('@/lib/api-client') as ApiMocks;
      api.accessControlApi.listPermissions.mockResolvedValue({
        ...permissionsCatalog,
        permissions: [...permissionsCatalog.permissions, personalDataPermission],
      });
      api.accessControlApi.updateProfile.mockReset();
      api.accessControlApi.updateProfile.mockResolvedValue(undefined);
      api.accessControlApi.replaceProfilePermissions.mockReset();
      return api;
    }

    async function startDraftWithPersonalData() {
      useAuthMock.mockReturnValue({
        user: { id: 'admin-1', role: UserRole.ADMIN },
        isLoading: false,
      });
      render(<AccessControlSettingsClient />);
      const peek = await openCreationPeek();
      fireEvent.click(peek.getByRole('button', { name: 'Empezar desde cero' }));
      fireEvent.change(await screen.findByLabelText('Nombre'), {
        target: { value: 'Atención al cliente' },
      });
      fireEvent.click(await screen.findByLabelText(/Ver ficha de suscriptores/));
    }

    it('RF-ACC-29: con accesos de datos personales la finalidad es obligatoria y no se guarda sin ella', async () => {
      const { accessControlApi } = mockApi();
      await startDraftWithPersonalData();

      const purposeField = screen.getByLabelText(/Finalidad del uso de datos personales/);
      expect(purposeField).toBeRequired();
      fireEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));

      expect(
        await screen.findByText(
          'Escribe la finalidad: este perfil incluye accesos con datos personales y hay que explicar para qué se usarán.',
        ),
      ).toBeInTheDocument();
      expect(purposeField).toHaveAttribute('aria-invalid', 'true');
      expect(accessControlApi.createProfile).not.toHaveBeenCalled();
    });

    it('RF-ACC-29: una finalidad demasiado corta se rechaza con el mensaje del contrato', async () => {
      const { accessControlApi } = mockApi();
      await startDraftWithPersonalData();

      fireEvent.change(screen.getByLabelText(/Finalidad del uso de datos personales/), {
        target: { value: 'Atender' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));

      expect(
        await screen.findByText('La finalidad debe tener al menos 20 caracteres.'),
      ).toBeInTheDocument();
      expect(accessControlApi.createProfile).not.toHaveBeenCalled();
    });

    it('RF-ACC-22/29: crea el rol sin categoría, con la finalidad escrita y sin claves de gobierno', async () => {
      const { accessControlApi } = mockApi();
      accessControlApi.createProfile.mockResolvedValue({
        ...profiles[2],
        id: 'profile-new',
        name: 'Atención al cliente',
      });
      await startDraftWithPersonalData();

      fireEvent.change(screen.getByLabelText(/Finalidad del uso de datos personales/), {
        target: { value: PURPOSE },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));

      await waitFor(() => {
        expect(accessControlApi.createProfile).toHaveBeenCalledWith({
          name: 'Atención al cliente',
          description: null,
          baseRoleConstraint: null,
          purpose: PURPOSE,
          permissionKeys: [AccessPermissionKey.CRM_SUBSCRIBERS_READ],
        });
      });
    });

    it('sin accesos de datos personales la finalidad es opcional', async () => {
      const { accessControlApi } = mockApi();
      accessControlApi.createProfile.mockResolvedValue({ ...profiles[2], id: 'profile-new' });
      useAuthMock.mockReturnValue({
        user: { id: 'admin-1', role: UserRole.ADMIN },
        isLoading: false,
      });
      render(<AccessControlSettingsClient />);
      const peek = await openCreationPeek();
      fireEvent.click(peek.getByRole('button', { name: 'Empezar desde cero' }));
      fireEvent.change(await screen.findByLabelText('Nombre'), { target: { value: 'Solo sedes' } });

      expect(screen.getByLabelText(/Finalidad del uso de datos personales/)).not.toBeRequired();
      fireEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));

      await waitFor(() => expect(accessControlApi.createProfile).toHaveBeenCalled());
      expect(accessControlApi.createProfile.mock.calls[0]![0]).not.toHaveProperty('purpose');
    });

    it('ACCESS_PROFILE_PURPOSE_REQUIRED del API se ve en el campo de finalidad', async () => {
      const { ApiError, accessControlApi } = mockApi();
      accessControlApi.createProfile.mockRejectedValue(
        new ApiError(400, 'detalle interno', 'ACCESS_PROFILE_PURPOSE_REQUIRED'),
      );
      await startDraftWithPersonalData();

      fireEvent.change(screen.getByLabelText(/Finalidad del uso de datos personales/), {
        target: { value: PURPOSE },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));

      expect(
        await screen.findByText(
          'Escribe la finalidad: este perfil incluye accesos con datos personales y hay que explicar para qué se usarán.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText('detalle interno')).not.toBeInTheDocument();
      expect(screen.getByLabelText(/Finalidad del uso de datos personales/)).toHaveAttribute(
        'aria-invalid',
        'true',
      );
    });

    it('ACCESS_PERMISSION_ADMIN_ONLY del API se muestra en lenguaje claro', async () => {
      const { ApiError, accessControlApi } = mockApi();
      accessControlApi.replaceProfilePermissions.mockRejectedValue(
        new ApiError(400, 'users.manage no es asignable', 'ACCESS_PERMISSION_ADMIN_ONLY'),
      );
      useAuthMock.mockReturnValue({
        user: { id: 'admin-1', role: UserRole.ADMIN },
        isLoading: false,
      });
      render(<AccessControlSettingsClient />);

      fireEvent.click(
        (
          await screen.findAllByRole('button', { name: 'Gestionar accesos de Perfil Organización' })
        )[0]!,
      );
      fireEvent.click(await screen.findByRole('button', { name: 'Guardar cambios' }));

      expect(
        await screen.findByText(
          'Algunos accesos solo los tiene la categoría Administrador y no se pueden incluir en un perfil. Quítalos e intenta de nuevo.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText('users.manage no es asignable')).not.toBeInTheDocument();
    });

    it('ACCESS_PERMISSION_COMPANY_WIDE_ONLY del API se muestra en lenguaje claro', async () => {
      const { ApiError, accessControlApi } = mockApi();
      accessControlApi.replaceProfilePermissions.mockRejectedValue(
        new ApiError(400, 'wfm.dispatch.read es de empresa', 'ACCESS_PERMISSION_COMPANY_WIDE_ONLY'),
      );
      useAuthMock.mockReturnValue({
        user: { id: 'admin-1', role: UserRole.ADMIN },
        isLoading: false,
      });
      render(<AccessControlSettingsClient />);

      fireEvent.click(
        (
          await screen.findAllByRole('button', { name: 'Gestionar accesos de Perfil Organización' })
        )[0]!,
      );
      fireEvent.click(await screen.findByRole('button', { name: 'Guardar cambios' }));

      expect(
        await screen.findByText(
          'El acceso al despacho solo se concede a toda la empresa, no a una sede. Quítalo del perfil o quita la sede e intenta de nuevo.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText('wfm.dispatch.read es de empresa')).not.toBeInTheDocument();
    });

    it('RF-ACC-24: una clave de gobierno que traiga la plantilla no se envía al crear el rol', async () => {
      const { accessControlApi } = mockApi();
      accessControlApi.listProfiles.mockResolvedValue([
        {
          ...profiles[0],
          permissions: [
            AccessPermissionKey.SETTINGS_READ,
            AccessPermissionKey.ACCESS_PROFILES_MANAGE,
          ],
        },
        ...profiles.slice(1),
      ]);
      accessControlApi.createProfile.mockResolvedValue({ ...profiles[2], id: 'profile-new' });
      useAuthMock.mockReturnValue({
        user: { id: 'admin-1', role: UserRole.ADMIN },
        isLoading: false,
      });
      render(<AccessControlSettingsClient />);

      const peek = await openCreationPeek();
      fireEvent.click(
        peek.getByRole('button', { name: 'Ver lo que permite Administrador general' }),
      );
      fireEvent.click(peek.getByRole('button', { name: 'Usar este perfil' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Guardar perfil' }));

      await waitFor(() => expect(accessControlApi.createProfile).toHaveBeenCalled());
      expect(accessControlApi.createProfile.mock.calls[0]![0].permissionKeys).toEqual([
        AccessPermissionKey.SETTINGS_READ,
      ]);
    });

    it('una clave de gobierno con datos personales en la plantilla no exige finalidad porque no se envía', async () => {
      const { accessControlApi } = mockApi();
      accessControlApi.listPermissions.mockResolvedValue({
        ...permissionsCatalog,
        permissions: [
          ...permissionsCatalog.permissions,
          {
            ...personalDataPermission,
            id: 'perm-users-manage',
            permissionKey: AccessPermissionKey.USERS_MANAGE,
            description: 'Administrar usuarios',
            availability: AccessPermissionAvailability.ADMIN_ONLY,
          },
        ],
      });
      accessControlApi.listProfiles.mockResolvedValue([
        {
          ...profiles[0],
          permissions: [AccessPermissionKey.SETTINGS_READ, AccessPermissionKey.USERS_MANAGE],
        },
        ...profiles.slice(1),
      ]);
      accessControlApi.createProfile.mockResolvedValue({ ...profiles[2], id: 'profile-new' });
      useAuthMock.mockReturnValue({
        user: { id: 'admin-1', role: UserRole.ADMIN },
        isLoading: false,
      });
      render(<AccessControlSettingsClient />);

      const peek = await openCreationPeek();
      fireEvent.click(
        peek.getByRole('button', { name: 'Ver lo que permite Administrador general' }),
      );
      fireEvent.click(peek.getByRole('button', { name: 'Usar este perfil' }));

      expect(
        await screen.findByLabelText(/Finalidad del uso de datos personales/),
      ).not.toBeRequired();
      fireEvent.click(await screen.findByRole('button', { name: 'Guardar perfil' }));

      await waitFor(() => expect(accessControlApi.createProfile).toHaveBeenCalled());
      expect(accessControlApi.createProfile.mock.calls[0]![0].permissionKeys).toEqual([
        AccessPermissionKey.SETTINGS_READ,
      ]);
    });

    it('en un rol ya guardado, sumar datos personales pide la finalidad y la guarda antes de los accesos', async () => {
      const { accessControlApi } = mockApi();
      accessControlApi.replaceProfilePermissions.mockResolvedValue({
        ...profiles[3],
        purpose: PURPOSE,
        permissions: [
          AccessPermissionKey.ORGANIZATION_SITES_READ,
          AccessPermissionKey.CRM_SUBSCRIBERS_READ,
        ],
      });
      useAuthMock.mockReturnValue({
        user: { id: 'admin-1', role: UserRole.ADMIN },
        isLoading: false,
      });
      render(<AccessControlSettingsClient />);

      fireEvent.click(
        (
          await screen.findAllByRole('button', { name: 'Gestionar accesos de Perfil Organización' })
        )[0]!,
      );
      expect(screen.queryByLabelText(/Finalidad del uso de datos personales/)).toBeNull();

      const user = userEvent.setup({ delay: null });
      await user.click(await screen.findByRole('combobox', { name: 'Sección de accesos' }));
      await user.click(await screen.findByRole('option', { name: 'Suscriptores y oportunidades' }));
      fireEvent.click(await screen.findByLabelText(/Ver ficha de suscriptores/));
      const purposeField = await screen.findByLabelText(/Finalidad del uso de datos personales/);
      fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      expect(
        await screen.findByText(
          'Escribe la finalidad: este perfil incluye accesos con datos personales y hay que explicar para qué se usarán.',
        ),
      ).toBeInTheDocument();
      expect(accessControlApi.replaceProfilePermissions).not.toHaveBeenCalled();

      fireEvent.change(purposeField, { target: { value: PURPOSE } });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

      await waitFor(() => expect(accessControlApi.replaceProfilePermissions).toHaveBeenCalled());
      expect(accessControlApi.updateProfile).toHaveBeenCalledWith('profile-2', {
        purpose: PURPOSE,
        expected: { purpose: null },
      });
      expect(accessControlApi.updateProfile.mock.invocationCallOrder[0]).toBeLessThan(
        accessControlApi.replaceProfilePermissions.mock.invocationCallOrder[0]!,
      );
    });

    it('editar un rol solo envía lo que cambió: renombrar no reenvía la categoría ni la finalidad', async () => {
      const { accessControlApi } = mockApi();
      accessControlApi.updateProfile.mockResolvedValue({ ...profiles[2], name: 'Nuevo nombre' });
      useAuthMock.mockReturnValue({
        user: { id: 'admin-1', role: UserRole.ADMIN },
        isLoading: false,
      });
      render(<AccessControlSettingsClient />);

      fireEvent.click(
        (await screen.findAllByRole('button', { name: 'Editar perfil Perfil NOC lectura' }))[0]!,
      );
      const nameField = await screen.findByLabelText('Nombre');
      fireEvent.change(nameField, { target: { value: 'Nuevo nombre' } });
      fireEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Guardar cambios' }),
      );

      await waitFor(() => expect(accessControlApi.updateProfile).toHaveBeenCalled());
      expect(accessControlApi.updateProfile).toHaveBeenCalledWith('profile-1', {
        name: 'Nuevo nombre',
        description: 'Perfil de consulta',
        isActive: true,
        expected: { name: 'Perfil NOC lectura', description: 'Perfil de consulta', isActive: true },
      });
    });
  });

  describe('carga de perfiles', () => {
    async function settle() {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 150));
      });
    }

    it('should load profiles once on mount and not refetch without user action', async () => {
      const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
        accessControlApi: { listProfiles: jest.Mock };
      };

      renderAsAdmin();
      await screen.findByRole('heading', { name: 'Perfiles personalizados' });
      await settle();

      expect(accessControlApi.listProfiles).toHaveBeenCalledTimes(1);
    });

    it('should not keep refetching after creating a profile that changes the selection', async () => {
      const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
        accessControlApi: { listProfiles: jest.Mock };
      };
      accessControlApi.listProfiles.mockResolvedValueOnce(profiles).mockResolvedValue([
        ...profiles,
        {
          ...profiles[2],
          id: 'profile-3',
          name: 'Perfil soporte',
          baseRoleConstraint: UserRole.SUPPORT,
        },
      ]);
      accessControlApi.listProfiles.mockClear();

      renderAsAdmin();
      const peek = await openCreationPeek();
      fireEvent.click(peek.getByRole('button', { name: 'Empezar desde cero' }));
      fireEvent.change(await screen.findByLabelText('Nombre'), {
        target: { value: 'Perfil soporte' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));
      await screen.findByText('Perfil creado. Debes asignarlo en Usuarios');
      await settle();
      const callsAfterCreate = accessControlApi.listProfiles.mock.calls.length;
      await settle();

      expect(accessControlApi.listProfiles.mock.calls.length).toBe(callsAfterCreate);
      expect(callsAfterCreate).toBeLessThanOrEqual(3);
    });
  });

  it('CA-ACC-UX-10: los controles del borrador, la lista y el editor de accesos miden 44 px (lg)', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });
    render(<AccessControlSettingsClient />);

    // Enlaces de perfil (lista móvil y tabla), el selector de sección, la búsqueda y las casillas.
    const profileLinks = await screen.findAllByRole('button', {
      name: 'Gestionar accesos de Perfil Organización',
    });
    expect(profileLinks.length).toBeGreaterThanOrEqual(2);
    profileLinks.forEach((link) => expect(link).toHaveClass('min-h-11', 'min-w-11'));
    fireEvent.click(profileLinks[0]!);

    expect(await screen.findByRole('combobox', { name: 'Sección de accesos' })).toHaveClass('h-11');
    const search = await screen.findByLabelText('Buscar en todos los accesos');
    expect(search).toHaveClass('h-11');
    const checkboxes = document.querySelectorAll<HTMLInputElement>(
      'input[type="checkbox"][id^="access-permission-"]',
    );
    expect(checkboxes.length).toBeGreaterThan(0);
    checkboxes.forEach((box) => {
      expect(box.parentElement).toHaveClass('size-11');
      expect(box).toHaveClass('size-5');
    });

    fireEvent.change(search, { target: { value: 'factura' } });
    expect(await screen.findByRole('button', { name: 'Limpiar búsqueda' })).toHaveClass(
      'min-h-11',
      'min-w-11',
    );
  });

  it('CA-ACC-UX-10: los campos del perfil nuevo miden 44 px (lg)', async () => {
    renderAsAdmin();

    const peek = await openCreationPeek();
    fireEvent.click(peek.getByRole('button', { name: 'Empezar desde cero' }));

    expect(await screen.findByLabelText('Nombre')).toHaveClass('h-11');
    expect(screen.getByLabelText('Descripción')).toHaveClass('h-11');
    expect(screen.getByRole('combobox', { name: /Tipo de usuario/ })).toHaveClass('h-11');
  });

  it('CA-ACC-UX-10: «Reintentar» del aviso de error mide 44 px (lg)', async () => {
    const { ApiError, accessControlApi } = jest.requireMock('@/lib/api-client') as {
      ApiError: new (status: number, message: string) => Error;
      accessControlApi: { listProfiles: jest.Mock };
    };
    accessControlApi.listProfiles.mockRejectedValue(new ApiError(500, 'falla'));
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });
    render(<AccessControlSettingsClient />);

    expect(await screen.findByRole('button', { name: 'Reintentar' })).toHaveClass(
      'min-h-11',
      'min-w-11',
    );
  });

  it('con un perfil nuevo sin crear pide confirmación antes de salir', async () => {
    renderAsAdmin();
    const peek = await openCreationPeek();
    expect(tryToLeave()).not.toBeInTheDocument();

    fireEvent.click(peek.getByRole('button', { name: 'Empezar desde cero' }));

    expect(tryToLeave()).toBeInTheDocument();
  });

  it('con accesos marcados sin guardar pide confirmación antes de salir', async () => {
    renderAsAdmin();
    fireEvent.click(
      (
        await screen.findAllByRole('button', { name: 'Gestionar accesos de Perfil Organización' })
      )[0]!,
    );
    const toolbar = await screen.findByRole('toolbar', { name: 'Acciones de accesos' });
    expect(tryToLeave()).not.toBeInTheDocument();

    fireEvent.click(within(toolbar).getByRole('button', { name: /Limpiar/ }));

    expect(tryToLeave()).toBeInTheDocument();
  });

  describe('acción «Cambiar accesos»', () => {
    it('abre el perfil y lleva el foco al título del panel, desde la tabla y la lista móvil', async () => {
      renderAsAdmin();
      const actions = await screen.findAllByRole('button', {
        name: 'Cambiar accesos de Perfil Organización',
      });
      expect(actions).toHaveLength(2);

      for (const action of actions) {
        expect(action).toHaveTextContent('Cambiar accesos');
        expect(action).toHaveClass('min-h-11');
        fireEvent.click(
          screen.getAllByRole('button', { name: 'Gestionar accesos de Perfil NOC lectura' })[0]!,
        );
        expect(await screen.findByLabelText('Ver centro de Configuración')).toBeChecked();

        fireEvent.click(action);

        await waitFor(() =>
          expect(screen.getByRole('heading', { name: 'Accesos del perfil' })).toHaveFocus(),
        );
        expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalled();
        expect(screen.getByLabelText('Ver sedes de la organización')).toBeChecked();
      }
    });

    it('sin permiso de escritura dice «Ver accesos»', async () => {
      grantPermissions(
        AccessPermissionKey.ACCESS_PERMISSIONS_READ,
        AccessPermissionKey.ACCESS_PROFILES_READ,
      );
      renderAsAdmin();

      const action = (
        await screen.findAllByRole('button', { name: 'Ver accesos de Perfil Organización' })
      )[0]!;
      expect(action).toHaveTextContent('Ver accesos');
      expect(screen.queryByRole('button', { name: /^Cambiar accesos/ })).not.toBeInTheDocument();
      fireEvent.click(action);
      expect(await screen.findByLabelText('Ver sedes de la organización')).toBeDisabled();
    });

    it.each(['Cambiar accesos', 'Gestionar accesos'])(
      '«%s» del perfil abierto conserva lo marcado sin guardar y el aviso de salida',
      async (action) => {
        renderAsAdmin();
        const access = await screen.findByLabelText('Ver centro de Configuración');
        fireEvent.click(access);
        expect(access).not.toBeChecked();

        fireEvent.click(
          screen.getAllByRole('button', { name: `${action} de Perfil NOC lectura` })[0]!,
        );

        expect(access).not.toBeChecked();
        expect(tryToLeave()).toBeInTheDocument();
      },
    );

    it('«Editar perfil» dice cómo se cambian los accesos', async () => {
      renderAsAdmin();
      fireEvent.click(
        (await screen.findAllByRole('button', { name: 'Editar perfil Perfil NOC lectura' }))[0]!,
      );
      expect(await screen.findByRole('dialog')).toHaveAccessibleDescription(/«Cambiar accesos»/);
    });
  });

  describe('abrir otro perfil con cambios sin guardar', () => {
    const OTHER = 'Perfil Organización';
    const ask = `¿Abrir «${OTHER}» sin guardar?`;
    const panelTitle = () => screen.getByRole('heading', { name: 'Accesos del perfil' });
    const trigger = (verb: string) =>
      screen.getAllByRole('button', { name: `${verb} de ${OTHER}` })[0]!;

    async function markAccess() {
      renderAsAdmin();
      fireEvent.click(await screen.findByLabelText('Ver centro de Configuración'));
    }
    async function writePurpose() {
      const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
        accessControlApi: { listPermissions: jest.Mock };
      };
      accessControlApi.listPermissions.mockResolvedValue({
        ...permissionsCatalog,
        permissions: permissionsCatalog.permissions.map((entry) => ({
          ...entry,
          personalData: entry.permissionKey === AccessPermissionKey.SETTINGS_READ,
        })),
      });
      renderAsAdmin();
      fireEvent.change(await screen.findByLabelText(/Finalidad del uso de datos personales/), {
        target: { value: 'Atender consultas de los clientes.' },
      });
    }
    async function startDraft() {
      renderAsAdmin();
      const peek = await openCreationPeek();
      fireEvent.click(peek.getByRole('button', { name: 'Empezar desde cero' }));
      fireEvent.change(await screen.findByLabelText('Nombre'), { target: { value: 'A medias' } });
    }

    it.each([
      ['accesos marcados', markAccess, 'Gestionar accesos'],
      ['accesos marcados', markAccess, 'Cambiar accesos'],
      ['la finalidad escrita', writePurpose, 'Cambiar accesos'],
      ['un perfil nuevo', startDraft, 'Cambiar accesos'],
    ])('con %s, «Abrir sin guardar» abre el otro (%#)', async (_case, change, verb) => {
      await change();
      fireEvent.click(trigger(verb));
      const dialog = within(await screen.findByRole('alertdialog', { name: ask }));
      fireEvent.click(dialog.getByRole('button', { name: 'Abrir sin guardar' }));

      expect(await screen.findByLabelText('Ver sedes de la organización')).toBeChecked();
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(screen.queryByText('Nuevo perfil en preparación')).not.toBeInTheDocument();
      expect(tryToLeave()).not.toBeInTheDocument();
      const target = verb === 'Cambiar accesos' ? panelTitle() : trigger(verb);
      await waitFor(() => expect(target).toHaveFocus());
    });

    it.each([
      [
        'accesos marcados',
        markAccess,
        () => expect(screen.getByLabelText('Ver centro de Configuración')).not.toBeChecked(),
      ],
      [
        'la finalidad escrita',
        writePurpose,
        () =>
          expect(screen.getByLabelText(/Finalidad del uso de datos personales/)).toHaveValue(
            'Atender consultas de los clientes.',
          ),
      ],
      [
        'un perfil nuevo',
        startDraft,
        () => expect(screen.getByLabelText('Nombre')).toHaveValue('A medias'),
      ],
    ])(
      'con %s, «Seguir editando» deja todo y el foco como estaban',
      async (_case, change, kept) => {
        await change();
        const origin = trigger('Cambiar accesos');
        fireEvent.click(origin);
        const dialog = within(await screen.findByRole('alertdialog', { name: ask }));
        fireEvent.click(dialog.getByRole('button', { name: 'Seguir editando' }));

        await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
        kept();
        expect(trigger('Gestionar accesos')).toHaveAttribute('aria-pressed', 'false');
        // Un cuadro después sigue ahí: cancelar no lleva al panel.
        await act(
          () => new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve())),
        );
        expect(origin).toHaveFocus();
      },
    );

    it('sin cambios, o solo con la política sin guardar, abre sin preguntar y conserva la política', async () => {
      renderAsAdmin();
      const policy = await screen.findByLabelText('Activar verificación en dos pasos obligatoria');
      await waitFor(() => expect(policy).toBeEnabled());
      fireEvent.click(trigger('Cambiar accesos'));
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(await screen.findByLabelText('Ver sedes de la organización')).toBeChecked();

      fireEvent.click(policy);
      fireEvent.click(
        screen.getAllByRole('button', { name: 'Cambiar accesos de Perfil NOC lectura' })[0]!,
      );

      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(await screen.findByLabelText('Ver centro de Configuración')).toBeChecked();
      expect(policy).toBeChecked();
      expect(tryToLeave()).toBeInTheDocument();
    });
  });

  describe('búsqueda en todos los accesos', () => {
    async function search(value: string) {
      fireEvent.change(await screen.findByLabelText('Buscar en todos los accesos'), {
        target: { value },
      });
      return within(screen.getByRole('group', { name: 'Resultados de la búsqueda' }));
    }

    it('encuentra en otra sección sin tildes ni mayúsculas, bajo el nombre de su sección', async () => {
      renderAsAdmin();
      const results = await search('ORDENES');

      expect(results.getByRole('heading', { name: 'Operaciones de campo' })).toBeInTheDocument();
      expect(results.getByLabelText('Ejecutar órdenes de trabajo asignadas')).toBeInTheDocument();
      expect(results.queryByLabelText('Ver centro de Configuración')).not.toBeInTheDocument();
      // 3 asignables: la clave solo de administrador no se ofrece ni se cuenta.
      expect(results.getByText('1 de 3 accesos visibles')).toBeInTheDocument();
    });

    it('agrupa coincidencias de varias secciones y encuentra por nombre de sección', async () => {
      renderAsAdmin();
      let results = await search('ver');
      expect(results.getAllByRole('heading').map((heading) => heading.textContent)).toEqual([
        'Configuración',
        'Sedes y horarios',
      ]);

      results = await search('horarios');
      expect(results.getByLabelText('Ver sedes de la organización')).toBeInTheDocument();
      expect(results.getAllByRole('checkbox')).toHaveLength(1);
    });

    it('no encuentra claves solo de administrador y el vacío habla de todas las secciones', async () => {
      renderAsAdmin();
      const results = await search('administrar perfiles');

      expect(results.getByText('No encontramos accesos con esa búsqueda')).toBeInTheDocument();
      expect(results.getByText(ACCESS_SETTINGS_COPY.searchEmptyDescription)).toBeInTheDocument();
      expect(results.getByText('0 de 3 accesos visibles')).toBeInTheDocument();
    });

    it('marca desde los resultados, guarda y al limpiar vuelve a la sección elegida', async () => {
      const { accessControlApi } = jest.requireMock('@/lib/api-client') as {
        accessControlApi: { replaceProfilePermissions: jest.Mock };
      };
      const permissionKeys = [
        AccessPermissionKey.SETTINGS_READ,
        AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE,
      ];
      // `wfm` va antes en el orden de secciones: con un acceso en cada una, sería la preferida.
      accessControlApi.replaceProfilePermissions.mockResolvedValue({
        ...profiles[2],
        permissions: permissionKeys,
      });
      renderAsAdmin();
      const results = await search('ordenes');
      fireEvent.click(results.getByLabelText('Ejecutar órdenes de trabajo asignadas'));
      fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

      expect(
        await screen.findByText('Accesos del perfil actualizados correctamente.'),
      ).toBeInTheDocument();
      expect(accessControlApi.replaceProfilePermissions).toHaveBeenCalledWith('profile-1', {
        permissionKeys,
        expectedPermissionKeys: [AccessPermissionKey.SETTINGS_READ],
      });
      const input = screen.getByLabelText('Buscar en todos los accesos');
      expect(input).toHaveValue('ordenes');
      expect(results.getByLabelText('Ejecutar órdenes de trabajo asignadas')).toBeChecked();

      fireEvent.change(input, { target: { value: '' } });

      expect(screen.getByRole('group', { name: 'Configuración' })).toBeInTheDocument();
      expect(screen.getByLabelText('Ver centro de Configuración')).toBeChecked();
      expect(screen.getByText('1 de 1 acceso visible')).toBeInTheDocument();
    });

    it('sin permiso de escritura los resultados no se pueden marcar', async () => {
      grantPermissions(
        AccessPermissionKey.ACCESS_PERMISSIONS_READ,
        AccessPermissionKey.ACCESS_PROFILES_READ,
      );
      renderAsAdmin();
      const results = await search('ordenes');
      expect(results.getByLabelText('Ejecutar órdenes de trabajo asignadas')).toBeDisabled();
    });
  });

  it('con la política cambiada pide confirmación antes de salir', async () => {
    renderAsAdmin();
    const toggle = await screen.findByLabelText('Activar verificación en dos pasos obligatoria');
    expect(document.getElementById('politicas-de-autenticacion')).toContainElement(toggle);
    expect(tryToLeave()).not.toBeInTheDocument();

    fireEvent.click(toggle);

    expect(tryToLeave()).toBeInTheDocument();
  });
});

describe('AccessControlSettingsClient, edición simultánea de permisos', () => {
  const { accessControlApi, tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
    accessControlApi: {
      listPermissions: jest.Mock;
      listProfiles: jest.Mock;
      updateProfile: jest.Mock;
      replaceProfilePermissions: jest.Mock;
    };
    tenantSelfApi: { getSettings: jest.Mock };
  };
  const title = 'Otra persona cambió los accesos del perfil mientras los editabas';
  const conflict = () =>
    Object.assign(new Error('conflicto'), { status: 409, code: 'SECTION_CHANGED' });
  const withKeys = (keys: AccessPermissionKey[]) =>
    profiles.map((p) => (p.id === 'profile-1' ? { ...p, permissions: keys } : p));

  async function openOrganizationSection() {
    const select = await screen.findByRole('combobox', { name: 'Sección de accesos' });
    fireEvent.click(select);
    fireEvent.click(await screen.findByRole('option', { name: 'Sedes y horarios' }));
    return select;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });
    grantPermissions(...Object.values(AccessPermissionKey));
    accessControlApi.listPermissions.mockResolvedValue(permissionsCatalog);
    tenantSelfApi.getSettings.mockResolvedValue(tenantSettings);
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: jest.fn(),
    });
  });

  it('conserva lo marcado sobre el conjunto vigente y guarda con las claves nuevas', async () => {
    // Otra persona quitó «Ver centro de Configuración» y agregó la ejecución de órdenes.
    const latest = withKeys([AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE]);
    accessControlApi.listProfiles.mockResolvedValueOnce(profiles).mockResolvedValueOnce(latest);
    accessControlApi.replaceProfilePermissions
      .mockRejectedValueOnce(conflict())
      .mockResolvedValueOnce(latest[2]);
    render(<AccessControlSettingsClient />);
    const section = await openOrganizationSection();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ver sedes de la organización' }));
    const save = screen.getByRole('button', { name: ACCESS_SETTINGS_COPY.saveChangesAction });
    fireEvent.click(save);

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(
      accessControlApi.replaceProfilePermissions.mock.calls[0][1].expectedPermissionKeys,
    ).toEqual([AccessPermissionKey.SETTINGS_READ]);
    expect(screen.getByRole('checkbox', { name: 'Ver sedes de la organización' })).toBeChecked();
    expect(save).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Cargar la versión actual' }));
    await waitFor(() => expect(screen.queryByText(title)).not.toBeInTheDocument());
    expect(section).toHaveTextContent('Sedes y horarios');

    fireEvent.click(save);
    await waitFor(() =>
      expect(accessControlApi.replaceProfilePermissions).toHaveBeenCalledTimes(2),
    );
    const sent = accessControlApi.replaceProfilePermissions.mock.calls[1][1];
    expect(sent.expectedPermissionKeys).toEqual([AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE]);
    expect([...sent.permissionKeys].sort()).toEqual(
      [
        AccessPermissionKey.ORGANIZATION_SITES_READ,
        AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE,
      ].sort(),
    );
  });

  it('si el perfil ya no existe al releer, lo dice sin perder lo marcado', async () => {
    accessControlApi.listProfiles
      .mockResolvedValueOnce(profiles)
      .mockResolvedValueOnce(profiles.filter((p) => p.id !== 'profile-1'));
    accessControlApi.replaceProfilePermissions.mockRejectedValueOnce(conflict());
    render(<AccessControlSettingsClient />);
    await openOrganizationSection();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ver sedes de la organización' }));
    fireEvent.click(screen.getByRole('button', { name: ACCESS_SETTINGS_COPY.saveChangesAction }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cargar la versión actual' }));

    expect(await screen.findByText(/El perfil ya no existe\./)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Ver sedes de la organización' })).toBeChecked();
  });

  it('si cambió de perfil antes del 409, no bloquea el que tiene abierto', async () => {
    let reject!: (reason: unknown) => void;
    accessControlApi.listProfiles.mockResolvedValue(profiles);
    accessControlApi.replaceProfilePermissions.mockReturnValueOnce(
      new Promise((_resolve, rej) => {
        reject = rej;
      }),
    );
    render(<AccessControlSettingsClient />);
    await openOrganizationSection();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ver sedes de la organización' }));
    fireEvent.click(screen.getByRole('button', { name: ACCESS_SETTINGS_COPY.saveChangesAction }));
    await waitFor(() => expect(accessControlApi.replaceProfilePermissions).toHaveBeenCalled());
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Gestionar accesos de Perfil Organización' })[0]!,
    );
    // El guardado sigue en curso: lo marcado aún no está guardado y se confirma.
    fireEvent.click(screen.getByRole('button', { name: 'Abrir sin guardar' }));
    await act(async () => reject(conflict()));

    expect(
      await screen.findByText(/Otra persona cambió los accesos del perfil «Perfil NOC lectura»/),
    ).toBeInTheDocument();
    expect(screen.queryByText(title)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Cargar la versión actual' }),
    ).not.toBeInTheDocument();
  });
});

describe('AccessControlSettingsClient, edición simultánea de los datos de un perfil', () => {
  const { accessControlApi, tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
    accessControlApi: {
      listPermissions: jest.Mock;
      listProfiles: jest.Mock;
      updateProfile: jest.Mock;
      replaceProfilePermissions: jest.Mock;
      deleteProfile: jest.Mock;
    };
    tenantSelfApi: { getSettings: jest.Mock };
  };
  const title = 'Otra persona cambió los datos del perfil mientras los editabas';
  const conflict = () =>
    Object.assign(new Error('conflicto'), { status: 409, code: 'SECTION_CHANGED' });
  const withData = (data: Partial<(typeof profiles)[number]> & { purpose?: string }) =>
    profiles.map((p) => (p.id === 'profile-1' ? { ...p, ...data } : p));
  const loadedValues = {
    name: 'Perfil NOC lectura',
    description: 'Perfil de consulta',
    isActive: true,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
      isLoading: false,
    });
    grantPermissions(...Object.values(AccessPermissionKey));
    accessControlApi.listPermissions.mockResolvedValue(permissionsCatalog);
    accessControlApi.listProfiles.mockResolvedValue(profiles);
    tenantSelfApi.getSettings.mockResolvedValue(tenantSettings);
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: jest.fn(),
    });
  });

  async function openDialog(profileName = 'Perfil NOC lectura') {
    fireEvent.click(
      (await screen.findAllByRole('button', { name: `Editar perfil ${profileName}` }))[0]!,
    );
    return within(await screen.findByRole('dialog'));
  }

  const submit = (dialog: ReturnType<typeof within>) =>
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar cambios' }));

  async function renameAndSave() {
    const dialog = await openDialog();
    fireEvent.change(dialog.getByLabelText('Nombre'), { target: { value: 'Nombre propio' } });
    submit(dialog);
    return dialog;
  }

  function deferred() {
    let resolve!: (value: unknown) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  it('avisa dentro del diálogo, mezcla por campo y guarda con lo vigente como esperado', async () => {
    const latest = withData({ description: 'Descripción ajena' });
    accessControlApi.listProfiles.mockResolvedValueOnce(profiles).mockResolvedValue(latest);
    accessControlApi.updateProfile
      .mockRejectedValueOnce(conflict())
      .mockResolvedValueOnce(latest[2]);
    render(<AccessControlSettingsClient />);
    const dialog = await renameAndSave();

    expect(await dialog.findByText(title)).toBeInTheDocument();
    expect(accessControlApi.updateProfile.mock.calls[0][1].expected).toEqual(loadedValues);
    expect(dialog.getByLabelText('Nombre')).toHaveValue('Nombre propio');
    const save = dialog.getByRole('button', { name: 'Guardar cambios' });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription('Carga la versión actual antes de guardar.');

    fireEvent.click(dialog.getByRole('button', { name: 'Cargar la versión actual' }));
    await waitFor(() => expect(dialog.queryByText(title)).not.toBeInTheDocument());
    expect(dialog.getByLabelText('Nombre')).toHaveValue('Nombre propio');
    expect(dialog.getByLabelText('Descripción')).toHaveValue('Descripción ajena');

    submit(dialog);
    await waitFor(() => expect(accessControlApi.updateProfile).toHaveBeenCalledTimes(2));
    expect(accessControlApi.updateProfile.mock.calls[1][1]).toEqual({
      name: 'Nombre propio',
      description: 'Descripción ajena',
      isActive: true,
      expected: { ...loadedValues, description: 'Descripción ajena' },
    });
  });

  it('la base es lo cargado al abrir, aunque la lista cambie con el diálogo abierto', async () => {
    const panelSave = deferred();
    accessControlApi.replaceProfilePermissions.mockReturnValueOnce(panelSave.promise);
    accessControlApi.updateProfile.mockResolvedValue(profiles[2]);
    render(<AccessControlSettingsClient />);
    fireEvent.click(
      await screen.findByRole('button', { name: ACCESS_SETTINGS_COPY.saveChangesAction }),
    );
    const dialog = await openDialog();
    // La lista se refresca con un cambio ajeno.
    await act(async () =>
      panelSave.resolve(withData({ name: 'Nombre ajeno', purpose: 'Finalidad ajena' })[2]),
    );
    submit(dialog);

    await waitFor(() => expect(accessControlApi.updateProfile).toHaveBeenCalled());
    expect(accessControlApi.updateProfile.mock.calls[0][1]).toEqual({
      ...loadedValues,
      expected: loadedValues,
    });
  });

  it('si el diálogo se cierra antes del 409, avisa en la pantalla', async () => {
    const save = deferred();
    accessControlApi.updateProfile.mockReturnValueOnce(save.promise);
    render(<AccessControlSettingsClient />);
    const dialog = await renameAndSave();
    await waitFor(() => expect(accessControlApi.updateProfile).toHaveBeenCalled());
    fireEvent.click(dialog.getByRole('button', { name: 'Cancelar' }));
    await act(async () => save.reject(conflict()));

    expect(
      await screen.findByText(/Otra persona cambió los datos del perfil «Perfil NOC lectura»/),
    ).toBeInTheDocument();
    expect((await openDialog()).queryByText(title)).not.toBeInTheDocument();
  });

  it.each([
    ['el 409 no bloquea', true],
    ['el guardado correcto no cierra', false],
  ])('con otro perfil abierto antes de la respuesta, %s su diálogo', async (_case, fails) => {
    const save = deferred();
    accessControlApi.updateProfile.mockReturnValueOnce(save.promise);
    render(<AccessControlSettingsClient />);
    const first = await renameAndSave();
    await waitFor(() => expect(accessControlApi.updateProfile).toHaveBeenCalled());
    fireEvent.click(first.getByRole('button', { name: 'Cancelar' }));
    const other = await openDialog('Perfil Organización');
    await act(async () => (fails ? save.reject(conflict()) : save.resolve(profiles[2])));

    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByLabelText('Nombre')).toHaveValue('Perfil Organización');
    expect(dialog.queryByText(title)).not.toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Guardar cambios' })).toBeInTheDocument();
    expect(other).toBeDefined();
  });

  it('si el perfil ya no existe al releer, lo dice sin perder lo escrito', async () => {
    accessControlApi.listProfiles
      .mockResolvedValueOnce(profiles)
      .mockResolvedValue(profiles.filter((p) => p.id !== 'profile-1'));
    accessControlApi.updateProfile.mockRejectedValueOnce(conflict());
    render(<AccessControlSettingsClient />);
    const dialog = await renameAndSave();
    fireEvent.click(await dialog.findByRole('button', { name: 'Cargar la versión actual' }));

    expect(await dialog.findByText(/El perfil ya no existe\./)).toBeInTheDocument();
    expect(dialog.getByLabelText('Nombre')).toHaveValue('Nombre propio');
  });

  it('si el perfil se eliminó antes de guardar, cierra el diálogo y lo dice en la pantalla', async () => {
    accessControlApi.listProfiles
      .mockResolvedValueOnce(profiles)
      .mockResolvedValue(profiles.filter((p) => p.id !== 'profile-1'));
    accessControlApi.updateProfile.mockRejectedValueOnce(
      Object.assign(new Error('no existe'), { status: 404 }),
    );
    render(<AccessControlSettingsClient />);
    await renameAndSave();

    expect(
      await screen.findByText('El perfil «Perfil NOC lectura» ya no existe. No guardamos nada.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  const PURPOSE = 'Atender las consultas de los clientes sobre su servicio.';
  const FOREIGN_PURPOSE = 'Revisar la red de los clientes cuando reportan una falla.';

  /** Perfil con finalidad ya guardada y un acceso que la pide, para que el panel la muestre. */
  async function editPurposeInPanel() {
    render(<AccessControlSettingsClient />);
    fireEvent.click(await screen.findByRole('combobox', { name: 'Sección de accesos' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Sedes y horarios' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ver sedes de la organización' }));
    const field = await screen.findByLabelText(/Finalidad del uso de datos personales/);
    fireEvent.change(field, { target: { value: PURPOSE } });
    const save = screen.getByRole('button', { name: ACCESS_SETTINGS_COPY.saveChangesAction });
    fireEvent.click(save);
    return { field, save };
  }

  const personalCatalog = {
    ...permissionsCatalog,
    permissions: permissionsCatalog.permissions.map((entry) =>
      entry.permissionKey === AccessPermissionKey.ORGANIZATION_SITES_READ
        ? { ...entry, personalData: true }
        : entry,
    ),
  };

  it('finalidad del panel: un 409 en la primera petición no dice que se guardó', async () => {
    accessControlApi.listPermissions.mockResolvedValue(personalCatalog);
    const latest = withData({ purpose: FOREIGN_PURPOSE });
    accessControlApi.listProfiles.mockResolvedValueOnce(profiles).mockResolvedValue(latest);
    accessControlApi.updateProfile.mockRejectedValueOnce(conflict()).mockResolvedValue(latest[2]);
    accessControlApi.replaceProfilePermissions.mockResolvedValue(latest[2]);
    const { field, save } = await editPurposeInPanel();

    expect(await screen.findByText(/No guardamos nada\./)).toBeInTheDocument();
    expect(screen.queryByText(/Guardamos la finalidad/)).not.toBeInTheDocument();
    expect(accessControlApi.updateProfile.mock.calls[0][1]).toEqual({
      purpose: PURPOSE,
      expected: { purpose: null },
    });
    expect(accessControlApi.replaceProfilePermissions).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cargar la versión actual' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Cargar la versión actual' }),
      ).not.toBeInTheDocument(),
    );
    expect(field).toHaveValue(PURPOSE);
    expect(screen.getByRole('checkbox', { name: 'Ver sedes de la organización' })).toBeChecked();

    fireEvent.click(save);
    await waitFor(() => expect(accessControlApi.updateProfile).toHaveBeenCalledTimes(2));
    expect(accessControlApi.updateProfile.mock.calls[1][1]).toEqual({
      purpose: PURPOSE,
      expected: { purpose: FOREIGN_PURPOSE },
    });
  });

  it('finalidad del panel: ya guardada, el reintento no la vuelve a enviar', async () => {
    accessControlApi.listPermissions.mockResolvedValue(personalCatalog);
    accessControlApi.updateProfile.mockResolvedValue({ ...profiles[2], purpose: PURPOSE });
    accessControlApi.replaceProfilePermissions
      .mockRejectedValueOnce(new Error('red caída'))
      .mockResolvedValue({ ...profiles[2], purpose: PURPOSE });
    const { save } = await editPurposeInPanel();
    await waitFor(() => expect(save).toBeEnabled());

    fireEvent.click(save);
    await waitFor(() =>
      expect(accessControlApi.replaceProfilePermissions).toHaveBeenCalledTimes(2),
    );
    expect(accessControlApi.updateProfile).toHaveBeenCalledTimes(1);
  });

  const sites = () => screen.getByRole('checkbox', { name: 'Ver sedes de la organización' });
  const panelSaveButton = () =>
    screen.getByRole('button', { name: ACCESS_SETTINGS_COPY.saveChangesAction });
  const listWith = (changes: Record<string, Partial<(typeof profiles)[number]>>) =>
    profiles.map((p) => ({ ...p, ...changes[p.id] }));

  async function markSitesInPanel() {
    fireEvent.click(await screen.findByRole('combobox', { name: 'Sección de accesos' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Sedes y horarios' }));
    fireEvent.click(sites());
  }

  async function reloadInDialog(profileName: string) {
    const dialog = await openDialog(profileName);
    submit(dialog);
    fireEvent.click(await dialog.findByRole('button', { name: 'Cargar la versión actual' }));
    await waitFor(() => expect(dialog.queryByText(title)).not.toBeInTheDocument());
    fireEvent.click(dialog.getByRole('button', { name: 'Cancelar' }));
  }

  it('cargar la versión de un perfil no renueva la base de otro', async () => {
    accessControlApi.listProfiles
      .mockResolvedValueOnce(profiles)
      .mockResolvedValue(
        listWith({ 'profile-1': { permissions: [] }, 'profile-2': { description: 'Ajena' } }),
      );
    accessControlApi.updateProfile.mockRejectedValueOnce(conflict());
    accessControlApi.replaceProfilePermissions.mockResolvedValue(profiles[2]);
    render(<AccessControlSettingsClient />);
    await reloadInDialog('Perfil Organización');

    fireEvent.click(panelSaveButton());
    await waitFor(() => expect(accessControlApi.replaceProfilePermissions).toHaveBeenCalled());
    // Con la base anterior el API responde 409; con la nueva, la clave retirada volvería.
    expect(
      accessControlApi.replaceProfilePermissions.mock.calls[0][1].expectedPermissionKeys,
    ).toEqual([AccessPermissionKey.SETTINGS_READ]);
  });

  it('mezcla las claves contra las que tenía el panel, no contra las de abrir el diálogo', async () => {
    const panelSave = deferred();
    const both = [AccessPermissionKey.SETTINGS_READ, AccessPermissionKey.ORGANIZATION_SITES_READ];
    accessControlApi.replaceProfilePermissions
      .mockReturnValueOnce(panelSave.promise)
      .mockResolvedValue(profiles[2]);
    accessControlApi.updateProfile.mockRejectedValueOnce(conflict());
    render(<AccessControlSettingsClient />);
    await markSitesInPanel();
    fireEvent.click(panelSaveButton());
    const dialog = await openDialog();
    await act(async () => panelSave.resolve({ ...profiles[2], permissions: both }));
    submit(dialog);
    // Otra persona retiró después el acceso recién guardado.
    fireEvent.click(await dialog.findByRole('button', { name: 'Cargar la versión actual' }));
    await waitFor(() => expect(dialog.queryByText(title)).not.toBeInTheDocument());
    fireEvent.click(dialog.getByRole('button', { name: 'Cancelar' }));

    fireEvent.click(panelSaveButton());
    await waitFor(() =>
      expect(accessControlApi.replaceProfilePermissions).toHaveBeenCalledTimes(2),
    );
    expect(accessControlApi.replaceProfilePermissions.mock.calls[1][1]).toEqual({
      permissionKeys: [AccessPermissionKey.SETTINGS_READ],
      expectedPermissionKeys: [AccessPermissionKey.SETTINGS_READ],
    });
  });

  it('un panel en conflicto se resuelve igual después de cargar otro perfil en el diálogo', async () => {
    const latest = listWith({
      'profile-1': { permissions: [AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE] },
    });
    accessControlApi.listProfiles.mockResolvedValueOnce(profiles).mockResolvedValue(latest);
    accessControlApi.replaceProfilePermissions
      .mockRejectedValueOnce(conflict())
      .mockResolvedValue(latest[2]);
    accessControlApi.updateProfile.mockRejectedValueOnce(conflict());
    render(<AccessControlSettingsClient />);
    await markSitesInPanel();
    fireEvent.click(panelSaveButton());
    await screen.findByRole('button', { name: 'Cargar la versión actual' });
    await reloadInDialog('Perfil Organización');

    fireEvent.click(screen.getByRole('button', { name: 'Cargar la versión actual' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Cargar la versión actual' }),
      ).not.toBeInTheDocument(),
    );
    fireEvent.click(panelSaveButton());
    await waitFor(() =>
      expect(accessControlApi.replaceProfilePermissions).toHaveBeenCalledTimes(2),
    );
    expect(
      accessControlApi.replaceProfilePermissions.mock.calls[1][1].expectedPermissionKeys,
    ).toEqual([AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE]);
  });

  it('cargar la versión en el panel no renueva la base de los demás perfiles', async () => {
    accessControlApi.listProfiles
      .mockResolvedValueOnce(profiles)
      .mockResolvedValue(listWith({ 'profile-2': { name: 'Nombre ajeno' } }));
    accessControlApi.replaceProfilePermissions.mockRejectedValueOnce(conflict());
    accessControlApi.updateProfile.mockResolvedValue(profiles[3]);
    render(<AccessControlSettingsClient />);
    await markSitesInPanel();
    fireEvent.click(panelSaveButton());
    fireEvent.click(await screen.findByRole('button', { name: 'Cargar la versión actual' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Cargar la versión actual' }),
      ).not.toBeInTheDocument(),
    );

    submit(await openDialog('Perfil Organización'));
    await waitFor(() => expect(accessControlApi.updateProfile).toHaveBeenCalled());
    expect(accessControlApi.updateProfile.mock.calls[0][1].expected.name).toBe(
      'Perfil Organización',
    );
  });

  it('reabrir el mismo perfil con el guardado en curso conserva lo que se escribe', async () => {
    const save = deferred();
    accessControlApi.updateProfile.mockReturnValueOnce(save.promise);
    render(<AccessControlSettingsClient />);
    const first = await renameAndSave();
    await waitFor(() => expect(accessControlApi.updateProfile).toHaveBeenCalled());
    fireEvent.click(first.getByRole('button', { name: 'Cancelar' }));
    const reopened = await openDialog();
    fireEvent.change(reopened.getByLabelText('Nombre'), { target: { value: 'Escrito después' } });
    await act(async () => save.resolve(profiles[2]));

    expect(within(screen.getByRole('dialog')).getByLabelText('Nombre')).toHaveValue(
      'Escrito después',
    );
  });

  it.each([
    ['eliminado', () => Promise.reject(Object.assign(new Error('no'), { status: 404 }))],
    ['guardado', () => Promise.resolve({ ...profiles[3], name: 'Nombre propio' })],
  ])('otro perfil %s desde el diálogo conserva los accesos sin guardar', async (_case, patch) => {
    accessControlApi.updateProfile.mockImplementationOnce(patch);
    render(<AccessControlSettingsClient />);
    await markSitesInPanel();
    const dialog = await openDialog('Perfil Organización');
    fireEvent.change(dialog.getByLabelText('Nombre'), { target: { value: 'Nombre propio' } });
    submit(dialog);

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sites()).toBeChecked();
    expect(accessControlApi.listProfiles).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole('button', { name: 'Editar perfil Perfil Organización' }),
    ).not.toBeInTheDocument();
  });

  const OWN = 'Atender las consultas de los clientes sobre su servicio.';
  const FOREIGN = 'Revisar la red de los clientes cuando reportan una falla.';
  const purposeField = () => screen.getByLabelText(/Finalidad del uso de datos personales/);
  /** Ambos perfiles piden finalidad y «profile-2» ya tiene la suya. */
  const withPurposes = () => listWith({ 'profile-2': { purpose: FOREIGN } as object });

  async function typePurposeInPanel() {
    accessControlApi.listPermissions.mockResolvedValue(personalCatalog);
    render(<AccessControlSettingsClient />);
    await markSitesInPanel();
    fireEvent.change(purposeField(), { target: { value: OWN } });
  }

  it('cargar la versión no toma la finalidad de un diálogo abierto entretanto', async () => {
    const list = deferred();
    accessControlApi.listProfiles
      .mockResolvedValueOnce(withPurposes())
      .mockReturnValueOnce(list.promise);
    accessControlApi.replaceProfilePermissions.mockResolvedValue(profiles[2]);
    accessControlApi.updateProfile.mockRejectedValueOnce(conflict()).mockResolvedValue(profiles[2]);
    await typePurposeInPanel();
    fireEvent.click(panelSaveButton());
    fireEvent.click(await screen.findByRole('button', { name: 'Cargar la versión actual' }));
    const dialog = await openDialog('Perfil Organización');
    await act(async () =>
      list.resolve(
        withPurposes().map((p) => (p.id === 'profile-1' ? { ...p, purpose: 'Otra.' } : p)),
      ),
    );
    fireEvent.click(dialog.getByRole('button', { name: 'Cancelar' }));

    expect(purposeField()).not.toHaveValue(FOREIGN);
  });

  it('una respuesta tardía del diálogo no pisa la finalidad escrita en el panel', async () => {
    const save = deferred();
    accessControlApi.updateProfile.mockReturnValueOnce(save.promise);
    accessControlApi.listPermissions.mockResolvedValue(personalCatalog);
    render(<AccessControlSettingsClient />);
    await markSitesInPanel();
    const dialog = await renameAndSave();
    await waitFor(() => expect(accessControlApi.updateProfile).toHaveBeenCalled());
    fireEvent.click(dialog.getByRole('button', { name: 'Cancelar' }));
    fireEvent.change(purposeField(), { target: { value: OWN } });
    await act(async () => save.resolve({ ...profiles[2], purpose: 'Otra.' }));

    expect(purposeField()).toHaveValue(OWN);
  });

  it('abrir y cancelar un diálogo conserva la finalidad escrita en el panel', async () => {
    await typePurposeInPanel();
    const dialog = await openDialog('Perfil Organización');
    fireEvent.click(dialog.getByRole('button', { name: 'Cancelar' }));

    expect(purposeField()).toHaveValue(OWN);
  });

  it('lo que guarda el diálogo del mismo perfil sustituye a lo escrito en el panel', async () => {
    accessControlApi.updateProfile.mockResolvedValue({ ...profiles[2], purpose: FOREIGN });
    await typePurposeInPanel();
    const dialog = await openDialog();
    fireEvent.change(dialog.getByLabelText(/Finalidad del uso de datos personales/), {
      target: { value: FOREIGN },
    });
    submit(dialog);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(purposeField()).toHaveValue(FOREIGN);
  });

  async function deleteProfile(name: string) {
    fireEvent.click(
      (await screen.findAllByRole('button', { name: `Eliminar perfil ${name}` }))[0]!,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar perfil' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
  }

  const gone = () => Object.assign(new Error('no existe'), { status: 404 });

  it.each([
    ['eliminar', () => Promise.resolve(), 'Perfil eliminado correctamente.'],
    [
      'eliminar uno que otra persona ya eliminó',
      () => Promise.reject(gone()),
      'El perfil «Perfil Organización» ya no existe. Lo quitamos de la lista.',
    ],
  ])('%s conserva los accesos y la finalidad sin guardar de otro', async (_case, remove, text) => {
    accessControlApi.deleteProfile.mockImplementationOnce(remove);
    accessControlApi.replaceProfilePermissions.mockResolvedValue(profiles[2]);
    accessControlApi.updateProfile.mockResolvedValue(profiles[2]);
    await typePurposeInPanel();
    await deleteProfile('Perfil Organización');

    expect(await screen.findByText(text)).toBeInTheDocument();
    // La fila ya no está: el foco cae en el título de la lista.
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Perfiles personalizados' })).toHaveFocus(),
    );
    expect(
      screen.queryByRole('button', { name: 'Editar perfil Perfil Organización' }),
    ).not.toBeInTheDocument();
    expect(sites()).toBeChecked();
    expect(purposeField()).toHaveValue(OWN);
    expect(accessControlApi.listProfiles).toHaveBeenCalledTimes(1);

    fireEvent.click(panelSaveButton());
    await waitFor(() => expect(accessControlApi.replaceProfilePermissions).toHaveBeenCalled());
    expect(
      accessControlApi.replaceProfilePermissions.mock.calls[0][1].expectedPermissionKeys,
    ).toEqual([AccessPermissionKey.SETTINGS_READ]);
  });

  it('eliminar el perfil del panel selecciona otro con su propio borrador', async () => {
    accessControlApi.deleteProfile.mockResolvedValue(undefined);
    accessControlApi.replaceProfilePermissions.mockResolvedValue(profiles[3]);
    render(<AccessControlSettingsClient />);
    await markSitesInPanel();
    await deleteProfile('Perfil NOC lectura');

    fireEvent.click(await screen.findByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(accessControlApi.replaceProfilePermissions).toHaveBeenCalled());
    expect(accessControlApi.replaceProfilePermissions.mock.calls[0]).toEqual([
      'profile-2',
      {
        permissionKeys: [AccessPermissionKey.ORGANIZATION_SITES_READ],
        expectedPermissionKeys: [AccessPermissionKey.ORGANIZATION_SITES_READ],
      },
    ]);
  });

  it('guardar otro perfil no descarta la finalidad escrita sin cambios de accesos', async () => {
    accessControlApi.listPermissions.mockResolvedValue({
      ...permissionsCatalog,
      permissions: permissionsCatalog.permissions.map((entry) => ({
        ...entry,
        personalData: entry.permissionKey === AccessPermissionKey.SETTINGS_READ,
      })),
    });
    accessControlApi.updateProfile.mockResolvedValue(profiles[3]);
    render(<AccessControlSettingsClient />);
    fireEvent.change(await screen.findByLabelText(/Finalidad del uso de datos personales/), {
      target: { value: OWN },
    });
    const dialog = await openDialog('Perfil Organización');
    submit(dialog);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(await screen.findByText('Perfil actualizado correctamente.')).toBeInTheDocument();
    expect(purposeField()).toHaveValue(OWN);
    expect(accessControlApi.listProfiles).toHaveBeenCalledTimes(1);
  });
});
