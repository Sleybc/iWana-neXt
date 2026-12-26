import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { inventoryApi } from '@/lib/api-client';
import { InventoryClient } from './InventoryClient';

jest.mock('next/navigation', () => {
  const router = { push: jest.fn(), replace: jest.fn() };
  const params = new URLSearchParams();
  return {
    usePathname: () => '/dashboard/inventory',
    useRouter: () => router,
    useSearchParams: () => params,
  };
});

jest.mock('@/components/auth/AuthProvider', () => {
  const auth = {
    user: { id: 'user-1', role: 'ADMIN', type: 'tenant', tenantId: 'tenant-1' },
    isAuthenticated: true,
    isLoading: false,
  };
  return { useAuth: () => auth };
});

jest.mock('@/components/access-control/permissions-context', () => {
  const permissions = {
    status: 'ready',
    effectivePermissions: new Set<string>(),
    hasPermission: () => true,
    hasAnyPermission: () => true,
  };
  return { usePermissions: () => permissions };
});

jest.mock('@/lib/api-client', () => {
  const emptyPage = { data: [], meta: { nextCursor: null, total: 0 } };
  const stub = (overrides: Record<string, unknown>) =>
    new Proxy(overrides, {
      get: (target, key: string) => (target[key] ??= jest.fn().mockResolvedValue(emptyPage)),
    });
  return {
    ...jest.requireActual('@/lib/api-client'),
    inventoryApi: stub({
      dashboard: jest.fn().mockResolvedValue({
        stockIndicators: {},
        balancesByLocation: [],
        balancesByCategory: [],
        serializedAssetsByStatus: [],
        serializedAssetsByResponsibleType: [],
      }),
    }),
    purchasingApi: stub({}),
    usersApi: stub({}),
  };
});

interface SectionProbe {
  error?: string | null;
  run: () => Promise<unknown>;
}

function mockSection(name: string, { error, run }: SectionProbe) {
  return (
    <section aria-label={name}>
      <button type="button" onClick={() => void run().catch(() => undefined)}>
        Actuar en {name}
      </button>
      {error ? <p>{error}</p> : null}
    </section>
  );
}

jest.mock('./StockCountsWorkspace', () => ({
  StockCountsWorkspace: (props: {
    error?: string | null;
    onUpdate: (id: string, dto: unknown) => Promise<unknown>;
  }) =>
    mockSection('Conteos', {
      error: props.error ?? null,
      run: () => props.onUpdate('count-1', { lines: [] }),
    }),
}));
jest.mock('./StockIssuesWorkspace', () => ({
  StockIssuesWorkspace: (props: {
    error?: string | null;
    onDispatch: (id: string, dto: unknown) => Promise<unknown>;
  }) =>
    mockSection('Salidas', {
      error: props.error ?? null,
      run: () => props.onDispatch('issue-1', {}),
    }),
}));

let registerCounterPurchase: (() => Promise<unknown>) | undefined;
jest.mock('./PurchaseWorkspace', () => ({
  PurchaseWorkspace: (props: {
    counterPurchaseError?: string | null;
    onCounterPurchase?: (dto: unknown) => Promise<unknown>;
  }) => {
    registerCounterPurchase = () => props.onCounterPurchase!({ lines: [] });
    return <p>{props.counterPurchaseError}</p>;
  },
}));

describe('InventoryClient · cada error en su sección (B8)', () => {
  it('un fallo de la compra de mostrador se muestra y no deja un rechazo sin capturar', async () => {
    (inventoryApi.createCounterPurchase as jest.Mock).mockRejectedValue(
      new Error('La factura ya está registrada.'),
    );
    render(<InventoryClient initialTab="purchasing" />);
    await waitFor(() => expect(registerCounterPurchase).toBeDefined());

    // El panel llama sin capturar: la promesa debe resolver.
    await act(() => expect(registerCounterPurchase!()).resolves.toBeUndefined());

    expect(
      screen.getByText('No fue posible completar la operación. Intenta nuevamente.'),
    ).toBeInTheDocument();
  });

  it.each([
    ['counts', 'Conteos', 'updateCount', 'Salidas'],
    ['issues', 'Salidas', 'dispatchIssue', 'Conteos'],
  ] as const)(
    'un fallo en %s no aparece como error de carga ni en otra sección',
    async (tab, section, method, other) => {
      const action = inventoryApi[method] as jest.Mock;
      action.mockRejectedValue(new Error('No alcanza la existencia.'));
      render(<InventoryClient initialTab={tab} />);

      fireEvent.click(await screen.findByRole('button', { name: `Actuar en ${section}` }));
      await waitFor(() => expect(action).toHaveBeenCalled());
      await Promise.resolve();

      expect(screen.queryByText('No fue posible cargar Inventario')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: other }));
      expect(await screen.findByRole('region', { name: other })).not.toHaveTextContent(
        /No fue posible|No alcanza/,
      );
    },
  );
});
