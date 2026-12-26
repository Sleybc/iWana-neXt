import '@testing-library/jest-dom';
import React from 'react';
import {
  act,
  fireEvent,
  render as renderComponent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { TooltipProvider } from '@iwana/ui';
import TenantsPage from './page';
import { ApiError } from '@/lib/api-client';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';

function makeCounts(byStatus: Partial<Record<string, number>> = {}) {
  const full = {
    ACTIVE: 0,
    PROVISIONING: 0,
    PROVISIONING_FAILED: 0,
    SUSPENDED: 0,
    INACTIVE: 0,
    MARKED_FOR_DELETION: 0,
    ...byStatus,
  };
  return { total: Object.values(full).reduce<number>((a, b) => a + (b ?? 0), 0), byStatus: full };
}

const card = (label: string) =>
  within(screen.getByRole('group', { name: 'Cifras de empresas' }))
    .getByText(label, { selector: 'span' })
    .closest('button') as HTMLButtonElement;

const parts = (label: string) => screen.getByRole('group', { name: `Reparto de ${label}` });

const announcer = () =>
  screen
    .getAllByRole('status')
    .find((node) => node.tagName === 'P' && node.classList.contains('sr-only'))!;

const render = (element: React.ReactElement) =>
  renderComponent(element, { wrapper: TooltipProvider });

/** El foco está dentro de `element` y no se perdió en `body`. */
const expectFocusIn = (element: HTMLElement) => {
  expect(document.activeElement).not.toBe(document.body);
  expect(document.activeElement).toContainElement(element);
};

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    children,
    href,
    ...props
  }: {
    children?: React.ReactNode;
    href: string;
  } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const mockRouterReplace = jest.fn();

jest.mock('next/navigation', () => ({
  useSearchParams: jest.fn(() => new URLSearchParams()),
  usePathname: () => '/tenants',
  useRouter: () => ({
    replace: mockRouterReplace,
    push: jest.fn(),
  }),
}));

jest.mock('@/lib/api-client', () => ({
  ApiError: jest.requireActual<typeof import('@/lib/api-client')>('@/lib/api-client').ApiError,
  tenantApi: {
    list: jest.fn(),
    statusCounts: jest.fn(),
    suspend: jest.fn(),
    activate: jest.fn(),
    retryProvisioning: jest.fn(),
    waitForProvisioning: jest.fn(),
  },
}));

function makeTenant(
  overrides: Partial<{
    id: string;
    name: string;
    slug: string;
    status: string;
    contactEmail: string;
  }> = {},
) {
  return {
    id: overrides.id ?? 'tenant-1',
    name: overrides.name ?? 'Empresa Demo',
    slug: overrides.slug ?? 'empresa-demo',
    schemaName: 'tenant_empresa_demo',
    status: overrides.status ?? 'ACTIVE',
    contactEmail: overrides.contactEmail ?? 'ops@empresa.demo',
    maxSubscribers: null,
    settings: {},
    createdAt: '2026-06-27T12:00:00.000Z',
    updatedAt: '2026-06-27T12:00:00.000Z',
  };
}

const forbiddenStatusCopy = [
  /\bConfigurando\b/,
  /Configuración fallida/,
  /En puesta en marcha/,
  /\bActivo\b/,
];

