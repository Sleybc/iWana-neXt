import { fireEvent, render, screen } from '@testing-library/react';
import { StockCustodySection } from './StockCustodySection';

const custodySummaryMock = jest.fn();

jest.mock('@/lib/api-client', () => ({
  inventoryApi: { custodySummary: (params: unknown) => custodySummaryMock(params) },
}));

const record = {
  locationId: 'loc-tech',
  name: 'Bodega móvil 3',
  type: 'MOBILE_TECHNICIAN',
  responsibleRefId: 'user-1',
  serializedUnits: 2,
  quantityProducts: 1,
  oldestSince: null,
};
const response = (data: unknown[], total = data.length) => ({ data, meta: { total } });

describe('StockCustodySection', () => {
  beforeEach(() => jest.clearAllMocks());

  it('nombra al técnico, admite fecha desconocida y no marca antigüedad', async () => {
    custodySummaryMock.mockResolvedValue(response([record], 4));
    const onReturn = jest.fn();
    render(
      <StockCustodySection
        refreshKey={0}
        userLabelById={new Map([['user-1', 'Técnico Norte']])}
        canManage
        onReturn={onReturn}
      />,
    );

    expect(await screen.findByRole('article', { name: 'Técnico Norte' })).toHaveTextContent(
      'Sin fecha registrada',
    );
    expect(screen.queryByText(/Más de 20 días/)).not.toBeInTheDocument();
    expect(screen.getByText('Mostrando 1 de 4 técnicos.')).toBeInTheDocument();

    expect(screen.getByRole('link', { name: 'Ver la unidad de Técnico Norte' })).toHaveAttribute(
      'href',
      '/dashboard/inventory?tab=mobile-units&unit=loc-tech',
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Trasladar de vuelta lo que tiene Técnico Norte' }),
    );
    expect(onReturn).toHaveBeenCalledWith(record);
  });

  it('sin permiso no ofrece el traslado y usa el nombre de la bodega de respaldo', async () => {
    custodySummaryMock.mockResolvedValue(response([record]));
    render(<StockCustodySection refreshKey={0} canManage={false} onReturn={jest.fn()} />);

    expect(await screen.findByRole('article', { name: 'Bodega móvil 3' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Trasladar de vuelta/ })).not.toBeInTheDocument();
  });

  it('avisa el fallo y reintenta', async () => {
    custodySummaryMock.mockRejectedValueOnce(new Error('x')).mockResolvedValue(response([]));
    render(<StockCustodySection refreshKey={0} canManage onReturn={jest.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));

    expect(
      await screen.findByText('Ningún técnico tiene existencias en custodia'),
    ).toBeInTheDocument();
  });
});
