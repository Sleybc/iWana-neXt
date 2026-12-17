import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import userEvent from '@testing-library/user-event';
import { InstallationRule, NetworkType, VatConcept } from '@iwana/shared';
import { PlanCatalogPanel } from './PlanCatalogPanel';
import { EMPTY_LIST_META } from '@/lib/list-meta';
import { ApiError, type PlanCatalogItem } from '@/lib/api-client';

/** `DataList` duplica el listado bajo `md` (en jsdom las dos vistas están en el árbol): se consulta la tabla. */
const planTable = () => screen.findByRole('table', { name: 'Planes del catálogo' });
const planInTable = async (text: string) => within(await planTable()).findByText(text);
const editPlanButton = async (name: string) =>
  within(await planTable()).findByRole('button', { name: new RegExp(name) });

const mockGetPlans = jest.fn();
const mockCreatePlan = jest.fn();
const mockUpdatePlan = jest.fn();
const mockGetPlan = jest.fn();
const mockSetPlanActive = jest.fn();
const mockSetPlanPrice = jest.fn();
const mockGetPriceHistory = jest.fn();
const mockReplace = jest.fn();
const mockPush = jest.fn();
const mockNavListeners = new Set<() => void>();
let mockSearchParams = new URLSearchParams();

function mockApplyHref(href: string) {
  mockSearchParams = new URLSearchParams(String(href).split('?')[1] ?? '');
  mockNavListeners.forEach((listener) => listener());
}

function mockMatchMediaSmUp(matches: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: query.includes('640') ? matches : false,
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }),
  });
}

jest.mock('next/navigation', () => {
  const React = require('react') as typeof import('react');
  return {
    usePathname: () => '/dashboard/commercial',
    useSearchParams: () => {
      const [, setTick] = React.useState(0);
      React.useEffect(() => {
        const listener = () => setTick((n: number) => n + 1);
        mockNavListeners.add(listener);
        return () => {
          mockNavListeners.delete(listener);
        };
      }, []);
      return mockSearchParams;
    },
    useRouter: (() => {
      let router: Record<string, unknown> | undefined;
      return () =>
        (router ??= {
          replace: (href: string, opts?: { scroll?: boolean }) => {
            mockReplace(href, opts);
            mockApplyHref(href);
          },
          push: (href: string, opts?: { scroll?: boolean }) => {
            mockPush(href, opts);
            mockApplyHref(href);
          },
        });
    })(),
  };
});

jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {
    status?: number;
  },
  commercialApi: {
    getPlans: (...args: unknown[]) => mockGetPlans(...args),
    createPlan: (...args: unknown[]) => mockCreatePlan(...args),
    updatePlan: (...args: unknown[]) => mockUpdatePlan(...args),
    getPlan: (...args: unknown[]) => mockGetPlan(...args),
    setPlanActive: (...args: unknown[]) => mockSetPlanActive(...args),
    setPlanPrice: (...args: unknown[]) => mockSetPlanPrice(...args),
    getPriceHistory: (...args: unknown[]) => mockGetPriceHistory(...args),
  },
}));

function pageMeta(overrides: Record<string, unknown> = {}) {
  return {
    ...EMPTY_LIST_META,
    nextCursor: null,
    total: 0,
    page: 1,
    limit: 20,
    totalPages: 1,
    hasMore: false,
    mode: 'page' as const,
    capabilities: { randomAccess: true, sortableFields: [] as string[] },
    sort: null,
    ...overrides,
  };
}

const PLAN_SORTABLE_FIELDS = [
  'name',
  'downloadSpeedMbps',
  'basePrice',
  'installationFee',
  'isActive',
  'technology',
  'description',
  'createdAt',
  'updatedAt',
];

function buildPlan(overrides: Partial<PlanCatalogItem> = {}): PlanCatalogItem {
  return {
    id: 'plan-1',
    name: 'Hogar 300',
    technology: 'GPON',
    installationRule: InstallationRule.ON_DEMAND,
    downloadSpeedMbps: 300,
    uploadSpeedMbps: 300,
    basePrice: 89900,
    installationFee: 50000,
    currentPrice: '89900',
    vatConcept: null,
    networkType: NetworkType.FIXED,
    isActive: true,
    createdAt: '2026-05-01T10:00:00.000Z',
    updatedAt: '2026-05-02T11:00:00.000Z',
    ...overrides,
  };
}