describe('TenantsPage', () => {
  const { tenantApi } = jest.requireMock('@/lib/api-client') as {
    tenantApi: {
      list: jest.Mock;
      statusCounts: jest.Mock;
      suspend: jest.Mock;
      activate: jest.Mock;
      retryProvisioning: jest.Mock;
      waitForProvisioning: jest.Mock;
    };
  };
  const { useSearchParams } = jest.requireMock('next/navigation') as {
    useSearchParams: jest.Mock;
  };

  const failedTenant = makeTenant({
    id: 'tenant-1',
    name: 'Empresa Demo',
    status: 'PROVISIONING_FAILED',
  });

  const mixedTenants = [
    makeTenant({ id: 't-active', name: 'Fibernet Colombia', status: 'ACTIVE' }),
    makeTenant({ id: 't-prov', name: 'Alta Andina', status: 'PROVISIONING' }),
    makeTenant({ id: 't-fail', name: 'Empresa Demo', status: 'PROVISIONING_FAILED' }),
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    useSearchParams.mockReturnValue(new URLSearchParams());
    tenantApi.list.mockResolvedValue(mixedTenants);
    // Las cifras salen de GET /tenants/status-counts, con el mismo reparto que mixedTenants.
    tenantApi.statusCounts.mockResolvedValue(
      makeCounts({ ACTIVE: 1, PROVISIONING: 1, PROVISIONING_FAILED: 1 }),
    );
    tenantApi.suspend.mockResolvedValue(undefined);
    tenantApi.activate.mockResolvedValue(undefined);
  });

  it('CA-EMP-01: DOM sin copy legado; sí En configuración / Con error / Activas o Activa', async () => {
    render(<TenantsPage />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Empresas' })).toBeInTheDocument();
    expect(await screen.findByText('Fibernet Colombia')).toBeInTheDocument();

    const text = document.body.textContent ?? '';
    for (const pattern of forbiddenStatusCopy) {
      expect(text).not.toMatch(pattern);
    }
    expect(text).toMatch(/En configuración/);
    expect(text).toMatch(/Con error/);
    expect(text).toMatch(/Activas|Activa/);
  });

  it('CA-EMP-02: status=PROVISIONING elige la tarjeta En configuración y muestra su badge', async () => {
    useSearchParams.mockReturnValue(new URLSearchParams('status=PROVISIONING'));
    tenantApi.list.mockResolvedValue([
      makeTenant({ id: 't-prov', name: 'Alta Andina', status: 'PROVISIONING' }),
    ]);

    render(<TenantsPage />);

    expect(await screen.findByText('Alta Andina')).toBeInTheDocument();
    expect(card('En configuración')).toHaveAttribute('aria-pressed', 'true');
    expect(
      within(parts('En configuración')).getByRole('button', {
        name: 'En configuración, 1 empresa',
      }),
    ).toHaveAttribute('aria-pressed', 'false');
  });

  it('CA-EMP-03: list rechazado muestra directoryError', async () => {
    tenantApi.list.mockRejectedValue(new Error('boom'));

    render(<TenantsPage />);

    expect(await screen.findByText(PLATFORM_UI_COPY.dashboard.directoryError)).toBeInTheDocument();
    expect(screen.queryByText('No fue posible cargar empresas.')).not.toBeInTheDocument();
  });

  it('CA-EMP-04: parque 0 muestra CTA de primera empresa; filtro vacío no', async () => {
    tenantApi.list.mockResolvedValue([]);

    const { unmount } = render(<TenantsPage />);

    expect(await screen.findByRole('link', { name: 'Registrar primera empresa' })).toHaveAttribute(
      'href',
      '/tenants/new',
    );
    unmount();

    useSearchParams.mockReturnValue(new URLSearchParams('status=ACTIVE'));
    tenantApi.list.mockResolvedValue([]);
    const filtered = render(<TenantsPage />);

    expect(await screen.findByText('No hay empresas en este grupo')).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Registrar primera empresa' }),
    ).not.toBeInTheDocument();
    filtered.unmount();

    useSearchParams.mockReturnValue(new URLSearchParams('search=zz'));
    render(<TenantsPage />);
    expect(await screen.findByText('Sin empresas con estos filtros')).toBeInTheDocument();
    expect(screen.getByText('Ajusta la búsqueda o elige «Total».')).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Registrar primera empresa' }),
    ).not.toBeInTheDocument();
    expect(tenantApi.list).toHaveBeenCalledWith(expect.objectContaining({ status: 'ACTIVE' }));
  });

  it('CA-EMP-05: placeholder sin identificador, tenant ni slug', async () => {
    render(<TenantsPage />);

    const search = await screen.findByRole('searchbox', { name: 'Buscar empresa' });
    const placeholder = search.getAttribute('placeholder') ?? '';
    expect(placeholder).toBe(PLATFORM_UI_COPY.tenants.searchPlaceholder);
    expect(placeholder.toLowerCase()).not.toMatch(/identificador|tenant|slug/);
  });

  it('CA-EMP-06: un H1 y un H2 para el directorio, sin rótulo duplicado', async () => {
    render(<TenantsPage />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Empresas' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
    expect(
      screen.getByText('Estado, contacto y última actualización de cada empresa.'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Directorio', { exact: true })).toHaveLength(1);
    expect(screen.queryByText(/Prioriza altas pendientes, revisa alertas/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Volver al centro de control' }),
    ).not.toBeInTheDocument();
    const directory = screen
      .getByRole('heading', { name: PLATFORM_UI_COPY.tenants.tableTitle, level: 2 })
      .closest('div');
    expect(directory).not.toBeNull();
    expect(
      within(directory as HTMLElement).getByRole('link', {
        name: PLATFORM_UI_COPY.tenants.newCompany,
      }),
    ).toHaveAttribute('href', '/tenants/new');
    expect(screen.getAllByRole('link', { name: PLATFORM_UI_COPY.tenants.newCompany })).toHaveLength(
      1,
    );
  });

  it('CA-EMP-07: éxito breve al suspender y error canónico si falla la acción', async () => {
    tenantApi.list.mockResolvedValue([
      makeTenant({ id: 't-active', name: 'Fibernet Colombia', status: 'ACTIVE' }),
    ]);

    const { unmount } = render(<TenantsPage />);

    expect(await screen.findByText('Fibernet Colombia')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Abrir menú de acciones' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Suspender' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sí, suspender' }));

    expect(await screen.findByText(PLATFORM_UI_COPY.tenants.suspendSuccess)).toBeInTheDocument();
    unmount();

    tenantApi.suspend.mockRejectedValue(new Error('fail'));
    render(<TenantsPage />);

    expect(await screen.findByText('Fibernet Colombia')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Abrir menú de acciones' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Suspender' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sí, suspender' }));

    expect(await screen.findByText(PLATFORM_UI_COPY.tenants.actionError)).toBeInTheDocument();
  });

  it('entra en Total con las cifras del servidor, sus tramos y la lista rotulada', async () => {
    tenantApi.statusCounts.mockResolvedValue(
      makeCounts({ ACTIVE: 1200, PROVISIONING: 3, SUSPENDED: 1, INACTIVE: 2 }),
    );
    render(<TenantsPage />);

    expect(await screen.findByText('Fibernet Colombia')).toBeInTheDocument();
    expect(card('Total')).toHaveAttribute('aria-pressed', 'true');
    expect(card('Total')).toHaveTextContent('1.206');
    expect(card('Total')).toHaveTextContent('Todo el directorio');
    expect(card('Activas')).toHaveTextContent('1.200');
    expect(card('Requieren atención')).toHaveTextContent('1 suspendida');
    expect(
      within(parts('Total'))
        .getAllByRole('button')
        .map((chip) => chip.getAttribute('aria-label')),
    ).toEqual([
      'Activas, 1.200 empresas',
      'En configuración, 3 empresas',
      'Requieren atención, 1 empresa',
      'Inactivas, 2 empresas',
    ]);
    expect(screen.getByRole('table', { name: 'Empresas: Total' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Empresas: Total' })).toBeInTheDocument();
    expect(tenantApi.list.mock.calls[0]?.[0]).not.toHaveProperty('status');
  });

  it('pulsar tarjetas y chips escribe la dirección; la elegida no se quita y un chip de Total lleva a su tarjeta', async () => {
    render(<TenantsPage />);
    expect(await screen.findByText('Fibernet Colombia')).toBeInTheDocument();

    fireEvent.click(card('Activas'));
    expect(mockRouterReplace).toHaveBeenLastCalledWith('/tenants?status=ACTIVE', { scroll: false });
    fireEvent.click(card('Requieren atención'));
    expect(mockRouterReplace).toHaveBeenLastCalledWith('/tenants?group=attention', {
      scroll: false,
    });
    fireEvent.click(within(parts('Total')).getByRole('button', { name: /^Inactivas/ }));
    expect(mockRouterReplace).toHaveBeenLastCalledWith('/tenants?status=INACTIVE', {
      scroll: false,
    });
    fireEvent.click(within(parts('Total')).getByRole('button', { name: /^En configuración/ }));
    expect(mockRouterReplace).toHaveBeenLastCalledWith('/tenants?status=PROVISIONING', {
      scroll: false,
    });
    expect(card('En configuración')).toHaveFocus();
  });

  it('group=attention pide los tres estados; un estado de atención abre su tarjeta y su chip', async () => {
    useSearchParams.mockReturnValue(new URLSearchParams('group=attention'));
    const view = render(<TenantsPage />);

    await waitFor(() =>
      expect(tenantApi.list).toHaveBeenCalledWith(
        expect.objectContaining({
          status: ['PROVISIONING_FAILED', 'SUSPENDED', 'MARKED_FOR_DELETION'],
        }),
      ),
    );
    expect(card('Requieren atención')).toHaveAttribute('aria-pressed', 'true');

    useSearchParams.mockReturnValue(new URLSearchParams('status=SUSPENDED'));
    view.rerender(<TenantsPage />);
    await waitFor(() =>
      expect(tenantApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'SUSPENDED' }),
      ),
    );
    expect(
      await within(parts('Requieren atención')).findByRole('button', { name: /^Suspendidas/ }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      await screen.findByRole('table', { name: 'Empresas: Requieren atención, Suspendidas' }),
    ).toBeInTheDocument();
  });

  it('CA-EMP-09: th con aria-sort; celdas de estado y fecha sin onClick', async () => {
    render(<TenantsPage />);

    expect(await screen.findByText('Fibernet Colombia')).toBeInTheDocument();

    const headers = screen.getAllByRole('columnheader');
    const sortable = headers.filter((header) => header.hasAttribute('aria-sort'));
    expect(sortable.length).toBeGreaterThanOrEqual(4);
    expect(sortable.filter((header) => header.getAttribute('aria-sort') !== 'none')).toHaveLength(
      1,
    );

    const row = screen.getByText('Fibernet Colombia').closest('tr');
    expect(row).not.toBeNull();
    const cells = within(row as HTMLElement).getAllByRole('cell');
    const statusCell = cells[1];
    const updatedCell = cells[2];
    const createdCell = cells[3];
    expect(statusCell?.onclick).toBeNull();
    expect(updatedCell?.onclick).toBeNull();
    expect(createdCell?.onclick).toBeNull();
  });

  it('CA-EMP-10: list pide status o search al servidor', async () => {
    useSearchParams.mockReturnValue(new URLSearchParams('status=ACTIVE'));
    tenantApi.list.mockImplementation(async (params?: { status?: string }) => {
      if (params?.status === 'ACTIVE') {
        return [makeTenant({ id: 't-active', name: 'Fibernet Colombia', status: 'ACTIVE' })];
      }
      return mixedTenants;
    });

    render(<TenantsPage />);

    await waitFor(() => {
      expect(tenantApi.list).toHaveBeenCalledWith(expect.objectContaining({ status: 'ACTIVE' }));
    });
    expect(tenantApi.list).toHaveBeenCalledWith(
      expect.objectContaining({ limit: expect.any(Number), offset: 0 }),
    );
    // El directorio no se cuenta desde la lista (tope de 100): lo cuenta el servidor.
    expect(tenantApi.statusCounts).toHaveBeenCalledWith('');
    expect(
      tenantApi.list.mock.calls.every(
        (call) => (call[0] as { status?: string } | undefined)?.status === 'ACTIVE',
      ),
    ).toBe(true);
  });

  it('la URL es la única fuente del filtro: abrir con status=ACTIVE no reescribe la URL', async () => {
    useSearchParams.mockReturnValue(new URLSearchParams('status=ACTIVE'));

    const { rerender } = render(<TenantsPage />);
    await waitFor(() => {
      expect(tenantApi.list).toHaveBeenCalledWith(expect.objectContaining({ status: 'ACTIVE' }));
    });

    // Navegación del chip: cambia la URL con el componente montado (antes, ping-pong).
    useSearchParams.mockReturnValue(new URLSearchParams('status=PROVISIONING'));
    rerender(<TenantsPage />);
    await waitFor(() => {
      expect(tenantApi.list).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'PROVISIONING' }),
      );
    });

    expect(mockRouterReplace).not.toHaveBeenCalled();
    const statuses = tenantApi.list.mock.calls.map(
      (call) => (call[0] as { status?: string } | undefined)?.status,
    );
    expect(statuses).toEqual(['ACTIVE', 'PROVISIONING']);
  });

  it('las cifras cuentan con la búsqueda y no con la tarjeta elegida', async () => {
    useSearchParams.mockReturnValue(new URLSearchParams('status=PROVISIONING&search=alta'));
    render(<TenantsPage />);

    await waitFor(() => expect(card('Activas')).toHaveTextContent('1'));
    expect(tenantApi.statusCounts).toHaveBeenCalledWith('alta');
    expect(card('Total')).toHaveTextContent('3');
    expect(card('Total')).toHaveTextContent('Con esta búsqueda');
  });

  it('carga: sin ninguna cifra, tampoco un 0', () => {
    tenantApi.list.mockReturnValue(new Promise(() => undefined));
    tenantApi.statusCounts.mockReturnValue(new Promise(() => undefined));
    render(<TenantsPage />);

    const cards = screen.getByRole('group', { name: 'Cifras de empresas' });
    expect(cards.textContent).not.toMatch(/\b0\b/);
  });

  it('sin cifras dice «Sin dato» (nunca 0), conserva los chips y el reintento devuelve el foco', async () => {
    tenantApi.statusCounts.mockRejectedValueOnce(new Error('boom'));
    render(<TenantsPage />);

    expect(await screen.findByText('No se pudieron cargar las cifras')).toBeInTheDocument();
    expect(card('Activas')).toHaveTextContent('Sin dato');
    expect(card('Activas')).not.toHaveTextContent('0');
    expect(within(parts('Total')).getAllByRole('button')).toHaveLength(4);
    fireEvent.click(card('Activas'));
    expect(mockRouterReplace).toHaveBeenLastCalledWith('/tenants?status=ACTIVE', { scroll: false });

    fireEvent.click(screen.getByRole('button', { name: 'Volver a cargar' }));
    await waitFor(() => expect(card('Activas')).toHaveTextContent('1'));
    await waitFor(() => expect(card('Total')).toHaveFocus());
  });

  it('«Cargar más» no duplica una empresa que cambió de sitio entre páginas', async () => {
    const page = Array.from({ length: 100 }, (_, index) =>
      makeTenant({ id: `t-${index}`, name: `Empresa ${index}`, status: 'ACTIVE' }),
    );
    tenantApi.list.mockResolvedValueOnce(page);
    tenantApi.list.mockResolvedValueOnce([
      page[99]!,
      makeTenant({ id: 't-next', name: 'Siguiente', status: 'ACTIVE' }),
    ]);
    render(<TenantsPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Cargar más' }));
    expect(await screen.findByText('Siguiente')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Empresa 99' })).toHaveLength(1);
  });

  it('suspender relee lista y cifras; si las cifras fallan, se conservan con aviso persistente', async () => {
    render(<TenantsPage />);
    await waitFor(() => expect(card('Total')).toHaveTextContent('3'));
    tenantApi.statusCounts.mockRejectedValueOnce(new Error('boom'));

    fireEvent.click(screen.getAllByRole('button', { name: 'Abrir menú de acciones' })[0]!);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Suspender' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sí, suspender' }));

    expect(await screen.findByText('No se pudieron actualizar las cifras')).toBeInTheDocument();
    expect(card('Total')).toHaveTextContent('3');
    expect(tenantApi.statusCounts).toHaveBeenCalledTimes(2);
    expect(tenantApi.list).toHaveBeenCalledTimes(2);
  });

  it('las cifras de otra búsqueda no se conservan si la nueva falla', async () => {
    const view = render(<TenantsPage />);
    await waitFor(() => expect(card('Total')).toHaveTextContent('3'));

    tenantApi.statusCounts.mockRejectedValueOnce(new Error('boom'));
    useSearchParams.mockReturnValue(new URLSearchParams('search=otra'));
    view.rerender(<TenantsPage />);

    expect(await screen.findByText('No se pudieron cargar las cifras')).toBeInTheDocument();
    expect(card('Total')).toHaveTextContent('Sin dato');
  });

  it('una respuesta atrasada no pisa la búsqueda vigente', async () => {
    let late!: (value: unknown) => void;
    let lateCounts!: (value: unknown) => void;
    tenantApi.list.mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
    tenantApi.statusCounts.mockReturnValueOnce(new Promise((resolve) => (lateCounts = resolve)));
    const view = render(<TenantsPage />);

    useSearchParams.mockReturnValue(new URLSearchParams('search=alta'));
    view.rerender(<TenantsPage />);
    expect(await screen.findByText('Alta Andina')).toBeInTheDocument();

    await act(async () => {
      late([makeTenant({ id: 't-old', name: 'Vieja', status: 'ACTIVE' })]);
      lateCounts(makeCounts({ ACTIVE: 99 }));
    });
    expect(screen.queryByText('Vieja')).not.toBeInTheDocument();
    expect(card('Total')).toHaveTextContent('3');
  });

  it('CA-EMP-10: list pide search cuando la URL trae search', async () => {
    useSearchParams.mockReturnValue(new URLSearchParams('search=Fibernet'));
    tenantApi.list.mockResolvedValue([
      makeTenant({ id: 't-active', name: 'Fibernet Colombia', status: 'ACTIVE' }),
    ]);

    render(<TenantsPage />);

    await waitFor(() => {
      expect(tenantApi.list).toHaveBeenCalledWith(expect.objectContaining({ search: 'Fibernet' }));
    });
  });

  it('CA-PS-05: status=ACTIVE de la URL elige la tarjeta Activas', async () => {
    useSearchParams.mockReturnValue(new URLSearchParams('status=ACTIVE'));
    render(<TenantsPage />);

    await waitFor(() => expect(card('Activas')).toHaveAttribute('aria-pressed', 'true'));
  });

  it('CA-PS-05: status inválido de la URL cae a Total', async () => {
    useSearchParams.mockReturnValue(new URLSearchParams('status=NO_EXISTE'));

    render(<TenantsPage />);

    await waitFor(() => {
      expect(tenantApi.list).toHaveBeenCalled();
    });
    expect(card('Total')).toHaveAttribute('aria-pressed', 'true');
    expect(tenantApi.list.mock.calls[0]?.[0]).not.toHaveProperty('status');
  });

  it('espera el resultado real del retry y muestra error si el provisioning vuelve a fallar', async () => {
    tenantApi.list.mockResolvedValue([failedTenant]);
    tenantApi.retryProvisioning.mockResolvedValue({
      ...failedTenant,
      status: 'PROVISIONING',
    });
    tenantApi.waitForProvisioning.mockResolvedValue({
      ...failedTenant,
      status: 'PROVISIONING_FAILED',
    });

    render(<TenantsPage />);

    expect(await screen.findByText('Empresa Demo')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Abrir menú de acciones' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reintentar configuración' }));

    await waitFor(() => {
      expect(tenantApi.retryProvisioning).toHaveBeenCalledWith('tenant-1');
    });
    await waitFor(() => {
      expect(tenantApi.waitForProvisioning).toHaveBeenCalledWith(
        'tenant-1',
        expect.objectContaining({
          maxAttempts: 10,
          onTick: expect.any(Function),
        }),
      );
    });
    expect(await screen.findByText(PLATFORM_UI_COPY.tenants.actionError)).toBeInTheDocument();
    // El alta reintentada refresca cifras (al enviar y al resolver) y lista.
    await waitFor(() => expect(tenantApi.list).toHaveBeenCalledTimes(2));
    expect(tenantApi.statusCounts.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it.each([
    {
      status: 409,
      code: 'TENANT_PROVISIONING_IN_PROGRESS',
      message: 'La configuración de esta empresa sigue en curso. Revisa su estado en unos minutos.',
    },
    {
      status: 409,
      code: 'TENANT_NOT_RETRYABLE',
      message:
        'El estado actual de esta empresa impide reintentar el alta. Revisa su estado en el directorio.',
    },
    { status: 409, code: 'CONFLICT', message: PLATFORM_UI_COPY.tenants.actionError },
    {
      status: 500,
      code: 'TENANT_NOT_RETRYABLE',
      message: PLATFORM_UI_COPY.tenants.actionError,
    },
  ])(
    'muestra el aviso correspondiente al reintento rechazado con $status $code',
    async ({ status, code, message }) => {
      const apiMessage = 'Mensaje interno de la API';
      tenantApi.list.mockResolvedValue([failedTenant]);
      tenantApi.retryProvisioning.mockRejectedValueOnce(new ApiError(status, code, apiMessage));

      render(<TenantsPage />);

      fireEvent.click(await screen.findByRole('button', { name: 'Abrir menú de acciones' }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Reintentar configuración' }));

      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(screen.queryByText(apiMessage)).not.toBeInTheDocument();
      expect(tenantApi.waitForProvisioning).not.toHaveBeenCalled();
    },
  );

  describe('T4: anuncio de resultados', () => {
    it('la carga inicial no anuncia; una búsqueda nueva anuncia el total del servidor', async () => {
      const view = render(<TenantsPage />);
      expect(await screen.findByText('Fibernet Colombia')).toBeInTheDocument();
      expect(announcer()).toHaveTextContent('');

      tenantApi.statusCounts.mockResolvedValueOnce(makeCounts({ ACTIVE: 1500 }));
      useSearchParams.mockReturnValue(new URLSearchParams('search=Fiber'));
      view.rerender(<TenantsPage />);
      await waitFor(() => expect(announcer()).toHaveTextContent('1.500 empresas en Total'));
    });

    it('anuncia el grupo y el tramo elegidos', async () => {
      const view = render(<TenantsPage />);
      expect(await screen.findByText('Fibernet Colombia')).toBeInTheDocument();

      tenantApi.list.mockResolvedValueOnce([]);
      useSearchParams.mockReturnValue(new URLSearchParams('status=SUSPENDED'));
      view.rerender(<TenantsPage />);
      await waitFor(() =>
        expect(announcer()).toHaveTextContent('0 empresas en Requieren atención, Suspendidas'),
      );
    });
  });

  describe('T5: foco al reintentar', () => {
    const retryIn = (region: HTMLElement) =>
      within(region).getByRole('button', { name: PLATFORM_UI_COPY.dashboard.retry });

    it('el directorio lleva el foco a su título si el reintento carga', async () => {
      tenantApi.list.mockRejectedValueOnce(new Error('boom'));
      render(<TenantsPage />);
      const alert = await screen.findByText(PLATFORM_UI_COPY.dashboard.directoryError);

      fireEvent.click(retryIn(alert.closest('[role="alert"]') as HTMLElement));
      const title = screen.getByRole('heading', { name: 'Directorio', level: 2 });
      await waitFor(() => expect(title).toHaveFocus());
    });

    it('el directorio lleva el foco al aviso si el reintento vuelve a fallar', async () => {
      tenantApi.list.mockRejectedValue(new Error('boom'));
      render(<TenantsPage />);
      const alert = await screen.findByText(PLATFORM_UI_COPY.dashboard.directoryError);

      fireEvent.click(retryIn(alert.closest('[role="alert"]') as HTMLElement));
      await waitFor(() => expect(tenantApi.list).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        expectFocusIn(screen.getByText(PLATFORM_UI_COPY.dashboard.directoryError)),
      );
    });
  });
});
