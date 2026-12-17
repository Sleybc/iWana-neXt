import { screen, waitFor, within } from '@testing-library/react';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import { pressVeil } from '@/test-utils/layer-veil';
import userEvent from '@testing-library/user-event';
import { AdditionalProductsPanel } from './AdditionalProductsPanel';
import { EMPTY_LIST_META } from '@/lib/list-meta';

const mockGetAdditionalProducts = jest.fn();
const mockCreateAdditionalProduct = jest.fn();
const mockUpdateAdditionalProduct = jest.fn();
const mockSetActive = jest.fn();
const mockSetPrice = jest.fn();
const mockGetPriceHistory = jest.fn();
const mockReplace = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { replace: mockReplace });
  })(),
  usePathname: () => '/dashboard/commercial',
  useSearchParams: () => new URLSearchParams('tab=products'),
}));

jest.mock('@/lib/api-client', () => ({
  commercialApi: {
    getAdditionalProducts: (...args: unknown[]) => mockGetAdditionalProducts(...args),
    createAdditionalProduct: (...args: unknown[]) => mockCreateAdditionalProduct(...args),
    updateAdditionalProduct: (...args: unknown[]) => mockUpdateAdditionalProduct(...args),
    setAdditionalProductActive: (...args: unknown[]) => mockSetActive(...args),
    setAdditionalProductPrice: (...args: unknown[]) => mockSetPrice(...args),
    getPriceHistory: (...args: unknown[]) => mockGetPriceHistory(...args),
  },
  COMMERCIAL_LIST_PAGE_SIZE: 20,
}));

const sampleProduct = {
  id: 'prod-1',
  name: 'Router WiFi 6',
  description: 'Equipo empresarial',
  category: 'NETWORKING',
  isLoan: false,
  requiresInventory: true,
  isActive: true,
  installationFee: 50000,
  createdAt: '2026-05-01T10:00:00.000Z',
  updatedAt: '2026-05-02T11:00:00.000Z',
};

/** `DataList` duplica el listado bajo `md` (en jsdom las dos vistas están en el árbol): se consulta la tabla. */
const productTable = async () =>
  within(await screen.findByRole('table', { name: 'Productos del catálogo' }));

const openLink = async () => (await productTable()).findByRole('button', { name: /Router WiFi 6/ });

