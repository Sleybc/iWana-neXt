import { render, screen } from '@testing-library/react';
import { LowStockList } from './LowStockList';

jest.mock('@/lib/api-client', () => ({
  inventoryApi: {
    stockOverview: () =>
      Promise.resolve({
        data: [
          {
            id: 'item-1',
            sku: 'CAB-01',
            name: 'Cable UTP',
            minimumStock: '20.00',
            available: '18.00',
            level: 'below-minimum',
          },
          {
            id: 'item-2',
            sku: 'ONU-01',
            name: 'ONU',
            minimumStock: '2.00',
            available: '0.00',
            level: 'out',
          },
        ],
        meta: { total: 2 },
      }),
  },
}));

describe('LowStockList', () => {
  it('la cifra de cada producto se lee como disponible', async () => {
    render(<LowStockList refreshKey={0} onViewReplenishment={jest.fn()} />);

    expect(await screen.findByText('18 disponibles')).toBeInTheDocument();
    // Puede haber unidades instaladas: lo que no hay es disponible.
    expect(screen.getByText('Sin disponible')).toBeInTheDocument();
  });
});
