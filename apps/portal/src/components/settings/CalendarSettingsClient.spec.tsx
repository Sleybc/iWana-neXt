import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { CalendarSettingsClient } from './CalendarSettingsClient';
import { tryToLeave } from './leave-guard.testing';

const useAuthMock = jest.fn();
const usePermissionsMock = jest.fn();

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => usePermissionsMock(),
}));

/** Contexto de permisos estable: la misma referencia entre renders, como el hook real. */
function mockPermissions(
  permissions: AccessPermissionKey[],
  status: 'ready' | 'loading' | 'degraded' = 'ready',
) {
  usePermissionsMock.mockReturnValue({
    status,
    effectivePermissions: new Set<AccessPermissionKey>(permissions),
    hasPermission: (permission: AccessPermissionKey) => permissions.includes(permission),
    hasAnyPermission: (required: readonly AccessPermissionKey[]) =>
      required.some((permission) => permissions.includes(permission)),
    retry: jest.fn(),
  });
}

jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: () => useAuthMock(),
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
    getCompanyHours: jest.fn(),
    list: jest.fn(),
    listHoursSites: jest.fn(),
    getExceptions: jest.fn(),
    get: jest.fn(),
    getHoursSite: jest.fn(),
    replaceCompanyHours: jest.fn(),
    replaceBusinessHours: jest.fn(),
    clearSiteOverride: jest.fn(),
    createException: jest.fn(),
    deleteException: jest.fn(),
  },
}));

// Suprime errores de consola de react-dom en tests de error boundary
jest.spyOn(console, 'error').mockImplementation(() => undefined);

jest.mock('./OperationalEventualitiesPanel', () => ({
  OperationalEventualitiesPanel: ({ canEdit, canRead }: { canEdit: boolean; canRead: boolean }) => (
    <div
      data-testid="operational-eventualities-panel"
      data-can-edit={String(canEdit)}
      data-can-read={String(canRead)}
    >
      <p>Cambios puntuales</p>
      <p>Cambios puntuales de disponibilidad</p>
    </div>
  ),
}));

jest.mock('./CalendarOrganizationHoursPanel', () => ({
  CalendarOrganizationHoursPanel: ({
    canEdit,
    onDirtyChange,
  }: {
    canEdit: boolean;
    onDirtyChange?: (isDirty: boolean) => void;
  }) => (
    <section data-testid="organization-hours-panel" data-can-edit={String(canEdit)}>
      <p>Base empresarial</p>
      <input aria-label="Borrador de horario" />
      <h2>Horario base de la empresa</h2>
      <p>
        Define el horario semanal que servirá como referencia para toda la empresa y para las sedes
        que no tengan un ajuste propio.
      </p>
      <button type="button" onClick={() => onDirtyChange?.(true)}>
        Simular cambios pendientes
      </button>
    </section>
  ),
}));

const mockCompanyHours = [
  { weekday: 'MONDAY' as const, isOpen: true, opensAt: '08:00', closesAt: '18:00' },
];

const mockSites = [
  { id: 'site-1', name: 'Sede centro', code: 'CENTRO', capabilities: [], isActive: true },
];

const mockExceptions = [
  {
    id: 'exc-1',
    exceptionDate: '2026-01-01',
    name: 'Año nuevo',
    isOpen: false,
    isRecurring: true,
    opensAt: null,
    closesAt: null,
    organizationSiteId: null,
  },
];

const HOURS_AND_SITES = [
  AccessPermissionKey.ORGANIZATION_HOURS_MANAGE,
  AccessPermissionKey.ORGANIZATION_SITES_READ,
];

