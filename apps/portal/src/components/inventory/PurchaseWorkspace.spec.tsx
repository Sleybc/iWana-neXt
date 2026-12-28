import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  PurchaseRequestStatus,
  PurchaseRequestLineSourceKind,
  PurchaseRequestLineStatus,
  PurchaseRequestPriority,
  PurchaseRequestType,
} from '@iwana/shared';
import { inventoryApi, purchasingApi } from '@/lib/api-client';
import type { PurchaseComposerInitialValues } from './PurchaseRequestComposer';
import { PurchaseWorkspace } from './PurchaseWorkspace';

const pushMock = jest.fn();
const replaceMock = jest.fn();
let searchParamsMock = new URLSearchParams();

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { push: pushMock, replace: replaceMock });
  })(),
  usePathname: () => '/dashboard/inventory',
  useSearchParams: () => searchParamsMock,
}));

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client');
  return {
    ...actual,
    purchasingApi: {
      ...actual.purchasingApi,
      listRequests: jest.fn(),
      getRequestSummary: jest.fn().mockResolvedValue({}),
      getRequestDetail: jest.fn(),
      getProviderSummary: jest.fn(),
    },
    inventoryApi: { ...actual.inventoryApi, getItem: jest.fn() },
  };
});

jest.mock('./PurchaseRequestComposer', () => ({
  PurchaseRequestComposer: ({
    initialValues,
  }: {
    initialValues?: PurchaseComposerInitialValues;
  }) => (
    <div>
      <p>Composer activo</p>
      {initialValues ? (
        <>
          <p>{initialValues.title}</p>
          <p>{`Líneas: ${initialValues.lines.length}`}</p>
          <p>{`Tipo: ${initialValues.requestType}`}</p>
        </>
      ) : (
        <p>Sin prefill</p>
      )}
    </div>
  ),
}));

jest.mock('./PurchaseWorkspaceSummary', () => ({
  PurchaseWorkspaceSummary: ({
    onKpiFilterChange,
  }: {
    onKpiFilterChange: (preset: 'pendingReceipt' | 'pendingApproval') => void;
  }) => (
    <div>
      Resumen compras
      <button type="button" onClick={() => onKpiFilterChange('pendingReceipt')}>
        KPI por recibir
      </button>
      <button type="button" onClick={() => onKpiFilterChange('pendingApproval')}>
        KPI por aprobar
      </button>
    </div>
  ),
}));

jest.mock('./PurchaseRequestsToolbar', () => ({
  PurchaseRequestsToolbar: () => <div>Toolbar compras</div>,
}));

jest.mock('./PurchaseRequestsTable', () => ({
  PurchaseRequestsTable: ({
    requests,
    onSelectRequest,
  }: {
    requests: Array<{ id: string; title: string }>;
    onSelectRequest: (id: string) => void;
  }) => (
    <>
      <div>Tabla compras</div>
      {requests.map((request) => (
        <p key={request.id}>{request.title}</p>
      ))}
      <button type="button" onClick={() => onSelectRequest('req-1')}>
        Abrir solicitud
      </button>
      <button type="button" onClick={() => onSelectRequest('req-2')}>
        Abrir otra solicitud
      </button>
    </>
  ),
}));

jest.mock('./PurchaseRequestWorkbenchDrawer', () => ({
  PurchaseRequestWorkbenchDrawer: ({
    items,
    detail,
    error,
    supplierSummary,
    onLoadSupplier,
    isLoading,
    onRefreshDetail,
    onReceiveOrder,
    onCreateAwards,
  }: {
    items: Array<{ name: string }>;
    detail: { request: { id: string } } | null;
    error: string | null;
    supplierSummary: { displayName: string } | null;
    onLoadSupplier: (partyRefId: string) => void;
    isLoading: boolean;
    onRefreshDetail: () => Promise<void>;
    onReceiveOrder: (orderId: string, payload: unknown) => Promise<boolean>;
    onCreateAwards: (awards: unknown[]) => Promise<boolean>;
  }) => (
    <>
      <button type="button" onClick={() => void onCreateAwards([])}>
        Adjudicar
      </button>
      {isLoading ? <p>Cargando detalle</p> : null}
      <button type="button" onClick={() => void onRefreshDetail()}>
        Actualizar detalle
      </button>
      <button type="button" onClick={() => void onReceiveOrder('po-1', {})}>
        Recibir po-1
      </button>
      <p>Productos del detalle: {items.map((item) => item.name).join(', ')}</p>
      <p>Detalle abierto: {detail?.request.id ?? 'ninguno'}</p>
      {error ? <p>{error}</p> : null}
      <p>Ficha: {supplierSummary?.displayName ?? 'ninguna'}</p>
      {['party-1', 'party-2'].map((id) => (
        <button key={id} type="button" onClick={() => onLoadSupplier(id)}>
          Ver {id}
        </button>
      ))}
    </>
  ),
}));

