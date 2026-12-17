import { screen, waitFor, within } from '@testing-library/react';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import { pressVeil } from '@/test-utils/layer-veil';
import userEvent from '@testing-library/user-event';
import { AdditionalServicesPanel } from './AdditionalServicesPanel';
import { EMPTY_LIST_META } from '@/lib/list-meta';

const mockGetAdditionalServices = jest.fn();
const mockCreateAdditionalService = jest.fn();
const mockUpdateAdditionalService = jest.fn();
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
  useSearchParams: () => new URLSearchParams('tab=services'),
}));

jest.mock('@/lib/api-client', () => ({
  commercialApi: {
    getAdditionalServices: (...args: unknown[]) => mockGetAdditionalServices(...args),
    createAdditionalService: (...args: unknown[]) => mockCreateAdditionalService(...args),
    updateAdditionalService: (...args: unknown[]) => mockUpdateAdditionalService(...args),
    setAdditionalServiceActive: (...args: unknown[]) => mockSetActive(...args),
    setAdditionalServicePrice: (...args: unknown[]) => mockSetPrice(...args),
    getPriceHistory: (...args: unknown[]) => mockGetPriceHistory(...args),
  },
  COMMERCIAL_LIST_PAGE_SIZE: 20,
}));

const sampleService = {
  id: 'srv-1',
  name: 'IP pública',
  description: 'Servicio recurrente para clientes empresariales',
  chargeType: 'RECURRING',
  basePrice: 78000,
  installationFee: 0,
  isActive: true,
  createdAt: '2026-05-01T10:00:00.000Z',
  updatedAt: '2026-05-02T11:00:00.000Z',
};

/** `DataList` duplica el listado bajo `md` (en jsdom las dos vistas están en el árbol): se consulta la tabla. */
const serviceTable = async () =>
  within(await screen.findByRole('table', { name: 'Servicios del catálogo' }));

const openLink = async () => (await serviceTable()).findByRole('button', { name: /IP pública/ });

describe('AdditionalServicesPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetAdditionalServices.mockResolvedValue({
      data: [sampleService],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    mockCreateAdditionalService.mockResolvedValue(undefined);
    mockUpdateAdditionalService.mockResolvedValue(undefined);
    mockSetActive.mockResolvedValue(undefined);
    mockSetPrice.mockResolvedValue(undefined);
    mockGetPriceHistory.mockResolvedValue([]);
  });

  it('el nombre abre el panel; no hay lápiz ni «Eliminar»', async () => {
    render(<AdditionalServicesPanel canEdit />);

    expect(await screen.findByRole('button', { name: 'Agregar servicio' })).toBeInTheDocument();
    expect(await openLink()).toHaveAccessibleName('Abrir el servicio IP pública');
    expect(screen.queryByRole('button', { name: /Editar servicio/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Eliminar/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/irreversible/i)).not.toBeInTheDocument();
  });

  it('«Desactivar» pide confirmar con foco en «Cancelar» y llama al PATCH de estado', async () => {
    const user = userEvent.setup();
    render(<AdditionalServicesPanel canEdit />);

    await user.click(await openLink());
    await user.click(await screen.findByRole('button', { name: 'Desactivar' }));

    const cancel = await screen.findByRole('button', { name: 'Cancelar' });
    expect(mockSetActive).not.toHaveBeenCalled();
    await waitFor(() => expect(cancel).toHaveFocus());
    await user.click(screen.getByRole('button', { name: /^Desactivar servicio/ }));
    await waitFor(() => expect(mockSetActive).toHaveBeenCalledWith('srv-1', false));
  });

  it('«Cambiar precio» envía el precio nuevo junto con la instalación vigente', async () => {
    const user = userEvent.setup();
    mockGetAdditionalServices.mockResolvedValue({
      data: [{ ...sampleService, installationFee: 25000 }],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    render(<AdditionalServicesPanel canEdit canEditPrice />);

    await user.click(await openLink());
    await user.click(await screen.findByRole('button', { name: 'Cambiar precio' }));
    await user.type(await screen.findByLabelText(/Precio nuevo/), '99000');
    await user.click(screen.getByRole('button', { name: /^Guardar precio/ }));

    await waitFor(() =>
      expect(mockSetPrice).toHaveBeenCalledWith('srv-1', {
        basePrice: 99000,
        installationFee: 25000,
      }),
    );
    expect(mockGetPriceHistory).not.toHaveBeenCalled();
  });

  it('con solo prices.read el panel es de solo lectura y pide el historial', async () => {
    const user = userEvent.setup();
    render(<AdditionalServicesPanel canEdit={false} canEditPrice={false} canReadPrices />);

    const link = (await serviceTable()).getByRole('button', { name: /IP pública/ });
    expect(link).toHaveAccessibleName('Ver el servicio IP pública');
    await user.click(link);

    expect(await screen.findByText('Solo lectura')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Desactivar' })).not.toBeInTheDocument();
    await waitFor(() => expect(mockGetPriceHistory).toHaveBeenCalledWith('srv-1'));
  });

  it('ofrece reintentar cuando falla la carga inicial', async () => {
    const user = userEvent.setup();
    mockGetAdditionalServices.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({
      data: [sampleService],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });

    render(<AdditionalServicesPanel canEdit />);

    expect(await screen.findByText('No fue posible cargar servicios')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));

    expect(await (await serviceTable()).findByText('IP pública')).toBeInTheDocument();
  });

  it('envía charge al servidor al filtrar tipo de cargo', async () => {
    const user = userEvent.setup();
    render(<AdditionalServicesPanel canEdit />);

    expect(await (await serviceTable()).findByText('IP pública')).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Tipo de cobro' }));
    await user.click(await screen.findByRole('option', { name: /Recurrente/i }));

    await waitFor(() => {
      expect(
        mockGetAdditionalServices.mock.calls.some((call) => call[0]?.charge === 'RECURRING'),
      ).toBe(true);
    });
  });

  it('ADR-120: solo catalog.manage o solo pricing.manage no crean', async () => {
    const { unmount } = render(<AdditionalServicesPanel canEdit canEditPrice={false} />);
    expect(await openLink()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Agregar servicio/ })).not.toBeInTheDocument();
    unmount();

    render(<AdditionalServicesPanel canEdit={false} canEditPrice />);
    expect(await openLink()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Agregar servicio/ })).not.toBeInTheDocument();
  });

  it('al editar, el guardado no envía precio ni estado; la instalación nueva va con el cobro vigente', async () => {
    const user = userEvent.setup();
    render(<AdditionalServicesPanel canEdit canEditPrice />);

    await user.click(await openLink());
    const fee = await screen.findByLabelText(/Cargo de instalación/);
    await user.clear(fee);
    await user.type(fee, '15000');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(mockUpdateAdditionalService).toHaveBeenCalledTimes(1));
    const dto = mockUpdateAdditionalService.mock.calls[0][1] as Record<string, unknown>;
    expect(dto).not.toHaveProperty('basePrice');
    expect(dto).not.toHaveProperty('installationFee');
    expect(dto).not.toHaveProperty('isActive');
    await waitFor(() =>
      expect(mockSetPrice).toHaveBeenCalledWith('srv-1', {
        basePrice: 78000,
        installationFee: 15000,
      }),
    );
  });

  describe('guarda del velo (§3.16, req. 5)', () => {
    async function openEditPeek() {
      const user = userEvent.setup();
      render(<AdditionalServicesPanel canEdit />);
      await user.click(await openLink());
      await screen.findByRole('dialog', { name: 'IP pública' });
      return user;
    }

    it('sin cambios el velo cierra el panel', async () => {
      await openEditPeek();
      pressVeil();
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'IP pública' })).not.toBeInTheDocument(),
      );
    });

    it('con un campo tocado el velo no cierra el panel', async () => {
      const user = await openEditPeek();
      await user.type(screen.getByLabelText(/^Nombre/), '1');
      pressVeil();
      expect(screen.getByRole('dialog', { name: 'IP pública' })).toBeInTheDocument();
    });
  });
});

