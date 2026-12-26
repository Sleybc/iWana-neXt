import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WriteOffReason, WriteOffStatus } from '@iwana/shared';
import { inventoryApi, type InventoryWriteOffRecord } from '@/lib/api-client';
import { WriteOffsPanel, type WriteOffRequestFormState } from './WriteOffsPanel';
import { WRITE_OFF_STATUS_LABELS } from './inventory-labels';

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
    inventoryApi: {
      ...actual.inventoryApi,
      writeOffs: {
        ...actual.inventoryApi.writeOffs,
        list: jest.fn(),
      },
    },
  };
});

jest.mock('./InventoryItemPicker', () => ({
  InventoryItemPicker: () => <div data-testid="item-picker-stub" />,
}));
jest.mock('./InventoryAssetPicker', () => ({
  InventoryAssetPicker: () => <div data-testid="asset-picker-stub" />,
}));
jest.mock('./InventoryLocationPicker', () => ({
  InventoryLocationPicker: () => <div data-testid="location-picker-stub" />,
}));

const listWriteOffsMock = inventoryApi.writeOffs.list as jest.Mock;

const emptyForm: WriteOffRequestFormState = {
  itemId: '',
  serializedAssetId: '',
  locationId: '',
  quantity: '1',
  reason: WriteOffReason.DAMAGED,
  notes: '',
};

function buildWriteOff(overrides: Partial<InventoryWriteOffRecord> = {}): InventoryWriteOffRecord {
  return {
    id: 'wo-001',
    tenantId: 'tenant-1',
    itemId: 'item-001',
    serializedAssetId: null,
    locationId: 'loc-001',
    quantity: '1',
    reason: WriteOffReason.DAMAGED,
    status: WriteOffStatus.COMPLETED,
    notes: null,
    rejectionNotes: null,
    requestedByUserId: 'user-1',
    approvedByUserId: 'user-2',
    approvedAt: '2026-06-01T11:00:00.000Z',
    rejectedByUserId: null,
    rejectedAt: null,
    stockMovementId: 'mov-001',
    movementNumber: 'MOV-1',
    idempotencyKey: null,
    createdAt: '2026-06-01T10:00:00.000Z',
    updatedAt: '2026-06-01T11:00:00.000Z',
    ...overrides,
  };
}

const baseProps = {
  pending: [] as InventoryWriteOffRecord[],
  requestForm: emptyForm,
  serialControl: 'unknown' as const,
  onRequestFormChange: jest.fn(),
  isSubmittingRequest: false,
  requestError: null,
  requestSuccess: null,
  onSubmitRequest: jest.fn(),
  userLabelById: new Map([['user-1', 'Ana Pérez']]),
  isLoadingPending: false,
  pendingError: null,
  actionError: null,
  processingWriteOffId: null,
  onRefreshPending: jest.fn(),
  onApprove: jest.fn(),
  onReject: jest.fn(),
  onOpenMovement: jest.fn(),
};

/** Sobre real de `GET /inventory/write-offs` (`buildPageMeta`, sin acceso aleatorio). */
function listResponse(data: InventoryWriteOffRecord[], total = data.length, page = 1) {
  return {
    data,
    meta: {
      total,
      totalIsEstimate: false,
      page,
      limit: 20,
      totalPages: Math.ceil(total / 20),
      hasMore: page * 20 < total,
      nextCursor: null,
      mode: 'page',
      capabilities: { randomAccess: false, sortableFields: [] },
      sort: null,
    },
  };
}