jest.mock('./PurchaseOrderDrawer', () => ({
  PurchaseOrderDrawer: () => null,
}));

jest.mock('./PurchaseCreateModeHeader', () => ({
  PurchaseCreateModeHeader: () => <div>Cabecera create</div>,
}));

jest.mock('./PurchaseCreateModeShell', () => ({
  PurchaseCreateModeShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const listRequestsMock = purchasingApi.listRequests as jest.Mock;

const baseProps = {
  items: [],
  catalogOptions: [],
  locations: [],
  latestOrder: null,
  latestOrderLines: [],
  latestReceipt: null,
  isSubmittingRequest: false,
  isSubmittingQuote: false,
  isSubmittingApprove: false,
  isSubmittingAwards: false,
  isSubmittingReject: false,
  isSubmittingCancel: false,
  isSubmittingOrder: false,
  isSubmittingReceipt: false,
  isSubmittingUpdateRequest: false,
  isSubmittingApproveOrder: false,
  isSubmittingCancelOrder: false,
  isSubmittingCloseOrder: false,
  createError: null,
  quoteError: null,
  approveError: null,
  awardsError: null,
  rejectError: null,
  cancelError: null,
  orderError: null,
  receiptError: null,
  updateRequestError: null,
  approveOrderError: null,
  cancelOrderError: null,
  closeOrderError: null,
  onCreateRequest: jest.fn().mockResolvedValue({ ok: true, requestId: 'req-1' }),
  onAddQuote: jest.fn(),
  onUpdateQuote: jest.fn().mockResolvedValue(true),
  onApproveRequest: jest.fn(),
  onCreateAwards: jest.fn(),
  onRevokeAward: jest.fn().mockResolvedValue(true),
  onRejectRequest: jest.fn(),
  onCancelRequest: jest.fn(),
  onUpdateRequest: jest.fn(),
  onCreateOrder: jest.fn(),
  onDownloadOrderPdf: jest.fn().mockResolvedValue(true),
  onReceiveOrder: jest.fn(),
  onApproveOrder: jest.fn(),
  onCancelOrder: jest.fn(),
  onCloseOrder: jest.fn(),
  onPrepareOrderDrawer: jest.fn(),
  onSelectOrder: jest.fn(),
  onRefresh: jest.fn().mockResolvedValue(undefined),
};

const prefill: PurchaseComposerInitialValues = {
  title: 'Reposición sugerida 2026-07-18 — 2 ítems bajo punto de reorden',
  requestType: PurchaseRequestType.REPLENISHMENT,
  priority: PurchaseRequestPriority.NORMAL,
  requestingArea: 'Existencias',
  justification: 'Generada desde existencias con 2 productos bajo punto de reorden.',
  neededByDate: null,
  lines: [
    {
      id: 'line-temp-1',
      tenantId: '',
      purchaseRequestId: '',
      sourceKind: PurchaseRequestLineSourceKind.INVENTORY_ITEM,
      inventoryItemId: 'item-1',
      freeTextDescription: null,
      quantityRequested: '2',
      unitOfMeasure: 'unidad',
      suggestedPartyRefId: null,
      notes: null,
      lineStatus: PurchaseRequestLineStatus.OPEN,
      createdAt: '',
      updatedAt: '',
    },
  ],
};

describe('PurchaseWorkspace', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams();
    pushMock.mockImplementation((href: string) => {
      searchParamsMock = new URLSearchParams(String(href).split('?')[1] ?? '');
    });
    replaceMock.mockImplementation((href: string) => {
      searchParamsMock = new URLSearchParams(String(href).split('?')[1] ?? '');
    });
    Element.prototype.scrollIntoView = jest.fn();
    listRequestsMock.mockResolvedValue({
      data: [],
      meta: {
        nextCursor: null,
        total: 0,
        totalIsEstimate: false,
        page: 1,
        limit: 20,
        totalPages: 0,
        hasMore: false,
        mode: 'page',
        capabilities: { randomAccess: true, sortableFields: [] },
        sort: null,
      },
    });
  });

  it('«Por recibir» solo filtra: no abre ninguna solicitud', async () => {
    const empty = await listRequestsMock();
    listRequestsMock.mockImplementation(async ({ kpiPreset }: { kpiPreset?: string }) =>
      kpiPreset === 'pendingReceipt' ? { ...empty, data: [{ id: 'req-77' }] } : empty,
    );
    const { rerender } = render(<PurchaseWorkspace {...baseProps} />);

    fireEvent.click(screen.getByRole('button', { name: 'KPI por recibir' }));
    rerender(<PurchaseWorkspace {...baseProps} />);

    expect(await screen.findByRole('region', { name: 'Solicitudes: Por recibir' })).toBeVisible();
    await waitFor(() =>
      expect(listRequestsMock).toHaveBeenCalledWith(
        expect.objectContaining({ kpiPreset: 'pendingReceipt' }),
      ),
    );
    expect(purchasingApi.getRequestDetail).not.toHaveBeenCalled();
    expect(screen.getByText('Detalle abierto: ninguno')).toBeInTheDocument();
  });

  it.each([
    ['con el indicador', 'purchaseRequests.kpiPreset=pendingReceipt', 'KPI por recibir'],
    ['con el estado suelto', 'purchaseRequests.status=PENDING_APPROVAL', 'KPI por aprobar'],
  ])('pulsar de nuevo la tarjeta activa %s quita el filtro', async (_case, query, button) => {
    searchParamsMock = new URLSearchParams(query);
    const { rerender } = render(<PurchaseWorkspace {...baseProps} />);
    expect(await screen.findByRole('region', { name: /^Solicitudes: / })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: button }));
    rerender(<PurchaseWorkspace {...baseProps} />);

    expect(await screen.findByRole('region', { name: 'Solicitudes' })).toBeInTheDocument();
    await waitFor(() => {
      const last = listRequestsMock.mock.calls.at(-1)![0];
      expect(last).not.toHaveProperty('kpiPreset');
      expect(last).not.toHaveProperty('status');
    });
  });

  it('sin acceso aleatorio, «Cargar más» suma las solicitudes en vez de sustituirlas', async () => {
    listRequestsMock.mockImplementation(async ({ page }: { page: number }) => ({
      data: [
        {
          id: `req-${page}`,
          requestNumber: `SC-${page}`,
          title: `Solicitud ${page}`,
          status: PurchaseRequestStatus.DRAFT,
          priority: PurchaseRequestPriority.NORMAL,
          requestType: PurchaseRequestType.REPLENISHMENT,
          requestingArea: 'Existencias',
          neededByDate: null,
          createdAt: '2026-07-18T12:00:00.000Z',
          updatedAt: '2026-07-18T12:00:00.000Z',
        },
      ],
      meta: {
        nextCursor: null,
        total: 3,
        totalIsEstimate: false,
        page,
        limit: 1,
        totalPages: 3,
        hasMore: page < 3,
        mode: 'page',
        capabilities: { randomAccess: false, sortableFields: [] },
        sort: null,
      },
    }));
    const { rerender } = render(<PurchaseWorkspace {...baseProps} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Cargar más' }));
    rerender(<PurchaseWorkspace {...baseProps} />);

    // La tabla está simulada: se cuenta lo que anuncia el pie.
    expect(await screen.findByText('Mostrando 2 de 3 solicitudes')).toBeInTheDocument();
  });

  it('al entrar directo carga los productos de las líneas de la solicitud abierta', async () => {
    jest
      .mocked(inventoryApi.getItem)
      .mockResolvedValue({ id: 'item-9', name: 'ONT WiFi' } as never);
    jest.mocked(purchasingApi.getRequestDetail).mockResolvedValue({
      request: { id: 'req-1', status: PurchaseRequestStatus.DRAFT },
      lines: [{ id: 'line-1', inventoryItemId: 'item-9' }],
      quotes: [],
      awards: [],
      orders: [],
    } as never);
    render(<PurchaseWorkspace {...baseProps} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Abrir solicitud' }));

    expect(await screen.findByText('Productos del detalle: ONT WiFi')).toBeInTheDocument();
    expect(inventoryApi.getItem).toHaveBeenCalledWith('item-9');
  });

  it('ADR-065: self-fetch con page+limit y sin Cargar más', async () => {
    listRequestsMock.mockResolvedValue({
      data: [
        {
          id: 'req-1',
          requestNumber: 'SC-1',
          title: 'Solicitud demo',
          status: 'DRAFT',
          requestType: PurchaseRequestType.REPLENISHMENT,
          priority: PurchaseRequestPriority.NORMAL,
        },
      ],
      meta: {
        nextCursor: null,
        total: 1,
        totalIsEstimate: false,
        page: 1,
        limit: 20,
        totalPages: 1,
        hasMore: false,
        mode: 'page',
        capabilities: { randomAccess: true, sortableFields: [] },
        sort: null,
      },
    });

    render(<PurchaseWorkspace {...baseProps} />);

    await waitFor(() => {
      expect(listRequestsMock).toHaveBeenCalledWith(
        expect.objectContaining({ page: 1, limit: 20 }),
      );
    });
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    expect(screen.getByText('Tabla compras')).toBeInTheDocument();
  });

  it('refresca el resumen del servidor cuando el padre recarga el listado', async () => {
    const getSummary = purchasingApi.getRequestSummary as jest.Mock;
    getSummary.mockResolvedValue({});
    const { rerender } = render(<PurchaseWorkspace {...baseProps} />);
    await waitFor(() => expect(getSummary).toHaveBeenCalled());
    const calls = getSummary.mock.calls.length;

    rerender(<PurchaseWorkspace {...baseProps} listRevision={1} />);

    await waitFor(() => expect(getSummary.mock.calls.length).toBeGreaterThan(calls));
  });

  it('pide la lista una sola vez y no la repite sin una acción del usuario', async () => {
    render(<PurchaseWorkspace {...baseProps} />);

    await waitFor(() => expect(listRequestsMock).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(listRequestsMock).toHaveBeenCalledTimes(1);
  });

  it('abre el composer con prefill desde reposición', async () => {
    const onConsumed = jest.fn();

    render(
      <PurchaseWorkspace
        {...baseProps}
        createInitialValues={prefill}
        onCreateInitialValuesConsumed={onConsumed}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Composer activo')).toBeInTheDocument();
    });
    expect(screen.getByText(prefill.title)).toBeInTheDocument();
    expect(onConsumed).toHaveBeenCalled();
  });
});