describe('AdditionalServicesPanel · fallos de estado y precio', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetAdditionalServices.mockResolvedValue({
      data: [sampleService],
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
    render(<AdditionalServicesPanel canEdit />);

    await user.click(await openLink());
    await user.click(await screen.findByRole('button', { name: 'Desactivar' }));
    await user.click(await screen.findByRole('button', { name: /^Desactivar servicio/ }));

    expect(
      await screen.findByText('No pudimos desactivar el servicio. Inténtalo de nuevo.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(SECRETO)).not.toBeInTheDocument();
    expect((await serviceTable()).getByRole('button', { name: /IP pública/ })).toBeInTheDocument();
  });

  it('si falla al activar muestra su mensaje, sin el texto del servidor', async () => {
    const user = userEvent.setup();
    mockSetActive.mockRejectedValueOnce(new Error(SECRETO));
    mockGetAdditionalServices.mockResolvedValue({
      data: [{ ...sampleService, isActive: false }],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    render(<AdditionalServicesPanel canEdit />);

    await user.click(await openLink());
    await user.click(await screen.findByRole('button', { name: 'Activar' }));

    expect(
      await screen.findByText('No pudimos activar el servicio. Inténtalo de nuevo.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(SECRETO)).not.toBeInTheDocument();
  });

  it('si falla al guardar el precio muestra su aviso y no el texto del servidor', async () => {
    const user = userEvent.setup();
    mockSetPrice.mockRejectedValueOnce(new Error(SECRETO));
    render(<AdditionalServicesPanel canEdit canEditPrice />);

    await user.click(await openLink());
    await user.click(await screen.findByRole('button', { name: /Cambiar precio|Definir precio/ }));
    await user.type(await screen.findByLabelText(/Precio nuevo/), '99000');
    await user.click(screen.getByRole('button', { name: /^Guardar precio/ }));

    expect(await screen.findByText('No se guardó el precio')).toBeInTheDocument();
    expect(screen.queryByText(SECRETO)).not.toBeInTheDocument();
  });
});
