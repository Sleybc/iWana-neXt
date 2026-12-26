import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { StockOverviewRecord } from '@iwana/shared';
import { StockBreakdown } from './StockBreakdown';

const stockBreakdownMock = jest.fn();
const listAssetsMock = jest.fn();

jest.mock('@/lib/api-client', () => ({
  inventoryApi: {
    stockBreakdown: (id: string) => stockBreakdownMock(id),
    listAssets: (params: unknown) => listAssetsMock(params),
  },
}));

const record: StockOverviewRecord = {
  id: 'item-1',
  sku: 'ONU-01',
  name: 'ONU',
  category: { id: 'cat-1', name: 'Equipos' },
  controlMode: 'SERIAL',
  unitOfMeasure: 'UNIT',
  onHand: '9.00',
  reserved: '1.00',
  available: '8.00',
  unavailable: '0.00',
  locationOnHand: null,
  minimumStock: '1.00',
  reorderPoint: '2.00',
  level: 'ok',
};

const asset = (index: number) => ({ id: `asset-${index}`, serialNumber: `SN-${index}` });
const page = (...indexes: number[]) => ({ data: indexes.map(asset), meta: { total: 9 } });

const openButtons = () => screen.queryAllByRole('button', { name: /^Ver ficha del equipo/ });

describe('StockBreakdown', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    stockBreakdownMock.mockResolvedValue({
      itemId: 'item-1',
      onHand: '9.00',
      reserved: '1.00',
      available: '8.00',
      unavailable: '0.00',
      locations: [],
    });
  });

  const renderBreakdown = () =>
    render(<StockBreakdown record={record} refreshKey={0} onOpenAsset={jest.fn()} />);

  it('dice el disponible del total cuando hay comprometido', async () => {
    listAssetsMock.mockResolvedValue(page(1));
    renderBreakdown();

    expect(await screen.findByText('8 disponibles ·')).toBeInTheDocument();
    expect(screen.getByText('1 reservada')).toBeInTheDocument();
  });

  it('explica lo no disponible donde no es evidente y cuadra las cifras del total', async () => {
    const location = (id: string, name: string, group: string, unavailable: string) => ({
      id,
      code: id,
      name,
      type: group === 'other' ? 'REPAIR' : 'MAIN_WAREHOUSE',
      group,
      responsibleRefId: null,
      onHand: '4.00',
      reserved: '0.00',
      available: '0.00',
      unavailable,
    });
    stockBreakdownMock.mockResolvedValue({
      itemId: 'item-1',
      onHand: '8.00',
      reserved: '0.00',
      available: '3.00',
      unavailable: '5.00',
      locations: [
        location('a', 'Bodega principal', 'warehouse', '1.00'),
        location('b', 'Taller', 'other', '4.00'),
      ],
    });
    listAssetsMock.mockResolvedValue(page(1));
    renderBreakdown();

    expect(await screen.findByText('1 no disponible')).toBeInTheDocument();
    expect(screen.getByText('No cuentan como disponibles')).toBeInTheDocument();
    expect(screen.queryByText('4 no disponibles')).not.toBeInTheDocument();
    expect(screen.getByText('3 disponibles ·')).toBeInTheDocument();
    expect(screen.getByText('5 no disponibles')).toBeInTheDocument();
  });

  it('marca los equipos en pruebas o en reparación, que no cuentan como disponibles', async () => {
    listAssetsMock.mockResolvedValue({
      data: [
        { ...asset(1), currentStatus: 'IN_TESTING', currentLocationId: 'bod' },
        { ...asset(2), currentStatus: 'AVAILABLE', currentLocationId: 'bod' },
        { ...asset(3), currentStatus: 'IN_REPAIR', currentLocationId: 'bod' },
      ],
      meta: { total: 3 },
    });
    stockBreakdownMock.mockResolvedValue({
      itemId: 'item-1',
      onHand: '2.00',
      reserved: '0.00',
      available: '1.00',
      unavailable: '1.00',
      locations: [
        {
          id: 'bod',
          code: 'BOD-01',
          name: 'Bodega',
          type: 'MAIN_WAREHOUSE',
          group: 'warehouse',
          responsibleRefId: null,
          onHand: '2.00',
          reserved: '0.00',
          available: '1.00',
          unavailable: '1.00',
        },
      ],
    });
    renderBreakdown();

    expect(await screen.findByText('Bodega · En pruebas')).toBeInTheDocument();
    expect(screen.getByText('1 no disponible', { selector: 'span.block' })).toBeInTheDocument();
    expect(screen.getAllByText(/En pruebas/)).toHaveLength(1);
    expect(screen.getByText('Bodega · En reparación')).toBeInTheDocument();
  });

  it('marca el equipo dañado aunque figure disponible', async () => {
    listAssetsMock.mockResolvedValue({
      data: [
        { ...asset(1), currentStatus: 'AVAILABLE', condition: 'DAMAGED' },
        { ...asset(2), currentStatus: 'AVAILABLE', condition: 'NEW' },
      ],
      meta: { total: 2 },
    });
    renderBreakdown();

    expect(await screen.findByText('SN-1')).toBeInTheDocument();
    expect(screen.getAllByText('Dañado')).toHaveLength(1);
  });

  it('pide los equipos por páginas, los acumula sin repetir y enfoca el primero nuevo', async () => {
    const user = userEvent.setup();
    // La segunda página repite uno de la primera: el orden del servidor puede moverse entre lecturas.
    listAssetsMock
      .mockResolvedValueOnce(page(1, 2, 3, 4))
      .mockResolvedValueOnce(page(4, 5, 6, 7))
      .mockRejectedValueOnce(new Error('red'))
      .mockResolvedValueOnce(page(8));
    renderBreakdown();

    await user.click(await screen.findByRole('button', { name: 'Mostrar 4 más (quedan 5)' }));
    expect(await screen.findByRole('button', { name: 'Ver ficha del equipo SN-5' })).toHaveFocus();
    expect(openButtons()).toHaveLength(7);

    // Una página que falla conserva lo ya cargado y se puede reintentar.
    await user.click(screen.getByRole('button', { name: 'Mostrar 2 más (quedan 2)' }));
    const retry = await screen.findByRole('button', { name: 'Reintentar' });
    expect(openButtons()).toHaveLength(7);
    await user.click(retry);
    expect(await screen.findByRole('button', { name: 'Ver ficha del equipo SN-8' })).toHaveFocus();
    expect(openButtons()).toHaveLength(8);
    expect(screen.queryByRole('button', { name: /^Mostrar/ })).not.toBeInTheDocument();

    // El tamaño no crece: el servidor rechaza más de 100.
    expect(listAssetsMock.mock.calls.map(([params]) => [params.page, params.limit])).toEqual([
      [1, 4],
      [2, 4],
      [3, 4],
      [3, 4],
    ]);
    const list = within(screen.getByRole('region', { name: 'Desglose de ONU' }));
    expect(list.getAllByText('SN-4')).toHaveLength(1);
  });
});