describe('PurchaseWorkspace · solo escribe la última respuesta (D8)', () => {
  const meta = {
    nextCursor: null,
    total: 1,
    totalIsEstimate: false,
    page: 1,
    limit: 20,
    totalPages: 1,
    hasMore: false,
    mode: 'page',
    capabilities: { randomAccess: true, sortableFields: [] },
    sort: null,
  };
  const detailOf = (id: string) => ({
    request: { id, status: PurchaseRequestStatus.DRAFT },
    lines: [],
    quotes: [],
    awards: [],
    orders: [],
  });
  /** Promesa que la prueba responde cuando quiere. */
  function deferred<T>() {
    let resolve: (value: T) => void = () => undefined;
    let reject: (error: Error) => void = () => undefined;
    const promise = new Promise<T>((ok, fail) => {
      resolve = ok;
      reject = fail;
    });
    return { promise, resolve, reject };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams();
    Element.prototype.scrollIntoView = jest.fn();
    listRequestsMock.mockResolvedValue({ data: [], meta });
  });

  it.each(['responde', 'falla'] as const)(
    'la solicitud anterior que %s tarde no reemplaza a la seleccionada',
    async (outcome) => {
      const stale = deferred<never>();
      jest
        .mocked(purchasingApi.getRequestDetail)
        .mockImplementation((id: string) =>
          id === 'req-1' ? stale.promise : Promise.resolve(detailOf(id) as never),
        );
      render(<PurchaseWorkspace {...baseProps} />);

      fireEvent.click(await screen.findByRole('button', { name: 'Abrir solicitud' }));
      fireEvent.click(screen.getByRole('button', { name: 'Abrir otra solicitud' }));
      expect(await screen.findByText('Detalle abierto: req-2')).toBeInTheDocument();

      await act(async () => {
        if (outcome === 'responde') stale.resolve(detailOf('req-1') as never);
        else stale.reject(new Error('red'));
      });

      expect(screen.getByText('Detalle abierto: req-2')).toBeInTheDocument();
      expect(screen.queryByText('No fue posible cargar el detalle de la solicitud.')).toBeNull();
    },
  );

  it('D10: al actualizar la misma solicitud no desmonta lo que se está trabajando', async () => {
    const reload = deferred<never>();
    jest
      .mocked(purchasingApi.getRequestDetail)
      .mockResolvedValueOnce(detailOf('req-1') as never)
      .mockImplementationOnce(() => reload.promise);
    render(<PurchaseWorkspace {...baseProps} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Abrir solicitud' }));
    await screen.findByText('Detalle abierto: req-1');
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar detalle' }));

    expect(screen.queryByText('Cargando detalle')).not.toBeInTheDocument();

    await act(async () => reload.reject(new Error('red')));

    expect(screen.getByText('Detalle abierto: req-1')).toBeInTheDocument();
    expect(
      screen.getByText('No fue posible cargar el detalle de la solicitud.'),
    ).toBeInTheDocument();
  });

  it('D3: una adjudicación que no se guardó no recarga ni se da por hecha', async () => {
    jest.mocked(purchasingApi.getRequestDetail).mockResolvedValue(detailOf('req-1') as never);
    const onCreateAwards = jest.fn().mockResolvedValue(false);
    render(<PurchaseWorkspace {...baseProps} onCreateAwards={onCreateAwards} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Abrir solicitud' }));
    await screen.findByText('Detalle abierto: req-1');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Adjudicar' })));

    expect(onCreateAwards).toHaveBeenCalled();
    expect(purchasingApi.getRequestDetail).toHaveBeenCalledTimes(1);
  });

  it('D10: una recepción que no se guardó no recarga el detalle', async () => {
    jest.mocked(purchasingApi.getRequestDetail).mockResolvedValue(detailOf('req-1') as never);
    const onReceiveOrder = jest.fn().mockResolvedValue(false);
    render(<PurchaseWorkspace {...baseProps} onReceiveOrder={onReceiveOrder} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Abrir solicitud' }));
    await screen.findByText('Detalle abierto: req-1');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Recibir po-1' })));

    expect(onReceiveOrder).toHaveBeenCalled();
    expect(purchasingApi.getRequestDetail).toHaveBeenCalledTimes(1);
  });

  it('la ficha de un proveedor anterior no reemplaza a la del último consultado', async () => {
    const stale = deferred<never>();
    jest.mocked(purchasingApi.getRequestDetail).mockResolvedValue(detailOf('req-1') as never);
    jest
      .mocked(purchasingApi.getProviderSummary)
      .mockImplementation((id: string) =>
        id === 'party-1' ? stale.promise : Promise.resolve({ displayName: 'Beta' } as never),
      );
    render(<PurchaseWorkspace {...baseProps} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Abrir solicitud' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ver party-1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ver party-2' }));
    expect(await screen.findByText('Ficha: Beta')).toBeInTheDocument();

    await act(async () => stale.resolve({ displayName: 'Alfa' } as never));

    expect(screen.getByText('Ficha: Beta')).toBeInTheDocument();
  });

  it('el listado de un filtro anterior no reemplaza al vigente', async () => {
    const stale = deferred<never>();
    const row = (title: string) => ({ data: [{ id: title, title }], meta });
    listRequestsMock.mockImplementation(({ search }: { search?: string }) =>
      search === 'a' ? stale.promise : Promise.resolve(row('vigente')),
    );
    searchParamsMock = new URLSearchParams('purchaseRequests.search=a');
    const { rerender } = render(<PurchaseWorkspace {...baseProps} />);

    searchParamsMock = new URLSearchParams('purchaseRequests.search=b');
    await act(async () => rerender(<PurchaseWorkspace {...baseProps} />));
    expect(screen.getByText('vigente')).toBeInTheDocument();

    await act(async () => stale.resolve(row('obsoleta') as never));

    expect(screen.queryByText('obsoleta')).not.toBeInTheDocument();
    expect(screen.getByText('vigente')).toBeInTheDocument();
  });
});
