import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import { AccessPermissionKey, UserRole, UserStatus } from '@iwana/shared';
import { UsersClient } from './UsersClient';
import { EMPTY_LIST_META } from '@/lib/list-meta';

const listMock = jest.fn();
const getByIdMock = jest.fn();
const createMock = jest.fn();
const updateMock = jest.fn();
const updateProfileMock = jest.fn();
const replaceUserProfilesMock = jest.fn();
const resetPasswordMock = jest.fn();
const listPermissionsMock = jest.fn();
const listProfilesMock = jest.fn();
const getEffectivePermissionsMock = jest.fn();
const useAuthMock = jest.fn();
const exportAllMock = jest.fn();
const triggerBlobDownloadMock = jest.fn();

jest.mock('@/lib/blob-download', () => ({
  triggerBlobDownload: (...args: unknown[]) => triggerBlobDownloadMock(...args),
}));

let mockSearchParams = new URLSearchParams();
const mockReplace = jest.fn();
const mockPush = jest.fn();

jest.mock('next/navigation', () => ({
  useSearchParams: () => mockSearchParams,
  usePathname: () => '/dashboard/users',
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () =>
      (router ??= {
        push: (href: string, options: { scroll: boolean }) => {
          mockPush(href, options);
          mockSearchParams = new URLSearchParams(String(href).split('?')[1] ?? '');
        },
        replace: (href: string) => {
          mockReplace(href);
          mockSearchParams = new URLSearchParams(String(href).split('?')[1] ?? '');
        },
      });
  })(),
}));

jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: () => useAuthMock(),
}));

jest.mock('@/lib/api-client', () => {
  class ApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  }

  return {
    ApiError,
    usersApi: {
      list: (...args: unknown[]) => listMock(...args),
      getById: (...args: unknown[]) => getByIdMock(...args),
      exportAll: (...args: unknown[]) => exportAllMock(...args),
      create: (...args: unknown[]) => createMock(...args),
      update: (...args: unknown[]) => updateMock(...args),
      updateProfile: (...args: unknown[]) => updateProfileMock(...args),
      remove: jest.fn(),
      resetPassword: (...args: unknown[]) => resetPasswordMock(...args),
    },
    accessControlApi: {
      listPermissions: (...args: unknown[]) => listPermissionsMock(...args),
      listProfiles: (...args: unknown[]) => listProfilesMock(...args),
      replaceUserProfiles: (...args: unknown[]) => replaceUserProfilesMock(...args),
      getEffectivePermissions: (...args: unknown[]) => getEffectivePermissionsMock(...args),
    },
  };
});

jest.mock('./CreateUserModal', () => ({
  CreateUserModal: ({
    isOpen,
    onSubmit,
    error,
  }: {
    isOpen: boolean;
    onSubmit: (dto: { email: string; role: string }, companyRoleIds: string[]) => Promise<void>;
    error: string | null;
  }) =>
    isOpen ? (
      <div>
        <button
          type="button"
          onClick={() =>
            void onSubmit({ email: 'nuevo@empresa.com', role: UserRole.NOC }, ['profile-1'])
          }
        >
          Confirmar alta mock
        </button>
        <button
          type="button"
          onClick={() =>
            void onSubmit({ email: 'nuevo@empresa.com', role: UserRole.NOC }, ['tpl-noc'])
          }
        >
          Confirmar alta con acceso estándar
        </button>
        <button
          type="button"
          onClick={() => void onSubmit({ email: 'nuevo@empresa.com', role: UserRole.NOC }, [])}
        >
          Confirmar alta sin acceso estándar
        </button>
        {error ? <p>{error}</p> : null}
      </div>
    ) : null,
}));

jest.mock('./EditUserModal', () => ({
  EditUserModal: ({
    isOpen,
    user,
    onSubmit,
    error,
    mode,
  }: {
    isOpen: boolean;
    user: { id: string };
    onSubmit: (dto: { firstName: string }, companyRoleIds: string[]) => Promise<void>;
    error: string | null;
    mode?: string;
  }) =>
    isOpen ? (
      <div>
        <p>{`Editando ${user.id}`}</p>
        <p>{`Modo ${mode}`}</p>
        <button type="button" onClick={() => void onSubmit({ firstName: 'Ada' }, ['profile-2'])}>
          Confirmar edición mock
        </button>
        {error ? <p>{error}</p> : null}
      </div>
    ) : null,
}));

