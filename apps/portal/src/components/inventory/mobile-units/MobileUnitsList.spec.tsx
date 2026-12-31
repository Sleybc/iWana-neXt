import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { inventoryApi } from '@/lib/api-client';
import { emptyPageListMeta } from '@/lib/list-meta';
import { managedUnit, readOnlyUnit } from './mobile-unit.fixture';
import { MobileUnitsList } from './MobileUnitsList';

jest.mock('next/navigation', () => {
  const router = { push: jest.fn(), replace: jest.fn() };
  const params = new URLSearchParams();
  return {
    useRouter: () => router,
    usePathname: () => '/dashboard/inventory',
    useSearchParams: () => params,
  };
});
jest.mock('@/lib/api-client', () => ({ inventoryApi: { mobileUnits: { list: jest.fn() } } }));

const list = inventoryApi.mobileUnits.list as jest.Mock;
const response = (data: unknown[]) => ({
  data,
  meta: emptyPageListMeta({ total: data.length, totalPages: data.length ? 1 : 0 }),
  indicators: { active: 4, withPendingDeliveries: 1, withDifference: 0, withOpenHandover: 0 },
});

describe('MobileUnitsList', () => {
  beforeEach(() => jest.clearAllMocks());

  it('con solo lectura muestra responsable y vehículo, sin auxiliares ni alta', async () => {
    list.mockResolvedValue(response([readOnlyUnit]));
    render(<MobileUnitsList canManage={false} onCreate={jest.fn()} />);

    const card = await screen.findByRole('article', { name: 'Unidad 01' });
    expect(within(card).getByText('Persona Responsable')).toBeInTheDocument();
    expect(within(card).getByText('Pendiente de confirmar')).toBeInTheDocument();
    expect(within(card).queryByText('Auxiliares')).not.toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Unidad 01' })).toHaveAttribute(
      'href',
      '/dashboard/inventory?tab=mobile-units&unit=unit-1',
    );
    expect(screen.queryByRole('button', { name: 'Crear unidad' })).not.toBeInTheDocument();
  });

  it('con gestión nombra a los auxiliares', async () => {
    list.mockResolvedValue(response([managedUnit]));
    render(<MobileUnitsList canManage onCreate={jest.fn()} />);

    const card = await screen.findByRole('article', { name: 'Unidad 01' });
    expect(within(card).getByText('Auxiliares').nextElementSibling).toHaveTextContent(
      'Persona Auxiliar',
    );
    expect(screen.getByRole('button', { name: 'Crear unidad' })).toBeInTheDocument();
  });

  it('explica el vacío', async () => {
    list.mockResolvedValue(response([]));
    render(<MobileUnitsList canManage onCreate={jest.fn()} />);

    expect(await screen.findByText('Aún no hay unidades móviles')).toBeInTheDocument();
  });

  it('cada tarjeta de indicador filtra la lista', async () => {
    const user = userEvent.setup();
    const { useRouter } = jest.requireMock('next/navigation');
    list.mockResolvedValue(response([readOnlyUnit]));
    render(<MobileUnitsList canManage={false} onCreate={jest.fn()} />);

    await user.click(await screen.findByRole('button', { name: /Con diferencia/ }));

    expect(useRouter().replace).toHaveBeenCalledWith(
      expect.stringContaining('units.status=WITH_DIFFERENCE'),
      expect.anything(),
    );
  });

  it('avisa si no carga', async () => {
    list.mockRejectedValue(new Error('red'));
    render(<MobileUnitsList canManage onCreate={jest.fn()} />);

    expect(await screen.findByText('No pudimos cargar las unidades móviles.')).toBeInTheDocument();
  });
});