describe('WriteOffsPanel historial ADR-065', () => {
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
  });

  it('explica por qué no se puede aprobar ni rechazar una baja propia', async () => {
    const user = userEvent.setup();
    listWriteOffsMock.mockResolvedValue(listResponse([]));
    render(
      <WriteOffsPanel
        {...baseProps}
        pending={[buildWriteOff({ status: WriteOffStatus.PENDING_APPROVAL })]}
        currentUserId="user-1"
        canApprove
      />,
    );
    // `DataList` duplica los controles en jsdom: se consulta la tabla de pendientes.
    const pendingTable = screen.getByRole('table', {
      name: 'Solicitudes de baja pendientes de aprobación',
    });
    expect(within(pendingTable).getByRole('button', { name: 'Aprobar' })).toBeDisabled();
    expect(within(pendingTable).getByRole('button', { name: 'Rechazar' })).toBeDisabled();
    const label = 'Por qué no se puede resolver esta solicitud de baja';
    await user.click(within(pendingTable).getByRole('button', { name: label }));
    expect(screen.getByRole('dialog', { name: label })).toHaveTextContent(
      'No puedes aprobar ni rechazar una solicitud que creaste tú mismo.',
    );
    expect(baseProps.onApprove).not.toHaveBeenCalled();
    expect(baseProps.onReject).not.toHaveBeenCalled();
  });

  it('lista historial y abre movimiento', async () => {
    listWriteOffsMock.mockResolvedValue(listResponse([buildWriteOff()]));
    const onOpenMovement = jest.fn();

    render(<WriteOffsPanel {...baseProps} onOpenMovement={onOpenMovement} />);

    await waitFor(() => {
      expect(screen.getByTestId('write-off-history-row-wo-001')).toBeInTheDocument();
    });
    expect(listWriteOffsMock).toHaveBeenCalledWith({ page: 1, limit: 20 });
    expect(
      within(screen.getByTestId('write-off-history-row-wo-001')).getByText(
        WRITE_OFF_STATUS_LABELS[WriteOffStatus.COMPLETED],
      ),
    ).toBeInTheDocument();

    fireEvent.click(
      within(screen.getByRole('table', { name: 'Historial de solicitudes de baja' })).getByRole(
        'button',
        { name: 'Ver MOV-1' },
      ),
    );
    expect(onOpenMovement).toHaveBeenCalledWith('mov-001');
  });

  it('nombra producto, equipo y bodega con lo que llega en cada solicitud', async () => {
    const named = {
      item: { id: 'item-002', sku: 'ONT-001', name: 'ONT Huawei' },
      location: { id: 'loc-009', code: 'BOD-9', name: 'Bodega norte' },
    };
    const equipment = {
      ...named,
      serializedAsset: { id: 'asset-0099', serialNumber: 'SN-77', inventoryItemId: 'item-002' },
    };
    listWriteOffsMock.mockResolvedValue(
      listResponse([
        buildWriteOff({ id: 'wo-020', ...named }),
        buildWriteOff({ id: 'wo-021', serializedAssetId: 'asset-0099', ...equipment }),
      ]),
    );

    render(
      <WriteOffsPanel
        {...baseProps}
        pending={[
          buildWriteOff({ id: 'wo-022', status: WriteOffStatus.PENDING_APPROVAL, ...equipment }),
        ]}
      />,
    );

    for (const name of [
      'Solicitudes de baja pendientes de aprobación',
      'Historial de solicitudes de baja',
    ]) {
      const table = await screen.findByRole('table', { name });
      expect(within(table).getAllByText('BOD-9 · Bodega norte').length).toBeGreaterThan(0);
      expect(within(table).getByText('ONT-001 · ONT Huawei · SN-77')).toBeInTheDocument();
    }
    expect(
      within(screen.getByRole('table', { name: 'Historial de solicitudes de baja' })).getByText(
        'ONT-001 · ONT Huawei',
      ),
    ).toBeInTheDocument();
  });

  it('si la solicitud llega sin nombres no muestra identificadores internos', async () => {
    listWriteOffsMock.mockResolvedValue(
      listResponse([
        buildWriteOff({ id: 'wo-010', itemId: 'item-002', locationId: 'loc-00000009' }),
      ]),
    );

    render(<WriteOffsPanel {...baseProps} />);

    const table = await screen.findByRole('table', { name: 'Historial de solicitudes de baja' });
    expect(within(table).getByText('Producto sin identificar')).toBeInTheDocument();
    expect(within(table).getByText('Bodega sin identificar')).toBeInTheDocument();
    expect(table).not.toHaveTextContent(/item-00|loc-00/);
  });

  it('muestra estado vacío del historial', async () => {
    listWriteOffsMock.mockResolvedValue(listResponse([]));

    render(<WriteOffsPanel {...baseProps} />);

    await waitFor(() => {
      expect(screen.getByText('Sin solicitudes registradas')).toBeInTheDocument();
    });
  });

  it('filtra historial por estado', async () => {
    const user = userEvent.setup();
    listWriteOffsMock.mockResolvedValue(
      listResponse([buildWriteOff({ status: WriteOffStatus.REJECTED, stockMovementId: null })]),
    );

    const { rerender } = render(<WriteOffsPanel {...baseProps} />);

    await waitFor(() => {
      expect(screen.getByTestId('write-offs-history-status-filter')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('combobox', { name: 'Estado' }));
    await user.click(
      await screen.findByRole('option', {
        name: WRITE_OFF_STATUS_LABELS[WriteOffStatus.REJECTED],
      }),
    );
    rerender(<WriteOffsPanel {...baseProps} />);

    await waitFor(() => {
      expect(listWriteOffsMock).toHaveBeenCalledWith({
        status: WriteOffStatus.REJECTED,
        page: 1,
        limit: 20,
      });
    });
  });

  const rows = (prefix: string, length: number) =>
    Array.from({ length }, (_, i) => buildWriteOff({ id: `wo-${prefix}-${i}` }));
  const row = (id: string) => screen.queryByTestId(`write-off-history-row-wo-${id}`);

  function serveTwoPages() {
    listWriteOffsMock.mockImplementation(async (params?: { page?: number }) => {
      const page = params?.page ?? 1;
      return listResponse(rows(`p${page}`, page === 1 ? 20 : 5), 25, page);
    });
  }

  it('ADR-065 sin acceso aleatorio: «Cargar más» suma la página siguiente', async () => {
    const user = userEvent.setup();
    serveTwoPages();

    const { rerender } = render(<WriteOffsPanel {...baseProps} />);

    await waitFor(() => expect(row('p1-0')).toBeInTheDocument());
    expect(screen.getByText('Mostrando 20 de 25 bajas')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Página siguiente' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cargar más' }));
    rerender(<WriteOffsPanel {...baseProps} />);

    await waitFor(() => expect(row('p2-4')).toBeInTheDocument());
    expect(row('p1-0')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    expect(listWriteOffsMock).toHaveBeenCalledWith({ page: 2, limit: 20 });
  });

  it('una URL en la página 2 trae también la primera', async () => {
    searchParamsMock = new URLSearchParams('writeOffHistory.page=2');
    serveTwoPages();

    render(<WriteOffsPanel {...baseProps} />);

    await waitFor(() => expect(row('p2-0')).toBeInTheDocument());
    expect(row('p1-0')).toBeInTheDocument();
  });

  it('una URL más allá del final avisa y va a la última página', async () => {
    searchParamsMock = new URLSearchParams('writeOffHistory.page=9');
    serveTwoPages();

    const { rerender } = render(<WriteOffsPanel {...baseProps} />);
    await waitFor(() => expect(replaceMock).toHaveBeenCalled());
    rerender(<WriteOffsPanel {...baseProps} />);

    await waitFor(() => expect(row('p2-0')).toBeInTheDocument());
    expect(searchParamsMock.get('writeOffHistory.page')).toBe('2');
    expect(screen.getByText('Página fuera de rango')).toBeInTheDocument();
  });
});
