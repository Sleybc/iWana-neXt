import { useState } from 'react';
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
      getAsset: jest.fn(() => Promise.resolve(null)),
      writeOffs: {
        ...actual.inventoryApi.writeOffs,
        list: jest.fn(),
      },
    },
  };
});

jest.mock('./InventoryItemPicker', () => ({
  InventoryItemPicker: ({
    selectedLabel,
    onChange,
  }: {
    selectedLabel?: string | null;
    onChange: (value: string, item: { label: string }) => void;
  }) => (
    <div data-testid="item-picker-stub">
      <button
        type="button"
        onClick={() => onChange('producto-value', { label: 'Nombre producto' })}
      >
        Elegir producto
      </button>
      <span>{selectedLabel ?? ''}</span>
    </div>
  ),
}));
jest.mock('./InventoryAssetPicker', () => ({
  InventoryAssetPicker: ({
    selectedLabel,
    onChange,
  }: {
    selectedLabel?: string | null;
    onChange: (value: string, item: { label: string }) => void;
  }) => (
    <div data-testid="asset-picker-stub">
      <button type="button" onClick={() => onChange('equipo-value', { label: 'Nombre equipo' })}>
        Elegir equipo
      </button>
      <span>{selectedLabel ?? ''}</span>
    </div>
  ),
}));
jest.mock('./InventoryLocationPicker', () => ({
  InventoryLocationPicker: ({
    selectedLabel,
    onChange,
  }: {
    selectedLabel?: string | null;
    onChange: (value: string, item: { label: string }) => void;
  }) => (
    <div data-testid="location-picker-stub">
      <button
        type="button"
        onClick={() => onChange('ubicacion-value', { label: 'Nombre ubicacion' })}
      >
        Elegir ubicacion
      </button>
      <span>{selectedLabel ?? ''}</span>
    </div>
  ),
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

/** El formulario vive fuera de la sección, que se desmonta al cambiar de una a otra. */
function SectionHarness() {
  const [visible, setVisible] = useState(true);
  const [form, setForm] = useState<WriteOffRequestFormState>(emptyForm);
  return (
    <>
      <button type="button" onClick={() => setVisible((current) => !current)}>
        Cambiar de sección
      </button>
      {visible ? (
        <WriteOffsPanel {...baseProps} requestForm={form} onRequestFormChange={setForm} />
      ) : null}
    </>
  );
}

describe('WriteOffsPanel · al volver a la sección (B4)', () => {
  it('los campos siguen mostrando lo elegido', async () => {
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams();
    listWriteOffsMock.mockResolvedValue({ data: [], total: 0, page: 1, limit: 20 });
    const user = userEvent.setup();
    render(<SectionHarness />);
    for (const field of ['producto', 'ubicacion', 'equipo']) {
      await user.click(screen.getByRole('button', { name: `Elegir ${field}` }));
    }

    await user.click(screen.getByRole('button', { name: 'Cambiar de sección' }));
    await user.click(screen.getByRole('button', { name: 'Cambiar de sección' }));

    for (const field of ['producto', 'ubicacion', 'equipo']) {
      expect(screen.getByText(`Nombre ${field}`)).toBeInTheDocument();
    }
  });
});

describe('WriteOffsPanel · pendientes paginadas', () => {
  it('dice cuántas hay en total y deja cargar las demás', async () => {
    const user = userEvent.setup();
    const onLoadMorePending = jest.fn();
    listWriteOffsMock.mockResolvedValue(listResponse([]));
    render(
      <WriteOffsPanel
        {...baseProps}
        pending={[buildWriteOff({ status: WriteOffStatus.PENDING_APPROVAL })]}
        pendingTotal={63}
        pendingHasMore
        onLoadMorePending={onLoadMorePending}
      />,
    );

    expect(screen.getByText('63 solicitudes en espera')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Cargar más' }));
    expect(onLoadMorePending).toHaveBeenCalledTimes(1);
  });
});

describe('WriteOffsPanel · equipo en tránsito', () => {
  const getAssetMock = inventoryApi.getAsset as jest.Mock;

  function Form({ onChange }: { onChange?: (next: WriteOffRequestFormState) => void }) {
    const [form, setForm] = useState(emptyForm);
    return (
      <WriteOffsPanel
        {...baseProps}
        requestForm={form}
        onRequestFormChange={(next) => {
          onChange?.(next);
          setForm(next);
        }}
      />
    );
  }

  beforeEach(() => listWriteOffsMock.mockResolvedValue(listResponse([])));
  afterEach(() => getAssetMock.mockImplementation(() => Promise.resolve(null)));

  it('no pide bodega, solo ofrece pérdida o robo y lo dice', async () => {
    getAssetMock.mockResolvedValue({ id: 'equipo-value', currentStatus: 'IN_TRANSIT' });
    const onChange = jest.fn();
    const user = userEvent.setup();
    render(<Form onChange={onChange} />);

    await user.click(screen.getByRole('button', { name: 'Elegir equipo' }));

    expect(await screen.findByText('Está en tránsito: ya salió de su bodega.')).toBeInTheDocument();
    expect(screen.queryByTestId('location-picker-stub')).not.toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Motivo' }));
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Pérdida',
      'Hurto',
    ]);
    await user.keyboard('{Escape}');
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ reason: WriteOffReason.LOST, locationId: '' }),
    );
    expect(screen.getByRole('button', { name: 'Solicitar baja' })).toBeEnabled();
  });

  it('con otro equipo el formulario no cambia', async () => {
    getAssetMock.mockResolvedValue({ id: 'equipo-value', currentStatus: 'AVAILABLE' });
    const user = userEvent.setup();
    render(<Form />);

    await user.click(screen.getByRole('button', { name: 'Elegir equipo' }));
    await waitFor(() => expect(getAssetMock).toHaveBeenCalled());

    expect(screen.getByTestId('location-picker-stub')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Solicitar baja' })).toBeDisabled();
    await user.click(screen.getByRole('combobox', { name: 'Motivo' }));
    expect(screen.getAllByRole('option')).toHaveLength(6);
  });
});