describe('CalendarSettingsClient', () => {
  beforeEach(() => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: {
        getCompanyHours: jest.Mock;
        list: jest.Mock;
        getExceptions: jest.Mock;
        get: jest.Mock;
      };
    };

    jest.clearAllMocks();
    mockPermissions(HOURS_AND_SITES);

    useAuthMock.mockReturnValue({
      user: { id: 'user-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    organizationApi.getCompanyHours.mockResolvedValue(mockCompanyHours);
    organizationApi.list.mockResolvedValue({
      data: mockSites,
      meta: {
        nextCursor: null,
        total: mockSites.length,
        totalIsEstimate: false,
        page: 1,
        limit: 100,
        totalPages: 1,
        hasMore: false,
        mode: 'page',
        capabilities: { randomAccess: true, sortableFields: [] },
        sort: null,
      },
    });
    organizationApi.getExceptions.mockResolvedValue(mockExceptions);
    organizationApi.get.mockResolvedValue({
      ...mockSites[0],
      siteType: 'OFFICE',
      address: null,
      municipality: null,
      department: null,
      isPrimary: true,
      businessHours: [],
      businessHoursResolved: [],
      businessHoursMode: 'BASE' as const,
    });
  });

  it('muestra esqueleto de carga mientras authLoading está activo', () => {
    useAuthMock.mockReturnValue({ user: null, isLoading: true });

    render(<CalendarSettingsClient />);

    // El título aparece incluso en estado de carga
    expect(screen.getByText('Horarios y calendario')).toBeInTheDocument();
  });

  it('renderiza el título de la sección tras cargar los datos', async () => {
    render(<CalendarSettingsClient />);

    expect(
      await screen.findByText(
        'Consulta en una sola vista los horarios habituales y los cambios por fecha que afectan la operación.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Consulta en una sola vista los horarios habituales y los cambios por fecha que afectan la operación.',
      ),
    ).toBeInTheDocument();
  });

  it('renderiza el panel de horario base de empresa', async () => {
    render(<CalendarSettingsClient />);

    expect(await screen.findByText('Base empresarial')).toBeInTheDocument();
    expect(await screen.findByText('Horario base de la empresa')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Define el horario semanal que servirá como referencia para toda la empresa y para las sedes que no tengan un ajuste propio.',
      ),
    ).toBeInTheDocument();
  });

  it('renderiza el panel de horario por sede', async () => {
    render(<CalendarSettingsClient />);

    expect(await screen.findByText('Por sede')).toBeInTheDocument();
    expect(await screen.findByText('Horarios por sede')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Revisa qué sede sigue el horario base y cuál necesita un ajuste propio antes de guardar cambios.',
      ),
    ).toBeInTheDocument();
  });

  it('renderiza el panel de festivos y cierres especiales', async () => {
    render(<CalendarSettingsClient />);

    expect(await screen.findByText('Por fecha')).toBeInTheDocument();
    expect(await screen.findByText('Cierres por fecha y aperturas especiales')).toBeInTheDocument();
  });

  it('distribuye los bloques en dos columnas independientes', async () => {
    render(<CalendarSettingsClient />);

    await screen.findByText('Horario base de la empresa');

    const shellGrid = screen.getByTestId('calendar-shell-grid');
    expect(shellGrid).toBeInTheDocument();

    const leftColumn = screen.getByTestId('calendar-column-left');
    const rightColumn = screen.getByTestId('calendar-column-right');
    expect(leftColumn.querySelector('[data-testid="calendar-step-1"]')).toBeInTheDocument();
    expect(leftColumn.querySelector('[data-testid="calendar-step-3"]')).toBeInTheDocument();
    expect(rightColumn.querySelector('[data-testid="calendar-step-2"]')).toBeInTheDocument();
    expect(rightColumn.querySelector('[data-testid="calendar-step-4"]')).toBeInTheDocument();
    expect(leftColumn.querySelector('[data-testid="calendar-step-1"]')).toHaveTextContent(
      'Horario base de la empresa',
    );
    expect(rightColumn.querySelector('[data-testid="calendar-step-2"]')).toHaveTextContent(
      'Horarios por sede',
    );
  });

  it('llama a getCompanyHours, list y getExceptions al montar', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: {
        getCompanyHours: jest.Mock;
        list: jest.Mock;
        getExceptions: jest.Mock;
      };
    };

    render(<CalendarSettingsClient />);

    await waitFor(() => {
      expect(organizationApi.getCompanyHours).toHaveBeenCalledTimes(1);
      expect(organizationApi.list).toHaveBeenCalledWith({ page: 1, limit: 100 });
      expect(organizationApi.getExceptions).toHaveBeenCalledTimes(1);
    });

    // H-FE-ENVELOPE-OLA7: sedes desde envelope.data, no Array.isArray(response)
    expect(await screen.findAllByText(/Sede centro/i)).not.toHaveLength(0);
  });

  it('muestra alerta de error cuando todos los recursos fallan', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: {
        getCompanyHours: jest.Mock;
        list: jest.Mock;
        getExceptions: jest.Mock;
      };
    };

    organizationApi.getCompanyHours.mockRejectedValue(new Error('error'));
    organizationApi.list.mockRejectedValue(new Error('error'));
    organizationApi.getExceptions.mockRejectedValue(new Error('error'));

    render(<CalendarSettingsClient />);

    expect(
      await screen.findByText('No fue posible cargar el calendario operativo. Intenta nuevamente.'),
    ).toBeInTheDocument();
  });

  it('bloquea solo el bloque afectado cuando falla una carga parcial', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: {
        getCompanyHours: jest.Mock;
      };
    };

    organizationApi.getCompanyHours.mockRejectedValue(new Error('error'));

    render(<CalendarSettingsClient />);

    expect(
      await screen.findByText(
        'No pudimos cargar el horario base. Este bloque queda bloqueado hasta que vuelvas a actualizar.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Guardar horario base' })).not.toBeInTheDocument();
    expect(screen.getByText('Horarios por sede')).toBeInTheDocument();
    expect(screen.getByText('Cierres por fecha y aperturas especiales')).toBeInTheDocument();
  });

  it('reintenta una carga parcial desde el bloque afectado', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: {
        getCompanyHours: jest.Mock;
      };
    };

    organizationApi.getCompanyHours
      .mockRejectedValueOnce(new Error('error'))
      .mockResolvedValue(mockCompanyHours);

    render(<CalendarSettingsClient />);
    await screen.findByText(
      'No pudimos cargar el horario base. Este bloque queda bloqueado hasta que vuelvas a actualizar.',
    );

    screen.getAllByRole('button', { name: 'Reintentar' })[0]?.click();

    await waitFor(() => expect(organizationApi.getCompanyHours).toHaveBeenCalledTimes(2));
  });

  it('no muestra Actualizar dentro del contenedor del título', async () => {
    render(<CalendarSettingsClient />);
    await screen.findByText('Horarios y calendario');

    expect(screen.queryByRole('button', { name: 'Actualizar' })).not.toBeInTheDocument();
    expect(screen.queryByText('Resumen del calendario')).not.toBeInTheDocument();
  });

  it('muestra alerta de acceso restringido a quien no tiene organization.hours.manage', () => {
    useAuthMock.mockReturnValue({
      user: { id: 'user-1', role: UserRole.ADMIN },
      isLoading: false,
    });
    mockPermissions([AccessPermissionKey.ORGANIZATION_SITES_READ]);

    render(<CalendarSettingsClient />);

    expect(screen.getByText('Sin autorización')).toBeInTheDocument();
  });

  // ADR-120 D-8: horarios por permiso; ola 8: eventualidades por `dispatch.read` y `eventualities.manage`.
  it('decide por el permiso y no por la categoría: un NOC con la clave edita los horarios', async () => {
    useAuthMock.mockReturnValue({
      user: { id: 'user-noc', role: UserRole.NOC },
      isLoading: false,
    });

    render(<CalendarSettingsClient />);

    expect(await screen.findByTestId('organization-hours-panel')).toHaveAttribute(
      'data-can-edit',
      'true',
    );
    const panel = screen.getByTestId('operational-eventualities-panel');
    expect(panel).toHaveAttribute('data-can-edit', 'false');
    expect(panel).toHaveAttribute('data-can-read', 'false');
  });

  it.each([
    ['solo lee con `dispatch.read`', [AccessPermissionKey.WFM_DISPATCH_READ], 'true', 'false'],
    [
      'edita con `eventualities.manage` aunque no sea ADMIN',
      [AccessPermissionKey.WFM_DISPATCH_READ, AccessPermissionKey.WFM_EVENTUALITIES_MANAGE],
      'true',
      'true',
    ],
    ['un ADMIN sin las claves no lee ni edita', [], 'false', 'false'],
  ])('eventualidades: %s', async (_label, extra, canRead, canEdit) => {
    useAuthMock.mockReturnValue({
      user: { id: 'user-x', role: _label.includes('ADMIN') ? UserRole.ADMIN : UserRole.NOC },
      isLoading: false,
    });
    mockPermissions([AccessPermissionKey.ORGANIZATION_HOURS_MANAGE, ...extra]);

    render(<CalendarSettingsClient />);

    const panel = await screen.findByTestId('operational-eventualities-panel');
    expect(panel).toHaveAttribute('data-can-read', canRead);
    expect(panel).toHaveAttribute('data-can-edit', canEdit);
  });

  it('en modo degradado intenta cargar y deja los horarios en solo lectura', async () => {
    mockPermissions([], 'degraded');

    render(<CalendarSettingsClient />);

    expect(await screen.findByTestId('organization-hours-panel')).toHaveAttribute(
      'data-can-edit',
      'false',
    );
  });

  it('espera los permisos antes de decidir ni pedir los horarios', () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { getCompanyHours: jest.Mock };
    };
    mockPermissions([], 'loading');

    render(<CalendarSettingsClient />);

    expect(screen.queryByText('Sin autorización')).not.toBeInTheDocument();
    expect(organizationApi.getCompanyHours).not.toHaveBeenCalled();
  });
  describe('horario por sede con solo organization.hours.manage (F-23)', () => {
    type OrgMock = {
      list: jest.Mock;
      listHoursSites: jest.Mock;
      get: jest.Mock;
      getHoursSite: jest.Mock;
    };
    const orgApi = () =>
      (jest.requireMock('@/lib/api-client') as { organizationApi: OrgMock }).organizationApi;

    it('sin organization.sites.read pide la ruta de horarios y no la lista completa ni muestra aviso', async () => {
      const api = orgApi();
      api.getHoursSite.mockResolvedValue({
        id: 'site-min',
        name: 'Sede Norte',
        isActive: true,
        businessHoursMode: 'BASE',
        businessHours: [],
      });
      api.listHoursSites.mockResolvedValue({
        data: [{ id: 'site-min', name: 'Sede Norte', isActive: true }],
        meta: { total: 1 },
      });
      mockPermissions([AccessPermissionKey.ORGANIZATION_HOURS_MANAGE]);

      render(<CalendarSettingsClient />);

      expect(await screen.findByTestId('organization-hours-panel')).toHaveAttribute(
        'data-can-edit',
        'true',
      );
      expect(api.listHoursSites).toHaveBeenCalledWith({ page: 1, limit: 100 });
      expect(api.list).not.toHaveBeenCalled();
      // Proyección mínima: sin código de sede, el selector muestra solo el nombre.
      expect((await screen.findAllByText('Sede Norte')).length).toBeGreaterThan(0);
      expect(screen.queryByText(/undefined/)).not.toBeInTheDocument();
      // El horario de la sede se carga por la ruta de horarios, no por el detalle de sedes.
      await waitFor(() => expect(api.getHoursSite).toHaveBeenCalledWith('site-min'));
      expect(api.get).not.toHaveBeenCalled();
      expect(await screen.findByText('Usa el horario base')).toBeInTheDocument();
      expect(
        screen.queryByText('Necesitas ver las sedes para editar su horario'),
      ).not.toBeInTheDocument();
    });

    it('con organization.sites.read además, sigue usando la lista de sedes', async () => {
      const api = orgApi();

      render(<CalendarSettingsClient />);

      await screen.findByTestId('organization-hours-panel');
      expect(api.list).toHaveBeenCalledTimes(1);
      expect(api.listHoursSites).not.toHaveBeenCalled();
      await waitFor(() => expect(api.get).toHaveBeenCalled());
      expect(api.getHoursSite).not.toHaveBeenCalled();
    });

    it('en modo degradado intenta pedir las sedes y decide el API', async () => {
      const api = orgApi();
      mockPermissions([], 'degraded');

      render(<CalendarSettingsClient />);

      await screen.findByTestId('organization-hours-panel');
      expect(api.list).toHaveBeenCalledTimes(1);
    });
  });

  it('los cambios del horario de una sede piden confirmación antes de salir', async () => {
    render(<CalendarSettingsClient />);
    const monday = await screen.findByRole('checkbox', { name: /^Lunes, / });
    expect(tryToLeave()).not.toBeInTheDocument();

    fireEvent.click(monday);

    expect(tryToLeave()).toBeInTheDocument();
  });

  it('#horario-base envuelve el horario de la empresa y sus cambios piden confirmación', async () => {
    render(<CalendarSettingsClient />);
    const panel = await screen.findByTestId('organization-hours-panel');
    expect(document.getElementById('horario-base')).toContainElement(panel);
    expect(tryToLeave()).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Simular cambios pendientes' }));

    expect(tryToLeave()).toBeInTheDocument();
  });
});

