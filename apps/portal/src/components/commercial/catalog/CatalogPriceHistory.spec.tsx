import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CustomerSegment } from '@iwana/shared';
import type { CommercialPriceHistoryEntry } from '@/lib/api-client';
import { CatalogPriceHistory } from './CatalogPriceSection';

const mockGetPriceHistory = jest.fn();

jest.mock('@/lib/api-client', () => ({
  commercialApi: {
    getPriceHistory: (...args: unknown[]) => mockGetPriceHistory(...args),
  },
}));

function entry(overrides: Partial<CommercialPriceHistoryEntry>): CommercialPriceHistoryEntry {
  return {
    id: 'p-actual',
    itemId: 'item-1',
    customerSegment: CustomerSegment.RESIDENTIAL,
    basePrice: '109900.00',
    installationFee: '0.00',
    validFrom: '2026-11-26T05:00:00.000Z',
    validTo: null,
    isCurrent: true,
    ...overrides,
  };
}

const previous = entry({
  id: 'p-previo',
  basePrice: '99900.00',
  installationFee: '50000.00',
  validFrom: '2026-05-30T05:00:00.000Z',
  validTo: '2026-11-26T05:00:00.000Z',
  isCurrent: false,
});

const baseProps = {
  itemId: 'item-1',
  name: 'Plan Fibra 500',
  kind: 'plan' as const,
  timeZone: 'America/Bogota',
};

describe('CatalogPriceHistory', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetPriceHistory.mockResolvedValue([entry({}), previous]);
  });

  it('mientras lee muestra el esqueleto como ocupado y pide el historial del ítem', async () => {
    let resolve: (rows: CommercialPriceHistoryEntry[]) => void = () => undefined;
    mockGetPriceHistory.mockReturnValue(new Promise((done) => (resolve = done)));

    const { container } = render(<CatalogPriceHistory {...baseProps} />);

    expect(screen.getByRole('heading', { name: 'Historial de precios' })).toBeInTheDocument();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(mockGetPriceHistory).toHaveBeenCalledWith('item-1');

    resolve([entry({})]);
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('plan: tabla con instalación, un solo «Vigente» y fechas del día de la empresa', async () => {
    render(<CatalogPriceHistory {...baseProps} />);

    const table = await screen.findByRole('table', {
      name: 'Historial de precios de Plan Fibra 500',
    });
    expect(within(table).getByRole('columnheader', { name: 'Instalación' })).toBeInTheDocument();
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    // Más reciente primero.
    expect(rows[0]).toHaveTextContent('Sin cargo');
    expect(rows[0]).toHaveTextContent('26 nov 2026');
    expect(rows[0]).toHaveTextContent('Vigente');
    expect(rows[1]).toHaveTextContent('30 may 2026');
    expect(rows[1]).toHaveTextContent('26 nov 2026');
    expect(within(table).getAllByText('Vigente')).toHaveLength(1);
  });

  it('la lista de tarjetas (bajo md) trae los mismos datos con su etiqueta', async () => {
    render(<CatalogPriceHistory {...baseProps} />);

    const list = await screen.findByRole('list', {
      name: 'Historial de precios de Plan Fibra 500',
    });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Instalación');
    expect(items[0]).toHaveTextContent('Sin cargo');
    expect(items[1]).toHaveTextContent('$ 50.000');
    expect(items[1]).toHaveTextContent('Hasta');
  });

  it('producto o servicio: sin columna de instalación', async () => {
    render(<CatalogPriceHistory {...baseProps} kind="product" name="Router WiFi 6" />);

    const table = await screen.findByRole('table', {
      name: 'Historial de precios de Router WiFi 6',
    });
    expect(
      within(table).queryByRole('columnheader', { name: 'Instalación' }),
    ).not.toBeInTheDocument();
    expect(table).not.toHaveTextContent('Sin cargo');
  });

  it('solo el precio base y un único vigente aunque haya dos marcados', async () => {
    mockGetPriceHistory.mockResolvedValue([
      entry({ id: 'corp', customerSegment: CustomerSegment.CORPORATE, basePrice: '250000.00' }),
      entry({ id: 'a', isCurrent: true }),
      previous,
      entry({
        id: 'b',
        isCurrent: true,
        validFrom: '2026-01-01T05:00:00.000Z',
        basePrice: '70000.00',
      }),
    ]);
    render(<CatalogPriceHistory {...baseProps} />);

    const table = await screen.findByRole('table');
    expect(screen.getByText('Precio para todos los clientes, sin IVA.')).toBeInTheDocument();
    expect(table).not.toHaveTextContent('250.000');
    expect(within(table).getAllByText('Vigente')).toHaveLength(1);
    expect(within(table).getAllByRole('row')).toHaveLength(4);
  });

  it('entrega el inicio del precio vigente y vuelve a pedir el historial al cambiar `refreshKey`', async () => {
    const onCurrentSince = jest.fn();
    const { rerender } = render(
      <CatalogPriceHistory {...baseProps} refreshKey={0} onCurrentSince={onCurrentSince} />,
    );
    await screen.findByRole('table');
    expect(onCurrentSince).toHaveBeenLastCalledWith('2026-11-26T05:00:00.000Z');

    mockGetPriceHistory.mockResolvedValue([
      entry({ id: 'nuevo', basePrice: '119900.00', validFrom: '2026-12-16T05:00:00.000Z' }),
    ]);
    rerender(<CatalogPriceHistory {...baseProps} refreshKey={1} onCurrentSince={onCurrentSince} />);

    await waitFor(() => expect(mockGetPriceHistory).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(onCurrentSince).toHaveBeenLastCalledWith('2026-12-16T05:00:00.000Z'),
    );
  });

  it('sin precio vigente entrega `null` al bloque de precio', async () => {
    const onCurrentSince = jest.fn();
    mockGetPriceHistory.mockResolvedValue([{ ...previous }]);
    render(<CatalogPriceHistory {...baseProps} onCurrentSince={onCurrentSince} />);

    await screen.findByRole('table');
    expect(onCurrentSince).toHaveBeenLastCalledWith(null);
  });

  it('sin precios registrados dice «Aún no hay precios registrados.» y no pinta tabla', async () => {
    mockGetPriceHistory.mockResolvedValue([]);
    render(<CatalogPriceHistory {...baseProps} />);

    expect(await screen.findByText('Aún no hay precios registrados.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('si la lectura falla avisa y «Volver a cargar» recupera el historial', async () => {
    const user = userEvent.setup();
    mockGetPriceHistory.mockRejectedValueOnce(new Error('network'));
    render(<CatalogPriceHistory {...baseProps} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No pudimos cargar el historial de precios.',
    );
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Volver a cargar' }));

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mockGetPriceHistory).toHaveBeenCalledTimes(2);
  });

  it('sin la zona de la empresa las fechas dicen que no están disponibles, no una fecha inventada', async () => {
    render(<CatalogPriceHistory {...baseProps} timeZone={null} />);

    const table = await screen.findByRole('table');
    expect(within(table).getAllByText('Fecha no disponible').length).toBeGreaterThanOrEqual(2);
  });
});