describe('WriteOffsPanel · sin ubicación y posible repetida', () => {
  const lost = buildWriteOff({
    status: WriteOffStatus.PENDING_APPROVAL,
    locationId: null,
    location: null,
    reason: WriteOffReason.LOST,
    requestedByUserId: 'user-9',
  });
  const warning = 'Hay otra baja pendiente igual. Revisa que no sea la misma.';

  beforeEach(() => listWriteOffsMock.mockResolvedValue(listResponse([lost])));

  it('dice «En tránsito» en pendientes e historial', async () => {
    render(<WriteOffsPanel {...baseProps} pending={[lost]} />);

    const pending = screen.getByTestId('write-off-pending-row-wo-001');
    expect(within(pending).getByText('En tránsito')).toBeInTheDocument();
    const history = await screen.findByTestId('write-off-history-row-wo-001');
    expect(within(history).getByText('En tránsito')).toBeInTheDocument();
  });

  it('avisa en la fila y al aprobar, sin bloquear', async () => {
    const onApprove = jest.fn();
    const user = userEvent.setup();
    render(
      <WriteOffsPanel
        {...baseProps}
        canApprove
        currentUserId="user-2"
        onApprove={onApprove}
        pending={[{ ...lost, possibleDuplicate: true }]}
      />,
    );

    const row = screen.getByTestId('write-off-pending-row-wo-001');
    expect(within(row).getByText(warning)).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Aprobar' }));

    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(warning)).toBeInTheDocument();
    expect(onApprove).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Aprobar' }));
    expect(onApprove).toHaveBeenCalledWith('wo-001');
  });

  it('sin posible repetida aprueba de inmediato', async () => {
    const onApprove = jest.fn();
    const user = userEvent.setup();
    render(
      <WriteOffsPanel
        {...baseProps}
        canApprove
        currentUserId="user-2"
        onApprove={onApprove}
        pending={[lost]}
      />,
    );

    expect(screen.queryByText(warning)).not.toBeInTheDocument();
    const row = screen.getByTestId('write-off-pending-row-wo-001');
    await user.click(within(row).getByRole('button', { name: 'Aprobar' }));
    expect(onApprove).toHaveBeenCalledWith('wo-001');
  });
});

describe('WriteOffsPanel · bajas de una unidad móvil (ADR-123)', () => {
  const unitLoss = buildWriteOff({
    status: WriteOffStatus.PENDING_APPROVAL,
    reason: WriteOffReason.LOST,
    requestedByUserId: 'user-9',
    occurredOn: '2026-01-05',
    occurredTime: '14:30:00',
  });
  const person = (userId: string, displayName: string) => ({ userId, displayName, active: true });

  it('muestra fecha y hora del hecho y qué equipo se eligió, y quién', async () => {
    const responders = {
      side: 'AFTER' as const,
      chosenBy: person('user-7', 'Persona Elige'),
      teams: [
        { side: 'BEFORE' as const, people: [] },
        { side: 'AFTER' as const, people: [] },
      ],
    };
    listWriteOffsMock.mockResolvedValue(listResponse([{ ...unitLoss, responders }]));
    render(<WriteOffsPanel {...baseProps} pending={[{ ...unitLoss, responders }]} />);

    expect((await screen.findAllByText('Hecho: 05/01/2026, 14:30')).length).toBeGreaterThan(1);
    expect(
      screen.getAllByText('Quedó elegido: después del relevo. Lo eligió Persona Elige.').length,
    ).toBeGreaterThan(0);
  });

  it('antes de rechazar avisa que el faltante sigue en las existencias', async () => {
    const user = userEvent.setup();
    listWriteOffsMock.mockResolvedValue(listResponse([]));
    render(
      <WriteOffsPanel {...baseProps} canApprove currentUserId="user-2" pending={[unitLoss]} />,
    );
    expect(screen.queryByText(/sigue en las existencias/)).not.toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: 'Rechazar' })[0]!);

    expect(screen.getAllByText(/sigue en las existencias/).length).toBeGreaterThan(0);
  });
});
