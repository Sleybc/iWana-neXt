import { fireEvent, render, screen } from '@testing-library/react';
import { InventoryResponsibleType, SerializedAssetStatus } from '@iwana/shared';
import type { InventoryDashboardSummary } from '@/lib/api-client';
import { InventoryDashboard } from './InventoryDashboard';
import { INVENTORY_ESTIMATED_VALUE_LABEL } from './inventory-labels';
import { setCanReadCosts } from './inventory-costs.test-double';

jest.mock('@/components/access-control/permissions-context', () =>
  require('./inventory-costs.test-double').permissionsContextDouble(),
);

afterEach(() => setCanReadCosts(true));

const summary: InventoryDashboardSummary = {
  itemsCount: 3,
  locationsCount: 2,
  serializedAssetsCount: 9,
  balancesCount: 5,
  totalOnHand: 17,
  estimatedTotalValue: 2_500_000,
  balancesByLocation: [
    {
      locationId: 'loc-1',
      locationCode: 'BOD-01',
      locationName: 'Bodega principal',
      totalOnHand: 10,
      uniqueItems: 2,
    },
  ],
  balancesByCategory: [
    {
      categoryId: 'cat-cpe',
      categoryCodePrefix: 'CPE',
      categoryName: 'CPE',
      totalOnHand: 8,
      uniqueItems: 1,
      estimatedValue: 1_200_000,
    },
  ],
  serializedAssetsByStatus: [{ status: SerializedAssetStatus.AVAILABLE, count: 2 }],
  serializedAssetsByResponsibleType: [
    { responsibleType: InventoryResponsibleType.WAREHOUSE, count: 2 },
  ],
  stockIndicators: {
    products: 12,
    productsWithStock: 10,
    belowMinimum: 3,
    outOfStock: 1,
    serializedInWarehouses: 4,
    serializedWithTechnicians: 2,
  },
};

const HREF = '/dashboard/inventory?tab=stock&stock.level=below-minimum';

const view = (props: Partial<React.ComponentProps<typeof InventoryDashboard>> = {}) => (
  <InventoryDashboard summary={summary} belowMinimumHref={HREF} {...props} />
);

const card = (label: string) =>
  screen.getByText(label).closest('article, a') as unknown as HTMLElement;

const grid = () => screen.getByRole('group', { name: 'Indicadores del inventario' });

const spaced = (text: string) => text.replace(/\u00a0/g, ' ');