const mockBulkImportProps = jest.fn();
jest.mock('./BulkImportUsersModal', () => ({
  BulkImportUsersModal: (props: unknown) => {
    mockBulkImportProps(props);
    return null;
  },
}));

/** Sin valor devuelve el contexto sin proveedor (el comportamiento que el resto asume). */
const mockUsePermissions = jest.fn();
jest.mock('@/components/access-control/permissions-context', () => {
  const actual = jest.requireActual<
    typeof import('@/components/access-control/permissions-context')
  >('@/components/access-control/permissions-context');
  return {
    ...actual,
    usePermissions: () =>
      (mockUsePermissions() as ReturnType<typeof actual.usePermissions> | undefined) ??
      actual.STATIC_FALLBACK_PERMISSIONS_CONTEXT,
  };
});

jest.mock('./DeleteUserDialog', () => ({
  DeleteUserDialog: () => null,
}));

jest.mock('./ResetPasswordDialog', () => ({
  ResetPasswordDialog: ({
    isOpen,
    onConfirm,
    error,
  }: {
    isOpen: boolean;
    onConfirm: () => Promise<void>;
    error: string | null;
  }) =>
    isOpen ? (
      <div>
        <button type="button" onClick={() => void onConfirm()}>
          Confirmar reset mock
        </button>
        {error ? <p>{error}</p> : null}
      </div>
    ) : null,
}));

const emptyList = { data: [], meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 } };

const sampleUser = {
  id: 'u-1',
  email: 'page@test.com',
  role: UserRole.NOC,
  status: UserStatus.ACTIVE,
  tenantId: 'tenant-1',
  mfaEnabled: false,
  mfaRequired: false,
  isOperationalResource: false,
  emailVerified: true,
  passwordResetRequired: false,
  lastLoginAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  deletedAt: null,
  firstName: 'Page',
  lastName: 'Test',
  phone: null,
  jobTitle: null,
  documentType: null,
  documentNumber: null,
  avatarUrl: null,
};

