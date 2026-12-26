import { fireEvent, render, screen, within } from '@testing-library/react';
import { StockLocationStatus, StockLocationType } from '@iwana/shared';
import type { StockBalanceRecord, StockLocationRecord } from '@/lib/api-client';
import { EMPTY_LOCATION_LIST_FILTERS } from './location-list-filters';
import { StockLocationsPanel } from './StockLocationsPanel';

const location = (id: string, name: string, type: StockLocationType) =>
  ({
    id,
    code: id.toUpperCase(),
    name,
    type,
    status: StockLocationStatus.ACTIVE,
    responsibleRefId: null,
    maxCapacity: '10.00',
  }) as StockLocationRecord;

const locations = [
  location('main', 'Bodega principal', StockLocationType.MAIN_WAREHOUSE),
  location('tech', 'Móvil norte', StockLocationType.MOBILE_TECHNICIAN),
  location('scrap', 'Descarte', StockLocationType.SCRAP),
];
const balances = [
  { locationId: 'main', quantityOnHand: '9.00', quantityReserved: '2.00' } as StockBalanceRecord,
];

describe('StockLocationsPanel', () => {
  it('muestra ocupación y comprometido, y abre Existencias por bodega o por técnicos', () => {
    const onViewStock = jest.fn();
    render(
      <StockLocationsPanel locations={locations} balances={balances} onViewStock={onViewStock} />,
    );
    const table = within(screen.getByRole('table', { name: 'Bodegas' }));

    expect(table.getByText('9 / 10 (90 %)')).toBeInTheDocument();
    expect(table.getByText('2 reservadas')).toBeInTheDocument();
    fireEvent.click(table.getByRole('button', { name: 'Ver existencias de Bodega principal' }));
    fireEvent.click(table.getByRole('button', { name: 'Ver existencias de Móvil norte' }));
    expect(onViewStock.mock.calls).toEqual([['main'], ['custody']]);
    expect(
      table.queryByRole('button', { name: 'Ver existencias de Descarte' }),
    ).not.toBeInTheDocument();
  });

  it('con existencias sin cargar avisa «Ocupación parcial» y permite cargar más (ADR-064)', () => {
    const onLoadMoreBalances = jest.fn();
    const view = render(
      <StockLocationsPanel
        locations={locations}
        balances={balances}
        balancesHasMore
        onLoadMoreBalances={onLoadMoreBalances}
      />,
    );

    expect(screen.getByText('Ocupación parcial')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cargar más existencias' }));
    expect(onLoadMoreBalances).toHaveBeenCalledTimes(1);

    view.rerender(<StockLocationsPanel locations={locations} balances={balances} />);
    expect(screen.queryByText('Ocupación parcial')).not.toBeInTheDocument();
  });

  it('conserva el filtro «Solo con material» y ofrece limpiar sin resultados', () => {
    const onFiltersChange = jest.fn();
    const view = render(
      <StockLocationsPanel
        locations={locations}
        balances={balances}
        filters={EMPTY_LOCATION_LIST_FILTERS}
        onFiltersChange={onFiltersChange}
      />,
    );

    fireEvent.click(screen.getByRole('checkbox', { name: 'Solo con material' }));
    expect(onFiltersChange).toHaveBeenLastCalledWith({
      ...EMPTY_LOCATION_LIST_FILTERS,
      onlyWithStock: true,
    });

    view.rerender(
      <StockLocationsPanel
        locations={[]}
        balances={[]}
        filters={{ ...EMPTY_LOCATION_LIST_FILTERS, search: 'zzz' }}
        onFiltersChange={onFiltersChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
    expect(onFiltersChange).toHaveBeenLastCalledWith(EMPTY_LOCATION_LIST_FILTERS);
  });
});
