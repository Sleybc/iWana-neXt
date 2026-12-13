import { screen, waitFor, within } from '@testing-library/react';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import { pressVeil } from '@/test-utils/layer-veil';
import userEvent from '@testing-library/user-event';
import { AdditionalServicesPanel } from './AdditionalServicesPanel';
import { EMPTY_LIST_META } from '@/lib/list-meta';

const mockGetAdditionalServices = jest.fn();
const mockCreateAdditionalService = jest.fn();
const mockUpdateAdditionalService = jest.fn();
const mockDeleteAdditionalService = jest.fn();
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
    deleteAdditionalService: (...args: unknown[]) => mockDeleteAdditionalService(...args),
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

describe('AdditionalServicesPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetAdditionalServices.mockResolvedValue({
      data: [sampleService],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    mockCreateAdditionalService.mockResolvedValue(undefined);
    mockUpdateAdditionalService.mockResolvedValue(undefined);
    mockDeleteAdditionalService.mockResolvedValue(undefined);
  });

  it('muestra acciones compactas accesibles para editar y eliminar servicios', async () => {
    render(<AdditionalServicesPanel canEdit />);

    await waitFor(() => {
      expect(mockGetAdditionalServices).toHaveBeenCalled();
    });

    expect(await screen.findByRole('button', { name: 'Agregar servicio' })).toBeInTheDocument();
    expect(
      await (await serviceTable()).findByRole('button', { name: 'Editar servicio IP pública' }),
    ).toBeInTheDocument();
    expect(
      (await serviceTable()).getByRole('button', { name: 'Eliminar servicio IP pública' }),
    ).toBeInTheDocument();
  });

  it('mantiene el catálogo visible si falla la eliminación', async () => {
    const user = userEvent.setup();
    mockDeleteAdditionalService.mockRejectedValueOnce(new Error('fail'));

    render(<AdditionalServicesPanel canEdit />);

    expect(await (await serviceTable()).findByText('IP pública')).toBeInTheDocument();

    await user.click(
      (await serviceTable()).getByRole('button', { name: 'Eliminar servicio IP pública' }),
    );
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));

    expect(await screen.findByText('No fue posible eliminar')).toBeInTheDocument();
    expect((await serviceTable()).getAllByText('IP pública').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('No fue posible cargar servicios')).not.toBeInTheDocument();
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

  it('ADR-120: solo catalog.manage no crea; solo pricing.manage no elimina ni crea', async () => {
    const { unmount } = render(<AdditionalServicesPanel canEdit canEditPrice={false} />);
    expect(
      await (await serviceTable()).findByRole('button', { name: 'Editar servicio IP pública' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Agregar servicio/ })).not.toBeInTheDocument();
    unmount();

    render(<AdditionalServicesPanel canEdit={false} canEditPrice />);
    expect(
      await (await serviceTable()).findByRole('button', { name: 'Editar servicio IP pública' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Agregar servicio/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Eliminar servicio/ })).not.toBeInTheDocument();
  });

  it('ADR-120: con solo pricing.manage el guardado envía solo el precio', async () => {
    const user = userEvent.setup();
    render(<AdditionalServicesPanel canEdit={false} canEditPrice />);

    await user.click(
      await (await serviceTable()).findByRole('button', { name: 'Editar servicio IP pública' }),
    );
    const price = await screen.findByLabelText(/Precio base/);
    await user.clear(price);
    await user.type(price, '99000');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(mockUpdateAdditionalService).toHaveBeenCalledTimes(1));
    const dto = mockUpdateAdditionalService.mock.calls[0][1] as Record<string, unknown>;
    expect(Object.keys(dto).sort()).toEqual(['basePrice', 'installationFee']);
    expect(dto.basePrice).toBe(99000);
  });

  describe('guarda del velo (§3.16, req. 5)', () => {
    async function openEditPeek() {
      const user = userEvent.setup();
      render(<AdditionalServicesPanel canEdit />);
      await user.click(
        await (await serviceTable()).findByRole('button', { name: 'Editar servicio IP pública' }),
      );
      await screen.findByRole('dialog', { name: 'Editar servicio' });
      return user;
    }

    it('sin cambios el velo cierra el panel', async () => {
      await openEditPeek();
      pressVeil();
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Editar servicio' })).not.toBeInTheDocument(),
      );
    });

    it('con un campo tocado el velo no cierra el panel', async () => {
      const user = await openEditPeek();
      await user.type(screen.getByLabelText(/Precio base/), '1');
      pressVeil();
      expect(screen.getByRole('dialog', { name: 'Editar servicio' })).toBeInTheDocument();
    });
  });
});