describe('UsersClient Ola B1', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockSearchParams = new URLSearchParams();
    mockReplace.mockReset();
    mockPush.mockReset();
    listMock.mockReset().mockResolvedValue(emptyList);
    getByIdMock.mockReset();
    exportAllMock.mockReset();
    triggerBlobDownloadMock.mockReset();
    createMock.mockReset();
    updateMock.mockReset();
    updateProfileMock.mockReset();
    replaceUserProfilesMock.mockReset();
    resetPasswordMock.mockReset();
    listPermissionsMock.mockReset().mockResolvedValue({ version: 1, permissions: [] });
    listProfilesMock.mockReset().mockResolvedValue([]);
    getEffectivePermissionsMock.mockReset().mockResolvedValue({ profileSources: [] });
    mockBulkImportProps.mockReset();
    mockUsePermissions.mockReset();
    useAuthMock.mockReturnValue({
      user: { id: 'admin-1', role: UserRole.ADMIN },
    });
    let uuidSeq = 0;
    Object.defineProperty(globalThis, 'crypto', {
      value: {
        randomUUID: () => {
          uuidSeq += 1;
          return `11111111-1111-4111-8111-11111111111${uuidSeq}`;
        },
      },
      configurable: true,
    });
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  it('FE-01: filtro + búsqueda simultáneos llegan juntos al listado', async () => {
    const { rerender } = render(<UsersClient />);

    await waitFor(() => {
      expect(listMock).toHaveBeenCalled();
    });

    expect(
      screen.getByRole('heading', { level: 1, name: 'Usuarios internos' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Directorio')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Listado de usuarios' }),
    ).toBeInTheDocument();

    listMock.mockClear();

    fireEvent.click(screen.getByRole('combobox', { name: 'Estado' }));
    fireEvent.click(screen.getByRole('option', { name: 'Suspendido' }));
    rerender(<UsersClient />);

    await waitFor(() => {
      expect(listMock).toHaveBeenLastCalledWith({
        limit: 20,
        page: 1,
        status: UserStatus.SUSPENDED,
      });
    });

    fireEvent.change(screen.getByLabelText('Buscar usuario'), {
      target: { value: 'ana' },
    });

    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    rerender(<UsersClient />);

    await waitFor(() => {
      expect(listMock).toHaveBeenLastCalledWith({
        limit: 20,
        page: 1,
        status: UserStatus.SUSPENDED,
        search: 'ana',
      });
    });

    expect(screen.getByRole('combobox', { name: 'Estado' })).toHaveTextContent('Suspendido');
    expect(screen.getByLabelText('Buscar usuario')).toHaveValue('ana');
  });

  it('FE-02: reutiliza Idempotency-Key en reintentos de la misma intención de alta', async () => {
    createMock
      .mockRejectedValueOnce(new Error('fallo transitorio'))
      .mockResolvedValueOnce({ id: 'user-new', temporaryPassword: 'tmp-1' });
    replaceUserProfilesMock.mockResolvedValue(undefined);

    render(<UsersClient />);
    await waitFor(() => expect(listMock).toHaveBeenCalled());

    fireEvent.click(screen.getAllByRole('button', { name: 'Nuevo usuario' })[0]!);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirmar alta mock' }));
    });

    await waitFor(() => {
      expect(createMock).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirmar alta mock' }));
    });

    await waitFor(() => {
      expect(createMock).toHaveBeenCalledTimes(2);
    });

    const firstKey = createMock.mock.calls[0]?.[1];
    const secondKey = createMock.mock.calls[1]?.[1];
    expect(firstKey).toBe('11111111-1111-4111-8111-111111111111');
    expect(secondKey).toBe(firstKey);
  });

  it('FE-04: distingue fallo parcial de perfiles tras create exitoso', async () => {
    createMock.mockResolvedValue({ id: 'user-new', temporaryPassword: null });
    replaceUserProfilesMock.mockRejectedValue(new Error('profiles down'));

    render(<UsersClient />);
    await waitFor(() => expect(listMock).toHaveBeenCalled());

    fireEvent.click(screen.getAllByRole('button', { name: 'Nuevo usuario' })[0]!);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirmar alta mock' }));
    });

    await waitFor(() => {
      expect(
        screen.getByText(/el usuario se creó, pero no se pudieron asignar los roles/i),
      ).toBeInTheDocument();
    });
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  describe('RF-ACC-26: acceso estándar en el alta', () => {
    const nocTemplate = {
      id: 'tpl-noc',
      name: 'Acceso estándar Monitoreo operativo',
      baseRoleConstraint: UserRole.NOC,
      standardTemplateRole: UserRole.NOC,
      isSystem: true,
      isActive: true,
      permissions: [],
    };

    async function createWith(buttonName: string) {
      createMock.mockResolvedValue({ id: 'user-new', temporaryPassword: null });
      replaceUserProfilesMock.mockResolvedValue(undefined);
      listProfilesMock.mockResolvedValue([nocTemplate]);
      render(<UsersClient />);
      await waitFor(() => expect(listProfilesMock).toHaveBeenCalled());
      await act(async () => {
        await Promise.resolve();
      });
      fireEvent.click(screen.getAllByRole('button', { name: 'Nuevo usuario' })[0]!);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: buttonName }));
      });
      await waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
    }

    it('con solo el acceso estándar marcado no reemplaza los perfiles: el API ya lo asignó', async () => {
      await createWith('Confirmar alta con acceso estándar');
      expect(replaceUserProfilesMock).not.toHaveBeenCalled();
    });

    it('con el acceso estándar desmarcado reemplaza el conjunto, aunque quede vacío', async () => {
      await createWith('Confirmar alta sin acceso estándar');
      await waitFor(() =>
        expect(replaceUserProfilesMock).toHaveBeenCalledWith('user-new', { profileIds: [] }),
      );
    });
  });

  it('ADR-065: muestra PortalTablePager cuando el API devuelve meta page-based', async () => {
    listMock.mockResolvedValue({
      data: [sampleUser],
      meta: {
        ...EMPTY_LIST_META,
        page: 1,
        totalPages: 2,
        limit: 10,
        total: 15,
        mode: 'page' as const,
        nextCursor: null,
        capabilities: { randomAccess: true, sortableFields: [] },
        sort: null,
      },
    });

    render(<UsersClient />);

    await waitFor(() => {
      // PortalTablePager con 2 páginas: botón Siguiente visible y habilitado
      expect(screen.getByRole('button', { name: 'Siguiente' })).toBeInTheDocument();
    });

    // Cargar más no aparece porque el pager está activo
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Filas por página')).toBeInTheDocument();
    // El pager muestra el rango (visible + sr-only → múltiples matches)
    expect(screen.getAllByText(/Mostrando 1–10 de 15 usuarios/).length).toBeGreaterThan(0);
  });

  it('solicita la página elegida y conserva los filtros activos', async () => {
    mockSearchParams = new URLSearchParams('status=ACTIVE');
    listMock.mockImplementation(({ page }: { page: number }) =>
      Promise.resolve({
        data: [sampleUser],
        meta: {
          ...EMPTY_LIST_META,
          page,
          limit: 20,
          total: 21,
          totalPages: 2,
          mode: 'page',
          capabilities: { randomAccess: true, sortableFields: [] },
        },
      }),
    );
    const { rerender } = render(<UsersClient />);

    const next = await screen.findByRole('button', { name: 'Siguiente' });
    expect(listMock).toHaveBeenLastCalledWith({ limit: 20, page: 1, status: UserStatus.ACTIVE });
    fireEvent.click(next);
    expect(mockPush).toHaveBeenCalledWith('/dashboard/users?status=ACTIVE&page=2', {
      scroll: false,
    });
    rerender(<UsersClient />);

    await waitFor(() => {
      expect(listMock).toHaveBeenLastCalledWith({ limit: 20, page: 2, status: UserStatus.ACTIVE });
      expect(screen.getAllByText(/Mostrando 21–21 de 21 usuarios/).length).toBeGreaterThan(0);
    });
  });

  it('al ordenar conserva el filtro y vuelve a pedir la primera página', async () => {
    mockSearchParams = new URLSearchParams('status=ACTIVE&page=2');
    listMock.mockResolvedValue({
      data: [sampleUser],
      meta: {
        ...EMPTY_LIST_META,
        mode: 'page',
        page: 2,
        totalPages: 2,
        limit: 20,
        total: 21,
        capabilities: { randomAccess: true, sortableFields: ['user', 'role', 'created'] },
      },
    });
    const { rerender } = render(<UsersClient />);
    const sort = await screen.findByRole('combobox', { name: 'Ordenar por' });
    fireEvent.click(sort);
    fireEvent.click(screen.getByRole('option', { name: 'Creado · descendente' }));
    expect(mockReplace).toHaveBeenCalledWith(
      '/dashboard/users?status=ACTIVE&sortBy=created&sortDir=desc',
    );
    rerender(<UsersClient />);

    await waitFor(() =>
      expect(listMock).toHaveBeenCalledWith({
        page: 1,
        limit: 20,
        status: UserStatus.ACTIVE,
        sortBy: 'created',
        sortDir: 'desc',
      }),
    );
  });

  it('ADR-065: usa Cargar más cuando randomAccess es false', async () => {
    listMock
      .mockResolvedValueOnce({
        data: [sampleUser],
        meta: {
          ...EMPTY_LIST_META,
          nextCursor: 'cursor-2',
          total: 5,
          capabilities: { randomAccess: false, sortableFields: [] },
          mode: 'cursor' as const,
        },
      })
      .mockResolvedValueOnce({
        data: [sampleUser],
        meta: {
          ...EMPTY_LIST_META,
          nextCursor: null,
          total: 5,
          capabilities: { randomAccess: false, sortableFields: [] },
          mode: 'cursor' as const,
        },
      });

    render(<UsersClient />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cargar más' })).toBeInTheDocument();
    });
    expect(screen.queryByText('1 de 5 usuarios')).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: /Paginación/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));

    await waitFor(() => {
      expect(listMock).toHaveBeenLastCalledWith({ limit: 20, cursor: 'cursor-2' });
    });
  });

  it('normaliza metadata legacy y conserva Cargar más con el cursor recibido', async () => {
    listMock
      .mockResolvedValueOnce({
        data: [],
        meta: { nextCursor: 'cursor-legacy', total: 5 },
      })
      .mockResolvedValueOnce({ data: [], meta: { nextCursor: null, total: 5 } });

    render(<UsersClient />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cargar más' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));

    await waitFor(() => {
      expect(listMock).toHaveBeenLastCalledWith({ limit: 20, cursor: 'cursor-legacy' });
    });
  });

  it('tolera una respuesta sin data ni meta sin activar un pager', async () => {
    listMock.mockResolvedValueOnce({});

    render(<UsersClient />);

    await waitFor(() => {
      expect(screen.getByText('0 usuarios en total')).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: /Paginación/ })).not.toBeInTheDocument();
  });

  it('muestra el estado de error y la acción para reintentar cuando falla el listado', async () => {
    listMock.mockRejectedValueOnce(new Error('fallo de prueba')).mockResolvedValueOnce(emptyList);

    render(<UsersClient />);

    await waitFor(() => {
      expect(screen.getByText('Incidente en la carga')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

    await waitFor(() => {
      expect(listMock).toHaveBeenCalledTimes(2);
      expect(screen.getByText('0 usuarios en total')).toBeInTheDocument();
    });
  });

  it('pide el listado una sola vez y no lo repite sin una acción del usuario', async () => {
    render(<UsersClient />);

    await waitFor(() => expect(listMock).toHaveBeenCalled());
    await act(async () => {
      await jest.advanceTimersByTimeAsync(500);
    });

    expect(listMock).toHaveBeenCalledTimes(1);
  });

  describe('Exportar', () => {
    it('descarga los usuarios de los filtros aplicados con todos sus datos', async () => {
      mockSearchParams = new URLSearchParams('status=ACTIVE&search=ana');
      exportAllMock.mockResolvedValue({
        data: [{ ...sampleUser, companyRoles: ['Coordinación'] }],
        meta: { total: 1, exported: 1, truncated: false, maxRows: 5000 },
      });

      render(<UsersClient />);
      fireEvent.click(await screen.findByRole('button', { name: 'Exportar' }));

      await waitFor(() => {
        expect(screen.getByText('Se exportaron 1 usuario.')).toBeInTheDocument();
      });
      expect(exportAllMock).toHaveBeenCalledWith({ search: 'ana', status: UserStatus.ACTIVE });
      expect(triggerBlobDownloadMock).toHaveBeenCalledTimes(1);
      const [blob, filename] = triggerBlobDownloadMock.mock.calls[0] as [Blob, string];
      expect(blob.type).toBe('text/csv;charset=utf-8');
      expect(filename).toMatch(/^usuarios-\d{4}-\d{2}-\d{2}\.csv$/);
    });

    it('avisa cuando la exportación alcanza el tope y faltan usuarios', async () => {
      exportAllMock.mockResolvedValue({
        data: [{ ...sampleUser, companyRoles: [] }],
        meta: { total: 6200, exported: 5000, truncated: true, maxRows: 5000 },
      });

      render(<UsersClient />);
      fireEvent.click(await screen.findByRole('button', { name: 'Exportar' }));

      expect(await screen.findByText('Exportación parcial')).toBeInTheDocument();
      expect(screen.getByText(/Se exportaron 5000 de 6200 usuarios/)).toBeInTheDocument();
    });

    it('no descarga nada y explica el rechazo por permisos', async () => {
      const { ApiError } = jest.requireMock('@/lib/api-client') as {
        ApiError: new (message: string, status: number) => Error;
      };
      exportAllMock.mockRejectedValue(new ApiError('Prohibido', 403));

      render(<UsersClient />);
      fireEvent.click(await screen.findByRole('button', { name: 'Exportar' }));

      expect(
        await screen.findByText('No tienes permisos para exportar usuarios.'),
      ).toBeInTheDocument();
      expect(triggerBlobDownloadMock).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Exportar' })).toBeEnabled();
    });
  });
  describe('Reiniciar contraseña: rechazo 403 del API', () => {
    async function rejectResetWith(message: string) {
      const { ApiError } = jest.requireMock('@/lib/api-client') as {
        ApiError: new (message: string, status: number) => Error;
      };
      listMock.mockResolvedValue({
        data: [sampleUser],
        meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
      });
      resetPasswordMock.mockRejectedValue(new ApiError(message, 403));

      render(<UsersClient />);
      fireEvent.click(
        await screen.findByRole('button', { name: 'Reiniciar contraseña de page@test.com' }),
      );
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar reset mock' }));
      });
    }

    it('muestra el motivo que devuelve el API', async () => {
      await rejectResetWith('No es posible reiniciar la contraseña de otro administrador.');

      expect(
        await screen.findByText('No es posible reiniciar la contraseña de otro administrador.'),
      ).toBeInTheDocument();
      expect(screen.queryByText('No tienes permisos para gestionar usuarios.')).toBeNull();
    });

    it('usa el mensaje genérico solo cuando el API no trae motivo', async () => {
      await rejectResetWith('  ');

      expect(
        await screen.findByText('No tienes permisos para gestionar usuarios.'),
      ).toBeInTheDocument();
    });
  });

  describe('Importar: roles de empresa', () => {
    const PERFIL = { id: 'p1', name: 'Técnico', baseRoleConstraint: UserRole.TECHNICIAN };

    function permisos(status: 'loading' | 'ready' | 'degraded', permitidos: boolean) {
      mockUsePermissions.mockReturnValue({
        status,
        effectivePermissions: new Set(),
        hasPermission: () => permitidos,
        hasAnyPermission: () => permitidos,
        retry: () => undefined,
      });
    }

    function ultimasProps() {
      return mockBulkImportProps.mock.lastCall?.[0] as {
        availableProfiles: unknown[];
        companyRolesAccess: string;
      };
    }

    it('un fallo del catálogo de permisos no oculta los roles de empresa', async () => {
      permisos('ready', true);
      listPermissionsMock.mockRejectedValue(new Error('catálogo caído'));
      listProfilesMock.mockResolvedValue([PERFIL]);

      render(<UsersClient />);

      await waitFor(() => expect(ultimasProps().companyRolesAccess).toBe('assign'));
      expect(ultimasProps().availableProfiles).toEqual([PERFIL]);
    });

    it('mientras cargan los roles de empresa la importación espera', async () => {
      permisos('ready', true);
      listProfilesMock.mockReturnValue(new Promise(() => undefined));

      render(<UsersClient />);
      await waitFor(() => expect(listMock).toHaveBeenCalled());

      expect(ultimasProps().companyRolesAccess).toBe('loading');
    });

    it('si los roles de empresa no cargan, la importación no los ofrece', async () => {
      permisos('ready', true);
      listProfilesMock.mockRejectedValue(new Error('roles caídos'));

      render(<UsersClient />);

      await waitFor(() => expect(ultimasProps().companyRolesAccess).toBe('unavailable'));
    });

    it('mientras cargan los permisos no concluye que falte el permiso ni consulta el listado', async () => {
      permisos('loading', false);

      render(<UsersClient />);

      // ADR-120 ola 7 D-9: ver el listado sale del permiso; sin saberlo no hay alerta ni consulta.
      expect(await screen.findByText('Verificando acceso')).toBeInTheDocument();
      expect(screen.queryByText('Permisos insuficientes')).not.toBeInTheDocument();
      expect(listMock).not.toHaveBeenCalled();
      expect(listProfilesMock).not.toHaveBeenCalled();
    });
  });

  describe('Permiso en lugar de rol (ADR-120 ola 7, D-9)', () => {
    const ONLY_READ = [AccessPermissionKey.USERS_READ];

    function conPermisos(...keys: AccessPermissionKey[]) {
      mockUsePermissions.mockReturnValue({
        status: 'ready',
        effectivePermissions: new Set(keys),
        hasPermission: (key: AccessPermissionKey) => keys.includes(key),
        hasAnyPermission: (required: readonly AccessPermissionKey[]) =>
          required.some((key) => keys.includes(key)),
        retry: () => undefined,
      });
    }

    it('con users.read un usuario de otra categoría ve el listado sin acciones de gobierno', async () => {
      useAuthMock.mockReturnValue({ user: { id: 'hr-1', role: UserRole.HR } });
      conPermisos(...ONLY_READ);
      listMock.mockResolvedValue({
        data: [{ ...sampleUser, role: undefined, mfaEnabled: undefined, lastLoginAt: undefined }],
        meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
      });

      render(<UsersClient />);

      expect(await screen.findByText('page@test.com')).toBeInTheDocument();
      expect(screen.queryByText('Permisos insuficientes')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Nuevo usuario' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Importar CSV' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Exportar' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Editar usuario/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Eliminar usuario/ })).not.toBeInTheDocument();
      // Sin users.security.read no hay filtro ni columnas de seguridad.
      expect(screen.queryByRole('combobox', { name: 'Rol' })).not.toBeInTheDocument();
      expect(screen.queryByText('Último acceso')).not.toBeInTheDocument();
      // Quien solo lee no pide roles ni catálogo de accesos: sería un 403 de fondo.
      expect(listProfilesMock).not.toHaveBeenCalled();
      expect(listPermissionsMock).not.toHaveBeenCalled();
    });

    it('un ADMIN sin users.read recibe «Permisos insuficientes»: manda el permiso, no el rol', async () => {
      useAuthMock.mockReturnValue({ user: { id: 'admin-2', role: UserRole.ADMIN } });
      conPermisos(AccessPermissionKey.SETTINGS_READ);

      render(<UsersClient />);

      expect(await screen.findByText('Permisos insuficientes')).toBeInTheDocument();
      expect(listMock).not.toHaveBeenCalled();
    });

    it('no envía el filtro de rol sin users.security.read, aunque llegue en la dirección', async () => {
      useAuthMock.mockReturnValue({ user: { id: 'hr-1', role: UserRole.HR } });
      conPermisos(...ONLY_READ);
      mockSearchParams = new URLSearchParams('role=NOC&sort=lastLogin&dir=asc');

      render(<UsersClient />);
      await waitFor(() => expect(listMock).toHaveBeenCalled());

      const params = listMock.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(params).not.toHaveProperty('role');
      expect(params).not.toHaveProperty('sortBy');
    });

    it('con users.export y users.security.read ofrece exportar y el filtro de rol', async () => {
      useAuthMock.mockReturnValue({ user: { id: 'aud-1', role: UserRole.AUDITOR } });
      conPermisos(
        AccessPermissionKey.USERS_READ,
        AccessPermissionKey.USERS_EXPORT,
        AccessPermissionKey.USERS_SECURITY_READ,
      );

      render(<UsersClient />);

      expect(await screen.findByRole('button', { name: 'Exportar' })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Rol' })).toBeInTheDocument();
    });

    it('con users.data.manage sin users.manage edita solo los datos por la ruta propia', async () => {
      useAuthMock.mockReturnValue({ user: { id: 'hr-1', role: UserRole.HR } });
      conPermisos(AccessPermissionKey.USERS_READ, AccessPermissionKey.USERS_DATA_MANAGE);
      listMock.mockResolvedValue({
        data: [sampleUser],
        meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
      });
      updateProfileMock.mockResolvedValue({ ...sampleUser, firstName: 'Ada' });

      render(<UsersClient />);
      fireEvent.click(await screen.findByRole('button', { name: /Editar usuario page@test.com/ }));

      expect(await screen.findByText('Modo data')).toBeInTheDocument();
      // No consulta los accesos del usuario: sin users.manage no se editan.
      expect(getEffectivePermissionsMock).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: /Eliminar usuario/ })).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /Reiniciar contraseña/ }),
      ).not.toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar edición mock' }));
      });

      await waitFor(() => expect(updateProfileMock).toHaveBeenCalledTimes(1));
      expect(updateProfileMock).toHaveBeenCalledWith(
        'u-1',
        { firstName: 'Ada' },
        expect.any(String),
      );
      expect(updateMock).not.toHaveBeenCalled();
      expect(replaceUserProfilesMock).not.toHaveBeenCalled();
    });

    it('con users.manage la edición es completa y usa la ruta de gobierno', async () => {
      conPermisos(
        AccessPermissionKey.USERS_READ,
        AccessPermissionKey.USERS_MANAGE,
        AccessPermissionKey.ACCESS_PROFILES_READ,
        AccessPermissionKey.ACCESS_PERMISSIONS_READ,
      );
      listMock.mockResolvedValue({
        data: [sampleUser],
        meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
      });
      updateMock.mockResolvedValue(sampleUser);
      replaceUserProfilesMock.mockResolvedValue(undefined);

      render(<UsersClient />);
      fireEvent.click(await screen.findByRole('button', { name: /Editar usuario page@test.com/ }));
      expect(await screen.findByText('Modo full')).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar edición mock' }));
      });

      await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
      expect(updateProfileMock).not.toHaveBeenCalled();
    });

    it('SEC7-01: si el resumen de accesos llega sin profileSources abre la edición sin error', async () => {
      conPermisos(AccessPermissionKey.USERS_READ, AccessPermissionKey.USERS_MANAGE);
      listMock.mockResolvedValue({
        data: [sampleUser],
        meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
      });
      getEffectivePermissionsMock.mockResolvedValue({ userId: 'u-1', effectivePermissions: [] });

      render(<UsersClient />);
      fireEvent.click(await screen.findByRole('button', { name: /Editar usuario page@test.com/ }));

      expect(await screen.findByText('Modo full')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('muestra el aviso del API cuando se quiere quitar al último administrador (409)', async () => {
      const { ApiError } = jest.requireMock<{
        ApiError: new (message: string, status: number) => Error;
      }>('@/lib/api-client');
      conPermisos(AccessPermissionKey.USERS_READ, AccessPermissionKey.USERS_MANAGE);
      listMock.mockResolvedValue({
        data: [sampleUser],
        meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
      });
      updateMock.mockRejectedValue(
        new ApiError(
          'No se puede quitar ni desactivar al último administrador activo de la empresa.',
          409,
        ),
      );

      render(<UsersClient />);
      fireEvent.click(await screen.findByRole('button', { name: /Editar usuario page@test.com/ }));
      await screen.findByText('Modo full');
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar edición mock' }));
      });

      expect(
        await screen.findByText(
          'No se puede quitar ni desactivar al último administrador activo de la empresa.',
        ),
      ).toBeInTheDocument();
    });
  });

  describe('Enlace ?abrir={id} de la búsqueda global (DEC-4)', () => {
    const OPENED_ID = '5b0c3f4e-7d1a-4c2b-9e8f-0a1b2c3d4e5f';

    it('abre la edición de ese usuario aunque no esté en la página del listado y quita el parámetro', async () => {
      mockSearchParams = new URLSearchParams(`abrir=${OPENED_ID}&size=20`);
      getByIdMock.mockResolvedValue({ ...sampleUser, id: OPENED_ID });

      render(<UsersClient />);

      expect(await screen.findByText(`Editando ${OPENED_ID}`)).toBeInTheDocument();
      expect(getByIdMock).toHaveBeenCalledTimes(1);
      expect(getByIdMock).toHaveBeenCalledWith(OPENED_ID);
      expect(getEffectivePermissionsMock).toHaveBeenCalledWith(OPENED_ID);
      expect(listMock).not.toHaveBeenCalledWith(expect.objectContaining({ search: OPENED_ID }));
      expect(mockReplace).toHaveBeenCalledWith('/dashboard/users?size=20');
      expect(mockSearchParams.has('abrir')).toBe(false);
    });

    it('con un id inexistente avisa sin abrir nada ni romper el listado', async () => {
      const { ApiError } = jest.requireMock<{
        ApiError: new (message: string, status: number) => Error;
      }>('@/lib/api-client');
      mockSearchParams = new URLSearchParams(`abrir=${OPENED_ID}`);
      getByIdMock.mockRejectedValue(new ApiError('Not Found', 404));

      render(<UsersClient />);

      expect(await screen.findByText('No fue posible abrir el usuario')).toBeInTheDocument();
      expect(screen.getByText('No encontramos ese usuario. Puede que ya no exista.')).toBeVisible();
      expect(screen.queryByText(/Editando/)).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1, name: 'Usuarios internos' })).toBeVisible();
      expect(mockReplace).toHaveBeenCalledWith('/dashboard/users');
    });

    it('un id que no es UUID no llega a la API y se trata como inexistente', async () => {
      mockSearchParams = new URLSearchParams('abrir=../auth/me');

      render(<UsersClient />);

      expect(await screen.findByText('No fue posible abrir el usuario')).toBeInTheDocument();
      expect(getByIdMock).not.toHaveBeenCalled();
      expect(screen.queryByText(/Editando/)).not.toBeInTheDocument();
    });

    it('sin el parámetro no pide ningún usuario por id', async () => {
      render(<UsersClient />);
      await waitFor(() => expect(listMock).toHaveBeenCalled());

      expect(getByIdMock).not.toHaveBeenCalled();
      expect(screen.queryByText('No fue posible abrir el usuario')).not.toBeInTheDocument();
    });

    it('quien no es administrador no abre nada', async () => {
      useAuthMock.mockReturnValue({ user: { id: 'op-1', role: UserRole.NOC } });
      mockSearchParams = new URLSearchParams(`abrir=${OPENED_ID}`);

      render(<UsersClient />);

      expect(await screen.findByText('Permisos insuficientes')).toBeInTheDocument();
      expect(getByIdMock).not.toHaveBeenCalled();
    });
  });
});