describe('AdditionalProductsPanel · estado y precio', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetAdditionalProducts.mockResolvedValue({
      data: [sampleProduct],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    mockSetActive.mockResolvedValue(undefined);
    mockSetPrice.mockResolvedValue(undefined);
    mockUpdateAdditionalProduct.mockResolvedValue(undefined);
    mockGetPriceHistory.mockResolvedValue([]);
  });

  it('el nombre abre el panel; no hay lápiz ni «Eliminar»', async () => {
    render(<AdditionalProductsPanel canEdit />);

    expect(await screen.findByRole('button', { name: 'Agregar producto' })).toBeInTheDocument();
    expect(await openLink()).toHaveAccessibleName('Abrir el producto Router WiFi 6');
    expect(screen.queryByRole('button', { name: /Editar producto/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Eliminar/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/irreversible/i)).not.toBeInTheDocument();
  });

  it('«Desactivar» pide confirmar con foco en «Cancelar» y llama al PATCH de estado', async () => {
    const user = userEvent.setup();
    render(<AdditionalProductsPanel canEdit />);

    await user.click(await openLink());
    await user.click(await screen.findByRole('button', { name: 'Desactivar' }));

    const cancel = await screen.findByRole('button', { name: 'Cancelar' });
    expect(mockSetActive).not.toHaveBeenCalled();
    await waitFor(() => expect(cancel).toHaveFocus());

    await user.click(screen.getByRole('button', { name: /^Desactivar producto/ }));
    await waitFor(() => expect(mockSetActive).toHaveBeenCalledWith('prod-1', false));
  });

  it('«Activar» no pide confirmación', async () => {
    const user = userEvent.setup();
    mockGetAdditionalProducts.mockResolvedValue({
      data: [{ ...sampleProduct, isActive: false }],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    render(<AdditionalProductsPanel canEdit />);

    await user.click(await openLink());
    await user.click(await screen.findByRole('button', { name: 'Activar' }));

    await waitFor(() => expect(mockSetActive).toHaveBeenCalledWith('prod-1', true));
  });

  it('«Cambiar precio» envía el precio nuevo y no se pide historial sin prices.read', async () => {
    const user = userEvent.setup();
    render(<AdditionalProductsPanel canEdit canEditPrice />);

    await user.click(await openLink());
    await user.click(await screen.findByRole('button', { name: /Cambiar precio|Definir precio/ }));
    await user.type(await screen.findByLabelText(/Precio nuevo/), '99000');
    await user.click(screen.getByRole('button', { name: /^Guardar precio/ }));

    await waitFor(() =>
      expect(mockSetPrice).toHaveBeenCalledWith('prod-1', {
        basePrice: 99000,
        installationFee: 50000,
      }),
    );
    expect(mockGetPriceHistory).not.toHaveBeenCalled();
  });

  it('con prices.read pide el historial del producto', async () => {
    const user = userEvent.setup();
    render(<AdditionalProductsPanel canEdit canReadPrices />);

    await user.click(await openLink());
    await waitFor(() => expect(mockGetPriceHistory).toHaveBeenCalledWith('prod-1'));
  });

  it('con solo prices.read el panel es de solo lectura y solo se puede cerrar', async () => {
    const user = userEvent.setup();
    render(<AdditionalProductsPanel canEdit={false} canEditPrice={false} canReadPrices />);

    const link = (await productTable()).getByRole('button', { name: /Router WiFi 6/ });
    expect(link).toHaveAccessibleName('Ver el producto Router WiFi 6');
    await user.click(link);

    expect(await screen.findByText('Solo lectura')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Desactivar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).not.toBeInTheDocument();
  });
});

describe('AdditionalProductsPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetAdditionalProducts.mockResolvedValue({
      data: [sampleProduct],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    mockCreateAdditionalProduct.mockResolvedValue(undefined);
    mockUpdateAdditionalProduct.mockResolvedValue(undefined);
  });

  it('ofrece reintentar cuando falla la carga inicial', async () => {
    const user = userEvent.setup();
    mockGetAdditionalProducts.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({
      data: [sampleProduct],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });

    render(<AdditionalProductsPanel canEdit />);

    expect(
      await screen.findByText('No fue posible cargar productos adicionales'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Reintentar' }));

    expect(await (await productTable()).findByText('Router WiFi 6')).toBeInTheDocument();
  });

  it('filtra categoría con chips y no expone select de categoría en toolbar', async () => {
    render(<AdditionalProductsPanel canEdit />);

    expect(await screen.findByRole('button', { name: /Todas/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Red/i })).toBeInTheDocument();
    expect(screen.queryByLabelText('Categoría')).not.toBeInTheDocument();
  });

  it('envía category al servidor al filtrar por chip', async () => {
    const user = userEvent.setup();
    render(<AdditionalProductsPanel canEdit />);

    expect(await (await productTable()).findByText('Router WiFi 6')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Red/i }));

    await waitFor(() => {
      expect(
        mockGetAdditionalProducts.mock.calls.some((call) => call[0]?.category === 'NETWORKING'),
      ).toBe(true);
    });
  });

  it('ADR-064: envía sort al servidor y no reordena solo la página local', async () => {
    const user = userEvent.setup();
    render(<AdditionalProductsPanel canEdit />);

    await waitFor(() => {
      expect(mockGetAdditionalProducts).toHaveBeenCalledWith(
        expect.objectContaining({ sort: 'ACTIVE_NAME', limit: 20 }),
      );
    });

    await user.click(await screen.findByRole('combobox', { name: 'Orden' }));
    await user.click(await screen.findByRole('option', { name: 'Recientes primero' }));

    await waitFor(() => {
      expect(
        mockGetAdditionalProducts.mock.calls.some(
          (call) => call[0]?.sort === 'RECENTLY_UPDATED' && call[0]?.cursor === undefined,
        ),
      ).toBe(true);
    });
  });

  it('reinicia el cursor en memoria al cambiar un filtro URL', async () => {
    const user = userEvent.setup();
    mockGetAdditionalProducts
      .mockResolvedValueOnce({
        data: [sampleProduct],
        meta: { ...EMPTY_LIST_META, nextCursor: 'cursor-products-2', total: 2 },
      })
      .mockResolvedValueOnce({
        data: [sampleProduct],
        meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
      });

    render(<AdditionalProductsPanel canEdit />);

    expect(await screen.findByRole('button', { name: 'Cargar más' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Red/i }));

    await waitFor(() => {
      expect(
        mockGetAdditionalProducts.mock.calls.some(
          (call) => call[0]?.category === 'NETWORKING' && call[0]?.cursor === undefined,
        ),
      ).toBe(true);
    });
    expect(mockReplace).toHaveBeenCalled();
  });

  it('ADR-120: solo catalog.manage o solo pricing.manage no crean', async () => {
    const { unmount } = render(<AdditionalProductsPanel canEdit canEditPrice={false} />);
    expect(await openLink()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Agregar producto/ })).not.toBeInTheDocument();
    unmount();

    render(<AdditionalProductsPanel canEdit={false} canEditPrice />);
    expect(await openLink()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Agregar producto/ })).not.toBeInTheDocument();
  });

  it('al editar, el guardado no envía precio ni estado (van aparte)', async () => {
    const user = userEvent.setup();
    render(<AdditionalProductsPanel canEdit />);

    await user.click(await openLink());
    const name = await screen.findByLabelText(/^Nombre/);
    await user.type(name, ' X');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(mockUpdateAdditionalProduct).toHaveBeenCalledTimes(1));
    const dto = mockUpdateAdditionalProduct.mock.calls[0][1] as Record<string, unknown>;
    expect(dto).not.toHaveProperty('basePrice');
    expect(dto).not.toHaveProperty('isActive');
  });

  describe('guarda del velo (§3.16, req. 5)', () => {
    async function openEditPeek() {
      const user = userEvent.setup();
      render(<AdditionalProductsPanel canEdit />);
      await user.click(await openLink());
      await screen.findByRole('dialog', { name: 'Router WiFi 6' });
      return user;
    }

    it('sin cambios el velo cierra el panel', async () => {
      await openEditPeek();
      pressVeil();
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Router WiFi 6' })).not.toBeInTheDocument(),
      );
    });

    it('con un campo tocado el velo no cierra el panel', async () => {
      const user = await openEditPeek();
      await user.type(screen.getByLabelText(/^Nombre/), '1');
      pressVeil();
      expect(screen.getByRole('dialog', { name: 'Router WiFi 6' })).toBeInTheDocument();
    });
  });
});

