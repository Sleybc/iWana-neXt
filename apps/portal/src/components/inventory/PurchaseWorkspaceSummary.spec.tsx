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

  it('cuatro tarjetas y, debajo, dos avisos que también filtran, también en 0', () => {
    const onKpiFilterChange = jest.fn();
    render(
      <PurchaseWorkspaceSummary
        summary={{ ...summary, urgent: 0 }}
        filters={{ kpiPreset: 'urgent' }}
        onKpiFilterChange={onKpiFilterChange}
      />,
    );

    const cards = screen.getByRole('group', { name: 'Indicadores de compras' });
    expect(within(cards).getAllByRole('button')).toHaveLength(4);
    expect(cards).toHaveTextContent('Listas para orden');
    const alerts = screen.getByRole('group', { name: 'Avisos de compras' });
    const urgent = within(alerts).getByRole('button', { name: 'Urgentes, 0 solicitudes' });
    expect(urgent).toHaveAttribute('aria-pressed', 'true');
    expect(urgent).toHaveAttribute('title', 'Prioridad urgente');
    fireEvent.click(urgent);
    expect(onKpiFilterChange).toHaveBeenCalledWith('urgent');
  });

  it('si falla la relectura conserva las cifras y avisa', () => {
    const onRetry = jest.fn();
    render(
      <PurchaseWorkspaceSummary
        summary={summary}
        failed
        onRetry={onRetry}
        filters={{}}
        onKpiFilterChange={jest.fn()}
      />,
    );

    expect(within(cardByName(/Por cotizar/i)).getByText('41')).toBeInTheDocument();
    expect(screen.queryByText('Sin dato')).not.toBeInTheDocument();
    expect(screen.getByText('No se pudieron actualizar las cifras')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Volver a cargar' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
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

    expect(screen.getAllByText('Sin dato')).toHaveLength(4);
    expect(screen.queryByText('0')).not.toBeInTheDocument();
    expect(screen.getByText('No se pudieron cargar las cifras')).toBeInTheDocument();
    // Los avisos siguen filtrando, sin conteo.
    expect(screen.getByRole('button', { name: 'Vencidas' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Volver a cargar' }));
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
