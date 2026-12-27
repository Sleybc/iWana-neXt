import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { BrandingSettingsClient } from './BrandingSettingsClient';

const useAuthMock = jest.fn();

jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: () => useAuthMock(),
}));

const usePermissionsMock = jest.fn();

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => usePermissionsMock(),
}));

jest.mock('./BrandingForm', () => ({
  BrandingForm: ({ canEdit }: { canEdit: boolean }) => (
    <div data-can-edit={String(canEdit)}>
      Formulario de marca
      <input aria-label="Borrador de marca" />
    </div>
  ),
}));

function grant(...keys: AccessPermissionKey[]) {
  usePermissionsMock.mockReturnValue({
    status: 'ready',
    hasPermission: (key: AccessPermissionKey) => keys.includes(key),
  });
}

jest.mock('@/lib/api-client', () => ({
  ApiError: class MockApiError extends Error {
    status: number;

    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  },
  tenantSelfApi: {
    getProfile: jest.fn(),
  },
}));

function buildProfile() {
  return {
    id: 'tenant-1',
    name: 'ISP Demo',
    slug: 'isp-demo',
    status: 'ACTIVE' as const,
    contactEmail: 'ops@demo.co',
    legalName: null,
    nit: null,
    nitDv: null,
    city: null,
    department: null,
    countryCode: 'CO',
    phone: null,
    website: null,
    createdAt: '2026-04-30T00:00:00.000Z',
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
    showTenantName: true,
    brandingProductName: null,
    brandingSurfaceName: null,
    brandingMetadataTitle: null,
    brandingMetadataDescription: null,
  };
}

describe('BrandingSettingsClient', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuthMock.mockReturnValue({
      user: { id: 'user-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    grant(AccessPermissionKey.TENANT_BRANDING_MANAGE);

    const { tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
      tenantSelfApi: { getProfile: jest.Mock };
    };

    tenantSelfApi.getProfile.mockResolvedValue(buildProfile());
  });

  it('la edición sale de tenant.branding.manage, no del rol (ADR-120 ola 7, D-9)', async () => {
    const { unmount } = render(<BrandingSettingsClient />);
    expect((await screen.findByText('Formulario de marca')).dataset.canEdit).toBe('true');
    unmount();

    // Un ADMIN sin la clave solo mira; otra categoría con la clave edita.
    grant(AccessPermissionKey.TENANT_READ);
    const readOnly = render(<BrandingSettingsClient />);
    expect((await screen.findByText('Formulario de marca')).dataset.canEdit).toBe('false');
    readOnly.unmount();

    useAuthMock.mockReturnValue({ user: { id: 'u-2', role: UserRole.NOC }, isLoading: false });
    grant(AccessPermissionKey.TENANT_BRANDING_MANAGE);
    render(<BrandingSettingsClient />);
    expect((await screen.findByText('Formulario de marca')).dataset.canEdit).toBe('true');
  });

  it('should render normalized enterprise copy without internal wording', async () => {
    render(<BrandingSettingsClient />);

    expect(await screen.findByText('Formulario de marca')).toBeInTheDocument();
    expect(screen.getByText('Marca')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Administra la identidad visual, los activos y los textos públicos del portal empresarial.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/tenant/i)).not.toBeInTheDocument();
  });

  it('should render the named loading state while the profile is pending', () => {
    const { tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
      tenantSelfApi: { getProfile: jest.Mock };
    };
    tenantSelfApi.getProfile.mockReturnValue(new Promise(() => undefined));

    render(<BrandingSettingsClient />);

    expect(screen.getByText('Cargando identidad visual de la empresa')).toBeInTheDocument();
    expect(document.querySelector('.animate-pulse')).toBeInTheDocument();
  });

  it('should show the session unavailable state without an authenticated user', async () => {
    useAuthMock.mockReturnValue({ user: null, isLoading: false });

    render(<BrandingSettingsClient />);

    expect(
      await screen.findByText('No fue posible resolver la sesión del portal.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Error al cargar la vista')).toBeInTheDocument();
  });

  it('should map an expired session api error to friendly copy', async () => {
    const { tenantSelfApi, ApiError } = jest.requireMock('@/lib/api-client') as {
      tenantSelfApi: { getProfile: jest.Mock };
      ApiError: new (status: number, message: string) => Error;
    };
    tenantSelfApi.getProfile.mockRejectedValue(new ApiError(401, 'unauthorized'));

    render(<BrandingSettingsClient />);

    expect(
      await screen.findByText('Tu sesión expiró. Inicia sesión nuevamente.'),
    ).toBeInTheDocument();
  });

  it('should map a forbidden api error to friendly copy', async () => {
    const { tenantSelfApi, ApiError } = jest.requireMock('@/lib/api-client') as {
      tenantSelfApi: { getProfile: jest.Mock };
      ApiError: new (status: number, message: string) => Error;
    };
    tenantSelfApi.getProfile.mockRejectedValue(new ApiError(403, 'forbidden'));

    render(<BrandingSettingsClient />);

    expect(
      await screen.findByText('No tienes permisos para consultar la marca de la empresa.'),
    ).toBeInTheDocument();
  });

  it('should surface the api message for other api errors and fallback copy for unknown errors', async () => {
    const { tenantSelfApi, ApiError } = jest.requireMock('@/lib/api-client') as {
      tenantSelfApi: { getProfile: jest.Mock };
      ApiError: new (status: number, message: string) => Error;
    };

    tenantSelfApi.getProfile.mockRejectedValueOnce(new ApiError(500, 'Fallo interno temporal'));
    const { unmount } = render(<BrandingSettingsClient />);
    expect(await screen.findByText('Fallo interno temporal')).toBeInTheDocument();
    unmount();

    tenantSelfApi.getProfile.mockRejectedValueOnce(new Error('Fallo de red'));
    render(<BrandingSettingsClient />);
    expect(
      await screen.findByText('No fue posible cargar la configuración de marca.'),
    ).toBeInTheDocument();
  });
});