describe('AdditionalProductsPanel · fallos de estado y precio', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetAdditionalProducts.mockResolvedValue({
      data: [sampleProduct],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    mockSetActive.mockResolvedValue(undefined);
    mockSetPrice.mockResolvedValue(undefined);
    mockGetPriceHistory.mockResolvedValue([]);
  });

  const SECRETO = 'detalle-interno-del-servidor';

  it('si falla al desactivar muestra su mensaje, sin el texto del servidor, y el catálogo sigue visible', async () => {
    const user = userEvent.setup();
    mockSetActive.mockRejectedValueOnce(new Error(SECRETO));
    render(<AdditionalProductsPanel canEdit />);

    await user.click(await openLink());
    await user.click(await screen.findByRole('button', { name: 'Desactivar' }));
    await user.click(await screen.findByRole('button', { name: /^Desactivar producto/ }));

    expect(
      await screen.findByText('No pudimos desactivar el producto. Inténtalo de nuevo.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(SECRETO)).not.toBeInTheDocument();
    expect(
      (await productTable()).getByRole('button', { name: /Router WiFi 6/ }),
    ).toBeInTheDocument();
  });

  it('si falla al activar muestra su mensaje, sin el texto del servidor', async () => {
    const user = userEvent.setup();
    mockSetActive.mockRejectedValueOnce(new Error(SECRETO));
    mockGetAdditionalProducts.mockResolvedValue({
      data: [{ ...sampleProduct, isActive: false }],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    render(<AdditionalProductsPanel canEdit />);

    await user.click(await openLink());
    await user.click(await screen.findByRole('button', { name: 'Activar' }));

    expect(
      await screen.findByText('No pudimos activar el producto. Inténtalo de nuevo.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(SECRETO)).not.toBeInTheDocument();
  });

  it('si falla al guardar el precio muestra su aviso y no el texto del servidor', async () => {
    const user = userEvent.setup();
    mockSetPrice.mockRejectedValueOnce(new Error(SECRETO));
    render(<AdditionalProductsPanel canEdit canEditPrice />);

    await user.click(await openLink());
    await user.click(await screen.findByRole('button', { name: /Cambiar precio|Definir precio/ }));
    await user.type(await screen.findByLabelText(/Precio nuevo/), '99000');
    await user.click(screen.getByRole('button', { name: /^Guardar precio/ }));

    expect(await screen.findByText('No se guardó el precio')).toBeInTheDocument();
    expect(screen.queryByText(SECRETO)).not.toBeInTheDocument();
  });
});
