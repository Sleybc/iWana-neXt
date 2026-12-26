import { fireEvent, render, screen } from '@testing-library/react';
import { InventoryResponsibleType, SerializedAssetStatus } from '@iwana/shared';
import type { InventoryDashboardSummary } from '@/lib/api-client';
import { InventoryDashboard } from './InventoryDashboard';
import {
  formatInventoryCurrency,
  INVENTORY_ESTIMATED_VALUE_HELP_TEXT,
  INVENTORY_ESTIMATED_VALUE_LABEL,
} from './inventory-labels';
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

const card = (label: string) => screen.getByText(label).closest('article') as HTMLElement;

describe('InventoryDashboard', () => {
  it('muestra la tarjeta de valor estimado de inventario (CA-F4-05)', () => {
    render(<InventoryDashboard summary={summary} />);

    expect(screen.getByText(INVENTORY_ESTIMATED_VALUE_LABEL)).toBeInTheDocument();
    expect(screen.getByText(INVENTORY_ESTIMATED_VALUE_HELP_TEXT)).toBeInTheDocument();
    // La cifra va en su propio texto: lleva el paso menor que la hace caber a cuatro columnas.
    const estimatedValue = screen.getByText(
      (_, element) =>
        element?.childElementCount === 0 &&
        element.textContent === formatInventoryCurrency(2_500_000),
    );
    expect(estimatedValue).toBeInTheDocument();
    expect(estimatedValue).toHaveClass('tabular-nums');
  });

  it('expone los cuatro indicadores con las cifras agregadas del servidor', () => {
    render(<InventoryDashboard summary={summary} />);

    expect(screen.getAllByRole('article')).toHaveLength(4);
    expect(card('Productos con existencia')).toHaveTextContent('10');
    expect(card('Productos con existencia')).toHaveTextContent('De 12 en el catálogo');
    expect(card('Bajo mínimo')).toHaveTextContent('1 sin disponible');
    expect(card('Equipos con serial')).toHaveTextContent('6');
    expect(card('Equipos con serial')).toHaveTextContent('4 en bodegas · 2 con técnicos');
    expect(screen.queryByText('Productos catalogados')).not.toBeInTheDocument();
  });

  it('dice «Ninguno sin disponible» cuando no falta ninguno', () => {
    render(
      <InventoryDashboard
        summary={{
          ...summary,
          stockIndicators: { ...summary.stockIndicators, outOfStock: 0 },
        }}
      />,
    );

    expect(card('Bajo mínimo')).toHaveTextContent('Ninguno sin disponible');
  });

  it('«Bajo mínimo» se activa para ir a Existencias; los demás no son botones', () => {
    const onShowBelowMinimum = jest.fn();
    render(<InventoryDashboard summary={summary} onShowBelowMinimum={onShowBelowMinimum} />);

    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    expect(onShowBelowMinimum).toHaveBeenCalledTimes(1);
  });

  it('conserva la cifra completa del valor en pesos', () => {
    render(<InventoryDashboard summary={{ ...summary, estimatedTotalValue: 1_845_320_500 }} />);

    expect(card(INVENTORY_ESTIMATED_VALUE_LABEL)).toHaveTextContent('1.845.320.500');
  });

  it('sin lectura dice «Sin dato» en las cuatro y no muestra ceros', () => {
    render(<InventoryDashboard summary={null} />);

    expect(screen.getAllByText('Sin dato')).toHaveLength(4);
    expect(screen.getAllByText('Sin lectura')).toHaveLength(4);
  });
});

describe('InventoryDashboard · sin permiso de costos', () => {
  const labels = () =>
    screen
      .getAllByRole('article')
      .map((element) =>
        ['Productos con existencia', 'Bajo mínimo', 'Equipos con serial'].find((label) =>
          element.textContent?.includes(label),
        ),
      );

  it.each([
    ['con datos', { summary: { ...summary, estimatedTotalValue: null } }],
    ['cargando', { summary: null, isLoading: true }],
    ['sin lectura', { summary: null }],
  ])('%s quita la tarjeta de valor sin dejar hueco ni cambiar el orden', (_case, props) => {
    setCanReadCosts(false);
    render(<InventoryDashboard {...props} />);

    // El esqueleto de carga no muestra rótulos: ahí solo se cuentan las tarjetas.
    expect(screen.getAllByRole('article')).toHaveLength(3);
    if (!('isLoading' in props)) {
      expect(labels()).toEqual(['Productos con existencia', 'Bajo mínimo', 'Equipos con serial']);
    }
    expect(screen.queryByText(INVENTORY_ESTIMATED_VALUE_LABEL)).not.toBeInTheDocument();
    expect(screen.queryByText(/\$|NaN/)).not.toBeInTheDocument();
    const group = screen.getByRole('group', { name: 'Indicadores del inventario' });
    expect(group).toHaveClass('sm:grid-cols-3');
    expect(group).not.toHaveClass('xl:grid-cols-4');
  });
});
