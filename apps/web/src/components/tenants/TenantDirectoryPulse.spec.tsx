import { fireEvent, render, screen, within } from '@testing-library/react';
import type { PulseCellData } from '@iwana/ui';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';
import { TenantDirectoryPulse } from './TenantDirectoryPulse';

const COPY = PLATFORM_UI_COPY;
const onAttention = jest.fn();
const onRetry = jest.fn();
const cells: PulseCellData[] = [
  {
    id: 'active',
    label: COPY.dashboard.chipActive,
    value: 2,
    href: '/tenants?status=ACTIVE',
    actionLabel: COPY.dashboard.viewActiveCompanies,
    state: 'idle',
  },
  {
    id: 'provisioning',
    label: COPY.dashboard.chipProvisioning,
    value: 0,
    state: 'idle',
  },
  {
    id: 'attention',
    label: COPY.dashboard.chipAttention,
    value: 1,
    onClick: onAttention,
    actionLabel: COPY.tenants.focusDirectory,
    state: 'idle',
  },
];

function renderPulse({ isLoading = false, hasError = false } = {}) {
  return render(
    <TenantDirectoryPulse
      cells={cells}
      isLoading={isLoading}
      hasError={hasError}
      onRetry={onRetry}
    />,
  );
}

describe('TenantDirectoryPulse', () => {
  it('no fuerza tres columnas desde sm: la regla de cantidad impar de PulseStrip evita la celda vacía', () => {
    renderPulse();
    const region = screen.getByRole('region', { name: COPY.tenants.pulseLabel });
    expect(region.className).not.toContain('sm:grid-cols-3');
    expect(region.className).toContain('xl:grid-cols-3');
    expect(region.lastElementChild?.className).toContain('sm:col-span-2 xl:col-span-1');
  });

  it('agrupa las tres señales en una sola región', () => {
    renderPulse();

    const region = screen.getByRole('region', { name: COPY.tenants.pulseLabel });
    expect(within(region).getByText(COPY.dashboard.chipActive)).toBeInTheDocument();
    expect(within(region).getByText(COPY.dashboard.chipProvisioning)).toBeInTheDocument();
    expect(within(region).getByText(COPY.dashboard.chipAttention)).toBeInTheDocument();
  });

  it('expone tres esqueletos sin cifras durante la carga', () => {
    renderPulse({ isLoading: true });

    expect(screen.getByRole('region', { name: COPY.tenants.pulseLabel })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(screen.getAllByRole('article')).toHaveLength(3);
    expect(screen.queryByText('0')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('da prioridad a la carga al reintentar un error previo', () => {
    renderPulse({ isLoading: true, hasError: true });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: COPY.tenants.pulseLabel })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });

  it('muestra un solo error y permite reintentar el resumen', () => {
    renderPulse({ hasError: true });

    expect(screen.getByRole('alert')).toHaveTextContent(COPY.tenants.parkSummaryError);
    expect(screen.queryByText('0')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: COPY.dashboard.retry }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('enlaza a las empresas activas con un nombre que dice rótulo, cifra y destino', () => {
    renderPulse();

    expect(
      screen.getByRole('link', {
        name: `${COPY.dashboard.chipActive}: 2. ${COPY.dashboard.viewActiveCompanies}`,
      }),
    ).toHaveAttribute('href', '/tenants?status=ACTIVE');
  });

  it('expone la atención como una acción con su cifra y sin repetir el rótulo', () => {
    renderPulse();

    fireEvent.click(
      screen.getByRole('button', {
        name: `${COPY.dashboard.chipAttention}: 1. ${COPY.tenants.focusDirectory}`,
      }),
    );
    expect(onAttention).toHaveBeenCalledTimes(1);
  });
});