describe('CalendarSettingsClient · identidad de la sesión', () => {
  const { organizationApi } = jest.requireMock('@/lib/api-client') as {
    organizationApi: Record<'getCompanyHours' | 'list' | 'getExceptions', jest.Mock>;
  };
  const session = () => ({ user: { id: 'user-1', role: UserRole.ADMIN }, isLoading: false });

  beforeEach(() => {
    jest.clearAllMocks();
    mockPermissions(HOURS_AND_SITES);
    useAuthMock.mockReturnValue(session());
    organizationApi.getCompanyHours.mockResolvedValue(mockCompanyHours);
    organizationApi.list.mockResolvedValue({ data: mockSites });
    organizationApi.getExceptions.mockResolvedValue(mockExceptions);
  });

  it('conserva lo editado al llegar el nombre y al recuperar la sesión', async () => {
    const { rerender } = render(<CalendarSettingsClient />);
    const draft = await screen.findByLabelText('Borrador de horario');
    fireEvent.change(draft, { target: { value: '09:00' } });

    for (let i = 0; i < 2; i += 1) {
      useAuthMock.mockReturnValue(session());
      rerender(<CalendarSettingsClient />);
    }

    expect(organizationApi.getCompanyHours).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Borrador de horario')).toHaveValue('09:00');
  });

  it('si una lectura había fallado, al recuperar la sesión vuelve a pedir', async () => {
    organizationApi.getCompanyHours.mockRejectedValueOnce(new Error('x'));
    const { rerender } = render(<CalendarSettingsClient />);
    await waitFor(() => expect(organizationApi.getCompanyHours).toHaveBeenCalledTimes(1));
    await screen.findByText('Cambios puntuales');

    useAuthMock.mockReturnValue(session());
    rerender(<CalendarSettingsClient />);

    expect(await screen.findByLabelText('Borrador de horario')).toBeInTheDocument();
    expect(organizationApi.getCompanyHours).toHaveBeenCalledTimes(2);
  });

  it('con cambios sin guardar no recarga por una lectura fallida de otra sección', async () => {
    organizationApi.getExceptions.mockRejectedValueOnce(new Error('x'));
    const { rerender } = render(<CalendarSettingsClient />);
    fireEvent.click(await screen.findByRole('button', { name: 'Simular cambios pendientes' }));

    useAuthMock.mockReturnValue(session());
    rerender(<CalendarSettingsClient />);

    expect(organizationApi.getCompanyHours).toHaveBeenCalledTimes(1);
  });
});