describe('InventoryDashboard', () => {
  it('muestra el valor estimado abreviado, completo en la línea, y su nota (CA-F4-05)', () => {
    render(view());

    expect(spaced(card('Valor estimado').textContent!)).toContain('$ 2,5 M');
    expect(card('Valor estimado')).toHaveTextContent('2.500.000');
    expect(
      screen.getByText(new RegExp(`^${INVENTORY_ESTIMATED_VALUE_LABEL}: basado en el costo`)),
    ).toHaveTextContent('Estimación operativa, no contable ni fiscal.');
  });

  it('bajo cien mil va completo y la línea dice de dónde sale', () => {
    render(view({ summary: { ...summary, estimatedTotalValue: 99_999 } }));

    expect(spaced(card('Valor estimado').textContent!)).toContain('$ 99.999');
    expect(card('Valor estimado')).toHaveTextContent('Según costo promedio');
  });

  it('reparte el valor en las tres categorías mayores y «Las demás» suma la cifra', () => {
    const category = (categoryId: string, estimatedValue: number) => ({
      ...summary.balancesByCategory[0]!,
      categoryId,
      categoryName: categoryId,
      estimatedValue,
    });
    render(
      view({
        summary: {
          ...summary,
          balancesByCategory: [
            category('Cuarta', 100_000),
            category('Segunda', 500_000),
            category('Primera', 900_000),
            category('Tercera', 300_000),
          ],
        },
      }),
    );

    const name = screen.getByRole('img', { name: /Valor estimado por categoría/ });
    expect(spaced(name.getAttribute('aria-label')!)).toBe(
      'Valor estimado por categoría: Primera $ 900.000, Segunda $ 500.000, Tercera $ 300.000, Las demás $ 800.000',
    );
  });

  it('con valor 0 pinta la pista vacía y la cifra «$ 0»', () => {
    render(view({ summary: { ...summary, estimatedTotalValue: 0, balancesByCategory: [] } }));

    expect(spaced(card('Valor estimado').textContent!)).toContain('$ 0');
    expect(
      spaced(
        screen
          .getByRole('img', { name: /Valor estimado por categoría/ })
          .getAttribute('aria-label')!,
      ),
    ).toBe('Valor estimado por categoría: Total $ 0');
  });

  it('sin resto no pinta «Las demás»', () => {
    render(
      view({
        summary: {
          ...summary,
          estimatedTotalValue: 900_000,
          balancesByCategory: [{ ...summary.balancesByCategory[0]!, estimatedValue: 900_000 }],
        },
      }),
    );

    expect(
      screen.getByRole('img', { name: /Valor estimado por categoría/ }).getAttribute('aria-label'),
    ).not.toContain('Las demás');
  });

  it('cargando mantiene la nota del valor', () => {
    render(view({ summary: null, isLoading: true }));

    expect(screen.getByText(/basado en el costo/)).toBeInTheDocument();
  });

  it.each([
    ['cifra negativa', { estimatedTotalValue: -1_000 }],
    ['sin categorías con cifra', { balancesByCategory: [] }],
    [
      'una categoría negativa',
      {
        balancesByCategory: [
          { ...summary.balancesByCategory[0]!, categoryId: 'a', estimatedValue: 900_000 },
          { ...summary.balancesByCategory[0]!, categoryId: 'b', estimatedValue: -1 },
        ],
      },
    ],
  ])('con %s no pinta reparto del valor', (_case, change) => {
    render(view({ summary: { ...summary, ...change } }));

    expect(screen.queryByRole('img', { name: /Valor estimado/ })).not.toBeInTheDocument();
  });

  it('expone los cuatro indicadores con las cifras agregadas del servidor', () => {
    render(view());

    expect(grid().children).toHaveLength(4);
    expect(card('Con existencia')).toHaveTextContent('10De 12 productos');
    expect(card('Bajo mínimo')).toHaveTextContent('1 sin disponible');
    expect(card('Equipos con serial')).toHaveTextContent('62 con técnicos');
    expect(
      screen.getByRole('img', {
        name: 'Productos por existencia: Con existencia 10, Sin existencia 2',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('img', {
        name: 'Bajo mínimo por disponibilidad: Con disponible 2, Sin disponible 1',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Equipos por ubicación: En bodegas 4, Con técnicos 2' }),
    ).toBeInTheDocument();
  });

  it('dice «Ninguno sin disponible» cuando no falta ninguno', () => {
    render(
      view({
        summary: { ...summary, stockIndicators: { ...summary.stockIndicators, outOfStock: 0 } },
      }),
    );

    expect(card('Bajo mínimo')).toHaveTextContent('Ninguno sin disponible');
  });

  it('solo «Bajo mínimo» enlaza, a Existencias con ese filtro', () => {
    render(view());

    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', HREF);
    expect(links[0]).toHaveAccessibleName(/^Ir a Existencias bajo mínimo: /);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it.each([
    ['nunca llegó', { summary: null }],
    ['falló la relectura', { failed: true }],
  ])('si %s, las cuatro dicen «Sin dato» con reintento y sin nota', (_case, props) => {
    const onRetry = jest.fn();
    render(view({ ...props, onRetry }));

    expect(screen.getAllByText('Sin dato')).toHaveLength(4);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByText(/basado en el costo/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Volver a cargar Bajo mínimo' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('InventoryDashboard · sin permiso de costos', () => {
  it.each([
    ['con datos', { summary: { ...summary, estimatedTotalValue: null } }],
    ['cargando', { summary: null, isLoading: true }],
    ['sin lectura', { summary: null }],
  ])('%s quita la tarjeta de valor y reparte en tres columnas', (_case, props) => {
    setCanReadCosts(false);
    render(view(props));

    expect(grid().children).toHaveLength(3);
    expect(grid()).toHaveClass('@min-[40rem]:grid-cols-3');
    expect(grid()).not.toHaveClass('@min-[40rem]:grid-cols-4');
    expect(screen.queryByText('Valor estimado')).not.toBeInTheDocument();
    expect(screen.queryByText(/\$|NaN/)).not.toBeInTheDocument();
    expect(screen.queryByText(/basado en el costo/)).not.toBeInTheDocument();
  });
});
