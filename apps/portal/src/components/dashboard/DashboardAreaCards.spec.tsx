import { render, screen } from '@testing-library/react';
import { DashboardAreaCards, type DashboardAreaCardsProps } from './DashboardAreaCards';
import { setCanReadCosts } from '../inventory/inventory-costs.test-double';

jest.mock('@/components/access-control/permissions-context', () =>
  require('../inventory/inventory-costs.test-double').permissionsContextDouble(),
);

afterEach(() => setCanReadCosts(true));

const idle = { status: 'idle', data: null } as const;

// Solo el área de facturación; el resto de las fuentes no se consulta.
const props = {
  areaIds: ['billing'],
  health: { billing: { label: 'Facturación', status: 'ok', href: '/dashboard/billing' } },
  billing: {
    status: 'success',
    data: { overdue: { amount: '1500000', buckets: [], subscriberCount: 2, documentCount: 3 } },
  },
  assurance: idle,
  wfm: idle,
  pipeline: idle,
  subscribers: idle,
  provisioning: idle,
  inventory: idle,
  onRetrySource: jest.fn(),
} as unknown as DashboardAreaCardsProps;

it('CA-PA-03: con cartera vencida el enlace de Facturación es neutro, no lima', () => {
  render(<DashboardAreaCards {...props} />);
  const link = screen.getByRole('link', { name: 'Abrir Facturación' });
  expect(link.className).not.toMatch(/iwana-secondary/);
});

it('«Próximos 7 días» suma `upcomingByDay`, como el tablero de Programación', () => {
  render(
    <DashboardAreaCards
      {...({
        ...props,
        areaIds: ['scheduling'],
        health: {
          scheduling: { label: 'Programación', status: 'ok', href: '/dashboard/scheduling' },
        },
        wfm: {
          status: 'success',
          data: {
            todayCount: 0,
            upcomingCount: 9,
            upcomingByDay: [
              { date: '2026-12-25', count: 3 },
              { date: '2026-12-26', count: 2 },
            ],
            technicianLoad: [],
          },
        },
      } as unknown as DashboardAreaCardsProps)}
    />,
  );
  expect(
    screen.getByText('Próximos 7 días').nextElementSibling?.nextElementSibling,
  ).toHaveTextContent('5');
});

it('sin `upcomingByDay` no pinta un 0 en «Próximos 7 días»: omite la fila', () => {
  render(
    <DashboardAreaCards
      {...({
        ...props,
        areaIds: ['scheduling'],
        health: {
          scheduling: { label: 'Programación', status: 'ok', href: '/dashboard/scheduling' },
        },
        wfm: { status: 'success', data: { todayCount: 2, technicianLoad: [] } },
      } as unknown as DashboardAreaCardsProps)}
    />,
  );
  expect(screen.getByText('En ruta')).toBeInTheDocument();
  expect(screen.queryByText('Próximos 7 días')).not.toBeInTheDocument();
});

it('Inventario dice «1 producto · 1 ubicación» en singular', () => {
  render(
    <DashboardAreaCards
      {...({
        ...props,
        areaIds: ['inventory'],
        health: { inventory: { label: 'Inventario', status: 'ok', href: '/dashboard/inventory' } },
        inventory: {
          status: 'success',
          data: {
            estimatedTotalValue: 0,
            balancesByCategory: [],
            itemsCount: 1,
            locationsCount: 1,
          },
        },
      } as unknown as DashboardAreaCardsProps)}
    />,
  );
  expect(screen.getByText('1 producto · 1 ubicación')).toBeInTheDocument();
});

it('sin permiso de costos, Inventario no muestra la cifra de valor', () => {
  setCanReadCosts(false);
  render(
    <DashboardAreaCards
      {...({
        ...props,
        areaIds: ['inventory'],
        health: { inventory: { label: 'Inventario', status: 'ok', href: '/dashboard/inventory' } },
        inventory: {
          status: 'success',
          data: {
            estimatedTotalValue: null,
            balancesByCategory: [{ categoryId: 'c1', categoryName: 'Cables', totalOnHand: 7 }],
            itemsCount: 2,
            locationsCount: 1,
          },
        },
      } as unknown as DashboardAreaCardsProps)}
    />,
  );

  expect(screen.getByText('Cables')).toBeInTheDocument();
  expect(screen.getByText('Existencias por categoría')).toBeInTheDocument();
  expect(screen.getByText('2 productos · 1 ubicación')).toBeInTheDocument();
  expect(screen.queryByText(/valor estimado/)).not.toBeInTheDocument();
  expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
});

it('con permiso de costos, las barras de Inventario siguen diciendo que son unidades', () => {
  render(
    <DashboardAreaCards
      {...({
        ...props,
        areaIds: ['inventory'],
        health: { inventory: { label: 'Inventario', status: 'ok', href: '/dashboard/inventory' } },
        inventory: {
          status: 'success',
          data: {
            estimatedTotalValue: 1000,
            balancesByCategory: [{ categoryId: 'c1', categoryName: 'Cables', totalOnHand: 7 }],
            itemsCount: 2,
            locationsCount: 1,
          },
        },
      } as unknown as DashboardAreaCardsProps)}
    />,
  );

  expect(screen.getByText('valor estimado')).toBeInTheDocument();
  expect(screen.getByText('Existencias por categoría')).toBeInTheDocument();
});
