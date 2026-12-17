import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CommercialClient } from './CommercialClient';

let mockSearchParams = new URLSearchParams();
const replaceMock = jest.fn();
const pushMock = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { replace: replaceMock, push: pushMock });
  })(),
  usePathname: () => '/dashboard/commercial',
  useSearchParams: () => mockSearchParams,
}));

jest.mock('@/components/auth/AuthProvider', () => {
  const user = { id: 'user-1', role: 'ADMIN', tenantId: 'tenant-1' };
  return {
    useAuth: (() => {
      let ctx: Record<string, unknown> | undefined;
      return () =>
        (ctx ??= {
          user,
          isLoading: false,
        });
    })(),
  };
});

jest.mock('@/components/commercial/CommercialTabLayout', () => ({
  CommercialTabLayout: ({
    activeTab,
    onTabChange,
  }: {
    activeTab?: string;
    onTabChange?: (tab: string) => void;
  }) => (
    <div data-testid="tab-layout" data-active-tab={activeTab}>
      <button onClick={() => onTabChange?.('promotions')}>Ir a promociones</button>
      <button onClick={() => onTabChange?.('products')}>Ir a productos</button>
    </div>
  ),
}));

describe('CommercialClient', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSearchParams = new URLSearchParams();
  });

  it('sin tab abre el tablero y no repite el encabezado de la página', async () => {
    render(<CommercialClient />);

    expect(await screen.findByTestId('tab-layout')).toHaveAttribute('data-active-tab', 'dashboard');
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it('un marcador antiguo sin tab pero con filtros de listado abre planes', async () => {
    mockSearchParams = new URLSearchParams('missingPrice=1');

    render(<CommercialClient />);

    await waitFor(() => {
      expect(screen.getByTestId('tab-layout')).toHaveAttribute('data-active-tab', 'plans');
    });
    expect(
      screen.getByRole('heading', { level: 1, name: 'Catálogo comercial' }),
    ).toBeInTheDocument();
    expect(replaceMock).toHaveBeenCalledWith('/dashboard/commercial?missingPrice=1&tab=plans', {
      scroll: false,
    });
  });

  it('?tab=dashboard se canoniza quitando el parámetro', async () => {
    mockSearchParams = new URLSearchParams('tab=dashboard');

    render(<CommercialClient />);

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/dashboard/commercial', { scroll: false });
    });
  });

  it('reescribe ?tab=summary a planes', async () => {
    mockSearchParams = new URLSearchParams('tab=summary');

    render(<CommercialClient />);

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/dashboard/commercial?tab=plans', {
        scroll: false,
      });
    });
  });

  it('usa push al cambiar de tab (navegación nueva en el historial)', async () => {
    const user = userEvent.setup();

    render(<CommercialClient />);

    await user.click(await screen.findByRole('button', { name: 'Ir a promociones' }));

    expect(pushMock).toHaveBeenCalledWith('/dashboard/commercial?tab=promotions', {
      scroll: false,
    });
  });

  it('?tab=plans con page, size y orden ya es canónico y no se reescribe', async () => {
    mockSearchParams = new URLSearchParams('tab=plans&page=2&size=10&sortBy=name&sortDir=desc');

    render(<CommercialClient />);

    await waitFor(() => {
      expect(screen.getByTestId('tab-layout')).toHaveAttribute('data-active-tab', 'plans');
    });
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it('al cambiar a Productos limpia page, size y orden de la URL', async () => {
    const user = userEvent.setup();
    mockSearchParams = new URLSearchParams('tab=plans&page=2&size=10&sortBy=name&sortDir=asc');

    render(<CommercialClient />);

    await user.click(await screen.findByRole('button', { name: 'Ir a productos' }));

    expect(pushMock).toHaveBeenCalledWith('/dashboard/commercial?tab=products', {
      scroll: false,
    });
  });
});