describe('BrandingSettingsClient · identidad de la sesión', () => {
  const { tenantSelfApi } = jest.requireMock('@/lib/api-client') as {
    tenantSelfApi: { getProfile: jest.Mock };
  };
  const session = () => ({ user: { id: 'user-1', role: UserRole.ADMIN }, isLoading: false });

  beforeEach(() => {
    jest.clearAllMocks();
    useAuthMock.mockReturnValue(session());
    grant(AccessPermissionKey.TENANT_BRANDING_MANAGE);
    tenantSelfApi.getProfile.mockResolvedValue(buildProfile());
  });

  it('conserva lo editado al llegar el nombre y al recuperar la sesión', async () => {
    const { rerender } = render(<BrandingSettingsClient />);
    fireEvent.change(await screen.findByLabelText('Borrador de marca'), {
      target: { value: 'sin guardar' },
    });

    for (let i = 0; i < 2; i += 1) {
      useAuthMock.mockReturnValue(session());
      rerender(<BrandingSettingsClient />);
    }

    await waitFor(() =>
      expect(screen.getByLabelText('Borrador de marca')).toHaveValue('sin guardar'),
    );
    expect(tenantSelfApi.getProfile).toHaveBeenCalledTimes(1);
  });

  it('si la lectura había fallado, al recuperar la sesión vuelve a pedir', async () => {
    tenantSelfApi.getProfile.mockRejectedValueOnce(new Error('x'));
    const { rerender } = render(<BrandingSettingsClient />);
    await screen.findByText('Vista temporalmente no disponible');

    useAuthMock.mockReturnValue(session());
    rerender(<BrandingSettingsClient />);

    expect(await screen.findByLabelText('Borrador de marca')).toBeInTheDocument();
    expect(tenantSelfApi.getProfile).toHaveBeenCalledTimes(2);
  });
});
