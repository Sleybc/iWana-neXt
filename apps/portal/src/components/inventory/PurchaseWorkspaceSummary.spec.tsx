import { fireEvent, render, screen, within } from '@testing-library/react';
import type { PurchaseRequestSummary } from '@iwana/shared';
import { PurchaseWorkspaceSummary } from './PurchaseWorkspaceSummary';

const summary: PurchaseRequestSummary = {
  pendingQuotes: 41,
  pendingApproval: 32,
  readyForPo: 23,
  pendingReceipt: 27,
  urgent: 25,
  overdue: 26,
};

const cardByName = (name: RegExp) => screen.getByRole('button', { name });

describe('PurchaseWorkspaceSummary', () => {
  it('renders KPI cards and triggers filter callback', () => {
    const onKpiFilterChange = jest.fn();

    render(
      <PurchaseWorkspaceSummary
        summary={summary}
        filters={{}}
        onKpiFilterChange={onKpiFilterChange}
      />,
    );

    fireEvent.click(cardByName(/Por cotizar/i));
    expect(onKpiFilterChange).toHaveBeenCalledWith('pendingQuotes');
  });

  it('muestra los totales del servidor, por encima de una página de 20', () => {
    render(
      <PurchaseWorkspaceSummary summary={summary} filters={{}} onKpiFilterChange={jest.fn()} />,
    );

    expect(within(cardByName(/Por cotizar/i)).getByText('41')).toBeInTheDocument();
    expect(within(cardByName(/Por recibir/i)).getByText('27')).toBeInTheDocument();
    expect(within(cardByName(/Vencidas/i)).getByText('26')).toBeInTheDocument();
  });

  it('si el resumen falla dice «Sin dato», nunca 0, y permite reintentar', () => {
    const onRetry = jest.fn();
    render(
      <PurchaseWorkspaceSummary
        summary={null}
        failed
        onRetry={onRetry}
        filters={{}}
        onKpiFilterChange={jest.fn()}
      />,
    );

    expect(screen.getAllByText('Sin dato')).toHaveLength(6);
    expect(screen.queryByText('0')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Volver a cargar Vencidas' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows skeletons while loading', () => {
    const { container } = render(
      <PurchaseWorkspaceSummary summary={null} filters={{}} onKpiFilterChange={jest.fn()} />,
    );

    expect(
      container.querySelectorAll('[class*="animate-pulse"], [data-slot="skeleton"]').length,
    ).toBeGreaterThan(0);
  });
});