describe('PlanCatalogPanel', () => {
  beforeEach(() => {
    mockSearchParams = new URLSearchParams();
    mockNavListeners.clear();
    mockGetPlans.mockResolvedValue({
      data: [],
      meta: pageMeta(),
    });
    mockCreatePlan.mockResolvedValue(undefined);
    mockUpdatePlan.mockResolvedValue(undefined);
    mockSetPlanActive.mockResolvedValue(undefined);
    mockSetPlanPrice.mockResolvedValue(undefined);
    mockGetPriceHistory.mockResolvedValue([]);
    mockGetPlan.mockResolvedValue(buildPlan({ activeContractsCount: 0 }));
    window.localStorage.clear();
    jest.clearAllMocks();
    mockMatchMediaSmUp(true);
  });

  it('pide la primera página con page=1 y limit=20, sin cursor', async () => {
    render(<PlanCatalogPanel canEdit />);

    await waitFor(() => {
      expect(mockGetPlans).toHaveBeenCalled();
    });

    const firstCall = mockGetPlans.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(firstCall).toEqual({ page: 1, limit: 20 });
    expect(firstCall).not.toHaveProperty('cursor');
  });

  it('no muestra FTTH en el selector de tecnología del nuevo plan', async () => {
    window.localStorage.setItem('iwana.portal.tenant-slug', 'isp-demo');
    window.localStorage.setItem(
      'iwana.portal.commercial.plan-technology-options:isp-demo',
      JSON.stringify(['Fibra Optica', 'Radio Enlace', 'XGS-PON']),
    );

    render(<PlanCatalogPanel canEdit />);

    await waitFor(() => {
      expect(mockGetPlans).toHaveBeenCalled();
    });

    const nuevoPlanButtons = await screen.findAllByRole('button', { name: 'Nuevo plan' });
    fireEvent.click(nuevoPlanButtons[0]!);

    const technologySelect = await screen.findByRole('combobox', { name: 'Tecnología' });
    fireEvent.click(technologySelect);

    const listbox = await screen.findByRole('listbox', { name: 'Tecnología' });
    const options = screen.getAllByRole('option');

    expect(listbox).toBeInTheDocument();
    expect(options).toHaveLength(3);
    expect(screen.queryByRole('option', { name: 'FTTH' })).not.toBeInTheDocument();
  });

  it('muestra barra de filtros cuando hay planes en catálogo', async () => {
    mockGetPlans.mockResolvedValue({
      data: [buildPlan()],
      meta: pageMeta({ total: 1, totalPages: 1 }),
    });

    render(<PlanCatalogPanel canEdit />);

    expect(await screen.findByLabelText('Buscar plan por nombre')).toBeInTheDocument();
    expect(screen.queryByLabelText('Estado')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sin precio vigente' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Columnas de la tabla' })).toBeInTheDocument();
    expect(screen.getAllByText(/1 plan/).length).toBeGreaterThan(0);
    expect(await planInTable('Hogar 300')).toBeInTheDocument();
  });

  it('sin chip de estado no envía isActive; «Inactivos» envía isActive=false', async () => {
    mockGetPlans.mockResolvedValue({
      data: [buildPlan()],
      meta: pageMeta({ total: 1, totalPages: 1 }),
    });

    render(<PlanCatalogPanel canEdit />);

    await planInTable('Hogar 300');
    expect(mockGetPlans.mock.calls.at(-1)?.[0]).not.toHaveProperty('isActive');

    fireEvent.click(screen.getByRole('button', { name: 'Inactivos' }));
    await waitFor(() => {
      expect(mockGetPlans.mock.calls.at(-1)?.[0]).toEqual(
        expect.objectContaining({ isActive: false, page: 1 }),
      );
    });
    expect(mockReplace).toHaveBeenCalledWith(expect.stringContaining('status=INACTIVE'), {
      scroll: false,
    });
  });

  it('envía missingPrice al servidor al activar el chip', async () => {
    mockGetPlans.mockResolvedValue({
      data: [buildPlan({ basePrice: null, currentPrice: null })],
      meta: pageMeta({ total: 1 }),
    });

    render(<PlanCatalogPanel canEdit />);

    expect(await planInTable('Hogar 300')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sin precio vigente' }));

    await waitFor(() => {
      const lastCall = mockGetPlans.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(lastCall).toEqual(expect.objectContaining({ missingPrice: true, page: 1, limit: 20 }));
    });
  });

  it('envía missingVatConcept al servidor al activar el filtro fiscal', async () => {
    mockGetPlans.mockResolvedValue({
      data: [buildPlan({ vatConcept: null })],
      meta: pageMeta({ total: 1 }),
    });

    render(<PlanCatalogPanel canEdit />);
    expect(await planInTable('Hogar 300')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sin concepto fiscal' }));

    await waitFor(() => {
      const lastCall = mockGetPlans.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(lastCall).toEqual(
        expect.objectContaining({ missingVatConcept: true, page: 1, limit: 20 }),
      );
    });
  });

  it('los dos filtros se combinan: cada chip es un interruptor independiente (v2.38, d.4)', async () => {
    mockGetPlans.mockResolvedValue({
      data: [buildPlan({ basePrice: null, currentPrice: null, vatConcept: null })],
      meta: pageMeta({ total: 1 }),
    });

    render(<PlanCatalogPanel canEdit />);
    expect(await planInTable('Hogar 300')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sin precio vigente' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sin concepto fiscal' }));

    await waitFor(() => {
      const lastCall = mockGetPlans.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(lastCall).toEqual(
        expect.objectContaining({ missingPrice: true, missingVatConcept: true }),
      );
    });
    expect(screen.getByRole('button', { name: 'Sin precio vigente' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Sin precio vigente' }));
    await waitFor(() => {
      const lastCall = mockGetPlans.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(lastCall).not.toHaveProperty('missingPrice', true);
      expect(lastCall).toEqual(expect.objectContaining({ missingVatConcept: true }));
    });
  });

  it('inicia planes nuevos como red fija y presenta etiquetas de negocio', async () => {
    render(<PlanCatalogPanel canEdit />);
    await waitFor(() => expect(mockGetPlans).toHaveBeenCalled());
    fireEvent.click((await screen.findAllByRole('button', { name: 'Nuevo plan' }))[0]!);

    const networkType = await screen.findByRole('combobox', { name: 'Tipo de red' });
    expect(networkType).toHaveTextContent('Fija');
    fireEvent.click(networkType);
    expect(await screen.findByRole('option', { name: 'Fija' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Móvil' })).toBeInTheDocument();
    expect(screen.queryByText('FIXED')).toBeNull();
  });

  it('con una sola página muestra conteo y no Cargar más', async () => {
    mockGetPlans.mockResolvedValue({
      data: [
        buildPlan({
          id: 'p1',
          name: 'Plan Alto',
          technology: 'Fibra Optica',
          downloadSpeedMbps: 120,
          uploadSpeedMbps: 60,
          basePrice: 100000,
        }),
      ],
      meta: pageMeta({ total: 1, totalPages: 1 }),
    });

    render(<PlanCatalogPanel canEdit />);

    expect(await planInTable('Plan Alto')).toBeInTheDocument();
    expect(screen.getAllByText(/1 plan/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /cargar más/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: /Paginación/ })).not.toBeInTheDocument();
  });

  it('muestra pager numerado y hace push al cambiar de página', async () => {
    mockGetPlans.mockImplementation(async (params: { page?: number; limit?: number }) => {
      const requestedPage = params.page ?? 1;
      return {
        data: [buildPlan({ id: `plan-p${requestedPage}`, name: `Plan página ${requestedPage}` })],
        meta: pageMeta({
          page: requestedPage,
          limit: 20,
          total: 45,
          totalPages: 3,
          hasMore: requestedPage < 3,
        }),
      };
    });

    render(<PlanCatalogPanel canEdit />);

    expect(await planInTable('Plan página 1')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: /Paginación/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /cargar más/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Página siguiente' }));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalled();
    });
    const pushed = String(mockPush.mock.calls.at(-1)?.[0]);
    expect(pushed).toContain('page=2');
    expect(pushed).not.toContain('pageSize=');

    await waitFor(() => {
      const lastCall = mockGetPlans.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(lastCall).toEqual(expect.objectContaining({ page: 2, limit: 20 }));
      expect(lastCall).not.toHaveProperty('cursor');
    });
  });

  it('al cambiar el tamaño hace replace, resetea a página 1 y usa size (no pageSize)', async () => {
    const user = userEvent.setup();
    mockGetPlans.mockResolvedValue({
      data: [buildPlan()],
      meta: pageMeta({ total: 45, totalPages: 3, hasMore: true }),
    });

    render(<PlanCatalogPanel canEdit />);

    expect(await planInTable('Hogar 300')).toBeInTheDocument();
    const sizeSelects = screen.getAllByRole('combobox', { name: 'Filas por página' });
    await user.click(sizeSelects[0]!);
    await user.click(await screen.findByRole('option', { name: '50' }));

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalled();
    });
    const replaced = String(mockReplace.mock.calls.at(-1)?.[0]);
    expect(replaced).toContain('size=50');
    expect(replaced).not.toContain('page=');
    expect(replaced).not.toContain('pageSize=');

    await waitFor(() => {
      const lastCall = mockGetPlans.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(lastCall).toEqual(expect.objectContaining({ page: 1, limit: 50 }));
    });
  });

  it('hidrata deep-link page/size/q y pide exactamente esos params', async () => {
    mockSearchParams = new URLSearchParams('page=2&size=10&q=gpon');
    mockGetPlans.mockResolvedValue({
      data: [buildPlan({ name: 'GPON 200' })],
      meta: pageMeta({ page: 2, limit: 10, total: 12, totalPages: 2 }),
    });

    render(<PlanCatalogPanel canEdit />);

    await waitFor(() => {
      expect(mockGetPlans).toHaveBeenCalled();
    });

    const firstCall = mockGetPlans.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(firstCall).toEqual({ page: 2, limit: 10, name: 'gpon' });
    expect(firstCall).not.toHaveProperty('cursor');
    expect(await planInTable('GPON 200')).toBeInTheDocument();
  });

  it('hidrata sortBy/sortDir y los envía al API', async () => {
    mockSearchParams = new URLSearchParams('sortBy=name&sortDir=desc');
    mockGetPlans.mockResolvedValue({
      data: [buildPlan()],
      meta: pageMeta({
        total: 1,
        capabilities: { randomAccess: true, sortableFields: PLAN_SORTABLE_FIELDS },
        sort: { by: 'name', dir: 'desc' },
      }),
    });

    render(<PlanCatalogPanel canEdit />);

    await waitFor(() => {
      expect(mockGetPlans).toHaveBeenCalled();
    });

    const firstCall = mockGetPlans.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(firstCall).toEqual({ page: 1, limit: 20, sortBy: 'name', sortDir: 'desc' });
  });

  it('al ordenar por Plan hace replace con sortBy y resetea la página', async () => {
    mockGetPlans.mockResolvedValue({
      data: [buildPlan()],
      meta: pageMeta({
        total: 45,
        totalPages: 3,
        hasMore: true,
        capabilities: { randomAccess: true, sortableFields: PLAN_SORTABLE_FIELDS },
      }),
    });

    render(<PlanCatalogPanel canEdit />);
    expect(await planInTable('Hogar 300')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Ordenar por Plan, ascendente' }));

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalled();
    });
    const replaced = String(mockReplace.mock.calls.at(-1)?.[0]);
    expect(replaced).toContain('sortBy=name');
    expect(replaced).toContain('sortDir=asc');
    expect(replaced).not.toContain('page=');

    await waitFor(() => {
      const lastCall = mockGetPlans.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(lastCall).toEqual(
        expect.objectContaining({ page: 1, limit: 20, sortBy: 'name', sortDir: 'asc' }),
      );
    });

    const callsAfterSort = mockGetPlans.mock.calls.filter((call) => {
      const params = call[0] as Record<string, unknown>;
      return params.sortBy === 'name';
    }).length;
    expect(callsAfterSort).toBeLessThanOrEqual(2);
  });

  it('envía el nombre buscado en el último call tras el debounce', async () => {
    mockGetPlans.mockResolvedValue({
      data: [buildPlan()],
      meta: pageMeta({ total: 1 }),
    });

    render(<PlanCatalogPanel canEdit />);
    expect(await planInTable('Hogar 300')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Buscar plan por nombre'), {
      target: { value: 'gpon' },
    });

    await waitFor(() => {
      const lastCall = mockGetPlans.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(lastCall).toEqual(expect.objectContaining({ name: 'gpon', page: 1, limit: 20 }));
    });
  });

  const withVat = () =>
    buildPlan({
      vatConcept: Object.values(VatConcept)[0] as PlanCatalogItem['vatConcept'],
      activeContractsCount: 3,
    });

  it('el plan se abre desde el nombre, sin lápiz ni «Eliminar plan»', async () => {
    mockGetPlans.mockResolvedValue({ data: [withVat()], meta: pageMeta({ total: 1 }) });
    const user = userEvent.setup();
    render(<PlanCatalogPanel canEdit />);

    await user.click(await editPlanButton('Hogar 300'));
    expect(await screen.findByRole('dialog', { name: 'Hogar 300' })).toBeInTheDocument();
    expect(screen.queryByText(/Eliminar plan|irreversible/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Editar plan/ })).not.toBeInTheDocument();
  });

  it('«Desactivar» relee el plan, avisa de los contratos y envía el PATCH al confirmar', async () => {
    mockGetPlans.mockResolvedValue({ data: [withVat()], meta: pageMeta({ total: 1 }) });
    mockGetPlan.mockResolvedValue(withVat());
    const user = userEvent.setup();
    render(<PlanCatalogPanel canEdit />);

    await user.click(await editPlanButton('Hogar 300'));
    await user.click(await screen.findByRole('button', { name: 'Desactivar' }));

    await waitFor(() => expect(mockGetPlan).toHaveBeenCalledWith('plan-1'));
    expect(await screen.findByText(/3 contratos activos/)).toBeInTheDocument();
    expect(mockSetPlanActive).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /^Desactivar plan/ }));
    await waitFor(() => expect(mockSetPlanActive).toHaveBeenCalledWith('plan-1', false));
  });

  it('«Cambiar precio» envía mensual e instalación juntos y avisa si hay contratos activos', async () => {
    mockGetPlans.mockResolvedValue({ data: [withVat()], meta: pageMeta({ total: 1 }) });
    mockGetPlan.mockResolvedValue(withVat());
    const user = userEvent.setup();
    render(<PlanCatalogPanel canEdit={false} canEditPrice />);

    await user.click(await editPlanButton('Hogar 300'));
    await user.click(await screen.findByRole('button', { name: 'Cambiar precio' }));
    await user.type(await screen.findByLabelText(/Precio nuevo/), '99900');
    await user.click(screen.getByRole('button', { name: /^Guardar precio/ }));

    expect(await screen.findByText(/3 contratos activos/)).toBeInTheDocument();
    expect(mockSetPlanPrice).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Aplicar el precio nuevo' }));

    await waitFor(() =>
      expect(mockSetPlanPrice).toHaveBeenCalledWith('plan-1', {
        basePrice: 99900,
        installationFee: 50000,
      }),
    );
    expect(mockUpdatePlan).not.toHaveBeenCalled();
  });

  it('contable: cambiar solo la instalación conserva el precio mensual vigente', async () => {
    mockGetPlans.mockResolvedValue({ data: [withVat()], meta: pageMeta({ total: 1 }) });
    const user = userEvent.setup();
    render(<PlanCatalogPanel canEdit={false} canEditPrice />);

    await user.click(await editPlanButton('Hogar 300'));
    const fee = await screen.findByLabelText(/Valor instalación/);
    await user.clear(fee);
    await user.type(fee, '60000');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() =>
      expect(mockSetPlanPrice).toHaveBeenCalledWith('plan-1', {
        basePrice: 89900,
        installationFee: 60000,
      }),
    );
    expect(mockUpdatePlan).not.toHaveBeenCalled();
  });

  it('sin pricing.manage la estructura se edita y no hay «Cambiar precio»', async () => {
    mockGetPlans.mockResolvedValue({ data: [withVat()], meta: pageMeta({ total: 1 }) });
    const user = userEvent.setup();
    render(<PlanCatalogPanel canEdit canEditPrice={false} />);

    await planInTable('Hogar 300');
    expect(screen.queryByRole('button', { name: 'Nuevo plan' })).not.toBeInTheDocument();

    await user.click(await editPlanButton('Hogar 300'));
    expect(screen.queryByRole('button', { name: 'Cambiar precio' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Nombre del plan')).toBeEnabled();
  });

  describe('fallos', () => {
    const SECRETO = 'detalle-interno-del-servidor';
    beforeEach(() => {
      mockGetPlans.mockResolvedValue({ data: [withVat()], meta: pageMeta({ total: 1 }) });
      mockGetPlan.mockResolvedValue(withVat());
    });

    it('si falla al desactivar muestra su mensaje, sin el texto del servidor, y el catálogo sigue', async () => {
      const user = userEvent.setup();
      mockSetPlanActive.mockRejectedValueOnce(new Error(SECRETO));
      render(<PlanCatalogPanel canEdit />);

      await user.click(await editPlanButton('Hogar 300'));
      await user.click(await screen.findByRole('button', { name: 'Desactivar' }));
      await user.click(await screen.findByRole('button', { name: /^Desactivar plan/ }));

      expect(
        await screen.findByText('No pudimos desactivar el plan. Inténtalo de nuevo.'),
      ).toBeInTheDocument();
      expect(screen.queryByText(SECRETO)).not.toBeInTheDocument();
      expect(await editPlanButton('Hogar 300')).toBeInTheDocument();
    });

    it('si falla al activar muestra su mensaje, sin el texto del servidor', async () => {
      const user = userEvent.setup();
      mockGetPlans.mockResolvedValue({
        data: [{ ...withVat(), isActive: false }],
        meta: pageMeta({ total: 1 }),
      });
      mockSetPlanActive.mockRejectedValueOnce(new Error(SECRETO));
      render(<PlanCatalogPanel canEdit />);

      await user.click(await editPlanButton('Hogar 300'));
      await user.click(await screen.findByRole('button', { name: 'Activar' }));

      expect(
        (await screen.findAllByText('No pudimos activar el plan. Inténtalo de nuevo.')).length,
      ).toBeGreaterThan(0);
      expect(screen.queryByText(SECRETO)).not.toBeInTheDocument();
    });

    it('si falla al guardar el precio muestra su aviso, sin el texto del servidor', async () => {
      const user = userEvent.setup();
      mockGetPlan.mockResolvedValue(buildPlan({ activeContractsCount: 0 }));
      mockSetPlanPrice.mockRejectedValueOnce(new Error(SECRETO));
      render(<PlanCatalogPanel canEdit canEditPrice />);

      await user.click(await editPlanButton('Hogar 300'));
      await user.click(await screen.findByRole('button', { name: 'Cambiar precio' }));
      await user.type(await screen.findByLabelText(/Precio nuevo/), '99900');
      await user.click(screen.getByRole('button', { name: /^Guardar precio/ }));

      expect(await screen.findByText('No se guardó el precio')).toBeInTheDocument();
      expect(screen.queryByText(SECRETO)).not.toBeInTheDocument();
    });

    it('si falla la relectura del plan, el aviso de desactivar va sin conteo y no bloquea', async () => {
      const user = userEvent.setup();
      mockGetPlan.mockRejectedValueOnce(new Error(SECRETO));
      render(<PlanCatalogPanel canEdit />);

      await user.click(await editPlanButton('Hogar 300'));
      await user.click(await screen.findByRole('button', { name: 'Desactivar' }));

      expect(
        await screen.findByText(/No pudimos contar los contratos activos/),
      ).toBeInTheDocument();
      expect(screen.queryByText(/\d+ contratos activos lo tienen/)).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /^Desactivar plan/ }));
      await waitFor(() => expect(mockSetPlanActive).toHaveBeenCalledWith('plan-1', false));
    });

    it('si falla la relectura del plan, el aviso de precio va sin conteo', async () => {
      const user = userEvent.setup();
      mockGetPlan.mockRejectedValueOnce(new Error(SECRETO));
      render(<PlanCatalogPanel canEdit canEditPrice />);

      await user.click(await editPlanButton('Hogar 300'));
      await user.click(await screen.findByRole('button', { name: 'Cambiar precio' }));
      await user.type(await screen.findByLabelText(/Precio nuevo/), '99900');
      await user.click(screen.getByRole('button', { name: /^Guardar precio/ }));

      expect(
        await screen.findByText(/No pudimos contar los contratos activos/),
      ).toBeInTheDocument();
      expect(mockSetPlanPrice).not.toHaveBeenCalled();
    });
  });

  it('con solo el permiso de precios no hay «Nuevo plan» y se guarda solo el precio', async () => {
    mockGetPlans.mockResolvedValue({ data: [withVat()], meta: pageMeta({ total: 1 }) });
    mockGetPlan.mockResolvedValue(withVat());
    const user = userEvent.setup();
    render(<PlanCatalogPanel canEdit={false} canEditPrice />);

    await planInTable('Hogar 300');
    expect(screen.queryByRole('button', { name: 'Nuevo plan' })).not.toBeInTheDocument();
    await user.click(await editPlanButton('Hogar 300'));
    await user.click(await screen.findByRole('button', { name: 'Cambiar precio' }));
    await user.type(await screen.findByLabelText(/Precio nuevo/), '99900');
    await user.click(screen.getByRole('button', { name: /^Guardar precio/ }));
    await user.click(await screen.findByRole('button', { name: 'Aplicar el precio nuevo' }));

    await waitFor(() => expect(mockSetPlanPrice).toHaveBeenCalledTimes(1));
    expect(mockUpdatePlan).not.toHaveBeenCalled();
    expect(mockCreatePlan).not.toHaveBeenCalled();
  });

  it('las marcas de datos pendientes vuelven a la página 1 al cambiar', async () => {
    mockSearchParams = new URLSearchParams('page=3&size=10&missingPrice=1');
    mockGetPlans.mockResolvedValue({
      data: [buildPlan({ basePrice: null, currentPrice: null })],
      meta: pageMeta({ total: 30, totalPages: 3, page: 3, limit: 10 }),
    });
    render(<PlanCatalogPanel canEdit />);

    await planInTable('Hogar 300');
    fireEvent.click(screen.getByRole('button', { name: 'Sin precio vigente' }));

    await waitFor(() => {
      const last = mockGetPlans.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(last).toEqual(expect.objectContaining({ page: 1 }));
      expect(last).not.toHaveProperty('missingPrice', true);
    });
    const href = String(mockReplace.mock.calls.at(-1)?.[0] ?? '');
    expect(href).not.toContain('page=3');
    expect(href).not.toContain('missingPrice');
  });

  it('una marca activa cuenta como filtro: «Limpiar filtros» la quita', async () => {
    mockSearchParams = new URLSearchParams('missingVatConcept=1');
    mockGetPlans.mockResolvedValue({ data: [], meta: pageMeta({ total: 0 }) });
    render(<PlanCatalogPanel canEdit />);

    fireEvent.click((await screen.findAllByRole('button', { name: 'Limpiar filtros' }))[0]!);

    await waitFor(() => {
      const last = mockGetPlans.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(last).not.toHaveProperty('missingVatConcept', true);
    });
    expect(String(mockReplace.mock.calls.at(-1)?.[0] ?? '')).not.toContain('missingVatConcept');
  });
  describe('gestionar tecnologías', () => {
    const STORAGE_KEY = 'iwana.portal.commercial.plan-technology-options:isp-demo';
    const stored = () => JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]') as string[];

    beforeEach(() => {
      window.localStorage.setItem('iwana.portal.tenant-slug', 'isp-demo');
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(['GPON', 'HFC', 'Radio Enlace']));
      mockGetPlans.mockResolvedValue({ data: [withVat()], meta: pageMeta({ total: 1 }) });
    });

    async function openManager(user: ReturnType<typeof userEvent.setup>) {
      render(<PlanCatalogPanel canEdit />);
      await user.click(await editPlanButton('Hogar 300'));
      await user.click(await screen.findByText('Gestionar tecnologías'));
    }

    it('agrega una tecnología nueva: queda guardada, elegida en el plan y el campo se limpia', async () => {
      const user = userEvent.setup();
      await openManager(user);

      await user.type(screen.getByLabelText('Nueva tecnología'), '  EPON  ');
      await user.click(screen.getByRole('button', { name: 'Agregar' }));

      expect(stored()).toEqual(expect.arrayContaining(['EPON', 'GPON', 'HFC', 'Radio Enlace']));
      expect(screen.getByRole('button', { name: 'Usar tecnología EPON' })).toBeInTheDocument();
      expect(screen.getByLabelText('Nueva tecnología')).toHaveValue('');
      expect(screen.getByRole('combobox', { name: 'Tecnología' })).toHaveTextContent('EPON');
    });

    it('rechaza FTTH al agregar y no lo guarda', async () => {
      const user = userEvent.setup();
      await openManager(user);

      await user.type(screen.getByLabelText('Nueva tecnología'), 'ftth');
      await user.click(screen.getByRole('button', { name: 'Agregar' }));

      // El aviso sale en el panel de la página y en el formulario abierto.
      expect(
        (await screen.findAllByText('FTTH ya no está disponible como tecnología comercial.'))
          .length,
      ).toBeGreaterThan(0);
      expect(stored()).not.toContain('ftth');
      expect(stored()).toEqual(['GPON', 'HFC', 'Radio Enlace']);
    });

    it('renombra una tecnología: reemplaza la anterior en la lista guardada', async () => {
      const user = userEvent.setup();
      await openManager(user);

      await user.click(screen.getByRole('button', { name: 'Editar tecnología HFC' }));
      const draft = screen.getByRole('textbox', { name: 'Editar tecnología HFC' });
      await user.clear(draft);
      await user.type(draft, 'HFC DOCSIS');
      await user.click(screen.getByRole('button', { name: 'Guardar tecnología HFC' }));

      expect(stored()).toEqual(['GPON', 'HFC DOCSIS', 'Radio Enlace']);
      expect(screen.queryByRole('button', { name: 'Usar tecnología HFC' })).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Usar tecnología HFC DOCSIS' }),
      ).toBeInTheDocument();
    });

    it('cancelar la edición deja la lista como estaba; FTTH tampoco entra al renombrar', async () => {
      const user = userEvent.setup();
      await openManager(user);

      await user.click(screen.getByRole('button', { name: 'Editar tecnología HFC' }));
      await user.click(screen.getByRole('button', { name: 'Cancelar edición de tecnología HFC' }));
      expect(screen.getByRole('button', { name: 'Usar tecnología HFC' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Editar tecnología HFC' }));
      const draft = screen.getByRole('textbox', { name: 'Editar tecnología HFC' });
      await user.clear(draft);
      await user.type(draft, 'FTTH');
      await user.click(screen.getByRole('button', { name: 'Guardar tecnología HFC' }));

      // El aviso sale en el panel de la página y en el formulario abierto.
      expect(
        (await screen.findAllByText('FTTH ya no está disponible como tecnología comercial.'))
          .length,
      ).toBeGreaterThan(0);
      expect(stored()).toEqual(['GPON', 'HFC', 'Radio Enlace']);
    });

    it('elimina una tecnología sin uso; la que usa un plan activo no se puede eliminar', async () => {
      const user = userEvent.setup();
      await openManager(user);

      expect(screen.getByRole('button', { name: 'Eliminar tecnología GPON' })).toBeDisabled();
      expect(
        screen.getByRole('button', {
          name: 'Por qué no se puede eliminar la tecnología GPON',
        }),
      ).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Eliminar tecnología Radio Enlace' }));

      expect(stored()).toEqual(['GPON', 'HFC']);
      expect(
        screen.queryByRole('button', { name: 'Usar tecnología Radio Enlace' }),
      ).not.toBeInTheDocument();
    });
  });

  describe('lectura del catálogo', () => {
    it('si falla la carga avisa sin el texto del servidor y «Reintentar» recupera el listado', async () => {
      const user = userEvent.setup();
      mockGetPlans.mockRejectedValueOnce(new Error('detalle-interno'));
      render(<PlanCatalogPanel canEdit />);

      expect(await screen.findByText('No fue posible cargar planes')).toBeInTheDocument();
      expect(
        screen.getByText('No fue posible cargar el catálogo de planes. Intenta de nuevo.'),
      ).toBeInTheDocument();
      expect(screen.queryByText('detalle-interno')).not.toBeInTheDocument();

      mockGetPlans.mockResolvedValue({ data: [buildPlan()], meta: pageMeta({ total: 1 }) });
      await user.click(screen.getByRole('button', { name: 'Reintentar' }));

      expect(await planInTable('Hogar 300')).toBeInTheDocument();
      expect(screen.queryByText('No fue posible cargar planes')).not.toBeInTheDocument();
    });

    it('sin acceso al catálogo (403) lo dice con su propio mensaje', async () => {
      // El doble de `ApiError` de este archivo no asigna `status`: se fija como lo haría el cliente real.
      const denied = Object.assign(new ApiError(403, 'FORBIDDEN', 'Forbidden'), { status: 403 });
      mockGetPlans.mockRejectedValueOnce(denied);
      render(<PlanCatalogPanel canEdit />);

      expect(
        await screen.findByText('No tienes acceso para consultar el catálogo de planes.'),
      ).toBeInTheDocument();
    });

    it('si la página pedida ya no existe va a la última y lo avisa', async () => {
      mockSearchParams = new URLSearchParams('page=5');
      mockGetPlans.mockResolvedValueOnce({
        data: [],
        meta: pageMeta({ total: 30, totalPages: 2, page: 5 }),
      });
      mockGetPlans.mockResolvedValue({
        data: [buildPlan()],
        meta: pageMeta({ total: 30, totalPages: 2, page: 2 }),
      });
      render(<PlanCatalogPanel canEdit />);

      expect(
        await screen.findByText('Esa página ya no existe. Mostrando la última página disponible.'),
      ).toBeInTheDocument();
      await waitFor(() => expect(String(mockReplace.mock.calls.at(-1)?.[0])).toContain('page=2'));
      expect(await planInTable('Hogar 300')).toBeInTheDocument();
    });
  });

  describe('diálogo de precio', () => {
    const priced = () =>
      buildPlan({
        vatConcept: Object.values(VatConcept)[0] as PlanCatalogItem['vatConcept'],
        activeContractsCount: 0,
      });

    async function openPriceDialog(user: ReturnType<typeof userEvent.setup>) {
      mockGetPlans.mockResolvedValue({ data: [priced()], meta: pageMeta({ total: 1 }) });
      mockGetPlan.mockResolvedValue(priced());
      render(<PlanCatalogPanel canEdit canEditPrice />);
      await user.click(await editPlanButton('Hogar 300'));
      await user.click(await screen.findByRole('button', { name: 'Cambiar precio' }));
      return screen.findByLabelText(/Precio nuevo/);
    }

    it('un precio vacío o igual al vigente se rechaza en el campo y no se envía', async () => {
      const user = userEvent.setup();
      const field = await openPriceDialog(user);

      await user.click(screen.getByRole('button', { name: /^Guardar precio/ }));
      expect(await screen.findByText('Escribe el precio nuevo.')).toBeInTheDocument();

      await user.type(field, '89900');
      await user.click(screen.getByRole('button', { name: /^Guardar precio/ }));
      expect(
        await screen.findByText('El precio nuevo debe ser distinto del vigente.'),
      ).toBeInTheDocument();
      expect(mockSetPlanPrice).not.toHaveBeenCalled();
    });

    it('si el servidor responde 409 por precio idéntico lo dice en el campo', async () => {
      const user = userEvent.setup();
      mockSetPlanPrice.mockRejectedValueOnce(
        Object.assign(new Error('conflicto'), { status: 409 }),
      );
      const field = await openPriceDialog(user);

      await user.type(field, '99900');
      await user.click(screen.getByRole('button', { name: /^Guardar precio/ }));

      expect(
        await screen.findByText('El precio nuevo debe ser distinto del vigente.'),
      ).toBeInTheDocument();
      expect(screen.queryByText('No se guardó el precio')).not.toBeInTheDocument();
    });

    it('«Cancelar» cierra el diálogo sin enviar el precio', async () => {
      const user = userEvent.setup();
      const field = await openPriceDialog(user);

      await user.type(field, '99900');
      await user.click(screen.getByRole('button', { name: 'Cancelar' }));

      await waitFor(() => expect(screen.queryByLabelText(/Precio nuevo/)).not.toBeInTheDocument());
      expect(mockSetPlanPrice).not.toHaveBeenCalled();
    });
  });

  describe('guardar cambios de un plan', () => {
    const withVat = () =>
      buildPlan({
        vatConcept: Object.values(VatConcept)[0] as PlanCatalogItem['vatConcept'],
        activeContractsCount: 0,
      });

    beforeEach(() => {
      mockGetPlans.mockResolvedValue({ data: [withVat()], meta: pageMeta({ total: 1 }) });
    });

    it('envía solo lo que cambió y avisa que se guardó', async () => {
      const user = userEvent.setup();
      render(<PlanCatalogPanel canEdit />);

      await user.click(await editPlanButton('Hogar 300'));
      const name = await screen.findByLabelText('Nombre del plan');
      await user.clear(name);
      await user.type(name, 'Hogar 500');
      await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

      await waitFor(() => expect(mockUpdatePlan).toHaveBeenCalledTimes(1));
      expect(mockUpdatePlan).toHaveBeenCalledWith('plan-1', { name: 'Hogar 500' });
      expect(mockSetPlanPrice).not.toHaveBeenCalled();
      expect(await screen.findByText('Cambios guardados en «Hogar 500».')).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('sin cambios no llama a la API y cierra con el aviso', async () => {
      const user = userEvent.setup();
      render(<PlanCatalogPanel canEdit />);

      await user.click(await editPlanButton('Hogar 300'));
      await user.click(await screen.findByRole('button', { name: 'Guardar cambios' }));

      expect(await screen.findByText('Cambios guardados en «Hogar 300».')).toBeInTheDocument();
      expect(mockUpdatePlan).not.toHaveBeenCalled();
      expect(mockSetPlanPrice).not.toHaveBeenCalled();
    });

    it('si el servidor rechaza el guardado muestra el aviso y deja el panel abierto', async () => {
      const user = userEvent.setup();
      mockUpdatePlan.mockRejectedValueOnce(new Error('detalle-interno'));
      render(<PlanCatalogPanel canEdit />);

      await user.click(await editPlanButton('Hogar 300'));
      const name = await screen.findByLabelText('Nombre del plan');
      await user.clear(name);
      await user.type(name, 'Hogar 500');
      await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

      expect(await screen.findByText('No fue posible guardar el plan')).toBeInTheDocument();
      expect(
        screen.getAllByText('No fue posible guardar el plan. Intenta de nuevo.').length,
      ).toBeGreaterThan(0);
      expect(screen.queryByText('detalle-interno')).not.toBeInTheDocument();
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('crear un plan sin concepto de cobro lo pide y no llama a la API', async () => {
      const user = userEvent.setup();
      render(<PlanCatalogPanel canEdit />);

      await user.click((await screen.findAllByRole('button', { name: 'Nuevo plan' }))[0]!);
      await user.type(await screen.findByLabelText('Nombre del plan'), 'Plan nuevo');
      await user.click(screen.getByRole('button', { name: 'Crear plan' }));

      expect(
        (await screen.findAllByText('Selecciona el concepto de cobro para crear el plan.')).length,
      ).toBeGreaterThan(0);
      expect(mockCreatePlan).not.toHaveBeenCalled();
    });
  });
});
